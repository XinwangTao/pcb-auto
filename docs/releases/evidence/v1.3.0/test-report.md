# v1.3.0 发布证据 · 测试报告

范围见 `baseline.md`：`acceptanceScope=delivery-engineering`，`deferredScope=live-eda-build`。
本表每一行的读数都是真实跑出来的；跑不出来的行写 `not-run` 并写明原因 —— 不把「没测」记成「通过」。

**测量树**：本表**绝大多数读数**取自 `F:\cache\temp\pcbauto-clean-*` —— 一个用
`git worktree add --detach <commit>` 从本版提交检出的**干净工作树**（`git status` 0 个脏文件），
也就是「别人 clone 下来会拿到的那份」。理由：主工作树里有并行会话的在飞改动（`scripts/relayout.mjs`
等），在脏树上跑出来的绿不能代表本版提交。少数只能在本机主工作树跑的（T6 / T7，它们要 `out/` 语料）
单列并注明。
环境：Windows 11（NT 10.0.26200.0）· Node v24.19.0 · pwsh 7.7.0 · Python 3.11.7 · git 2.55.0。

| ID | 状态 | 证据（命令与读数） | 边界 |
|---|---|---|---|
| T1 | pass | **内容定稿提交的干净树** `npm test` 本身即含本闸门，整套退出 0；单跑 `node test/syntax-gate.mjs` → `SYNTAX=PASS 381 个有可检语法的文件全部通过（3 个警告）`，另 **440** 个文件无可检语法未解析（内容定稿提交的干净 worktree 实测；**as-of 与被测提交见索引 T1**；提交基准见「复跑命令」最后一行）| 分母 **381** = 真被解析的文件数；另有 **440** 个 `.md/.json/.csv` 未解析，**不算通过**。（这两个数是同一份清单的两半，必须互补：381 + 440 = 该树全部受跟踪文件） |
| T2 | pass | **内容定稿提交的干净树** `node test/doc-links.mjs` → `DOC-LINKS=PASS`：全部本地链接都指向存在的文件（99 个已跟踪 md）；**链接条数不在此写死** —— 文档每次增删一个链接它就变，复跑以当时输出为准；`node test/doc-refs.mjs` → `DOCREFS=PASS 发布文档 121 处引用有效（16 处核对了内容锚点）`；`node test/doc-anchors.mjs` → `DOC-ANCHORS=PASS 26 个符号全部覆盖，409 处引用无一越界`；三条退出码均 0（内容定稿提交的干净 worktree 实测；**as-of 与被测提交见索引 T2**） | 只覆盖已跟踪 md；三个分母都给了时刻 |
| T3 | pass | **干净树** `node test/cli-contract.mjs` → `CONTRACT=PASS 25 项全过（0 跳过）`，退出 0（内容定稿提交的干净 worktree 实测；**as-of 与被测提交见索引 T3**）。**兑现了一次真实修复**：第一版断言「无 EDA 时恰好 1 个阻塞项」，在干净树里红了 —— 没有 `npm install` 的 clone 缺 acorn/eslint-scope，doctor 正确地多报一条阻塞项，于是 `blockerCount=2`。断言改成「退出 1、EDA 在阻塞项里、每个阻塞项都给出做法」，并在主工作树注入回归（把 EDA 的 blocker 降级成 warn）证明它**仍然会红**：`CONTRACT=FAIL 23 过 / 2 失败`，还原后 byte 级一致（被改文件的 sha256_12 与还原值**见索引 A3**，前后相同）→ 复跑 PASS | 25 个 `check()`；负样本三类（大小写 / `__proto__`·`constructor`·`toString` / 注入回归）都在 |
| T4 | pass | **干净树** `node test/plugin-harness.mjs` → `PLUGIN=PASS 10 项全过`（55 s 量级） | 用加载器钩子替换 DSH 专有 import；被测 `plugin/index.js` 未被测试改写 |
| T5 | pass | **干净树** `node test/mutants.mjs` → `MUTANTS=PASS 16/16 命中 · 覆盖判据 15 / 共 72（20.8%）· 未命中 0`，`fabcheck` 的 sha256_12 **见索引 A1**（**as-of 见索引 T5**） | 20.8 % 的分母是 fabcheck 的 72 个注册判据；覆盖只统计真的在突变输出里出现的 id |
| T6 | pass | **干净 worktree（当时 HEAD 与 as-of 见索引 T6；本文件随后只改了文字与 as-of，未改任何被测脚本）+ 真实语料**（`out/` 与 `video/out` 以 junction 挂入），脚本用**本版提交里的** `verify-delivery.ps1`（sha256_12 **见索引 A2**，全文无 `brief`）：`pwsh -NoProfile -File verify-delivery.ps1 -SkipCensus` → 退出 0，`VERDICT=PASS`，**PASS 18 / INFO 12 / WARN 3 / FAIL 0 / ERROR 0，另 1 项 SKIP**（SKIP 就是被跳过的普查），耗时 66 s（**as-of 见索引 T6**）。WARN 3 条是「同名键不同义」，不是证据矛盾 | **必须带 `-SkipCensus`**：不带它脚本会重跑普查并**重写入库的 `out/_probe/fab-census.json`**，等于验证动作改掉被测证据；带上它则读磁盘上「上一次」的 JSON —— 而作者语料是**活的**（并行构建在跑），所以本行 INFO 里的普查口径（163 目录 / 116 可打样，来自磁盘上另一会话写下的 JSON —— **不是本版读数**，它的时刻见索引 T6 的引述说明）是**那份 JSON 的读数**，与发布冻结快照 159/114/45 是两个不同时刻的测量，后者 as-of 见索引 T7，各自带 as-of，不可混引。裸 clone 缺这两类语料 → 同一命令给 `VERDICT=NOSAMPLE` + 退出 2（没法判定，不是通过）。不带 `-SkipCensus` 时同一树给 PASS 19（普查那项从 SKIP 变 PASS），差 1 项可解释 |
| T7 | pass | **干净树 + 真实语料**（把主工作树的 `out/` 以 junction 挂进干净树，使 `fabcheck` 用**本版提交里的**版本）：复跑 `node cli/pcb.mjs census --settle 180` 得到与入库快照**一致的读数**：`source=live` / **159 目录 → 114 可打样（71.7 %）/ 45 有阻断（28.3 %）/ 0 解析错** / `fabcheck` 的 sha256_12 **见索引 A1**。入库那份 `out/_probe/fab-census.json` 的 `measured_at` **就是这次 T7 普查写的**（**as-of 见索引 T7**；扫描起点打戳，命令返回时刻见该条索引的 site 说明）；T6 的 `verify-delivery.ps1` 内部也普查过一次，但那份被 T7 覆盖、未入库 | 分母随 settle 与语料增长变（同日三次：156 → 158 → 159，`fabOk` 恒为 114）。**快照会被 `census` 与 `verify-delivery.ps1` 重写**，所以「复算：读快照」只对**随本版入库的那一版**成立；`docs/MEASUREMENTS.md` 已按入库快照对齐 |
| E1 | pass | 真实仓库负样本：给 `baseline.md` 追加 1 个空格字节 → `node tools/release-check.mjs` 退出 1 且报 `[SHA256] baseline.md` 不符（磁盘 / manifest / 还原后的三个 sha256 **见索引 E1**）；还原后与 manifest 逐字符相同。`--root` 夹具：result=pass / independentReview=pending → 退出 1，**唯一**不符是 `[VERDICT] manifest.independentReview`；改成 pass → `RELEASE-CHECK=PASS`，退出 0 | 夹具是本机临时目录合成的（含合成 CHANGELOG），只验判定逻辑；真实仓库的字节级负样本另有记录 |
| N1 | pass | `node cli/pcb.mjs nosuchop` → 退出 2 + `code=UNKNOWN_OP` 并列出 6 个合法 op；`node cli/pcb.mjs fabcheck`（无参数）→ `{"ok":false,"exitCode":2,"error":{"code":"BAD_ARGS",…}}`，退出 2；`describe Build`（大小写不同）→ 退出 2；`describe __proto__` → 退出 2 | 退出码 2 = 调用错误；不许退 0 或 1 |
| D1 | not-run | deferred：现场 EDA 构建（`node cli/pcb.mjs build designs/d1.json`，需 `lceda-pro` 与 2–20 分钟）不在本版范围，`deferredUntil: follow-up` | 本版不主张任何板可以被构建或制造 |

