# v1.3.0 发布证据 · 用例表

用例 ID 供 `test-report.md` 逐行引用。判据列出现 `deferred` 的用例是**延期用例**：
报告里必须保持 `not-run`（或 `fail`），写成 `pass` 会被 `tools/release-check.mjs` 判红。

| ID | 用例 | 输入 | 判据 |
|---|---|---|---|
| T1 | 全仓语法闸门 | `node test/syntax-gate.mjs` | 退出 0；`SYNTAX=PASS`；输出同时给出「解析了 N 个有可检语法的文件」与「另 K 个没有可检语法、未解析」两个分母 |
| T2 | 文档链接/锚点/引用 | `node test/doc-links.mjs` + `node test/doc-refs.mjs` + `node test/doc-anchors.mjs` | 三条都退出 0；断链、烂引用、锚点失效任一出现即红 |
| T3 | 契约层（cli-contract） | `node test/cli-contract.mjs` | 退出 0；6 个 op 的 access 元数据与退出码三态被断言 |
| T4 | 插件薄壳 | `node test/plugin-harness.mjs` | 退出 0；薄壳对 `core/ops.mjs` 的转发不被复制成第二份实现 |
| T5 | 变异测试 | `node test/mutants.mjs` | 退出 0；fabcheck 判据「注册了」与「会响」两个读数的分子分母现算，不硬编码 |
| T6 | 交付一致性 | `pwsh -NoProfile -ExecutionPolicy Bypass -File verify-delivery.ps1 -SkipCensus` | 退出 0 且 `VERDICT=PASS`、`FAIL 0`。**必须带 `-SkipCensus`**：不带它时脚本会重跑普查并**重写 `out/_probe/fab-census.json`**，把随本版入库的冻结快照覆盖掉 —— 而那份快照是 `docs/MEASUREMENTS.md` 全部读数的复算锚点，验证动作不该改掉被测证据。**需要两类语料**：`out/` 产物目录 + `video/out` 成片（后者被 gitignore，裸 clone 里没有）。缺输入时该脚本给 `VERDICT=NOSAMPLE` + 退出 2 —— 那是「没法判定」，**不算通过**，也不许记成失败 |
| T7 | DFM 普查可复算 | `node cli/pcb.mjs census --settle 180` | 输出 `source=live`，并带分母、settle 窗口与 ISO 8601 时刻；快照里的 `fabcheck_sha256_12` 必须等于**本版提交**的 `scripts/fabcheck.js`；`dirs: 0` 必须配 `emptyNote` |
| E1 | release-check 自身负样本 | 改一字节后运行 `node tools/release-check.mjs`；以及 `--root` 夹具 | 改字节后退出 1 且报 `SHA256` 不符；改回后哈希恢复；夹具里除独立复核外全绿时，红的原因只剩 `independentReview` |
| N1 | 未知 op / 缺参数 | `node cli/pcb.mjs nosuchop`；`node cli/pcb.mjs fabcheck`（无参数） | 两者都退出 2（调用错误），不是 0 也不是 1 |
| D1 | 现场 EDA 构建 | `node cli/pcb.mjs build designs/d1.json`（需 `lceda-pro` 与 2–20 分钟） | deferred：本版不做现场 EDA 构建验收，`deferredUntil: follow-up` |
