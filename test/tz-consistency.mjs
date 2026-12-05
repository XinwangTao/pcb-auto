#!/usr/bin/env node
/**
 * 闸门：**同一份文档，在不同时区的机器上必须给出同一个结论。**
 *
 * ## 为什么需要这个文件（真实事故）
 *
 * `test/numbers-consistency.mjs` 里有一条检查：「任何入口都不许出现未来的 as-of」。
 * 它用 `Date.parse()` 解析文档里的时间串。问题是：
 *
 *   文档里写 `2026-12-05T23:33:46`（省略了 `+08:00`），
 *   在作者机器（+08:00）上被解析成 `23:33:46+08:00` = `15:33:46Z`，正常；
 *   在 GitHub runner（**UTC**）上被解析成 `23:33:46Z` —— 比当时晚了 6 小时，
 *   于是被判成「未来时间」，闸门变红。
 *
 * 结果是：本地 `npm test` 全绿 → `git push` → CI 立刻红。
 * 而 v1.3.0 的 `release-check` 与证据包**都是在本地验完就签字的**，
 * 也就是说：**「发布网关在本地能过、在 CI 上过不了」这件事本身，是发布工程的一个洞。**
 *
 * 一个「在作者机器上永远绿、在 CI 上永远红」的检查比没有更糟：
 * 它会训练人把 CI 的红当成噪音。
 *
 * ## 这个文件做什么
 *
 * 用子进程把同一个闸门在**两个时区**各跑一次，要求结论一致。这样：
 *   - 本地（+08:00）也能提前发现「只在 UTC 上才红」的假设；
 *   - 不依赖 runner 的默认时区（默认值会变，显式指定才不会随环境漂）。
 *
 * ## 退出码
 *
 *   0 = 两个时区结论一致（且都是通过）
 *   1 = 有一个时区给出不一致/失败 —— **发现了真问题**
 *   2 = 环境问题（跑不起来 / 找不到 node）
 *
 * @module pcb-auto/test/tz-consistency
 */

import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(join(dirname(fileURLToPath(import.meta.url)), '..'))

/** 两个必须得到同一结论的时区：作者所在时区 + CI runner 的默认时区。 */
const ZONES = [
  { tz: 'Asia/Shanghai', note: '作者机器（本仓库所有 as-of 的书写时区）' },
  { tz: 'UTC', note: 'GitHub Actions runner 的默认时区' },
]

/** 要跨时区复跑的闸门（只挑**读文档里的时间串**、因而对时区敏感的那些）。 */
const GATES = ['test/numbers-consistency.mjs']

const line = '─'.repeat(66)
process.stdout.write(`\n${line}\n  TZ-CONSISTENCY · 同一份文档在不同时区必须同一结论\n${line}\n`)

/*
 * 自证：两个子进程必须真的看到**不同的**时区偏移。
 * 否则一旦 `TZ` 被忽略（某些平台 / 某些 Node 版本），两个子进程其实跑在同一个时区里，
 * 这条闸门就会**永远 PASS 且什么都没验证** —— 那比没有闸门更糟。
 * 这里用 `getTimezoneOffset()` 现问一次，不猜（它返回「本地比 UTC 早多少分钟」，东八区 = -480）。
 */
const tzOffsetOf = (tz) => {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(new Date().getTimezoneOffset()))'], {
    encoding: 'utf8',
    env: { ...process.env, TZ: tz },
  })
  if (r.error || r.status !== 0) return null
  const n = Number((r.stdout || '').trim())
  return Number.isFinite(n) ? n : null
}
const offsets = ZONES.map((z) => ({ tz: z.tz, offset: tzOffsetOf(z.tz) }))
const distinctOffsets = new Set(offsets.filter((o) => o.offset !== null).map((o) => o.offset))

const outcomes = []
let envProblem = null

