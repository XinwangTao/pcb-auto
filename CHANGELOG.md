# CHANGELOG

本文件记录**对外可见**的变化。格式参考 Keep a Changelog；版本号从 `v1.0.0` 起。

> 每条都尽量给出**可复算的依据**（闸门名、提交、或仓库内的探针文档）。
> 没有依据的结论不写进来 —— 那是口号，不是记录。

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
- **Agent Skill 包**：`.agents/skills/pcb-auto/`（入口 `.agents/skills/pcb-auto/SKILL.md` 97 行 + 5 个 references：
  `contracts` / `pitfalls` / `gates` / `environments` / `examples`）。
  任何支持 Agent Skills 的客户端可直接加载，不必先读 `AGENTS.md`（153 行）。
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

- `node cli/pcb.mjs census --settle 180` → `2026-12-05T17:04:17+08:00` / `source=live` /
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
