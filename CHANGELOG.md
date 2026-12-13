# CHANGELOG

本文件记录**对外可见**的变化。格式参考 Keep a Changelog；版本号从 `v1.0.0` 起。

> 每条都尽量给出**可复算的依据**（闸门名、提交、或仓库内的探针文档）。
> 没有依据的结论不写进来 —— 那是口号，不是记录。

## [v1.6.0] — 2026-12-12

主题：**`charm` 透传两个上游现成开关 —— 设计前默认先洗图（`--preprocess`），挂孔可以钉死（`--tab-xy`）。**

### 新增

- **`--preprocess`（boolean，默认 `true`）**：design 之前先跑上游 `preprocess.py`，去掉投影 / 水印并紧裁主体，
  产物写到 `<out>/preprocessed.png`，design 用该图；`--preprocess=false` 退回原图。前后对比见下面「证据」。
  它仍是**上游的代码**：集成层只以子进程调用，图像处理没有在本仓库重写，GPL-3.0 边界不变
  （技能目录不入库，见 [NOTICE.md](NOTICE.md) §四）。
- **`--tab-xy`（string，形如 `"32.9,7"`，mm；原点 = 图片左上角、y 向下）**：显式钉住挂孔中心，直接透传给上游；
  **与 `--tab` 的 `left` / `right` / `none` 互斥**（同时给会被拒，属调用错误）。上游文档的原话：
  「外形不对称（帽子 / 歪头 / 侧脸）时 auto 会偏，用这个钉住」。
- **`charm.tab.not_top` 警告**：`--tab auto` 在外形不对称、或紧裁后主体偏移时会算偏，集成层在信封
  `warnings` 里给出这条提醒 —— 读到它就用 `--tab-xy` 钉住，不要当成「板子做坏了」。
- 回执 `charm.json` 多记 preprocess 阶段与最终挂孔坐标（`--tab-xy` 钉住时是 xy，否则是上游的 mode）。

### 升级影响

- **默认多一个 preprocess 阶段**（多一次子进程调用，实测 0.45 s）：老命令照旧能跑，但**产物尺寸可能微变**
  —— 紧裁会重新定比例基准。要原样复现 v1.5.0 的行为，加 **`--preprocess=false`**。
- 依赖与退出码**不变**：仍只需 `uv` + 本机那份 GPL-3.0 技能目录；退出码仍是 `0` 产物齐全 / `1` 结论为否 /
  `2` 没能测。
- 参数表由 `describe charm` 从 `core/ops.mjs` 的 `OPS` 表生成 —— `describe`、MCP `tools/list` 与插件工具表
  同时多出这两项，老客户端不需要改代码。

### 证据

- 实测对照三行（输入同一张 500×500 卡通角色图 `cute.jpg`：白底 + 左下灰色投影 + 右下角水印；
  分母 = 该次产物的整板面积；三份产物目录都在 `_tmp/charm-real/` 下，可逐个复算）：
  - **默认**（preprocess 开）+ `--tab-xy "32.9,7"`，as-of **2026-12-12T09:54:35+08:00**
    （`_tmp/charm-real/def-xy/`）：成品 **55.90 × 60.68 mm**、挂孔 **(32.90, 7.00) mm**（顶部居中）、
    金区 **20.4 mm² = 1.09 %**（÷ 整板 1870 mm²）。
  - **推荐档**（再加 `--line-mode boundary --gold-dense 0.75 --no-skin-silk`），as-of **2026-12-12T09:53:31+08:00**
    （`_tmp/charm-real/opt-final/`）：同一尺寸 / 同一挂孔、金区 **90.6 mm² = 4.85 %**（÷ 整板 1870 mm²）
    —— **不是**默认开关的结果。
  - **不给 `--tab-xy`**（`--tab auto`，同一推荐档参数），as-of **2026-12-12T09:48:15+08:00**
    （`_tmp/charm-real/opt2/`）：成品 **55.90 × 58.45 mm**、挂孔 **(14.68, 50.15) mm**（左下），
    信封 `warnings` 出现 `charm.tab.not_top`（该次金区 90.4 mm² = 4.81 %，÷ 整板 1880 mm²）。
  - preprocess 的读数（三次独立运行一致）：输出 532×532、`preprocess.py` 打印的主体 bbox **(22,24)–(453,477)**
    （原图坐标；输出图另外带 16 px 留白，两套坐标别混用）、`whitenedPx` 0（涂白的边缘墨迹 0）。
