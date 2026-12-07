# v1.4.0 发布证据 · 基准

## 版本与范围

- 版本：`v1.4.0`
- 验收范围 `acceptanceScope`：`review-and-placement-audit` —— 两件新增能力
  （静态设计评审 `review`、布板质量代理量具 `place-audit`）＋ 原理图排版回归修复
  （图幅自动选择 A4→A3→A2、A2 首次被真实构建验证）＋ 仓库卫生（开发者路径、视频中间产物）。
- 延期范围 `deferredScope`：`live-eda-build-regression`（把现场 EDA 构建作为**发布闸门**逐设计复核），
  `deferredUntil: follow-up`。
  说明：本版**并没有完全禁跑 EDA** —— 12-07 那次 `d14b` 构建是真的跑了，并产出了本版最重要的一条证据
  （A2 图幅被 EDA 接受，见 `test-report.md` 的 T8）。但「每条设计都跑一遍现场构建」没有做，
  所以不主张「本版流水线在所有设计上都回归过」。
- 起点提交：`bb57d0c`（v1.3.0 之后 `main` 的 HEAD；本版改动以工作树为准，
  最终由 Lead 集成提交后打 tag）。
- 测于（ISO 8601）：2026-12-07 起，本机离线验收（时刻逐行见 `test-report.md` 的读数索引）。

## 环境

- 操作系统：Windows 11（NT 10.0.26200.0）
- Node.js：`v24.19.0`（`node --version` 实测）
- PowerShell：`7.7.0`（`$PSVersionTable.PSVersion` 实测）
- Python：`3.11.7`（`python -V` 实测）—— 本版新增的 `review` 硬依赖 Python ≥ 3.10
- git：本机 PATH 上的 `git`

## 通过阈值

1. `node tools/release-check.mjs` 退出 0（版本多处一致、CHANGELOG 段存在、四件套齐且哈希逐字节相符、
   两份结论均为 `pass`、用例行合格、证据已被 git 跟踪）。
2. `npm test`（即 `node scripts/run-gates.mjs`）退出 0：**47 道闸门全跑、无失败、无环境缺件**。
   条数从 `scripts/run-gates.mjs` 的 `GATES` 现读，不在本文写死。
3. 在范围内的用例（`test-cases.md` 里未标 `deferred` 的行）状态必须为 `pass`；
   延期用例保持 `not-run`。
4. 独立复核者只读复跑后，把 `manifest.json` 的 `independentReview` 改为 `pass`。

## 边界（本版不主张什么）

- **没有任何板被制造过**；「能不能下单」只认 `fabcheck` 的退出码（0 可下单 / 1 阻断 / 2 调用错误），
  不认 `_run.json.ok`。
- **`review` 是静态规则评审，不是电气验证。** 它跑的是 vendored 的上游规则（MIT，见 `NOTICE.md`），
  不测短路/间距，不主张 EMC 合格，不构成「可下单」的依据。
- **`place-audit` 全是代理指标。** MST 长度与去耦距离是**器件中心到中心**，交叉数只画
  「这张图有多缠」，不是布线成本（四层板上一次交叉常换一个过孔）。方法出处那一页自己写明
  「Nothing on this page was measured on a bench」。它**不判定好坏**，没有 exit 1。
- **A2 图幅被 EDA 接受，是「一次」观测**（58 件设计 × 这一版 EDA），不是保证。换 EDA 版本或换设计
  仍可能退化，退化时会有 `paperSizeRetryA3` / `paperFallback` 日志 —— 那才是判据。
- 任何百分比/通过率必须带分母、settle 窗口与 ISO 8601 时刻；本证据包里不写没有分母的数字。
- 读数只覆盖本机可离线复跑的闸门。凡本机跑不出来或会改写已发布证据的用例，
  `test-report.md` 记 `not-run` 并写明原因 —— 不许把「没测」记成「通过」。
- 主工作树里**并行会话**的改动（其他 agent 正在驱动的 EDA 构建）不属于本版主张；
  本版只对提交时刻的树负责。`pipeline3.js` 在本版验收期间被并行构建多次改写，
  所以本文的 `ANCHOR-BASE` 与行号锚点都以提交时刻的那一份为准，并用内容锚点而非偏移量锁定。
