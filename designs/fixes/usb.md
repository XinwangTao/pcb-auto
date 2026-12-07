# USB 侧修复说明 — ESP32S3_Wireless_Mic_V5

> 交付物：`pcb-auto/designs/fixes/usb.json`（机器可读补丁）+ 本文件（依据与取舍）。
> 设计 JSON、`_catalog.json`、流水线均**未改动**；本文件只描述该怎么改、为什么这么改。

## 0. 结论

本板 USB 侧真正缺的不是「通常 USB 都会加的东西」，而是**一个器件都没有的 ESD 防护**。
先钉一个容易被搞错的前提：ESP32-S3 的 USB 是 **Full-Speed 12 Mbps（无 HS PHY）**，所以下面按 USB 2.0 的 **FS** 条款算账，不套 HS 的 10 pF 指南。
补一颗 **USBLC6-2SC6（LCSC C7519，SOT-23-6L）**，同一颗器件同时钳位 **D+、D-、VBUS** 三条线；
D+/D- 走器件直通（连接器侧 6/4 脚进，MCU 侧 1/3 脚出），VBUS 接第 5 脚。
**不加** D+/D- 串联电阻、**不加** VBUS 保险丝/PTC、**不加**第二颗 TVS（目录里的 C2827625 对数据线 60–90 pF，按 FS 的 75 pF 集总预算算已吃掉 80%~120%，且没有 D+/D- 匹配指标，故不采用）。
CC 的 5.1 kΩ 下拉经查**本来就正确**，不动。

## 1. 先把事实钉死（来自上一版真实产物，不是自述）

读 `pcb-auto/out/ESP32S3_Wireless_Mic_V5-20261127-115941/Netlist.json` 解析出的网表成员：

| 网络 | 成员（位号.脚） |
|---|---|
| `5V` | `C1.1`、`U2.3`、`USB1.A4B9`、`USB1.B4A9` |
| `CC1` | `R4.1`、`USB1.A5` |
| `CC2` | `R5.1`、`USB1.B5` |
| `USB_DN` | `U1.13`、`USB1.A7`、`USB1.B7` |
| `USB_DP` | `U1.14`、`USB1.A6`、`USB1.B6` |

结论：USB 侧只有连接器、CC 下拉和两颗去耦；**D+/D-、VBUS 上无任何 ESD/TVS、无串阻、无保险丝**。
另外确认极性正确：ESP32-S3 的 GPIO19 = D-（U1.13）、GPIO20 = D+（U1.14），网表正是 `USB_DN`→13、`USB_DP`→14；连接器 A6/B6=DP、A7/B7=DN（见 C165948 厂家图）也对上了。**没有接反**。

## 2. 读了哪些资料（URL 与它支撑的结论）

1. **Espressif《ESP32-S3 Hardware Design Guidelines》— Schematic Checklist → USB**
   <https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32s3/schematic-checklist.html#usb>
   支撑：PHY 已集成、串阻只是「reserve / 可不贴」、GPIO19/20 即 D-/D+。
   原文：「ESP32-S3 has a full-speed USB On-The-Go (OTG) peripheral with integrated transceivers.」
   「It is recommended to **reserve** series resistors (initial value can be 22/33 Ω) and capacitors to ground on the traces (**initially can be unpopulated**), and place them close to the chip.」
2. **ST USBLC6-2 datasheet, DS4260 Rev 7 (December 2021)** <https://www.st.com/resource/en/datasheet/usblc6-2.pdf>
   支撑：2.5/3.5 pF 线电容、VBUS 也受保护、IEC 61000-4-2 level 4、6 V 击穿、12 V@1 A / 17 V@5 A 钳位、150 nA 漏电、SOT-23-6L 引脚定义（1/6=I/O1、2=GND、3/4=I/O2、5=VBUS）、布局定量（寄生电感 6 nH ⇒ 额外 ~144 V）。
3. **LCSC 商品页 C7519（USBLC6-2SC6）** <https://www.lcsc.com/product-detail/C7519.html>
   支撑：真实在售料号；LCSC 页面 JSON-LD 参数 Package=SOT-23-6L、VRWM=5.25 V、2 通道、VBR=6 V、Ipp=5 A。
   同款 datasheet 的 LCSC 镜像：<https://datasheet.lcsc.com/datasheet/pdf/0d3a2ab954b34651a0695e7ccf534db0.pdf?productCode=C7519>
