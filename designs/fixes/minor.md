# 小缺陷补丁（minor 区）：LED 限流、按键上拉、按键去抖

> 只改 `fixes/minor.json` / `fixes/minor.md`。设计 JSON、`run-all.ps1`、LCEDA Pro 一律没动。
> 与 power / i2c / usb / battery 四区的边界：3V3 上加电容、USB、电池、I2C 一律不碰；重叠项只报告（见 §4、§5）。

## 0. 结论（先说人话）

1. **D1 指示灯确实太暗**：KT-0805G 的 Vf 是 **2.6~3.1 V @ 5 mA**（不是常见「绿光 2.0 V」的想象值），1 kΩ 在 3.3 V 上只出 **0.20~0.70 mA**，约为数据表特征电流的 1/7~1/25。改 **100 Ω（C25076）** → 1.9~6.9 mA（典型 4.4 mA），落进 2~5 mA 目标。
2. **SW1/SW2/SW3 没有外部上拉**：内部上拉是 **45 kΩ typ、Min/Max 均为「—」**（无保证值），给按键 73 µA 湿润电流、约 0.82 V 噪声余量——**电气上够用，所以不是「必需」；但推荐外挂 3×10 kΩ**（无保证值 + 复位后到固件初始化前是高阻 + 与 SW4/SW5 的 10 k 一致 + 把湿润电流余量从 7.3× 提到 33×）。补丁给 **R12/R13/R14**（R8~R11 已被 battery 补丁占用，见 §6）。
3. **不加硬件 RC 防抖**：该类轻触开关抖动 max 5 ms（典型 ~1 ms），软件 1 ms 采样 + 连续 10 次一致（10 ms）就是 ≥2× 抖动的确定判决；RC 只是低通、不能判决，加了只会牺牲 PTT 延迟和 3 颗电容。
4. **SW4/SW5 复核为合规**：R3=10 kΩ 上拉 GPIO0 与 Espressif 推荐一致且 GPIO0 上没电容（对）；R2=10 kΩ 与推荐逐字一致；C8=100 nF 比推荐 1 µF 小 10 倍，但 **tSTBL=1.386 ms、tRST=288 µs 都 ≥ 数据表 50 µs 下限**（27.7× / 5.8×），判为合规不改。
5. **MPU6050 的 CPOUT 2.2 nF、REGOUT 100 nF 两个值都对**（对数据表 §7.3 BOM 逐条核）；但 **VLOGIC 缺一颗 10 nF**，属 3V3 加电容 → 只报告不补（§4.1）。

## 1. 缺陷一：D1 电流太小（改 R1）

### 1.1 取到的数据表数字

KT-0805G（湖北匡通 / Hubei KENTO，0805 翠绿，LCSC **C2297**）：

- 数据表：<https://datasheet.lcsc.com/datasheet/pdf/de342fde3322df0797012cd7a04e2194.pdf?productCode=C2297>（Rev A.0，2018-12-06，11 页）
- 商品页（参数可点开复核）：<https://www.lcsc.com/product-detail/C2297.html>

| 参数 | 值 | 测试条件 | 出处 |
|---|---|---|---|
| 正向电压 VF | **min 2.6 V / max 3.1 V**（无 typ；容差 ±0.05 V） | IF = **5 mA** | 数据表 §5 光电参数 |
| VF 分档 | VM 2.6~2.7 / VN 2.7~2.8 / VO 2.8~2.9 / VP 2.9~3.0 / VQ 3.0~3.1 V | IF = 5 mA | §6.2 |
| 光强 IV | 175 ~ 430 mcd | IF = 5 mA | §5 / §6.1 |
| 主波长 / 视角 | 513~528 nm / 120° | IF = 5 mA | §5 |
| 直流正向电流 IFmax | **30 mA** | — | §4 最大绝对额定值 |
| 功耗 Pdmax | **100 mW** | — | §4 |

> 注：LCEDA/网表里这颗料的 `Forward Current = 5mA` 就是数据表的**特征测试电流**，不是最大值（最大值 30 mA）。用 1 kΩ 时实际工作点离 5 mA 很远。

