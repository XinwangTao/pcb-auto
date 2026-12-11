## 9.20 · `_copperVoids` 第一次被构建验证：Slot Region 10 → 3 → 0

### 起点：查 `Mic_V3` 剩下的 3 条 `Slot Region` 叶子

第 23 轮重建 `Mic_V3` 后剩 18 条 DRC 叶子，其中 3 条是 `Slot Region to Track`。
按 §9.11 的思路追同一个机制（NPTH 定位柱），结果**完全同构**：

| 项 | 值 |
|---|---|
| `Drill_NPTH_Through.DRL` T01 | **0.60000 mm**（= 23.62 mil） |
| 柱心 | (186.54, −2674.17) / (186.54, −2445.83) |
| DRC 报的障碍物 bbox | [174,−2686,199,−2662] / [174,−2458,199,−2434] |
| 障碍物中心 | (186.5, −2674) / (186.5, −2446) |
| **中心距** | **< 1 mil** |

这是 TYPE-C 的 0.6mm 定位柱，被 DRC 记成 `Slot Region to Track` ——
与 §9.11 在 `esp32-usbc` 上查明的机制**同一件事**。

第 3 条叶子来自 MEMS 硅麦的封装开口（`obBBox [642,−240,658,−223]`，属 U4）。
`pipeline3.js` L4553-4572 的注释里**早就记着这个实测**
（「v5 的 U4 是 MEMS 硅麦，封装内部自带一个 17x17mil 开口」）——
`_copperVoids` 这个字段本来就是为它设计的。

### 关键前置：这次我**先验证坐标系**再动手

第 19 轮在 `USBC_Power_ESD` 上加过同样的盒子，对照实验证明**无用** ——
因为坐标取自走了 `expand` 的产物，坐标系不同。

这次先实测（`out/_probe/measure-expand-origin4.mjs`）：

```
产物板 1625×3700 vs 设计 1300×3700（走了 expand x-only）
26 / 26 个器件：dx、dy 全部 < 0.02 mil
⇒ expand 只加板框，不移动器件，原点不动
```

**所以 `_copperVoids` 可以直接用 slotGeoCmp / 钻孔给出的坐标。**

（顺带发现一个真缺陷：`PnP.csv` 是 **UTF-16LE**，字符之间有空字节 ——
我前两次按 UTF-8 读，解析出 0 个器件。而且空数组的 `.every()` 返回 `true`，
于是「一个都没比对」被打印成「✓ 原点不动」。这是同一个「空集合 + 通过」形状的第 N 次。）

### 三条禁布区（每个都写实测出处）

盒子 = **特征本身**；`inflateMil` = **工艺净距**（两个量分开记，
这是 L4571-4572 注释的明确要求）。

| # | 盒子 | inflate | kind | owner |
|---|---|---|---|---|
| ① | [175,−2686,198,−2662] | 11.811 | `npth-post` | — |
| ② | [175,−2458,198,−2434] | 11.811 | `npth-post` | — |
| ③ | [642,−240,658,−223] | 11.811 | `package-void` | U4 |

### 构建验证：三次对比（这是唯一有效的验证）

| 构建 | 板尺寸 | DRC 叶子 | 其中 `Slot Region` | `copperVoids` |
|---|---|---|---|---|
| 2026-11-26（无任何机制） | 1625×**4625** | 33 | **10** | 无 |
| 2026-12-08T03:16（只修天线） | 1625×3700 | 18 | **3** | 无 |
| 2026-12-08T03:41（加 3 条禁布区） | 1625×3700 | **7** | **0** | **3/3 建成** |

```
copperVoids: {declared: 3, built: 3, skipped: 0}
  #0 box=[175,-2686,198,-2662] keepoutBox=[163,-2698,210,-2650] padsIn=0
  #1 box=[175,-2458,198,-2434] keepoutBox=[163,-2470,210,-2422] padsIn=0
  #2 box=[642,-240,658,-223]   keepoutBox=[630,-252,670,-211]   ownerCheck=inside padsIn=0
```

**`Slot Region to Track` 从 10 → 3 → 0。** 这是 `_copperVoids` 机制第一次在
NPTH 定位柱上被**构建验证**：

- §9.11 只在 `esp32-usbc` 上做过（n=1）
- §9.18 的 `USBC_Power_ESD` 对照实验**证明那次是假阴性**
- 现在 `Mic_V3` 是第二个真正奏效的样本，且是**从 10 条降到 0**，幅度明确

剩余 7 条全是 `SMD Pad to Track`（布线类），与几何无关。
`fabcheck` 仍 exit 1（`drc.leaves.open`）—— **如实记录，不装作通过**。

### 第 79 道闸门 `test/coppervoids-built.mjs`

「声明了 3 条、遥测说 built 3」还不够。四条判据：

