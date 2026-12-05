# v1.3.0 发布证据 · 基准

## 版本与范围

- 版本：`v1.3.0`
- 验收范围 `acceptanceScope`：`delivery-engineering` —— 交付工程（发布证据四件套、哈希门禁
  `tools/release-check.mjs`、tag 触发的 release workflow、一键安装脚本、Agent 资产）。
  本版**没有**流水线能力增强，`run-all.ps1` 与 EDA 行为不变。
- 延期范围 `deferredScope`：`live-eda-build`（现场 EDA 构建验收），`deferredUntil: follow-up`。
- 起点提交：`541f3b4`（v1.2.0 的发布提交，`HEAD`；本版改动以工作树新增/修改文件为准，
  最终由 Lead 集成提交后打 tag）。
- 测于（ISO 8601）：2026-12-05T14:30:00+08:00 起，本机离线验收。

## 环境

- 操作系统：Windows 10/11（本机）
- Node.js：`v24.19.0`（`node --version` 实测）
- PowerShell：`7.7.0`（`pwsh -NoProfile -Command $PSVersionTable.PSVersion` 实测）
- git：本机 PATH 上的 `git`
- **本版验收全程不驱动 EDA**：无 `lceda-pro` 参与，也不跑 `run-all.ps1` / `build`。
  `census` 会跑（T7 需要它产出的可复算读数），但它只读磁盘上的 `out/` 产物、**不驱动 EDA**；
  代价是它会被重写 `out/_probe/fab-census.json` —— 本版把其中一版随提交入库作为复算锚点。

## 通过阈值

1. `node tools/release-check.mjs` 退出 0（四类检查全部通过：版本四处一致、CHANGELOG 段、
   四件套齐且哈希逐字节相符、两份结论均为 `pass`、用例行合格、证据已被 git 跟踪）。
2. 在范围内的用例（`test-cases.md` 里未标 `deferred` 的行）状态必须为 `pass`；
   延期用例保持 `not-run`。
3. 独立复核者只读复跑后，把 `manifest.json` 的 `independentReview` 改为 `pass`。

## 边界（本版不主张什么）

- **本版不含现场 EDA 构建验收**：那需要真实 `lceda-pro` 与 10 分钟以上的构建，
  列为 `deferredScope: live-eda-build`，`deferredUntil: follow-up`。
- **没有任何板被制造过**；「能不能下单」只认 `fabcheck` 的退出码（0 可下单 / 1 阻断 /
  2 调用错误），不认 `_run.json.ok`。
- 任何百分比/通过率必须带分母、settle 窗口与 ISO 8601 时刻；本证据包里不写没有分母的数字。
- 读数只覆盖本机可离线复跑的闸门。凡本机跑不出来或会改写已发布证据的用例，
  `test-report.md` 记 `not-run` 并写明原因 —— 不许把「没测」记成「通过」。