for (const gate of GATES) {
  for (const z of ZONES) {
    const r = spawnSync(process.execPath, [gate], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, TZ: z.tz },
    })
    if (r.error) {
      envProblem = `无法启动 ${gate}：${r.error.message}`
      break
    }
    const exit = r.status
    // 只把「结论」层的东西抓出来，避免整页噪音
    const summary =
      (r.stdout || '')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => /^(NUMBERS-CONSISTENCY|SYNTAX|DOC-)/.test(l))
        .pop() || '(无总结行)'
    const fails = (r.stdout || '')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^(FAIL|✗)/.test(l))
      .slice(0, 5)

    outcomes.push({ gate, tz: z.tz, note: z.note, exit, summary, fails })
  }
  if (envProblem) break
}

if (envProblem) {
  process.stderr.write(`\n[env] ${envProblem}\n`)
  process.stderr.write('\n这是「环境跑不起来」，不是「发现了不一致」，所以退出 2。\n\n')
  process.exit(2)
}

// 两个时区若拿到同一个偏移，说明 TZ 没生效 —— 这条闸门就是空转，必须自己说清。
if (distinctOffsets.size < 2) {
  process.stderr.write(
    `\n[env] 两个时区拿到了相同的 UTC 偏移（${offsets.map((o) => `${o.tz}=${o.offset}`).join(' / ')}）。\n` +
      `  这说明 TZ 环境变量没被 Node 采纳，本次「跨时区比对」其实什么都没比对。\n` +
      `  按约定归为环境问题（退出 2），**不当作通过**。\n\n`,
  )
  process.exit(2)
}

for (const o of outcomes) {
  process.stdout.write(`  ${o.exit === 0 ? 'PASS' : 'FAIL'}  ${o.tz.padEnd(15)} ${o.gate}\n`)
  process.stdout.write(`        ${o.summary}\n`)
  for (const f of o.fails) process.stdout.write(`        ⚠ ${f}\n`)
}

const exits = [...new Set(outcomes.map((o) => o.exit))]
const summaries = [...new Set(outcomes.map((o) => o.summary))]

// 判据两条都要满足：
//   1) 每个时区都是「通过」（exit 0）；
//   2) 两个时区的总结行**逐字相同** —— 结论一样，不是「都恰好非 0」。
const allPass = exits.length === 1 && exits[0] === 0
const sameConclusion = summaries.length === 1

process.stdout.write(`\n${line}\n`)
if (!allPass || !sameConclusion) {
  process.stdout.write(`  TZ-CONSISTENCY=FAIL\n`)
  if (!allPass) {
    // 两种失败要分开说，否则会给出**误导性**的诊断：
    //   - 退出码不同  → 典型的时区依赖 bug
    //   - 退出码相同  → 只是闸门本身在两种时区下都失败了（内容问题），跟时区无关
    const codeSet = [...new Set(outcomes.map((o) => o.exit))]
    if (codeSet.length > 1) {
      process.stdout.write(`  不同时区给出了不同的退出码：${outcomes.map((o) => `${o.tz}=${o.exit}`).join(' / ')}\n`)
      process.stdout.write(`  这几乎总是「代码里某处按本机时区解释了不带时区的时间串」。\n`)
      process.stdout.write(`  修法：显式带时区（+08:00 / Z），或在解析器里给无时区串一个**确定的**默认时区。\n`)
    } else {
      process.stdout.write(
        `  两个时区的退出码**相同**（都是 ${codeSet[0]}）—— 这不是时区问题，` +
          `是被测闸门本身没通过（内容/断言问题）。先按 ${outcomes[0].gate} 自己的报错去修。\n`,
      )
    }
  }
  if (!sameConclusion) {
    process.stdout.write(`  退出码相同但总结行不同：\n`)
    for (const o of outcomes) process.stdout.write(`    ${o.tz}: ${o.summary}\n`)
  }
  process.stdout.write(`${line}\n\n`)
  process.exit(1)
}

const offsetText = offsets.map((o) => `${o.tz}=${o.offset}min`).join(' / ')
process.stdout.write(
  `  TZ-CONSISTENCY=PASS  ${ZONES.length} 个时区（${ZONES.map((z) => z.tz).join(' / ')}）结论逐字一致\n` +
    `    UTC 偏移实测：${offsetText}（两者不同 → TZ 确实生效，不是空转）\n` +
    `  说明：这条闸门只覆盖「读文档时间串」的闸门；不覆盖产物构建（那不需要时区一致性）。\n${line}\n\n`,
)
process.exit(0)