| # | 判据 | 抓什么 |
|---|---|---|
| ① | 每个声明都有建成记录，且盒子**逐字段相符** | built 数对了但盒子位置错 |
| ② | 建成的禁布区不许压住焊盘（`padsIn === 0`） | NO_WIRES 会封死焊盘出线 |
| ③ | 声明了 `owner` 的，`ownerCheck` 必须 `inside`，**且设计声明与产物一致** | 盒子保护的是空气 / 改了设计没重建 |
| ④ | `kind: 'npth-post'` 的盒子必须真罩住钻孔特征（中心距 ≤ 2.5 mil） | 盒子建在空洞处 |

**判据③ 的第二半是反向证明逼出来的。** 第一版只看产物遥测里的 `ownerCheck`，
于是「把设计里的 owner 改成 U99」这条注入退 0 —— 因为产物里还是 U4/inside。
**用旧证据验证新输入**，这正是本仓库反复记的形状。加上「声明必须与遥测一致」后，
注入② 才对。

### 反向证明（4 处注入全抓）

| 注入 | 期望 | 实测 |
|---|---|---|
| 声明盒子挪 +30 | 「逐字段相符」红 → exit 1 | ✓ |
| owner 改成 U99 | exit 1 | ✓（加判据③b 后） |
| `npth-post` 挪 +500 | 「没罩住钻孔」红 → exit 1 | ✓ |
| 删所有 `_copperVoids` | 分母 0 → exit 2 | ✓ |

真实产物仍 PASS：4 个设计 / 9 条盒子逐字段相符 / 0 压焊盘 / 0 owner 越界 /
**2/2 npth-post 命中钻孔**。

### 顺带修：NPTH 普查的静默假数

`pipeline3.js` 的 NPTH 普查**只遍历 `pcb_PrimitivePad`**，
而 TYPE-C 定位柱是**独立钻孔特征**，不在焊盘集合里。实测：

```
npthCount: 0     npth: []     npthNearest[].searched: 0
```

而钻孔文件里明明有 2 个 0.6mm 孔，DRC 正报着 2 条违规打在那两个柱心上。

**这个 0 是静默的假数**：它把「数了焊盘，焊盘里没有非镀铜孔」和
「板上没有 NPTH 孔」混成同一个值。读的人会以为板上真没有 NPTH，
于是 `slotKeepout.created=0` 看起来完全正常。

修法（**不改数值类型，不破坏下游**）：
- `npthCount` 保持 number（向后兼容）
- 新增 `npthFromPads`（名字诚实的同一个数）
- 新增 `npthCensusComplete: false`（★ 明确这个普查不完整）
- 新增 `npthCensusNote`（不完整的原因）
- `npthNearest[].searchedFrom: 'pads-only'`

机制行为（建不建禁区）**本轮不动** —— 目标已记 EDA API 没有
`pcb_PrimitiveHole` / `pcb_PrimitiveDrill`，没找到读钻孔的接口之前，
假装能建就是在制造「声明了就等于做到了」。

### 我还把自己弄出来的 23 条文档引用修好了

新增 33 行 → `docs/FAILURES.md` 里 23 条 `pipeline3.js:<行号> "锚点"` 全部漂移
（全部 +33）。`doc-refs` 因此变红。

**这是我造成的，不能留给下一个人。** 逐条用锚点文字在新文件里重新定位，
而不是盲目 +33（盲目加会掩盖「某条锚点真的没了」）。

第一版只修了 14 条 —— 我的文档侧正则要求行号后**紧跟引号**，
而实际还有两种形态：

```
| `pipeline3.js:8218 "log('patchNoNet'"` | ...       ← 包在反引号+表格里
| `pipeline3.js:8157,8255 "closestPair"` | ...       ← 逗号列表
```

第二版改成「按 oldLine→newLine 精确替换，行号后允许反引号/逗号/引号」，
9/9 修完。现在 `pipeline3` 漂移 **0 条**。

剩余 8 条红指向 `core/eda-lock.mjs:504-511`（文件只有 503 行）——
**属另一个会话的在飞改动，本轮不动。**

### 结果

```
COPPERVOIDS-BUILT=PASS  4 个设计（9 条盒子逐字段相符、0 压焊盘、
                        0 owner 越界、2/2 npth-post 命中钻孔）
```

闸门 78 → **79**。

### 复算

```powershell
node test/coppervoids-built.mjs          # PASS 4 个设计 / 9 条盒子
python out/_probe/prove-coppervoids.py    4 处注入全抓
node out/_probe/probe-micv3-slot.mjs      3 条 Slot Region 叶子的几何来源
node out/_probe/measure-expand-origin4.mjs  坐标系实测（26/26 dx=dy≈0）
node out/_probe/probe-npth-census.mjs     npthCount=0 的原始证据
node scripts/fabcheck.js out/ESP32S3_Wireless_Mic_V3-20261208-034125  # exit 1（7 条布线叶子）
```