- **census 重发布读数**（本版发布后重新普查并发布，`out/_probe/fab-census.json` 换成这份；各入口此前引用的旧读数随之作废）：`node cli/pcb.mjs census --settle 180` → `source=live`、跑的是**当前提交里的** `scripts/fabcheck.js`（sha12 `D872461238A4`）、measurement_id `A3B1F33C059F`，as-of **2026-12-13T10:09:17+08:00**：**280 个产物目录 → 198 个可下单（70.7 %）/ 82 个有阻断（29.3 %）/ 0 解析失败**。危险方向分歧 **0 / 173**、悲观方向分歧 25 / 107（派生方式见 `docs/MEASUREMENTS.md`）。

## [v1.5.0] — 2026-12-11

主题：**第三个入口 `charm` —— 一张角色图 → 一块能被同一个 `fabcheck` 检查的装饰性 PCB 挂件。**

### 新增

- **`charm`：图片 → 挂件（新增写盘操作）**（`core/charm.mjs` + `core/ops.mjs` 的 `OPS` 表）。
  上游是一个第三方 Python 技能（**GPL-3.0**，Gitee `xuelianer1218/anime-pcb-charm`，作者挽洲），
  本仓库**不入库**、只以子进程调用；集成层 `core/charm.mjs` 是 MIT。
  - 命令：`node cli/pcb.mjs charm art.png --width 55 --mask "#2C4E8A"`；`--dry-run` 零写盘、零子进程。
  - 产物目录：`design.json`、`preview_front.png` / `preview_back.png` / `preview_real.png`、
    `report.txt`、`eda_payload.json`、`Gerber.zip`、`board-manifest.json`、`charm.json`。
  - 退出码与 `build` 同构（**导出失败算结论，跑不起来算没量成**）：`0` 产物齐全（要求 `fabcheck` 时
    它判可下单）/ `1` **结论为否**：`design` / `export` / `gerber` 任一阶段非 0（图被拒或没转出产物），
    或 `fabcheck` `orderable=false`（有阻断）；**同一次里 1 与 2 都成立时报 1** / `2` **没能测**：
    缺 `uv`、技能目录找不到且没给 `--install`、图片不存在、超时或取消、适配层没做成（空 GTP 补包 /
    zip 追加 / 改名）、`fabcheck` 输出不可解析或它自己退 2、`--push` 失败。`--push` 失败**不回滚**
    已产出的文件，`charm.json` 里写 `push.ok=false` 与 stderr 尾部。
  - **升级影响**：老客户端不会自动发现它；`list` / `describe` / MCP `tools/list` / 插件工具表都从
    `OPS` 表生成，所以三个壳同时多出这一项。它需要 `uv`（Python 3.9+，依赖由 `uv sync` 装），
    **不需要** EDA —— 只有 `--push` 才需要嘉立创 EDA 专业版客户端（V4.1.70+）。
- **`board-manifest.json` 的 `decorative` 用法**：0 器件装饰板用 `boardClass: "decorative"` +
  `declaredAbsent`（`bom` / `pnp` / `netlist` / `board_pdf` / `testpoints`）+ 非空 `rationale` 声明
  「按板类不需要」。抑制只进 `notes` 的 `declared.absent.<name>`，**不进 `passes`**；声明与事实不符
  记 `manifest.declaration.stale`。契约见 [docs/BOARD-MANIFEST.md](docs/BOARD-MANIFEST.md)。
- **离线 Gerber 的两处适配（必须知道，否则会读成「伪造产物」）**：
  1. 上游离线包叫 `charm-Gerber.zip`，`fabcheck` 只认 `Gerber.zip` —— 集成层复制改名，原件保留。
  2. 上游 0 器件板不产钢网层，而 `fabcheck` 要求 8 层齐全 —— 集成层补一个**只含文件头的合法空
     `GTP`**（0 图元），并写进 `board-manifest.json` 的 `rationale` 与 `charm.json` 的
     `compat.addedLayers`。它只声明「这一层确实为空」，不是伪造铜 / 丝印。
- **第三方 GPL 技能的安装方式**：`node cli/pcb.mjs charm art.png --install` 会从 Gitee clone 到
  `vendor/anime-pcb-charm/`（已进 `.gitignore`，不随仓库分发）并 `uv sync`；也可以手工装到
  `~/.dsh/skills/anime-pcb-charm/`。目录发现顺序：`--charm-dir` > `PCB_CHARM_DIR` >
  `vendor/anime-pcb-charm` > `~/.dsh/skills/anime-pcb-charm`。许可边界见 [NOTICE.md](NOTICE.md)。

### 边界（本版明确不主张）

