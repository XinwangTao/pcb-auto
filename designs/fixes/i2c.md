# I2C 上拉审查与补丁（i2c 区）

> 对象：`designs/mic-esp32s3-v5.json`（28 器件 / 27 网络），权威网表 `out/ESP32S3_Wireless_Mic_V5-20261127-115941/Netlist.json`。
> 本文件只读设计，不改设计 JSON；补丁见 `designs/fixes/i2c.json`。
> 测量/取数时间：2026-11-27 19:3x–19:4x +08:00（取数口径见 §6）。

## 0. 结论（先说人话）

**你的判断是对的：必须加外部上拉。** 两条理由各自独立成立：

1. **U5 是裸 die，不是模块。** `C2912107` 的 LCSC/EasyEDA 官方库记录是 `MPU6050-YJLTY`、封装 `QFN-24_L4.0-W4.0-P0.50-BL-EP2.7`、`Manufacturer: null`，24 个引脚名/脚号与 InvenSense MPU-6050 原厂 datasheet 逐脚一致（SCL=23、SDA=24、CPOUT=20、REGOUT=10、INT=12、VLOGIC=8、AD0=9、EP=25）。模块（GY-521 那类）是 8 脚 2.54 mm 排针、21×16 mm 板，不可能用 4×4 mm QFN-24 焊盘。**所以板上没有任何“内置上拉”可依赖。**
2. **ESP32-S3 的内部弱上拉既不保证、也不够用。** 原厂 datasheet v2.2 Table 5-4 只给 `RPU = 45 kΩ typ`，Min/Max 都是“—”（无保证值）；Table 2-1 显示 GPIO8 复位前/后都没有 WPU、GPIO9 复位后只有 IE ⇒ **内部上拉默认关闭，要靠固件显式打开**。算术上：Cb≈21.2 pF 时 45 kΩ 的上升时间 **≈808 ns**，400 kHz 限值是 **300 ns（超 2.7 倍）**，100 kHz 下也已占 81%，且没有最坏值可算。

**补丁只有 2 颗件：R6/R7 = 10 kΩ 0603 `C25804` 到 3V3。** 该料是 Basic Part、且本板 R2/R3 已在用（不新增料号/飞达）。Cb≈21.2 pF 时 tr≈**180 ns**（400 kHz 限值的 60%），低电平电流 **0.29 mA/线**。总线速度设计文件没声明（`busSpeedAssumption: unknown`）；10 kΩ 同时满足 100 kHz 与 400 kHz。

## 1. 问题一：C2912107 物理上是什么

### 1.1 拿到的原文（可点开复验）

本机 `web_search` 不可用是已知事实；实测 `cn.bing.com` 的检索结果也完全无关（返回的是抖音/芒果TV 之类），所以下面全部是**直接抓具体 URL**，不是搜索结果转述。

| 证据 | 原文摘录 | 来源 |
|---|---|---|
| LCSC 官方 EDA 库记录（JSON） | `"title":"MPU6050-YJLTY"`；`"Manufacturer":"null"`；`"Manufacturer Part":"MPU6050-YJLTY"`；`"package":"QFN-24_L4.0-W4.0-P0.50-BL-EP2.7"`；引脚 `CLKIN=1, AUX_DA=6, AUX_CL=7, VLOGIC=8, AD0=9, REGOUT=10, FSYNC=11, INT=12, VDD=13, GND=18, CPOUT=20, SCL=23, SDA=24, EP=25`，`NC=2/3/4/5/14/15/16/17`，`RESV=19/21/22` | <https://easyeda.com/api/products/C2912107/components?version=6.4.19.5> |
| JLCPCB 料号页标题 | `MPU6050-YJLTY \| TDK InvenSense \| JLCPCB`（Extended Part） | <https://jlcpcb.com/partdetail/C2912107> |
| 本仓构建日志的 `resolvedParts` | `{"lcsc":"C2912107","name":"MPU6050-YJLTY","mfr":"","datasheet":"","footprint":"QFN-24-EP(4x4)","klass":"Extended Part"}` —— **厂商与 datasheet 都是空串** | `out/ESP32S3_Wireless_Mic_V5-20261127-115941/_log.json` |
| 权威网表 | `"Datasheet": ""`、`"Manufacturer": ""`、`"Supplier Footprint": "QFN-24-EP(4x4)"`、3D 模型 `QFN-24_L4.0-W4.0-P0.50-BL-EP2.7` | 同上目录 `Netlist.json`（U5） |
| 原厂 datasheet | §11.2 `24 Lead QFN (4x4x0.9) mm`；§1 `small 4x4x0.9mm package`；§4 引脚表：`23 SCL`、`24 SDA`、`20 CPOUT`、`10 REGOUT`、`12 INT`、`8 VLOGIC`、`9 AD0`、`18 GND`、`19/21/22 RESV` | PS-MPU-6000A-00 Rev 3.4（2013-08-19）PDF，镜像：<https://components101.com/sites/default/files/component_datasheet/MPU6050-DataSheet.pdf> |
| 模块反证 | 网表实测 U5 包围盒 **189×205 mil = 4.8×5.2 mm**（含焊盘）；GY-521 类模块是 21×16 mm + 8×2.54 mm 排针 | `out/_probe/BOARD-SHAPE-IS-AN-OUTPUT.md` §二 |

