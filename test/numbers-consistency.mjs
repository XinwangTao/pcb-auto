#!/usr/bin/env node
/**
 * 闸门：**同一组实测数字，在所有对外入口里必须是同一组，且带同一个 as-of。**
 *
 * ## 真实事故（这道闸门存在的理由，全部来自 v1.3.0 的交付评审）
 *
 * 评审里连续五轮被独立复核者抓到同一类问题：
 *
 *   1. 把 `mcp/server.mjs` 的目录数从 156 改成 159，**忘了改上面那行的 as-of**
 *      → 「截至 06:48:14Z」下面挂着 09:04:17Z 才测出来的数字。数字对、时间错。
 *   2. README 158 / STATUS 156 / MEASUREMENTS 159 —— 三处三个值。
 *   3. 改了目录数，**没有改 `blocker_ids` 分类**（45·28·12… vs 45·33·7…）——
 *      两组都合计 101，肉眼几乎发现不了。
 *   4. T6 说自己的普查写了入库快照，而那份快照的时间戳在 T6 结束**之后**。
 *
 * 这类错不是「不知道规矩」，是**没有机械核对**。所以本闸门的定位不是「检查文档好看」，
 * 而是「把『同一事实不许有两个值』变成一条会红的命令」。
 *
 * ## 它自己被击穿过三次（下面每条规则都是被攻击出来的）
 *
 * | 版本 | 被怎么打穿 | 现在的规则 |
 * |---|---|---|
 * | v1 | 只查「文件里出现过 159」。把 MEASUREMENTS 总表那行的 159 改 158 仍 PASS（同文件别处有 159） | 数字与语境必须**同一行** |
 * | v2 | 漏百分比。README `71.7`→`73.1` 仍 PASS | 占比也钉，且必须 = 该入口写的 分子÷分母 |
 * | v3 | 「同行」不够：不要求紧邻，任何带数字的散文都能替主表背书 | 中文/表格 **strict**（关键词紧贴数字）；英文长句 **line**（整行，否则正确写法被判红）；权威总表 **frozen 逐字冻结** |
 * | v4 | 只「要求现值在场」，**不禁止同入口同时写冲突旧值**；`need` 漏 blocked/占比/sha；`AGENTS.md` 不在范围内 | 新增 **forbid**：旧值出现在「当期语境」里就红（历史语境豁免）；补齐 `need`；加上 `AGENTS.md` |
 * | v5 | 整行豁免可被「往后追加现值」绕过 | 豁免改为「显式 allowlist **且** 行内有过去时/引述证据」 |
 * | v6 | 发布证据本身不受检；`blocker_ids` 无逐项断言；未来 as-of 能混过 | 三个洞各补一条检查 |
 * | v7 | 否定语境（把结论说反）与「N 组判据」无人核对 | 加否定语境检查、加判据组数检查 |
 * | v8 | 引述他人证据与「把旧值当现值」无法区分 | 必须显式写成「不是本版读数」才放行 |
 * | v9 | 文件行数手抄（93 vs 97 / 151 vs 153） | 行数纳入闸门（可机械核对） |
 * | v10 | 用例数、链接数手抄（26 vs 28 / 245 vs 246） | 手抄计数纳入闸门；证据里改为「以复跑输出为准」 |
 * | v11 | ① 点名不存在的文件写行数 → `null` 静默跳过；② as-of 早于它声称实测的那棵树（物理不可能但完全在过去，「不许未来时间」拦不住） | ① 读不到文件本身变成问题；② 新增「as-of 必须 ≥ 该提交时刻」，浅克隆下如实打印「N 条未核」而不是假绿 |
 * | v12 | ① as-of 抽取只认单一 ISO 形态 → 证据里「范围形态」（`…:05–06+08:00`）那条**整行漏检**且输出不说；② 同行**所有** sha 都被当成被测树 → 提到「对照另一个 sha」就误伤 | ① 复用宽形态（范围取起点、括号时区）、PASS 时打印「已核 N 条」、抽不出 as-of 记问题；② 只取**离「实测」最近的 sha**，其余当上下文 | *
 * | v13 | 索引成了真源，但正文仍能复述 as-of/提交（改回事故值、换成别的树、斜杠日期、裸 sha 全 PASS）；且契约 1 可被「改写行形态 + 删条目」双向静默绕过 | 契约 5 扩到**整篇正文**并按 token 形状判（引用必须显式标注 `sha256` 或「不是本版读数」）；契约 1 改「编号从 T1 连续」+ 契约 1b「表行条数 == 索引条目数」；契约 5b 围栏必须成对 |
 * | v14 | 上一版给「引述/不是本版读数」开了豁免 → **贴两个字就能让任意错误事实通过**（同一注入在上一版是无条件红，属**净削弱**）；且索引解析只取第一个「## 读数索引」，文末再放一个就整段不受检 | 契约 5 改**零例外**（正文禁一切时间/hash token，E1 哈希与引述时刻移入索引的结构化字段）；契约 6 断言全文恰好 1 个索引节 / 1 个含 claims 的 json 块 |
 * | v15 | 「零例外」声明不成立：大写/混合大小写 hex、**全数字的真实提交缩写**（本仓库 230 个提交里 8 个 7 位缩写不含 a–f）、中文时刻「20点00分」、12 小时制「8:00 PM」全部绕过；且 `negativeSamples` 无任何校验、可静默删除 | 规则改大小写不敏感 + 全数字按 hash 算（除紧跟单位词的计数）+ 中文/12 小时时刻；新增契约 7 把 E1 三个哈希**现算**核对；产物 sha12 迁入索引 `artifacts` 结构 |
 * | v16 | 把产物 sha12 搬进 `artifacts` 之后**没人验它**，于是我把 `scripts/preflight.mjs` 的哈希挂在了 `test/cli-contract.mjs` 名下（**值真名假**，读者现算必然对不上）；且收紧时刻规则时新引入三处误伤（「第 2 点」「9:16 画幅」「耗时 2:17」） | 新增契约 7b：`artifacts` 的 file 必须存在且 sha256_12 **现算核对**、id 从 A1 连续；`name` 拆成 `file`+`note`（可机械解析）；中文时刻要求带「分」并排除序数、画幅比按语境豁免 |
 * | v17 | 画幅比豁免按**整行**判定 → 在实测句旁写「输出」或「比例」，任意 `hh:mm` 都能通过（实测 PASS），与已知限制披露的「仅比例 token 豁免」不符；且为避开「第 N 点」把 `点` 收窄成必须带「分」→ 「于 20点 实测」这条真实时刻写法覆盖退化 | 豁免改 **token 白名单**（字面量就是比例才算）；`N点` 恢复算时刻，改用先行断言排除「第 N 点」、用后置词排除「N 点建议/结论…」；报错文案从「时间戳」改成「时刻/时长样 token」 |
 * | v18 | 上一轮的「token 白名单」是**无条件**豁免 → 9:16 / 10:16 / 16:10 本身是合法分钟值，把「实测于 10:16」这种真时刻变成盲区（r20 时是红的）；同时 `N点` 无条件判红 → 「3 点支撑的治具」「4 点定位」等工程写法被误伤（r20 时是绿的），且已知限制①措辞未同步 | 两个豁免都加条件：比例要「比例字面量 **且** 邻域 12 字符内有画幅语境词」；「N 点」要「时间介词/整半点分/6 字内时间动作」才算时刻；已知限制①②改成按用法/按邻域判的实际描述 |
 * | v19 | 第 3 代旁路：邻域 12 字窗口仍可被「在时刻旁写个画幅词」满足（你举的『出片（竖版）画幅指标如下，实测于 10:16』实测 PASS），且「时间为 3 点」新开漏点；「3 点测量法」「在 3 点位置打孔」仍假红 | 比例豁免改**固定搭配**（语境词必须与比例直接相邻）；时间介词表补 为/是/定在/约在；工程术语白名单（测量法/位置/方向/支撑/定位…）；**声明降级为「形状检查，不保证语义」**，把 4 条实测边界写进已知限制并指明语义核对归 `## 独立复核` |
 * | v20 | 已知限制②仍写着「前后 12 字符邻域」而实现已改**直接相邻** —— 与同节另一处自相矛盾，且承诺「输出」放行但实测为红；「是/为」被塞进时间介词表 → 「这是 3 点结论」「归纳为 3 点」等序数用法全部假红（r22 基线是绿的）且未披露 | 文档改为「直接相邻」并声明**以 `ASPECT_ADJACENT_*` 两个正则为唯一真源**（转述与实现不一致时以正则为准）；before 侧补 `输出`；「是/为」从介词表移出，改成只在「时间/时刻/读数（是|为）」紧贴语境下算引导词 |
 * 一句话总结：**一个检查在没被攻击过之前，不要相信它。**
 *
 * ## 已知限制（明确记录，不当成已解决）
 *
 * 这是**文本闸门**，不是语义检查。下面这些它做不到，写在这里是为了不给人虚假的安全感：
 *
 * 1. **认不出更复杂的否定/改写**。它只钉「数字紧邻 不可下单 / not orderable / 无阻断」
 *    这类直接说反的形态。写「可下单调换成不可下单的比例是……」这种绕弯的说法它不会红。
 * 2. **认不出「换一种等价说法」的正确内容**。例如把「可打样」改成「可下单」它按关键词分档处理，
 *    新造词会漏。它只能证明「这几个具体形态在场/不在场」。
 * 3. **不校验散文里数字之外的语义**（例如「环比上升」其实是下降）。
 * 4. 它信任 `package.json` 的 `scripts.test` 是闸门的真源；若有人把闸门挂在别处，
 *    这里的「闸门条数」检查就失去意义。
 * 5. **「as-of 晚于所声称的提交」在浅克隆里只能核一部分**。`git log -1 <sha>` 需要历史；
 *    `actions/checkout` 默认 `fetch-depth: 1`。所以那一项在浅克隆上会打印
 *    「已核 N 条；另有 M 条未核」——**那是「没法核」，不是「核过了」**。
 *    CI 侧：`gates.yml` 与 `release.yml` 都是 `fetch-depth: 0`，**并且都有一条断言**
 *    「is-shallow 必须为 false 且提交数 ≥ 20，否则 throw」——所以 CI 上这一项是全覆盖的，
 *    覆盖率是被保证的而不是靠人盯日志。残余风险只剩「有人故意用浅克隆在本地跑」，
 *    那种情况的发现方式就是输出里那句「另有 M 条未核」。
 *
 * 6. **契约 5 是「形状 + 位置」规则，不是「事实真实性」规则。**
 *    它保证：正文里不出现时间/hash 样 token，这类事实只能写在索引里。
 *    它**不保证**索引里的 as-of 是真的 —— 只检查「asOf >= commitTime(commit)」这一条时序不等式，
 *    「在正确的时刻、测了别的树」它看不出来。那仍然要靠人复核。
 *    零例外规则的代价：往证据里补一句带时刻的说明，必须同时改索引。
 *    已知的规则边界（都被实测过，写在这里是为了不给人虚假的安全感）：
 *    - 「全数字 + 紧跟单位词」的白名单（个/条/次/块/字节/MB/%/行/项/处/位/秒/轮/例）是为了
 *      不误伤计数（「1234567 个文件」）。如果有人把提交 sha 写成「5417953 个」，会漏 ——
 *      但那已经不是「引用提交」的写法了。
 *    - 纯字母 token（无数字，如 defaced）按英文词放行。
 *    - 大写十六进制**算** hash（大小写不敏感），所以产物 sha12 也必须进索引（见 `artifacts`）。
 *    第 19 轮定稿的**已知边界**（都是实测出来的，写在这里是为了不给人虚假的安全感）：
 *    - **邻域填词可豁免一个时刻**：比例豁免要求语境词与比例**直接相邻**，
 *      但「画幅 9:16」这种写法本身合法，而 9:16 也是合法分钟值 ——
 *      如果某处在说「画幅 9:16」，它同时也可能是「9 点 16 分」。这种二义性无法靠形状消除。
 *    - **不像时间的说法看不见**：「比那次提交早 45 秒」「上个月那版」「时间约三点」
 *      这类自然语言叙述，形状判据完全不拦。**这一层由 '## 独立复核' 承担。**
 *    - **工程术语靠白名单**：「3 点测量法」「在 3 点位置打孔」这类，靠 ENG_TERM_AFTER 放行；
 *      没进白名单的新术语会假红。**假红方向是安全方向**（多拦不是漏拦），但会烦人。
 *    - **m:ss 时长与 12 点方向判红**：这两类是「像时刻」的写法，按零例外规则应写秒数或见索引。
 *
 *    - 两类**有条件的豁免**，都是为了不误伤而有意留的口子，改之前先读这段
 *      （两条都经历过「无条件 → 被击穿 → 加条件」的演变，别再退回无条件）：
 *      ① **中文「N 点」按用法判，不按字面量判。**
 *         只有三种用法算时刻：前面紧邻时间介词（于/在/到/从/约/定在/约在/上午/下午/晚上/凌晨/清晨/中午），
 *         或「时间/时刻/读数（是|为）」这种紧贴语境（「是/为」**不**单独立表 —— 会误伤「归纳为 3 点」这类序数）、
 *         后面紧跟 整/半/分、或后面 6 字内出现时间动作（实测/测/量/跑/开始/结束/完成/上线）。
 *         所以「3 点支撑的治具」「4 点定位」是**工程写法**，放行；
 *         「于 20点 实测」「20点30分」「3 点整开始」是时刻，判红。
 *         （曾退化成「无条件判红」，把治具/DFM 文字全部误伤。）
 *      ② **画幅比例按「token 白名单 + 固定搭配」豁免。**
 *         token 字面量必须是 9:16 / 10:16 / 16:10（这三个才是真的会撞上时刻正则的），
 *         **并且**语境词必须与比例**直接相邻**（中间只允许空格 / 冒号）。
 *         **唯一真源是代码里的 `ASPECT_ADJACENT_BEFORE` / `ASPECT_ADJACENT_AFTER` 两个正则**，
 *         本文这段只是转述 —— 两处不一致时以正则为准。
 *         语境词（before 侧）：画幅 / 比例 / 宽高比 / aspect / 竖版 / 横版 / 横屏 / 竖屏 / 出片 / 出图 / 输出 / 版式 / 分辨率；
 *         语境词（after 侧）：画幅 / 比例 / 宽高比 / aspect / 竖版 / 横版 / 横屏 / 竖屏 / 两版 / 版式 / 分辨率。
 *         「画幅 9:16」「比例：10:16」「9:16 竖版」「出片 10:16 两版」「输出 10:16」放行；
 *         「实测于 10:16」「实测于 10:16，出片两版」**判红**。
 *         （这三个字面量本身就是合法分钟值。曾经无条件豁免 → 真时刻盲区；
 *           曾经按「前后 12 字符邻域」→ 在时刻旁填个词就能豁免。现在是第 3 代，也是最窄的一代。）
 *         另外注意：16:9 / 4:3 / 3:2 等**不会**被时刻正则命中（秒位一位），
 *         它们不在白名单里也不是漏洞 —— 白名单只收真的可能撞车的三个。
 *      ③ 全数字 token 紧跟单位词时按计数放行 —— 反过来的漏点是「把 sha 写成 5417953 个」，
 *         但那已经不是引用提交的写法。
 * * 结论：它能挡住「同一事实多个值」「结论被说反」「as-of 与数字不同源」
 * 「as-of 早于它声称的那棵树」这几类**机械可判**的错，
 * 挡不住刻意绕过文字规则的造假 —— 那种要靠人复核（`## 独立复核` 那一栏存在的理由）。
 *
 * ## 退出码
 *
 *   0 = 一致
 *   1 = 有不一致（这是结论）
 *   2 = 没能测（快照不存在 / 字段缺失 / 算不出占比）
 *
 * @module pcb-auto/test/numbers-consistency
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { gitLines, gitCommitTimeMs, gitIsShallow, gitProbe } from './_git.mjs'

const ROOT = resolve(join(dirname(fileURLToPath(import.meta.url)), '..'))

function env(why, detail) {
  process.stderr.write(`\n[env] ${why}\n`)
  if (detail) process.stderr.write(`[env] ${detail}\n`)
  process.stderr.write(
    '\n这个闸门要读随仓库入库的 out/_probe/fab-census.json。\n' +
      '读不到就没法判断「各入口的数字是否一致」，所以退出 2，而不是 1。\n' +
      '（退出码 1 的含义是「发现了不一致」—— 那是一个**结果**。）\n\n',
  )
  process.exit(2)
}

const SNAPSHOT = join(ROOT, 'out', '_probe', 'fab-census.json')
if (!existsSync(SNAPSHOT)) {
  env('找不到 out/_probe/fab-census.json。', '它是本闸门的权威源，且应随仓库入库。')
}

let snap
try {
  snap = JSON.parse(readFileSync(SNAPSHOT, 'utf8'))
} catch (e) {
  env('out/_probe/fab-census.json 不是合法 JSON。', String(e && e.message).split('\n')[0])
}

const dirs = snap?.all?.n
const fabOk = snap?.all?.fab_ok
const blocked = snap?.all?.fab_blocked
const sha12 = snap?.fabcheck_sha256_12
const asOf = snap?.measured_at
const blockerIds = snap?.blocker_ids

for (const [name, v] of [
  ['all.n', dirs],
  ['all.fab_ok', fabOk],
  ['all.fab_blocked', blocked],
  ['fabcheck_sha256_12', sha12],
  ['measured_at', asOf],
  ['blocker_ids', blockerIds],
]) {
  if (v === undefined || v === null || v === '') {
    env(`快照缺字段 ${name}。`, '快照结构变了就不能拿旧逻辑硬判，宁可退 2。')
  }
}
if (!Number.isFinite(dirs) || dirs <= 0) {
  env(`快照 all.n=${dirs} 不是正数。`, '0 个目录不是「全部通过」，是没有样本。')
}

// as-of 的毫秒值：多处要用（过去时判定、未来时间判定），先算好。
const asOfMs = Date.parse(asOf)
if (Number.isNaN(asOfMs)) {
  env(`measured_at 不是可解析的时间：${asOf}`, 'as-of 必须是 ISO 8601。')
}

const pctOf = (num) => ((num / dirs) * 100).toFixed(1)
const okPct = pctOf(fabOk)
const blkPct = pctOf(blocked)

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const numRe = (v) => `(?:^|[^\\d.])${esc(v)}(?![\\d.])`
const NEAR = '[^\\n]{0,12}'

/**
 * ## 历史语句怎么办：用**显式 allowlist**，不用模糊的历史正则
 *
 * 「记录历史是对的」和「自相矛盾是错的」在文本上长得很像。用一个宽泛的正则
 * （比如「出现『历史』二字就豁免」）去区分，等于给自己留后门 —— 任何人都能
 * 在被禁的那句话里加个「历史」字样绕过它。
 *
 * 所以改成：**每个入口自己声明哪几行是历史**（`staleOk`，正则数组）。
 * 运行时把豁免逐条打印出来 —— 放行了什么，评审者看得见。
 * 加一条豁免就是加一次公开的、需要理由的例外。
 */