ESP32-S3 侧（用到的两个数）：GPIO14 高电平输出 IOH typ 40 mA（VOH ≥ 0.8×VDD = 2.64 V，PAD_DRIVER=3），IIH/IIL ≤ 50 nA —— 数据表 v2.2 Table 5-4（第 65 页），<https://documentation.espressif.com/esp32-s3_datasheet_en.pdf>。

### 1.2 算术

驱动拓扑（网表实测）：`U1.22(LED_A=GPIO14) → R1 → D1.A(LED_R) → D1.K → GND`，即 GPIO 高电平拉电流点亮。GPIO 内阻由 IOH/VOH 反推 ≤ (3.3−2.64)/40 mA ≈ **16.5 Ω**，4 mA 时压降 ≤ 0.07 V，下面按 0.01~0.1 V 计。

**改前（R1 = 1 kΩ）**：

```
I = (3.3 V − VF − V_GPIO) / 1000 Ω
  VF=2.6 V → (3.3−2.60−0.01)/1000 = 0.69 mA
  VF=2.85 V→ (3.3−2.85−0.01)/1000 = 0.45 mA   ← 典型
  VF=3.1 V → (3.3−3.10−0.01)/1000 = 0.20 mA
```

即 **0.20~0.70 mA**，是数据表 5 mA 特征点的 1/7~1/25。按光强随电流近似线性（5 mA 时 175~430 mcd），0.45 mA 只剩约 **17~43 mcd**——室内暗处能看见，但作为「状态指示灯」偏暗；若拿到 VQ 档（3.0~3.1 V）而 3V3 又偏低（ESP32-S3 允许掉到 3.0 V），几乎点不亮。
（严格说 0.5 mA 时 VF 会比 5 mA 时低约 0.1~0.15 V，真实电流在上半段 ~0.6~0.8 mA，仍远低于 5 mA，结论不变。）

**改后（R1 = 100 Ω）**：

```
VF=2.6 → 6.9 mA    VF=2.8 → 4.9 mA    VF=3.0 → 2.9 mA
VF=2.7 → 5.9 mA    VF=2.9 → 3.9 mA    VF=3.1 → 1.9 mA
典型 VF=2.85 → (3.3−2.85−0.01)/100 = 4.4 mA   ← 目标中心
```

- 目标取 **2~5 mA、标称 4 mA**：这是状态指示灯在室内可读、又不浪费电池的常规区间；100 Ω 让典型档 4.4 mA 正中目标（比 120 Ω 的 3.3 mA 更亮，比 82 Ω 的最坏档 8.4 mA 更安全）。
- 绝对上限（安全校核）：把 GPIO 内阻、LED 增量电阻全部当 0 的最坏情况 I ≤ (3.6 V − 2.60 V)/100 Ω = **10.0 mA**，仍 < IFmax 30 mA（3× 余量）；此时 LED Pd ≤ 10 mA×2.6 V = **26 mW** < 100 mW，R1 自身 ≤ (10 mA)²×100 Ω = **10 mW** < 62.5 mW（C25076 额定）。→ 任何分档、任何允许的轨压都不会过流。
- R1 自身：P = I²R = (6.9 mA)²×100 Ω = **4.8 mW** < 62.5 mW（C25076 额定），GPIO 拉电流 6.9 mA ≪ IOH 40 mA。
- 这个值不能对所有分档都落在 2~5 mA：**VF 分档跨度 0.5 V 与 3.3 V 轨的可用余量 0.2~0.7 V 同量级**，任何单颗电阻都做不到；100 Ω 是把「典型档命中 2~5 mA、全档 1.9~6.9 mA、不超绝对最大值」三者折中的解。见 §4.4。

### 1.3 改动

| 位号 | 原值/原料 | 新值/新料 | 理由 |
|---|---|---|---|
| R1 | 1 kΩ / C11702（0402WGF1001TCE） | **100 Ω / C25076（0402WGF1000TCE，±1%，62.5 mW，0402）** | 4.4 mA 典型；同厂同系列同封装，BOM 不新增料号族 |

