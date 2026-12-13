# v1.6.0 发布证据 · 用例表

范围见 `baseline.md`：`acceptanceScope=docs-and-metadata-integrity`，
`deferredScope=live-eda-build-regression`。

本表只列**本版真的会跑**的用例。「判据」一列写的是「什么算通过」，不是「跑出来是什么」——
后者在 `test-report.md` 里逐行记录，跑不出来的行记 `not-run` 并写明原因。

| ID | 用例 | 输入 / 命令 | 判据 |
|---|---|---|---|
| T1 | 全仓语法闸门 | `node test/syntax-gate.mjs` | 退出 0；`SYNTAX=PASS`；输出同时给出「解析了 N 个有可检语法的文件」与「另 K 个没有可检语法、未解析」两个分母。**必须按每个文件的真实执行形式解析**（`.js` 用 `node --check` 会让 `invoke` 函数体假红，那不是判据） |
| T2 | 文档链接 / 引用 / 锚点 | `node test/doc-links.mjs` + `node test/doc-refs.mjs` + `node test/doc-anchors.mjs` | 三条都退出 0；断链、烂引用、锚点失效任一出现即红。`doc-refs` 要求「被指到的那一行非空」；带内容锚点的引用还要求那一行真的含这段文字 |
| T3 | 契约层（cli-contract） | `node test/cli-contract.mjs` | 退出 0；**每个**操作的 `access` 元数据（`effect` / `needsEda` / `needs` / `exitCodes` / `idempotent`）都被断言；未知操作退 2 并列出合法操作。操作集合与条数由测试内**硬编码**的承诺清单钉住，不从被测对象推导。本版该清单有 **13** 个操作 |
| T4 | 插件薄壳 | `node test/plugin-harness.mjs` | 退出 0；薄壳对 `core/ops.mjs` 的转发不被复制成第二份实现；注册的工具集合与硬编码承诺一致。本版插件遍历整张 `OPS` 表，因此注册 **13** 个工具——这也正是本版修掉的那批「6 个工具」文档错误所依据的事实 |
| T5 | 变异测试 | `node test/mutants.mjs` | 退出 0；`fabcheck` 判据「注册了」与「会响」两个读数的分子分母**现算**，不硬编码；未命中为 0 |
| T6 | 交付一致性 | `pwsh -NoProfile -ExecutionPolicy Bypass -File verify-delivery.ps1 -SkipCensus` | 退出 0 且 `VERDICT=PASS`、`FAIL 0`。**必须带 `-SkipCensus`**：不带它脚本会重跑普查并**重写 `out/_probe/fab-census.json`**，把随本版入库的冻结快照覆盖掉 —— 验证动作不该改掉被测证据。**需要两类语料**：`out/` 产物目录 + `video/out` 成片（后者被 gitignore）。缺输入时该脚本给 `VERDICT=NOSAMPLE` + 退出 2 —— 那是「没法判定」，**不算通过**，也不许记成失败 |
| T7 | 普查读数可复算 + 发布通道 | `node cli/pcb.mjs census verify-published` + `node test/census-snapshot-gate.mjs` + `node test/census-publish-gate.mjs` + `node test/fab-ok-rate.mjs` | 四条都退出 0。① `verify-published` 能用 `measurement_id` 重算核对入库快照，且报出与快照一致的 `n`；② 快照带的 `published_at` / `measurement_id` 两个戳记齐备（缺任一个即红）；③ **测量不等于证据**：跑一次普通普查后入库快照必须**逐字节未变**，只有显式 `census publish` 才允许替换它；④ 快照里的 `fabcheck_sha256_12` 必须等于**本版提交**的 `scripts/fabcheck.js` |
| T8 | 十个入口与同一份快照一致 | `node test/numbers-consistency.mjs` | 退出 0；16 个断言入口全部 PASS。其中 10 个入口必须与快照同源：目录数 / 可下单 / 有阻断 / 两个占比（分母可复算）/ as-of / `fabcheck` 的 sha12 / 阻断分类逐项；其余 6 个是结构断言（as-of 合理性、读数索引、手抄计数、文件行数、否定语境、闸门条数）。**这是本版的核心用例**：本版发布的就是「十个入口重新与一份新快照对齐」 |
| T9 | 发布门禁 | `node tools/release-check.mjs --version v1.6.0` | 退出 0。版本在 `package.json` / `.claude-plugin/plugin.json` / `plugin/package.json` / `CITATION.cff` 四处一致；`CHANGELOG.md` 有本版段；`docs/releases/evidence/v1.6.0/` 四件套齐、三份 md 的 SHA256 与 `manifest.json` 逐字节相符、四份文件均已被 git 跟踪；`result` 与 `independentReview` 均为 `pass`；用例行合格 |
| T10 | 开源元文件与版本声明 | `node -e` 解析 `.github/dependabot.yml` / `.github/CODEOWNERS` / `.editorconfig` + `node -e "JSON.parse"` 三个 JSON 版本文件 | ① `dependabot.yml` 能被 YAML 解析且 `version: 2`、含 npm 与 github-actions 两个 `package-ecosystem`；② `CODEOWNERS` 只有一位 owner（`@XinwangTao`）——**不许**写成像有独立第二双眼睛；③ `.editorconfig` 的换行约定与 `.gitattributes` 一致（`* → lf`、`ps1/psm1/bat/cmd → crlf`）；④ `.claude-plugin/plugin.json`、`plugin/package.json`、`package.json` 三份 JSON 可解析且 `version` 均为 `1.6.0` |
| E1 | 负样本：证据不可被静默改写 | 在 `baseline.md` 最终字节追加 1 个空格 → `node tools/release-check.mjs --version v1.6.0`；再逐字节还原 | 注入后 `release-check` 退出 **1** 且报 `[SHA256] baseline.md` 不符；还原后与 `manifest.json` 记录的值**逐字节相同**。三个哈希（注入后 / manifest 记录 / 还原后）必须能由闸门**现算**核对，不能只在散文里声称 |
| N1 | 负样本：调用错误一律退 2 | `node cli/pcb.mjs nosuchop` / `node cli/pcb.mjs fabcheck`（无参数）/ `node cli/pcb.mjs describe __proto__` | 三条都退出 **2**（调用错误），并给出结构化信封 / `code=UNKNOWN_OP` + 合法操作清单。不许退 0（伪装成功）或退 1（伪装结论为否）—— 三态退出码是本仓库所有操作对外的唯一权威 |
| D1 | deferred：逐设计现场 EDA 构建回归 | `pwsh -NoProfile -File .\run-all.ps1 -Design <每个 designs/*.json>` | **本版 `not-run`**。`deferredScope=live-eda-build-regression`，`deferredUntil=follow-up`。跑它要 Windows + 嘉立创 EDA Pro 4.1.111 客户端，且每个设计 2–20 分钟；本版一次都没跑，所以本版**不主张**流水线在当前代码上能画出任何一块板 |
