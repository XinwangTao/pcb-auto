// 报告核对器：把 REPORT.md 里引用的每个可机检数字，跟 cost-tiers.last.json（以及
// --allow-declared 的另一份读数）对一遍。本页所有数字都是它校出来的。
// 用法: node out/_probe/cost/_verify-report.mjs
// 退出码: 0 = 全部对上；1 = 有偏差；2 = 读不到文件 / 读不到量具模块
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const jsonPath = join(HERE, 'cost-tiers.last.json')
const mdPath = join(HERE, 'REPORT.md')
if (!existsSync(jsonPath) || !existsSync(mdPath)) {
  console.error('缺 cost-tiers.last.json 或 REPORT.md —— 先跑 node test/cost-tier.mjs')
  process.exit(2)
}
const J = JSON.parse(readFileSync(jsonPath, 'utf8'))
const MD = readFileSync(mdPath, 'utf8')
const R = J.rows
let bad = 0
const check = (label, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    bad++
    console.log(`✗ ${label}: 报告=${JSON.stringify(expected)} 实测=${JSON.stringify(actual)}`)
  }
}

// ── 0. 三件套 ────────────────────────────────────────────────────────────
check('REPORT.md 引用的 as-of 就是 artifact 的 as-of', MD.includes(J.asOf), true)
check('分母', J.denominator.dirsWithRunJson, 279)
check('settle 后', J.denominator.afterSettle, 279)
check('在飞', J.denominator.inFlight.length, 0)
check('量到', J.measured.total, 275)
check('全部来自 Gerber', J.measured.geometryGerber, 275)
check('unmeasured', J.measured.unmeasured, 4)
check('unmeasured 都声明了可用声明值', J.measured.unmeasuredWithDeclaredAvailable, 4)
check('allowDeclared 默认关闭', J.measured.allowDeclared, false)
check('默认口径不是宽口径', J.measured.geometryDeclaredFallback, 0)
check('unmeasured 原因都含 PnP.csv', J.unmeasured.every((u) => /PnP\.csv/.test(u.why)), true)
check('unmeasured 4 个目录名', J.unmeasured.map((u) => u.dir).sort(), [
  'AI_闭环步进驱动板_58pha76-20261207-002819',
  'AI_闭环步进驱动板_58pha76-20261207-104340',
  'ESP32S3_Wireless_Mic_V2-20261126-154422',
  'ESP32S3_Wireless_Mic_V4-20261208-104825',
].sort())
check('unmeasured 的声明尺寸', J.unmeasured.map((u) => `${u.declaredMm.widthMm}x${u.declaredMm.heightMm}`).sort(),
  ['101.092x71.12', '101.092x71.12', '25.4x93.98', '41.275x93.98'].sort())
check('不同设计 77', J.measured.distinctDesigns, 77)

