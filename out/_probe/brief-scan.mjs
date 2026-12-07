#!/usr/bin/env node
/**
 * brief-scan.mjs —— `scripts/brief-check.js` 的语料扫描量具
 *
 * 它**不做通过率**。原因是分母会变：
 *   `out\` 会被 `run-overnight.ps1` 每 3 轮调 `scripts\cleanup.ps1` 清理
 *   （保留最新 40 个 + 每个设计名最新 1 个）。
 * 同一个 `out\` 在 settle 0 / 180 / 实时扫描下会给出三个都成立的目录数。
 * 所以本量具只做一件事：**在明确写出的分母与时刻下，报各判定的计数**。
 *
 * 三态（与 test/ 下其它闸门一致）：
 *   0 = 扫完了，读数已打印
 *   1 = 扫描本身发现了不一致（本量具不用：它只报数，不下判决）
 *   2 = 没能测量（没有 out\、没有候选目录、node 起不来）
 *
 * 用法：
 *   node out/_probe/brief-scan.mjs [--settle 180] [--json]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..')
const OUT = join(ROOT, 'out')
const SCRIPT = join(ROOT, 'scripts', 'brief-check.js')

const args = process.argv.slice(2)
const jsonMode = args.includes('--json')
const si = args.indexOf('--settle')
const SETTLE = si >= 0 ? Number(args[si + 1]) : 180

if (!existsSync(OUT)) {
  console.error('[无法测量] 没有 out\\ 目录')
  process.exit(2)
}
if (!existsSync(SCRIPT)) {
  console.error('[无法测量] 找不到 scripts/brief-check.js')
  process.exit(2)
}

/** 候选目录 = 同时有「原计划」与「交付物」的 run。 */
const cands = []
for (const name of readdirSync(OUT)) {
  if (name.startsWith('_')) continue
  const d = join(OUT, name)
  let st
  try { st = statSync(d) } catch { continue }
  if (!st.isDirectory()) continue
  const snap = join(d, '_design.snapshot.json')
  const nl = join(d, 'Netlist.json')
  if (!existsSync(snap) || !existsSync(nl)) continue
  // settle：目录最后修改时间距今必须 ≥ SETTLE 秒，否则「在飞」
  const ageS = (Date.now() - st.mtimeMs) / 1000
  if (ageS < SETTLE) continue
  cands.push(d)
}

if (cands.length === 0) {
  // 「dirs: 0 不是全部通过，是没有样本」——这条踩过，所以显式归 2
  console.error(`[无法测量] out\\ 下没有同时具备 _design.snapshot.json 与 Netlist.json 且已静默 ${SETTLE}s 的目录`)
  console.error('           这不等于「全部通过」，是「没有样本」')
  process.exit(2)
}

const tally = { 0: 0, 1: 0, 2: 0, other: 0 }
const substituted = []
const valueConflicts = []
let failedToRun = 0

for (const d of cands) {
  let code = null
  let stdout = ''
  try {
    stdout = execFileSync(process.execPath, [SCRIPT, d, '--vs-design', '--json'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024,
    })
    code = 0
  } catch (e) {
    if (e.status === null || e.status === undefined) { failedToRun++; continue }
    code = e.status
    stdout = String(e.stdout || '')
  }
  if (code in tally) tally[code]++
  else tally.other++

  // 收集漂移读数（stdout 里可能有多个 JSON 文档）
  let depth = 0, buf = ''
  for (const ch of stdout) {
    buf += ch
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        try {
          const o = JSON.parse(buf)
          if (o.drift) {
            if (o.drift.substituted?.length) {
              substituted.push({ run: o.drift.target, items: o.drift.substituted })
            }
            if (o.drift.valueDiff?.length) {
              valueConflicts.push({ run: o.drift.target, items: o.drift.valueDiff })
            }
          }
        } catch { /* 非 JSON 片段，跳过 */ }
        buf = ''
      }
    }
  }
}

const nowIso = new Date().toISOString()
if (jsonMode) {
  console.log(JSON.stringify({
    asOf: nowIso, settleSeconds: SETTLE, denominator: cands.length,
    exits: tally, substitutedRuns: substituted.length, valueConflictRuns: valueConflicts.length,
    failedToRun, substituted, valueConflicts,
  }, null, 1))
} else {
  console.log(`时刻 ${nowIso}，settle ${SETTLE}s，实时扫描`)
  console.log(`分母：out\\ 下同时具备 _design.snapshot.json + Netlist.json 且已静默 ${SETTLE}s 的目录 = ${cands.length}`)
  console.log(`  0 = 想法每一条都在板上      : ${tally[0]}`)
  console.log(`  1 = 至少一条确实没做到      : ${tally[1]}`)
  console.log(`  2 = 没法测（缺设计源等）    : ${tally[2]}`)
  if (tally.other) console.log(`  其他退出码                  : ${tally.other}`)
  if (failedToRun) console.log(`  起不来（未计入分母）        : ${failedToRun}`)
  console.log(`换料（同一位号、不同料号）的目录：${substituted.length} / ${cands.length}`)
  for (const s of substituted.slice(0, 8)) {
    console.log(`  ${s.run.slice(0, 46)}  ` +
      s.items.slice(0, 3).map((i) => `${i.des} ${i.designLcsc}->${i.builtLcsc}`).join(', '))
  }
  console.log(`值确实冲突（归一后仍不同）的目录：${valueConflicts.length} / ${cands.length}`)
  for (const v of valueConflicts.slice(0, 8)) {
    console.log(`  ${v.run.slice(0, 46)}  ` +
      v.items.slice(0, 3).map((i) => `${i.des} ${i.designValue}->${i.builtValue}`).join(', '))
  }
}