4. **LCSC C2827625（TPNSQA6V8AW5T2G）商品页与其 datasheet（台舟电子）**
   <https://www.lcsc.com/product-detail/C2827625.html>
   <https://datasheet.lcsc.com/datasheet/pdf/78df7981244cd4ed0f396c6386302ea3.pdf?productCode=C2827625>
   支撑：真实指标 4 线单向 TVS、**SOT-353(SC70-5)**、VRWM 5 V、VBR 6–9 V、Vclamp 11 V@4.5 A / 14 V@10 A、**I/O–GND 结电容 typ 60 pF / max 90 pF @VR=0 V, 1 MHz**、IEC 61000-4-2 ±30 kV。
5. **USB 2.0 Specification（USB-IF，含 2008-12-22 之后的 ECN）**
   <https://www.usb.org/document-library/usb-20-specification>（包内 `usb_20.pdf`、`Device Capacitance ECN.pdf`、`5V Short Circuit Withstand ECN.pdf`）
   支撑：
   - §7.1.6.1 Low-/Full-speed Input Characteristics → 带可拆线缆的全速设备上行端口（UFP）**C_INUB ≤ 100 pF/线**，其中「收发器与连接器处的集总电容」**≤75 pF**，走线/线缆再 **≤25 pF**；并明确「**The difference in capacitance between D+ and D- must be less than 10%**」。本板是 FS（见资料 1 的原文），这一条才是本板的适用条款。
   - §7.1.6.2 High-speed Input Characteristics →「Lumped capacitance guideline for the transceiver component」：**Capacitance to Ground on each line: C_HSLOAD ≤ 10 pF；Matching ≤ 1.0 pF**（die ≤5 pF、package 再 ≤5 pF）。**本板用不到**，仅作为「将来换 HS 主控时这颗料仍然合格」的依据。
   - Table 7-7：UFP 的 VBUS 旁路电容 **C_RPB = 1.0–10.0 µF**（本板 C1 标称 10 µF，正好压在上界；5 V 直流偏压下 X5R 实际容值会下降，所以不会超上界，无需改）。
   - ECN《5V Short Circuit Withstand Requirement Change》：D+/D- 对 VBUS 的 5 V 耐受要求已降为「recommended, but not required」；VBUS 对地短路「is protected by the over-current mechanism」。
6. **USB Type-C Cable and Connector Specification R2.0 (August 2019)**
   <https://www.usb.org/sites/default/files/USB%20Type-C%20Spec%20R2.0%20-%20August%202019.pdf>
   支撑：**Table 4-25 Sink CC Termination (Rd)**：`±20% resistor to GND 5.1 kΩ`（不可做功率能力检测）/ `±10% resistor to GND 5.1 kΩ`（可做）。CC 的 UFP 判定即以此为准。
7. **连接器 C165948（TYPE-C-31-M-12）LCSC 页 + 厂家图（HRO ELECTRONICS，2020-12-08）**
   <https://www.lcsc.com/product-detail/C165948.html>
   <https://datasheet.lcsc.com/datasheet/pdf/9e56b777c022540fcce7c7f67825f55e.pdf?productCode=C165948>
   支撑：图注「4-1. CURRENT RATING: **5A**；4-2. VOLTAGE RATING: 20V」，以及 A6 DP1 / B6 DP2 / A7 DN1 / B7 DN2 的触点定义。
8. **AMS1117 datasheet（C6186，Advanced Monolithic Systems）**
   <https://www.lcsc.com/product-detail/C6186.html>
   <https://datasheet.lcsc.com/datasheet/pdf/e6935943fc6b1bbf350a1a0f3e90dc4a.pdf?productCode=C6186>
   支撑：**Current Limit = 900 / 1100 / 1500 mA (min/typ/max)**；「protected against short circuit and thermal overloads」，热关断 165 ℃。这组数是下面「不加保险丝」论证的关键。