**C25076 是我在真实页面核过的**：<https://www.lcsc.com/product-detail/C25076.html> → JSON-LD `name=UNI-ROYAL 0402WGF1000TCE, mpn=0402WGF1000TCE, desc=100Ω ±1% 62.5mW 0402`。`_catalog.json` 里没有 100 Ω，按任务要求给已验证编码。（该页没有标注「JLC 基本库/扩展库」归类，下单前在 JLC 系统确认一次；同厂同系列的 C11702 是基本库，这颗 100 Ω 是常用基本值，但我不把没核到的写成已核到。）

## 2. 缺陷二：SW1/SW2/SW3 没有外部上拉

### 2.1 官方数字（ESP32-S3）

| 项目 | 值 | 出处 |
|---|---|---|
| 内部弱上拉 R_PU | **45 kΩ typ**，**Min = —，Max = —**（只给典型值，无容差/无保证端点） | 芯片数据表 v2.2 **Table 5-4**（第 65 页）；模组数据表 v1.8 **Table 6-3**（第 27 页） |
| 输入漏电流 IIH / IIL | **≤ 50 nA** | 同上 Table 5-4 |
| VIL / VIH | ≤ 0.25×VDD（**0.825 V**）/ ≥ 0.75×VDD（**2.475 V**） | 同上 Table 5-4 |
| 复位后默认态 | GPIO11/12/13：复位时 **无 IE 无 WPU**，复位后 **仅 IE**（不打开上拉） | Espressif 硬件设计指南「GPIO → IO Pin Default Configuration」表 |
| 官方对「高阻未用/未配」脚的说法 | 「建议加上下拉电阻，**或在软件初始化时打开内部上拉**」 | 同上「GPIO」一节 |

数据表：<https://documentation.espressif.com/esp32-s3_datasheet_en.pdf>、<https://documentation.espressif.com/esp32-s3-wroom-1_wroom-1u_datasheet_en.pdf>；硬件设计指南（HTML，可直接点开）：<https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32s3/schematic-checklist.html>

### 2.2 三项算术（漏电 / 噪声容限 / 湿润电流）

**(a) 漏电流**：脚上只有 IIL/IIH ≤ 50 nA。

- 内部 45 kΩ：开路电平 = 3.3 − 50 nA×45 kΩ = **3.2978 V**（比 VIH 2.475 V 高 823 mV）。
- 外部 10 kΩ：3.3 − 50 nA×10 kΩ = **3.2995 V**（高 825 mV）。→ 两者都无问题。

**(b) 噪声容限**：按分压算「按下」时的脚电压（开关接触电阻按 ≤0.5 Ω 取最坏，Omron B3F 接触电阻 ≤100 mΩ 量级）：

- 内部 45 kΩ：V = 3.3×0.5/(45000+0.5) = **37 µV** ≪ VIL 0.825 V → 低电平余量 **824.96 mV**。
- 外部 10 kΩ：V = **165 µV** → 余量 **824.8 mV**。
- 节点时间常数 τ=R×C_node（C_node 取 ~10 pF：焊盘+走线）：45 kΩ→450 ns，10 kΩ→**100 ns**；两者都远快于 1 ms 采样周期，也远快于 5 ms 抖动。耦合噪声（1 pF 串入 10 pF、3.3 V 阶跃 → ~0.3 V 毛刺）在 3τ=1.35 µs / 0.3 µs 内衰减，10 ms 软件防抖一律判掉。→ **噪声余量不是决定项**。

**(c) 接触湿润电流**（决定银触点能否击穿硫化膜）：

- 内部 45 kΩ：3.3 V / 45 kΩ = **73.3 µA**。
- 外部 10 kΩ：3.3 V / 10 kΩ = **330 µA**。
- 参照同规格 3×4/3×4 mm 轻触开关（Omron B3F 系列，**本板按键 C2832146 无原厂 datasheet**，只能拿它作同规格参照）：rating 1~50 mA 3~24 VDC，**minimum applicable load 10 µA @ 1 VDC**，**bounce time 5 ms max**。数据表：<https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf>
- 余量：内部 73.3 µA = **7.3×** 最小负载；外部 330 µA = **33×**。→ **都过线，内部上拉不算「不湿润」**。