## 复跑命令

```bash
# 先在干净 clone / worktree 里（这才代表本版提交）
git worktree add --detach /tmp/pcb-clean <commit>
cd /tmp/pcb-clean && npm test          # T1–T5 全在这一套里（44 道闸门，含 cli-contract、numbers-consistency 及其对抗套件、tz-consistency）
node test/cli-contract.mjs             # T3 单跑（它已在 npm test 里，单跑便于看细节）
node tools/release-check.mjs --compute # 三份 md 的 sha256
node tools/release-check.mjs           # E1 门禁本身

# 以下需要语料；干净 clone 里没有，必须把真实 out/ 与 video/out 挂进来（junction / bind mount）
#   - out/       产物目录（159 个带 _run.json；见 docs/MEASUREMENTS.md 的 as-of）
#   - video/out  成片（.gitignore 的渲染中间物）；缺它 verify-delivery 会给 NOSAMPLE + 退出 2
pwsh -NoProfile -File verify-delivery.ps1 -SkipCensus   # T6（期望 VERDICT=PASS / FAIL 0；-SkipCensus 保护入库快照）
node cli/pcb.mjs census --settle 180        # T7（快照里 fabcheck_sha256_12 应 = 30CBAC29A8FC）
```

**各条的提交基准（重要）**：分两类，别混。