**关于“LCSC 商品页”这句要如实交代：** `https://www.lcsc.com/product-detail/C2912107.html` 返回 Page Not Found —— 该 SKU 只在国内站（Extended Part），全球站没有；国内站商品页是 JS 渲染，EDA 记录里的 szlcsc 内部 id（3194525）直接拼 `item.szlcsc.com/3194525.html` 也是 404。**商品参数页原文没拿到**，所以“是什么”用 LCSC 自己的 EDA 官方库记录 + 原厂 datasheet 逐脚比对来定，这两条都是可复验的硬原文；不用搜索摘要凑答案。

另外注意一处**互相矛盾**：EDA 库 `Manufacturer` 是 `null`，JLCPCB 页面却标 `TDK InvenSense`。这不影响“是裸 die 还是模块”的结论（封装和脚位是硬证据），但影响“里面到底是谁家的 die”——见 §5。

### 1.2 结论

C2912107 = **裸 MPU-6050 die，24 脚 QFN 4×4×0.9 mm + 裸露散热焊盘（EP）**，不是模块/breakout。板上 4 处 `I2C_SCL/I2C_SDA` 引脚（U1.12/U1.17/U5.23/U5.24）之外没有第 3 个节点，网表实测两条 net 各恰好 2 pin —— 与题面一致，**全板没有任何上拉**。

原厂 §9.2 原话：*“SDA and SCL lines typically need pull-up resistors to VDD. The maximum bus speed is 400 kHz.”* —— 器件本身明确要求外部上拉。

## 2. 问题二：值怎么算（可复现算术）

### 2.1 公式与阈值

开漏总线的上升沿是 VDD 经 Rp 给 Cb 充电：`V(t)=VDD(1−e^(−t/RC))`。
I²C 的 tr 定义在 **0.3·VDD → 0.7·VDD**，代入得：

```
tr = RC · ln( (VDD−0.3VDD) / (VDD−0.7VDD) ) = RC · ln(0.7/0.3) = 0.8473 · Rp · Cb
```

MPU-6050 的输入阈值正好是 `VIL ≤ 0.3·VLOGIC`、`VIH ≥ 0.7·VLOGIC`（§6.5，本板 VLOGIC=3V3 ⇒ 0.99 V / 2.31 V），与本定义一致。

| 限值 | MPU-6050 datasheet §6.7（Fast-mode） | 本板可用结论 |
|---|---|---|
| fSCL | 400 kHz max | 100 kHz 与 400 kHz 都支持 |
| tr（SDA/SCL 上升） | Cb 10~400 pF；Min `20+0.1Cb`；**Max 300 ns** | tr 必须 ≤300 ns（400 kHz） |
| tf（下降） | 同上，Max 300 ns | 由开漏下拉驱动，与 Rp 关系小（§2.5） |
| Cb（每线） | **< 400 pF** | 本板 ~21 pF，远低 |
| VIL / VIH / 迟滞 | 0.3·VLOGIC / 0.7·VLOGIC / 0.1·VLOGIC | 3V3 时 0.99 / 2.31 / 0.33 V |