### 2.3 判定：**推荐（recommended），不是必需**

算术上内部 45 kΩ 够用（73 µA > 10 µA、余量 0.82 V），所以「必需」说不出口。但推荐外挂 10 kΩ，理由三条、都可量化：

1. **R_PU 没有保证值**：数据表只给 45 kΩ typ，Min/Max 是「—」。板级设计不能把「按键能被可靠拉低/拉高」建立在一个无端点保证的参数上；10 kΩ 把电流余量从 7.3× 提到 33×，并把节点阻抗降 4.5×。
2. **复位后到固件初始化前是高阻**：IO 默认表里 GPIO11/12/13 复位后只有 IE、没有 WPU。这段时间脚是浮空的；外置上拉让板子在「任何固件、任何时刻」都有确定电平（含 ROM/USB 下载模式、固件跑飞复位后）。
3. **一致性**：SW4(BOOT) 已有 R3 10 kΩ、SW5(RST) 已有 R2 10 kΩ；三颗用户键用同一颗 10 kΩ 料（C25804，BOM 已有，0603 基本库），不新增料号，5 个按键的上拉处理统一。

**成本**：3 颗 0603 10 kΩ（同 BOM 现成料）+ 3 条短的 3V3 支路，见 `minor.json.placementNotes`。若 lead 决定省这 3 颗，删掉 `add` 即可——功能仍成立，但要接受「依赖固件显式打开内部上拉、且 R_PU 无保证值」。

### 2.4 SW4(BOOT) / SW5(RST) 复核（不是假设）

| 项 | 板上 | Espressif 要求 | 判定 |
|---|---|---|---|
| EN 上拉 | R2 = 10 kΩ → 3V3 | 「CHIP_PU 不得悬空；推荐 RC 延时 R=10 kΩ、C=1 µF」 | **一致** ✔ |
| EN 电容 | C8 = 100 nF → GND | 推荐 1 µF（并说明「specific parameters should be adjusted based on power-up timing」）；硬下限 tSTBL≥50 µs、tRST≥50 µs | **合规**：tSTBL = −RC·ln(1−0.75) = **1.386 ms**（27.7×），tRST = −RC·ln(1−0.25) = **288 µs**（5.8×），RC = 10 kΩ×100 nF = 1 ms。比名义推荐小 10×，但满足下限 → 判「合规、不改」，见 §5 第 2 条 |
| GPIO0 上拉 | R3 = 10 kΩ → 3V3 | 「It is recommended to place a pull-up resistor at the GPIO0 pin」 | **一致** ✔ |
| GPIO0 电容 | 无 | 「Do not add high-value capacitors at GPIO0，否则可能进下载模式」 | **正确** ✔（C8 在 EN 上，不在 GPIO0） |
| 按键接法 | SW4/SW5：pin1→信号、pin2→GND；SW1~3 同 | 对地按键 + 上拉 | **一致** ✔（BOOT 按下低电平进下载；RST 按下拉低 EN） |

（GPIO0 复位时另有内部 WPU 45 kΩ，与 R3 并联 ≈ 8.2 kΩ；按下 SW4 时流过触点 3.3 V/8.2 kΩ ≈ 0.40 mA、脚电压 ≈ 0.2 mV（≪VIL 0.825 V），满足 3 ms 保持时间 tH。）

## 3. 缺陷三：要不要硬件 RC 防抖？——不要

