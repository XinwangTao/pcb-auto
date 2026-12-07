# 想法 → 板上：这块板是不是用户要的那块

> 这一页讲的是**第四类判决**。前三类各有归属，谁都不能替代它。

| 判决 | 谁回答 | 问题 |
|---|---|---|
| 文件自洽 | `scripts/verify-artifacts.js` · `out/_probe/artifact-consistency.py` | 这堆产物互相矛盾吗 |
| 做得出来 | DRC / `scripts/verify-drc.js` | 几何上能制造吗 |
| 能下单 | `scripts/fabcheck.js` 的**退出码** | 产物本身可制造吗 |
| **是不是用户要的** | **`scripts/brief-check.js`** | **想法里那几条需求，板上有吗** |

三者可以全绿而第四者是红的。实测反例见下。

## 为什么必须读交付物，不能读设计

设计 → 交付之间隔着布局、布线、重试阶梯、换料。编译期 `idea2design.js` 已有一道
「点名却没装」的闸，但它比的是**编译出来的 design**；板最后交付的是
`out/<run>/Netlist.json`。**实测换料就发生在这段里，编译期闸门看不见。**

所以 `brief-check` 的 `placedLcsc` 只从 `Netlist.json` 取。

## 用法

```powershell
node scripts\brief-check.js out\<run-dir>              # 想法 vs 交付
node scripts\brief-check.js out\<run-dir> --vs-design  # 外加 创作源 vs 交付（查静默换料）
node scripts\brief-check.js out\<run-dir> --json       # 机读
node scripts\brief-check.js designs\<d>.json           # 直接查设计文件
node scripts\brief-check.js --selftest                 # 自证：13 类判定都要落位
node test\brief-check.mjs                              # 闸门封装（含编译行为基线回归）
```

退出码（与 `test/` 下其它闸门同一契约）：

- `0` 想法的每一条都在板上找到证据
- `1` 至少一条**确实**没做到
- `2` 没法测（缺 `_idea` / 缺 `Netlist.json` / 参数错 / 目录读不到）

## 四桶，不许合并

| 桶 | 含义 |
|---|---|
| `onBoard: true` | 板上找到证据（料号命中 / 同族排针 / 用户点名型号 / 排他位号前缀） |
| `missing` | 板上**所有**器件都在目录内，或目录外件都**不可能**承载该功能 ⇒ 确实没做到 |
| `unmeasurable` | 板上有**可能**承载该功能的目录外器件，无法排除 ⇒ **测不了** |
| `warnings` | soft 条目（概念词推出的器件需求 / 已被其它器件满足的能力）⇒ 只提醒，不判失败 |

「测不了」既不进通过分子，也不进失败数。算成通过是伪装；算成失败会让所有用目录外器件的
板子常红（`d10/d11/d12` 就是），然后闸门被 `|| true` 掉 —— 这比假红更快毁掉闸门。

想收紧时显式设 `BRIEF_CHECK_STRICT_UNMEASURABLE=1`，不要让默认值兼职。

## 目录外器件怎么判（三档）

第一版口径是「板上有任何目录外器件 ⇒ 所有 feature 缺失都归测不了」。实测后果：
一颗目录外的 `100nF` 就让整块板的功能判定全部降级 —— 而 100nF 显然提供不了显示屏。
**一个 100nF 让闸门失明的代价，比它避免的假绿更大。**

`unknownPartStance()` 现在按证据强度分三档：

| 档 | 判据 | 结果 |
|---|---|---|
| `serves` | 器件 name/value 命中功能词，**或**位号前缀在该 feature 的 `prefixes` 里 | 算提供了 |
| `cannot` | 位号前缀是 `R/C/L/F/D`（无源/分立） | 判 `missing` |
| `unknown` | 其余（U / J / Q / 无位号…） | 判 `unmeasurable` |

### 位号前缀只有「排他」才配当证据

`FEATURES[].prefixes` 只保留 1:1 排他的映射：`Y/X`→晶振、`SW/S`→按键、`DS`→显示、
`K`→继电器、`BZ/LS`→发声、`SD`→存储卡。

