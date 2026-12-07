# 3V3 电源轨审查与补丁（power 区）

> 对象：`designs/mic-esp32s3-v5.json`（28 器件 / 27 网络），权威网表 `out/ESP32S3_Wireless_Mic_V5-20261127-115941/Netlist.json`。
> 本文件只读设计，不改设计 JSON；补丁见 `designs/fixes/power.json`。

## 0. 结论（先说人话）

**你的判断在方向上命中了一个真缺陷，但你给的机理和数字都不成立，所以按你的原话「3V3 轨供不出峰值电流」是错的。**

- 峰值电流本身不是问题：1.3 A 级瞬态由电容承担，AMS1117 只需供**均流**；最坏「满幅正弦 + WiFi 100% 占空」持续均流 0.87 A，才刚碰到 900 mA 最小限流。
- 你给的两个数都错：功放 830 mA 是**喇叭负载**峰值，不是电源峰值（电源峰值约 0.97 A，均值 0.50 A）；ESP32-S3 的 **WiFi TX 峰值是 355 mA，不是 500 mA**（500 mA 是乐鑫对「单电源供电器」的选型要求，不是器件峰值）。
- 真正的硬缺陷是：**MAX98357A 数据表强制要求 VDD 就地各有一颗 0.1 uF 和 10 uF，本板 0.1 uF 有（C5，距 U3 边缘 79.5 mil），10 uF 却没有——唯一那颗 C2 在 747 mil ≈ 19 mm 外，还要同时服务另外 3 个 IC（U1/U4/U5）。**
- 真正的功率约束是**热**：5 V→3.3 V、1.7 V 压差下 SOT-223 的 AMS1117 可持续电流只有 0.55~0.65 A（机壳内），1 A 不可能持续。**这一条加电容修不了**，只能限占空/限音量/换拓扑。
- 补丁因此只有 1 颗件：`C11 = 10 uF (C440198)` 贴在 U3 VDD 引脚 100 mil 内。它同时满足 MAX98357A 的旁路要求，并把 3V3 总容值从 10.5 uF 抬到约 20.5 uF（≈ AMS1117 数据表的 22 uF 条件）。**没有加第 2、第 3 颗**，理由见 §4。

## 1. 我核实到的（数值 + 出处）

### 1.1 AMS1117-3.3（本板 U2，SOT-223，立创 C6186）
数据表：<http://www.advanced-monolithic.com/pdf/ds1117.pdf>（8 页；`web_fetch` 不支持 PDF，用 `Invoke-WebRequest` 下载后 pypdf 抽文本，下同）

| 项 | 数据表原文/数值 |
|---|---|
| 输出电流 | "designed to provide up to **1 A** output current"；标题 "1A LOW DROPOUT VOLTAGE REGULATOR" |
| 最小限流 | **0.90 / 1.10 / 1.50 A**（min/typ/max，ΔV=1.5 V 条件）→ 超过 0.9 A 就可能进入限流、3V3 跌落 |
| 压差 | max **1.3 V** @ 0.8 A（typ 1.1 V）；Note 4 明说 >0.8 A 会更高。5 V 进 3.3 V 出有 1.7 V 余量，够用；但 USB 下限 4.75 V 时只剩 1.45 V，长线压降再吃掉一点就危险 |
| 热阻 | SOT-223 **θJA = 90 °C/W**（裸焊盘）；"can vary from **46 °C/W to >90 °C/W**" 取决于铜面积；θJC = 15 °C/W |
| 最大功耗（保证条件） | Note 2："maximum power dissipation of **1.2 W for SOT-223**" |
| 结温 | 工作结温 **-40~125 °C**；过温保护在 165 °C 关断 |
| 输出电容 | "requires an output capacitor as part of the device frequency compensation. The addition of **22 uF solid tantalum** on the output will ensure stability for all operating conditions"；"**larger values ... can be used**" 改善稳定性与瞬态 |
| 静态电流 | 5 mA typ / 11 mA max |