9. **本仓库既有证据（不是外部资料）**
   - `pcb-auto/designs/d12-usbc-typec.json` 已经用 C7519 做过 USBLC6 保护板；其 `out/USBC_Power_ESD-20261126-090912/Netlist.json` 里该器件是 `DeviceName=USBLC6-2SC6_C7519`、`FootprintName=SOT-23-6_L2.9-W1.6-P0.95-LS2.8-BL`，且 `imported=true / routeState=completed / exportsOk 6/6` —— 说明**本仓库的 EDA 库能直接解析这颗料**，不用新造库器件。
   - d12 的网表里该器件引脚接法：`1=USB_DP, 2=GND, 3=USB_DN, 4=USB_DN_CONN, 5=VBUS, 6=USB_DP_CONN` —— 与本 patch 完全同构。

## 3. 加了什么：U6 = USBLC6-2SC6（C7519）

一颗 6 脚器件解决三条线：

| U6 脚 | 接 | 说明 |
|---|---|---|
| 1 | `USB_DP` | MCU 侧（U1.14）；与 6 脚内部同一 I/O1 节点 |
| 6 | `USB_DP_CONN` | 连接器侧（USB1.A6 + USB1.B6） |
| 3 | `USB_DN` | MCU 侧（U1.13）；与 4 脚内部同一 I/O2 节点 |
| 4 | `USB_DN_CONN` | 连接器侧（USB1.A7 + USB1.B7） |
| 2 | `GND` | 就近落平面，多打过孔 |
| 5 | `5V` | VBUS 钳位（器件内部 VBUS–GND Zener） |

选它的理由（都是可核对数字，不是「一般都用」）：

- **线电容 2.5 pF typ / 3.5 pF max（I/O 对 GND，VR=1.65 V）**，I/O 对 I/O 1.2/1.7 pF，**D+/D- 两通道的电容匹配差 ΔC=0.015 pF**。
  先确认本板适用哪一档限制：Espressif 原文写的是 **full-speed USB On-The-Go (OTG) peripheral with integrated transceivers**，即 **ESP32-S3 只有 USB 2.0 Full-Speed（12 Mbps），没有 HS PHY，本板跑不到 480 Mbps**。所以适用的是 USB 2.0 §7.1.6.1 对「带可拆线缆的全速设备上行端口（UFP）」的限制：**C_INUB ≤ 100 pF/线，其中收发器+连接器处的集总电容 ≤75 pF，线缆/板上走线再加 ≤25 pF，且 D+ 与 D- 的电容差必须 <10%**。3.5 pF max 只占 75 pF 集总预算的约 5%，ΔC=0.015 pF 远优于 10% 的匹配要求。
  **别拿 HS 的 10 pF 指南来套本板**（那是对 480 Mbps 收发器的强建议，本板不适用）；保留「将来若换 HS 主控也不返工」的余量是这颗料额外的优点，不是本板的验收依据。
- **它本身就带 VBUS 保护**（datasheet Features: “Protects VBUS”，VBUS–GND 击穿 6 V），所以「D+/D- + VBUS」三处防护只需要一个位号、一次贴片。
- **IEC 61000-4-2 level 4**：15 kV 空气 / 8 kV 接触（datasheet 首页 Features；Table 1 的绝对额定给到 ±15 kV 空气/接触）。
- 漏电 150 nA max（VRM=5.25 V），对 USB 挂起电流没有实质影响；钳位 12 V@1 A、17 V@5 A。
- 封装 SOT-23-6L，本仓库 EDA 库已有（资料 9），不用新建库器件。

**接法说明（重要）**：1↔6、3↔4 是**同一节点的两个脚**（见 datasheet 首页 Functional diagram 与第 9 页 Figure 13 的应用图，信号从一侧进、另一侧出），所以「直通」与「把 1、6 都并到 `USB_DP`」在电气上等价；本 patch 选直通，是为了让差分对在 U6 处不开叉、不留残桩。**两种实现都接受，但不能只接一边。**

## 4. 为什么不加目录里的 5 V TVS（C2827625 / TPNSQA6V8AW5T2G）

先把它的真实数据摆出来（资料 4，datasheet 原文）：