// ── 2. 主表 ──────────────────────────────────────────────────────────────
const A = J.byAreaTier
check('50x50 块数/占比/设计/中位数', [A['within-50x50'].n, A['within-50x50'].sharePct, A['within-50x50'].distinctDesigns, A['within-50x50'].areaMm2.median], [77, 28, 51, 903.2])
check('50x50 面积 min..max', [A['within-50x50'].areaMm2.min, A['within-50x50'].areaMm2.max], [406.5, 1878.6])
check('50x50 proxy 中位数', A['within-50x50'].costProxy.median, 1.02)
check('100x100 块数/占比/设计/中位数', [A['within-100x100'].n, A['within-100x100'].sharePct, A['within-100x100'].distinctDesigns, A['within-100x100'].areaMm2.median], [130, 47.3, 27, 3103.2])
check('100x100 面积 min..max', [A['within-100x100'].areaMm2.min, A['within-100x100'].areaMm2.max], [1935.5, 6503.2])
check('100x100 proxy 中位数', A['within-100x100'].costProxy.median, 1.377)
check('over 块数/占比/设计/中位数', [A['over-100x100'].n, A['over-100x100'].sharePct, A['over-100x100'].distinctDesigns, A['over-100x100'].areaMm2.median], [68, 24.7, 7, 7659.3])
check('over 面积 min..max', [A['over-100x100'].areaMm2.min, A['over-100x100'].areaMm2.max], [4848.8, 10161.3])
check('over proxy 中位数', A['over-100x100'].costProxy.median, 3.552)
check('全库面积中位数', J.entireArea.areaMm2.median, 3103.2)
check('全库面积 min/max', [J.entireArea.areaMm2.min, J.entireArea.areaMm2.max], [406.5, 10161.3])
check('proxy 比 ≈3.5', Math.round((A['over-100x100'].costProxy.median / A['within-50x50'].costProxy.median) * 10) / 10, 3.5)
check('byTier 与面积档块数一致', ['within-50x50', 'within-100x100', 'over-100x100'].map((k) => J.byTier[({ 'within-50x50': 'cheap', 'within-100x100': 'base', 'over-100x100': 'over' })[k]].n), [77, 130, 68])
check('层层 2 层（275）', R.filter((r) => r.layers === 2).length, 275)
check('贴片单面（275）', R.filter((r) => r.smtSides === 1).length, 275)

// ── 3. 成因 / 阶梯 / 分歧 ────────────────────────────────────────────────
const causes = Object.fromEntries(J.causes.map((c) => [c.cause, c]))
check('ladder-expand 34 / 50.0%', [causes['ladder-expand'].n, causes['ladder-expand'].shareOfOverPct], [34, 50])
check('many-components 33 / 48.5%', [causes['many-components'].n, causes['many-components'].shareOfOverPct], [33, 48.5])
check('low-fill 1 / 1.5%', [causes['low-fill'].n, causes['low-fill'].shareOfOverPct], [1, 1.5])
check('other 不存在', causes.other === undefined, true)
check('ladder 120', J.ladder.n, 120)
check('ladder 43.6%', Math.round((100 * J.ladder.n) / 275 * 10) / 10, 43.6)
check('ladder 1.25=59 / 1.5625=49', [J.ladder.ratioHistogram['1.25'], J.ladder.ratioHistogram['1.5625']], [59, 49])
check('ladder 舍入家族 7+1+1', ['1.2503', '1.5633', '1.2501'].map((k) => J.ladder.ratioHistogram[k]), [7, 1, 1])
check('ladder =1 与无记录', [J.ladder.ratioHistogram['1'], J.ladder.ratioHistogram['(无首次尝试记录)']], [1, 2])
check('GKO vs _run.json 分歧 7', J.dimsAgreement.vsRunJson.n, 7)
check('GKO vs snapshot 分歧 120', J.dimsAgreement.vsSnapshot.n, 120)
check('换档 5', J.dimsAgreement.tierSensitivityToDeclared.flip, 5)
const ladderDirs = new Set(R.filter((r) => /^expand/i.test(String(r.ladder.strategy || '')) || (r.ladderRatio !== null && r.ladderRatio > 1.01)).map((r) => r.dir))
const disagreeDirs = R.filter((r) => r.snapshotMismatchMm && (Math.abs(r.snapshotMismatchMm.width) > 0.05 || Math.abs(r.snapshotMismatchMm.height) > 0.05)).map((r) => r.dir)
check('120 分歧中在阶梯集合里的 116', disagreeDirs.filter((d) => ladderDirs.has(d)).length, 116)
check('231232 的 run.json 差 70.79mm', Math.abs(J.dimsAgreement.vsRunJson.examples.find((e) => e.dir.includes('231232')).deltaMm.width), 70.79)
check('231232 的铜包络 125.649×70.051', (() => { const r = R.find((x) => x.dir.includes('231232')); return [r.copperBBoxDims.widthMm, r.copperBBoxDims.heightMm] })(), [125.649, 70.051])
const over = R.filter((r) => r.areaTier === 'over-100x100')
check('over 里面积没超 1e4 的 67', over.filter((r) => r.areaMm2 <= 10000).length, 67)
check('over 里面积超 1e4 的 1', over.filter((r) => r.areaMm2 > 10000).length, 1)
check('over 98.5%', over.filter((r) => r.areaMm2 <= 10000).length === 67 && Math.round((100 * 67) / 68 * 10) / 10, 98.5)
check('nearMiss100 32 / 1.092', [J.savings.nearMiss100.n, J.savings.nearMiss100.excessMmMin, J.savings.nearMiss100.excessMmMax], [32, 1.092, 1.092])
check('nearMiss50 3 / 0.8', [J.savings.nearMiss50.n, J.savings.nearMiss50.excessMmMin, J.savings.nearMiss50.excessMmMax], [3, 0.8, 0.8])
const n101 = over.filter((r) => r.longSideMm > 100 && r.longSideMm <= 102)
check('101.092×71.12 的块数（量到的）', n101.length, 32)
check('101.092 尺寸唯一', [...new Set(n101.map((r) => `${r.wMm}x${r.hMm}`))], ['101.092x71.12'])
check('101.092 面积唯一', [...new Set(n101.map((r) => r.areaMm2))], [7189.663])
check('101.092 的 strategy 只有 smart-fit 与 1 个空', n101.reduce((a, r) => { const k = String(r.ladder.strategy); a[k] = (a[k] || 0) + 1; return a }, {}), { 'smart-fit': 31, null: 1 })
check('101.092 的 ladderRatio 全是 1', [...new Set(n101.map((r) => r.ladderRatio))], [1])
check('101.092 设计名唯一', [...new Set(n101.map((r) => r.designName))], ['AI_闭环步进驱动板_58pha76'])
check('101.092 = 3980 mil', Math.round(101.092 / 0.0254), 3980)
check('长宽比最大 7.23', Math.round(Math.max(...R.map((r) => r.longSideMm / Math.min(r.wMm, r.hMm))) * 100) / 100, 7.23)
check('over 档同一设计 59', over.filter((r) => r.designName === 'AI_闭环步进驱动板_58pha76').length, 59)
check('该设计在分布里 60 块（+2 个 unmeasured = 62 个目录）', R.filter((r) => r.designName === 'AI_闭环步进驱动板_58pha76').length + J.unmeasured.filter((u) => u.dir.includes('58pha76')).length, 62)
check('7/77 ≈ 9%', Math.round((100 * 7) / 77), 9)
check('over 档自述 ok=true 39', over.filter((r) => r.selfOk === true).length, 39)

