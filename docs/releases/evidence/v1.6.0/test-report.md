# v1.6.0 发布证据 · 测试报告

范围见 `baseline.md`：`acceptanceScope=docs-and-metadata-integrity`，
`deferredScope=live-eda-build-regression`。
本表每一行的读数都是真实跑出来的；跑不出来的行写 `not-run` 并写明原因 ——
不把「没测」记成「通过」。

**测量树**：主工作树（本版改动尚未提交，见 `baseline.md` 的起点提交）。
本版**没有**在干净 worktree 里重测：本版要验的就是「工作树里的十个入口是否与那份新快照对齐」，
换一棵树验的就不是这件事了。因此本版逐行记录 as-of，并声明读数属于主工作树。
环境：Windows 10.0.26300.9974 · Node v24.19.0 · pwsh 7.7.1 · Python 3.11.7 · uv 0.6.16。

| ID | 状态 | 证据（命令与读数） | 边界 |
|---|---|---|---|
| T1 | pass | `node test/syntax-gate.mjs` → `SYNTAX=PASS`，解析 **1286** 个有可检语法的文件全部通过，另有 15 个警告，以及一批 `.md/.json/.csv` 无语法未解析（**不算通过**）；退出 0。**它按每个文件的真实执行形式解析**：本仓大量 `.js` 是 `invoke` 函数体（顶层 `await`），用 `node --check` 会全部假红 | 分母 1286 是**真被解析**的文件数；未解析的那批单独数，不混进「通过」。本行 as-of 见索引 T1 |
| T2 | pass | `node test/doc-links.mjs` → `DOC-LINKS=PASS`，**350** 个本地链接全部指向存在的文件（**253** 个已跟踪 md）；`node test/doc-refs.mjs` → `DOCREFS=PASS`，**225** 处引用有效、其中 **63** 处核对了内容锚点，另有 6 处给出 WARN（非红）；`node test/doc-anchors.mjs` → `DOC-ANCHORS=PASS`，**26** 个符号全部覆盖、**139** 处引用无一越界。三条退出码均 0 | 链接条数与引用条数**不在此写死**（文档每增删一条就变），复跑以当时输出为准。本版改动了十个入口，所以锚点判定用的是**内容**不是行号 |
| T3 | pass | `node test/cli-contract.mjs` → `CONTRACT=PASS 25 项全过（0 跳过）`，退出 0。操作集合由测试内**硬编码**的承诺清单钉住（不从被测对象推导），本版该清单有 **13** 个操作；`node cli/pcb.mjs list` 独立复核为 `version=1.6.0`、13 个操作 | 25 个 `check()`；负样本含未知操作、大小写、`__proto__` / `constructor` / `toString` 注入。**13 这个数字是本版修掉的那批「6 个工具」文档错误所依据的事实** |
| T4 | pass | `node test/plugin-harness.mjs` → `PLUGIN=PASS 12 项全过`，退出 0；薄壳遍历整张 `OPS` 表，注册 **13** 个工具，与硬编码承诺清单一致 | 用加载器钩子替换 DSH 专有 import；被测 `plugin/index.js` 未被测试改写。本版同时修正了 `plugin/cordis.patch.yml` 与 `plugin/index.js` 头部把工具数写成 6 的旧说法 |
| T5 | pass | `node test/mutants.mjs` → `MUTANTS=PASS 16/16 命中 · 覆盖判据 15 / 共 76（19.7%）· 未命中 0`，退出 0 | 19.7% 的分母是 `fabcheck` 的 76 个注册判据（v1.4.0 时为 72，说明判据集合增大了）；覆盖只统计真的在突变输出里出现的 id。`fabcheck` 本体的 sha256_12 见索引 A1 |
| T6 | pass | `pwsh -NoProfile -ExecutionPolicy Bypass -File verify-delivery.ps1 -SkipCensus` → 退出 0，`VERDICT=PASS`，**PASS 20 / INFO 19 / WARN 3 / FAIL 0 / ERROR 0**，耗时约 53 s。用的是本版工作树里的 `verify-delivery.ps1`（sha256_12 见索引 A2）。本机有真实语料，未落 `NOSAMPLE` | **必须带 `-SkipCensus`**：不带它脚本会重跑普查并**重写 `out/_probe/fab-census.json`**，等于验证动作改掉被测证据。裸 clone 缺 `out/` 与 `video/out` → 同一命令给 `VERDICT=NOSAMPLE` + 退出 2（没法判定，不是通过） |
| T7 | pass | `node cli/pcb.mjs census verify-published` → `ok`、`n=280`，退出 0（`measurement_id` 能被重算核对，用它自己的哈希绑在内容上）；`node test/census-snapshot-gate.mjs` → 17 项 ok / 0 fail（含「跑完一次普通普查后入库快照**逐字节未变**」「显式 `--out` 才允许写」「证据带 `published_at` / `measurement_id` 两个戳记」）；`node test/census-publish-gate.mjs` → 30 项 ok / 0 fail；`node test/fab-ok-rate.mjs` → `PASS`。普查读数：`source=live`，`dirs=280` / `198` 可下单 / `82` 有阻断（`fabOk` / `blocked`） / `parseErrors=0` | 分母是**本机** `out/` 下带 `_run.json` 的产物目录，随 settle 与在飞目录变；快照内 `corpus_scope` 字段自己写明「这些数字**不是**这份代码的属性，而是一次测量」。`fabcheck` 的 sha256_12 见索引 A1，且已核对等于本版提交的 `scripts/fabcheck.js`（这也是该闸门的一条断言）。本行 as-of 见索引 T7 |
| T8 | pass | `node test/numbers-consistency.mjs` → `NUMBERS-CONSISTENCY=PASS`，**16 个入口全部 PASS**，退出 0。其中最关键的 10 个入口（中/英 README、`llms.txt`、MCP `initialize.instructions`、`AGENTS.md`、能力状态页、数字权威页、`CHANGELOG`、发布证据、阻断分类）与同一份快照同源：目录数 / 可下单 / 有阻断 / 两个占比 / as-of / `fabcheck` sha12 / 阻断分类七项逐项对齐 | 这正是本版的核心用例：**本版发布的就是「十个入口重新与一份新快照对齐」**。`v1.4.0` 那份入库快照的目录口径与本版不同，两张快照各自带自己的 as-of 与发布戳记，**不可混引**；读数本身的 as-of 与 id 只在读数索引与 `docs/MEASUREMENTS.md` 里各有一份 |
| T9 | pass | `node tools/release-check.mjs --version v1.6.0` → 退出 **0**（`RELEASE-CHECK=PASS`）。版本在 `package.json` / `.claude-plugin/plugin.json` / `plugin/package.json` / `CITATION.cff` 四处一致（本版把后三处从 `1.4.0` 对齐到 `1.6.0`——在此之前这个 tag **不可能**通过）；四件套齐、三份 md 的 SHA256 与 `manifest.json` 逐字节相符、四份文件均已被 git 跟踪 | 这条门禁在本版**之前是红的**：`release.yml` 会拿最高证据目录（当时是 `v1.4.0`）去对 `package.json` 的 `1.6.0`，四处不符。修法不是放宽门禁，而是补齐证据包并让四处版本声明说同一件事。本行 as-of 见索引 T9 |
| T10 | pass | 新增的开源元文件与版本声明：`.github/dependabot.yml` 可被 YAML 解析，`version: 2`，含 `npm` 与 `github-actions` 两个 `package-ecosystem`；`.github/CODEOWNERS` 只有一位 owner `@XinwangTao`（**不**伪称存在独立复核）；`.editorconfig` 的换行约定与 `.gitattributes` 一致（`* → lf`、`ps1/psm1/bat/cmd → crlf`，ps1/psm1 带 BOM——实测 47 个 `.ps1` 里 42 个带 BOM，是该约定被遵守的证据）；三份 JSON 版本文件均可解析且 `version` 均为 `1.6.0` | 这些文件**不制造**任何被验证的行为，它们只是把仓库已有的约定写下来。`dependabot.yml` 的 PR 上限设为 3 是刻意的：本仓的版本号与数字一致性闸门对批量改动敏感，一次涌进十几条依赖 PR 会把「哪条动了哪个数」淹没掉 |
| E1 | pass | 在 `baseline.md` 最终字节追加 1 个空格 → `node tools/release-check.mjs --version v1.6.0` 退出 1 且报 `[SHA256] baseline.md` 不符；逐字节还原后与 `manifest.json` 记录值相同（三个哈希见索引 E1） | 三个哈希都由闸门**现算**核对（注入后 12 位 / manifest 记录 12 位 / 还原后 16 位），不是只在散文里声称。这条负样本存在的理由：一份「说自己是证据」的报告，必须能证明自己**没有被静默改过** |
| N1 | pass | `node cli/pcb.mjs nosuchop` → 退出 2 + `code=UNKNOWN_OP` 并列出合法操作；`node cli/pcb.mjs fabcheck`（无参数）→ 退出 2 的结构化信封；`node cli/pcb.mjs describe __proto__` → 退出 2 | 退出码 2 = 调用错误；不许退 0（伪装成功）或退 1（伪装结论为否）。三态退出码是本仓库所有操作对外的唯一权威 |
| D1 | not-run | deferred：**逐设计**现场 EDA 构建回归（对 `designs/` 每个设计跑一遍 `build`）。本版一次构建都没跑，`deferredUntil: follow-up` | 本版**不主张**流水线在当前代码上能画出任何一块板；也**不继承** v1.4.0 那次 `d14b` 的 A2 图幅观测。需要 Windows + 嘉立创 EDA Pro 4.1.111，每设计 2–20 分钟，且必须由有 EDA 的机器驱动 |