- 4-Line Uni-directional TVS，**SOT-353(SC70-5)**，共阴脚 2=GND，1/3/4/5 为四条 I/O；
- VRWM 5 V，VBR 6–9 V（IT=1 mA），Ileak 100 nA，Vclamp 11 V@4.5 A / 14 V@10 A，Ppp 150 W(8/20 µs)，IEC 61000-4-2 ±30 kV；
- **结电容：I/O–GND typ 60 pF / max 90 pF（VR=0 V, 1 MHz）；I/O–I/O typ 30 pF。**

判定（注意：本板是 FS 12 Mbps，所以不能用「HS 要 ≤10 pF」去一票否决，要按 FS 的预算算账）：

- **对 D+/D-：能用，但不该用。** 三条具体理由：
  1. **预算**：FS 的 UFP 每线允许 100 pF，其中「收发器+连接器集总」只有 75 pF、走线/线缆 25 pF。这颗的 60 pF typ 就吃掉 75 pF 集总预算的 **80%**，max 90 pF 直接**越界**（90+连接器+PHY > 75 pF，总电容逼近/超过 100 pF），而 ESP32-S3 的 PHY 引脚电容 Espressif 未公开，等于把余量押在一个未知数上。
  2. **匹配**：USB 2.0 §7.1.6.1 要求 **D+ 与 D- 的电容差 <10%**。这颗 datasheet 只给了 I/O–GND 60/90 pF 和 I/O–I/O 30 pF，**没有任何 D+/D- 通道间的匹配指标**；USBLC6-2 给的是 ΔC=0.015 pF。
  3. **浪费**：4 通道/5 脚（SOT-353）只为 D+、D- 两条线服务；VBUS 又是 U6 第 5 脚的事，另外通道空转。
- **对 VBUS：技术上能用，但没必要。** VBUS 是直流，60 pF 无影响；可 U6 的第 5 脚已经提供 VBUS 钳位（同一颗器件、同一个位号），再加一颗 4 线阵列纯属重复。
- **将来换 HS 主控（480 Mbps）时它一定不合格**：§7.1.6.2 对高速收发器的集总电容指南是每条线 ≤10 pF，60–90 pF 差 6–9 倍，到那时这颗料连候选都不是。选 USBLC6-2 顺带把这条升级路径留住了。
- 另外这里有个**目录数据错误**：`_catalog.json` 把 C2827625 的 package 写成 `SOD-523`，真实是 `SOT-353(SC70-5)`、5 个脚。谁照目录建封装一定错。本次不使用它，但建议顺手把该字段改对。

## 5. VBUS 保险丝 / 自恢复 PTC：**不划算，不加**

按「器件额定 → 故障电流 → 谁在保护」三步走，全是可查的数字：

1. **连接器额定 5 A**（C165948 厂家图 4-1）。本板从 VBUS 取多少？5V 网上只有一条支路：`USB1.VBUS → C1 → U2.3`，负载就是 AMS1117-3.3。
2. **AMS1117 的电流限制 900/1100/1500 mA**（资料 8），并且自带短路保护与 165 ℃ 热关断。也就是说 5V 侧最坏情况被 LDO 自己钉在 ~1.5 A，远低于连接器的 5 A。
3. **故障电流由谁切断**：VBUS 对地短路（焊桥、C1 失效、进水）的能量由**源侧过流机制**兜底——USB 2.0 ECN《5V Short Circuit Withstand Requirement Change》原文：「In every case, VBUS shorted to ground first. **This is protected by the over-current mechanism.**」

于是保险丝的选型被夹死：holding current 必须 **>1.5 A**（否则 LDO 正常限流时就会误跳），而 >1.5 A 的 PTC 相对「5 A 连接器 + 自带限流的 LDO + 源侧过流」提供不了任何可测量的额外保护，只换来 BOM、占位和串联压降。**结论：不加**。
（如果将来这块板加电池、加对外 5V 输出，或者产品认证明确要求设备侧限流，这条结论要重新评估——那时 PTC 才是在保护别的东西。）

## 6. D+/D- 串联电阻：**不加**（有原文依据，不是「USB 一般都加」）

Espressif 的原文（资料 1，USB 节）：ESP32-S3 的 USB 是 **integrated transceivers**；对数据线的要求是 **reserve**（预留）串联电阻，初值 22/33 Ω，**初版可以不贴**（initially can be unpopulated），同时对地电容也「initially can be unpopulated」。