**被明确排除的**（都曾造成假绿或假信）：

- `U` → 任何 feature：U 可以是任何 IC（MCU/收发器/充电 IC/运放），没有区分度。
  实测 `U9=模组` 曾被判「提供了无线通信」，而那块板是空的。
- `L` → DC-DC：电感是 DC-DC 的配件，不是 DC-DC 本身。
- `D` → 太阳能充电管理：一颗防反接二极管不代表做了 MPPT。

## 实测

**想法的覆盖情况**（as-of `2026-12-05T08:58:37.002Z`，settle 0s，
分母 = `out/` 下同时具备 `_design.snapshot.json` + `Netlist.json` 的 140 个目录）：

| 退出码 | 含义 | 目录数 |
|---|---|---|
| 0 | 每条都在板上 | 128 |
| 1 | 至少一条确实没做到 | 7 |
| 2 | 没法测 | 5 |

> 这三个数会随 `out/` 被 `cleanup.ps1` 清理而变。复算：`node out\_probe\brief-scan.mjs --settle 180`。
> **别抄这三个数去引用**，引用复算命令。

**静默换料**：`--vs-design` 查出 **6 个目录**同一位号换了料号 ——
`C7` 在 `designs/` 是 `C3850164 / 2.2nF`，交付网表里是 `C1651 / 2.2pF`（**差 1000 倍**）。
在这之前没有任何闸门看这一段，因为交付期从来没读过 `designs/`。

**真实的一条 `missing`** —— `out/RP2040_Minimal-20261126-063249`：

- 想法：「RP2040 最小系统板：3.3V LDO 供电、去耦电容阵列、**BOOT 按键**、USB 引出、SWD 调试口、状态 LED」
- 板上 16 个器件：RP2040 / AMS1117 / 电容阵列 / W25Q16 / 两个电阻 / 一个 LED / 8P 排针
- **一个开关都没有**

交叉核查通过、电气审计通过、产物齐全 —— 因为它审的是「板上的东西自不自洽」，不知道用户要过按键。

## 自证覆盖的 20 类判定

**想法侧 13 类**：真红（功能缺失）/ 真绿 / 测不了（退 2）/ 排针别名等价 / 点名器件缺失 /
A1 `开关电源`≠按键 / A2 `LED 驱动`≠电机驱动 / B1 一个 USBLC6 不许给别的条目作保 /
B2 多个点名型号各自判缺 / C1 一颗目录外 100nF 不许让整板失明 /
E1 `U` 位号不等于提供了无线通信 / E2 `RTC 晶振`≠要 RTC 芯片 / E3 要 RTC 时只有晶振必须判缺。

**漂移侧 8 类**：换料号 / 自由文本同物异名（不报）/ 单位符差异 `1k` vs `1kΩ`（不报）/
行业简写 `100R` vs `100Ω`（不报）/ `2.2nF` vs `2.2pF`（必报）/ 缺位号 / 多位号。

值比对做了**基准单位折算**（Ω/F/H），只做无损等价，绝不跨物理量：
不折算的话一块板会报 14 条值差异，13 条是同物异名，真正危险的 `2.2nF→2.2pF` 会被淹掉。

## 依赖方向

```
idea2design.js  ──require──>  scripts/requirements.js  <──require──  brief-check.js
                              （词表 + 否定剥离 + 电压轨 + 三桶审计，唯一真源）
```

`requirements.js` 不 require 任何业务模块。编译期与交付期用**同一份**规则，
所以不会出现「编译器按 A 判、交付按 B 判」。

抽取时的行为不变性由 `test/brief-check.mjs` 第 3 组钉住：它对 10 条代表想法
重编译并比对 sha256，改共享模块会立刻红。基线在 `test/_brief-baseline.json`，
由 `_scratch/make-baseline-fixture.mjs` 生成。

> 改基线等于宣布「编译行为变了」，必须在 CHANGELOG 里写明为什么。
