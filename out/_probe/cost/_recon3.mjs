// 侦察 3：place-audit 的对外契约在真实产物目录上的返回形状 + 单目录耗时。
import { readdirSync, existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { placeAudit } from '../../../core/place-audit.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const dirs = readdirSync(join(ROOT, 'out')).filter((n) => existsSync(join(ROOT, 'out', n, '_run.json'))).sort()
const sample = dirs.slice(0, 3).concat(dirs.slice(-2))
for (const n of sample) {
  const t0 = Date.now()
  const env = await placeAudit({ dir: join(ROOT, 'out', n) })
  const ms = Date.now() - t0
  console.log('===', n, ms + 'ms', 'ok=' + env.ok, env.error ? JSON.stringify(env.error.message).slice(0, 120) : '')
  if (env.ok) {
    const b = env.inputs.boardOutline
    const f = env.metrics.fill
    console.log('  board:', b.widthMm, 'x', b.heightMm, 'area', b.areaMm2, 'kind', b.areaKind, 'declared', JSON.stringify(b.declared), 'mismatch', JSON.stringify(b.mismatchMm))
    console.log('  fill: courtyardSum', f.courtyardSumMm2, 'ratio', f.courtyardRatio, 'complete', f.courtyardRatioComplete, 'top/bot', f.partsOnTop + '/' + f.partsOnBottom, 'missing', f.missingSizes.length)
    console.log('  cross:', JSON.stringify(env.inputs.crossCheck).slice(0, 200))
  }
}
// 全量耗时估算（只量前 20 个）
const t0 = Date.now()
let ok = 0, fail = 0
for (const n of dirs.slice(0, 20)) {
  const env = await placeAudit({ dir: join(ROOT, 'out', n) })
  if (env.ok) ok++; else fail++
}
console.log('20 dirs:', Date.now() - t0, 'ms ok', ok, 'fail', fail)