- **`--push` 没有在本机验证过完整 EDA 灌板。** `--gerber`（默认）是离线备选，能出可被 `fabcheck`
  检查的 Gerber，但**不替代** EDA 的 DRC 与导出；上游自述推荐的主路线才是灌进 EDA 再 DRC / 导出。
- **没有任何一块挂件被制造过。** `fabcheck` 退 0 仍是文件层面的判断。

### 证据

- 实测（as-of **2026-12-11T22:19:33+08:00**，输入 `test/fixtures/charm-face.png`（900×900 PNG 平涂卡通夹具），
  `--width 55 --layers 2 --mask "#2C4E8A"`）：成品 **55.90 × 92.95 mm**；板 3923 mm²、
  沉金 19.2 mm²（= 19.2 ÷ 3923 = **0.49 %**）、白油 618 mm²、有铜 3157 mm²；
  线稿 1263 条曲线 / 5518 控制点；`node cli/pcb.mjs fabcheck <该产物目录>` → 退出 **0**
  （0 阻断 / 2 警告，分母 = 该目录这一批产物）。

## [v1.4.0] — 2026-12-07

主题：**把「能不能下单」之外的两类判据补成可复跑的量具 —— 外部规则的静态评审（`review`）与
布板质量的代理量具（`place-audit`），并把 vendored 上游代码的纯净性钉进闸门。**
另附：原理图排版按实测指标自动选 A3 / A2 图幅、6 道原理图 / relayout 闸门改成「量出货代码选中的那一档」。

### 新增

- **`review`：外部规则的静态评审（新增只读 op）**（`core/kicad-runner.mjs` + `core/ops.mjs`）。
  把上游 [kicad-happy](vendor/kicad-happy/UPSTREAM.json) **v3.0.2**（MIT，
  commit `6b9767e19979cdef91631573753b1547efdbeab9`，2026-12-07 vendored，256 文件 / 5.32 MB）
  原样 vendor 进 `vendor/kicad-happy/`，按 stage 跑 Gerber / 原理图 / 布局 / 交叉 / EMC / 热 / SPICE 检查。
  本机读数：`node cli/pcb.mjs review examples/d1` → 退出 0、`status=warn`、1 条 warning
  （`GR-003`：gerber 集合里没有钻孔文件）、7 个 stage 只跑了 `gerbers`、其余 6 个记 `skipped` 并写 `reason`。
  **静默降级不许发生**：缺输入的 stage 必须在 `why` 里说清缺什么；显式 `--stages spice` 点名但跑不起来 ⇒ 退 2。
  - **升级影响**：老客户端不会自动发现它（新增工具）；`describe` / `list` / MCP `tools/list` 从 `OPS` 表自动生成，
    所以 CLI / MCP / 插件三个壳同时多出这一项，不需要改客户端配置。跑它需要 **Python ≥ 3.10**
    （vendored 分析器是 Python），这与 `census` 的 Python 3 是两个不同的下限。
- **`place-audit`：布板质量的代理量具（只读，不判定好坏）**（`core/place-audit.mjs`）。
  Note 74 的 11 条原则落成能复算的读数：ratsnest MST 长度、交叉数 + 随机打乱基线、
  去耦距离（电容↔IC 中心距）、courtyard 填充率；逐条落地方式与「没测的部分」写在
  [docs/PLACEMENT-PRINCIPLES.md](docs/PLACEMENT-PRINCIPLES.md)。
  本机读数（样本 `out/AI_闭环步进驱动板_58pha76-20261207-162230`，58 器件）：
  MST 1985.949 mm / 53 条信号网 / 76 条边；交叉 45；三个 seed 的打乱基线 282 / 444 / 370
  （中位 370，实际/基线 = 0.122）；去耦中位 28.033 mm（分母 51 对）；courtyard 631.752 / 8987.079 mm²
  （只命中 32 / 58 个器件的 `SIZES`）。
  - **升级影响**：只读 op，`effect:read`；**从不产生 exit 1**（量到了 → 0，缺输入 / 缺依赖 → 2），
    所以把它挂进任何流水线都不会把「测量」读成「结论」。`examples/d1` 是退化输入 ⇒ 0 交叉是 0/0，
    不是「完美布局」；这条由 `test/place-audit-gate.mjs` 专门断言。
- **`--review` 可选挂载**：`fabcheck` / `verify` 可以附加一份评审，**不改变它们原有的结论与退出码**
  （`test/review-gate.mjs` 把这条钉住）。
  - **升级影响**：默认不挂；挂了也只多一段 `review` 字段，脚本里读 `exitCode` / `orderable` 的逻辑不受影响。