### 1.2 MAX98357AETE+T（本板 U3，TQFN-16-EP，立创 C910544）
数据表：<https://www.analog.com/media/en/technical-documentation/data-sheets/MAX98357A-MAX98357B.pdf>（38 页）

**引脚（TQFN-16，实测网表与之一致）**：1=DIN，**2=GAIN_SLOT**，3/11/15=GND，**4=SD_MODE**，5/6/12/13=N.C.，7/8=VDD，9=OUTP，10=OUTN，14=LRCLK，16=BCLK，EP=17。

**两个 strap 的真实状态（先纠正任务书里的说法）**：

- 本板 U3 引脚 2 = **GND** → 数据表 Table 8：`GAIN_SLOT 接 GND = 12 dB`（不是 15 dB；15 dB 是"经 100k 接 GND"；6 dB 才是接 VDD；悬空 9 dB）。
- 本板 U3 引脚 4 = **3V3** → 数据表 Table 5：`SD_MODE 为高 = 左声道 + 使能`（低=关断；经 210.2k 上拉=右声道；经 634k 上拉=(L+R)/2，VDDIO=3.3 V 时的电阻值）。所以：**12 dB 增益、左声道、功放常开、无法软静音**。
- 注意 `_catalog.json` 里 U3 的 netHint "SD_MODE# 接地选左声道" 是**错的**（接地是关断），设计本身没错，别照 catalog 提示改。
- SD_MODE 直接接自身 VDD 不违反绝对最大额定（VDD ≥ VDDIO 时无需串 2k）。

**输出能力（关键：3.2 W 是 5 V 的数）**：EC 表条件 VDD=5 V、gain=12 dB、THD+N=10%：4 Ω = **3.2 W**；8 Ω = **1.8 W**；8 Ω 且 VDD=3.7 V = **0.93 W**。THD+N=1% 时 4 Ω 只有 2.5 W。→ **本板 3.3 V 供电，4 Ω 满幅约 1.39 W，不是 3.2 W。**

**其它核实项**：绝对最大"Continuous Current In/Out of VDD/GND/OUT_ = **±1.6 A**"（管脚电流不是瓶颈）；扬声器限流 **2.8 A**；静态电流 **2.4 mA typ**（3.7 V）；效率 **92%**（8 Ω、1 W、5 V）。**旁路要求原文**："**Bypass VDD with a 0.1 uF and 10 uF capacitor to GND.** Some applications might require only the 10 uF bypass capacitor… Apply additional bulk capacitance at the ICs if long input traces between VDD and the power source are used."

### 1.3 ESP32-S3（本板 U1 = ESP32-S3-WROOM-1-N16）
- 模组数据表 <https://www.espressif.com/sites/default/files/documentation/esp32-s3-wroom-1_wroom-1u_datasheet_en.pdf> Table 6-4：WiFi **TX 峰值 355 mA**（802.11b 1 Mbps @20.5 dBm，100% 占空）；802.11g 297 mA、11n HT20 286 mA；RX 95~97 mA。BLE TX 峰值 344 mA @20 dBm。
- 芯片数据表 <https://www.espressif.com/sites/default/files/documentation/esp32-s3_datasheet_en.pdf> Table 5-2：VDD3P3 **3.0~3.6 V**（**下限 3.0 V**，即 3V3 只允许掉 0.3 V）；Note 4："If you use a single power supply, the recommended output current is **500 mA or more**"（这就是 500 mA 的真正出处——供电选型要求）。
- 硬件设计指南 <https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32s3/schematic-checklist.html>：单电源 3.3 V、输出 ≥500 mA；**总电源入口至少 10 uF**；**VDD3P3 上"强烈建议加 10 uF"（TX 时电流突增会导致 rail collapse）**，配合 1 uF/0.1 uF；数字电源脚就近 0.1 uF；CHIP_PU 建议 10k+1 uF RC。
- 对照本板：5V 入口有 C1 10 uF ✓；3V3 轨有 C2 10 uF ✓；U1 引脚旁有 C10 100 nF（v5 记录间距 20 mil）✓。**ESP32 这一侧本来就是合规的**——乐鑫自己认为 10 uF 够 ESP32-S3 用。