- **T6**（交付一致性）：在**索引 T6 所指的那个提交**的干净 worktree + 真实语料上实测（提交 sha 不在散文里复述）。
  它依赖的是 `verify-delivery.ps1`，而该脚本在**索引 T6 所指的提交**之后**一次都没改过**
  （`git log --oneline <索引 T6 的 commit>..<提交> -- verify-delivery.ps1 scripts/` 为空可验证）。
- **T1 / T2 / T3**（可解析文件数 / 文档链接 / CLI 契约）：在**内容定稿提交**的
  干净 worktree 上**重测**，as-of 就是那次重测的真实时刻。
  为什么不在索引 T6 所指的那个提交上：那之后新增了 `test/tz-consistency.mjs`、`INSTALL-NOTE.md` 等文件，
  文件计数与链接数**必然变化** —— 沿用旧读数就是「数字对、时间错」。

**这两类为什么要分开写**：它们的失效条件不同。T6 只在脚本被改时失效；
T1/T2/T3 在任何一次增删文件后都会失效。把它们绑在同一个提交基准上，
要么逼人不敢加文件，要么逼人写一个假的 as-of。
**索引 T6 所指的提交**之后本版又提交了几次。**这里故意不数「有几次提交」**：本文件所在的提交自身
一旦动了 `test/`，那个数字就必然再加一 —— 按条数写断言，等于让报告在自己的提交上变成假的。

真正要守住的不是「提交次数」，而是「**被测的东西没被改**」。所以断言按**路径**写：

- **被测流水线与判定逻辑**：`verify-delivery.ps1` 与 `scripts/` 在**索引 T6 所指的提交**之后**一次都没改**
  （下面第一条命令验证）。T6/T7 的读数因此仍然成立。
- **元闸门与测试**：`test/` 与 `package.json` 的 `scripts.test` **有改动**，且是**故意的** ——
  新增 `test/tz-consistency.mjs`、修 `numbers-consistency` 的时间解析、补对抗夹具。
  这些改动只影响「怎么检查」，不影响「检查什么产物」。
- **后果**：T1（可解析文件数）/ T2（链接数、md 数）会因新增文件而变化，
  所以本表那两行**按最终提交重测过**，不是沿用旧值。

想自己验证「哪些提交动过被测代码」，跑：

```bash
# 1) 被测流水线与判定逻辑：必须为空
git log --oneline 8a6451e..<本文件所在提交> -- verify-delivery.ps1 scripts/
# 期望：空

# 2) 「誊写读数」这一步不该动任何被计数的文件：
git diff --stat <内容定稿提交>..<本文件所在提交> -- README.md README.en.md llms.txt mcp/server.mjs AGENTS.md docs/STATUS.md docs/MEASUREMENTS.md CHANGELOG.md
# 期望：空 —— 读数是「量出来的」，不是「改出来的」。
# 这条断言正是为了防止「数字对、时间错」：as-of 必须晚于内容定稿，
# 而誊写这一步又不许改动被计数的内容。

# 3) 全部改动路径（用来确认「没有碰到不该碰的」）
git log --name-only --format='' 8a6451e..<本文件所在提交> | sort -u
# 期望：只出现 test/ 下的文件、package.json、tools/pack-release.mjs、.github/workflows/release.yml、
#      docs/ 与证据包、README / INSTALL-NOTE / CHANGELOG。
#      若出现 scripts/ 或 verify-delivery.ps1，说明被测逻辑被改过，本表读数需重测。
```

