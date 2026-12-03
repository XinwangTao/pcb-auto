# CHANGELOG

本文件记录**对外可见**的变化。格式参考 Keep a Changelog；版本号从 `v1.0.0` 起。

> 每条都尽量给出**可复算的依据**（闸门名、提交、或仓库内的探针文档）。
> 没有依据的结论不写进来 —— 那是口号，不是记录。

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