- **`vendor/` 入包与纯净性闸门**：`package.json` 的 `files` 加 `vendor`（`review` 的运行时依赖），
  `test/vendor-drift.mjs` 用 `MANIFEST.sha256`（每文件 sha256）+ `treeSha256` 钉住「被篡改就红」，
  `UPSTREAM.json` 记 repo / tag / commit / LICENSE / 版权 / included-excluded 路径；`NOTICE.md` 补 MIT 归属段。
  - **升级影响**：`npm pack` 体积从 1.12 MiB 涨到 3.68 MiB（vendor 5.3 MB 源文件是主因），
    文件数从 394 涨到 790 —— 具体读数只在 [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md)，不要抄。
- **原理图排版自动选 A3 / A2 图幅**（`scripts/pipeline3.js` 的 `chooseSchematicPaper()`）：
  按实测指标在 A4 / A3 / A2 三档里选，A2 只在 A3 已「挤」且 A2 明显更松时才用。
  闸门只量**出货代码会选中的那一档**（与出货代码同源判据），不再把 A4 写死。
  - **升级影响**：58 件级的设计会真的去改图幅（改图幅走 EDA，且不可逆）。**A2 是否被 EDA 接受尚未验证**；
    改不成时按 `A2 → A3 → A4` 回退并写 `paperFallback` 日志，绝不静默变成「排不下」。
- **机器可读的闸门编排**：`scripts/run-gates.mjs` 全跑 + 汇总 + 0/1/2 三分，
  `scripts.test` 从 `&&` 短路改成一条编排命令。**现在共 47 道闸门**，由 `GATES` 清单定义。
  - **升级影响**：以前 `&&` 链上第 2 道红就吞掉后面全部；现在每道都会跑并各自打印。
    想看「只有哪几道红」不用再反复重跑。

### 修复

- **6 道原理图 / relayout 闸门量错了对象**（`sch-corpus-gate` / `sch-flag-anchor-gate` /
  `sch-gap-gate` / `sch-paper-gate` / `sch-quality-gate` / `relayout-formfactor-gate`）：
  它们把 A4（或 A4+A3）当「输出」量，而出货代码 2026-12-06 起已按指标升 A3 / A2 ——
  于是闸门对「选 A2」这件事永远看不见。现在三档图框常量与判据都从源码抽，闸门与出货代码同源。
  - **升级影响**：以前这些闸门的绿只说明「A4 上没问题」，不说明真出的那张图纸没问题；现在量的是真出的那张。
- **dev-path-scan 的本机路径噪音**：功能级 0 处，历史级 95 处**逐条登记理由**（不是静默豁免）；
  豁免表自带健康度检查，失效豁免会被列出来。
  - **升级影响**：别人的克隆里不会因为作者机器路径炸；新增文件如果写了本机路径仍会红。
- **`.gitignore` 把约 900 MB 视频中间产物挡在库外**：转台帧 / 一次录制的生产现场 /
  逐次重切的中间件按「能不能一条命令重出」逐条点名，源头事实（`board.obj` / `materials.json` /
  `textures/`）仍入库。
  - **升级影响**：克隆体积显著变小；`git status` 不再被几百个可重跑帧刷屏。
- **能力表补两条口径**：`capabilities.json` 加 `review_static_design_review` 与
  `place_audit_proxy_metrics`（`pilot`），并注明「不是电气验证」「全是代理指标」。

### 证据

- `node cli/pcb.mjs census --settle 180` → `source=live`、
  跑的是**v1.4.0 那次提交里的** `scripts/fabcheck.js`（那一版的 sha12 不在此重复，见当时的发布证据），as-of **2026-12-07T18:50:05+08:00**：
  **237 个产物目录 → 174 个可下单（73.4 %）/ 63 个有阻断（26.6 %）/ 0 解析失败**。
  危险方向分歧 **0 / 150**、悲观方向分歧 24 / 87（派生方式见 `docs/MEASUREMENTS.md`）。
- `node test/cli-contract.mjs` → 25 项全过；`node test/plugin-harness.mjs` → 10 项全过；
  `node test/mutants.mjs` → 16 / 16 命中（覆盖 15 / 72 = 20.8 %，自打印分母）。
- `node cli/pcb.mjs review examples/d1` → 退出 0、`status=warn`、1 条 warning；
  同一输入连跑两次 stdout 的 sha256_12 相同（`02DC81EF718F`，2026-12-07T17:58:34+08:00）。