/**
 * ## 豁免规则：**显式 allowlist + 行内过去时标记，两者都要**
 *
 * 第 7 轮复核打穿点：allowlist 是「整行豁免」，于是在一条本来合法的历史行末尾
 * 追加「（当前也是 73.1 %）」就能把**真错值**藏进豁免里 —— 整行被放行，
 * 而那半句说的是现值。
 *
 * 所以改成**双条件**：
 *   1. 该行命中入口显式声明的 `staleOk` 正则（是「哪一行」，不是任意行），**且**
 *   2. 该行里确实有**过去时的证据**（旧日期 / 已过期 / 曾经 / 更早 …）。
 *
 * 只满足 1 会被「往后追加现值」绕过；只满足 2 会让任何写「历史」二字的行都豁免。
 * 两个都满足，才是「这一行在讲过去」。
 */
const PAST_MARKER = /(?:已过期|曾是|曾经|当时|以前|更早|降到|旧读数|旧值|引述|另一(?:个)?会话|并行的?会话|不是本版|previously|no longer|used to)/i
/** 该行里是否出现**早于快照 as-of** 的时间戳（这是最硬的「这一行在讲过去」的证据）。 */
const hasOlderTimestamp = (l, refMs) =>
  [...l.matchAll(/20\d\d-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d)?(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?/g)]
    .map((m) => Date.parse(m[0]))
    .some((ms) => Number.isFinite(ms) && ms < refMs)
const lineAllowed = (s, l) => (s.staleOk || []).some((re) => re.test(l)) && PAST_MARKER.test(l)

const onOneLine = (text, re) => text.split('\n').some((line) => re.test(line))

/**
 * 两档语境匹配。
 * - `strict`：关键词必须紧贴数字（≤12 字符）。中文表格与短句用这档。
 * - `line`：同一行即可，不限距离。英文长句用这档 ——
 *   「114 of 159 settled product directories were orderable」里 `orderable` 距 `114` 有 47 字符，
 *   硬卡紧邻只会把**正确**写法判红。闸门不许逼人写坏句子。
 */
const mkChecks = (near) => ({
  dirs: {
    what: `目录数 ${dirs}`,
    re: new RegExp(
      `${numRe(dirs)}${near}(?:个[^\\n]{0,8})?(?:产物目录|目录|directories|dirs)|(?:产物目录|目录|directories|dirs)${near}${numRe(dirs)}`,
    ),
    hint: `数字与「目录 / directories」写近一点（如「${dirs} 个产物目录」）`,
  },
  fabOk: {
    what: `可下单 ${fabOk}`,
    re: new RegExp(
      `${numRe(fabOk)}${near}(?:可下单|可打样|orderable)|(?:可下单|可打样|orderable)${near}${numRe(fabOk)}`,
    ),
    hint: `数字与「可下单 / orderable」写近一点（如「${fabOk} 可下单」）`,
  },
  blocked: {
    what: `有阻断 ${blocked}`,
    re: new RegExp(
      `${numRe(blocked)}${near}(?:有阻断|阻断|blocked)|(?:有阻断|阻断|blocked)${near}${numRe(blocked)}`,
    ),
    hint: `数字与「阻断 / blocked」写近一点（如「${blocked} 有阻断」）`,
  },
  okPct: {
    what: `可下单率 ${okPct} %（必须 = ${fabOk} ÷ ${dirs}）`,
    re: new RegExp(`(?<![\\d.])${esc(okPct)}\\s*%`),
    hint: `写 ${okPct} %（分母 ${dirs}）。写成别的值就是除错了或抄了旧值`,
  },
  blkPct: {
    what: `阻断占比 ${blkPct} %（必须 = ${blocked} ÷ ${dirs}）`,
    re: new RegExp(`(?<![\\d.])${esc(blkPct)}\\s*%`),
    hint: `写 ${blkPct} %（分母 ${dirs}）`,
  },
  asOf: {
    what: `as-of ${asOf}`,
    re: new RegExp(esc(asOf)),
    hint: 'as-of 必须等于快照的 measured_at —— 数字和时刻必须同源',
  },
  sha: {
    what: `fabcheck sha12 ${sha12}`,
    re: new RegExp(esc(sha12)),
    hint: `写清是哪个 fabcheck 产出的（${sha12}）`,
  },
  /**
   * 分歧计数：`危险方向分歧 0 / 106` 与 `悲观方向分歧 8 / 53`。
   *
   * 这两个数是从快照派生的，且**互为反面对**（106 + 53 = 159）。
   * 复核者攻击过这里：把 AGENTS 的 `0 / 106` 改成 `0 / 107` 闸门仍 PASS（v4 洞）。
   * 改一个不改另一个时，两个数加起来就不再等于分母 —— 这类错肉眼极难发现。
   *
   * ## 2026-12-07 修：危险方向的那个 `0` 原来是**写死**的
   *
   * 正则里 `危险方向分歧[\s\S]{0,12}0` 的 `0` 是字面量，而同一个文件的 frozen 行
   * 用 `self_ok_true.n - self_ok_true.fab_ok` **现算**。当语料里真的出现 1 个
   * 「自评 ok 但其实不可下单」时，两条断言互斥：写 `1 / 150` 正则不中，写 `0 / 150`
   * frozen 行不中 —— **闸门不可能绿**。实测 2026-12-07T17:44 的快照就是这种
   * （`self_ok_true = {n:150, fab_ok:149}` ⇒ 危险方向分歧 = 1 / 150）。
   *
   * 一个「只能容下 0 这个答案」的检查不是检查：它会把第一次真实出现的有害分歧
   * 变成一次闸门故障。现在两边都从快照现算，0 只是其中一个可能取值。
   */
  disagree: {
    // 危险方向分歧 = 自评 ok 但**不可下单**的目录数（这正是「危险」的定义：
    // 流水线说没问题，fabcheck 说有问题）。悲观方向 = 自评失败但其实可下单。
    danger: (snap.self_ok_true?.n ?? 0) - (snap.self_ok_true?.fab_ok ?? 0),
    what: `分歧计数（危险 ${(snap.self_ok_true?.n ?? 0) - (snap.self_ok_true?.fab_ok ?? 0)} / ${snap.self_ok_true?.n}；悲观 ${snap.self_ok_false?.fab_ok} / ${snap.self_ok_false?.n}）`,
    // 允许跨行：AGENTS.md 里这两组数就分在两行。用 `[\s\S]` 而不是 `[^\n]`。
    // 注意：这里是**模板字符串**，`\s` 只写一个反斜杠 —— 写成 `\\s` 会变成字面的
    // 「反斜杠 + s」，正则就永远匹配不上（这个 bug 我犯过一次，闸门当时是「静默不检查」）。
    re: new RegExp(
      `危险方向分歧[\\s\\S]{0,12}${(snap.self_ok_true?.n ?? 0) - (snap.self_ok_true?.fab_ok ?? 0)}[\\s\\S]{0,8}/[\\s\\S]{0,8}${snap.self_ok_true?.n}[\\s\\S]{0,80}` +
        `悲观方向分歧[\\s\\S]{0,12}${snap.self_ok_false?.fab_ok}[\\s\\S]{0,8}/[\\s\\S]{0,8}${snap.self_ok_false?.n}`,
    ),
    hint: `写「危险方向分歧 ${(snap.self_ok_true?.n ?? 0) - (snap.self_ok_true?.fab_ok ?? 0)} / ${snap.self_ok_true?.n}」与「悲观方向分歧 ${snap.self_ok_false?.fab_ok} / ${snap.self_ok_false?.n}」`,
  },
})

const CHECKS = { strict: mkChecks(NEAR), line: mkChecks('[^\\n]*') }

/**
 * 必须**不出现**的东西：过期的目录数出现在「当期语境」里。
 *
 * 这是 v4 被击穿后补的一层。v4 只检查「现值在场」，于是
 * 往 README 追加一句「旧读数 158 个产物目录」仍 PASS —— 现值在场、冲突值也在场。
 * 一个允许自相矛盾的检查没有意义。
 *
 * 豁免：同一行带历史标记（`已过期` / `曾经` / `当时` …），因为**记录历史是对的**，
 * 只要看得出它是历史。
 */