## 实测读数

上表是**结论 + 证据**；这一节把「跑出来到底长什么样」摊开，便于读者和上表逐条对账。

- **T1**：`SYNTAX=PASS`，1286 个有可检语法的文件；另 15 个警告。未解析的那批（`.md` / `.json` / `.csv`）单独数，不算通过。
- **T2**：`DOC-LINKS=PASS` 350 链接 / 253 md；`DOCREFS=PASS` 225 引用（63 处核内容锚点，6 处 WARN）；`DOC-ANCHORS=PASS` 26 符号 / 139 引用。
- **T3**：`CONTRACT=PASS 25 项全过`；`pcb list` 报 `version=1.6.0`、13 个操作。
- **T4**：`PLUGIN=PASS 12 项全过`，注册 13 个工具。
- **T5**：`MUTANTS=PASS 16/16 命中 · 覆盖 15 / 76（19.7%）· 未命中 0`。
- **T6**：`VERDICT=PASS`，`PASS 20 / INFO 19 / WARN 3 / FAIL 0 / ERROR 0`，带 `-SkipCensus`。
- **T7**：`verify-published` 报出快照自己的 `id` 与 `n=280`；快照三项闸门 17 + 30 + 1 条断言全过。
  **具体读数（目录数 / 可下单 / 有阻断 / 解析失败、两个占比、settle 窗口、as-of、`fabcheck` 的 sha）
  一律只见上表的 T7 行与下面的读数索引 T7 —— 本文件不在此处重复誊写。**
  理由不是懒：同一份文件里出现两处同源数字，改一处、漏一处，就会让「数字对、另一处错」
  变成静默通过（本仓库的 `numbers-consistency` 闸门正是被这种重复打穿过）。