T7 的读数取自**随本版入库的** `out/_probe/fab-census.json`，它自己的 as-of 见索引 T7。
之所以不把整张表标成「本文件所在 HEAD 的时刻」，是因为表中各行是**在不同时刻**测的，
统统标成最后一个提交的时刻，就正好犯下本文件反复警告的「数字对、时间错」。
每条读数都带自己的 as-of，且都注明了在哪棵树上量的。

## 读数索引（机器可读 · 闸门只认这里）

> **为什么要有这一段**：闸门原先靠**猜散文**来判断「这条读数是在哪棵树上测的、as-of 是哪个」。
> 为此连续三轮复核都在同一个地方打穿它：
> ① 范围形态 `02:25:05–06+08:00` 整行漏检；② 同行提到「对照另一个 sha」就误伤；
> ③ 斜杠日期 `2026/12/06` 整行静默蒸发。
> 结论：**用启发式从散文里认结构化事实，是设计错误，不是正则写得不够好。**
> 所以改成：散文继续给人读，**下面这段 JSON 是「哪条读数、测于何时、在哪棵树上」的唯一真源**，
> 闸门只解析它，不再猜。
>
> **这一版起是「零例外」**：正文里**不许**出现任何时间戳或 hash 样 token（大小写、全数字、中文时刻、12 小时制都算），
> 连「引述」这类标注也不能放行 —— 因为「贴个标签就能过」本身就是后门。
> 文件哈希这类必须留存的证据请写进下面的 `negativeSamples`，正文只写「见索引 E1」。
>
> 契约（改动必须同时改这里，否则闸门会红）：
> - 全文**恰好 1 个**「## 读数索引」节、**恰好 1 个**含 `"claims"` 的 json 块（藏不了第二份真源）；
> - `case` 的编号必须从 T1 起**连续无断号**，且上表 `| T<n> |` 行数与之相等；
> - `asOf` 带时区的 ISO 8601；
> - `commit` 是**那次测量所在的提交**；不基于某个提交的，写 `null` 并给 `noCommitReason`；
> - 闸门断言 `asOf >= commitTime(commit)` —— as-of 早于它声称实测的那棵树，物理不可能。

```json
{
  "schemaVersion": 3,
  "_note": "artifacts = 被测产物的 sha256_12。正文里不直接写这些哈希（零例外规则），只写『见索引 A<n>』。",
  "artifacts": [
    { "id": "A1", "file": "scripts/fabcheck.js", "note": "fabcheck 本体", "sha256_12": "30CBAC29A8FC" },
    { "id": "A2", "file": "verify-delivery.ps1", "note": "交付一致性脚本", "sha256_12": "0FB4D195F6EF" },
    { "id": "A3", "file": "scripts/preflight.mjs", "note": "T3 注入回归时被改的那个文件（把 EDA 的 blocker 降级成 warn），还原后字节一致", "sha256_12": "7DED5C692119" }
  ],
  "negativeSamples": [
    {
      "id": "E1",
      "file": "baseline.md",
      "injection": "在最终字节追加 1 个空格",
      "diskSha256": "0ee890ce3def…",
      "manifestSha256": "2334c59a7b4d…",
      "restoredSha256": "2334c59a7b4d48ed…",
      "expect": "release-check 退出 1 且报 [SHA256] baseline.md 不符；还原后逐字节相同"
    }
  ],
  "claims": [
    { "case": "T1", "asOf": "2026-12-06T02:24:51+08:00", "commit": "783a60b", "site": "内容定稿提交的干净 worktree" },
    { "case": "T2", "asOf": "2026-12-06T02:25:05+08:00", "commit": "783a60b", "site": "内容定稿提交的干净 worktree" },
    { "case": "T3", "asOf": "2026-12-06T02:25:06+08:00", "commit": "783a60b", "site": "内容定稿提交的干净 worktree" },
    { "case": "T4", "asOf": "2026-12-05T14:30:03+08:00", "commit": null, "noCommitReason": "worktree: 插件装载测试只依赖工作树里的 plugin/，未锚定特定提交" },
    { "case": "T5", "asOf": "2026-12-05T08:06:45+08:00", "commit": null, "noCommitReason": "script: 突变测试跑的是脚本自身，未锚定特定提交" },
    { "case": "T6", "asOf": "2026-12-05T23:33:46+08:00", "commit": "8a6451e", "site": "干净 worktree（当时 HEAD）+ 真实语料" },
    { "case": "T7", "asOf": "2026-12-05T17:04:17+08:00", "commit": null, "noCommitReason": "snapshot: T7 的 as-of 是普查快照自身的 measured_at，语料是活的、非某个提交" }
  ]
}
```