### 1.4 本板实况（来自权威网表，不是猜）
- 3V3 电容：C2 10 uF（0805 X5R 50 V，GRM21BR61H106KE43L）+ C3/C4/C5/C9/C10 各 100 nF = **10.5 uF 标称**；C8 在 EN 上，不算 3V3。
- 距离（mil，按 `_placement` 坐标算，1 mil=0.0254 mm）：C2→U3 中心 **747 mil ≈ 19 mm**；C2→U2（LDO）300 mil ≈ 7.6 mm；C2→U1 657 mil ≈ 16.7 mm；C5→U3 边缘 79.5 mil；C10→U1 20 mil。
- 3V3 负载：U1（ESP32-S3）、U3（功放）、U4（MEMS 麦）、U5（MPU6050）、R2/R3 各 10k 上拉。
- 器件/网络数：28 / 27，与任务书一致。

## 2. 算术（可复现）

**功放 3.3 V 满幅（4 Ω，12 dB，THD 10%）**
- 输出功率：按数据表 5 V/4 Ω=3.2 W 以 VDD² 缩放 → 3.2×(3.3/5)² = **1.39 W**（理想正弦 VDD²/2R = 1.36 W，两者一致）。
- 喇叭峰值电流：3.3 V/4 Ω = **825 mA**（这就是你的 830 mA 的来源，是**负载**电流）。
- 电源侧：均值 `I = P/(η·VDD)`，η 取 0.80~0.90 → **0.47~0.53 A**；正弦包络的瞬时峰值 ≈ 2×均值（输入电流随 sin² 变化）→ **0.94~1.06 A**（η=0.85 时 0.97 A）。8 Ω 时全部减半：峰值 0.49 A、均值 0.24 A。
- 静态：+2.4 mA。（开关损耗在 300 kHz、输出寄生 100 pF 级别只贡献数百 uA，可忽略。）

**ESP32-S3**：WiFi TX 峰值 **355 mA**（100% 占空），BLE 344 mA。**不是 500 mA。**

**最坏同时峰值**：0.97 + 0.355 + 0.015（麦/IMU/LED/上拉合计约 15 mA）≈ **1.34 A**——数字碰巧接近你说的 1.33 A，但组成不同（功放 0.97 vs 0.83，ESP 0.355 vs 0.500）。
**最坏持续均流**（满幅正弦 + WiFi 100% 占空）：0.497 + 0.355 + 0.015 ≈ **0.87 A** → 刚好在 0.90 A 最小限流之内，所以「供不出持续电流」也不成立；但见下面的热。
**真实音乐**（波峰因数 10~15 dB，正常音量功放均值 30~150 mW）：功放均值 **10~55 mA**，加工频/芯片本体 70~120 mA → 全板 **0.1~0.3 A**，离 0.9 A 很远。

**热（真约束）**：PD = (5.0-3.3)·I = 1.7·I。Tj = TA + PD·θJA ≤ 125 °C：

| TA | θJA=90（裸） | θJA=60（中等铜） | θJA=46（大铜） |
|---|---|---|---|
| 25 °C | **0.65 A** | 0.98 A | 1.28 A |
| 40 °C（手持机壳内） | **0.56 A** | 0.83 A | 1.09 A |
| 50 °C | 0.49 A | 0.74 A | 0.96 A |

再叠加数据表 Note 2 的保证上限 1.2 W ⇒ **任何散热条件下持续电流不要超过 0.70 A**。1 A 对应 1.7 W、θJA=90 时 Tj≈178 °C，会直接过温关断。**「AMS1117 额定 1 A」是器件能力，不是本板 5 V→3.3 V、无散热器、封在手持壳里的可用能力。**

**电容与跌落**：ΔV = ΔI·t/C（t = LDO 环路来不及响应的时间；AMS1117 数据表**没有**给负载瞬态响应时间，所以这是上界估算而非测量）。C=10.5 uF（现有）、20.5 uF（补 C11 后），跌落预算取 0.3 V（ESP32 下限 3.0 V）：