- **抖动事实**：本类 3×4 mm 轻触开关典型抖动 ~1 ms；同规格参照件 Omron B3F 数据表给 **bounce time 5 ms max**。软件必须按 5 ms 上限设计。
- **软件方案（本补丁前提，写进补丁作为 firmware 约束）**：按键任务 1 ms 采样（≥1 kHz），状态变化需**连续 10 次读数一致（10 ms）**才确认 → 防抖窗口 = **2× 5 ms 上限**；用 ESP-IDF 的 `espressif/button`（iot_button）组件也行（防抖按 tick 配置，10~50 ms 量级）。PTT 的判定延迟 ≤10 ms，相对 I2S/音频链路延迟可忽略。
- **硬件 RC 为什么不做**：RC 只是低通，不做判决。10 kΩ+100 nF（τ=1 ms）只能把 5 ms 抖动串削小，节点仍会在阈值附近多次穿越；要真消抖得 τ≫抖动（10 kΩ+1 µF，τ=10 ms）+ 施密特整形，代价是：PTT 按下/松开各多 10~20 ms 延迟、3 颗电容、3 处布局面积，而且**软件已经免费做了更好的事**（状态机可区分短按/长按/双击）。所以 SW1~SW3 不加 RC。
- **SW4 也不加**（`GPIO0` 有明确禁令：不要加大电容）。**SW5 上的 C8 不是防抖件**，是 §2.4 的上电复位 RC，保留。
- 代价说清：这意味着**固件必须做防抖**。如果最终固件团队无法保证（例如按键走的是裸 GPIO 中断且无软件滤波），那就必须回头加 RC——但正确做法还是改固件，而不是用 3 颗电容把问题埋进硬件。

## 4. 同类的其它数值缺陷（只报告，**不改**）

### 4.1 U5 MPU6050 的 VLOGIC(pin8) 缺独立 10 nF 旁路 —— 值级偏差，属 3V3 加电容，**留给别人**

MPU-6000/6050 数据表 **§7.3 Bill of Materials for External Components**（文档号 InvenSense **PS-MPU-6000A-00**；TDK/InvenSense 原站直链现在会跳到搜索页、脚本取不到 PDF，故用镜像：<https://components101.com/sites/default/files/component_datasheet/MPU6050-DataSheet.pdf>，页内「PS-MPU-6000A-00」与 §7.3 表可核对）：

| 数据表位号 | 用途（引脚） | 规定值 | 板上 |
|---|---|---|---|
| C1 | Regulator Filter（pin10 REGOUT） | X7R 0.1 µF ±10% 2 V | **C6 = 100 nF X7R 50 V ✔** |
| C2 | VDD Bypass（pin13） | X7R 0.1 µF ±10% 4 V | **无独立件**：与 VLOGIC 共用 C4 一颗 100 nF |
| C3 | Charge Pump（pin20 CPOUT） | **2.2 nF** ±10% 50 V | **C7 = 2.2 nF C0G 100 V ✔** |
| C4* | VLOGIC Bypass（pin8，*MPU-6050 only） | **10 nF** ±10% 4 V | **缺失** |

pin8(VLOGIC) 与 pin13(VDD) 在 QFN-24 上分居两侧，一颗 C4 100 nF 不可能同时「就近」两脚。补这颗等于**给 3V3 加电容**，与 power 区重叠 → **本补丁不写**，建议由 power（或后续 IMU 区）在 U5 西/北侧补 1 颗 10 nF（需另验 LCSC 码，本次未验）。
结论：**题目问的 CPOUT 2.2 nF、REGOUT 100 nF 都正确**；「100 nF 颗数」对 U5 不够——两颗电源脚应有 2 颗旁路（0.1 µF + 10 nF），现在只有 1 颗。

### 4.2 100 nF 去耦「颗数」逐 IC 结论

| IC | 电源脚数 | 数据表要求 | 板上 | 判定 |
|---|---|---|---|---|
| U1 ESP32-S3-WROOM-1 | 1（pin2 3V3）+ 3 GND | 参考图 22 µF+0.1 µF（指南另说 3V3 上强烈建议 10 µF） | C10 100 nF 就近（v5 审计 20 mil）+ C2 10 µF | **颗数够**；bulk 距离 657 mil 的问题已在 power 区记录 |
| U2 AMS1117-3.3 | 1（pin2/TAB=VOUT） | 需输出电容作频率补偿，22 µF 固体钽「保证所有工况稳定」 | C1 10 µF（入）+ C2 10 µF（出）+ C3 100 nF | **100 nF 颗数够**；10 µF vs 22 µF 见 §4.3 |
| U3 MAX98357A | 2（pin7/8 VDD）+ 4 GND+EP | 「Bypass VDD with a 0.1 µF and 10 µF capacitor to GND」 | C5 100 nF 就近；10 µF 在 747 mil 外 | **原来缺就地 10 µF** → power 补丁 C11 已补 ✔（我不重复认领） |
| U4 DMM-4026 MEMS 麦 | 1（VDD pin3） | 典型 0.1 µF（该料无原厂 datasheet） | C9 100 nF 就近 ✔ | **够** |
| U5 MPU6050 | **2**（VDD 13 + VLOGIC 8） | 4 颗：REGOUT 0.1 µF / VDD 0.1 µF / CPOUT 2.2 nF / VLOGIC 10 nF | C4 100 nF（共用）+ C6 ✔ + C7 ✔ | **差 1 颗 10 nF** → 见 §4.1 |

