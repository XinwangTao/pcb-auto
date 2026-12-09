# v1.4.0 发布证据 · 测试报告

范围见 `baseline.md`：`acceptanceScope=review-and-placement-audit`，
`deferredScope=live-eda-build-regression`。
本表每一行的读数都是真实跑出来的；跑不出来的行写 `not-run` 并写明原因 ——
不把「没测」记成「通过」。

**测量树**：主工作树（本版改动尚未提交，见 `baseline.md` 的起点提交）。
本版**没有**在干净 worktree 里重测，原因写在「未验证 / 延期」一节：
验收期间仓库里有**另一个并行会话**在连续驱动真实 EDA 构建（`.pipeline.lock` 在
三轮里反复出现），它不断改写 `scripts/pipeline3.js` 与 `out/` 语料。
在这种树里做「干净 worktree 对照」得到的结论会在下一次构建后失效 ——
所以本版改为**逐行记录 as-of**，并明确声明读数属于哪一份源码（见每行与读数索引）。
环境：Windows 11（NT 10.0.26200.0）· Node v24.19.0 · pwsh 7.7.0 · Python 3.11.7。

| ID | 状态 | 证据（命令与读数） | 边界 |
|---|---|---|---|
| T1 | pass | `node test/syntax-gate.mjs` → `SYNTAX=PASS 704 个有可检语法的文件全部通过`，另有 15 个警告、以及一批 `.md/.json/.csv` 无语法未解析（**不算通过**）；退出 0。**它按每个文件的真实执行形式解析**：本仓 90+ 个 `.js` 是 `invoke` 函数体（顶层 `await`），用 `node --check` 会全部假红 | 分母 704 = 真被解析的文件数；未解析的那批单独数，不混进「通过」。本行 as-of 见索引 T1 |
| T2 | pass | `node test/doc-links.mjs` → `DOC-LINKS=PASS 285 个本地链接全部指向存在的文件（103 个已跟踪 md）`；`node test/doc-refs.mjs` → `DOCREFS=PASS 发布文档 131 处引用有效（42 处核对了内容锚点）`；`node test/doc-anchors.mjs` → `DOC-ANCHORS=PASS 26 个符号全部覆盖，171 处引用无一越界`。三条退出码均 0 | 链接条数与引用条数**不在此写死**（文档每增删一条就变），复跑以当时输出为准。内容锚点数在**每一次** `pipeline3.js` 改动后都需要重锚 —— 本版随源码反复重锚过多次，判据是**内容**不是行号 |
| T3 | pass | `node test/cli-contract.mjs` → `CONTRACT=PASS 25 项全过（0 跳过）`，退出 0。操作集合由测试内**硬编码**的承诺清单钉住（不从被测对象推导）；每个 op 的 `effect`/`needsEda`/`needs`/`exitCodes`/`idempotent` 逐项断言 | 25 个 `check()`；负样本含未知操作、大小写、`__proto__`/`constructor`/`toString` 注入 |
| T4 | pass | `node test/plugin-harness.mjs` → `PLUGIN=PASS 10 项全过`，退出 0；薄壳注册的工具集合与硬编码承诺清单一致（本版新增 `pcb_review` 与 `pcb_place_audit` 两个） | 用加载器钩子替换 DSH 专有 import；被测 `plugin/index.js` 未被测试改写 |
| T5 | pass | `node test/mutants.mjs` → `MUTANTS=PASS 16/16 命中 · 覆盖判据 15 / 共 72（20.8%）· 未命中 0`，退出 0 | 20.8% 的分母是 `fabcheck` 的 72 个注册判据；覆盖只统计真的在突变输出里出现的 id。`fabcheck` 本体的 sha256_12 见索引 A1 |
| T6 | pass | `pwsh -NoProfile -ExecutionPolicy Bypass -File verify-delivery.ps1 -SkipCensus` → 退出 0，`VERDICT=PASS`，**PASS 20 / INFO 20 / WARN 3 / FAIL 0 / ERROR 0**。用的是本版工作树里的 `verify-delivery.ps1`（sha256_12 见索引 A2）。WARN 3 条是「同名键不同义」，不是证据矛盾 | **必须带 `-SkipCensus`**：不带它脚本会重跑普查并**重写 `out/_probe/fab-census.json`**，等于验证动作改掉被测证据。带上它则读磁盘上「上一次」的快照 —— 而作者语料是**活的**（并行构建在跑），所以本行 INFO 里的普查口径是**那份 JSON 的读数**，与发布冻结快照是两个时刻的测量，各自带 as-of，不可混引。裸 clone 缺 `out/` 与 `video/out` → 同一命令给 `VERDICT=NOSAMPLE` + 退出 2（没法判定，不是通过） |
| T7 | pass | `node cli/pcb.mjs census --settle 180` → `source=live`，`dirs=237` / `174` 可下单 / `63` 有阻断（`fabOk` / `blocked`） / `parseErrors=0`，`fabcheck` 的 sha256_12 见索引 A1 | 分母随 settle 与在飞目录变（本版同日就出现过 236 → 237，且 `fabOk` 在 173/174 之间变过一次，因为并行构建在往语料里加目录）。**快照会被 `census` 与 `verify-delivery.ps1` 重写**，所以「复算：读快照」只对**随本版入库的那一版**成立。本行 as-of 见索引 T7 |
| T8 | pass | **真实 EDA 构建验证 A2 图幅**（本版最重要的新证据）：`pwsh -NoProfile -File .\\run-all.ps1 -Design designs\\d14b-stepper-closed-loop.json` 跑通，58 器件 / 210 连接。三条判据同时成立：① `layout-report.json` 的 `page` 是 `A2`、`sheet` 为 A2 尺寸；② **成品 `Schematic.pdf` 的 `/MediaBox` 折算成毫米为 A2 幅面**（这是「EDA 真的接受了」与「代码自说自话」的唯一分界）；③ 日志里没有 `paperSizeRetryA3` / `paperFallback`。旁证：`_run.json` 的 `ok` 为真、其 `gates.drcPassed` 为真、`gates.exportsOk` 为 6/6 | **这是一次观测**（58 件设计 × 这一版 EDA），不是保证。换 EDA 版本或更大的设计仍可能退化，退化时会留 `paperSizeRetryA3` / `paperFallback` 日志 —— 那才是判据。**被测产物目录与 as-of 只在读数索引 T8 里各写一份**（目录名含构建时间戳，正文按「零例外」规则不重复） |
| T9 | pass | 两个新操作的行为契约：`node test/review-gate.mjs` → 35/35 通过、退出 0；`node test/place-audit-gate.mjs` → 78 通过 / 0 失败、退出 0（`--selftest` 23/0）；`node test/vendor-drift.mjs` → 退出 0（256 文件与体积被钉住，改一字节即红）。确定性：`review` 对同一输入两次 stdout **逐字节相同**；对真实 KiCad 工程也逐字节相同。`fabcheck --review` 与不带 `--review` 的退出码**相同**（都退 1），`orderable` / `blockerCount` 不变 | 上游许可证逐字保存、清单 sha256 钉住。`review` 是**静态规则评审不是电气验证**；`place-audit` 是**代理指标不是布线成本**。两者都不改变 `fabcheck` 的可下单结论。本行 as-of 见索引 T9 |
| E1 | pass | 在 `baseline.md` 最终字节追加 1 个空格 → `node tools/release-check.mjs` 退出 1 且报 `[SHA256] baseline.md` 不符；逐字节还原后与 `manifest.json` 相同（三个哈希见索引 E1）。另在 `--root` 夹具上验证「唯一阻断项是 `independentReview`」：改成 `pass` 即 `RELEASE-CHECK=PASS`、退出 0 | 夹具是本机临时目录合成的（含合成 CHANGELOG），只验判定逻辑；真实仓库的字节级负样本另有记录 |
| N1 | pass | `node cli/pcb.mjs nosuchop` → 退出 2 + `code=UNKNOWN_OP` 并列出合法操作；`node cli/pcb.mjs fabcheck`（无参数）→ 退出 2 的结构化信封；`describe` 大小写不同 → 退出 2；`describe __proto__` → 退出 2 | 退出码 2 = 调用错误；不许退 0 或 1 |
| D1 | not-run | deferred：**逐设计**现场 EDA 构建回归（对 `designs/` 每个设计跑一遍 `build`）。本版只跑了 `d14b` 一个设计作为 T8 的证据，没有逐设计回归，`deferredUntil: follow-up` | 本版不主张「流水线在所有设计上都回归过」，只主张「`d14b` 这一个设计在本版代码上跑通且走的是 A2 图幅」 |