- `node cli/pcb.mjs place-audit out/AI_闭环步进驱动板_58pha76-20261207-162230` → 退出 0，
  读数见上面「新增」条（as-of 2026-12-07T10:25:44.946Z）。
- 全量 `npm test`：47 道闸门（`scripts/run-gates.mjs` 的 `GATES` 清单）。

### 已知限制（本版未解）

- **`review` 不是电气验证**：它不测短路 / 间距 / 连通性；`review` 退 0 不能把 `fabcheck` 的 1 改成 0。
- **`place-audit` 全是代理指标**：交叉数不是布线成本，距离是器件中心→中心，courtyard 面积是碰撞盒近似的下界。
- **A2 图幅是否被 EDA 接受未验证**：有 A2 → A3 → A4 回退并写日志，但没做过一次真实 A2 构建验收。
- **没有任何一块板被制造过**；`build` 仍只支持 Windows + 嘉立创 EDA Pro 4.1.111。
- 本版**仍不含**现场 EDA 构建验收（deferred，见 `docs/releases/`）。

## [v1.3.0] — 2026-12-05

主题：**把「能跑」升级成「可交付」—— 能力状态页、数字单一权威、发布证据包、
一键安装、Agent Skill 包，以及契约层的 typed action。**
本版**不含**现场 EDA 构建验收（延期到 follow-up，见 `docs/releases/evidence/v1.3.0/`）。

### 新增

- **`doctor` 成为第 6 个 op**（`core/ops.mjs`）：此前 `scripts/preflight.mjs` 是孤儿脚本，
  CLI / MCP / 插件三个接入层都**调不到**它 —— 换机器时最需要的那条自检，恰好是唯一
  没接进契约的。现在它走同一张 `OPS` 表，退出码沿用 `0 就绪 / 1 有阻塞项 / 2 没能测`。
  本机读数：`pcb doctor` 退出 `0`（7 通过 / 3 提醒，**前提是仓库根已 `npm install`**）；模拟无 EDA
  （`PCB_AUTO_LCEDA` 指向不存在的路径）时退出 `1`，**EDA 在阻塞项里**。阻塞项总数取决于本机是否装过
  devDependencies（干净 clone 会多一条 acorn/eslint-scope），所以不写「恰好几个」。
- **typed action 的骨架**（`core/ops.mjs`）：每个 op 带 `access` 元数据 ——
  `effect`（read/write/spawn）、`needsEda`、`needs`（运行时依赖）、`exitCodes`（三态含义）、
  `idempotent`。`pcb list` 输出它，`pcb describe <op>` 打印单个 op 的完整契约；
  未知 op 退出 `2` 并列出合法集合。这张表**驱动** `list` / `describe` / MCP `tools/list` 的
  `readOnlyHint`，不是三处各写一份。
- **结构化错误信封**：`{"ok":false,"error":{"code","message","detail"},"nextAction"}`。
  稳定枚举 `BAD_ARGS` / `UNKNOWN_OP` / `MISSING_INPUT` / `ENV_MISSING` / `NOT_A_DIR`。
  `ENV_MISSING` 归退出 `2`（没能测），不是 `1`（结论为否）—— 两者处置相反。
- **`docs/STATUS.md`**：五态词表（`verified` / `limited` / `not-run` / `failed` /
  `not-applicable`）+ 逐能力证据与边界。**`not-run` 不是通过**。
- **`docs/MEASUREMENTS.md`**：全部实测数字的**唯一权威页**（分母 + settle 窗口 + as-of +
  复算命令）。README / `llms.txt` / MCP `instructions` 改为引用它，不再各抄一份。
- **`docs/README.md`**（文档导航，两张表）、**`docs/FEATURES.md`**（能力清单与「明确不做」）、
  **`docs/concepts.md`**（概念表）、**`docs/cli/README.md`**（6 个 op 的契约参考）、
  **`docs/AGENT-ENTRY.md`**（接入方式与自检命令）。
- **发布证据包**：`docs/releases/evidence/v1.3.0/` 四件套（`baseline.md` / `test-cases.md` /
  `test-report.md` / `manifest.json`），manifest 里冻结三份 md 的 SHA256。
  `tools/release-check.mjs` 机械核对：四处版本一致、CHANGELOG 有本版段、四件套齐、
  哈希逐字节相符、用例行 `ID | 结果 | ≥30 字符证据`、证据文件已入库。
  **发布需 `result` 与 `independentReview` 都为 `pass`** —— 独立复核不能自签。