// ── 4. 三界 / 差距 / 派生阈值 ─────────────────────────────────────────────
const S = J.savings
check('cropOnly 中位数 0.0291（275 块）', [S.cropOnlyMedian, S.cropOnlyMeasured], [0.0291, 275])
check('lo 中位数 0.6062 / 触发 177', [S.loMedian, S.loTriggered], [0.6062, 177])
check('跨档 76 / 没跨 101', [S.crossTier, S.loTriggered - S.crossTier], [76, 101])
check('hi 中位数 0.9012', S.hiMedian, 0.9012)
check('courtyard 完整 95 / 34.5%', [S.courtyardComplete, Math.round((100 * S.courtyardComplete) / 275 * 10) / 10], [95, 34.5])
check('courtyard 不完整 180', S.courtyardIncomplete, 180)
check('courtyard 覆盖率中位数 80', S.courtyardCoverageMedianPct, 80)
check('over 档 courtyard 完整 0 块', over.filter((r) => r.courtyardComplete === true).length, 0)
check('gapToCheap n/median/max', [S.gapToCheapCeilingMm2.n, S.gapToCheapCeilingMm2.median, S.gapToCheapCeilingMm2.max], [177, 1379, 7661.3])
check('gapToBase n/median', [S.gapToBaseCeilingMm2.n, S.gapToBaseCeilingMm2.median], [1, 161.3])
check('base 纯长边 21 / 16.2%', [S.baseByLongSideOnly.n, S.baseByLongSideOnly.shareOfBasePct], [21, 16.2])
check('over 纯长边 67 / 98.5%', [S.overByLongSideOnly.n, S.overByLongSideOnly.shareOfOverPct], [67, 98.5])
check('派生阈值 80.645 / 161.29', [S.compactFloorReach.cheapMaxLongSideMm, S.compactFloorReach.baseMaxLongSideMm], [80.645, 161.29])
check('不可达 168 / 可达 107 / over 档 68', [S.compactFloorReach.cannotReachCheap, S.compactFloorReach.canReachCheap, S.compactFloorReach.cannotReachCheapInOverTier], [168, 107, 68])

