// 复现 fabcheck-matrix 的 findRunDir（逐字同逻辑），打印两个红项各自选中的产物目录。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const outRoot = join(ROOT, 'out')

function findRunDir(designName) {
  const designPath = join(ROOT, 'designs', designName + '.json')
  if (!existsSync(designPath)) return null
  const want = JSON.parse(readFileSync(designPath, 'utf8'))
  const names = new Set([want.name, want.friendly].filter(Boolean))
  let best = null, bestM = 0
  for (const d of readdirSync(outRoot)) {
    if (d.startsWith('_')) continue
    const sub = join(outRoot, d)
    const snap = join(sub, '_design.snapshot.json')
    const rj = join(sub, '_run.json')
    if (!existsSync(snap) || !existsSync(rj)) continue
    let s
    try { s = JSON.parse(readFileSync(snap, 'utf8')) } catch { continue }
    if (!names.has(s.name)) continue
    const m = Date.parse(JSON.parse(readFileSync(rj, 'utf8')).generatedAt || 0) || 0
    if (m >= bestM) { bestM = m; best = sub }
  }
  return best
}

for (const name of ['esp32-usbc', 'esp32-usbc-esd']) {
  const design = JSON.parse(readFileSync(join(ROOT, 'designs', name + '.json'), 'utf8'))
  const dir = findRunDir(name)
  console.log('==', name)
  console.log('   design.name =', design.name, '| friendly =', design.friendly)
  console.log('   selected dir =', dir ? dir.replace(ROOT + '\\', '') : '(none)')
  if (dir) {
    const rj = JSON.parse(readFileSync(join(dir, '_run.json'), 'utf8'))
    console.log('   generatedAt =', rj.generatedAt)
    const mh = join(dir, '_mounting-holes.json')
    console.log('   _mounting-holes.json =', existsSync(mh) ? readFileSync(mh, 'utf8').replace(/\s+/g, ' ').slice(0, 400) : '(none)')
    // 候选目录（同名设计全部产物）
    const want = new Set([design.name, design.friendly].filter(Boolean))
    const cands = readdirSync(outRoot).filter((d) => {
      if (d.startsWith('_')) return false
      const snap = join(outRoot, d, '_design.snapshot.json')
      if (!existsSync(snap)) return false
      try { return want.has(JSON.parse(readFileSync(snap, 'utf8')).name) } catch { return false }
    })
    console.log('   同名产物目录数 =', cands.length)
    for (const c of cands) console.log('     -', c)
  }
}