- **一键安装**：`install/install.ps1` / `install/install.sh` ——
  **先取 `SHA256SUMS.txt` 逐资产校验，通过才解包替换**；装完做版本对账（`list` 能跑、
  版本与校验和一致才算成功）；`PCB_AUTO_PRESERVE=1` 保留本地改动。
  `tools/pack-release.mjs` 打白名单包（确定性 ustar+gzip，零第三方依赖）。
- **Agent Skill 包**：`.agents/skills/pcb-auto/`（入口 `.agents/skills/pcb-auto/SKILL.md` + 5 个 references：
  `contracts` / `pitfalls` / `gates` / `environments` / `examples`；行数随文档演进而变，别记）。
  任何支持 Agent Skills 的客户端可直接加载，不必先读 `AGENTS.md`。
- **`.github/workflows/release.yml`**：`push: tags: v*` 触发，先 `release-check` + `npm test`，
  再用 `if:` 条件挡住 draft / prerelease / 含 `-` 的 tag，最后附资产（tarball + `SHA256SUMS.txt`）。
- **`.claude-plugin/marketplace.json`**：`install/install.mjs` 一直教用户
  `/plugin marketplace add`，但清单文件从来不存在 —— 那条路径一直是坏的。
- **两个 issue 表单**（`gate-failure` / `capability-gap`），必填「命令 + 退出码 + 已排查」，
  把「无法复算的报告」挡在门外。

### 修复

- **闸门范围与工作树的歧义**（`test/_git.mjs` + 3 道闸门）：
  闸门默认扫「已跟踪 ∪ 未跟踪」，这在脏工作树上会红，而红的原因可能是**别人的在飞中间
  产物**，于是出现「本地红、CI 绿」—— 人分不清是哪一种。新增
  `PCB_AUTO_GATE_SCOPE=tracked`（只检查已跟踪 = 复现 CI 在干净 clone 上的行为）与
  `npm run test:ci`。**关键在它打印被跳过的未跟踪文件数量**：少看了多少，输出里写着；
  `npm test` 的默认口径没有被改松；不认识的值退 `2` 不猜。
- **`mcp/server.mjs` 的 `serverInfo.version` 写死 `1.0.0`**，而包是 `1.2.0`。
  现在版本从 `package.json` 读，全仓单一真源。
- **MCP `instructions` 与 `llms.txt` 里的数字过期两版**（56 / 53，实际是 156 / 114）。
- **`npm pack` 打的是源码快照**：`files` 曾含 `test/ scripts/ designs/ api/`，v1.2.0 时
  tarball 是 6.4 MB / 589 文件。v1.3.0 收敛到「跑得起来所需」并加 `.npmignore`。
  **具体文件数 / 体积只在 [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md) 维护**（它会随文档增长变，
  抄在这里必然过期）—— 那页的读数是在**干净 worktree** 量的，主工作树因为有并行会话的未跟踪文件会偏大。
- **版本号有四处副本**（`package.json` / `.claude-plugin/plugin.json` /
  `plugin/package.json` / `CITATION.cff`），此前靠人工同步。现在由 `release-check` 机械对账。
- **`video/film-v2/edit/assemble.py` 的 docstring** 里有 `\:` 无效转义，Python 3.12+ 会告警，
  语法闸门把它判成真错 —— 改成 raw string。

### 证据

- `node cli/pcb.mjs census --settle 180` → `2026-12-07T18:50:05+08:00` / `source=live` /
  跑的是**本版提交里的** `scripts/fabcheck.js`（sha12 `30CBAC29A8FC`），快照已随本版入库：
  **159 目录 → 114 可打样（71.7 %）/ 45 有阻断（28.3 %）/ 0 解析错**。
  危险方向分歧 **0 / 106**、悲观方向分歧 8 / 53。（同日更早读数 156 → 158 → 159：新增的目录
  全都不可下单，所以可下单数一直是 114 而占比从 73.1 % 降到 71.7 %。见 `docs/MEASUREMENTS.md`。）
- `node test/cli-contract.mjs` → 25 项全过（含大小写 / `__proto__` / `constructor` 三类负样本）。
- `node test/plugin-harness.mjs` → 10 项全过；`node test/mutants.mjs` → 16/16 命中，
  覆盖 15/72 = 20.8 %（自打印分母）。
- `node tools/release-check.mjs` → 三份 md 的 SHA256 与 manifest 逐字节相符；
  拿掉 `independentReview` 的 `pass` 它会红（证明这道门禁不是装饰）。