const STALE_COUNTS = [56, 80, 156, 158].filter((v) => v !== dirs && v !== fabOk && v !== blocked)
const STALE_PCTS = ['73.1', '72.2', '26.9', '67.5', '93.3'].filter((v) => v !== okPct && v !== blkPct)

const FORBID = [
  // 过期的目录数紧贴「目录」字样
  ...STALE_COUNTS.map((v) => ({
    what: `过期目录数 ${v}`,
    re: new RegExp(
      `${numRe(v)}${NEAR}(?:个[^\\n]{0,8})?(?:产物目录|目录|directories|dirs)|(?:产物目录|目录|directories|dirs)${NEAR}${numRe(v)}`,
    ),
  })),
  // 过期的占比
  ...STALE_PCTS.map((v) => ({
    what: `过期占比 ${v} %`,
    re: new RegExp(`(?<![\\d.])${esc(v)}\\s*%`),
  })),
  // 过期的 as-of 与 fabcheck
  { what: '过期 as-of 2026-12-05T06:48:14', re: /2026-12-05T06:48:14/ },
  { what: '过期 as-of 2026-12-05T16:25:19', re: /2026-12-05T16:25:19/ },
  { what: '过期 fabcheck FA5D001397BD', re: /FA5D001397BD/ },
].filter((f) => !(f.what.includes(asOf) || f.what.includes(sha12)))

/* ────────────────────────────────────────────────────────────────
 * **当前版本的发布证据包**。v1.4.0 起把它提成一个常量，因为它出现在三处
 * （SURFACE 的 `rel`、读数索引的 `INDEX_FILE`、E1 负样本的 `evDir`）。
 *
 * 为什么必须换新目录、而不是「就地更新 v1.3.0 的 test-report」：那份文件是
 * **v1.3.0 那次发布真的跑出了什么**的审计存档。把它改成本版读数，等于事后
 * 篡改一份历史记录 —— 这与本仓库反复在防的「把没测记成通过」是同一类错误
 * （把旧记录改成新读数）。历史留在 v1.3.0，本版另立 v1.4.0。
 * ──────────────────────────────────────────────────────────────── */
const EVIDENCE_VERSION = 'v1.4.0'
const EVIDENCE_REPORT_REL = `docs/releases/evidence/${EVIDENCE_VERSION}/test-report.md`

/* ────────────────────────────────────────────────────────────────
 * ④ **闸门条数** —— 【2026-12-07 上移】这段原来是内联在 SURFACES 之后求值的，
 * 而 SURFACES 里的 frozen 行要引用 `actualGateCount`，于是命中 TDZ
 * （`Cannot access 'actualGateCount' before initialization`，闸门直接崩）。
 *
 * 上移而不是在 frozen 行里写死 38：写死就会重演「危险方向分歧写死 0」那个 bug ——
 * 凡是能从真源算出来的数，就不许在断言里出现字面量。语料一变，写死的那个数
 * 会让两条断言互斥，闸门数学上不可能绿。
 * ──────────────────────────────────────────────────────────────── */
/* ────────────────────────────────────────────────────────────────
 * ④ **闸门条数**：只要某个入口写了「N 道闸门」，N 就必须等于真实的段数。
 *
 * 第 7 轮复核打穿点：把 test-report 的「36 道闸门」改成 38 仍 PASS。
 * 这个数在 package.json 里可以精确算出，所以没有理由不钉。
 * 这也正是本轮真实抓到的一处内容错（证据包写 36，实际 37）。
 * ──────────────────────────────────────────────────────────────── */