| 电流台阶 | 10.5 uF 允许的 t | 20.5 uF 允许的 t |
|---|---|---|
| 0.355 A（ESP32 TX 起始） | **8.9 us** | **17.3 us** |
| 0.5 A | 6.3 us | 12.3 us |
| 1.0 A（功放满幅峰） | 3.1 us | 6.1 us |

反过来：0.5 A 阶跃、t=10 us、只允许跌 0.2 V，需要 25 uF；0.355 A 同样条件需要 17.8 uF。→ **现有 10.5 uF 只有约 2 倍余量在 LDO 环路 5~8 us 量级时才够；补到 20.5 uF 后余量翻倍。**
**而毫秒级事件电容无能为力**：355 mA×1 ms 掉 0.3 V 需要 **1183 uF**；10 ms 需要 **11.8 mF**。所以「靠加电容供峰值」只对 <10 us 的边沿成立，WiFi 整包（1~12 ms）和 100 Hz 低音包络（约 5 ms）只能由 LDO 硬扛。

## 3. 改了什么、为什么

**只加 1 颗：`C11 = C440198 (GRM21BR61H106KE43L, 10 uF 0805 X5R 50 V)`，1=3V3、2=GND，贴 U3 VDD(7/8) 100 mil 内。** 双用途、都有数据表依据：

1. **满足 MAX98357A 强制旁路**（0.1 uF + 10 uF @ VDD）。现有 C5（100 nF）在 79.5 mil，缺的是 10 uF；C2 在 19 mm 外、且与 4 个 IC 共用，不算"at the IC"。
2. **把 3V3 总容值从 10.5 uF 抬到 20.5 uF**（有效约 18~19 uF，0805 50 V X5R 在 3.3 V 偏压下约 -5~10%），贴近 AMS1117 "22 uF 输出电容"的稳定性/瞬态条件，把上表的允许 t 翻倍。

**为什么不加 5 颗**：上表已经证明 >10 us 的事件靠电容无解（1 ms 要 1183 uF），所以堆容值只是堆成本不解决机理；ESP32 侧乐鑫自己的要求（10 uF 轨电容 + 引脚旁 0.1 uF）本板已满足，再加属于重复。
**为什么不改 GAIN/SD_MODE**：GAIN 从 12 dB 改 6 dB 确实能把满幅功率砍到 1/4，但那是把最大音量砍 6 dB 的产品决策，不是电源修复；SD_MODE 改 GPIO 能软静音，但要占一个 IO、只省 2.4 mA，不值。
**为什么不像常见做法把功放挪到 5 V**：那样确实能拆掉 LDO 的 0.85 W 热、输出回到 3.2 W，但满幅时 5 V 侧电流会到 0.7~0.8 A，超过 Type-C UFP 5.1k 下拉对应的 500 mA 默认预算（现在满幅 5 V 侧已经约 0.45 A，很接近上限）。这是拓扑/产品级决策，应由 v6 连同 USB 预算一起定，本补丁不擅自做。
**成本要说清**：C11 不是"白加"——需要 AMP 段内一对 0805 焊盘 + 局部 3V3 走线/覆铜支路，并让开 SPK_P/SPK_N；属短距离局部重布，**不改板框、不移动 U1/U2/USB1/H1**。另外建议把 U2 TAB 下的 3V3 覆铜加大、有底层地铜时加 4~6 个热过孔，这是降低 θJA 唯一免费手段（见 `power.json` placementNotes）。

## 4. 剩下的风险（补丁修不掉的）