也就是说：**PHY 已集成，串阻是可选的调试/EMI 手段，不是 USB 的必需件**。本板现有走线里没有这组预留焊盘，本 patch 也不把 22/33 Ω 实贴上去——那会给 12 Mbps 的 FS 差分通路（以及未来可能的 HS）塞进一个必须实测调参的变量，而收益是 0。更合理的是**下一版改板时**在 U1 的 GPIO19/20 旁预留 0402 焊盘，默认贴 0 Ω，等 EMI/信号质量真有问题再换 22/33 Ω。这条写进 `notChanged`。

## 7. CC 电阻核查：**已经正确，不需要改**

- 规范依据：USB Type-C Spec R2.0 **Table 4-25 Sink CC Termination (Rd)** —— UFP（受电方）用 **5.1 kΩ 到 GND**；`±10%` 档还能让源做功率能力检测，`±20%` 档不行。
- 实物：R4、R5 都是 `0402WGF5101TCE`（LCSC C25905，**5.1 kΩ ±1%**）。±1% 落在 ±10% 内，属「可做功率能力检测」的那一档。
- 接法：netlist 实测 `CC1 = {R4.1, USB1.A5}`、`CC2 = {R5.1, USB1.B5}`，**两条 CC 各自一颗独立 Rd 到 GND，没有任何 Rp 上拉、没有共用一颗电阻**。
- 判定：**标准 UFP 接法，无 Rd/Rp 错误，Patch 不触碰。** 这是本板能拿到 5 V 的前提，改它等于自断供电。

## 8. 实施步骤（给实现者）

1. **改 `designs/mic-esp32s3-v5.json`**：
   - `components` 追加 `{"des":"U6","lcsc":"C7519","value":"USBLC6-2SC6"}`（位号用 `U6`：U1–U5 已占；该器件在库里的位号前缀也是 `U`，d12 里就是当 U 用的。用别的位号也不影响电气，但不要和已有位号撞）。
   - `connections` 删掉 4 条、加 10 条（见 `usb.json` 的 `change` 与 `add`）。新网 `USB_DP_CONN` / `USB_DN_CONN` 只由连接关系隐含定义，不用在别处声明。
   - 若流水线从 `_placement` 读坐标，给 `U6` 补一条放置；否则让它自动摆，再按本文件第 9 节约束核对。
2. **改 `designs/_catalog.json`**：追加 C7519 条目，否则 `audit-design.js` 会报「未登记在 _catalog（无法校验引脚，其余检查照常）」，且 `verify-artifacts.js` 的电源溯源拿不到该器件的 role/引脚名。建议：
   ```json
   {"lcsc":"C7519","name":"USBLC6-2SC6","class":"Extended Part","trusted":true,
    "designator":"U","role":"USB 2.0 ESD 保护阵列（2 数据线 + VBUS）","package":"SOT-23-6L",
    "tags":["esd","tvs","usb","protection","保护","防静电"],
    "pins":{"I/O1":["1","6"],"GND":"2","I/O2":["3","4"],"VBUS":"5"},
    "netHints":"D+/D- 直通（1↔6、3↔4），2=GND，5=VBUS；放在连接器与 MCU 之间，GND 多打过孔"}
   ```
   **注意**：上条 `pins` 里 1/3/4/6 是「一对脚同一网络」的写法，和本补丁的接法一致；若审计脚本要求一脚一值，就写 `"I/O1":"1"` 这种单脚形式，别让 4 个脚只登记 2 个。
3. **实现后的机器核对**（防「只改一半」）：

   ```powershell
   $j = Get-Content designs\mic-esp32s3-v5.json -Raw | ConvertFrom-Json
   $c = $j.connections | ForEach-Object { "$($_[0]).$($_[1])=$($_[2])" }
   # 期望：USB_DP 恰好 2 条（U1.14、U6.1）；USB_DP_CONN 恰好 3 条（USB1.A6、USB1.B6、U6.6）
   ($c | Where-Object { $_ -match '=USB_DP$' }) -join ' | '
   ($c | Where-Object { $_ -match '=USB_DP_CONN$' }) -join ' | '
   # 期望：USB_DN 恰好 2 条（U1.13、U6.3）；USB_DN_CONN 恰好 3 条（USB1.A7、USB1.B7、U6.4）
   ($c | Where-Object { $_ -match '=USB_DN$' }) -join ' | '
   ($c | Where-Object { $_ -match '=USB_DN_CONN$' }) -join ' | '
   ```
   四条输出必须分别是 `2 / 3 / 2 / 3` 条；只要有一条对不上，就说明有连接器触点还挂在旧网上，ESD 电流会绕过钳位。