I²C 标准（NXP UM10204）同样是 **100 kHz ⇒ tr≤1000 ns**、**400 kHz ⇒ tr≤300 ns**，并且 Rp 下限由灌电流定：`Rp_min=(VDD−VOL)/IOL=(3.3−0.4)/3 mA=967 Ω`。**取数说明：UM10204 的 PDF 直链在本机全部失败（nxp.com 404 / nexperia 403 / i2c-bus.org 404），所以 1000 ns 这一档没有本次下载的原文在手（属 I²C 标准通行限值）；300 ns 档与 967 Ω 档分别由 MPU-6050 datasheet §6.7（tr Max 300 ns）与 §6.5（`VOL1 ≤0.4 V @ 3 mA`）原文直接印证，不依赖 UM10204。**

### 2.2 Cb 预算（本板）

| 项 | 值 | 出处/算法 |
|---|---|---|
| ESP32-S3 引脚电容 CIN | 2 pF typ | ESP32-S3 datasheet v2.2 Table 5-4 |
| MPU-6050 每个 I2C 引脚 CI | <10 pF | MPU-6050 §6.5 `CI, Capacitance for Each I/O pin < 10 pF` |
| 焊盘 + 过孔 | ~2 pF | 估计（2 个 0603/QFN 焊盘 + 少量过孔） |
| 走线 | 6.6~8.4 pF | U1(650,−3316)↔U5(650,−1720) 直线 1596 mil=40.5 mm；按 1.5× 布线 ≈61 mm=2.4 in；按 50 Ω 微带 ~3 pF/in ⇒ 7.2 pF |
| **合计 Cb** | **≈21.2 pF（nominal，取整说 ≈21 pF）**，悲观 **30 pF** | 上表求和；走线长度未实测，故给区间 |

（走线长度是**估算不是实测**：设计 JSON 只有坐标，产物里没有逐 net 走线长度；这条限制写进 §5。）

### 2.3 内部上拉：数字和默认状态都不站得住

| 量 | 值 | 算法 |
|---|---|---|
| ESP32-S3 RPU | 45 kΩ **typ only**（Min/Max = “—”） | Table 5-4 |
| 内部上拉 tr @ Cb=21.2 pF | **808 ns** | 0.8473×45 kΩ×21.2 pF |
| 占 100 kHz 限值 | **81%** | 808/1000 |
| 占 400 kHz 限值 | **269%（超 2.7 倍）** | 808/300 |
| 内部上拉在 100 kHz 下的 Cb 上限 | 26.2 pF | 1000 ns/(0.8473×45 kΩ) |
| 复位默认状态 | GPIO8：复位前/后都无 WPU；GPIO9：复位后只有 IE、无 WPU | Table 2-1，脚 13/14 |

即：**100 kHz 下“typical 件 + 短走线”勉强过（81%），但器件只给 typ、没有最坏值，Cb 稍微超 26 pF 就挂；400 kHz 下必挂。** 设计又没声明速度，所以不能靠内部上拉。上电到固件配置之间总线是浮空的，这一点也被外部上拉顺手修掉。

### 2.4 外部上拉：选 10 kΩ

| Rp | tr @ Cb=21.2 pF | 100 kHz 限值占用 | 400 kHz 限值占用 |
|---|---|---|---|
| 45 kΩ（内部 typ） | 808 ns | 81% | **269% ✗** |
| **10 kΩ（补丁）** | **180 ns** | 18% | **60% ✓** |
| 8.18 kΩ（10 k ∥ 内部 45 k，若固件也开内部） | 147 ns | 15% | 49% ✓ |
| 10 kΩ @ 悲观 Cb=30 pF | 254 ns | 25% | 85% ✓（仍过） |

- **400 kHz 允许的 Rp 上限**：`Rp ≤ 300 ns/(0.8473·Cb)` ⇒ Cb=21.2 pF 时 **16.7 kΩ**；10 kΩ 在窗内（下限 967 Ω），内部 45 kΩ 远在窗外。
- **100 kHz 允许的 Rp 上限**：`Rp ≤ 1000 ns/(0.8473·Cb)` ⇒ **55.7 kΩ**。两档都容得下 10 kΩ。
- **10 kΩ 在 400 kHz 下的 Cb 拐点 = 35.4 pF**，换算走线预算约 21.4 pF ⇒ 约 **7.1 in = 181 mm** 的 3 pF/in 走线；本板最长边才 94 mm，正常布线到不了这个拐点。
- **对 ESP32-S3 更严的 VIH（0.75·VDD=2.475 V）也核过**：RC=10 kΩ×21.2 pF=212 ns，从 0 V 升到 0.75·VDD 需 `1.386·RC≈294 ns`，仍 <400 kHz 下 SCL 高电平最小值 600 ns，也 <300 ns 的 tr 判据点（0.7·VDD 在 255 ns）。
- **tr 下限** `20+0.1Cb=22 ns` 只是“别太快”，本方案 180 ns 远大于它，不冲突。

