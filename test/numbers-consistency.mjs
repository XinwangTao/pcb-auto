#!/usr/bin/env node
/**
 * 闸门：**同一组实测数字，在所有对外入口里必须是同一组，且带同一个 as-of。**
 *
 * ## 为什么需要它（真实事故，两次）
 *
 * v1.3.0 的交付评审里连续两轮被独立复核者抓到同一类问题：
 *
 *   1. 把 `mcp/server.mjs` instructions 里的目录数从 156 改成 159，
 *      **却忘了改上面那行的 as-of** —— 于是「截至 2026-12-05T06:48:14Z」
 *      下面挂着 08:25:19Z 才测出来的数字。数字对、时间错，这比两个都错更难发现。
 *   2. README 写 158/114，STATUS 写 156/114，MEASUREMENTS 写 159/114 —— 三处三个值。
 *
 * 这两次都不是「不知道规矩」，是**没有机械核对**。本仓库的规矩是：
 * 一个读数要么能被一条命令复算，要么就必须有一道闸门钉住它。
 *
 * ## 它自己被击穿过两次（所以下面这两条规则是打补丁打出来的）
 *
 * - **第一版**只要求「这个文件里出现过 159」。复核者把 `MEASUREMENTS.md` 总表那行的
 *   159 改成 158，闸门仍 PASS —— 因为同一个文件「分母为什么会变」那张表里还有 159。
 *   → 现在要求**数字与它的语境出现在同一行**（`onOneLine`）。
 * - **第二版**漏了百分比。复核者把 README 的 `71.7` 改成 `73.1`，闸门仍 PASS。
 *   → 现在把「可下单率」也钉住，并且要求它与 分子÷分母 算出来的值一致。
 *
 * 这两次补丁本身就是结论：**一个检查在没被攻击过之前，不要相信它。**
 *
 * ## 权威源
 *
 * 只读**随仓库入库的** `out/_probe/fab-census.json`：
 * `all.n` / `all.fab_ok` / `all.fab_blocked` / `fabcheck_sha256_12` / `measured_at`。
 *
 * ## 退出码
 *
 *   0 = 一致
 *   1 = 有不一致（这是结论）
 *   2 = 没能测（快照不存在 / 字段缺失 / 算不出占比）
 *
 * @module pcb-auto/test/numbers-consistency
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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

for (const [name, v] of [
  ['all.n', dirs],
  ['all.fab_ok', fabOk],
  ['all.fab_blocked', blocked],
  ['fabcheck_sha256_12', sha12],
  ['measured_at', asOf],
]) {
  if (v === undefined || v === null || v === '') {
    env(`快照缺字段 ${name}。`, '快照结构变了就不能拿旧逻辑硬判，宁可退 2。')
  }
}
if (!Number.isFinite(dirs) || dirs <= 0) {
  env(`快照 all.n=${dirs} 不是正数。`, '0 个目录不是「全部通过」，是没有样本。')
}

const pctOf = (num) => ((num / dirs) * 100).toFixed(1)
const okPct = pctOf(fabOk)
const blkPct = pctOf(blocked)

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 一个数字的边界：前面不是数字/小数点，后面不是数字/小数点。 */
const numRe = (v) => `(?:^|[^\\d.])${esc(v)}(?![\\d.])`

/**
 * 逐行命中：数字与语境必须出现在**同一行**。
 * 只测「文件里出现过」会被同文件别处的数字蒙混（第一版就是这么被击穿的）。
 */
const onOneLine = (text, re) => text.split('\n').some((line) => re.test(line))

/**
 * 每个入口只要求它**本来就应该携带**的字段。
 * 一刀切要求「所有文件都写齐 6 个字段」会逼出一堆为了过闸门而重复的句子，
 * 那是把「一致性」做成「冗余」。这里只要求：数字、占比、as-of 之间不互相矛盾。
 */
