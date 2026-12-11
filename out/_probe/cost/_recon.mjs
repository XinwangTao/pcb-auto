// 侦察用（不是量具本体）：看 Gerber.zip 里的板框 / 钻孔 / 层数与 _run.json 声明尺寸的关系。
// 量具本体是 test/cost-tier.mjs；本文件只为写 REPORT.md 时核对口径，可随时删。
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const require = createRequire(import.meta.url)
const fab = require(join(ROOT, 'scripts', 'fabcheck.js'))
const { readZip, parseGerber, parseDrill } = fab

const MM_PER_MIL = 0.0254
const dirs = readdirSync(join(ROOT, 'out'))
  .filter((n) => existsSync(join(ROOT, 'out', n, '_run.json')))
  .sort()

const rows = []
for (const n of dirs) {
  const d = join(ROOT, 'out', n)
  const run = JSON.parse(readFileSync(join(d, '_run.json'), 'utf8'))
  const zPath = join(d, 'Gerber.zip')
  const row = { dir: n, declW: run.boardWidthMil, declH: run.boardHeightMil }
  if (!existsSync(zPath)) { row.gko = 'NO_ZIP'; rows.push(row); continue }
  let z
  try { z = readZip(readFileSync(zPath)) } catch (e) { row.gko = 'BAD_ZIP:' + e.message; rows.push(row); continue }
  const names = [...z.keys()]
  const byExt = new Map()
  for (const nm of names) {
    const m = /\.([A-Za-z0-9]+)$/.exec(nm)
    if (m) byExt.set(m[1].toUpperCase(), nm)
  }
  row.exts = [...byExt.keys()].sort().join(',')
  const gkoName = byExt.get('GKO')
  if (!gkoName) { row.gko = 'NO_GKO'; rows.push(row); continue }
  const g = parseGerber(z.get(gkoName).toString('utf8'))
  const xs = g.coords.map((c) => c.x), ys = g.coords.map((c) => c.y)
  if (!xs.length) { row.gko = 'NO_COORDS'; rows.push(row); continue }
  row.gkW = Math.max(...xs) - Math.min(...xs)
  row.gkH = Math.max(...ys) - Math.min(...ys)
  // 铜层：GTL/GBL + 内层 G1..G32（本仓库只出 2 层，但数出来才算量到）
  row.copper = ['GTL', 'GBL', ...Array.from({ length: 32 }, (_, i) => 'G' + (i + 1))].filter((e) => byExt.has(e)).length
  // 钻孔：口径照 fabcheck.js 的 isDrillName（.DRL / .NC / .DRR / 名字像 drill 的 .TXT）
  const drillNames = names.filter((nm) => /\.(DRL|NC|DRR)$/i.test(nm))
  row.drillFiles = drillNames.length
  let marks = 0
  let slots = 0
  for (const dn of drillNames) {
    try { const dd = parseDrill(z.get(dn).toString('utf8')); marks += dd.marks.length; slots += dd.slots.length } catch (e) { row.drillErr = String(e.message).slice(0, 60) }
  }
  row.holes = marks
  row.slots = slots
  row.mm = {
    declW: +(run.boardWidthMil * MM_PER_MIL).toFixed(3),
    declH: +(run.boardHeightMil * MM_PER_MIL).toFixed(3),
    gkW: +row.gkW.toFixed(3),
    gkH: +row.gkH.toFixed(3),
  }
  rows.push(row)
}

const bad = rows.filter((r) => typeof r.gko === 'string')
console.log('总目录:', rows.length, ' Gerber 缺/坏:', bad.length, bad.map((b) => b.dir + ':' + b.gko))
const ok = rows.filter((r) => typeof r.gkW === 'number')
console.log('可量板框:', ok.length)
// GKO 与声明尺寸的差（mil 换算后）
const diffs = ok.map((r) => ({ dir: r.dir, dw: +(r.mm.gkW - r.mm.declW).toFixed(3), dh: +(r.mm.gkH - r.mm.declH).toFixed(3) }))
const big = diffs.filter((x) => Math.abs(x.dw) > 0.05 || Math.abs(x.dh) > 0.05)
console.log('GKO 与 _run.json 声明差 >0.05mm 的:', big.length)
console.log(big.slice(0, 10))
console.log('铜层分布:', [...new Set(ok.map((r) => r.copper))].sort())
const holeCounts = ok.map((r) => r.holes)
holeCounts.sort((a, b) => a - b)
console.log('孔数 min/med/max:', holeCounts[0], holeCounts[holeCounts.length >> 1], holeCounts[holeCounts.length - 1])
console.log('零孔目录:', ok.filter((r) => r.holes === 0).length, ok.filter((r) => r.holes === 0).map((r) => r.dir).slice(0, 5))
console.log('exts 集合样本:', [...new Set(ok.map((r) => r.exts))].slice(0, 3))