- **T8**：`NUMBERS-CONSISTENCY=PASS`，16/16 入口。
- **T9**：`RELEASE-CHECK=PASS`，退出 0。修这一条之前它报 7 项不符，其中 4 项是「三处卫星版本停在 1.4.0」。
- **T10**：三个新文件的解析与角色判据全过（详见上表）。
- **E1**：注入 1 个空格后 `release-check` 退 1 并报 `[SHA256] baseline.md`；还原后逐字节相同（三个哈希见索引 E1）。
- **N1**：三条都给退出 2 与 `UNKNOWN_OP` / 结构化信封。

> 这里**不重复写**各条的时刻与哈希 —— 它们只在下面的读数索引里有一份，避免「同一事实两个值」。

## 独立复核

见 `manifest.json` 的 `independentReview` 字段。它由**另起的只读复核者**填写：
只跑本文点名的命令、逐条核对读数与边界、确认「范围内的用例都真的跑过、没跑的都写明了原因」，
并在**副本里**做过打穿尝试（改读数、改哈希、把 `not-run` 写成 `pass`、伪造 `asOf`）。

复核者**不改任何证据文件**；若必须改，需重算三份 md 的 SHA256 并重新审阅（见 `docs/releases/README.md`）。

## 复跑命令

```bash
# 全部离线闸门（条数以 scripts/run-gates.mjs 的 GATES 为准，不在此写死；现值 108）
node scripts/run-gates.mjs

# 单跑关键几条
node test/syntax-gate.mjs
node test/doc-links.mjs && node test/doc-refs.mjs && node test/doc-anchors.mjs
node test/cli-contract.mjs
node test/plugin-harness.mjs
node test/mutants.mjs
node test/review-gate.mjs && node test/place-audit-gate.mjs && node test/vendor-drift.mjs

# 本版核心用例
node test/numbers-consistency.mjs

# 普查证据链（只读，不改快照）
node cli/pcb.mjs census verify-published
node test/census-snapshot-gate.mjs && node test/census-publish-gate.mjs && node test/fab-ok-rate.mjs

# 交付一致性（需要真实语料；裸 clone 里没有，会正确给 NOSAMPLE + 退出 2）
pwsh -NoProfile -File verify-delivery.ps1 -SkipCensus

# E1 / 发布门禁
node tools/release-check.mjs --version v1.6.0
node tools/release-check.mjs --compute   # 三份 md 的 sha256（填 manifest 用）
```