## 实测读数

上表是**结论 + 证据**；这一节把「跑出来到底长什么样」摊开，便于读者和上表逐条对账。

- **T1**：`SYNTAX=PASS 704 个有可检语法的文件全部通过`（另 15 个警告）。分母 704 是**真被解析**的文件数；
  另有 `.md` / `.json` / `.csv` 一批**没有可检语法、未解析** —— 它们不算通过，单独数。
- **T2**：`DOC-LINKS=PASS 285 个本地链接全部指向存在的文件（103 个已跟踪 md）`；
  `DOCREFS=PASS 发布文档 131 处引用有效（42 处核对了内容锚点）`；
  `DOC-ANCHORS=PASS 26 个符号全部覆盖，171 处引用无一越界`。
- **T3**：`CONTRACT=PASS 25 项全过（0 跳过）`。
- **T4**：`PLUGIN=PASS 10 项全过`。
- **T5**：`MUTANTS=PASS 16/16 命中 · 覆盖判据 15 / 共 72（20.8%）· 未命中 0`。
- **T6**：`VERDICT=PASS`，`PASS 20 / INFO 20 / WARN 3 / FAIL 0 / ERROR 0`，带 `-SkipCensus`。
- **T7**：`source=live`。**具体读数（目录数 / 可下单 / 有阻断 / 解析失败、两个占比、settle 窗口、as-of、
  `fabcheck` 的 sha）一律只见上表的 T7 行与下面的读数索引 T7 —— 本文件不在此处重复誊写。**
  理由不是懒：同一份文件里出现两处同源数字，改一处、漏一处，就会让「数字对、另一处错」
  变成静默通过（本仓库的 `numbers-consistency` 闸门正是被这种重复打穿过）。
  快照自身的说明（`source=live` 与 `settle=180` 的含义）见 `docs/MEASUREMENTS.md` 页头。