### 4.3 已在别的补丁里、我只复核不重复认领

> **前提提醒**：`battery.json`（后到）把 **U2 由 AMS1117-3.3 换成 TPS63031DSKR** 并对 U1 做了改动。若 lead 采纳 battery 的 U2 替换，则下面第 1 条（AMS1117 输出 22 µF）与 §4.2 里 U2 那一行的「22 µF 钽」判据**随之失效**，改由 battery 区按 TPS63031 数据表重核——我对 AMS1117 的数值复核只在「U2 仍是 AMS1117」时成立。同理 §5 第 2 条（EN RC 是否升到 1 µF）在电池方案下更应由 battery 按新上电斜率复核。

- **AMS1117 输出电容**：数据表原文 "requires an output capacitor as part of the device frequency compensation. The addition of **22 µF solid tantalum** on the output will ensure stability for all operating conditions"（<http://www.advanced-monolithic.com/pdf/ds1117.pdf>）。板上 C2 = 10 µF X5R 陶瓷。`power.json` 已把 3V3 总容值抬到约 20.5 µF 并把「仍是全陶瓷、环路稳定性未实测」写进 risks；我复算一致。
- **MAX98357A VDD 0.1 µF+10 µF**：<https://www.analog.com/media/en/technical-documentation/data-sheets/MAX98357A-MAX98357B.pdf>。`power.json` 的 C11（10 µF 到 U3 VDD 100 mil 内）已覆盖。
- **U1 的 10 µF bulk 距 U1 657 mil**：power 区已记录（Wi-Fi TX 355 mA 峰值时靠 C10 100 nF 不够，需更近的 bulk）。我复算一致，不改。

### 4.4 D1 的 VF 分档与 3.3 V 轨本身不匹配（器件级，阻值修不彻底）

KT-0805G 的 VF 分档是 2.6~3.1 V，3.3 V 轨只剩 0.2~0.7 V 余量。拿到 VQ 档（3.0~3.1 V）时哪怕 100 Ω 也只有 1.9~2.9 mA，且 3V3 掉到 3.0 V 就可能完全不亮。**这是「3.3 V 驱 525 nm 绿光」的固有限制**，不是这次的阻值选错；若下一版要亮度一致/低压可见，应换低 VF 绿 LED（VF≤2.4 V 档）或改由 5 V 驱动（后者要改拓扑，本次不做）。

### 4.5 非数值类、仅提示：按键料号在 LCSC 商品页不存在

SW1~SW5 的 **C2832146** 打开 <https://www.lcsc.com/product-detail/C2832146.html> 是 404（title「Page Not Found | LCSC」）；`C2875567`(MEMS 麦)、`C2912107`(MPU) 同样 404——这是 LCEDA 私有库编号，不是立创可下单编号。`docs/PROJECT-STORY.md` 也写明「器件来自 LCSC 社区上传件（MEMS 麦、IMU、按键）无原厂 datasheet」。所以本文的按键算术用的是同规格 Omron B3F 参照；**实际料件的接触电阻/最小负载/抖动时间投产前必须按实物 datasheet 复核，并换成可订购编号**（不属本区，不写进补丁）。

## 5. 我核实了「本来就对」的（和改了一样重要）