### 2.5 10 kΩ 的代价（低电平电流 / 上升时间 / 功耗）

- **低电平电流**：单线 `(3.3−0.4)/10 kΩ = 0.29 mA`；SCL、SDA 同时为低的最坏瞬间 0.58 mA。MPU-6050 §6.5 的 `VOL1 ≤0.4 V @ 3 mA`、ESP32-S3 Table 5-4 `IOL=28 mA @ VOL=0.495 V` 都远大于这个数 ⇒ 低电平不会抬高。
- **平均功耗**：400 kHz、SCL 占空 50% 时 SCL 上平均 ≈0.15 mA，SDA 随数据 ≈0.15 mA 量级，合计 <0.3 mA ≈ **1 mW**，相对麦克风/功放可忽略。空闲（两线都为高）时上拉不流电流，只有 ~100 nA 级漏电。
- **上升时间**：180 ns @ 21.2 pF；若 Cb 涨到 30 pF 是 254 ns，仍在 300 ns 内。
- **为什么不选更小**：4.7 kΩ 余量更大（tr≈84 ns@21.2 pF），但 `_catalog.json` 里没有 4.7 kΩ；5.1 kΩ（`C25905`，0402）也在目录里，是 400 kHz 的更稳选择，代价是低电平电流翻倍到 0.57 mA/线、且要新增一个 0402 料号。本板 Cb 小、只有 2 个器件，10 kΩ 已经用掉 60% 限值、留 40% 给布线误差，同时**不新增料号**，故选 10 kΩ（`C25804`，与 R2/R3 同料）。

## 3. 补丁内容

```json
add: R6 = 10k C25804  {1: 3V3, 2: I2C_SCL}
     R7 = 10k C25804  {1: 3V3, 2: I2C_SDA}
```

- 每网恰好一颗，不做“两线共用一颗”，也不在 U1 端再并一组。
- `change: []`：不动任何已有器件的值/网络；`busSpeedAssumption: "unknown"`（设计文件没有速度字段，值按 400 kHz 最坏情况选）。
- 位号 R6/R7 是空号（现板只有 R1~R5）。

## 4. 上拉放哪儿：U5（IMU）侧，不是 U1（ESP32）侧

**电学上位置是二阶的**：上升时间由集总 Cb 决定，两条 net 都只有 2 个节点、无分支，放哪一端 tr 都一样；不存在“必须靠近主机”的硬约束。所以按布局约束选：

- **放 U1 那端没有位置**：U1 是 ESP32-S3-WROOM-1，天线朝 −Y 悬出板边，`_antennaKeepout` 把 y∈[−3700,−3690] 整条罩成禁布区；U1 焊盘区底到板边只剩约 10 mil 的缝（设计 JSON 原文），再往上（y>−2942）是 PWR 带（U2/C2/C3/C8/C10）已塞满。
- **放 U5 那端有现成 3V3 岛**：U5 周围有 C4（(830,−1720)，3V3 100 nF）与 C5，两颗 10 kΩ 的 3V3 端就近下过孔即可，回路短。
- **末端接上拉**：10 kΩ 放在总线远离主机的一端，相当于在最后一颗器件处端接，SDA/SCL 过 U5 之后不再有悬空段——对这块 33×94 mm 的窄长板更干净。
- **必须让开的既有约束**：C7（IMU_CPOUT 2.2 nF）现在距 U5 只有 76 mil（`bypass_cap_distance` 阈值 100 mil），C6（IMU_REGOUT 100 nF）距 26 mil（阈值 150 mil）——R6/R7 不能挤这两颗，也不能压 IMU_CPOUT/IMU_REGOUT/IMU_INT 的走线。U5 东侧 C4/C6、西侧 C7 已占住，实际空位是 IMU 带内 U5 的北/南侧，坐标要用 5 mil 网格避障搜索算，不要手填。
- **如果以后加了板外 I2C**（排针/OLED/长排线）：把上拉改放到连接器端，并按新 Cb 重算（见 §5 的 35.4 pF 拐点）。