- **T8**：那一次构建的产物里，`layout-report.json` 的 `page` 为 `A2`、`sheet` 给出 A2 幅面；
  成品 `Schematic.pdf` 的 `/MediaBox` 折算成毫米为 600.04 × 431.74 —— A2 是 594 × 420，
  多出来的是出血，比例 1.0 % / 2.8 %。日志里没有 `paperSizeRetryA3`、没有 `paperFallback`。
  旁证：58 器件 / 210 连接，`drcPassed` 为真，导出 6/6。
- **T9**：`review-gate` 35/35；`place-audit-gate` 78 通过 / 0 失败，`--selftest` 23 通过 / 0 失败；
  `vendor-drift` 256 文件、体积被钉住。`review` 对同一输入两次 stdout 逐字节相同；
  `fabcheck --review` 与不带 `--review` 的退出码相同，`orderable` / `blockerCount` 不变。
- **E1**：注入 1 个空格后 `release-check` 退 1 并报 `[SHA256] baseline.md`；还原后逐字节相同（三个哈希见索引 E1）。
- **N1**：两条都给退出 2 与 `UNKNOWN_OP` / 结构化信封。

> 这里**不重复写**各条的时刻与哈希 —— 它们只在下面的读数索引里有一份，避免「同一事实两个值」。

## 独立复核

见 `manifest.json` 的 `independentReview` 字段。它由**另起的只读复核者**填写：
只跑本文点名的命令、逐条核对读数与边界、确认「范围内的用例都真的跑过、没跑的都写明了原因」，
并在**副本里**做过打穿尝试（改读数、改哈希、把 `not-run` 写成 `pass`、伪造 `asOf`）。

复核者**不改任何证据文件**；若必须改，需重算三份 md 的 SHA256 并重新审阅（见 `docs/releases/README.md`）。
本版复核者的结论与它打穿成功/失败的具体条目，记录在本次发布的提交说明里；
`manifest.json` 的 `independentReview` 是那份结论的**机器可读形式**（`pending` / `pass` / `fail`）。

## 复跑命令