## 读数索引（机器可读 · 闸门只认这里）

> **为什么要有这一段**：闸门原先靠**猜散文**判断「这条读数是在哪棵树上测的、as-of 是哪个」，
> 为此连续多轮复核都在同一处打穿它。结论是：**用启发式从散文里认结构化事实，是设计错误。**
> 所以散文继续给人读，**下面这段 JSON 是「哪条读数、测于何时、在什么树上」的唯一真源**。
>
> 契约（改动必须同时改这里，否则闸门会红）：
> - 全文**恰好 1 个**「## 读数索引」节、**恰好 1 个**含 `"claims"` 的 json 块；
> - `case` 编号必须从 `T1` 起**连续无断号**，且与上表 `| T<n> |` 行数相等；
> - `asOf` 带时区的 ISO 8601；正文里不写裸时间戳/裸 hash（要写就写「见索引 A<n>」）；
> - `commit` 是**那次测量所在的提交**；不基于某个提交的写 `null` 并给 `noCommitReason`；
> - 闸门断言 `asOf >= commitTime(commit)` —— as-of 早于它声称实测的那棵树，物理不可能。

```json
{
  "schemaVersion": 3,
  "_note": "artifacts = 被测产物的 sha256_12。正文里不直接写这些哈希（零例外规则），只写『见索引 A<n>』。",
  "artifacts": [
    { "id": "A1", "file": "scripts/fabcheck.js", "note": "fabcheck 本体（可下单性的唯一权威）", "sha256_12": "D872461238A4" },
    { "id": "A2", "file": "verify-delivery.ps1", "note": "交付一致性脚本", "sha256_12": "5D2467F7690A" },
    { "id": "A3", "file": "core/ops.mjs", "note": "13 个操作的唯一实现处；list / describe / MCP tools/list 都从它生成", "sha256_12": "1886C82AF8C1" },
    { "id": "A4", "file": "core/census-publish.mjs", "note": "把「一次测量」提升为「已发布证据」的唯一通道（本版用它发布 A3B1F33C059F）", "sha256_12": "6A6D73176F2E" },
    { "id": "A5", "file": "mcp/server.mjs", "note": "MCP 入口；其 initialize.instructions 是模型直接读到的第十个数字入口", "sha256_12": "E5516B26B6B0" },
    { "id": "A6", "file": "plugin/index.js", "note": "DSH 插件薄壳；遍历 OPS 表注册 13 个工具", "sha256_12": "F73E73A7615E" }
  ],
  "negativeSamples": [
    {
      "id": "E1",
      "file": "baseline.md",
      "injection": "在最终字节追加 1 个空格",
      "diskSha256": "3b1cbbe15eec",
      "manifestSha256": "16e334ecb6b6",
      "restoredSha256": "16e334ecb6b6af6a",
      "expect": "release-check 退出 1 且报 [SHA256] baseline.md 不符；还原后逐字节相同"
    }
  ],
  "claims": [
    { "case": "T1", "asOf": "2026-12-13T10:20:31+08:00", "commit": null, "noCommitReason": "worktree: 本版改动尚未提交，读数取自主工作树；as-of 即实测时刻" },
    { "case": "T2", "asOf": "2026-12-13T10:21:02+08:00", "commit": null, "noCommitReason": "worktree: 同上；本版刚改动十个入口，锚点按内容重锚" },
    { "case": "T3", "asOf": "2026-12-13T10:21:18+08:00", "commit": null, "noCommitReason": "worktree: 同上；操作清单钉在测试内，跑的是工作树里的 core/ops.mjs" },
    { "case": "T4", "asOf": "2026-12-13T10:21:35+08:00", "commit": null, "noCommitReason": "worktree: 插件装载测试只依赖工作树里的 plugin/" },
    { "case": "T5", "asOf": "2026-12-13T10:22:04+08:00", "commit": null, "noCommitReason": "script: 突变测试跑的是脚本自身，未锚定特定提交" },
    { "case": "T6", "asOf": "2026-12-13T10:22:58+08:00", "commit": null, "noCommitReason": "worktree: 用工作树里的 verify-delivery.ps1 + 真实语料；语料是活的，非某个提交" },
    { "case": "T7", "asOf": "2026-12-13T10:09:17+08:00", "commit": null, "noCommitReason": "snapshot: T7 的 as-of 就是普查快照自身的 measured_at —— 语料是活的，不属于任何提交" },
    { "case": "T8", "asOf": "2026-12-13T10:23:40+08:00", "commit": null, "noCommitReason": "worktree: 一致性闸门读的是工作树里的十个入口文件" },
    { "case": "T9", "asOf": "2026-12-13T10:24:12+08:00", "commit": null, "noCommitReason": "worktree: 发布门禁读的是工作树里的四件套与四处版本声明" },
    { "case": "T10", "asOf": "2026-12-13T10:24:30+08:00", "commit": null, "noCommitReason": "worktree: 元文件解析判据只依赖工作树里的新文件" }
  ]
}
```