// ── 4.2 三个代表板 ───────────────────────────────────────────────────────
const pick = (d) => R.find((r) => r.dir === d)
const B1 = pick('AI_闭环步进驱动板_51p9fc0-20261205-143132')
check('A 板框/面积/器件数', [B1.wMm, B1.hMm, B1.areaMm2, B1.components], [114.3, 88.9, 10161.27, 51])
check('A courtyard 21/50 与面积', [B1.partsWithCourtyard, B1.partsPlaced, B1.courtyardSumMm2], [21, 50, 598.281])
check('A 器件面积比 5.89%', Math.round((100 * B1.courtyardSumMm2) / B1.areaMm2 * 100) / 100, 5.89)
check('A 铜包络 9976.133 与比 1.019', [B1.copperBBoxMm2, Math.round((B1.areaMm2 / B1.copperBBoxMm2) * 1000) / 1000], [9976.133, 1.019])
check('A hi/lo/cropOnly', [B1.savings.hi, B1.savings.lo, B1.savings.cropOnly], [0.9411, 0.6156, 0.0182])
check('A 缩完 70.87×55.12 → 仍 base、跨档', [Math.round(B1.wMm * 0.62 * 100) / 100, Math.round(B1.hMm * 0.62 * 100) / 100, B1.savings.compactAreaTier, B1.savings.crossTier], [70.87, 55.12, 'within-100x100', 'yes'])
check('A 所需长边比 0.437445 / 0.62 不够', [B1.shrinkToCheap, B1.compactFloorCanReachCheap], [0.437445, false])
const B2 = pick('AI_纯分立-20261125-041749')
check('B 板框/面积', [B2.wMm, B2.hMm, B2.areaMm2], [79.858, 60.96, 4868.144])
check('B courtyard 19/19 与面积', [B2.partsWithCourtyard, B2.partsPlaced, B2.courtyardSumMm2], [19, 19, 110.956])
check('B 器件面积比 2.28%', Math.round((100 * B2.courtyardSumMm2) / B2.areaMm2 * 100) / 100, 2.28)
check('B 铜包络 4739.826 与比 1.027', [B2.copperBBoxMm2, Math.round((B2.areaMm2 / B2.copperBBoxMm2) * 1000) / 1000], [4739.826, 1.027])
check('B hi/lo/cropOnly', [B2.savings.hi, B2.savings.lo, B2.savings.cropOnly], [0.9772, 0.6156, 0.0264])
check('B 缩完 49.51×37.80 → cheap、跨档', [Math.round(B2.wMm * 0.62 * 100) / 100, Math.round(B2.hMm * 0.62 * 100) / 100, B2.savings.compactAreaTier, B2.savings.crossTier], [49.51, 37.8, 'within-50x50', 'yes'])
check('B 所需长边比 0.626111 / 0.62 够', [B2.shrinkToCheap, B2.compactFloorCanReachCheap], [0.626111, true])
const B3 = pick('ESP32S3_Wireless_Mic_V3-20261126-175901')
check('C 板框/面积', [B3.wMm, B3.hMm, B3.areaMm2], [41.275, 93.98, 3879.024])
check('C courtyard 26/26 与面积', [B3.partsWithCourtyard, B3.partsPlaced, B3.courtyardSumMm2], [26, 26, 914.03])
check('C 器件面积比 23.56%', Math.round((100 * B3.courtyardSumMm2) / B3.areaMm2 * 100) / 100, 23.56)
check('C 铜包络 3782.657 与比 1.025', [B3.copperBBoxMm2, Math.round((B3.areaMm2 / B3.copperBBoxMm2) * 1000) / 1000], [3782.657, 1.025])
check('C hi/lo/cropOnly', [B3.savings.hi, B3.savings.lo, B3.savings.cropOnly], [0.7644, 0.6156, 0.0248])
check('C 缩完 25.59×58.27 → 仍 base、不跨档', [Math.round(B3.wMm * 0.62 * 100) / 100, Math.round(B3.hMm * 0.62 * 100) / 100, B3.savings.compactAreaTier, B3.savings.crossTier], [25.59, 58.27, 'within-100x100', 'no'])
check('C 所需长边比 0.532028 / 0.62 不够', [B3.shrinkToCheap, B3.compactFloorCanReachCheap], [0.532028, false])
check('A/B/C compactScale 均 0.62', [B1.savings.compactScale, B2.savings.compactScale, B3.savings.compactScale], [0.62, 0.62, 0.62])

