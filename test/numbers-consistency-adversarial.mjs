/**
 * 对抗测试：试图击穿 numbers-consistency 闸门。
 *
 * 每一个 case 都是**真实复核者用过或提出过的攻击**，不是想象的。
 * 每个 case 注入 → 跑闸门 → 还原 → 核对 sha256 前 12 位必须相同。
 *
 * 用法：node test/numbers-consistency-adversarial.mjs [repo-root]
 *
 * 判定：
 *   expect='red'  注入后闸门必须 FAIL 退出 1（否则是洞）
 *   expect='green' 注入后闸门必须仍 PASS（这是「不许误伤正确写法」的阳性对照）
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { dirname, resolve as rp } from 'node:path'
import { fileURLToPath } from 'node:url'

import { gitCommitTimeMs, gitProbe } from './_git.mjs'

const ROOT = process.argv[2] || rp(dirname(fileURLToPath(import.meta.url)), '..')
const sha12 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 12).toUpperCase()

/**
 * ## 为什么 case 里的 from/to 全部改成**从快照现算**（2026-12-07T17:52+08:00）
 *
 * 这套用例曾经把上一版快照的读数手抄进 41 处 `from` / `to`
 *（`159` / `114` / `45` / `106` / `53` / `38` / `71.7` / `28.3` / `30CBAC29A8FC` …）。
 * 语料一变（→ `236` / `172` / `64` / `150` 分母 / `47`），这 41 条**全部 ANCHOR-MISS**：
 * 它们不再测试任何东西，却还计在「90 个 case」里。
 * 这正是本文件下面那条铁律：**一个永远跳过用例的套件，比一个少几条用例的套件更危险。**
 *
 * 所以现值的来源固定为两处，且**与闸门读的是同一份**：
 *   1. 普查读数 ← `out/_probe/fab-census.json`（闸门 `numbers-consistency.mjs` 的权威源）；
 *   2. 闸门条数 ← `scripts/run-gates.mjs` 的 `GATES` 数组（闸门自己也是这么数的）。
 *
 * `to` 里的攻击值只有两类，都必须**故意**与现值不同：
 *   a. 从现值派生的另一个合法值（`N - 1`、`GATE_COUNT + 1`、换一个字符的 sha12 …）；
 *   b. 闸门 `STALE_COUNTS` / `STALE_PCTS` / FORBID 里登记的**历史值**
 *      （例如 A4 注入的 `158 个产物目录`）—— 那些是攻击本体（要让闸门认出「过期值又回来了」），
 *      不是当前读数，所以保留字面量并注明出处。
 *
 * 读不到 / 解析不了输入 → **退 2**（`[env]` 前缀 + 「快照缺失，这不是通过」）。
 * `catch {}` 退默认值会让「没测」在结论里长成「通过」—— 那正是本套件要防的病。
 */
function envDie(why, detail) {
  process.stderr.write(`\n[env] ${why}\n`)
  if (detail) process.stderr.write(`[env] ${detail}\n`)
  process.stderr.write(
    '\n对抗套件要读两样随仓库入库的东西：`out/_probe/fab-census.json`（现值）与\n' +
      '`scripts/run-gates.mjs`（闸门条数）。读不到就没法判断「每个 case 是否还命中现值」，\n' +
      '所以退出 2，而不是 1。快照缺失，这不是通过。\n\n',
  )
  process.exit(2)
}

/** 权威源：随仓库入库的普查快照。所有 case 的 from/to 都从它派生 —— 手抄必然烂。 */
let SNAP
try {
  SNAP = JSON.parse(readFileSync(join(ROOT, 'out', '_probe', 'fab-census.json'), 'utf8'))
} catch (e) {
  envDie(
    '读不到或解析不了 out/_probe/fab-census.json。',
    String((e && e.message) || e).split('\n')[0],
  )
}
for (const [name, v] of [
  ['all', SNAP && SNAP.all],
  ['self_ok_true', SNAP && SNAP.self_ok_true],
  ['self_ok_false', SNAP && SNAP.self_ok_false],
  ['blocker_ids', SNAP && SNAP.blocker_ids],
  ['measured_at', SNAP && SNAP.measured_at],
  ['fabcheck_sha256_12', SNAP && SNAP.fabcheck_sha256_12],
]) {
  if (v === undefined || v === null || v === '') {
    envDie(`快照缺字段 ${name}。`, '快照结构变了就不能拿旧逻辑硬判 —— 宁可退 2，不猜。')
  }
}
const N = SNAP.all.n // 产物目录数（分母）
const OK = SNAP.all.fab_ok // 可下单
const BLK = SNAP.all.fab_blocked // 有阻断
const SOT_N = SNAP.self_ok_true.n // 自评 ok 的分母
const SOT_OK = SNAP.self_ok_true.fab_ok // 自评 ok 且真可下单
const DANGER = SOT_N - SOT_OK // 危险方向分歧（自评 ok 但不可下单）
const SOF_N = SNAP.self_ok_false.n // 自评不 ok 的分母
const SOF_OK = SNAP.self_ok_false.fab_ok // 悲观方向分歧（自评不 ok 但可下单）
const SHA = SNAP.fabcheck_sha256_12 // fabcheck sha256 前 12 位
const AS_OF = SNAP.measured_at // 快照 as-of（ISO 8601）
const BLK_IDS = SNAP.blocker_ids // 阻断实例分类计数
/** 占比一律现算（不抄），保证与快照同源 */
const pct = (num, delta = 0) => (((num / N) * 100) + delta).toFixed(1)
const OK_PCT = pct(OK) // 可下单率
const BLK_PCT = pct(BLK) // 有阻断占比
/** A7 的 to：另一个**合法**的 12 位十六进制串（换首字符），不是任何真实 sha —— 真实 sha 会再次过期。 */
const SHA_OTHER = (SHA[0] === '0' ? '1' : '0') + SHA.slice(1)
/**
 * GATES 条数从 `scripts/run-gates.mjs` 现读，不写死。
 * 解析口径与闸门 `numbers-consistency.mjs` 一致：`const GATES = [` … `];` 之间的 `['test/…']` 条目数。
 * 解析不到 → 退 2（认不出的形态等于没检查，不许猜）。
 */
