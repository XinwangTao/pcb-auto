# v1.4.0 发布证据 · 用例表

用例 ID 供 `test-report.md` 逐行引用。判据列出现 `deferred` 的用例是**延期用例**：
报告里必须保持 `not-run`（或 `fail`），写成 `pass` 会被 `tools/release-check.mjs` 判红。

本版相对 v1.3.0 新增两条用例（`T8` / `T9`），对应本版唯一的两类新能力；
`T1`–`T7` 与 `E1` / `N1` / `D1` 沿用 v1.3.0 的口径，便于跨版本对照。

| ID | 用例 | 输入 | 判据 |
|---|---|---|---|
| T1 | 全仓语法闸门 | `node test/syntax-gate.mjs` | 退出 0；`SYNTAX=PASS`；输出同时给出「解析了 N 个有可检语法的文件」与「另 K 个没有可检语法、未解析」两个分母。**必须按每个文件的真实执行形式解析**（`.js` 用 `node --check` 会让 90+ 个 invoke 函数体假红，那不是判据） |
| T2 | 文档链接/锚点/引用 | `node test/doc-links.mjs` + `node test/doc-refs.mjs` + `node test/doc-anchors.mjs` | 三条都退出 0；断链、烂引用、锚点失效任一出现即红。`doc-refs` 要求「被指到的那一行非空」，带内容锚点的引用还要求「那一行真的含这段文字」；`doc-anchors` 要求每个受保护符号至少被一处引用指到含它的行 |
| T3 | 契约层（cli-contract） | `node test/cli-contract.mjs` | 退出 0；**每个**操作的 `access` 元数据（`effect` / `needsEda` / `needs` / `exitCodes` / `idempotent`）都被断言；未知操作退 2 并列出合法操作。操作集合与条数由测试内**硬编码**的承诺清单钉住，不从被测对象推导 |
| T4 | 插件薄壳 | `node test/plugin-harness.mjs` | 退出 0；薄壳对 `core/ops.mjs` 的转发不被复制成第二份实现；注册的工具集合与硬编码承诺一致 |
| T5 | 变异测试 | `node test/mutants.mjs` | 退出 0；fabcheck 判据「注册了」与「会响」两个读数的分子分母**现算**，不硬编码 |
| T6 | 交付一致性 | `pwsh -NoProfile -ExecutionPolicy Bypass -File verify-delivery.ps1 -SkipCensus` | 退出 0 且 `VERDICT=PASS`、`FAIL 0`。**必须带 `-SkipCensus`**：不带它时脚本会重跑普查并**重写 `out/_probe/fab-census.json`**，把随本版入库的冻结快照覆盖掉 —— 而那份快照是所有普查读数的复算锚点，验证动作不该改掉被测证据。**需要两类语料**：`out/` 产物目录 + `video/out` 成片（后者被 gitignore，裸 clone 里没有）。缺输入时该脚本给 `VERDICT=NOSAMPLE` + 退出 2 —— 那是「没法判定」，**不算通过**，也不许记成失败 |
| T7 | DFM 普查可复算 | `node cli/pcb.mjs census --settle 180` | 输出 `source=live`，并带分母、settle 窗口与 ISO 8601 时刻；快照里的 `fabcheck_sha256_12` 必须等于**本版提交**的 `scripts/fabcheck.js`；`dirs: 0` 必须配 `emptyNote` |
| T8 | **A2 图幅真的被 EDA 接受**（本版新增） | `pwsh -NoProfile -File .\\run-all.ps1 -Design designs\\d14b-stepper-closed-loop.json`（会驱动 EDA，2–20 分钟） | 三条同时成立才算通过：① `layout-report.json` 的 `page` 是 `A2` 且 `sheet` 为 A2 尺寸；② **成品 `Schematic.pdf` 的 `/MediaBox` 换算成毫米落在 A2（594×420）附近** —— 这是「EDA 真的接受了」与「代码自说自话」的唯一分界；③ 日志里没有 `paperSizeRetryA3` / `paperFallback`（有就是退化了，必须记 `fail` 并写明退化到哪一档）。另附带记录 `_run.json` 的 `drcPassed` / `exportsOk` 作为旁证，但它们**不能**替代①②③ |
| T9 | **两个新操作的行为契约**（本版新增） | `node test/review-gate.mjs` + `node test/place-audit-gate.mjs` + `node test/vendor-drift.mjs`；另手工跑 `review` / `place-audit` / `fabcheck --review` | ① `review` 同一输入两次 stdout **逐字节相同**；缺 Python 或显式点名的 stage 缺工具时退 2，auto 模式缺工具记 `skipped` 并写 reason（不许静默）；② `place-audit` 的读数能从产物复算、同一输入确定性、缺输入退 2，且**不产生 exit 1**（它只给读数不判定）；③ `fabcheck --review` 的退出码与不带 `--review` **完全相同**（review 跑不起来也不许改变可下单结论）；④ `vendor/kicad-happy` 的逐文件 sha256 清单被钉住，改一字节即红；⑤ 上游 MIT LICENSE 逐字在位 |
| E1 | release-check 自身负样本 | 改一字节后运行 `node tools/release-check.mjs`；以及 `--root` 夹具 | 改字节后退出 1 且报 `SHA256` 不符；改回后哈希恢复；夹具里除独立复核外全绿时，红的原因只剩 `independentReview` |
| N1 | 未知 op / 缺参数 | `node cli/pcb.mjs nosuchop`；`node cli/pcb.mjs fabcheck`（无参数） | 两者都退出 2（调用错误），不是 0 也不是 1 |
| D1 | 现场 EDA 构建**逐设计回归** | 对 `designs/` 里每个设计跑 `node cli/pcb.mjs build <design>.json` | deferred：本版只跑了 `d14b` 一个设计的现场构建（作为 T8 的证据），**没有**逐设计回归，`deferredUntil: follow-up` |
