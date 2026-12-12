---
name: pcb-auto
description: "把一句中文电路想法编译成可打样的 PCB（原理图 → 布局 → 布线 → DRC → Gerber/BOM/PnP），把一张角色图变成装饰性 PCB 挂件，并回答「这个产物目录能不能下单」「全语料打样率是多少」「交付文件自不自洽」「这套静态规则看出了什么」「这块板摆得松不松」。当你要做板、判断一块板能不能送打样、引用或复算打样率、核对交付一致性、跑外部静态评审、量布板质量或把图片做成挂件时用它。"
license: MIT
metadata:
  author: 陶鑫旺
  version: "1.6.0"
  homepage: "https://github.com/XinwangTao/pcb-auto"
---

# pcb-auto

一个实现（`core/ops.mjs`）+ 四个薄壳（CLI、MCP、DSH 插件、Claude Code 插件）。
操作只在一处实现，壳只做协议转换，所以不存在「文档说 A、插件做 B」。

**本 Skill 是入口，不是能力担保。** 任何读数都要能回到仓库里的一条命令。

## 操作表（操作个数以 `node cli/pcb.mjs list` 为准，别记数字）

| op | 何时用 | 退出码 | 需要 EDA？ |
|---|---|---|---|
| `list` | 先看所有操作的自描述（参数类型 / 是否必填） | 0；带参数 = 2 | 否 |
| `idea-to-design` | 中文想法 → 设计 JSON（确定性：同一句想法字节相同）。**先加 `--dry`** | 0 / 1 拒绝 / 2 参数错 | 否 |
| `charm` | 一张角色图 → 0 器件装饰挂件（几何 JSON / 预览 / EDA payload / 离线 Gerber + `fabcheck` 结论），**先加 `--dry-run`**；设计前默认先跑上游 `preprocess.py` 洗图（`--preprocess=false` 关），挂孔 auto 偏了用 `--tab-xy "32.9,7"` 钉 | 0 产物齐全（跑 `fabcheck` 时可下单）/ 1 结论为否（导出阶段失败或 `fabcheck` 有阻断；**1 优先于 2**）/ 2 没能测（缺 `uv` / 技能目录 / 图片不存在 / 补包没做成 / `--push` 失败） | 否（只有 `--push` 要 EDA） |
| `build` | 设计 JSON → 产物目录（Gerber/BOM/PnP/Netlist/PDF），2–20 分钟 | 0 / 1 失败 / 2 没能运行 | **是**（Windows + 嘉立创 EDA） |
| `fabcheck` | **唯一权威**：这个目录能不能直接下单。加 `--review` 只附加评审、不改退出码 | 0 可下单 / 1 有阻断 / 2 调用错误 | 否 |
| `review` | 外部规则的**静态评审**（vendored kicad-happy v3.0.2，只读）；缺输入的 stage 记 `skipped` | 0 / 1 结论为否 / 2 没能测（缺 Python ≥ 3.10 等） | 否 |
| `place-audit` | 布板质量**代理量具**（MST / 交叉 + 打乱基线 / 去耦距离 / 填充率），只给读数不判定好坏 | 0 量到了 / 2 没能测（**从不退 1**） | 否 |
| `census` | 对全部已沉淀产物目录复算打样率 | 0 / 2 没能测 | 否（需 Python 3） |
| `verify` | 交付一致性（跨文件对账、闸门覆盖、产物格式、孤儿目录） | 0 / 1 / 2 | 否（需 pwsh 7 + Python 3） |
| `doctor` | **先跑**：只读自检，一条命令说清这台机器缺什么（Node / pwsh / EDA / Python / WMIC / 编码 / 锁） | 0 就绪 / 1 有阻塞项 / 2 没能测 | 否 |

CLI 形态：`node cli/pcb.mjs <op> [参数…] [--human]`。stdout 一行 JSON，日志走 stderr。
退出码 **1 是结论，不是错误**；**2 是一次都没测成**（参数/路径/依赖/超时）。

> 这张表来自 `OPS` 自描述。**操作集合仍会随仓库演进** —— 引用 op 名或个数前先跑
> `node cli/pcb.mjs list`，不要记数字。

## 工作循环

0. **先 `node cli/pcb.mjs doctor`**（装了 bin 之后就是 `pcb doctor`）：只读、秒级。换机器最常见的失败是
   **环境缺项**（没有 `pwsh` / EDA / Python、控制台编码、`.pipeline.lock` 被占），不是设计错。
   退出 0 = 就绪；1 = 有阻塞项（看 `blockers`）；2 = 自检本身没跑成。把它当成开工前的体检，不是可选步骤。