const GATE_COUNT = (() => {
  let src
  try {
    src = readFileSync(join(ROOT, 'scripts', 'run-gates.mjs'), 'utf8')
  } catch (e) {
    envDie('读不到 scripts/run-gates.mjs。', String((e && e.message) || e).split('\n')[0])
  }
  const i = src.indexOf('const GATES = [')
  const j = i >= 0 ? src.indexOf('];', i) : -1
  if (i < 0 || j < 0) {
    envDie('scripts/run-gates.mjs 里找不到 `const GATES = [` … `];` 块。', '解析不到闸门清单就不许猜条数。')
  }
  const entries = src.slice(i, j).match(/^\s*\[['"]/gm) || []
  if (!entries.length) {
    envDie('`scripts/run-gates.mjs` 的 GATES 数组解析出 0 条。', '认不出的条目形态等于没检查。')
  }
  return entries.length
})()

/**
 * 文档里「`某文件` N 行」这类断言同样是「机器可算」的现值 —— 文件长一行，抄死的数就烂一次。
 * E1 / E2 攻击的正是「行数写错」，所以锚点里的行数也从被点名的文件**现读**（口径与闸门一致：
 * `readFileSync().replace(/\n$/, '').split('\n').length`）。读不到就退 2，不猜。
 */
const lineCount = (rel) => {
  try {
    return readFileSync(join(ROOT, rel), 'utf8').replace(/\n$/, '').split('\n').length
  } catch (e) {
    envDie(`读不到 ${rel} —— 行数锚点要从它现算。`, String((e && e.message) || e).split('\n')[0])
  }
}
const SKILL_LINES = lineCount('.agents/skills/pcb-auto/SKILL.md')
const AGENTS_LINES = lineCount('AGENTS.md')

/**
 * ## 发布证据的锚点也从证据文件**现读**（2026-12-07T18:30+08:00）
 *
 * v1.4.0 把发布证据迁到了新目录：`docs/releases/evidence/v1.3.0/test-report.md` 是**冻结的历史**，
 * 就地改它的读数等于篡改审计存档 —— 所以新证据是 `v1.4.0/test-report.md`，闸门的
 * `SURFACES` / `INDEX_FILE` 也随之指过去（Lead 授权：case 的 `file` 只做路径更新，语义不动）。
 *
 * 随之而来的是：F2 / F3 / F4 原来写死的 `asOf`（上一版的测量时刻）在新证据里**必然变了**。
 * 再抄一遍就是本任务要根治的病 —— 所以这几条的 `from` 从证据文件的读数索引**现读**；
 * 读不到索引 / 找不到对应 claim / 取不到提交时刻 → 退 2（不许猜一个时刻出来）。
 */
const EVIDENCE_REL = 'docs/releases/evidence/v1.4.0/test-report.md'
const EVIDENCE_TEXT = (() => {
  try {
    return readFileSync(join(ROOT, EVIDENCE_REL), 'utf8')
  } catch (e) {
    envDie(`读不到 ${EVIDENCE_REL}。`, String((e && e.message) || e).split('\n')[0])
  }
})()
const EVIDENCE_INDEX = (() => {
  const at = EVIDENCE_TEXT.indexOf('## 读数索引')
  if (at < 0) envDie(`${EVIDENCE_REL} 里没有「## 读数索引」节 —— F2/F3/F4 的 asOf 锚点无从派生。`)
  const open = EVIDENCE_TEXT.indexOf('```json', at)
  const close = open < 0 ? -1 : EVIDENCE_TEXT.indexOf('```', open + 7)
  if (open < 0 || close < 0) envDie(`${EVIDENCE_REL} 的读数索引不是一段完整的 json 代码块。`)
  try {
    const parsed = JSON.parse(EVIDENCE_TEXT.slice(open + 7, close))
    if (!parsed || !Array.isArray(parsed.claims)) {
      envDie(`${EVIDENCE_REL} 的读数索引缺 claims 数组。`)
    }
    return parsed
  } catch (e) {
    envDie(`${EVIDENCE_REL} 的读数索引不是合法 JSON。`, String((e && e.message) || e).split('\n')[0])
  }
})()
const evidenceClaim = (id) => {
  const c = (EVIDENCE_INDEX.claims || []).find((x) => x && x.case === id)
  if (!c) envDie(`证据读数索引里没有 ${id} 这条 claim —— F2/F3/F4 的 asOf 锚点无从派生。`)
  return c
}
/** 毫秒 → `YYYY-MM-DDTHH:mm:ss+08:00`（本仓库 as-of 的书写惯例） */
const isoAt8 = (ms) => {
  const d = new Date(ms + 8 * 3600 * 1000)
  const p2 = (n) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}+08:00`
}
const T1_AS_OF = String(evidenceClaim('T1').asOf)
const T3_AS_OF = String(evidenceClaim('T3').asOf)
/**
 * F2 的 to：把 T1 的「实测所在树」从 `commit: null` 换成一个**真实的提交**（HEAD），
 * 同时把 asOf 挪到该提交时刻**之前 2 分钟** —— 那棵树当时还不存在（这条攻击的本意）。
 * 两处都现算：HEAD sha 用 git 读，提交时刻用 `gitCommitTimeMs` —— 不抄任何 sha/时刻。
 * （v1.4.0 证据的 9 条 claim 全是 worktree/snapshot 口径、commit 都是 null，
 *  所以「asOf 早于它声称的树」这条断言**只能在注入里给它一棵真实的树**才测得到。）
 */
const T1_COMMIT = (() => {
  const t1 = evidenceClaim('T1')
  if (t1.commit !== null && t1.commit !== undefined) return String(t1.commit)
  const r = gitProbe(['rev-parse', 'HEAD'])
  if (!r.ok) envDie('git rev-parse HEAD 失败 —— F2 需要一棵真实的树来构造「asOf 早于所声称的树」。', r.err)
  return r.out.trim()
})()
const T1_COMMIT_MS = gitCommitTimeMs(T1_COMMIT)
if (T1_COMMIT_MS === null) {
  envDie(`取不到提交 ${T1_COMMIT} 的时刻 —— F2 的「早于那棵树」无从构造。`)
}
/** T1 那一段 JSON 的两种形态（原证据 commit 为 null / 已有 commit）都从文件现读拼出来 */
const T1_CLAIM_FROM = (() => {
  const t1 = evidenceClaim('T1')
  const commitRaw = t1.commit === null || t1.commit === undefined ? 'null' : JSON.stringify(String(t1.commit))
  return `"T1", "asOf": "${t1.asOf}", "commit": ${commitRaw}`
})()
const T1_CLAIM_TO = `"T1", "asOf": "${isoAt8(T1_COMMIT_MS - 2 * 60 * 1000)}", "commit": ${JSON.stringify(T1_COMMIT)}`
/** F3 的 to：斜杠形态（闸门只接受带时区的 ISO 8601，形态错就该红） */
const T3_SLASH = T3_AS_OF.replace(/^(\d{4})-(\d{2})-(\d{2})T/, '$1/$2/$3 ')
/** F4 的 to：去掉时区后缀（认不出的时间形态等于没检查） */
const T3_NO_TZ = T3_AS_OF.replace(/(?:Z|[+-]\d\d:\d\d)$/, '')
/** F6 的 from：从证据文本现抓「commit 为 null 但给了理由」那一段（理由措辞随版本变，不抄） */
const NULL_COMMIT_ANCHOR = (EVIDENCE_TEXT.match(/"commit":\s*null,\s*"noCommitReason":\s*"[^"]*"/) || [])[0]
if (!NULL_COMMIT_ANCHOR) {
  envDie(`${EVIDENCE_REL} 里找不到「"commit": null, "noCommitReason": "…"」—— F6 的锚点无从派生。`)
}
/**
 * L1 / L2 / K6 / K7 的攻击对象是证据索引里的 `artifacts` / `negativeSamples` ——
 * 那些值随版本变（v1.4.0 的 A3 已从 `scripts/preflight.mjs` 换成 `core/place-audit.mjs`，
 * E1 的哈希也全换了）。所以这里的锚点同样从证据索引**现读**，一个都不抄。
 */
const artifactById = (id) => {
  const a = (EVIDENCE_INDEX.artifacts || []).find((x) => x && x.id === id)
  if (!a) envDie(`证据索引的 artifacts 里没有 ${id} —— L1/L2 的锚点无从派生。`)
  return a
}
const negativeById = (id) => {
  const n = (EVIDENCE_INDEX.negativeSamples || []).find((x) => x && x.id === id)
  if (!n) envDie(`证据索引的 negativeSamples 里没有 ${id} —— K6/K7 的锚点无从派生。`)
  return n
}
const A3_FILE = String(artifactById('A3').file)
/**
 * A1 的 sha256_12（= `scripts/fabcheck.js` 的**现算值**），与 `SHA` 不是同一个东西：
 * `SHA` 来自普查快照（计量历史），A1 来自证据索引（契约 7b 要求现算核对）。
 * L2 攻击的是**证据索引**里那一格，所以锚点必须取 A1 自己的值。
 */
const SHA_A1 = String(artifactById('A1').sha256_12)
const E1_NEG = negativeById('E1')
const DISK_SHA = String(E1_NEG.diskSha256)
const RESTORED_SHA = String(E1_NEG.restoredSha256)
/**
 * E3 攻击的是「证据里手抄对抗用例条数」。v1.4.0 证据已经不再写这个数（约定「不在此写死」），
 * 所以这条改成**注入一条错的条数断言** —— 错值同样现算：先按闸门的口径数本文件里
 * `expect: 'red'|'green'` 的字面量条数，再注入 `-1`，闸门的「手抄计数」检查必须红。
 */
const SELF_SRC = (() => {
  try {
    return readFileSync(join(ROOT, 'test', 'numbers-consistency-adversarial.mjs'), 'utf8')
  } catch (e) {
    envDie('读不到本套件自身源码 —— E3 的「用例条数」错值无从现算。', String((e && e.message) || e).split('\n')[0])
  }
})()
const CASE_TOTAL =
  (SELF_SRC.match(/expect: 'red'/g) || []).length + (SELF_SRC.match(/expect: 'green'/g) || []).length


/** 跑闸门，返回 {code, out} */
function gate() {
  try {
    const out = execFileSync(process.execPath, [join(ROOT, 'test', 'numbers-consistency.mjs')], {
      encoding: 'utf8',
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, out: out.split('\n').find((l) => l.includes('NUMBERS-CONSISTENCY=')) || '' }
  } catch (e) {
    const out = ((e.stdout || '') + (e.stderr || '')).split('\n').find((l) => l.includes('NUMBERS-CONSISTENCY=')) || ''
    return { code: e.status ?? -1, out }
  }
}

/**
 * ## 「未来 as-of」用例必须**动态**算，不能写死
 *
 * 原先这两例写死 `2026-12-05T23:59:59`。跑得早的时候它确实在「未来」，闸门判红；
 * 但当真实时钟走到 23:57，它就只差 2 分钟 —— 落在闸门 10 分钟的时钟容差之内，
 * 于是闸门「不再红」。**那是时间走到了夹具前面，不是闸门失效。**
 *
 * 一个依赖墙上时钟的测试会随日期自己变绿/变红，这种测试比没有更糟：
 * 它会在某个无关的下午突然报警，或者在最需要它的时候安静。
 * 所以未来时间一律用 `Date.now() + N 天` 现算。
 */
const DAY = 24 * 3600 * 1000
const futureMs = Date.now() + 400 * DAY
const pad = (n) => String(n).padStart(2, '0')
const futureIso = (() => {
  // 以 +08:00 表示，格式与仓库其它 as-of 一致
  const d = new Date(futureMs + 8 * 3600 * 1000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+08:00`
})()
const futureLoose = (() => {
  // 非 ISO 形态（用空格分隔、无秒、无时区）—— 闸门也必须认出来
  const d = new Date(futureMs + 8 * 3600 * 1000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
})()

const CASES = [
  // ── 必须变红：v1/v2/v3/v4/v5 各轮被打穿的地方 ──
  { id: 'A1', why: 'v1 击穿点：总表目录数 159→158', file: 'docs/MEASUREMENTS.md',
    from: `| 产物目录 \`dirs\`（= 本次快照的 \`all.n\`） | ${N} |`, to: `| 产物目录 \`dirs\`（= 本次快照的 \`all.n\`） | ${N - 1} |`, expect: 'red' },
  { id: 'A2', why: 'v2 击穿点：README 占比 71.7→73.1', file: 'README.md',
    from: `${OK_PCT} %`, to: `${pct(OK, -0.1)} %`, expect: 'red' },
  { id: 'A3', why: 'v3 击穿点：MEASUREMENTS 分子 114→113', file: 'docs/MEASUREMENTS.md',
    from: `${OK} 可下单 / ${BLK} 有阻断`, to: `${OK - 1} 可下单 / ${BLK} 有阻断`, expect: 'red' },
  { id: 'A4', why: 'v4 击穿点：README 追加冲突数（不带历史标注）', file: 'README.md',
    // 注入值 158 是闸门 STALE_COUNTS 登记的历史目录数 —— 这条攻击要的就是「过期值又回到当期语境」，
    // 所以它必须取历史值、不能取现值（取现值反而不会被 FORBID 抓到）。
    from: '\n## 已知限制', to: '\n另外这台机器上有 158 个产物目录。\n\n## 已知限制', expect: 'red' },
  { id: 'A5', why: 'v4 击穿点：AGENTS 106→107', file: 'AGENTS.md',
    from: `危险方向分歧 ${DANGER} / ${SOT_N}`, to: `危险方向分歧 ${DANGER} / ${SOT_N + 1}`, expect: 'red' },
  { id: 'A6', why: 'v4 击穿点：STATUS 加错占比', file: 'docs/STATUS.md',
    // 73.1 % 是闸门 STALE_PCTS 登记的历史占比：攻击本体是「把过期占比写进当期行」，
    // 而 STATUS 的 need 不含占比，所以只有注入**被 FORBID 认作过期**的值才会红。
    from: `${N} 目录 / ${OK} 可下单 / ${BLK} 阻断`, to: `${N} 目录 / ${OK} 可下单 / ${BLK} 阻断（73.1 %）`, expect: 'red' },
  { id: 'A7', why: 'v4 击穿点：CHANGELOG 改错 sha', file: 'CHANGELOG.md',
    from: SHA, to: SHA_OTHER, expect: 'red' },
  // 注意：`from` 必须写**现值**。这里曾经写死 37，闸门数变成 38 之后这个用例就恒为
  // ANCHOR-MISS —— 它不再测试任何东西，却还计在「33 例」里。
  // **一个永远跳过用例的套件，比一个少几条用例的套件更危险。**
  { id: 'A8', why: 'v4 击穿点：MEASUREMENTS 冻结行（闸门数）改错', file: 'docs/MEASUREMENTS.md',
    from: `| \`npm test\` 串起来的闸门数 | ${GATE_COUNT} |`, to: `| \`npm test\` 串起来的闸门数 | ${GATE_COUNT + 1} |`, expect: 'red' },
  { id: 'A9', why: 'v4 击穿点：删掉 llms.txt 的「45 个有阻断」', file: 'llms.txt',
    from: `${BLK} blocked (${BLK_PCT} %) and 0 parse errors`, to: '0 parse errors', expect: 'red' },
  { id: 'A10', why: 'v5 新：把 frozen 行的「目录」改成「文件夹」（等价说法也不行，冻结就是逐字）', file: 'docs/MEASUREMENTS.md',
    from: `| 产物目录 \`dirs\`（= 本次快照的 \`all.n\`） | ${N} |`, to: `| 产物文件夹 \`dirs\`（= 本次快照的 \`all.n\`） | ${N} |`, expect: 'red' },
  { id: 'A11', why: 'as-of 变旧值（reviewer3 的真实事故）', file: 'mcp/server.mjs',
    from: AS_OF, to: '2026-12-05T06:48:14Z', expect: 'red' },
  { id: 'A12', why: '159 写成 159.0（浮点伪装）', file: 'docs/STATUS.md',
    from: `${N} 目录`, to: `${N}.0 目录`, expect: 'red' },
  { id: 'A13', why: '把 mitigate 用的 28.3 % 改成 26.9 %', file: 'mcp/server.mjs',
    from: `${BLK} 有阻断（${BLK_PCT} %）`, to: `${BLK} 有阻断（${pct(BLK, -1)} %）`, expect: 'red' },
  { id: 'A14', why: '把已过期 as-of 从历史区挪到当期区', file: 'README.en.md',
    from: `Headline (as-of **${AS_OF}**`,
    to: 'Headline (as-of **2026-12-05T06:48:14Z**', expect: 'red' },

  // ── 第 6 轮复核打穿出来的 3 个洞（现在必须红）──
  { id: 'C1', why: 'r6 洞①：发布证据本身不被检查（test-report 目录数 159→158）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    // v1.4.0 证据的 T7 行写的是 `dirs=237` —— 从快照现值派生（改小 1 就必须红）。
    from: `dirs=${N}`, to: `dirs=${N - 1}`, expect: 'red' },
  { id: 'C2', why: 'r6 洞②：blocker_ids 分类改一个数（33 → 28）', file: 'docs/MEASUREMENTS.md',
    from: `\`gerber.coord.outside\` ${BLK_IDS['gerber.coord.outside']}`, to: `\`gerber.coord.outside\` ${BLK_IDS['gerber.coord.outside'] - 1}`, expect: 'red' },
  { id: 'C3', why: 'r6 洞③：塞一条未来 as-of 的当期读数', file: 'README.md',
    from: '\n## 已知限制', to: '\n另外截至 ' + futureIso + ` 有 ${N} 个产物目录。\n\n## 已知限制`, expect: 'red' },
  { id: 'C4', why: 'blocker_ids 改另一个分类（7 → 6）', file: 'docs/MEASUREMENTS.md',
    from: `\`pnp.outside\` ${BLK_IDS['pnp.outside']}`, to: `\`pnp.outside\` ${BLK_IDS['pnp.outside'] - 1}`, expect: 'red' },
  // ── 第 7 轮复核打穿出来的洞（现在必须红）──
  { id: 'D1', why: 'r7：把结论说反（114 不可下单）', file: 'docs/STATUS.md',
    from: `${OK} 可下单`, to: `${OK} 不可下单`, expect: 'red' },
  { id: 'D2', why: 'r7：把结论说反（45 无阻断）', file: 'docs/STATUS.md',
    from: `${BLK} 阻断`, to: `${BLK} 无阻断`, expect: 'red' },
  { id: 'D3', why: 'r7：英文否定（114 not orderable）', file: 'README.en.md',
    from: `${OK} orderable`, to: `${OK} not orderable`, expect: 'red' },
  { id: 'D4', why: 'r7：blocker 行塞不带反引号的伪分类', file: 'docs/MEASUREMENTS.md',
    from: `\`netlist.parse\` ${BLK_IDS['netlist.parse']}`, to: `\`netlist.parse\` ${BLK_IDS['netlist.parse']} · bogus.category 3`, expect: 'red' },
  { id: 'D5', why: 'r7：非 ISO 形态的未来时间（2026-12-05 23:59）', file: 'README.md',
    from: '\n## 已知限制', to: '\n另外截至 ' + futureLoose + ` 有 ${N} 个产物目录。\n\n## 已知限制`, expect: 'red' },
  // ── 第 9 轮复核打穿出来的洞（文件行数被手抄，没人核）──
  // v1.4.0 重写 CHANGELOG 时把「SKILL.md 97 行 / AGENTS.md（153 行）」这两处**行数断言删掉了**
  //（改为「行数随文档演进而变，别记」）—— 原锚点在文档里已不存在，不再是「写错值」的载体。
  // 按任务约定（行数已重写 → 锚点更新，不降级为 skip）：改为注入一条**新的行数断言**，
  // 断言的数字从被点名文件现读（SKILL_LINES / AGENTS_LINES），注入成错的 → 闸门的行数检查必须红。
  { id: 'E1', why: 'r9：CHANGELOG 里的 SKILL.md 行数写错（v1.4.0 该行已重写，锚点更新）', file: 'CHANGELOG.md',
    from: '- **Agent Skill 包**',
    to: `- 另一份 \`.agents/skills/pcb-auto/SKILL.md\` ${SKILL_LINES + 1} 行（注入的错值）。\n- **Agent Skill 包**`, expect: 'red' },
  { id: 'E2', why: 'r9：CHANGELOG 里的 AGENTS.md 行数写错（v1.4.0 该行已重写，锚点更新）', file: 'CHANGELOG.md',
    from: '- **Agent Skill 包**',
    to: `- 另一份 \`AGENTS.md\` ${AGENTS_LINES - 2} 行（注入的错值）。\n- **Agent Skill 包**`, expect: 'red' },
  // ── 第 9 轮结构性根因：手抄「机器可算」的计数 ──
  // v1.4.0 证据已按 v10 的修法**不再写**用例条数（T2 那行写「条数以套件自己的输出为准」）——
  // 错值已无处可改，所以改成注入一条**新的错条数断言**；错值现算（本文件 red+green 条数 − 1）。
  { id: 'E3', why: 'r9：对抗用例条数写死且已过期（26 vs 实际 28）（v1.4.0 该行已重写为「以套件输出为准」，锚点更新）',
    file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n',
    to: `## 复跑命令\n\n> 对抗套件共 ${CASE_TOTAL - 1} 例（注入的错值，实际 ${CASE_TOTAL} 例）。\n`, expect: 'red' },
  // ── 第 10 轮：我修时区时用「排除法」拼正则，留下了「空格 + 显式时区」的缝 ──
  { id: 'E4', why: 'r10：空格分隔 + 显式时区的未来 as-of 曾完全漏检', file: 'README.md',
    from: '\n## 已知限制', to: '\n另外截至 ' + futureIso.replace('T', ' ') + ` 有 ${N} 个产物目录。\n\n## 已知限制`, expect: 'red' },
  // ── 第 10 轮 B：斜杠形态带时区后缀时会被截断 ──
  { id: 'E5', why: 'r10：斜杠形态 + Z 后缀曾按 +08:00 误解释', file: 'README.md',
    from: '\n## 已知限制', to: '\n另外截至 ' + futureLoose.replace(/-/g, '/') + `Z 有 ${N} 个产物目录。\n\n## 已知限制`, expect: 'red' },
  // ── v11 打穿点：两种「让检查自己失效」的攻击（不是改数字，是改它能不能比较） ──
  { id: 'F1', why: 'r11：点名一个不存在的文件写行数 —— 原先 real=null 静默跳过', file: 'CHANGELOG.md',
    from: '- **Agent Skill 包**', to: '- **幽灵**：`does-not-exist.md` 42 行。\n- **Agent Skill 包**', expect: 'red' },
  { id: 'F2', why: 'r11/r12：as-of 早于它声称实测的那棵树（复刻我真实犯过的错）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    // v1.4.0 的 asOf / commit 都是新的：从证据索引现读，并现算「比那棵树早 2 分钟」的 asOf。
    from: T1_CLAIM_FROM, to: T1_CLAIM_TO, expect: 'red' },
  // ── 第 11 轮：第 16 项自己的两个洞（A-1 漏检范围形态、A-2 误伤上下文 sha）──
  // r12：这些「从散文里认时间」的形态问题在改成**读数索引**之后不再存在 ——
  // 索引里只接受带时区的 ISO 8601。保留为回归用例，防的是「有人把判据改回解析散文」。
  { id: 'F3', why: 'r12：索引里 asOf 写成斜杠日期必须红', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: `"T3", "asOf": "${T3_AS_OF}"`, to: `"T3", "asOf": "${T3_SLASH}"`, expect: 'red' },
  { id: 'F4', why: 'r12：索引里 asOf 不带时区必须红（认不出的时间形态等于没检查）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: `"T3", "asOf": "${T3_AS_OF}"`, to: `"T3", "asOf": "${T3_NO_TZ}"`, expect: 'red' },
  { id: 'F5', why: 'r12：索引里编一个不存在的用例（T9）必须红', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '"case": "T7"', to: '"case": "T9"', expect: 'red' },
  { id: 'F6', why: 'r12：commit 为 null 却不给理由 = 免检，必须红', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    // 理由的措辞会随版本变（v1.3.0 是 worktree 那句）—— 从证据文本现抓那一段，不抄。
    from: NULL_COMMIT_ANCHOR, to: '"commit": null', expect: 'red' },
  // 阳性对照：行内出现「对照另一个 sha」但被测树仍是最近的 sha —— 不许误伤
  // 阳性对照：散文里提到「对照另一个 sha」、或叙述一个旧时间戳，都**不该**被误伤。
  // 这正是 r11 的 A-1/A-3：误伤来自「从散文里猜事实」。现在闸门不看散文，这类写法必须保持绿。
  // 控制组（契约 5 零例外版）：正文里**不该**被误伤的东西 —— 因为没有合法的事实 token 了，
  // 只剩「像但不是」的：纯十进制数字、英文单词、围栏代码块里的示例、修订史 R 行里的历史叙述。
  // r15 起「不带单位词的全数字」按 hash 算（因为本仓库 8/230 的提交缩写就是全数字）——
  // 所以这条控制组改成**带单位词**的计数，那才是真正该放行的形态。
  { id: 'G4', why: 'r15 契约5 零例外的边界：带单位词的计数（1234567 %）不是 hash（控制组）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n通过率 1234567 %。\n', expect: 'green' },
  { id: 'G5', why: 'r14 契约5 零例外的边界：英文单词（全 a-f 字母）不是 hash（控制组）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\ndefaced 是个英文词。\n', expect: 'green' },
  { id: 'G6', why: 'r14 契约5 零例外的边界：围栏代码块内的时间戳不算正文（控制组）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n```bash\n# 2026-12-05T01:58:56+08:00 示例\n```\n', expect: 'green' },
  // ── 第 13 轮：契约 5 扩到整篇（表外正文）、按 token 形状判、契约 5b 围栏配对 ──
  { id: 'I1', why: 'r13 P5：表外正文里写 ISO as-of（本版读数复述）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n本版读数测于 2026-12-05T20:00:00+08:00。\n', expect: 'red' },
  { id: 'I2', why: 'r13 P7：表外正文里写裸时刻', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n本版读数测于 23:33:46。\n', expect: 'red' },
  { id: 'I3', why: 'r13 Q1：斜杠日期形态复述', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n本版读数测于 2026/12/05 01:58:56。\n', expect: 'red' },
  { id: 'I4', why: 'r13 P4：无日期时刻 + 提交 sha 一起复述', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n本版读数测于 01:58:56（4ea9708 的干净树）。\n', expect: 'red' },
  { id: 'I5', why: 'r13 Q2：裸提交 sha（不带反引号）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n本版读数在 4ea9708 上测得。\n', expect: 'red' },
  { id: 'I6', why: 'r13 契约5b：未闭合围栏（奇数）会让后续正文被吞掉', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n```bash\n未闭合\n', expect: 'red' },
  // ── 第 14 轮：零例外（贴标签不能放行）+ 索引全文唯一（藏不了第二份）──
  { id: 'J1', why: 'r14 A-1：正文写错时刻 + 贴「引述」也不能放行（上一版这是绿的，属净削弱）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n实测于 2026-12-05T20:00:00+08:00（**引述**）。\n', expect: 'red' },
  { id: 'J2', why: 'r14 A-1：正文写错时刻 + 贴「不是本版读数」也不能放行', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n实测于 2026-12-05T20:00:00+08:00（**不是本版读数**）。\n', expect: 'red' },
  { id: 'J3', why: 'r14 A-1：表行里贴「引述」+ 错时刻也不放行', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '| T4 | pass |', to: '| T4 | pass | 2026-12-05T20:00:00+08:00（引述）', expect: 'red' },
  { id: 'J4', why: 'r14 A-2：文末追加第二个「## 读数索引」节藏一份错的真源', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令', to: '```json\n{ "schemaVersion": 2, "claims": [] }\n```\n\n## 读数索引（诱饵）\n\n## 复跑命令', expect: 'red' },
  // ── 第 15 轮：零例外的五个绕过形态（大写/混合/全数字/中文时刻/12小时制）+ negativeSamples 现算 ──
  { id: 'K1', why: 'r15 Q1a：大写 hex 4EA9708', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n由 4EA9708 那棵树实测。\n', expect: 'red' },
  { id: 'K2', why: 'r15 Q1b：混合大小写 4Ea9708', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n由 4Ea9708 那棵树实测。\n', expect: 'red' },
  { id: 'K3', why: 'r15 Q1c：全数字真实提交缩写 5417953（本仓库 8/230 是这种形态）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n由 5417953 那棵树实测。\n', expect: 'red' },
  { id: 'K4', why: 'r15 Q1d：中文时刻 20点00分', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n于 20点00分 实测。\n', expect: 'red' },
  { id: 'K5', why: 'r15 Q1e：12 小时制 8:00 PM', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n于 8:00 PM 实测。\n', expect: 'red' },
  { id: 'K6', why: 'r15 Q2/D5：negativeSamples.diskSha256 改成全 0', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    // E1 的哈希随证据包版本变（v1.4.0 已全换）—— 从 negativeSamples 现读。
    from: `"diskSha256": "${DISK_SHA}"`, to: `"diskSha256": "${'0'.repeat(DISK_SHA.length)}"`, expect: 'red' },
  { id: 'K7', why: 'r15 Q2/D7：restoredSha256 改错', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: `"restoredSha256": "${RESTORED_SHA}"`, to: `"restoredSha256": "${'deadbeef'.repeat(Math.ceil(RESTORED_SHA.length / 8)).slice(0, RESTORED_SHA.length)}"`, expect: 'red' },

  // 控制组：计数与英文词不是 hash
  { id: 'K8', why: 'r15 控制组：1234567 个是计数不是 hash', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n共 1234567 个文件。\n', expect: 'green' },
  { id: 'K9', why: 'r15 控制组：defaced 是英文词不是 hash', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\ndefaced 是个英文词。\n', expect: 'green' },
  // ── 第 16 轮：artifacts 现算（A3 名称/值错配）+ 三处新误伤回归 ──
  { id: 'L1', why: 'r16 A-1：artifacts 里 A3 的 file 指错（值真名假，现算必然对不上）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    // v1.4.0 的 A3 已换成 core/place-audit.mjs —— 从索引现读 A3 的 file，不抄旧路径。
    from: `"file": "${A3_FILE}"`, to: '"file": "test/cli-contract.mjs"', expect: 'red' },
  { id: 'L2', why: 'r16 Q2：artifacts sha256_12 改全 0', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    // 【锚点必须从**证据索引**现读，不能用普查快照的 sha】两者的语义不同：
    //   · `SNAP.fabcheck_sha256_12` = 那次普查跑的是哪一版 fabcheck（计量历史）；
    //   · `artifacts[A1].sha256_12`  = 契约 7b 要求的「当前树里这个文件」现算值。
    // 本轮改过 fabcheck 但没重跑 census（离线），两者必然分叉 —— 旧写法在这里
    // 直接锚点 MISS，把「锚点选错了源」伪装成「闸门被击穿」。
    from: `"sha256_12": "${SHA_A1}"`, to: '"sha256_12": "000000000000"', expect: 'red' },
  { id: 'L3', why: 'r16 Q2：artifacts 加一条不存在的文件', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '"id": "A3"', to: '"id": "A3" }, { "id": "A9", "file": "no-such-file.js", "note": "x", "sha256_12": "000000000000"', expect: 'red' },

  // 三处新误伤的回归（这些必须保持绿，否则闸门会把人逼疯）
  { id: 'L4', why: 'r16 Q3①：中文序数「第 2 点」不是时刻（控制组）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n第 2 点结论成立。\n', expect: 'green' },
  { id: 'L5', why: 'r16 Q3②：画幅比 9:16 不是时刻（本项目自己的竖版画幅，控制组）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n输出 16:9 与 9:16 两版。\n', expect: 'green' },
  // r18 起比例豁免要求「比例字面量 + 邻域语境词」，所以裸 9:16（无语境）**判红**。
  // 这一条正好钉住演变终点：r16 红（无语境即红）→ r17 绿（无条件白名单）→ r18 又红（要邻域证据）。
  // 中间那次「绿」就是被击穿的盲区（9:16 是合法分钟值），别再退回去。
  { id: 'L6', why: 'r18：裸 9:16 无语境 → 判红（比例豁免必须有邻域语境证据）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n于 9:16 完成。\n', expect: 'red' },
  // ── 第 17 轮：画幅比豁免必须是 token 级（行级会被「输出/比例」两字触发）──
  { id: 'M1', why: 'r17 A-1：实测句旁写「输出」不能豁免 20:00', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n输出与索引一致，实测于 20:00。\n', expect: 'red' },
  { id: 'M2', why: 'r17 A-1：实测句旁写「比例」不能豁免 20:00', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n比例正常，实测于 20:00。\n', expect: 'red' },
  { id: 'M3', why: 'r17 A-1：同行既有比例 9:16 又有真时刻 20:00，时刻仍须红', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n输出画幅 9:16，实测于 20:00。\n', expect: 'red' },
  { id: 'M4', why: 'r17 Q1：于 20点 实测（不带「分」）必须红 —— 上一版为避开序数把它漏了', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n于 20点 实测。\n', expect: 'red' },

  // 控制组：比例 token 与序数必须绿
  // r19 起比例豁免要求**固定搭配**（语境词与比例直接相邻），所以这里改成紧贴写法。
  // 「出片覆盖 9:16」这种中间夹词的写法不再豁免 —— 那正是第 3 代旁路能利用的缝。
  { id: 'M5', why: 'r19 控制组：画幅 9:16（固定搭配）放行', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n画幅 9:16。\n', expect: 'green' },
  { id: 'M6', why: 'r17 控制组：两点建议是序数不是时刻', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n有两点建议。\n', expect: 'green' },
  // ── 第 18 轮：比例豁免要邻域证据、「N 点」按用法判（两者都别退回无条件）──
  { id: 'N1', why: 'r18 A-1：实测于 10:16 是真时刻，比例白名单不能无条件放行', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n实测于 10:16。\n', expect: 'red' },
  { id: 'N2', why: 'r18 A-1：实测于 16:10 同上', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n实测于 16:10。\n', expect: 'red' },
  { id: 'N3', why: 'r18 A-2：3 点支撑的治具是工程写法，不是时刻', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n3 点支撑的治具。\n', expect: 'green' },
  { id: 'N4', why: 'r18 A-2：4 点定位同上', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n4 点定位。\n', expect: 'green' },

  // 控制组：带语境的比例、时间用法的「N 点」
  { id: 'N5', why: 'r18 控制组：出片 10:16 两版是比例', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n出片 10:16 两版。\n', expect: 'green' },
  { id: 'N6', why: 'r18 控制组：3 点整开始是时刻', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n3 点整开始。\n', expect: 'red' },
  { id: 'N7', why: 'r18 控制组：约 5 点开始跑是时刻', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n约 5 点开始跑。\n', expect: 'red' },
  // ── 第 19 轮：比例豁免改「固定搭配」（第 3 代旁路：邻域填词）+ 工程术语白名单 ──
  { id: 'P1', why: 'r19 A-1：在时刻前写画幅词不能豁免（r22 时这条是绿的）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n出片（竖版）画幅指标如下，实测于 10:16。\n', expect: 'red' },
  { id: 'P2', why: 'r19 A-1：在时刻后写画幅词同样不能豁免', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n实测于 10:16，出片两版。\n', expect: 'red' },
  { id: 'P3', why: 'r19 A-2：时间为 3 点（介词「为」）是时刻', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n时间为 3 点，读数见索引。\n', expect: 'red' },

  // 控制组：固定搭配、工程术语
  { id: 'P4', why: 'r19 控制组：画幅 9:16 是固定搭配，放行', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n画幅 9:16。\n', expect: 'green' },
  { id: 'P5', why: 'r19 控制组：3 点测量法是工程术语，放行', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n3 点测量法。\n', expect: 'green' },
  { id: 'P6', why: 'r19 控制组：在 3 点位置打孔是工程术语，放行', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n在 3 点位置打孔。\n', expect: 'green' },
  // ── 第 20 轮：「是/为」只在时间名词后算引导词（序数用法不许误伤）+ 文案与实现对齐 ──
  { id: 'Q1', why: 'r20 A-2：这是 3 点结论（r23 时被「是」误伤成红）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n这是 3 点结论。\n', expect: 'green' },
  { id: 'Q2', why: 'r20 A-2：归纳为 3 点（「为」误伤）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n归纳为 3 点。\n', expect: 'green' },
  { id: 'Q3', why: 'r20 A-2：总结为 5 点建议（「为」误伤）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n总结为 5 点建议。\n', expect: 'green' },
  { id: 'Q4', why: 'r20 对照：时间为 3 点是时刻（「时间+为」语境）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n时间为 3 点。\n', expect: 'red' },
  { id: 'Q5', why: 'r20 A-1：文档承诺「输出 10:16」放行，实现必须真的放行', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n输出 10:16。\n', expect: 'green' },
  { id: 'Q6', why: 'r20 边界：输出 10:16 与 9:16 —— 第二个不紧贴语境词，按时刻判红（固定搭配的正确行为）', file: 'docs/releases/evidence/v1.4.0/test-report.md',
    from: '## 复跑命令\n', to: '## 复跑命令\n\n输出 10:16 与 9:16。\n', expect: 'red' },
  // ── 必须仍绿：不许误伤正确写法 ──
  { id: 'B1', why: '阳性对照：英文长句（关键词距数字 47 字符）不该被判红', file: 'README.en.md',
    from: `**${N} settled product directories → ${OK} orderable (${OK_PCT} %)**`,
    to: `**${N} settled product directories were ${OK} orderable (${OK_PCT} %)**`, expect: 'green' },
  { id: 'B2', why: '阳性对照：改一句不含数字的散文，不该红', file: 'README.md',
    from: '## 已知限制', to: '## 已知限制（Known limitations）', expect: 'green' },
  { id: 'B3', why: '阳性对照：在历史区加一句带旧值的话（应被显式豁免）', file: 'docs/MEASUREMENTS.md',
    from: '不改写旧页面里的历史结论', to: '不改写旧页面里的历史结论（v1.2.0 曾报 80 目录）', expect: 'green' },
]

/**
 * v1.4.0 把「发布证据」迁到新版本目录（v1.3.0 的 test-report 是冻结历史，不许就地改读数 ——
 * 那等于篡改审计存档）。所以上面这些 case 的 `file` 统一指向 `v1.4.0/test-report.md`；
 * 按 Lead 约定在 `why` 末尾记一笔，让「历史攻击记录被改过哪一处」可追溯。
 * **只改路径 + 追加这句**：`id` / `from` / `to` / `expect` 的语义一个字都没动。
 */
for (const c of CASES) {
  if (c.file === EVIDENCE_REL && !c.why.includes('该证据已迁到新版本目录')) {
    c.why += '（v1.4.0 该证据已迁到新版本目录，锚点随之更新）'
  }
}

/**
 * ## 并发互斥：本套件会**改写仓库里的真实文件**，两个实例同时跑必然互相污染
 *
 * 实测事故（2026-12-07T19:23，本机）：两个 agent 同时跑 `scripts/run-gates.mjs`，
 * 于是两个本套件实例交错执行「读原文 → 注入 → 跑闸门 → 还原」。结果：
 * A 实例读到的是 B 实例注入后的内容（当成了「原文」），B 还原时又写回自己的，
 * 最终 `test-report.md` 的 `artifacts[A1].sha256_12` 被永久留成 `000000000000`
 * —— 而两个实例各自都打印了 `restored=yes`（它比的是自己前后的 sha12，自己当然一致）。
 *
 * 这是**最坏的一类失败**：数据被改坏了，日志却说「已还原」。
 *
 * 所以：① 用原子创建的锁文件互斥，抢不到锁就退 **2**（环境问题：另一个实例在跑，
 * 不是「发现了失败」）；② 还原时写**字节**（Buffer）而不是字符串，避免编码/换行被顺手改掉；
 * ③ 用 `finally` 注册表兜底，异常退出也要把动过的文件还原。
 */
const LOCK_PATH = join(ROOT, '.adversarial.lock')
function acquireLock() {
  try {
    // 'wx' = 排他创建；已存在会抛 EEXIST
    writeFileSync(LOCK_PATH, `pid=${process.pid}\nstart=${new Date().toISOString()}\n`, { flag: 'wx' })
    return true
  } catch (e) {
    if (e && e.code === 'EEXIST') {
      // 陈旧锁（持有者已死）要能自动接管，否则一次崩死就永远跑不了。
      let holderAlive = false
      try {
        const pid = Number((/pid=(\d+)/.exec(readFileSync(LOCK_PATH, 'utf8')) || [])[1])
        if (pid) { try { process.kill(pid, 0); holderAlive = true } catch { holderAlive = false } }
      } catch { /* 读不到就当陈旧 */ }
      if (holderAlive) return false
      try { writeFileSync(LOCK_PATH, `pid=${process.pid}\nstart=${new Date().toISOString()}\n`) } catch { /* ignore */ }
      return true
    }
    throw e
  }
}
const releaseLock = () => { try { if (existsSync(LOCK_PATH)) writeFileSync(LOCK_PATH, '') ; unlinkSync(LOCK_PATH) } catch { /* ignore */ } }

if (!acquireLock()) {
  console.log('  ADVERSARIAL=ENVSKIP  另一个实例正在跑（.adversarial.lock 被活进程持有）')
  console.log('  本套件会改写真实文件，两个实例并发会互相污染并留下「已还原」的假象。')
  console.log('  等它跑完再重试；这不是「发现了失败」。')
  process.exit(2)
}

/** 动过的文件 → 原始字节。异常路径也要还原。 */
const ORIGINAL_BYTES = new Map()
function restoreAll() {
  for (const [abs, buf] of ORIGINAL_BYTES) {
    try { writeFileSync(abs, buf) } catch { /* 尽力还原 */ }
  }
}
process.on('exit', () => { restoreAll(); releaseLock() })
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => { restoreAll(); releaseLock(); process.exit(130) })
}

let holes = 0
let falsePositives = 0
const rows = []

for (const c of CASES) {
  const abs = join(ROOT, c.file)
  const before = sha12(abs)
  // 用**字节**留底：字符串往返会顺手把 BOM / 行尾规范掉，那不是「还原」。
  const origBuf = readFileSync(abs)
  ORIGINAL_BYTES.set(abs, origBuf)
  const orig = origBuf.toString('utf8')
  if (!orig.includes(c.from)) {
    // **ANCHOR-MISS 必须计入失败。**
    // 一个用例的锚点找不到时，它什么都没测 —— 但旧版只打印一行 ANCHOR-MISS 就 `continue`，
    // 于是它既不计洞也不计误伤，套件照样报「洞 0 误伤 0，共 33 个 case」并 exit 0。
    // 这正是本套件要防的「静默跳过」：**跳过的用例和通过的用例在结论里长得一样。**
    rows.push(`  ${c.id} ANCHOR-MISS  ${c.file}  ← 这个用例没测任何东西（锚点是 "${c.from.slice(0, 40)}…"）`)
    holes++
    continue
  }
  writeFileSync(abs, orig.replace(c.from, c.to), 'utf8')
  const r = gate()
  writeFileSync(abs, origBuf) // 字节级还原
  const after = sha12(abs)
  // 还原判据用**字节**一致，不是「自己前后 sha12 相同」——
  // 后者在「读到的原文自己就被别人污染过」时会给出假阳性。
  const restored = before === after && readFileSync(abs).equals(origBuf)
  ORIGINAL_BYTES.delete(abs)

  const got = r.code === 1 ? 'red' : r.code === 0 ? 'green' : `exit${r.code}`
  let verdict
  if (c.expect === 'red') {
    verdict = got === 'red' ? 'OK(red as expected)' : `HOLE(got ${got})`
    if (got !== 'red') holes++
  } else {
    verdict = got === 'green' ? 'OK(green as expected)' : `FALSE-POSITIVE(got ${got})`
    if (got !== 'green') falsePositives++
  }
  rows.push(`  ${c.id} ${verdict.padEnd(24)} restored=${restored ? 'yes' : 'NO!!'}  ${c.why}`)
}

console.log('\n=== numbers-consistency 对抗测试 ===')
for (const r of rows) console.log(r)
console.log(`\n洞 = ${holes}   误伤 = ${falsePositives}   共 ${CASES.length} 个 case`)
process.exit(holes === 0 && falsePositives === 0 ? 0 : 1)