1. **热**：机壳内 40 °C、θJA≈90 时可持续仅 0.56 A；满幅正弦 + WiFi TX 的 0.87 A 会把 Tj 推到 150 °C 以上 → 过温关断/音频断续。缓解：限音量（固件）、用 8 Ω 喇叭（电流减半）、或 v6 换 buck / 把功放挂 5 V。**这不是电容能修的。**
2. **AMS1117 环路稳定性**：数据表只给"22 uF 钽"的条件，电源是 10 uF 陶瓷（ESR 极低），补到 20.5 uF 仍是陶瓷。必须样机实测 3V3 纹波/振铃（满幅音频 + WiFi 同时）。
3. **USB 500 mA 预算**：满幅播放时 5 V 侧约 0.45 A，已贴边；弱 USB 源/长线会同时压低 AMS1117 的 1.7 V 余量（4.75 V 时仅 1.45 V，再掉就可能掉出调整区）。
4. **3.2 W 的产品预期**：3.3 V 下只有约 1.39 W；catalog/文案里的 3.2 W 是 5 V 条件，别写进规格书。
5. **SD_MODE 常开**：无法软静音，上电 pop 依赖器件内部抑制；功放静态 2.4 mA 常驻。

## 5. 我核实到的 / 我没能核实的

**我核实到的**
- AMS1117：1 A 额定、限流 0.9/1.1/1.5 A、压差 max 1.3 V@0.8 A、SOT-223 θJA 90（46~90 有铜）、SOT-223 保证功耗 1.2 W、Tj 125 °C、22 uF 输出电容表述。
- MAX98357A：TQFN 引脚定义；GAIN_SLOT=GND→12 dB 的表；SD_MODE 高=左声道/低=关断 的表；0.1 uF+10 uF 旁路要求；3.2 W 是 5 V/4 Ω 且 8 Ω 3.7 V 只有 0.93 W；管脚连续电流 ±1.6 A、限流 2.8 A、静态 2.4 mA。
- ESP32-S3：WiFi TX 355 mA、BLE 344 mA；VDD3P3 3.0~3.6 V；单电源建议 ≥500 mA；硬件指南要求 10 uF@VDD3P3 + 入口 10 uF + 0.1 uF 就近。
- 本板：U3 pin2=GND(GAIN)/pin4=3V3(SD_MODE)；3V3 上 6 颗电容共 10.5 uF；C2 距 U3 747 mil；C5 距 U3 79.5 mil；C10 距 U1 20 mil。
- 我的算术（§2）全部由上面的数据表数值推导，可复现。

**我没能核实的**
- **AMS1117 的负载瞬态响应时间/环路带宽**：数据表完全没有给，所以我只能用 ΔV=ΔI·t/C 给上界，t 取 2~20 us 做敏感性分析；"补到 20.5 uF 够不够"最终只能靠示波器实测 3V3 在满幅音频 + WiFi TX 下的最低点。
- **10 uF 0805 X5R 50 V 在 3.3 V 下的实际容值**（Murata 直流偏压曲线没抓到）：按经验估 -5~10%，有效值未实测。
- **扬声器阻抗**：H1 只是 2P 排针，4 Ω 还是 8 Ω 由外接喇叭决定；4 Ω 是最坏假设，8 Ω 时电流减半。
- **AMS1117 die 与封装来源**：立创 C6186 标注 Advanced Monolithic Systems，但市面上 AMS1117 多为兼容仿制，θJA/限流的实际分布可能比数据表更散；数据表数值只能当典型保证用。
- **本板实际 θJA**：取决于 TAB 铜面积、层数、机壳；我只有"46~90 °C/W"这个数据表区间，没有实测。
- **满幅音乐的真实均流**：取决于固件音量/内容，我没有播放样本可测。

## 6. 复现

- 数据表：`Invoke-WebRequest` 下载上述 4 个 PDF 到临时目录 → pypdf 抽文本（`web_fetch` 对 `application/pdf` 直接报 unsupported content type，只能这么拿）。抽出的文本与行号可复核。
- 板级事实：`out/ESP32S3_Wireless_Mic_V5-20261127-115941/Netlist.json` 的 `components[].pinInfoMap` 与 `designs/mic-esp32s3-v5.json` 的 `connections`，两者一致。
- 补丁校验：`power_verify.py`（本次运行于 `F:\cache\temp\powerfix`，不落工作区）检查 JSON 结构、lcsc 是否在 `_catalog.json`、位号是否与设计冲突、pin 净名是否存在于网表、加完后 3V3 电容清单与总容值，26 项全部通过、退出码 0。
