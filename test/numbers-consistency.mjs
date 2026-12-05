#!/usr/bin/env node
/**
 * 闸门：**同一组实测数字，在所有对外入口里必须是同一组，且带同一个 as-of。**
 *
 * ## 为什么需要它（真实事故）
 *
 * v1.3.0 的交付评审里连续两轮被独立复核者抓到同一类问题：
 *
 *   1. 把 `mcp/server.mjs` 的 instructions 里的目录数从 156 改成 159，
 *      **却忘了改上面那行的 as-of** —— 于是「截至 2026-12-05T06:48:14Z」
 *      下面挂着 08:25:19Z 才测出来的数字。数字对、时间错，这比两个都错更难发现。
 *   2. README 写 158/114，STATUS 写 156/114，MEASUREMENTS 写 159/114 —— 三处三个值。
 *
 * 这两次都不是「不知道规矩」，是**没有机械核对**。本仓库的规矩是：
 * 一个读数要么能被一条命令复算，要么就必须有一道闸门钉住它。
 * 只靠「注意保持一致」的约定，一定会漂。
 *
 * ## 钉什么（只钉这一组，不贪多）
 *
 * 权威源是**随仓库入库的** `out/_probe/fab-census.json`：
 *
 *   - `all.n`                  → 目录数
 *   - `all.fab_ok`             → 可下单数
 *   - `all.fab_blocked`        → 有阻断数
 *   - `fabcheck_sha256_12`     → 产出这组数的 fabcheck
 *   - `measured_at`            → as-of
 *
 * 然后要求每个**对外入口**同时满足：出现这三个数、出现 as-of、出现 fabcheck sha。
 * 少了 as-of 的数字，按本仓库 AGENTS.md「三条不许」第 3 条就是口号，不是测量。
 *
 * ## 为什么只查这几处
 *
 * `docs/*.md` 里的历史记录（`FAILURES.md` 等）记的是「当时看到什么」，**不该**被改，
 * 所以不在范围内。这里只查「读者/Agent 会当成现状」的那几处入口。
 *
 * ## 退出码
 *
 *   0 = 一致
 *   1 = 有不一致（这是结论：交付物在说谎或已过期）
 *   2 = 没能测（快照不存在 / 字段缺失 / 读不到文件）
 *
 * @module pcb-auto/test/numbers-consistency
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(join(dirname(fileURLToPath(import.meta.url)), '..'))

/** 对外入口：读者或 Agent 会当成「现状」的地方。 */
const SURFACES = [
  { rel: 'README.md', name: '根 README（中文首页）' },
  { rel: 'README.en.md', name: '根 README（英文）' },
  { rel: 'llms.txt', name: 'llms.txt（机器可读入口）' },
  { rel: 'mcp/server.mjs', name: 'MCP instructions（模型直接读到）' },
  { rel: 'docs/STATUS.md', name: '能力状态页' },
  { rel: 'docs/MEASUREMENTS.md', name: '数字权威页' },
  { rel: 'CHANGELOG.md', name: 'CHANGELOG（本版记录）' },
]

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

const pct = (n, d) => ((n / d) * 100).toFixed(1)

/**
 * 每个入口要出现的东西。数字用「整数 + 明确语境」判断，避免 `114` 命中别的计数。
 */
const REQUIRED = [
  {
    what: `目录数 ${dirs}`,
    // 允许「159 目录」「159 个沉淀产物目录」「159 settled product directories」等
    re: new RegExp(`(?:^|[^\\d])${dirs}(?=[^\\d])`),
    hint: `把 ${dirs} 写进这个入口（带单位说明）`,
  },
  {
    what: `可下单 ${fabOk}（${pct(fabOk, dirs)} %）`,
    re: new RegExp(`(?:^|[^\\d])${fabOk}(?=[^\\d])`),
    hint: `写 ${fabOk} 与占比 ${pct(fabOk, dirs)} %`,
  },
  {
    what: `有阻断 ${blocked}（${pct(blocked, dirs)} %）`,
    re: new RegExp(`(?:^|[^\\d])${blocked}(?=[^\\d])`),
    hint: `写 ${blocked} 与占比 ${pct(blocked, dirs)} %`,
  },
  {
    what: `as-of ${asOf}`,
    re: new RegExp(asOf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    hint: `as-of 必须是快照的 measured_at —— 数字和时刻必须同源`,
  },
  {
    what: `fabcheck sha12 ${sha12}`,
    re: new RegExp(sha12),
    hint: `写清是哪个 fabcheck 产出的（${sha12}）`,
  },
]

const results = []
for (const s of SURFACES) {
  const abs = join(ROOT, s.rel)
  if (!existsSync(abs)) {
    results.push({ ok: false, surface: s.name, why: '文件不存在', hints: [] })
    continue
  }
  const text = readFileSync(abs, 'utf8')
  const missing = REQUIRED.filter((r) => !r.re.test(text))
  results.push({
    ok: missing.length === 0,
    surface: s.name,
    why: missing.length ? `缺 ${missing.map((m) => m.what).join('、')}` : '一致',
    hints: missing.map((m) => m.hint),
  })
}

const bad = results.filter((r) => !r.ok)

const line = '─'.repeat(64)
process.stdout.write(`\n${line}\n  NUMBERS-CONSISTENCY · 权威源 out/_probe/fab-census.json\n${line}\n`)
process.stdout.write(
  `  快照：${dirs} 目录 / ${fabOk} 可下单（${pct(fabOk, dirs)} %）/ ${blocked} 有阻断（${pct(blocked, dirs)} %）\n` +
    `        fabcheck=${sha12}  measured_at=${asOf}\n\n`,
)
for (const r of results) {
  process.stdout.write(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.surface}\n`)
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
  `  NUMBERS-CONSISTENCY=PASS  ${results.length} 个入口的数字与 as-of 全部同源（分母=${dirs}）\n${line}\n\n`,
)
process.exit(0)