const SURFACES = [
  {
    rel: 'README.md',
    name: '根 README（中文首页）',
    tier: 'strict',
    need: ['dirs', 'fabOk', 'okPct', 'asOf', 'sha'],
  },
  {
    rel: 'README.en.md',
    name: '根 README（英文）',
    tier: 'line',
    need: ['dirs', 'fabOk', 'okPct', 'asOf', 'sha'],
  },
  {
    rel: 'llms.txt',
    name: 'llms.txt（机器可读入口）',
    tier: 'line',
    need: ['dirs', 'fabOk', 'okPct', 'asOf', 'sha'],
  },
  {
    rel: 'mcp/server.mjs',
    name: 'MCP instructions（模型直接读到）',
    tier: 'strict',
    need: ['dirs', 'fabOk', 'okPct', 'blkPct', 'asOf', 'sha'],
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
    // 总表这几行是**冻结**的：字面逐字比对，不做「同行/邻近距离」的模糊匹配。
    // 原因（实测）：本闸门第 4 版仍被击穿 —— 把总表目录数 159 改成 158 后仍 PASS，
    // 因为同文件另一行「159 − 106 = 53」里恰好同时有 dirs 与 159。
    // 权威表不是散文，它就该被逐字钉住；模糊匹配留给散文入口。
    frozen: [
      '| 产物目录 `dirs`（= 本次快照的 `all.n`） | ' + dirs + ' |',
      '| 可下单 `fabOk` / 有阻断 `blocked` / 解析失败 `parseErrors` | ' +
        fabOk + ' 可下单 / ' + blocked + ' 有阻断 / 0 解析失败 | ' + dirs + ' 目录 |',
      '| 可下单率 / 有阻断占比 | ' + okPct + ' % / ' + blkPct + ' % | ' + fabOk + ' ÷ ' + dirs + '、' + blocked + ' ÷ ' + dirs + ' |',
    ],
  },
  {
    rel: 'CHANGELOG.md',
    name: 'CHANGELOG（本版记录）',
    tier: 'strict',
    need: ['dirs', 'fabOk', 'blocked', 'okPct', 'blkPct', 'asOf'],
  },
]

/**
 * ## 为什么「同行」还不够：锚点必须**紧邻**数字
 *
 * 第三版把规则从「文件里出现过」收紧成「同一行里出现过」，然后又被击穿了一次：
 * 把 `MEASUREMENTS.md` 总表第 14 行的目录数 159 改成 158，闸门仍 PASS ——
 * 因为同一份文件第 46 行有「从 156 涨到 159 的那 3 个目录」，
 * 那里的 `目录` 与 `159` 恰好同处一行，把主表的错误盖住了。
 *
 * 结论：**关键词必须紧贴数字**（中间只允许标点/单位/量词），
 * 而不是「同一行里各自出现过」。否则任何一句带数字的散文都能替主表背锅。
 *
 * ## 两档「语境」匹配，按入口选
 *
 * - `strict`：关键词必须**紧贴**数字（≤12 字符）。中文表格与短句用这一档 ——
 *   它不允许「同文件别处的散文」替主表背锅（第三版被击穿的原因）。
 * - `line`：数字与关键词在**同一行**即可，不限距离。英文长句用它：
 *   「114 of 159 settled product directories were orderable」里 `orderable` 距 `114`
 *   有 47 个字符，硬卡 12 只会把**正确**的写法判红 —— 闸门不许逼人写坏句子。
 *
 * 分档是松紧上的真实取舍，所以只在**英文长句入口**用 `line`；这些入口的数字仍然同时
 * 受 `okPct` / `blkPct` 的算式约束（占比必须等于该入口自己写的分子分母算出来的值）。
 */
const NEAR = '[^\\n]{0,12}'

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
})

const CHECKS = { strict: mkChecks(NEAR), line: mkChecks('[^\\n]*') }

const results = []
for (const s of SURFACES) {
  const abs = join(ROOT, s.rel)
  if (!existsSync(abs)) {
    results.push({ ok: false, name: s.name, why: '文件不存在', hints: [] })
    continue
  }
  const text = readFileSync(abs, 'utf8')
  const tier = CHECKS[s.tier || 'strict']
  const missing = s.need.filter((k) => !onOneLine(text, tier[k].re)).map((k) => k)
  // 冻结行：逐字比对，不许靠邻近距离凑
  const frozenMissing = (s.frozen || []).filter((lit) => !text.includes(lit))
  results.push({
    ok: missing.length === 0 && frozenMissing.length === 0,
    name: s.name,
    why:
      frozenMissing.length || missing.length
        ? [missing.length ? `缺 ${missing.map((k) => tier[k].what).join('、')}` : '',
           frozenMissing.length ? `${frozenMissing.length} 条冻结行不逐字相符` : ''].filter(Boolean).join('；')
        : '一致',
    hints: missing.map((k) => tier[k].hint),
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
  if (!r.ok) {
    process.stdout.write(`        ${r.why}\n`)
    for (const h of r.hints) process.stdout.write(`        → ${h}\n`)
  }
}
process.stdout.write(`\n${line}\n`)

if (bad.length) {
  process.stdout.write(
    `  NUMBERS-CONSISTENCY=FAIL  ${bad.length} / ${results.length} 个入口与快照不一致\n` +
      `  这不是「数字算错了」，是「有入口过期了」—— 同一个事实在多点各存一份必然漂。\n` +
      `  修法：把权威值从 docs/MEASUREMENTS.md 抄过去，并带上同一个 as-of。\n${line}\n\n`,
  )
  process.exit(1)
}

process.stdout.write(
  `  NUMBERS-CONSISTENCY=PASS  ${results.length} 个入口的数字 / 占比 / as-of / fabcheck 全部同源（分母=${dirs}）\n${line}\n\n`,
)
process.exit(0)