## 实测读数

- **T1**：`SYNTAX=PASS 381 个有可检语法的文件全部通过（3 个警告）`；`另 440 个文件没有可检语法
  （.md/.json/.csv…），未解析 —— 它们不算「通过」`。干净树的分母比主工作树小（381 vs 585），
  因为主工作树里有并行会话未提交的文件。
- **T2**：`DOC-LINKS=PASS`（99 个已跟踪 md，链接条数不写死，见上）；`DOCREFS=PASS 121 处引用
  （16 处核对了内容锚点）`；`DOC-ANCHORS=PASS 26 个符号 / 409 处引用无一越界`。
- **T3**：`CONTRACT=PASS 25 项全过（0 跳过）`。修复前后的负样本见上表 T3 一格。
- **T4**：`PLUGIN=PASS 10 项全过`。
- **T5**：`MUTANTS=PASS 16/16 命中 · 覆盖 15 / 72（20.8%）· 未命中 0`，`fabcheck` 的 sha256_12 **见索引 A1**。
- **T6**：`VERDICT=PASS / PASS 18 / INFO 12 / WARN 3 / FAIL 0 / ERROR 0 / SKIP 1`（66 秒，
  as-of 见索引 T6），命令带 `-SkipCensus`，用的是**本版提交里的** `verify-delivery.ps1`
  （sha256_12 **见索引 A2**）。带这个开关是为了**不改写入库的普查快照**（它是本页所有读数的复算锚点）；
  代价是它读磁盘上「上一次」的 JSON，而作者语料是活的，所以这次 INFO 里的普查口径是
  **不是本版读数**：磁盘上那份 JSON 的 163 目录 / 116 可打样（它自己的 `measured_at`、`fabcheck` 见下一行；**不是本版读数**，由**另一个正在跑 EDA 的会话**写下），与发布冻结快照的 159/114/45 / 快照的 fabcheck sha（**见索引 A1**）是**两份不同来源、不同时刻**的测量（本版读数的时刻见索引 T7）；本行只声明「T6 读到了这份 JSON 并给出 VERDICT=PASS」（时刻见索引 T6），**不**声称 163/116 是由本版提交的 fabcheck 测得的。
  裸 clone（缺 `out/` 与 `video/out`）上同一命令给 `VERDICT=NOSAMPLE` + 退出 2 —— 「没法判定」，不算通过。
- **T7**：`dirs=159 fabOk=114 blocked=45 parseErrors=0 settle=180 source=live`，
  `fabcheck` 的 sha256_12 **见索引 A1**，as-of 见索引 T7（快照已随本版入库）。
- **E1**：在最终字节上注入 1 个空格 → `[SHA256] baseline.md` 不符（各阶段 sha256 **见索引 E1**）；
  manifest 不符，退出 1；逐字节还原后与 manifest 相同（值见索引 E1）。
  另在 `--root` 夹具上验证「唯一阻断项是 independentReview」：把它改成 pass 即 `RELEASE-CHECK=PASS`、退出 0。
- **N1**：见上表。

## 闸门规则在本版内被修订过（披露）

`test/numbers-consistency.mjs` 是**本版新增**的闸门，而且在定稿前被独立复核者打穿过多次。
这一点必须写出来，否则读者会以为「闸门本来就长这样、一写就绿」，而实际过程是：