## 5. 仍然未验证 / 未解决

1. **C2912107 的 die 来源没有原厂背书。** EDA 库 `Manufacturer: null`、无 datasheet；JLCPCB 页面写 TDK InvenSense，两者矛盾。封装、脚位、脚名与原厂 datasheet 逐脚一致（这点很硬），但“里面就是 InvenSense 的 MPU-6050”只能靠实物确认。**投产前必须复核**，尤其 SCL=23/SDA=24/CPOUT=20/REGOUT=10 这四脚（CPOUT/REGOUT 错了会直接影响陀螺仪工作）。
2. **总线速度固件未定。** 本补丁按 400 kHz 最坏情况选值；若固件只跑 100 kHz，余量更大。速度应在固件/文档里写死，别留给默认。
3. **走线长度是估算，不是实测。** 设计 JSON 无逐 net 走线长度，产物里也没有；Cb≈21.2 pF 是“直线 40.5 mm ×1.5 布线系数 × 3 pF/in”的合成值。给的两档（21 / 30 pF）都过了 400 kHz，但**没有实测上升时间/眼图**。
4. **ESP32-S3 GPIO8/GPIO9 上电有 60 µs 低电平毛刺**（datasheet v2.2 Table 2-2），加不加外部上拉都改不了；理论上只是无效 START/STOP，不会锁死总线，未实测。
5. **GPIO 分配与常见 Arduino 默认相反**：本板 SCL=GPIO8、SDA=GPIO9（U1.12/U1.17），而 arduino-esp32 的 `esp32s3` variant 默认 `SDA=8 / SCL=9`（<https://raw.githubusercontent.com/espressif/arduino-esp32/master/variants/esp32s3/pins_arduino.h>）。若固件直接 `Wire.begin()` 不加参数，会把 SDA/SCL 接反、总线不通——这属于固件配置，不是本补丁的硬件问题，但必须在固件里显式 `Wire.begin(9, 8)`（SDA, SCL）。
6. **内部上拉是否被固件打开未知**；若打开，与 10 kΩ 并联为 8.18 kΩ，无害。反过来不能用“固件会开内部上拉”替代外部电阻（理由见 §2.3）。
7. **未做 DRC/布通性验证**：本补丁只给规格，没跑 `run-all.ps1`、没驱动 LCEDA Pro；新增两颗 0603 的落位需要重跑摆放/布线/DRC 与 `check-placement.py`（尤其 `bypass_cap_distance` 和天线净空两条判据）。

## 6. 复现方法与取数口径

- 网表核对：`node -e` 读 `out/.../Netlist.json`，把每条 net 展成 `designator.pin` 列表 ⇒ `I2C_SCL=["U1.12","U5.23"]`、`I2C_SDA=["U1.17","U5.24"]`，各 2 pin；3V3 侧只有 R2/R3（EN/BOOT），无 I2C 上拉。
- 器件身份：直接抓 `https://easyeda.com/api/products/C2912107/components?version=6.4.19.5`（LCSC 官方 EDA 库 JSON）与 `https://jlcpcb.com/partdetail/C2912107`（标题行）。
- datasheet：`web_fetch` **不支持 application/pdf**（返回 `unsupported content type`），所以用 `Invoke-WebRequest` 下载 + `pdftotext -layout` 抽文本（与 `power.md` 记录的方法一致）：ESP32-S3 v2.2（实际下载自 <https://documentation.espressif.com/esp32-s3_datasheet_en.pdf>，1,098,115 B；`www.espressif.com` 直链会 302 到 `.com.cn` 并返回 403），Table 5-4 / 2-1 / 2-2；MPU-6000/6050 PS-MPU-6000A-00 Rev 3.4（`components101.com` 镜像，1,487,214 B；InvenSense 原厂链接已 404，该模组已 EOL），§4 / §6.5 / §6.7 / §9.2 / §11.2。
- 算术：`tr=0.8473·Rp·Cb` 逐项代入（§2 表内数字即按此式算出，可用计算器复算）。
- **检索说明**：`web_search` 在本机无 key 必失败（未调用）；`cn.bing.com/search?q=...&format=rss` 实测返回的是与查询完全无关的结果（“C2912107 MPU6050”返回抖音/快手/芒果TV），所以本文没有一条证据来自搜索摘要，全部来自上述直抓 URL 的原文。
