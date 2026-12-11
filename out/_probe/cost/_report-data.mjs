// 从 cost-tiers.last.json 里取 REPORT.md 要引用的具体读数（报告里的每个数字都能在这里重算）
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const j = JSON.parse(readFileSync(join(HERE, 'cost-tiers.last.json'), 'utf8'))
const R = j.rows
const f = (n, d = 2) => (n === null || n === undefined ? '-' : Number(n).toFixed(d))
const median = (a) => { const s = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[(s.length >> 1) - 1] + s[s.length >> 1]) / 2) : null }

console.log('asOf', j.asOf, '| dirs', j.denominator.dirsWithRunJson, '| measured', j.measured.total, '| unmeasured', j.measured.unmeasured)
console.log('settle', j.settleS, 'inFlight', j.denominator.inFlight.length, 'runJsonBad', j.denominator.runJsonParseFailures.length)
console.log('geometry gerber/declared:', j.measured.geometryGerber, '/', j.measured.geometryDeclaredFallback)
console.log('byAreaTier', JSON.stringify(j.byAreaTier))
console.log('byTier', JSON.stringify(j.byTier))

console.log('\n# 最大 8 块')
R.slice().sort((a, b) => b.areaMm2 - a.areaMm2).slice(0, 8).forEach((r) =>
  console.log(`  ${f(r.areaMm2, 1).padStart(8)}mm² ${f(r.wMm)}x${f(r.hMm)} long=${f(r.longSideMm)} comps=${String(r.components).padStart(2)} strat=${String(r.ladder.strategy)} ladder=${r.ladderRatio} fill=${r.courtyardRatio} ${r.dir}`))

console.log('\n# 长边 101.092 的板（= 100mm 线只超 1.092mm）')
const near = R.filter((r) => r.longSideMm > 100 && r.longSideMm <= 102)
console.log('n=', near.length, ' 面积范围', f(Math.min(...near.map((r) => r.areaMm2)), 1), '..', f(Math.max(...near.map((r) => r.areaMm2)), 1))
console.log('  尺寸集合:', JSON.stringify([...new Set(near.map((r) => `${r.wMm}x${r.hMm}`))]))
console.log('  strategy:', JSON.stringify(near.reduce((a, r) => { const k = String(r.ladder.strategy); a[k] = (a[k] || 0) + 1; return a }, {})))
console.log('  ladderRatio:', JSON.stringify(near.reduce((a, r) => { const k = String(r.ladderRatio); a[k] = (a[k] || 0) + 1; return a }, {})))
console.log('  设计名:', JSON.stringify([...new Set(near.map((r) => r.dir.replace(/-\d{8}-\d{6}$/, '')))]))

console.log('\n# 三个代表板')
const pickOne = (r) => ({
  dir: r.dir, w: r.wMm, h: r.hMm, area: r.areaMm2, tier: r.tier, areaTier: r.areaTier,
  comps: r.components, parts: r.partsPlaced, partsWithCourt: r.partsWithCourtyard,
  court: r.courtyardSumMm2, courtRatio: r.courtyardRatio, courtComplete: r.courtyardComplete,
  copper: r.copperBBoxMm2, copperDims: r.copperBBoxDims,
  sav: { hi: r.savings.hi, hiBasis: r.savings.hiBasis, lo: r.savings.lo, loBasis: r.savings.loBasis, compactScale: r.savings.compactScale, compactArea: r.savings.compactAreaMm2, compactTier: r.savings.compactAreaTier, crossTier: r.savings.crossTier, cropOnly: r.savings.cropOnly },
  shrinkToCheap: r.shrinkToCheap, strat: r.ladder.strategy, ladderRatio: r.ladderRatio,
})
const overRep = R.slice().sort((a, b) => b.areaMm2 - a.areaMm2)[0]
const baseLowFill = R.filter((r) => r.areaTier === 'within-100x100' && r.savings.lo > 0 && /^AI_/.test(r.dir) && r.savings.hi !== null).sort((a, b) => a.courtyardRatio - b.courtyardRatio)[0]
const cheapRep = R.filter((r) => r.tier === 'cheap' && /^AI_/.test(r.dir)).sort((a, b) => b.areaMm2 - a.areaMm2)[0]
for (const r of [overRep, baseLowFill, cheapRep]) console.log(JSON.stringify(pickOne(r), null, 1))