const gateCountProblems = []
let actualGateCount = null
let gateCountSource = null
// ── 闸门条数的真源：优先读 `scripts/run-gates.mjs` 的 GATES 清单 ──────
//
// 为什么改了：闸门原来串在 `package.json` 的 `scripts.test` 里，
// 用 `&&` 连接。那条链的语义是**短路** —— 第 2 条（dev-path-scan）红，
// 于是第 3~44 条从来没被执行过。所以 `scripts.test` 里的段数**不是**
// 「闸门条数」，而是「如果全绿会跑几条」。两个数不是一回事。
//
// 现在编排器是 `scripts/run-gates.mjs`（全跑 + 汇总 + 0/1/2 三分），
// 它的 `GATES` 数组才是「这个仓库到底有几道闸门」的唯一真源。
// `scripts.test` 只剩一句 `node scripts/run-gates.mjs`，段数恒为 1，
// 拿它当分母会把「44 道闸门」全判错。
try {
  const rgPath = join(ROOT, 'scripts', 'run-gates.mjs')
  if (existsSync(rgPath)) {
    const src = readFileSync(rgPath, 'utf8')
    const i = src.indexOf('const GATES = [')
    const j = src.indexOf('];', i)
    if (i >= 0 && j > i) {
      const block = src.slice(i, j)
      // 每条是 ['test/xxx.mjs'] 或 ['test/xxx.mjs','--selftest']
      const entries = block.match(/^\s*\[['"]/gm) || []
      if (entries.length) { actualGateCount = entries.length; gateCountSource = 'scripts/run-gates.mjs GATES' }
    }
  }
} catch {
  /* 读不到就退回下面的 && 方案，不猜 */
}
if (actualGateCount === null) {
  try {
    const pkgPath = join(ROOT, 'package.json')
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
      const t = pkg?.scripts?.test || ''
      if (t) {
        actualGateCount = t.split('&&').map((x) => x.trim()).filter(Boolean).length
        gateCountSource = 'package.json scripts.test 段数（退化路径）'
      }
    }
  } catch {
    /* 读不到就跳过这项检查（不猜） */
  }
}

/**
 * 每个入口只要求它**本来就应该携带**的字段（`need`），外加不许出现过期值（`forbid`）。
 *
 * `need` 在 v3 被指出漏了 blocked / 占比 / sha —— 于是把 llms.txt 里
 * 「45 个有阻断」整句删掉，闸门仍 PASS。现在逐个入口补齐。
 */
const SURFACES = [
  {
    rel: 'README.md',
    name: '根 README（中文首页）',
    tier: 'strict',
    need: ['dirs', 'fabOk', 'blocked', 'okPct', 'blkPct', 'asOf', 'sha'],
  },
  {
    rel: 'README.en.md',
    name: '根 README（英文）',
    tier: 'line',
    need: ['dirs', 'fabOk', 'blocked', 'okPct', 'blkPct', 'asOf', 'sha'],
  },
  {
    rel: 'llms.txt',
    name: 'llms.txt（机器可读入口）',
    tier: 'line',
    need: ['dirs', 'fabOk', 'blocked', 'okPct', 'blkPct', 'asOf', 'sha'],
  },
  {
    rel: 'mcp/server.mjs',
    name: 'MCP instructions（模型直接读到）',
    tier: 'strict',
    need: ['dirs', 'fabOk', 'blocked', 'okPct', 'blkPct', 'asOf', 'sha'],
  },
  {
    rel: 'AGENTS.md',
    name: 'AGENTS.md（随包发布的作业契约）',
    tier: 'strict',
    need: ['dirs', 'asOf', 'disagree'],
    // 两处显式豁免，都是「在讲规矩」而不是「在报告现值」：
    //   - 「写 56 个目录而不写时刻…就没有意义」是教学例句；
    //   - 「报出 56 个目录 / 53 可下单（这是 2026-11 的旧读数…）」是事故回忆。
    staleOk: [/这个数字就没有意义/, /这是 2026-11 的旧读数/],
  },
  {
    rel: 'docs/STATUS.md',
    name: '能力状态页',
    tier: 'strict',
    need: ['dirs', 'fabOk', 'blocked', 'asOf', 'sha'],
  },
  {
    rel: 'docs/MEASUREMENTS.md',
    name: '数字权威页',
    tier: 'strict',
    need: ['dirs', 'fabOk', 'blocked', 'okPct', 'blkPct', 'asOf', 'sha'],
    // 「已过期、不要再引用」那一节**就是**用来记录旧值的，逐条显式豁免。
    staleOk: [
      /^\| \[llms\.txt\]/,
      /^\| \[根 README\]/,
      /^\| \[STATUS\]/,
      /占比」由 73\.1 % 降到 71\.7 %/,
      /^\| settle 180 s（同日更早/,   // 「分母为什么会变」表：记录同日三次读数，本职
      /被 T7 覆盖，未入库/,          // 溯源表：说明 T6 那次被覆盖，本职
      /不改写旧页面里的历史结论/,     // 「已过期」节的收尾句：在讲「这些是历史」
    ],
    // 总表**整块逐字冻结**。v4 只冻结 3 行，于是把「闸门数 36→37」
    // 和「自评失败 53→52」改掉仍 PASS。权威表不是散文，就该被逐字钉住。
    frozen: [
      '| 产物目录 `dirs`（= 本次快照的 `all.n`） | ' + dirs + ' |',
      '| 可下单 `fabOk` / 有阻断 `blocked` / 解析失败 `parseErrors` | ' +
        fabOk + ' 可下单 / ' + blocked + ' 有阻断 / 0 解析失败 | ' + dirs + ' 目录 |',
      '| 可下单率 / 有阻断占比 | ' + okPct + ' % / ' + blkPct + ' % | ' + fabOk + ' ÷ ' + dirs + '、' + blocked + ' ÷ ' + dirs + ' |',
      '| 自评 `ok=true` / 其中真可下单 | ' + (snap.self_ok_true?.n ?? '?') + ' / ' + (snap.self_ok_true?.fab_ok ?? '?') + ' | ' + dirs + ' |',
      '| 危险方向分歧（自评 ok 但不可下单） | ' + (snap.self_ok_true ? snap.self_ok_true.n - snap.self_ok_true.fab_ok : '?') + ' | ' + (snap.self_ok_true?.n ?? '?') + ' |',
      '| 悲观方向分歧（自评失败但可下单） | ' + (snap.self_ok_false?.fab_ok ?? '?') + ' | ' + (snap.self_ok_false?.n ?? '?') + ' |',
      // 「数字对、只改别的行」也是漂移（复核者改闸门数 36→37 就绕过了 v4）。
      // 凡是总表里带计数/版本的行都逐字冻结。
      //
      // 【2026-12-07 修】原来这里写死 `38`，而闸门数在同一个文件的
      // `actualGateCount` 里**现算**。语料加了三道闸门之后两者互斥：
      // 文档写 47 正则不中、写 38 frozen 行不中 —— 闸门不可能绿。
      // 这与「危险方向分歧写死 0」是**同一个 bug** 的两个副本：凡是能从
      // 真源算出来的数，就不许在断言里出现字面量。
      '| `npm test` 串起来的闸门数 | ' + actualGateCount + ' |',
    ],
  },
  {
    rel: 'CHANGELOG.md',
    name: 'CHANGELOG（本版记录）',
    tier: 'strict',
    need: ['dirs', 'fabOk', 'blocked', 'okPct', 'blkPct', 'asOf', 'sha'],
    // CHANGELOG 记录「同日更早读数 156 → 158 → 159」是本职，显式豁免该行。
    staleOk: [/同日更早读数/, /占比从 73\.1 % 降到/],
  },
  {
    // 第 6 轮复核打穿点：**发布物证据本身不受检查**。
    // 把 test-report 里的「159 目录 → 114 可打样」改成 158/113 仍 PASS ——
    // 而证据包恰恰是这个版本「值得信」的全部依据。漏掉它等于闸门没管最关键的那份文件。
    rel: EVIDENCE_REPORT_REL,
    name: '发布证据（test-report）',
    tier: 'strict',
    need: ['dirs', 'fabOk', 'blocked'],
    // 证据里 T7 行必须与快照的 factor 一致；历史读数行显式豁免。
    // 另：T6 用 -SkipCensus 时会读到磁盘上**别的会话**留下的 JSON，
    // 那份 JSON 有自己的 as-of 与 fabcheck 版本 —— 记录它属于「引述他人证据」，
    // 不是「把旧值当现值」。逐行显式豁免，并把行内容打印出来供审阅。
    staleOk: [/同日更早/, /同 fabcheck、同语料/, /磁盘上那份 JSON/],
    // 注：命中 staleOk 还不够，该行还必须带「过去时证据」。T6 引述的那份 JSON 的
    // measured_at（22:59:09）在**时钟上晚于**发布快照（17:04:17），所以它不算「更早」。
    // 这种「引述他人证据」必须靠行内显式标记（见 FORBID 的 HISTORY_MARK）来放行 ——
    // 也就是说：想让闸门放行，就得在纸上把它写成「这不是本版读数」。
  },
  // 注：baseline.md 是「范围声明」，按设计**不含**现值数字（它说清测什么、阈值是什么），
  // 所以不列在这里。「数字必须在场」的要求只对「报告现状」的文件成立，
  // 对「声明范围」的文件提这个要求只会逼它抄一份迟早会漂的数字。
]

const results = []
for (const s of SURFACES) {
  const abs = join(ROOT, s.rel)
  if (!existsSync(abs)) {
    results.push({ ok: false, name: s.name, why: '文件不存在', hints: [] })
    continue
  }
  const text = readFileSync(abs, 'utf8')
  const tier = CHECKS[s.tier || 'strict']

  // disagree 允许跨行（AGENTS 里它分两行），所以对它用整文匹配；其余走逐行。
  const missing = s.need.filter((k) => !(k === 'disagree' ? tier[k].re.test(text) : onOneLine(text, tier[k].re)))
  // frozen：逐字比对
  const frozenMissing = (s.frozen || []).filter((lit) => !text.includes(lit))
  // forbid：过期值不许出现在当期语境（历史语境豁免）
  const forbidden = []
  const excused = []
  for (const f of FORBID) {
    for (const l of text.split('\n')) {
      if (!f.re.test(l)) continue
      if (lineAllowed(s, l) || ((s.staleOk || []).some((re) => re.test(l)) && hasOlderTimestamp(l, asOfMs))) {
        excused.push(l.trim().slice(0, 70))
        continue
      }
      forbidden.push({ what: f.what, line: l.trim().slice(0, 80) })
      break
    }
  }

  const why = []
  if (missing.length) why.push(`缺 ${missing.map((k) => tier[k].what).join('、')}`)
  if (frozenMissing.length) why.push(`${frozenMissing.length} 条冻结行不逐字相符`)
  if (forbidden.length) why.push(`出现过期值：${forbidden.map((f) => f.what).join('、')}`)

  results.push({
    ok: why.length === 0,
    name: s.name,
    excused,
    why: why.length ? why.join('；') : '一致',
    hints: [
      ...missing.map((k) => tier[k].hint),
      ...frozenMissing.map((lit) => `这一行必须逐字是：${lit}`),
      ...forbidden.map((f) => `这行把人带回旧值，删掉或标注「已过期」：${f.line}`),
    ],
  })
}

/* ────────────────────────────────────────────────────────────────
 * 两项「跨文件但不属于某个入口」的检查。
 * 两者都是第 6 轮复核打穿出来的：
 *   ① 把 MEASUREMENTS「`gerber.coord.outside` 33」改成 28 仍 PASS ——
 *      阻断分类是 8 个数字的组合，两组都能合计到 101，肉眼几乎不可能发现。
 *   ② 「as-of」只要求等于快照的 measured_at，但**没检查它是不是未来时间** ——
 *      往 README 塞一条 as-of=23:59:59 的「当期读数」仍 PASS。
 *      as-of 在未来的读数是物理上不可能的，必须红。
 * ──────────────────────────────────────────────────────────────── */

// ① blocker_ids 逐项核对：MEASUREMENTS 必须逐项写出快照里的分类与计数。
const blockerRow = results.find((r) => r.rel === 'docs/MEASUREMENTS.md')
const measText = existsSync(join(ROOT, 'docs', 'MEASUREMENTS.md'))
  ? readFileSync(join(ROOT, 'docs', 'MEASUREMENTS.md'), 'utf8')
  : ''
const blockerEntries = Object.entries(blockerIds)
const blockerLine = measText.split('\n').find((l) => l.includes('阻断实例分类'))
const blockerProblems = []
if (!blockerLine) {
  blockerProblems.push('MEASUREMENTS 里找不到「阻断实例分类」这一行')
} else {
  for (const [id, n] of blockerEntries) {
    // 该行必须出现 "id" 且紧跟 "n"（允许 · / 空格 / 反引号分隔）
    const re = new RegExp(`${esc(id)}\`?\\s*[·,]?\\s*${n}(?![\\d])`)
    if (!re.test(blockerLine)) blockerProblems.push(`${id} 应为 ${n}`)
  }
  // 反向：不许出现该行里没有的 id（防止写多余分类）。
  // 第 7 轮复核打穿点：只扫**反引号里**的 id，于是往该行塞一个不带反引号的
  // `bogus.category 3` 仍 PASS。现在两种形态都扫：
  //   1) 反引号包裹的 id
  //   2) 裸的 `xxx.yyy` 形态（这里用「点号分隔的小写标识符」判定，足够覆盖分类名）
  const listedBacktick = (blockerLine.match(/`([a-z][a-z0-9]*\.[a-z][a-z0-9.]*)`/g) || []).map((s) => s.replace(/`/g, ''))
  const listedBare = (blockerLine.match(/(?<![`a-zA-Z0-9.])([a-z][a-z0-9]*\.[a-z][a-z0-9.]*)(?!`)/g) || [])
  for (const id of new Set([...listedBacktick, ...listedBare])) {
    if (!(id in blockerIds)) blockerProblems.push(`多出快照里没有的分类 ${id}`)
  }
}

// ② as-of 不许是未来时间（相对本闸门运行时刻）。
// （asOfMs 已在前面定义 —— 过去时判定也要用它，所以统一提前算。）
const nowMs = Date.now()
const FUTURE_TOLERANCE_MS = 10 * 60 * 1000 // 允许 10 分钟时钟偏差
const asOfProblems = []
if (asOfMs - nowMs > FUTURE_TOLERANCE_MS) {
  asOfProblems.push(
    `快照的 measured_at=${asOf} 在未来（现在 ${new Date(nowMs).toISOString()}）—— 这份「测量」不可能存在`,
  )
}
// 各入口里出现的 as-of 必须就是快照那一个（不允许再出现第二个 as-of）
//
// 第 7 轮复核打穿点：只认 `...T...` 的严格 ISO 形态，于是往 README 写
// 「截至 `2026-12-05 23:59`」仍 PASS。**认不出的形态等于没检查**，
// 所以这里扩到四种常见写法，任何一种落到未来都红。
/*
 * ## ⚠ 时区陷阱：不带时区的时间串，`Date.parse` 会按**本机时区**解释
 *
 * 这一条把 CI 打红过（本地全绿、推上去就红）：
 * 文档里写 `2026-12-05T23:33:46`（省略 `+08:00`），本机是 +08:00 时解析正确；
 * 而 GitHub runner 是 **UTC**，同一个串被解析成 `2026-12-05T23:33:46Z`，
 * 比 CI 当时的 `17:13Z` 晚了 6 个多小时 → 被判成「未来时间」→ 假红。
 *
 * 一个「在作者机器上永远绿、在 CI 上永远红」的检查，比没有更糟：
 * 它会训练人忽略 CI。所以无时区的时间串**不走** `Date.parse`，
 * 而是按本仓库的书写惯例补 `+08:00` —— 本仓库所有 as-of 都是东八区。
 * （若将来真有 UTC 书写需求，必须显式带 `Z`，那时它自己就会被正确解析。）
 */
const TZ_DEFAULT = '+08:00'
/** 把「可能不带时区」的时间串转成毫秒；不带时区就按东八区解释。 */
const parseStamp = (raw) => {
  const s = String(raw).trim()
  const hasZone = /(?:Z|[+-]\d\d:\d\d)$/.test(s)
  if (hasZone) return Date.parse(s)
  // 统一成 `YYYY-MM-DDTHH:mm[:ss]` 再补时区
  const m = s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!m) return NaN
  const [, y, mo, d, hh, mm, ss] = m
  return Date.parse(`${y}-${mo}-${d}T${hh}:${mm}:${ss || '00'}${TZ_DEFAULT}`)
}

/*
 * 时间形态：**一个正则覆盖全部**，是否带时区交给 `parseStamp` 判断。
 *
 * 第 10 轮复核打穿点（我自己修时区 bug 时顺手造成的回归，值得记下来）：
 * 上一版用两条互补正则 —— 一条 `...T...Z|+08:00`，一条「不带时区」并在末尾加
 * `(?!\s*(?:Z|[+-]\d\d:\d\d))` 把带时区的排除掉。看起来互补，其实**两边都不覆盖**
 * 「空格分隔 + 显式时区」这一种：`2026-12-06 23:59+08:00`。
 * 第一条要求 `T`（它是空格），第二条被自己的否定前瞻挡掉 → 落进缝里 →
 * 一个明显是未来的 as-of 能直接混过去。实测注入后 UTC 与 +08:00 都 PASS。
 *
 * 教训：**用「排除法」拼正则，缝就在两条正则的边界上**。
 * 改成让一条正则尽量宽地**抓出候选**，再让解析器决定它带不带时区、是不是未来。
 */
const TIME_PATTERNS = [
  // 2026-12-05T23:59 / 2026-12-05 23:59 / 带秒、带小数、带 Z 或 ±HH:MM，全都先抓下来
  /20\d\d-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d)?(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?/g,
  // 2026/12/05 23:59 —— 斜杠形态同样可能带时区后缀（2026/12/05 23:59Z），
  // 否则 `Z` 会被截断、剩下的部分按 +08:00 解释，判断就偏了 8 小时。
  /20\d\d\/\d\d\/\d\d[ T]\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d)?/g,
]
for (const s of SURFACES) {
  const abs2 = join(ROOT, s.rel)
  if (!existsSync(abs2)) continue
  const txt = readFileSync(abs2, 'utf8')
  const found = TIME_PATTERNS.flatMap((re) => [...txt.matchAll(re)].map((m) => m[0]))
  for (const f of new Set(found)) {
    const fMs = parseStamp(f)
    if (Number.isNaN(fMs)) continue
    // 未来时间：任何入口都不许有
    if (fMs - nowMs > FUTURE_TOLERANCE_MS) asOfProblems.push(`${s.name} 里出现未来时间 ${f}`)
  }
}

/* ────────────────────────────────────────────────────────────────
 * ③ **否定语境**：子串匹配认不出「114 不可下单」和「114 可下单」的区别。
 *
 * 第 7 轮复核打穿点（本轮最危险的一个）：
 *   - `STATUS` 写「114 不可下单」   → PASS
 *   - `README` 写「114 个不可下单」 → PASS
 *   - `README.en` 写「114 not orderable」→ PASS
 *   - 写「45 无阻断」               → PASS
 * 这些都是**把结论说反**的句子，比数字过期更严重：读者会得到相反的理解。
 * 纯文本闸门无法证明语义，但「数字紧邻一个否定词」是明确可判的矛盾，必须红。
 * ──────────────────────────────────────────────────────────────── */
const NEGATED = [
  { what: `${fabOk} 被说成「不可下单」`, re: new RegExp(`${numRe(fabOk)}${NEAR}(?:个)?[^\\n]{0,4}(?:不可下单|不能下单|无法下单)`) },
  { what: `${fabOk} 被说成「not orderable」`, re: new RegExp(`${numRe(fabOk)}${NEAR}[^\\n]{0,12}not orderable`, 'i') },
  { what: `${blocked} 被说成「无阻断」`, re: new RegExp(`${numRe(blocked)}${NEAR}(?:个)?[^\\n]{0,4}(?:无阻断|没有阻断|零阻断)`) },
  { what: `${blocked} 被说成「no blocked」`, re: new RegExp(`${numRe(blocked)}${NEAR}[^\\n]{0,8}no blocked`, 'i') },
]
const negProblems = []
for (const s of SURFACES) {
  const abs2 = join(ROOT, s.rel)
  if (!existsSync(abs2)) continue
  const txt = readFileSync(abs2, 'utf8')
  for (const l of txt.split('\n')) {
    for (const n of NEGATED) {
      if (n.re.test(l)) negProblems.push(`${s.name}：${n.what} → 「${l.trim().slice(0, 70)}」`)
    }
  }
}

/**
 * `verify-delivery.ps1` 的真实分组数。
 * 数的是脚本自己 `Write-Host '  N)'` 的分组标记 —— 那是它打印给读者看的组号，
 * 也是文档说「N 组判据」时唯一有资格被拿来对照的东西。
 * 数不到（文件不在 / 没有标记）就置 null，跳过这项检查，**不猜**。
 */
let actualVerifyGroups = null
try {
  const vd = join(ROOT, 'verify-delivery.ps1')
  if (existsSync(vd)) {
    const src = readFileSync(vd, 'utf8')
    const g = [...src.matchAll(/Write-Host\s+'  (\d+)\)/g)].map((m) => Number(m[1]))
    if (g.length) actualVerifyGroups = g.length
  }
} catch {
  /* 同上：读不到就 skip */
}
if (actualGateCount) {
  for (const s of SURFACES) {
    // CHANGELOG 按定义就是「历代写过什么」：里面出现 3/7/16/24 道闸门是**史实**，
    // 不是现值主张。对历史文档套「现值必须等于当前值」只会逼人篡改历史记录。
    if (s.rel === 'CHANGELOG.md') continue
    const abs2 = join(ROOT, s.rel)
    if (!existsSync(abs2)) continue
    const txt = readFileSync(abs2, 'utf8')
    for (const l of txt.split('\n')) {
      for (const m of l.matchAll(/(\d+)\s*道\s*闸门|(\d+)\s*gates?\b/gi)) {
        const claimed = Number(m[1] ?? m[2])
        // 允许「37 道闸门」这种精确写法；对「几十道」之类模糊措辞不匹配（正则要求数字）。
        if (Number.isFinite(claimed) && claimed !== actualGateCount) {
          gateCountProblems.push(`${s.name} 写「${claimed} 道闸门」，实际 ${actualGateCount} → 「${l.trim().slice(0, 60)}」`)
        }
      }
      // 同一类病：`verify-delivery.ps1` 的「N 组判据」。
      // 实测背景：文档一度写「20 组判据」，而脚本里真实只有 9 个分组标记（0–8）。
      // 组数可以精确数出来，所以同样钉住。
      for (const m of l.matchAll(/(\d+)\s*组判据/gi)) {
        const claimed = Number(m[1])
        if (Number.isFinite(claimed) && claimed !== actualVerifyGroups) {
          gateCountProblems.push(
            `${s.name} 写「${claimed} 组判据」，实际 ${actualVerifyGroups} 组 → 「${l.trim().slice(0, 60)}」`,
          )
        }
      }
    }
  }
}

/* ────────────────────────────────────────────────────────────────
 * ⑤ **文件行数**：文档里只要写了「`某文件` N 行」，N 就得是真值。
 *
 * 第 9 轮复核打穿点（同类三处）：
 *   - CHANGELOG 写 SKILL.md「入口 93 行」，实测 97；
 *   - CHANGELOG 写「151 行 AGENTS.md」，实测 153；
 *   - CHANGELOG 写 npm pack「1.9 MB / 429 文件」，实测干净树 394 文件 / 1.12 MB。
 * 前两类**能机械算出来**却一直手抄，所以必然过期。
 *
 * 这里只核「行数」—— 它便宜、无副作用、可完全确定。
 * pack 体积故意不核：算它要真跑一次 npm pack（慢且受工作树未跟踪文件影响），
 * 所以规则是「体积不在文档里写死，只链接 docs/MEASUREMENTS.md」。
 * ──────────────────────────────────────────────────────────────── */
const FILE_LINE_PROBLEMS = []
/*
 * 行数解析：**文件读不到就报问题，不许返回 null 静默跳过。**
 *
 * 这条是被自己打穿出来的（v1.3.0 第 10 轮复核的 B 类）：原先 `catch { return null }`，
 * 于是文档里写「`does-not-exist.md` 42 行」时，`real === null` → 不比较 → PASS。
 * 换句话说，**只要点名一个不存在的文件，这条检查就形同不存在**。
 * 这和「读不到输入时保持沉默的检查不是检查」是同一条规矩。
 *
 * 所以这里把「读不到」本身变成一个**问题**返回，而不是 null。
 */
const lineCountOrProblem = (rel) => {
  try {
    return { lines: readFileSync(join(ROOT, rel), 'utf8').replace(/\n$/, '').split('\n').length }
  } catch (e) {
    const reason = e && e.code === 'ENOENT' ? '文件不存在' : String(e && e.message).split('\n')[0]
    return { problem: `文档声称行数的文件 \`${rel}\` 读不到（${reason}）—— 写了行数就必须是真实存在的文件` }
  }
}
// 注意两件事，都踩过：
//   1. `gitLines(['ls-files'])` 返回的是**数组**，不是字符串（我一开始按字符串 split，直接炸）。
//   2. 它不接受无参调用。无参会抛 `Cannot read properties of undefined`，
//      如果外面再包一个 catch 吞掉，这项检查就会**静默变成空转** —— 那正是本闸门要防的病。
//      所以这里不做 try/catch 兜底：枚举不出文件就让 _git.mjs 按它自己的约定退 2。
const trackedForLines = gitLines(['ls-files'])

/*
 * 文件名解析：文档里常写**裸文件名**（`SKILL.md`）而不是全路径
 * （`.agents/skills/pcb-auto/SKILL.md`）。直接 `join(ROOT, 'SKILL.md')` 会读不到，
 * 于是被判成「文件不存在」—— 这是我修上一个洞（null 静默跳过）时立刻引入的**误报**。
 *
 * 所以：先按原样找；找不到就按**文件名**在已跟踪文件里找。
 *   - 恰好 1 个候选 → 用那个全路径；
 *   - 0 个 或 ≥2 个 → 报问题（歧义必须说出来，不能随手挑一个）。
 */
const byBasename = new Map()
for (const f of trackedForLines) {
  const base = f.split('/').pop()
  if (!byBasename.has(base)) byBasename.set(base, [])
  byBasename.get(base).push(f)
}
const resolveDocPath = (rel) => {
  const asIs = String(rel).replace(/^\.\//, '')
  if (existsSync(join(ROOT, asIs))) return { path: asIs }
  const cands = byBasename.get(asIs.split('/').pop()) || []
  if (cands.length === 1) return { path: cands[0] }
  if (cands.length === 0) return { problem: `文档点名的文件 \`${rel}\` 在仓库里找不到（既不按路径、也不按文件名匹配）` }
  return {
    problem: `文档只写了 \`${rel}\`，但仓库里有 ${cands.length} 个同名文件（${cands.slice(0, 3).join('、')}…）—— 指代不明，无法核对行数`,
  }
}

{
  for (const s of SURFACES) {
    const absLine = join(ROOT, s.rel)
    if (!existsSync(absLine)) continue
    for (const l of readFileSync(absLine, 'utf8').split('\n')) {
      // 反引号文件名紧邻「N 行」，两个方向都认：
      //   `SKILL.md` 97 行      → 核 97
      //   153 行 `AGENTS.md`    → 核 153
      //
      // 距离必须**很近**。放宽到 12 时踩过一次误报：AGENTS.md 写
      //   在 `plugin/` 旁边加一个 ~100 行的薄壳，从 `core/ops.mjs` 转发
      // 其中 100 指的是「薄壳」，`core/ops.mjs` 只是同一行里提到的转发来源，
      // 却被判成「ops.mjs 有 100 行，实测 1242 行」。**闸门误报比漏报更快让人关掉它。**
      //
      // 正向允许「实为 / 是 / 有 / ~ / （」这几种间隔（≤4 字符）；
      // 反向只允许空白或「（」「~」—— **不能允许「、」**：
      //   「`SKILL.md` 实为 97 行、`AGENTS.md` 实为 153 行」
      // 里的 `、` 表示换到下一个条目，若允许它，97 会被算到 AGENTS.md 头上（误报）。
      for (const m of l.matchAll(/`([^`]+?\.(?:md|mjs|js|ps1|json))`[^\n]{0,4}?(\d+)\s*行/g)) {
        const rel = m[1]
        const claimed = Number(m[2])
        const res = resolveDocPath(rel)
        if (res.problem) {
          FILE_LINE_PROBLEMS.push(`${s.name}: ${res.problem}`)
          continue
        }
        const r = lineCountOrProblem(res.path)
        if (r.problem) FILE_LINE_PROBLEMS.push(`${s.name}: ${r.problem}`)
        else if (r.lines !== claimed) {
          FILE_LINE_PROBLEMS.push(`${s.name} 写「${rel} 有 ${claimed} 行」，实测 ${r.lines} 行`)
        }
      }
      // 反向：N 行 + 文件名。间隔只许空白/「（」「~」「_」这类，不许列表分隔符。
      for (const m of l.matchAll(/(\d+)\s*行[\s（(~]{0,2}`([^`]+?\.(?:md|mjs|js|ps1|json))`/g)) {
        const claimed = Number(m[1])
        const rel = m[2]
        const res = resolveDocPath(rel)
        if (res.problem) {
          FILE_LINE_PROBLEMS.push(`${s.name}: ${res.problem}`)
          continue
        }
        const r = lineCountOrProblem(res.path)
        if (r.problem) FILE_LINE_PROBLEMS.push(`${s.name}: ${r.problem}`)
        else if (r.lines !== claimed) {
          FILE_LINE_PROBLEMS.push(`${s.name} 写「${rel} 有 ${claimed} 行」，实测 ${r.lines} 行`)
        }
      }
    }
  }
}
// 自证：受跟踪文件枚举为空说明环境坏了，不许当作「全部相符」。
if (trackedForLines.length === 0) {
  env('git ls-files 返回 0 个文件。', '枚举不出文件时「没有不符项」不等于通过 —— 那是没检。')
}

if (blockerProblems.length) {
  results.push({
    ok: false,
    name: '阻断分类（blocker_ids 逐项）',
    why: `与快照不符 ${blockerProblems.length} 项`,
    hints: blockerProblems.slice(0, 8),
    excused: [],
  })
  if (blockerRow) blockerRow.ok = false
} else {
  results.push({ ok: true, name: '阻断分类（blocker_ids 逐项）', why: '一致', hints: [], excused: [] })
}

if (asOfProblems.length) {
  results.push({
    ok: false,
    name: 'as-of 合理性（不许未来时间）',
    why: `${asOfProblems.length} 处`,
    hints: asOfProblems.slice(0, 6),
    excused: [],
  })
} else {
  results.push({ ok: true, name: 'as-of 合理性（不许未来时间）', why: '一致', hints: [], excused: [] })
}

/* ────────────────────────────────────────────────────────────────
 * ⑦ **每条读数必须能说出「测于何时、在哪棵树上」，且 as-of 不早于那棵树**。
 *
 * 真实事故（我在 v1.3.0 里犯过**两次**，两次都通过了当时所有闸门）：
 *   - 证据写「2026-12-06T01:58:56（in `4ea9708` 的干净 worktree 实测）」，
 *     而该提交时刻是 02:01:45 —— 那棵树在 01:58:56 还不存在。
 *   - 更早一次：T6 的 as-of 挂在「写入了入库快照」上，而那份快照的时间戳在 T6 结束之后。
 * 共同点：**数字对、时间错**。而「不许未来时间」只拦「晚于现在」，
 * 拦不住「早于它所声称的那棵树」——后者物理上同样不可能，却完全在「过去」。
 *
 * ## 为什么这一项最终改成「不再解析散文」（第 11/12 轮复核的教训）
 *
 * 前三版的做法都是从**散文里猜**「哪条读数、as-of 是哪个、被测的是哪棵树」。
 * 复核连续三轮在同一个地方打穿它，每次修完正则又被另一个缝打穿：
 *   ① 范围形态 `02:25:05–06+08:00` 整行漏检（我说「修好了」，其实那一行从没被核过）；
 *   ② 同行提到「对照另一个 sha」就把那个 sha 当成被测树 → 误伤；
 *   ③ 斜杠日期 `2026/12/06` 整行**静默蒸发**（既不进「已核」也不进「未核」）。
 *
 * 这不是「正则写得不够好」，是**用启发式从自然语言里认结构化事实**这条路本身错了：
 * 散文是给人读的，任何措辞都可能合法；而闸门需要一个**确定的**事实来源。
 *
 * 所以改成：证据里放一段**机器可读的读数索引**（`## 读数索引` 下的 JSON 代码块），
 * 散文继续给人读，但「哪条读数、测于何时、在哪棵树上」的唯一真源是那段 JSON。
 * 闸门只解析它 —— 不猜、不需要新正则、也不会被新措辞绕过。
 *
 * ## 契约（这些不是风格要求，是闸门断言）
 *
 *   1. `claim.case` 必须与证据里 `| T<n> |` 的行**一一对应**：
 *      多一条（索引里编了个不存在的用例）、少一条（某个用例没申报测量时刻）都红。
 *   2. `asOf` 必须是带时区的 ISO 8601；解析不出 → 红（不再静默跳过）。
 *   3. `commit` 为 null 时必须给 `noCommitReason`（说清为什么这条不锚定提交）；
 *      给了 sha 就必须能解析出提交时刻，否则红（sha 写错或历史被改写）。
 *   4. `asOf >= commitTime(commit)`（容差 2 秒）。
 *
 * 这套做法的好处不只是「更难绕过」，还有：**索引是可枚举的**。
 * 闸门能准确说出「已核 7 条 / 共 7 条」，而不是「大概核了几条、可能漏了哪行」。
 * ──────────────────────────────────────────────────────────────── */
const CLAIM_INDEX_PROBLEMS = []
const CLAIM_INDEX_SKIPPED = []
let CLAIM_INDEX_CHECKED = 0 // 真的核了时间序（commit 非 null）
let CLAIM_INDEX_NO_COMMIT = 0 // commit 为 null，只校验了理由
let CLAIM_INDEX_TOTAL = 0
{
  const shallow = gitIsShallow()
  // 索引放在发布证据里（不是任意 SURFACES）：它是发布声明的一部分。
  const INDEX_FILE = EVIDENCE_REPORT_REL
  const absIdx = join(ROOT, INDEX_FILE)

  const parseIndex = (text) => {
    const fence = '```'
    const at = text.indexOf('## 读数索引')
    if (at < 0) {
      return { problem: '缺少「## 读数索引」节 —— 散文可以随便写，但读数索引是机器可读的唯一真源，不能没有' }
    }
    const open = text.indexOf(fence + 'json', at)
    if (open < 0) return { problem: '「## 读数索引」节里没有 json 代码块' }
    const close = text.indexOf(fence, open + fence.length + 4)
    if (close < 0) return { problem: '读数索引的 json 代码块没有闭合' }
    let parsed
    try {
      parsed = JSON.parse(text.slice(open + fence.length + 4, close))
    } catch (e) {
      return { problem: '读数索引不是合法 JSON：' + String(e && e.message).split('\n')[0] }
    }
    if (!parsed || !Array.isArray(parsed.claims)) return { problem: '读数索引缺 claims 数组' }
    return { claims: parsed.claims, negativeSamples: parsed.negativeSamples, artifacts: parsed.artifacts }
  }

  if (!existsSync(absIdx)) {
    CLAIM_INDEX_PROBLEMS.push(INDEX_FILE + ' 不存在 —— 读不到读数索引')
  } else {
    const text = readFileSync(absIdx, 'utf8')
    const r = parseIndex(text)
    if (r.problem) {
      CLAIM_INDEX_PROBLEMS.push(INDEX_FILE + ': ' + r.problem)
    } else {
      const claims = r.claims

      /*
       * 行扫描必须在**去掉围栏代码块之后**的正文上做。
       * 否则代码块里的示例行（比如给读者看格式的 `| T9 | 示例 |`）会被当成真读数：
       * 实测过「读数索引节里贴一个示例表格」→ 行数对不上 → 假红。
       * **闸门误报比漏报更快让人关掉它**，所以这一步不是优化，是正确性。
       */
      const proseOnly = text
        .split(String.fromCharCode(10))
        .reduce(
          (acc, line) => {
            if (/^\s*```/.test(line)) {
              acc.inFence = !acc.inFence
              return acc
            }
            if (!acc.inFence) acc.lines.push(line)
            return acc
          },
          { inFence: false, lines: [] },
        )
        .lines.join(String.fromCharCode(10))

      /*
       * ── 契约 1：用例集合必须**自包含**：恰好是 T1..Tn，连续、无重复 ──
       *
       * 上一版的做法是「索引里的 case 与证据里 `| T<n> |` 行双向一一对应」。
       * 第 12 轮复核把它打穿了（A-2）：
       *   把行 `| T4 | pass |` 改写成 `| **T4** | |` → 行枚举认不出 T4，
       *   再顺手删掉索引里的 T4 条目 → **双向都看不到 T4，静默通过「已核 6 / 6」**。
       * 一条读数就这么凭空消失了，而且不报。
       *
       * 根因还是同一个：**我让它依赖了散文的行形态**。
       * 修法是让契约不依赖散文 —— 索引自己声明完整用例集，
       * 编号必须从 T1 起连续到 Tn。少一条就是断号，断号就是红，
       * 跟散文怎么写毫无关系。
       *
       * （选连续编号而不是「随便什么 id」，是因为连续性本身就是最强的
       *   「不许偷偷删一条」约束 —— 它不需要跟任何外部列表对账。）
       */
      const num = (s) => {
        const m = /^T(\d+)$/.exec(String(s))
        return m ? Number(m[1]) : null
      }
      const seen = new Map()
      for (const c of claims) {
        const n = num(c && c.case)
        if (n === null) {
          CLAIM_INDEX_PROBLEMS.push(`读数索引里的 case ${JSON.stringify(c && c.case)} 不是 T<n> 形态 —— 无法核对完整性`)
          continue
        }
        if (seen.has(n)) CLAIM_INDEX_PROBLEMS.push(`读数索引里 T${n} 出现了两次 —— 一条读数只能申报一次`)
        seen.set(n, true)
      }
      const nums = [...seen.keys()].sort((a, b) => a - b)
      if (nums.length) {
        if (nums[0] !== 1) CLAIM_INDEX_PROBLEMS.push(`读数索引从 T${nums[0]} 开始，但编号必须从 T1 起 —— 前面的用例被删了？`)
        for (let i = 1; i < nums.length; i++) {
          if (nums[i] !== nums[i - 1] + 1) {
            CLAIM_INDEX_PROBLEMS.push(
              `读数索引断了号：T${nums[i - 1]} 之后直接是 T${nums[i]} —— T${nums[i - 1] + 1} 这条读数没有申报（被删掉了？）`,
            )
          }
        }
      }

      /*
       * ── 契约 1b：证据里表格行的**条数**必须等于索引条目数 ──
       *
       * 这一条只数行、不解析行里的内容 —— 所以它不会把「从散文里猜事实」那个坑请回来。
       * 它防的是另一半：行形态被改写（如 `| T4 |` → `| **T4** | |`）
       * 导致人读的那张表少了一行，而索引里那条读数还在。配合契约 1 的「编号从 T1 连续」：
       *   删索引条目 → 断号，红；
       *   删/改散文行 → 行数对不上，红。
       * 两个方向都不再静默。
       */
      {
        /*
         * 全篇扫（去掉围栏代码块之后）。
         *
         * 注意：读数表**不在**「## 实测读数」节里 —— 它在文档开头、没有小节标题，
         * 「## 实测读数」是后面另一节。所以不能把范围限到那个小节（那样会数到 0 条）。
         * 代码块已由 proseOnly 剥掉，所以给读者看格式的示例行不会假红。
         */
        /*
         * 只数**第一个 `## ` 之前**的行：读数表在文档前言区（没有小节标题）。
         * 这样别的 `##` 小节里出现的 `| T9 |` 示例行不会被误当成读数（那会假红），
         * 而「改写表行」的防护没有丢 —— 改写就发生在前言区那张表上。
         */
        const preamble = (() => {
          const all = proseOnly.split(String.fromCharCode(10))
          const cut = all.findIndex((l) => l.startsWith("## "))
          return (cut < 0 ? all : all.slice(0, cut)).join(String.fromCharCode(10))
        })()
        const proseRows = (preamble.match(/^\|\s*T\d+\s*\|/gm) || []).length
        if (proseRows !== claims.length) {
          CLAIM_INDEX_PROBLEMS.push(
            `证据里表格行有 ` + proseRows + ` 条，读数索引有 ` + claims.length + ` 条 —— 两边必须一样多（少了说明有一行被改写或删掉，多了说明有条读数没申报测量时刻）`,
          )
        }
      }
      /*
       * ── 契约 5：**正文里不许出现时间样 / hash 样的 token**（形状检查，不是语义检查）──
       *
       * ## 先说清这一项**能**保证什么、**不能**保证什么（第 19 轮定稿）
       *
       * **能**：正文里不出现「像时间/像 hash」的 token —— 这类事实只能写在读数索引里，
       *       而索引由契约 1/1b/2/3/4/6/7/7b 结构化核对。这条把「随手在散文里改一个 as-of」
       *       这种最省事的做法堵掉了。
       *
       * **不能**：挡不住「把事实写成不像时间的说法」。例如「比那次提交早 45 秒」
       *       「上个月那版」「时间约三点」—— 形状判据看不见它们。
       *       也挡不住有人刻意在比例词旁边填词来豁免一个时刻（见下）。
       *       **语义层面的核对由 '## 独立复核' 承担**，不由这条正则承担。
       *
       * 为什么要把边界写成这样：这一项在 5 轮复核里被击穿 5 次
       *（行级豁免 → 无条件 token → 邻域窗口 → …），每次修完又出新口子。
       * 结论是「用正则判自然语言」本身不收敛。所以：
       *   - 规则继续收紧到**固定搭配**级别（有明确收益）；
       *   - 但**声明降级为形状检查**，不再宣称它保证语义正确；
       *   - 已实测的边界写进「已知限制」第 6 条。
       * 文档声称的范围与实现一致，比「号称零漏点」更可信。
       *
       *
       * ## 为什么从「带标注就放行」改成「零例外」
       *
       * 上一版的做法是：时间戳 / 小写 hex 只要同行出现「引述」或「不是本版读数」就放行。
       * 复核当场打穿（第 14 轮 A-1）：**贴两个字就能让任意错误的事实通过** ——
       * 同一处「表行写错 as-of」的注入，在上一版是无条件红，加了「引述」两字就绿了。
       * 那是**净削弱**，而且原始事故（`01:58:56` 标一个 02:01:45 才生成的树）
       * 只要缀上「引述」就能被签名。
       *
       * 结论：**只要正文还能承载事实，就一定要有某个东西来判它真假，而那个「判据」本身
       * 就会变成新的后门。** 所以不再判，改成**不让写**：
       *   - 正文出现任何时间样 token（带日期或裸 hh:mm）→ 红；
       *   - 正文出现任何 hash 样 token（小写 hex 7–40，且同时含数字与 a–f 字母）→ 红。
       *
       * 那两类本来就该放进索引的东西怎么办（这正是上一版留豁免的理由）：
       *   - **文件 sha256**（E1 负样本）→ 移进索引的 `negativeSamples` 结构里，
       *     正文只写「见索引 E1」；
       *   - **引述他人证据的时刻** → 那种「不是本版读数」的测量，本质上是**另一条 claim**，
       *     应该进索引（带 source 字段），而不是散在散文里。
       * 两者都能结构化表达，所以「必须写时刻/哈希」从来不是真的需要豁免 ——
       * 只是当时没想到能放进索引。
       *
       * 例外只剩三个，且都不是「事实」而是「不是事实的地方」：
       *   读数索引节（它由契约 1–4 结构化检查）、围栏代码块（示例/命令）、
       *   `| v<n> |` / `| R<n> |` 修订史行（它描述的是历史，本身不是当期读数声明）。
       */
      {
        /*
         * hash 样 token：7–40 位 hex，**大小写不敏感**。
         *
         * 第 15 轮复核打穿了三处，都必须堵：
         *   ① ' + '大写 / 混合大小写' + '：' + '\u0060' + '4EA9708' + '\u0060' + ' / ' + '\u0060' + '4Ea9708' + '\u0060' + ' 完全绕过「小写才管」；
         *   ② **全数字的真实缩写**：本仓库 230 个提交里有 8 个 7 位缩写不含任何 a–f
         *      （『5417953』『3426750』…，占 3.5%）—— 「必须含 a–f」会漏掉这 3.5%；
         *   ③ 反过来，纯十进制计数（『1234567』）和英文词（『defaced』）曾是误伤。
         * 判据：hex 形状，且（含 a–f 字母 或 全数字但**后面不跟单位词**）。
         * 全数字 + 紧跟单位词（个/条/次/块/字节/MB/KiB/%/行/项/处）→ 是计数不是 hash，放行。
         */
        const HEXLIKE = /(?<![0-9A-Za-z])[0-9a-fA-F]{7,40}(?![0-9A-Za-z])/g
        const COUNT_UNIT = /^[\s]*(?:个|条|次|块|字节|MB|KiB|KB|B|%|行|项|处|位|秒|s\b|分钟|轮|例)/
        /*
         * 时间样 token：
         *   - 带日期 20xx-xx-xx[T ]hh:mm
         *   - 裸 hh:mm(:ss)，单位数小时也认（『8:00』）
         *   - 中文时刻（『20点00分』『20点』）
         *   - 12 小时制（『8:00 PM』『下午 3:00』）
         * 第 15 轮复核实测：中文时刻与 12 小时制都能绕过只认 hh:mm 的旧规则。
         */
        /*
         * 第 16 轮复核抓了三个**新误伤**，都是本仓库高频写法：
         *   ① ' + '第 2 点结论' + ' —— 序数被当成中文时刻；
         *   ② ' + '9:16' + ' —— **本项目自己的竖版画幅比**，被 hh:mm 规则命中；
         *   ③ ' + '耗时 2:17' + ' —— m:ss 时长。这条**保留判红**（它确实是一条测量事实，
         *      应写「见索引」或写秒数），但错误提示要说清，别让人以为是 bug。
         * 修法：中文时刻要求带「分/点整/点半」且排除「第 N 点」；画幅比按语境（画幅/比例/aspect 等）豁免。
         */
        const TIMELIKE = /20\d\d[-\/]\d\d[-\/]\d\d[T ]\d\d:\d\d(?::\d\d)?|(?<![0-9])\d{1,2}:\d\d(?::\d\d)?(?![0-9])|(?<!第\s*)\d{1,2}\s*点(?:\s*\d{1,2}\s*分|半|整)?|\d{1,2}:\d\d\s*(?:AM|PM|am|pm|上午|下午)/g
        /*
         * 画幅比豁免 —— **token 级 + 邻域证据**，两层都要满足。
         *
         * 演变史（每一步都是被别人打穿之后才走到下一步）：
         *   v17 前：整行含「输出/比例/画幅」→ 豁免**整行**所有 hh:mm。
         *           旁路：实测句旁写两个字，任意时刻通行。
         *   v17：只豁免**字面量是比例**的 token，无条件。
         *           盲区：'9:16' / '10:16' / '16:10' 本身就是合法分钟值，
         *           于是「实测于 10:16」这种**真时刻**在正文里彻底免检。
         *   v18（本版）：token 必须是比例字面量，**且**它前后 12 字符内出现画幅语境词。
         *           「实测于 10:16」→ 红（无语境）；「出片 10:16 两版」→ 绿。
         *
         * 注意：RATIO 里只有 3 个字面量**真的可能**被 TIMELIKE 命中
         *（'9:16' / '10:16' / '16:10'，分秒都是两位）；
         * 其余（'16:9' / '4:3' / '3:2' / '1:1' / '5:4' / '2:1' / '21:9' / '3:4'）的秒位是一位，
         * \d{1,2}:\d\d 永远匹配不到 —— 它们留在集合里只是**文档性的**，不是保护机制。
         */
        const RATIO = new Set(['9:16', '10:16', '16:10'])
        /*
         * 比例豁免改成**固定搭配**，不用「邻域窗口」。
         *
         * 第 19 轮复核打穿了邻域窗口（第 3 代旁路）：
         *   '出片（竖版）画幅指标如下，实测于 10:16' → PASS（前 12 字里正好有「画幅」）
         *   '实测于 10:16，出片两版'                 → PASS（后 12 字里有「出片」）
         * 也就是说「在时刻旁边写个画幅词」仍然能豁免任意时刻。
         * 行级 → 无条件 token → 邻域 token，是同一个失效模式的第 3 代。
         *
         * 现在只认**紧贴的固定搭配**：语境词必须与比例**直接相邻**（中间只隔空格/冒号）。
         *   '画幅 9:16' / '比例：10:16' / '9:16 竖版' / '出片 10:16 两版' → 绿
         *   '实测于 10:16，出片两版' / '出片（竖版）画幅指标如下，实测于 10:16' → 红
         */
        const ASPECT_ADJACENT_BEFORE = /(?:画幅|比例|宽高比|aspect|竖版|横版|横屏|竖屏|出片|出图|输出|版式|分辨率)\s*[:：]?\s*$/
        const ASPECT_ADJACENT_AFTER = /^\s*(?:画幅|比例|宽高比|aspect|竖版|横版|横屏|竖屏|两版|版式|分辨率)/
        /*
         * 中文「N 点」是不是时刻，取决于**用法**，不能只看字面量。
         * 第 17 轮复核实测：「3 点支撑的治具」「4 点定位」被无条件判红 —— 那是治具/DFM 里的正常工程写法。
         * → 只有下面三种情况才算时刻：
         *   ① 前面紧邻时间介词（于/在/到/从/约/上午/下午/晚上/凌晨）；
         *   ② 后面紧跟 整/半/分；
         *   ③ 后面 6 字内出现时间动作（实测/测/量/跑/开始/结束/完成/上线）。
         */
        /*
         * 时间介词：于/在/到/从/约/上午/下午/晚上/凌晨/清晨/中午/定在/约在。
         *
         * 「是/为」**不能**单独立在介词表里 —— 第 20 轮复核实测它们会误伤序数用法：
         *   这是 3 点结论 / 分为 3 点说明 / 总结为 5 点建议 / 原因是 2 点 / 归纳为 3 点
         * 全都变成红的（r22 基线是绿的）。而「时间为 3 点」这种真时刻写法又确实存在。
         * → 所以「是/为」只在**时间名词 + 是/为**的紧贴语境下才算时刻引导词。
         */
        const CLOCK_PREP_BEFORE = /(?:于|在|到|从|约|定在|约在|上午|下午|晚上|凌晨|清晨|中午)\s*$/
        const CLOCK_NOUN_PREP_BEFORE = /(?:时间|时刻|读数|as-of|asOf|测于|实测)\s*(?:是|为)\s*$/
        /*
         * 工程术语：'N 点' 后面紧跟这些词时，是「N 个点」的意思，不是时刻。
         * 第 19 轮复核指出 '3 点测量法'（三点测量法）、'在 3 点位置打孔'（钟面位置）仍假红。
         */
        const ENG_TERM_AFTER = /^\s*(?:测量法|位置|方向|支撑|定位|校准|标定|采样|接触|焊|固定|夹紧|吸附|检测|间距|阵列|网格|锚点|基准|标记)/
        const CLOCK_AFTER_STRICT = /^\s*(?:整|半|\d{1,2}\s*分)/
        const CLOCK_VERB_AFTER = /^[^。；\n]{0,6}(?:实测|测于|测量|量于|跑|开始|结束|完成|上线)/
        const offenders = []
        let inFence3 = false
        let inIdx = false
        proseOnly.split(String.fromCharCode(10)).forEach((line, li) => {
          const BT3c = String.fromCharCode(96).repeat(3)
          if (new RegExp("^" + String.fromCharCode(92) + "s*" + BT3c).test(line)) {
            inFence3 = !inFence3
            return
          }
          if (inFence3) return
          if (line.startsWith("## ")) {
            inIdx = line.slice(3).trim().startsWith("读数索引")
            return
          }
          if (inIdx) return
          if (/^\|\s*(?:v|R)\d+\s*\|/.test(line)) return

          const times = [...line.matchAll(TIMELIKE)]
            .map((m) => ({
              v: m[0].trim(),
              before: line.slice(Math.max(0, m.index - 12), m.index),
              after: line.slice(m.index + m[0].length),
            }))
            .filter((x) => {
              // ① 画幅比例：token 是比例字面量 **且** 语境词与它**直接相邻**，才豁免
              if (RATIO.has(x.v)) {
                if (ASPECT_ADJACENT_BEFORE.test(x.before) || ASPECT_ADJACENT_AFTER.test(x.after)) return false
                return true // 无紧贴搭配 → 当作时刻
              }
              // ② 中文「N 点」：只有时间用法才算时刻（工程写法「3 点支撑」放行）
              const mPoint = /^(\d{1,2})\s*点$/.exec(x.v)
              if (mPoint) {
                // 先放行**工程术语**：三点测量法 / 在 3 点位置打孔 / 4 点方向 等
                if (ENG_TERM_AFTER.test(x.after)) return false
                if (CLOCK_PREP_BEFORE.test(x.before)) return true
                if (CLOCK_NOUN_PREP_BEFORE.test(x.before)) return true
                if (CLOCK_AFTER_STRICT.test(x.after)) return true
                if (CLOCK_VERB_AFTER.test(x.after)) return true
                return false
              }
              return true
            })
            .map((x) => x.v)
          const hexes = [...line.matchAll(HEXLIKE)]
            .map((m) => ({ s: m[0], after: line.slice(m.index + m[0].length) }))
            .filter((x) => {
              const hasDigit = /[0-9]/.test(x.s)
              const hasAlpha = /[a-fA-F]/.test(x.s)
              // ① 含字母**也**含数字 → 形状就是 hash（4ea9708 / 4EA9708 / 0ee890ce3def）
              if (hasDigit && hasAlpha) return true
              // ② 纯数字 → 可能是全数字的提交缩写（5417953），
              //    除非后面紧跟单位词（「1234567 个」是计数）
              if (hasDigit) return !COUNT_UNIT.test(x.after)
              // ③ 纯字母（无数字）→ 英文词（defaced / beaded），不是 hash
              return false
            })
            .map((x) => x.s)
          if (times.length || hexes.length) {
            const what = []
            if (times.length) what.push("时刻/时长样 token（可能写作 hh:mm 或 m:ss）" + times.slice(0, 2).join("/"))
            if (hexes.length) what.push("hash " + hexes.slice(0, 2).join("/"))
            offenders.push(`正文第 ${li + 1} 行出现${what.join(" 与 ")}：「${line.trim().slice(0, 50)}」`)
          }
        })
        for (const o of offenders) {
          CLAIM_INDEX_PROBLEMS.push(
            o +
              " —— 本版读数的事实（as-of / 被测提交 / 文件哈希 / 引述的时刻）**只许**写在读数索引里；正文改成「见索引 <id>」。零例外：贴「引述」之类的标注不算豁免（那会把标注本身变成后门）",
          )
        }
      }

      /*
       * ── 契约 5b：围栏代码块必须成对 ──
       *
       * 剥代码块的逻辑依赖围栏成对。少一个围栏，后面正文会被当成代码吞掉 ——
       * 那正是「该红的变绿」。实测：表前插未闭合围栏 → 契约 1b 条数对不上，红；
       * 但若刚好在别处闭合，就可能整段消失而不报。所以直接断言围栏数为偶数。
       */
      {
        const BT3b = String.fromCharCode(96).repeat(3)
        const fences = (text.match(new RegExp("^" + String.fromCharCode(92) + "s*" + BT3b, "gm")) || []).length
        if (fences % 2 !== 0) {
          CLAIM_INDEX_PROBLEMS.push(
            `证据的围栏代码块有 ${fences} 个（奇数）—— 有块没闭合，后面的正文会被当成代码吞掉，本项检查范围因此不可靠`,
          )
        }
      }
      /*
       * ── 契约 6：读数索引必须**全文唯一** ──
       *
       * 第 14 轮复核 A-2：索引解析用 `indexOf` 取**第一个**「## 读数索引」，
       * 契约 6 又只数**那一个节内**的 json 块。于是「文末再放一个 ## 读数索引 节、
       * 里面写错的 asOf」→ 完全不受检（实测 PASS「已核 7/7」）。
       * 这正是契约 6 本来要防的「藏第二份真源」，只差一层。
       *
       * → 断言：全文「## 读数索引」标题**恰好 1 个**；
       *   全文含 `"claims"` 的 json 代码块**恰好 1 个**。
       */
      {
        const BT3d = String.fromCharCode(96).repeat(3)
        const headings = (text.match(/^## 读数索引/gm) || []).length
        if (headings !== 1) {
          CLAIM_INDEX_PROBLEMS.push(`全文有 ${headings} 个「## 读数索引」标题，必须恰好 1 个 —— 多出来的那份不会被检查，等于藏了一份不受检的真源`)
        }
        const claimBlocks = (text.match(new RegExp(BT3d + "json[\\s\\S]*?\\" + BT3d, "g")) || []).filter((b) =>
          b.includes(String.fromCharCode(34) + "claims" + String.fromCharCode(34)),
        ).length
        if (claimBlocks !== 1) {
          CLAIM_INDEX_PROBLEMS.push(`全文含 "claims" 的 json 代码块有 ${claimBlocks} 个，必须恰好 1 个 —— 同契约 6`)
        }
      }

      /*
       * ── 契约 7b：`artifacts` 里的哈希必须能现算，且 file 必须存在 ──
       *
       * 第 16 轮复核 A-1：上一版把 8 处产物 sha12 从散文搬进 `artifacts`，
       * 然后**没有任何东西校验它** —— 于是我把 `scripts/preflight.mjs` 的哈希
       * 挂在了 `test/cli-contract.mjs` 名下（值是真值、名字是假名），
       * 读者照 A3 去现算必然对不上。**这正是 negativeSamples 上一轮的位置。**
       *
       * 修法：逐条现算 sha256_12 并与索引比对；`file` 必须存在（存在才能现算，
       * 也就杜绝了「名字与值错配」）；`id` 必须是 A1..An 连续无断号。
       */
      {
        const arts = Array.isArray(r.artifacts) ? r.artifacts : []
        if (!arts.length) {
          CLAIM_INDEX_PROBLEMS.push('读数索引缺 artifacts —— 证据正文里的产物 sha256_12（fabcheck / verify-delivery 等）必须有结构化出处')
        } else {
          const sha12 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 12)
          const ids = arts.map((a) => String(a && a.id)).sort()
          const want = arts.map((_, i) => 'A' + (i + 1))
          if (JSON.stringify(ids) !== JSON.stringify(want)) {
            CLAIM_INDEX_PROBLEMS.push('artifacts 的 id 必须是从 A1 起连续的（现为 ' + ids.join(',') + '）—— 断了号说明有条被删了')
          }
          for (const a of arts) {
            const tag = 'artifacts[' + String(a && a.id) + ']'
            const file = String((a && a.file) || '')
            if (!file) {
              CLAIM_INDEX_PROBLEMS.push(tag + ' 缺 file 字段 —— 名称与哈希错配过一次，必须有可机械解析的文件名')
              continue
            }
            const abs = join(ROOT, file)
            if (!existsSync(abs)) {
              CLAIM_INDEX_PROBLEMS.push(tag + ' 的 file「' + file + '」不存在 —— 无法现算，也就无法核对它的 sha256_12')
              continue
            }
            const got = String((a && a.sha256_12) || '').trim()
            const now = sha12(readFileSync(abs))
            if (got.toLowerCase() !== now) {
              CLAIM_INDEX_PROBLEMS.push(tag + ' 的 sha256_12 与现算不符（' + file + ' 现算 ' + now + '，索引写 ' + got + '）')
            }
          }
        }
      }

      /*
       * ── 契约 7：`negativeSamples` 里的哈希必须能**现算出来** ──
       *
       * 第 15 轮复核 Q2：E1 的文件哈希从散文搬进 JSON 之后，**没有任何契约校验它** ——
       * 把 diskSha256 改成 000000000000 仍 PASS，把整个 negativeSamples 删掉也 PASS，
       * 而证据表照样宣称 E1 pass。那等于「把问题挪了个位置」，不是解决。
       *
       * 修法：三个哈希都现场算。
       *   diskSha256     = sha256(baseline.md + " ")[0..12]   ← 注入的那个空格
       *   manifestSha256 = manifest.json 里 baseline.md 的值 [0..12]
       *   restoredSha256 = sha256(baseline.md)[0..16]         ← 还原后
       * 算不出来的（文件不存在等）记问题，不静默跳过。
       */
      {
        const evDir = join(ROOT, 'docs', 'releases', 'evidence', EVIDENCE_VERSION)
        const baselinePath = join(evDir, 'baseline.md')
        const manifestPath = join(evDir, 'manifest.json')
        const negs = Array.isArray(r.negativeSamples) ? r.negativeSamples : []
        if (!negs.length) {
          CLAIM_INDEX_PROBLEMS.push('读数索引缺 negativeSamples —— 负样本（E1）的哈希必须有结构化出处，否则证据表宣称的 E1 pass 无法核对')
        } else {
          const e1 = negs.find((n) => String(n && n.id) === 'E1')
          if (!e1) {
            CLAIM_INDEX_PROBLEMS.push('negativeSamples 里没有 id=="E1" 的条目 —— 证据表宣称 E1 pass，索引里却没有它的哈希')
          } else {
            const sha = (buf, n) => createHash('sha256').update(buf).digest('hex').slice(0, n)
            let baseBuf = null
            try {
              baseBuf = readFileSync(baselinePath)
            } catch (e) {
              CLAIM_INDEX_PROBLEMS.push('算不出 E1 的哈希：读不到 ' + baselinePath + '（' + String(e && e.code) + '）')
            }
            if (baseBuf) {
              const diskWant = sha(Buffer.concat([baseBuf, Buffer.from(' ')]), 12)
              const restoredWant = sha(baseBuf, 16)
              const gotDisk = String(e1.diskSha256 || '').replace(/…$/, '')
              const gotRestored = String(e1.restoredSha256 || '').replace(/…$/, '')
              if (gotDisk !== diskWant) {
                CLAIM_INDEX_PROBLEMS.push('E1.diskSha256 对不上现算值（注入 1 个空格后应 ' + diskWant + '，索引写 ' + gotDisk + '）')
              }
              if (gotRestored !== restoredWant) {
                CLAIM_INDEX_PROBLEMS.push('E1.restoredSha256 对不上现算值（还原后应 ' + restoredWant + '，索引写 ' + gotRestored + '）')
              }
              let man = null
              try {
                man = JSON.parse(readFileSync(manifestPath, 'utf8'))
              } catch (e) {
                CLAIM_INDEX_PROBLEMS.push('算不出 E1 的 manifestSha256：读不到 manifest.json')
              }
              if (man) {
                const want = String((man.sha256 || {})['baseline.md'] || '').slice(0, 12)
                const got = String(e1.manifestSha256 || '').replace(/…$/, '')
                if (!want) CLAIM_INDEX_PROBLEMS.push('manifest.json 里没有 baseline.md 的 sha256')
                else if (got !== want) {
                  CLAIM_INDEX_PROBLEMS.push('E1.manifestSha256 对不上 manifest（应 ' + want + '，索引写 ' + got + '）')
                }
              }
            }
          }
        }
      }

      // ── 契约 2/3/4：逐条核对 asOf / commit / asOf >= commitTime ──
      for (const c of claims) {
        CLAIM_INDEX_TOTAL++
        const tag = String(c && c.case)
        const isoRe = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/
        if (!c || typeof c.asOf !== 'string' || !isoRe.test(c.asOf)) {
          CLAIM_INDEX_PROBLEMS.push(tag + ': asOf 必须是带时区的 ISO 8601（现为 ' + JSON.stringify(c && c.asOf) + '）—— 认不出的时间形态等于没检查')
          continue
        }
        const ms = Date.parse(c.asOf)
        if (Number.isNaN(ms)) {
          CLAIM_INDEX_PROBLEMS.push(tag + ': asOf ' + c.asOf + ' 解析不出时刻')
          continue
        }
        if (c.commit === null || c.commit === undefined) {
          /*
           * 「不锚定提交」必须有**可核的理由**，不能是一句「x」。
           * 第 12 轮复核实测：`"noCommitReason": "x"` 照样 PASS —— 随手写一个字母
           * 就整条跳过了提交时间核对，这就是免检后门。
           * → 理由必须是以「闭集前缀」开头的一句话（承认只有这四类情况可以不锚定提交），
           *   并且有实质长度。
           */
          const reason = String(c.noCommitReason || '').trim()
          const NO_COMMIT_KINDS = ['worktree', 'snapshot', 'corpus', 'script']
          const kind = NO_COMMIT_KINDS.find((k) => reason.startsWith(k + ':'))
          if (!reason) {
            CLAIM_INDEX_PROBLEMS.push(tag + ': commit 为 null 但没给 noCommitReason —— 「不锚定提交」必须说明理由，否则等于免检')
          } else if (!kind) {
            CLAIM_INDEX_PROBLEMS.push(
              tag + ': noCommitReason 必须以闭集前缀开头（' + NO_COMMIT_KINDS.join(' / ') + '），现为 ' + JSON.stringify(reason.slice(0, 40)) +
                ' —— 只有这四类情况可以不锚定提交，随手一句话不能换来免检',
            )
          } else if (reason.length < 20) {
            CLAIM_INDEX_PROBLEMS.push(tag + ': noCommitReason 太短（' + reason.length + ' 字符）—— 说清「为什么这条不锚定提交」',
            )
          }
          CLAIM_INDEX_NO_COMMIT++
          continue
        }
        if (!/^[0-9a-f]{7,40}$/.test(String(c.commit))) {
          CLAIM_INDEX_PROBLEMS.push(tag + ': commit ' + c.commit + ' 不是合法的 sha')
          continue
        }
        const ct = gitCommitTimeMs(String(c.commit))
        if (ct === null) {
          if (shallow === true) {
            CLAIM_INDEX_SKIPPED.push(tag + ': commit ' + c.commit + '（浅克隆里取不到时刻，本项无法核）')
          } else {
            CLAIM_INDEX_PROBLEMS.push(
              tag + ': 引用了提交 ' + c.commit + '，但 ' +
                (shallow === null ? 'git 查不出它是否存在' : '本仓库里找不到这个提交') +
                ' —— 要么 sha 写错，要么历史被改写',
            )
          }
          continue
        }
        CLAIM_INDEX_CHECKED++
        // 允许 2 秒的时钟/精度误差；再早就是物理上不可能
        if (ms + 2000 < ct) {
          const delta = Math.round((ct - ms) / 1000)
          CLAIM_INDEX_PROBLEMS.push(
            tag + ': asOf ' + c.asOf + ' 早于它声称实测的提交 ' + c.commit +
              '（该提交时刻 ' + new Date(ct).toISOString() + '，早了 ' + delta + 's）—— 那棵树当时还不存在',
          )
        }
      }
    }
  }
}
/* ────────────────────────────────────────────────────────────────
 * ⑥ **手抄的「可机械算出」的计数**：只要写了就得是真值。
 *
 * 第 9 轮复核的结构性意见：证据包里还手抄着几类**机器可算**的数
 * （对抗用例条数、doc-links 链接数、test/ 下改过哪些提交），
 * 每抄一次就有一次漂移机会 —— A-2′（26 vs 28）与 A-3′（245 vs 246）就是这么来的。
 *
 * 根治办法有两条，本闸门两条都用：
 *   1) 证据里**不写死**这类数（改为「以复跑输出为准」）—— 见 test-report 的 T2 与披露节；
 *   2) 万一还是写了，这里负责核对。
 *
 * 本项能算的只有「对抗用例条数」：它是源码里 `expect: 'red'|'green'` 的字面量数量。
 * doc-links 的链接数需要跑一遍 gate，太慢，所以那条走「不写死」。
 * ──────────────────────────────────────────────────────────────── */
const MANUAL_COUNT_PROBLEMS = []
const advSrc = (() => {
  try {
    return readFileSync(join(ROOT, 'test', 'numbers-consistency-adversarial.mjs'), 'utf8')
  } catch {
    return null
  }
})()
if (advSrc) {
  const redCount = (advSrc.match(/expect: 'red'/g) || []).length
  const greenCount = (advSrc.match(/expect: 'green'/g) || []).length
  const totalCases = redCount + greenCount
  for (const s of SURFACES) {
    const absC = join(ROOT, s.rel)
    if (!existsSync(absC)) continue
    for (const l of readFileSync(absC, 'utf8').split('\n')) {
      // 只认「N 例」「N 个 case」「N case」这类明确的用例计数
      // 注意：这里**不能**在中文后加 \\\b\。\例\ 在 JS 正则里算词字符，
      // 而中文标点不属于词字符，\\b\ 会在「26 例：」这种写法上失败 —— 实测过，
      // 加了 \\\b\ 之后这条检查**一条都匹配不到**，也就是静默空转。
      for (const m of l.matchAll(/(\d+)\s*(?:例|个\s*case|case)(?![\d])/g)) {
        const claimed = Number(m[1])
        // 只对「看起来在说对抗套件」的行生效，避免误伤无关计数
        if (!/对抗|注入|用例|攻击/.test(l)) continue
        if (Number.isFinite(claimed) && claimed !== totalCases) {
          MANUAL_COUNT_PROBLEMS.push(
            `${s.name} 写「${claimed} 例」，对抗套件实际 ${totalCases} 例（红 ${redCount} / 绿 ${greenCount}）→ 「${l.trim().slice(0, 60)}」`,
          )
        }
      }
    }
  }
}

if (CLAIM_INDEX_PROBLEMS.length) {
  results.push({
    ok: false,
    name: '读数索引：as-of 不早于它声称的那棵树',
    why: `${CLAIM_INDEX_PROBLEMS.length} 处不符（共申报 ${CLAIM_INDEX_TOTAL} 条）`,
    hints: CLAIM_INDEX_PROBLEMS.slice(0, 6),
    excused: [],
    notes: CLAIM_INDEX_SKIPPED,
  })
} else if (CLAIM_INDEX_SKIPPED.length) {
  // **没法核 ≠ 核过了**：必须把「有几条没核到」打在输出里，否则读者会以为全核了。
  results.push({
    ok: true,
    name: '读数索引：as-of 不早于它声称的那棵树',
    why: `时间序已核 ${CLAIM_INDEX_CHECKED} 条 / 无提交依据 ${CLAIM_INDEX_NO_COMMIT} 条 / **未核** ${CLAIM_INDEX_SKIPPED.length} 条（浅克隆取不到提交时刻，不当作通过）/ 共 ${CLAIM_INDEX_TOTAL} 条 —— 已核+无依据+未核 = 总数`,
    hints: [],
    excused: [],
    notes: CLAIM_INDEX_SKIPPED,
  })
} else {
  // PASS 时也要报「核了几条」——否则「核了 0 条」和「全都通过」在输出里长得一样。
  results.push({
    ok: true,
    name: '读数索引：as-of 不早于它声称的那棵树',
    why: `时间序已核 ${CLAIM_INDEX_CHECKED} 条 / 无提交依据 ${CLAIM_INDEX_NO_COMMIT} 条（理由已按闭集校验）/ 共 ${CLAIM_INDEX_TOTAL} 条，全部成立`,
    hints: [],
    excused: [],
  })
}

if (MANUAL_COUNT_PROBLEMS.length) {
  results.push({
    ok: false,
    name: '手抄计数（对抗用例条数）',
    why: `${MANUAL_COUNT_PROBLEMS.length} 处与套件实际条数不符`,
    hints: MANUAL_COUNT_PROBLEMS.slice(0, 6),
    excused: [],
  })
} else {
  results.push({ ok: true, name: '手抄计数（对抗用例条数）', why: '一致', hints: [], excused: [] })
}

if (FILE_LINE_PROBLEMS.length) {
  results.push({
    ok: false,
    name: '文件行数（写了就得是真值）',
    why: `${FILE_LINE_PROBLEMS.length} 处与实测行数不符`,
    hints: FILE_LINE_PROBLEMS.slice(0, 6),
    excused: [],
  })
} else {
  results.push({ ok: true, name: '文件行数（写了就得是真值）', why: '一致', hints: [], excused: [] })
}

if (negProblems.length) {
  results.push({
    ok: false,
    name: '否定语境（结论被说反）',
    why: `${negProblems.length} 处把结论写成相反的意思`,
    hints: negProblems.slice(0, 6),
    excused: [],
  })
} else {
  results.push({ ok: true, name: '否定语境（结论被说反）', why: '一致', hints: [], excused: [] })
}

if (gateCountProblems.length) {
  results.push({
    ok: false,
    name: '闸门条数（必须等于 package.json 的 scripts.test 段数）',
    why: `${gateCountProblems.length} 处与实测 ${actualGateCount} 不符`,
    hints: gateCountProblems.slice(0, 6),
    excused: [],
  })
} else {
  results.push({
    ok: true,
    name: '闸门条数（必须等于 package.json 的 scripts.test 段数）',
    why: actualGateCount ? `一致（${actualGateCount}，源：${gateCountSource}）` : '跳过（读不到 package.json）',
    hints: [],
    excused: [],
  })
}

const bad = results.filter((r) => !r.ok)
const line = '─'.repeat(66)
process.stdout.write(`\n${line}\n  NUMBERS-CONSISTENCY · 权威源 out/_probe/fab-census.json\n${line}\n`)
process.stdout.write(
  `  快照：${dirs} 目录 / ${fabOk} 可下单（${okPct} %）/ ${blocked} 有阻断（${blkPct} %）\n` +
    `        fabcheck=${sha12}  measured_at=${asOf}\n\n`,
)
for (const r of results) {
  process.stdout.write(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}\n`)
  // **`why` 在 PASS 时也要打**（只要不是「一致」）。
  // 这条是被自己的闸门教训出来的：新加的「as-of 晚于所声称的提交」在浅克隆上
  // 只能核一部分，`why` 写「另有 3 条未核」，但旧打印逻辑只在 FAIL 时打 why ——
  // 于是输出只有一个光秃秃的 PASS，读者完全看不出它有 3 条根本没核。
  // **「没法核」必须出现在输出里，否则它和「核过了」长得一模一样。**
  if (r.why && r.why !== '一致') process.stdout.write(`        ${r.why}\n`)
  if (r.excused && r.excused.length) {
    process.stdout.write(`        （放行 ${r.excused.length} 行历史语句 —— 已显式声明为「记录过去」）\n`)
  }
  if (r.notes && r.notes.length) {
    for (const n of r.notes.slice(0, 4)) process.stdout.write(`        ⚠ ${n}\n`)
    if (r.notes.length > 4) process.stdout.write(`        ⚠ … 另有 ${r.notes.length - 4} 条同样的未核项\n`)
  }
  if (!r.ok) {
    for (const h of r.hints.slice(0, 4)) process.stdout.write(`        → ${h}\n`)
  }
}
process.stdout.write(`\n${line}\n`)

if (bad.length) {
  process.stdout.write(
    `  NUMBERS-CONSISTENCY=FAIL  ${bad.length} / ${results.length} 个入口与快照不一致\n` +
      `  这不是「数字算错了」，是「有入口过期了或自相矛盾」—— 同一事实在多点各存一份必然漂。\n` +
      `  修法：权威值只从 docs/MEASUREMENTS.md 取，带上同一个 as-of；旧值要写就标「已过期」。\n${line}\n\n`,
  )

  /*
   * ── 最常见的假红：快照被某次 census / verify 重写过了 ────────────
   *
   * `out/_probe/fab-census.json` **是入库文件**，它就是「已发布的那一次测量」。
   * 而 `census` 与不带 `-SkipCensus` 的 `verify-delivery.ps1` 都会**重写**它。
   * 于是语料一变（凌晨的 overnight 构建循环每跑完一轮就涨几个目录），
   * 快照变成新的一次测量，而文档里记的是上一次 —— 三个闸门一起红，
   * 看起来像「文档全错了」，实际只是「锚点被换掉了」。
   *
   * 实测（2026-12-07 本机）：语料 237 → 243 个目录，该闸门从 PASS 变 FAIL；
   * `git checkout -- out/_probe/fab-census.json` 之后立刻回到 PASS。
   */
  let snapDirty = false
  // 走 `_git.mjs` 的 gitProbe：git 跑不起来时它会 `exit 2`（环境问题），
  // 而不是让本闸门崩成 1 —— 那会把「没装 git」说成「文档有错」。
  const st = gitProbe(['status', '--porcelain', '--', 'out/_probe/fab-census.json'])
  snapDirty = st.ok && String(st.out || '').trim() !== ''
  if (snapDirty) {
    process.stdout.write(
      `  ⚠ 注意：out/_probe/fab-census.json 与 HEAD 不一致 —— 它刚被某次 census / verify 重写过。\n` +
        `  这份文件是**已发布的冻结测量**，不是随手可变的缓存。现在闸门是拿「新测量」去比「旧文档」，\n` +
        `  所以这很可能是假红。判定之前先还原它：\n` +
        `      git checkout -- out/_probe/fab-census.json\n` +
        `  真要发布新读数，就是「重写文档 + 连快照一起提交」，而不是只让快照漂着。\n\n`,
    )
  }
  process.exit(1)
}

process.stdout.write(
  `  NUMBERS-CONSISTENCY=PASS  ${results.length} 个入口的数字 / 占比 / as-of / fabcheck 全部同源（分母=${dirs}）\n${line}\n\n`,
)
process.exit(0)
