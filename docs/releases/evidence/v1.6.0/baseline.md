# v1.6.0 发布证据 · 基准

## 版本与范围

- 版本：`v1.6.0`
- 验收范围 `acceptanceScope`：`docs-and-metadata-integrity` —— 本版可机器核验的内容是
  **发布物的一致性**，不是新功能的运行时行为。具体三件：
  1. **已发布读数的单一真源**：`out/_probe/fab-census.json` 被重新发布（测量 `A3B1F33C059F`），
     十个对外入口（中/英 README、`llms.txt`、MCP `initialize.instructions`、`AGENTS.md`、
     `docs/STATUS.md`、`docs/MEASUREMENTS.md`、`CHANGELOG.md`、发布证据本身）与它逐项对齐，
     由 `test/numbers-consistency.mjs` 的 16 个入口断言。
  2. **版本声明三处对齐**：`.claude-plugin/plugin.json` / `plugin/package.json` / `CITATION.cff`
     此前停在 `1.4.0`，与本版 `package.json` 的 `1.6.0` 不一致，导致 `v1.6.0` 这个 tag
     在 `tools/release-check.mjs` 处必然被拒；本版把三处对齐并留下复跑判据。
  3. **开源元文件补齐**：`.github/CODEOWNERS`、`.github/dependabot.yml`、`.editorconfig`
     此前缺失；本版补齐，判据是它们能被解析、且角色与仓库**已有的**事实一致
     （单人维护者、npm 生态、`.gitattributes` 已在用的换行约定）。
- 延期范围 `deferredScope`：`live-eda-build-regression`（逐设计现场 EDA 构建作为发布闸门），
  `deferredUntil: follow-up`。本版**一次 EDA 构建都没跑** —— 与 v1.4.0（跑过 `d14b` 一次）不同，
  本版不继承那次观测，也不主张它在当前代码上仍成立。
- 起点提交：`be453c6`（`v1.4.0` 之后 `main` 的 HEAD；本版改动以工作树为准，
  最终由维护者集成提交后打 tag）。
- 测于（ISO 8601）：2026-12-13，本机离线验收；逐行读数各自的 as-of 见 `test-report.md` 的读数索引。

## 环境

- 操作系统：Windows 10.0.26300.9974
- Node.js：`v24.19.0`（`node --version` 实测）
- PowerShell：`7.7.1`（`$PSVersionTable.PSVersion` 实测）
- Python：`3.11.7`（`python -V` 实测）
- uv：`0.6.16`（`uv --version` 实测）—— 只有 `charm` 用它；本版未运行 `charm`
- git：本机 PATH 上的 `git`

## 通过阈值

1. `node tools/release-check.mjs --version v1.6.0` 退出 0（版本多处一致、CHANGELOG 段存在、
   四件套齐且三份 md 的 SHA256 与 `manifest.json` 逐字节相符、两份结论均为 `pass`、
   用例行合格、证据已被 git 跟踪）。
2. `node scripts/run-gates.mjs` 退出 0：**全部闸门跑完、无失败、无环境缺件**。
   条数从 `scripts/run-gates.mjs` 的 `GATES` 现读（现值 **108**），不在本文写死。
3. 在范围内的用例（`test-cases.md` 里未标 `deferred` 的行）状态必须为 `pass`；
   延期用例保持 `not-run`。
4. 独立复核者只读复跑后，把 `manifest.json` 的 `independentReview` 改为 `pass`。

## 边界（本版不主张什么）

- **没有任何板被制造过**，本仓库至今仍然如此。「能不能下单」只认 `fabcheck` 的退出码
  （`0` 可下单 / `1` 有阻断 / `2` 没能测），不认 `_run.json.ok`。
- **本版不主张 `charm` 的两个新开关做过运行时验证。** `--preprocess` 与 `--tab-xy` 在
  `CHANGELOG.md` 的 v1.6.0 段有记录，但它们要跑起来需要 `uv` 加一份**不入库**的第三方
  GPL-3.0 技能目录（见 `NOTICE.md` §四）。本机虽装有 `uv`，本版**没有**跑 `charm`，
  所以本证据包对它们只说「代码与文档在位」，不说「行为已验证」。
- **本版没有跑任何 EDA 构建。** 因此不主张「流水线在当前代码上仍能画出板」，也不主张
  `v1.4.0` 那次 A2 图幅观测在本版继续成立。这两者都属于 `deferredScope`。
- **`review` 是静态规则评审，不是电气验证。** 它跑 vendored 的上游规则（MIT，见 `NOTICE.md`），
  不测短路/间距，不主张 EMC 合格，不构成「可下单」的依据。
- **`place-audit` 全是代理指标。** MST 长度与去耦距离是**器件中心到中心**，交叉数只画
  「这张图有多缠」，不是布线成本。它**不判定好坏**，没有 `exit 1`。
- **普查读数不是这份代码的属性，而是一次测量**（快照内 `corpus_scope` 字段原话：
  「这些数字**不是**这份代码的属性，而是一次测量」）。分母是本机 `out/` 下带 `_run.json`
  的产物目录；换一台机器、换一次 settle 窗口，分母就变。引用时必须连 as-of 一起引。