| 轮次 | 被打穿成什么样 | 补成什么样 |
|---|---|---|
| v1 | 只查「文件里出现过目录数」→ 把总表那行的数改小 1 仍 PASS（同文件别处有正确值） | 数字与语境必须**同一行** |
| v2 | 漏百分比 → 把可下单率改大 1.4 个百分点仍 PASS | 占比也钉，且必须等于该入口写的 分子÷分母 |
| v3 | 「同行」不要求紧邻 → 任意带数字的散文都能替主表背书 | 中文/表格用 strict（紧贴 ≤12 字符）；英文长句用 line；权威总表 frozen 逐字冻结 |
| v4 | 只要求「现值在场」，不禁止同入口写冲突旧值；`need` 漏 blocked/占比/sha | 加 forbid 层（过期值出现在当期语境即红） |
| v5 | 整行豁免可被「往后追加现值」绕过 | 豁免改为「显式 allowlist **且** 行内有过去时/引述证据」 |
| v6 | 发布证据本身不受检；阻断分类逐项无断言；未来 as-of 能混过 | 三个洞各补一条检查 |
| v7 | 把可下单数写成其**反义**（「可下单」→「不可下单」）无人检查；「N 组判据」也无人核对 | 加否定语境检查、加判据组数检查 |
| v8 | 引述他人证据与「把旧值当现值」无法区分 | 要求显式写成「不是本版读数」才放行 |
| v9 | 文件行数手抄（`SKILL.md` 实为 97 行、`AGENTS.md` 实为 153 行，文档写的是旧值） | 行数纳入闸门，可机械核对 |
| v10 | 用例条数、链接条数手抄且已漂（26 vs 28、245 vs 246） | 手抄计数纳入闸门；证据里改为「以复跑输出为准」 |
| v11 | ① 点名一个**不存在**的文件并写行数 → 行数检查读到 `null` 静默跳过，等于把检查关掉；② as-of 早于它声称实测的那棵树（`01:58:56` 标 `4ea9708`，而该提交 `02:01:45` 才生成）—— 物理不可能，但完全在过去，「不许未来时间」拦不住 | ① 读不到文件本身变成一个**问题**；② 新增「as-of 必须 ≥ 该提交时刻」；浅克隆里如实打印「N 条未核」，**不当作通过** |
| v13 | 第 16 项「as-of 晚于所声称的提交」自己还能被绕过：① 范围形态 `02:25:05–06+08:00` 整行漏检（我曾声称修好过，其实那行从没被核过）；② 同行提到「对照另一个 sha」就误伤，把那个 sha 当成被测树；③ 斜杠日期 `2026/12/06` 整行**静默蒸发**（既不进「已核」也不进「未核」） |**不再从散文里猜结构化事实**：证据里改为一段机器可读的**读数索引**（`## 读数索引` 下的 JSON），闸门只解析它。契约：`case` 与 `| T<n> |` 行一一对应、`asOf` 必须带时区、`commit` 为 null 必须给理由、`asOf >= commitTime(commit)`。可枚举：输出「已核 7 / 7 条」。（**注：本表编号与 `test/numbers-consistency.mjs` 文件头的修订史编号是两套独立口径** —— 本表记「这条闸门在本版里被改过几次」，文件头记「实现演进到第几版」，同一件事可能各占一个号，不要跨表对照。）|

每一次修订都伴随**对抗用例的扩充**（条数以套件自己的输出为准 —— 它会随修订增长，写死必然过期），
每例都做「注入 → 变红 → 逐字节还原 → 核对 sha256 前 12 位」。这不是「为变绿而改闸门」：
**每一次都是先被击穿、再补上、然后用那条攻击做成回归用例**，所以同一个洞不会第二次通过。
`test/numbers-consistency.mjs` **注意**：本表的 v 编号与 `test/numbers-consistency.mjs` 文件头的 v 编号是**两套独立口径** —— 本表记「这条闸门在 v1.3.0 里被改过哪几次」，文件头记「实现演进到第几版」，同一件事可能各占一个号，**不要跨表对照**。文件头也记录了这个修订史与它做不到的已知限制（含浅克隆下「as-of 晚于所声称提交」只能部分覆盖这条）。

## 独立复核

见 `manifest.json` 的 `independentReview`。它由**另起的只读复核者**填写：只跑上表点名的命令、
逐条对照读数与边界、确认「范围内的用例都真的跑过、没跑的都写明了原因」。
复核者**不改任何证据文件**；若必须改，需重算三份 md 的 SHA256 并重新审阅（见 `docs/releases/README.md`）。

## 未验证 / 延期

- **D1 现场 EDA 构建**：`deferredScope=live-eda-build`，`deferredUntil=follow-up`。本版**不主张**
  任何板可以被构建或制造；本仓库至今没有任何板被制造过。
- **`install.sh` 只在 Windows 的 Git Bash 跑过**，未上 macOS / Linux 真机。
- **`release.yml` 未在 GitHub runner 真跑**：只做了本地 YAML 解析与 job/if/permissions 结构检查。
  它的第一次真实执行就是 `v1.3.0` 这个 tag。
- **`docs/` 里 13 条已确认的历史错误未修**（公开在 `交付-README.md` 与 `docs/FAILURES.md`）；
  本版只保证「新增的文档不再制造新的无分母数字」，不宣称把旧账清完。
- 主工作树里的并行会话改动（`scripts/relayout.mjs` / `designs/_catalog.json` /
  `verify-delivery.ps1` 的 brief-check 段等）**不属于本版主张，也未包含在本次提交里**。