```bash
# 全部离线闸门（47 道，条数以 scripts/run-gates.mjs 的 GATES 为准，不在此写死）
node scripts/run-gates.mjs

# 单跑关键几条
node test/syntax-gate.mjs
node test/doc-links.mjs && node test/doc-refs.mjs && node test/doc-anchors.mjs
node test/cli-contract.mjs
node test/plugin-harness.mjs
node test/mutants.mjs
node test/review-gate.mjs && node test/place-audit-gate.mjs && node test/vendor-drift.mjs

# 交付一致性（需要真实语料；裸 clone 里没有，会正确给 NOSAMPLE + 退出 2）
pwsh -NoProfile -File verify-delivery.ps1 -SkipCensus

# 普查（会重写 out/_probe/fab-census.json —— 就是本版入库的那份快照）
node cli/pcb.mjs census --settle 180

# T8：会驱动 EDA，2–20 分钟。跑完核对 page / MediaBox / 有无 paperFallback
pwsh -NoProfile -File .\\run-all.ps1 -Design designs\\d14b-stepper-closed-loop.json

# E1 / 发布门禁
node tools/release-check.mjs --compute   # 三份 md 的 sha256（填 manifest 用）
node tools/release-check.mjs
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
    { "id": "A1", "file": "scripts/fabcheck.js", "note": "fabcheck 本体（可下单性的唯一权威）；本轮 fabcheck 加板类声明后重算", "sha256_12": "D872461238A4" },
    { "id": "A2", "file": "verify-delivery.ps1", "note": "交付一致性脚本", "sha256_12": "5D2467F7690A" },
    { "id": "A3", "file": "core/place-audit.mjs", "note": "布板质量代理量具（本版新增）", "sha256_12": "0BACFB7D30FD" },
    { "id": "A4", "file": "core/kicad-runner.mjs", "note": "review 的进程壳（本版新增）", "sha256_12": "10666AD4414C" },
    { "id": "A5", "file": "vendor/kicad-happy/UPSTREAM.json", "note": "vendored 上游的出处与 treeSha256（MIT，见 NOTICE.md）", "sha256_12": "300F071C4A3A" }
  ],
  "negativeSamples": [
    {
      "id": "E1",
      "file": "baseline.md",
      "injection": "在最终字节追加 1 个空格",
      "diskSha256": "d5fd3020d9ec",
      "manifestSha256": "731c1e4b2f29",
      "restoredSha256": "731c1e4b2f295a87",
      "expect": "release-check 退出 1 且报 [SHA256] baseline.md 不符；还原后逐字节相同"
    }
  ],
  "claims": [
    { "case": "T1", "asOf": "2026-12-07T18:44:00+08:00", "commit": null, "noCommitReason": "worktree: 本版改动尚未提交，读数取自主工作树；as-of 即实测时刻" },
    { "case": "T2", "asOf": "2026-12-07T18:47:00+08:00", "commit": null, "noCommitReason": "worktree: 同上；文档与锚点在验收期间随并行构建多次重锚" },
    { "case": "T3", "asOf": "2026-12-07T18:33:00+08:00", "commit": null, "noCommitReason": "worktree: 同上；本版改动尚未提交，读数取自主工作树，asOf 即实测时刻" },
    { "case": "T4", "asOf": "2026-12-07T18:33:00+08:00", "commit": null, "noCommitReason": "worktree: 插件装载测试只依赖工作树里的 plugin/" },
    { "case": "T5", "asOf": "2026-12-07T18:31:00+08:00", "commit": null, "noCommitReason": "script: 突变测试跑的是脚本自身，未锚定特定提交" },
    { "case": "T6", "asOf": "2026-12-07T18:41:00+08:00", "commit": null, "noCommitReason": "worktree: 用工作树里的 verify-delivery.ps1 + 真实语料；语料是活的，非某个提交" },
    { "case": "T7", "asOf": "2026-12-07T18:50:05+08:00", "commit": null, "noCommitReason": "snapshot: T7 的 as-of 就是普查快照自身的 measured_at —— 语料是活的，不属于任何提交" },
    { "case": "T8", "asOf": "2026-12-07T18:13:18+08:00", "commit": null, "noCommitReason": "corpus: 读数取自 out/AI_闭环步进驱动板_58pha76-20261207-180253 —— 该目录 _run.json 的 generatedAt 就是这条 asOf（UTC 10:13:18.317Z = +08 18:13:18）；构建由并行会话驱动，不对应某个提交", "productDir": "out/AI_闭环步进驱动板_58pha76-20261207-180253" },
    { "case": "T9", "asOf": "2026-12-07T18:28:00+08:00", "commit": null, "noCommitReason": "worktree: 两条新 op 的契约测试跑在工作树上" }
  ]
}
```

## 未验证 / 延期

- **D1 逐设计现场构建回归**：`deferredScope=live-eda-build-regression`，`deferredUntil=follow-up`。
  本版只跑了 `d14b` 一个设计（T8）。本仓库至今**没有任何板被制造过**。
- **`review` 的分销商/联网能力没有启用**：`digikey` / `mouser` / `element14` / `lcsc` 查询与
  `bom` 抓取**故意不做** —— 它们会联网、会往项目里写 `datasheets/`，与 `effect:read` 和
  「两次输出逐字节相同」直接冲突。显式点名这些 stage 会退 2 并说明原因。
  能力表里把它们记成「有 key 才可用」，不是「已验证可用」。
- **SPICE 没有模拟器时只用 `skipped` 表达**：本机没有 ngspice / LTspice / Xyce，
  所以 `spice` stage 在本版所有读数里都是 `skipped` 且带 reason。**没有任何一次真实的
  SPICE 仿真**被本版验证过。
- **`vendor/kicad-happy` 的规则正确性未被本仓库独立验证**：我们只钉住「文件没被改动」与
  「调用契约对」，不重新验证上游几千条规则本身。误报/漏报归上游，见 `NOTICE.md`。
- **`release.yml` 未在 GitHub runner 真跑**：只做了本地 YAML 解析与结构检查。
- **本版验收期间 `scripts/pipeline3.js` 被并行会话反复改写**（`.pipeline.lock` 三轮），
  所以本表所有读数都带自己的 as-of，且**不主张**「这些读数在某个固定提交上可复现」。
  提交时刻的树会被 Lead 冻结；冻结之后再复跑，读数可能与此表不同（语料与源码都变了）。
