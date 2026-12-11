// 一次性量具：逐个跑本轮 6 个新测试，记「退出码 + 耗时（秒）」，写 timing.json。
// 只写 out/_probe/integration/ 下的东西；测试自身带 --no-write / --out 指到这里，
// 避免把计划外的产物写进仓库其它位置。
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const NODE = process.execPath

const CASES = [
  { key: 'board-class-gate', argv: ['test/board-class-gate.mjs'], note: '主入口（无参数）' },
  { key: 'monotonic-ladder-gate', argv: ['test/monotonic-ladder-gate.mjs'], note: '主入口（无参数）' },
  { key: 'monotonic-ladder-gate+selftest', argv: ['test/monotonic-ladder-gate.mjs', '--selftest'], note: '--selftest' },
  { key: 'monotonic-ladder-wire-gate', argv: ['test/monotonic-ladder-wire-gate.mjs'], note: '主入口（若文件存在）' },
  { key: 'determinism-probe', argv: ['test/determinism-probe.mjs', '--no-write', '--json'], note: '主入口 --no-write（扫全库）' },
  { key: 'determinism-probe+selftest', argv: ['test/determinism-probe.mjs', '--selftest'], note: '--selftest' },
  { key: 'judgment-recall', argv: ['test/judgment-recall.mjs', '--out', join(HERE, '_judgment-recall.json')], note: '主入口 --out（指到集成目录）' },
  { key: 'judgment-recall+selftest', argv: ['test/judgment-recall.mjs', '--selftest'], note: '--selftest' },
  { key: 'cost-tier', argv: ['test/cost-tier.mjs', '--no-write'], note: '主入口 --no-write' },
]

const out = []
for (const c of CASES) {
  const t0 = Date.now()
  const r = spawnSync(NODE, c.argv, { cwd: ROOT, encoding: 'utf8', timeout: 900000, maxBuffer: 64 * 1024 * 1024 })
  const ms = Date.now() - t0
  const code = r.status === null ? -1 : r.status
  const rec = { key: c.key, argv: c.argv.join(' '), note: c.note, exit: code, ms, sec: +(ms / 1000).toFixed(2) }
  out.push(rec)
  console.log(`MEASURE ${c.key}\texit=${code}\tsec=${rec.sec}`)
  const tail = `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n').slice(-3).join(' | ')
  console.log(`        ${tail.slice(0, 300)}`)
  writeFileSync(join(HERE, 'timing.json'), JSON.stringify(out, null, 2))
}
console.log('DONE')