- `pwsh -File install/install.ps1 -Check -From dist` → `check passed` / 退出 `0`；
  篡改 `SHA256SUMS.txt` 一行后 → 退出 `1`（负样本真红）。
- 全量 `npm test`：38 道闸门，约 6–7 分钟（`test/cli-contract.mjs`、`test/numbers-consistency.mjs` 及其对抗套件本版起接进这条链）；`npm run test:ci` 是同一套的 CI 范围复现。

### 已知限制（本版未解）

- **没有任何一块板被制造过。** 所有「可打样」都是文件层面的判断。
- `build` 仍只支持 Windows + 嘉立创 EDA Pro 4.1.111；其余 5 个 op 跨平台。
- `fabcheck` 仍不做自己的电气 DRC（间距/短路/连通性归 EDA DRC + `scripts/verify-drc.js`，
  两者合取才是「能下单」）。
- 同一设计多次运行的 DRC 结论**不可完全复现**。
- **本版无现场 EDA 构建验收**（`acceptanceScope: delivery-engineering`，
  `deferredScope: live-eda-build`）；`docs/releases/evidence/v1.3.0/manifest.json` 里写明。
- `install.sh` 只在 Windows 的 Git Bash 跑过，未上 macOS / Linux 真机。

## [v1.2.0] — 2026-12-03

主题：**批处理不再能把自己打死 —— 并发有上限、超时杀整棵树、临时板可清理。**
另附：演示视频入库（只放一支）、文档链接闸门、社区资料补齐。

### 新增

- **文档链接闸门**（[`test/doc-links.mjs`](test/doc-links.mjs)，已接进 `npm test`）：
  已跟踪 markdown 的每个本地链接都必须指向真实存在的文件/目录；跳过代码块与行内代码
  （避免把示例/正则当成断链）；`--selftest` 证明它对断链变红、对代码里的示例保持沉默。
  起因是 README 曾引用 12 个从未入库的媒体/文档，GitHub 上全是 404，而没有一道闸门会红。

### 修复

- **`pcb build` 没有本地并发上限**（`core/ops.mjs`）：每次调用立刻 spawn 一个
  `pwsh run-all.ps1`，而 `.pipeline.lock` 只是**排队**。批量调用会同时挂着几十个
  pwsh 等锁，提交内存被吃满后连新进程都起不来（2026-12-03 实测）。
  现在 `core/build-semaphore.mjs` 在 spawn 之前限流：默认 3（`PCB_AUTO_MAX_BUILDS`），
  返回值新增 `queueMs` / `concurrency`。`pcb census` 同样限为 1（`PCB_AUTO_MAX_CENSUS`）。
- **超时/取消只杀直接子进程**（`core/proc-utils.mjs`）：`child.kill()` 留下
  `lceda-pro.exe` / python / node 孙进程，它们继续持有 EDA session 与内存。
  现在 Windows 走 `taskkill /T /F`、POSIX 走 `kill(-pgid)`；超时/取消退出码归 2
  （没能测完），不再冒充「结论为否」。
- **`run-all.ps1` 两处 python 调用无超时**：改成 `Invoke-PythonTimed`
  （`Start-Process` + `WaitForExit` + `taskkill /T`），超时默认 300s
  （`PCB_PYTHON_TIMEOUT_SEC`），并落成「文档未通过 + 写明超时」而非静默挂住。
- **`fab-census.py` 把超时吞成 `fab_exit=None`**：现在记录 `timed_out` /
  `error_reason` / `elapsed_s`，顶层给 `dirs_timed_out` 与 `errors[]`；
  新增 `--timeout`。`tally()` 口径不变。

### 证据

- `node test/concurrency.mjs`：16→21 条断言，含「8 并发峰值 = 3」「孙进程随超时被杀」
  「3 个 census 串行化」「量具卡住不读旧报告」。
- `node test/plugin-harness.mjs` 10/10；`node cli/pcb.mjs census --settle 180` 可复跑。

### 文档与演示

- **演示视频入库（只放一支）**：`docs/media/reel-9x16.mp4` —— ESP32-S3 无线麦克风板
  16.8 s 发布片 + 海报。16:9 / 1:1 / 4:5 与 78.4 s 总片可由同一命令重出，投放副本不入库
  （母版在 gitignored 的 `video/reel/out/v4/`）。README 首页置顶该片；同时补上
  `docs/DEMO-REFS.md` 与 `video/reel/README.md` —— 它们此前被 README 引用却从未提交，
  GitHub 上点开是 404。
- 新增 [CONTRIBUTING.md](CONTRIBUTING.md)：环境、三条命令、必须自己跑的闸门、
  目录规矩与并发上限（不是重复 AGENTS.md，而是给第一次来的人一条可执行路径）。