console.log('\n# 阶梯 vs snapshot 分歧 重合')
const ladderDirs = new Set(R.filter((r) => /^expand/i.test(String(r.ladder.strategy || '')) || (r.ladderRatio !== null && r.ladderRatio > 1.01)).map((r) => r.dir))
const disagree = R.filter((r) => r.snapshotMismatchMm && (Math.abs(r.snapshotMismatchMm.width) > 0.05 || Math.abs(r.snapshotMismatchMm.height) > 0.05)).map((r) => r.dir)
console.log('ladder', ladderDirs.size, 'snapshot分歧', disagree.length, '交集', disagree.filter((d) => ladderDirs.has(d)).length)
console.log('分歧但不在 ladder:', JSON.stringify(disagree.filter((d) => !ladderDirs.has(d)).slice(0, 6)))
console.log('ladder 但无分歧:', ladderDirs.size - disagree.filter((d) => ladderDirs.has(d)).length)
console.log('# ladder 全库', JSON.stringify(j.ladder))

console.log('\n# 成因（over 档）')
j.causes.forEach((c) => console.log(` ${c.cause}: n=${c.n} share=${c.shareOfOverPct}% 例=${JSON.stringify(c.examples.map((e) => e.dir))}`))

console.log('\n# 孔数 / 层数 / 贴片面')
const hs = R.map((r) => r.holesUnique).filter((x) => x !== null).sort((a, b) => a - b)
console.log('孔数 min/p25/median/p75/max:', hs[0], hs[Math.floor(hs.length * 0.25)], hs[hs.length >> 1], hs[Math.floor(hs.length * 0.75)], hs[hs.length - 1])
console.log('孔数>100:', hs.filter((x) => x > 100).length, '>300:', hs.filter((x) => x > 300).length)
console.log('层数:', JSON.stringify(R.reduce((a, r) => { a[String(r.layers)] = (a[String(r.layers)] || 0) + 1; return a }, {})))
console.log('smtSides:', JSON.stringify(R.reduce((a, r) => { a[String(r.smtSides)] = (a[String(r.smtSides)] || 0) + 1; return a }, {})))
const esc = R.filter((r) => r.tier !== ({ 'within-50x50': 'cheap', 'within-100x100': 'base', 'over-100x100': 'over' })[r.areaTier])
console.log('tier 与面积档不一致的板:', esc.length)

console.log('\n# 面积/成本 中位数（全库与各档）')
console.log('整个语料:', JSON.stringify(j.entireArea))
console.log('courtyard 覆盖率中位数:', j.savings.courtyardCoverageMedianPct, '%  complete:', j.savings.courtyardComplete, 'incomplete:', j.savings.courtyardIncomplete)

console.log('\n# 可疑/边界')
console.log('unmeasured:', JSON.stringify(j.unmeasured))
console.log('geometryDeclaredFallbackDirs:', JSON.stringify(j.measured.geometryDeclaredFallbackDirs))
console.log('snapshot vs GKO 分歧 examples:', JSON.stringify(j.dimsAgreement.vsSnapshot.examples))
console.log('run.json vs GKO 分歧 examples:', JSON.stringify(j.dimsAgreement.vsRunJson.examples))
console.log('换档:', JSON.stringify(j.dimsAgreement.tierSensitivityToDeclared))

console.log('\n# 面积档里最长的板 / 最窄的板')
const narrow = R.slice().sort((a, b) => (a.longSideMm / Math.min(a.wMm, a.hMm)) - (b.longSideMm / Math.min(b.wMm, b.hMm))).reverse().slice(0, 5)
narrow.forEach((r) => console.log(`  长宽比 ${f(r.longSideMm / Math.min(r.wMm, r.hMm), 2)} ${f(r.wMm)}x${f(r.hMm)} ${r.areaTier} ${r.dir}`))