// ── 其它口径 ─────────────────────────────────────────────────────────────
const hs = R.map((r) => r.holesUnique).filter((x) => x !== null)
check('孔数最大 267 / >300 的 0 块', [Math.max(...hs), hs.filter((x) => x > 300).length], [267, 0])
const hf = R.map((r) => r.factors.holes)
check('孔因子 1.000..1.267', [Math.min(...hf), Math.max(...hf)], [1, 1.267])
check('tier != areaTier 的 0 块', R.filter((r) => r.tier !== { 'within-50x50': 'cheap', 'within-100x100': 'base', 'over-100x100': 'over' }[r.areaTier]).length, 0)
check('报告点名的 8 个目录都存在', [
  'AI_闭环步进驱动板_51p9fc0-20261205-143132', 'AI_ESP32_C3_最小系统_13pc12u-20261207-231232',
  'AI_闭环步进驱动板_58pha76-20261206-095037', 'AI_RP2040_系统-20261125-033939',
  'ESP32S3_Wireless_Mic_V2-20261126-152721', 'AI_纯分立-20261125-041749',
  'ESP32S3_Wireless_Mic_V3-20261126-175901', 'AI_闭环步进驱动板_58pha76-20261206-015656',
].map((d) => !!pick(d)), [true, true, true, true, true, true, true, true])

// ── 宽口径（--allow-declared）那一行也必须是真的，不能只是写在报告里 ────────
try {
  const { scanCorpus } = await import('../../../../../../test/cost-tier.mjs').catch(() =>
    import(new URL('../../../test/cost-tier.mjs', import.meta.url).href))
  const alt = await scanCorpus({ allowDeclared: true })
  check('--allow-declared → 279 块', alt.measured.total, 279)
  check('--allow-declared → 77/132/70', ['within-50x50', 'within-100x100', 'over-100x100'].map((k) => alt.byAreaTier[k].n), [77, 132, 70])
  check('--allow-declared → 声明回退 4 块', alt.measured.geometryDeclaredFallback, 4)
} catch (e) {
  bad++
  console.log(`✗ 跑不动 --allow-declared 口径（报告里写了这一行，必须能复算）：${e.message}`)
}

if (bad) { console.log(`\nREPORT-VERIFY=FAIL ${bad} 项`); process.exit(1) }
console.log(`REPORT-VERIFY=PASS（报告 ${MD.length} B；明细 ${R.length} 行 + unmeasured ${J.unmeasured.length}；as-of ${J.asOf}；两种口径都复算过）`)