- 英文 README 同步该演示片（原来指向 v1.0.0 release 里的旧片）；新增 [SECURITY.md](SECURITY.md)
  （私下报告渠道、在/不在范围内的漏洞、7 天内确认）。
- 补齐社区资料：[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)（Contributor Covenant 2.1）、
  issue 表单（bug / feature / 配置）、[PR 模板](.github/pull_request_template.md) ——
  GitHub 社区健康度从 71% 到 100%。模板里把「命令 + 退出码 + 关键读数」和
  「没验到什么」设成必填，避免收到无法复算的报告。

## [v1.1.0] — 2026-11-27

主题：**把「结论会错」的缺口逐个补掉，并让 CI 真的验证 24 道闸门。**

### 新增

- **`npm run doctor`**（`scripts/preflight.mjs`）：换机器部署前的 10 项前置检查，
  阻塞项附带修法而不只是错误。在**出过问题的那台机器**上实测过。
- **`NOTICE.md`**：README 一直链接它却不存在。写清「没有一块板被制造过」、
  MIT 覆盖范围、使用风险、引用规范。
- **CI `gates` workflow**：此前 CI 只跑 7 道闸门，而 README 声称 24 道。
  现在在 `windows-latest` 上 `npm install` + `npm test` 整套跑，并断言
  「契约闸门没有静默跳过」「闸门数 ≥ 20」。
- **7 道新闸门**（闸门总数 16 → 24）：`LOGTIMELINE`、`ENCGATE`、`ROUTEORDER`、
  `SIZESACC`、`DRCVERDICT`、`FABDRC`、`RUNDIR` 等，每条都做了「先造坏、看红、
  再逐字节还原」的双向证明。

### 修复

- **`run-all` 退出码二态 → 三态**：环境故障（EDA 起不来、非 JSON、未捕获异常）
  此前与「DRC 查出违规」共用退出码 `1`，处置完全相反。现在 `0` 通过 / `1` 有结论 /
  `2` 没能测量，并落盘 `exitCode` / `exitWhy`。
- **`fabcheck` 从不读 DRC**：它被写成「能不能下单的唯一权威」，却只用 `_run.json` 核对板框。
  **26 / 70 个有 DRC 读数的目录**此前能拿到 `verdict: PASS`。现在自述有叶子即阻断
  （`drc.leaves.open`，单向：只用「有」否决，绝不用「没有」背书），并常驻
  `scope.electrical` 声明它不查什么。
- **中文/重定向环境下的 UTF-8**：`[Console]::OutputEncoding` 在被重定向时落到系统
  ANSI 代码页，导致子进程中文 JSON 解析失败、被报成「fabcheck 输出不是 JSON」。
  `run-all.ps1` 现在强制 UTF-8。
- **`core/ops.mjs` 的 runDir 提取**：路径含空格时被截断（作者机器路径无空格，本机永远复现不了）。
- **五处闸门「跑不起来」退 1**：缺 `PCB_AUTO_PWSH`、缺夹具、参数变更等此前被报成
  「发现了失败」。现按契约归 `2`。
- **布线变体排序**：同一变体成功后再跑，零产出却耗 60–87 s。改成本更低的方式排序
  （产出过 −1 / 贵且空转 −2 / 便宜探针不动），实测零产出时间 111.5 s → 77.6 s。

### 变更

- **`SIZES` 的口径写进表头**：它是布局器的**碰撞盒**，不是焊盘跨距；
  约束是「声明 ≥ 成品实测铜范围」，由第 23 关钉着（基线 `test/fixtures/sizes-measured.json`）。
- README 的 census 表按新口径重算（`2026-11-27T10:03:46Z` / settle 180 / 分母 80），
  已知限制新增第 7、8 条。

### 已知限制（本版未解）

- `fabcheck` **仍不做自己的电气 DRC**（需要网表 ↔ Gerber 的焊盘级归属）。
  电气间距/短路由 EDA DRC + `scripts/verify-drc.js` 负责，两者合取才算可下单。
- 结果**不可完全复现**：同一设计多次运行可能得到不同 DRC 结论。
- 只支持嘉立创 EDA Pro 4.1.111。

## [v1.0.0] — 2026-11-26

首个发布：从一句中文想法到可下单 PCB 的完整链路，含 16 道闸门、独立 DRC 复核、
可复算的失败率与 DFM 检查。演示片 `ai-pcb-v9.mp4`（31.6 s）随发布附带。