1. **读需求**：供电、接口、机械、器件。仓库只认嘉立创 EDA 的器件库（LCSC 号），不认别家符号/封装。
2. `idea-to-design`：先 `--dry` 看器件 / 连接 / 网络数，对得上再落盘。
   - 成功判据：退出 0，`ok:true`，`components` / `connections` / `nets` 与需求一致。
   - 失败先看：`reason`。认不出的器件会**明确失败**，不会瞎编。
3. `build`：设计 JSON → 产物目录。
   - 成功判据：退出 0，且产物目录里 6 个文件齐（`Gerber.zip`、`BOM.xlsx`、`PnP.csv`、`Netlist.json`、`TestPoints.csv`、`Board.pdf`）。
   - 失败先看：`out/<run>/_run.json` 的 `gates` 与 `logs/`。退出 2 = 这台机器跑不起来，不是板子有问题。
4. `fabcheck`：**唯一权威** —— 这批文件能不能直接送打样。
   - 成功判据：退出 0。退出 1 是结论（有阻断）；退出 2 是参数 / 路径错。
   - 失败先看：JSON 的 `blockers` 数组与 `blockerIds`（**别用正则数 `"id"`**，那是四个数组之和）。
5. `review`（可选）：外部规则在这批产物上看到了什么。
   - 成功判据：退出 0 且 `summary.errors === 0`。`status=warn` 是允许的；`--strict` 才把 warning 当失败。
   - 失败先看：`summary.stagesSkipped` 与各 stage 的 `reason`（**`skipped` 不是通过**）。
   - **边界**：静态规则评审，**不是电气验证**。规则本体是上游 kicad-happy，误报漏报归上游。
6. `place-audit`（可选）：摆得松不松的代理读数。
   - 成功判据：退出 0，且你看的是**带分母**的那几个字段（`crossings` + `shuffledBaseline`、`decoupling.denominator`、`fill.courtyardDenominator`）。
   - 失败先看：`inputs` 四个输入各自的来源；**0 交叉要看分母**（0/0 不是满分）。
   - **边界**：全是代理指标，不是布线成本，也不是电气结论。
7. `census`：复算打样率（Python 3）。
   - 成功判据：退出 0 且 `source:"live"`。
   - 失败先看：`source`（`snapshot` = 读到磁盘旧报告）、`refreshed`、`emptyNote`、`dirs`（0 = 没有样本）。
8. `verify`：交付一致性（9 组判据）。
   - 成功判据：退出 0 且 `verdict:"PASS"`。
   - 失败先看：`failures`；`nosample > 0` **不等于通过**，那是没测量。

### 图片 → 挂件（`charm`，另一条入口）

```bash
node cli/pcb.mjs charm art.png --width 55 --mask "#2C4E8A"
node cli/pcb.mjs charm art.png --width 55 --dry-run      # 只打印计划，零写盘、零子进程
```

- 产物目录：`design.json`、三张预览、`report.txt`、`eda_payload.json`、`Gerber.zip`、
  `board-manifest.json`（`boardClass: decorative`）、`charm.json`（回执：各阶段命令与退出码）。
- 成功判据：退出 0；跑了 `fabcheck` 时再看它的退出码 —— **能不能下单仍只认 `fabcheck`**。
- 依赖：Node + `uv` + 一份**本机**第三方技能目录（GPL-3.0，不入库；`--install` 可从 Gitee clone）。
  **不需要 EDA**，除非 `--push` 灌进嘉立创 EDA 专业版客户端。
- 三处集成适配要知道：离线包 `charm-Gerber.zip` 被复制成 `Gerber.zip`（后者才是 `fabcheck` 认的名字）；
  0 器件板不产钢网层，集成层补一个**只含文件头的空 `GTP`**（0 图元）并在 `board-manifest.json` /
  `charm.json` 的 `compat` 里声明 —— 只声明空层，不是伪造铜 / 丝印；
  设计前默认先跑上游 `preprocess.py`（去投影 / 水印 + 紧裁，`--preprocess=false` 关）——
  默认档 + `--tab-xy "32.9,7"` 实测成品 55.90 × 60.68 mm、金区 20.4 mm² = **1.09 %**
  （分母 = 整板 1870 mm²，as-of 2026-12-12T09:47:52+08:00）。
- **边界**：`--gerber` 是离线备选，不替代 EDA 的 DRC / 导出；`--push` 完整灌板**未在本机验证**。
  参数表与故障处置见 [挂件](references/CHARM.md)。

## 三条不许