## 未验证 / 延期

- **D1 逐设计现场构建回归**：`deferredScope=live-eda-build-regression`，`deferredUntil=follow-up`。
  本版**一次 EDA 构建都没跑**，因此既不主张「流水线在当前代码上能画出板」，
  也不继承 v1.4.0 那次 `d14b` 的 A2 图幅观测。本仓库至今**没有任何板被制造过**。
- **`charm` 的两个新开关未做运行时验证**：`--preprocess`（默认开）与 `--tab-xy` 在
  `CHANGELOG.md` 的 v1.6.0 段有记录，但它们要真的跑起来需要 `uv` 加一份**不入库**的
  第三方 GPL-3.0 技能目录（见 `NOTICE.md` §四）。本机装有 `uv 0.6.16`，但本版**没有**跑 `charm`，
  所以本证据包对这两个开关只说「代码与文档在位」，不说「行为已验证」。
  这一条是本次发布最该被追问的地方：**发布的主功能没有进入验收范围**，理由是它依赖仓外材料，
  而不跑它就写 pass 才是真正的问题。
- **`review` 的分销商/联网能力没有启用**：`digikey` / `mouser` / `element14` / `lcsc` 查询与
  `bom` 抓取**故意不做** —— 它们会联网、会往项目里写 `datasheets/`，与 `effect:read` 和
  「两次输出逐字节相同」直接冲突。显式点名这些 stage 会退 2 并说明原因。
- **SPICE 没有模拟器时只用 `skipped` 表达**：本机没有 ngspice / LTspice / Xyce，
  `spice` stage 在所有读数里都是 `skipped` 且带 reason。**没有任何一次真实的 SPICE 仿真**被验证过。
- **`vendor/kicad-happy` 的规则正确性未被本仓库独立验证**：只钉住「文件没被改动」（256 文件）
  与「调用契约对」，不重新验证上游几千条规则本身。误报/漏报归上游，见 `NOTICE.md`。
- **`release.yml` 未在 GitHub runner 真跑**：只做了本地 YAML 解析与结构检查。
  注意 `.github/workflows/release.yml` 调用 `release-check` 时**不带** `--version`，
  它会取最高的证据目录；本版补齐 `v1.6.0/` 之后这一路径才第一次指向 `1.6.0` 这一版。
- **CI 的 action 版本偏旧**：`actions/checkout@v4`、`actions/setup-node@v4`、`actions/setup-python@v5`，
  上游已分别到 v7 / v7 / v7。本版**没有**动 workflow 逻辑（它承载发布门禁，改动风险高于收益），
  只在 `dependabot.yml` 里让 `github-actions` 生态每周跟进一次。