1. **R2 = 10 kΩ on EN**：与 Espressif 推荐 RC 的 R 值逐字一致，EN 无悬空。
2. **C8 = 100 nF on EN**：满足 tSTBL/tRST 两个 50 µs 下限（1.386 ms / 288 µs），比名义 1 µF 小 10 倍但**不是缺陷**；若 battery/power 改慢上电斜率，应由他们按 1 µF 复核（EN RC 是上电时序问题，不是本区能单方面定的）。
3. **R3 = 10 kΩ on GPIO0 + GPIO0 上无电容**：符合「GPIO0 建议上拉、禁止加大电容」。
4. **C6 = 100 nF on REGOUT(10)**、**C7 = 2.2 nF on CPOUT(20)**：与 MPU6050 数据表 §7.3 BOM 完全一致（C7 用 C0G 还优于要求的 X7R）。
5. **R4/R5 = 5.1 kΩ ±1% 各下拉 CC1/CC2**：符合 USB-C UFP 的 Rd=5.1 kΩ±5%（只做数值复核，USB 区的事没动）。
6. **D1 极性/驱动方向**：GPIO14 → R1 → 阳极 → 阴极 → GND，高电平点亮，正确。
7. **按键拓扑**：5 颗都是 pin1→信号、pin2→GND，配对的上拉都接 3V3，正确。

## 6. 我留给其它 agent / 没做的

| 项 | 为什么不做 | 给谁 |
|---|---|---|
| U5 VLOGIC 10 nF 旁路 | 属于「给 3V3 加电容」，与 power 区重叠 | power（或 IMU 归属方），见 §4.1 |
| AMS1117 22 µF / U1 就近 bulk / U3 VDD 10 µF | power 补丁已覆盖（C11 + risks） | power，见 §4.3 |
| EN RC 是否升到 1 µF | 取决于 battery/power 改后的上电斜率 | battery / power，见 §5 第 2 条 |
| USB D+/D- 串阻/ESD、CC 侧其它项 | USB 区 | usb |
| I2C 上拉 | i2c 补丁已占 R6/R7 | i2c |
| 按键料号换成可订购编号 | 采购/选型，不是数值缺陷 | lead / 采购，见 §4.5 |
| 设计 JSON 修改、重跑流水线 | 明确禁止 | lead |

**编号占用提示（合并时必读）**：i2c 补丁占 **R6/R7**，battery 补丁占 **R8/R9/R10/R11**（并占 U6/H2/D2~D5/L1/C12~C17，其中 U6 与 usb 补丁撞号——那是 battery/usb 两个补丁之间的问题，不属我）。
本补丁原拟 R8/R9/R10，发现撞号后改用 **R12/R13/R14**；usb 补丁若也要加串联电阻/上拉，请从 **R15** 起编，由 lead 统一分配。若 lead 合并时又改了 battery 的编号，只需把 R12/R13/R14 整体换成当时的空号，引脚/网络映射不变。

## 7. 复现方法（数据怎么取的）

1. **PDF 数据表**：`web_fetch` 对 `application/pdf` 直接报 `unsupported content type`，所以用
   `Invoke-WebRequest -OutFile` 下载 + `pypdf`/`pdftotext` 抽文本（Espressif 官方 `www.espressif.com` 直链对脚本 403，可改用 `documentation.espressif.com` 直链）。
2. **LCSC 商品参数**：商品页 HTML 里的 `application/ld+json`（`@type=Product` / `PropertyValue`）直接含 mpn、Vf、光强等，用正则取；`datasheet.lcsc.com` 的 PDF 链接也在同一页里。C25076 的 100 Ω 就是这样核的：`name=UNI-ROYAL 0402WGF1000TCE / mpn=0402WGF1000TCE / desc=100Ω ±1% 62.5mW 0402`。
3. **板级事实**：`out/ESP32S3_Wireless_Mic_V5-20261127-115941/Netlist.json` 的 `components[].pinInfoMap` 与 `designs/mic-esp32s3-v5.json` 的 `connections` 逐条对过（R1/D1 极性、SW1~5 两端、U5 pin8/13/10/20、U1 pin19~22/27）。
4. **算术**：见 §1.2、§2.2、§2.4，全部给了代入的数字与公式，可复算。