1. **不许在 `scripts/*.js` 里加 `import` / `export`。** 根 `package.json` 故意没有 `"type": "module"`，
   `scripts/` 下全是 CommonJS（有些还是 `invoke` 的函数体）。加一行 ESM 会让整条流水线同时失效，
   而报错会指向一个跟根因无关的地方。要 ESM 就用 `.mjs`。
2. **不许把「能不能下单」判成 `_run.json.ok`。** 它回答的是「流水线自己跑完了没有」，那是另一个问题。
   唯一权威是 `fabcheck` 的退出码（0 / 1 / 2）。两者不一致是正常的，不是 bug。
   `review` 的 0 和 `place-audit` 的读数也都**不能**替代它。
3. **不许写没有分母的数字。** 任何通过率都要带：分母是什么、为什么可变形（settle 窗口 / 时刻 / 是否含在飞）、
   测于何时（ISO 8601）。同一个 `out/` 在 settle 0 / 180 / 实时扫描下会给出三个**都成立**的目录数。

## 按任务读取

只加载当前任务需要的那份，不要把下面几份全读完。

| 任务 | 先读 |
|---|---|
| 参数、退出码、JSON 字段、`fabcheck` / `census` 的口径 | [契约](references/contracts.md) |
| 踩过的坑（现象 / 根因 / 怎么避免 / 出处） | [坑](references/pitfalls.md) |
| 跑哪些闸门、怎么证明闸门真的会红 | [闸门](references/gates.md) |
| Node / EDA / Python / pwsh 与换机部署、`doctor` | [环境](references/environments.md) |
| 仓库里已有的样例及其**真实**判决 | [样例](references/examples.md) |
| `review` 的 stage / 三态退出码 / 确定性 / 为什么不是电气验证 | [静态评审](references/REVIEW.md) |
| `charm` 的参数 / 产物 / 两处 Gerber 适配 / 离线 vs `--push` / 故障处置 | [挂件](references/CHARM.md) |
| `place-audit` 的每一项指标怎么算、边界在哪、Note 74 的 11 条原则逐条落地 | [布板原则](../../../docs/PLACEMENT-PRINCIPLES.md) |

## 边界

- 只有 `build` 要 Windows + 嘉立创 EDA Pro **4.1.111**；其余操作在能跑 Node ≥ 18.17 的系统上可用
  （`census` 另需 Python 3，`verify` 另需 `pwsh` 7，`review` 另需 Python ≥ 3.10）。
- **一家厂商**：嘉立创 EDA（LCEDA）。不是 KiCad、不是 Altium、不是 Eagle。
  `vendor/kicad-happy` 只是**静态分析器**，它读 KiCad 格式文件，不改变「画板只支持 LCEDA」这个事实。
- **没有任何一块板被真正制造过。** 所有「可打样」都是**文件层面**的判断，不是「焊出来能用」。
- `fabcheck` 的 `PASS` **不等于**「没有短路」：它不查电气间距 / 短路 / 网表连通性（输出里有 `scope.electrical` 明说）。
- `review` 是**静态规则评审**（不是电气验证）；`place-audit` 是**代理指标**（不是布线成本）。两者都不改 `fabcheck` 的退出码。
- `charm` 的**离线 Gerber 路线**同样不改 `fabcheck` 的权威地位，也不替代 EDA 的 DRC / 导出；
  它依赖的第三方技能是 **GPL-3.0**、**不入库**（只以子进程调用），`--push` 完整灌板**未验证**。

## 验证状态

本 Skill 只写两类东西：仓库里能复算的命令，和带出处的已知事实。分级与判据在
`capabilities.json` 与 `test/` 下，不在这个入口里。
- 已在本机实跑过：`list`、`doctor`（退出 0）、`idea-to-design --dry`（退出 0，5 器件 / 15 连接 / 4 网络）、
  `fabcheck examples/d1`（退出 1，1 条已知误判阻断）、`review examples/d1`（退出 0，`status=warn`）、
  `place-audit examples/d1`（退出 0，退化输入）、
  `charm test/fixtures/charm-face.png --width 55 --layers 2 --mask "#2C4E8A"`（退出 0；随后 `fabcheck` 退 0，
  0 阻断 / 2 警告，2026-12-11T22:19:33+08:00）。
- `build` / `census` / `verify` 本 Skill **未重跑**（耗时 / EDA 原因）；它们的耗时与退出码口径来自
  `README.md` 与 `llms.txt`，处置逻辑来自 `core/ops.mjs`。`charm --push` 全链路**未重跑**。
- 能力限制以 `docs/STATUS.md` 与 `docs/FEATURES.md` 为准。