4. **改完跑流水线 + `fabcheck`**。判据是 **fabcheck 的退出码**（0 可下单），不是 `_run.json.ok`。本任务禁止跑流水线，所以布通/DRC/打样性都还没验证。

## 9. 布局约束（决定这颗器件有没有用的部分）

- U6 放在 **USB1 与 U1 之间、距 USB1 本体 ≤200 mil**。本板可用空位：USB1 本体占 `x[55,345]`、`y[-396,-44]`；`R5` 在 `(340,-500)`；`C9` 在 `(499,-312)`。候选中心 `(430,-640)`、`rot=0`（与上述器件间距均 >70 mil），**只是起点**，以 `check-placement`/DRC 实测为准。
- **VBUS 钳位（5 脚）接在连接器侧的 5V 桩上、C1 之前**，让 ESD 电流在进 C1/U2 之前入地。不要接 3V3。
- **GND（2 脚）最短路径落平面 + 脚边 ≥2 个地过孔**。ST 手册的量化理由：10 mm × 0.5 mm 的走线约 6 nH，在 8 A/1 ns 的 ESD 边沿上寄生电感就能把钳位电压再抬 ~144 V —— 布局错了，钳位指标等于没写。
- D+/D- 以 **90 Ω 差分对**穿过 U6，不换层、不留残桩，两条线在 U6 附近等长；配对关系 **1↔6、3↔4**。

## 10. 明确没有验证 / 未解决的部分（不要读成「已验证」）

1. **ESP32-S3 USB PHY 的引脚电容没有公开数字**：FS 的 100 pF/线预算里，3.5 pF（U6）+ 连接器/走线寄生 + PHY 各占多少只能推算，**需要实测枚举稳定性与 FS 信号质量**（本板是 FS 12 Mbps，没有 HS 眼图这一项）。ST 声称该器件本身满足 USB 2.0、Espressif 参考设计也没在数据线上放电容，这是间接证据，不是实测。
2. **未跑流水线**：布线可行性、DRC、`fabcheck` 可打样性均未验证；本任务是 patch 规格，不是执行结果。
3. **没有系统级 ESD 实测**：IEC 61000-4-2 ±8 kV 接触放电是要在成品上打的；本 patch 只保证器件本身有 level 4 指标、且布局给了正确的泄放路径。
4. **无 VBUS 过压保护**：合规 Type-C 源在无 PD 协商时只给 5 V（本板只有 Rd，没有 PD 控制器），但非合规充电器若给 >6 V，U6 的 VBUS 钳位（VBR 6 V min）会持续导通、可能损坏。要防这个需要 OVP/eFuse，不在本补丁范围。
5. **CC 上无 ESD 器件**（见 `notChanged` 理由）；如果产品要做系统级认证，这是下一个要评估的点。
6. **C7519 供货/价格未核实到当日报价**：只知道它是 Extended Part、本仓库 d12 用过。下单前请在立创复核库存与价格；替代料必须满足 FS UFP 的 100 pF/线预算且 D+/D- 电容差 <10%（本颗 3.5 pF / 0.015 pF 是基准，别换成 60 pF 级的阵列）。
7. **USB 差分阻抗/长度匹配**：本 patch 不改变拓扑，但新增器件与过孔会改变走线，需在 layout 阶段复核 90 Ω 与等长。

## 11. 变更清单

| 文件 | 动作 |
|---|---|
| `designs/mic-esp32s3-v5.json` | 加 `U6`（C7519）；改 4 条连接（USB1.A6/B6/A7/B7 → `*_CONN`）；加 6 条 U6 连接（由实现者执行，本任务不写设计文件） |
| `designs/_catalog.json` | 追加 C7519 一条（建议内容见第 8 节） |
| `designs/fixes/usb.json` | 本补丁规格（已产出） |
| `designs/fixes/usb.md` | 本说明（已产出） |
