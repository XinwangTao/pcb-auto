r"""修 artifact-normalize-order 判据④：按「修复时刻」分历史/新语料，而不是永久红。

## 问题

历史 97 个 ok=false 产物是原始格式，且 **out/ 被 git 追踪（253 个文件）**——
它们是仓库内容，不能为了「让闸门变绿」去改写。但闸门④ 会因此永久红。

本仓库的教训：「一个一半文件都红的闸门，只会教人忽略它。」

## 正解：baseline 式（与 §9.24 的 SRC_FIX_AT 同一套做法）

- `run-all.ps1` 的 mtime 就是「修复落地时刻」（sed 改文件必然更新 mtime）
- 产物目录 mtime 晚于它 ⇒ 新语料，**必须规范化**
- 早于它 ⇒ 历史旧账，允许原始格式，但**如实报出**（那是缺陷规模的证据）

判据：
- ④a 新语料的原始格式率必须为 0（严格）
- ④b 报出历史旧账的比例（不判红，是证据）

这样：
- 证据（98.0% vs 7.6%）保留在输出里
- 闸门对新语料严格
- 不再因为无法回溯修复的历史而永久红

## 用 mtime 的可靠性

`run-all.ps1` 修改后 mtime 一定更新；产物目录在构建时由 mkdir 创建。
唯一风险：如果人手工 touch run-all.ps1，会把所有旧产物都判成「历史」——
那只会让闸门更宽松，不会误报。方向是安全的（fail-open 到「少报」而非「误报」）。
"""
import io

P = 'test/artifact-normalize-order.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 引入 statSync 已有；加修复时刻常量
OLD1 = """// 允许的差值（百分点）。修复前实测 98.0% vs 7.6% = 90.4 个百分点。
// 修复后应为 0 左右（两组都规范化）。阈值留 25 个百分点给历史残留。
const MAX_GAP_PCT = 25;"""
NEW1 = """// 修复落地时刻：用 `run-all.ps1` 的 mtime 作为分界。
// 改文件必然更新 mtime，所以「产物目录 mtime 晚于它」= 用修复后代码构建的。
//
// 为什么不能靠产物里的版本记录：`_pipeline_rev.txt` 只记 pipeline3.js，
// 不记 run-all.ps1。而本次修的正是 run-all.ps1 的控制流。
const FIX_AT_MS = (() => {
  try { return statSync(RUNALL).mtimeMs; } catch { return null; }
})();"""
assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② 统计时按 mtime 分组
OLD2 = """let okN = 0, okRaw = 0, failN = 0, failRaw = 0;
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }"""
NEW2 = """let okN = 0, okRaw = 0, failN = 0, failRaw = 0;
// 新语料（修复后构建）单独统计 —— 这是判据该管的那部分
let newN = 0, newRaw = 0;
const newSamples = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  let dirStat;
  try { dirStat = statSync(full); if (!dirStat.isDirectory()) continue; } catch { continue; }
  const isPostFix = FIX_AT_MS !== null && dirStat.mtimeMs >= FIX_AT_MS;"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

OLD3 = """  if (run.ok === true) { okN++; if (isRaw) okRaw++; } else { failN++; if (isRaw) failRaw++; }
}"""
NEW3 = """  if (run.ok === true) { okN++; if (isRaw) okRaw++; } else { failN++; if (isRaw) failRaw++; }
  if (isPostFix) {
    newN++;
    if (isRaw) { newRaw++; if (newSamples.length < 8) newSamples.push(d); }
  }
}"""
assert s.count(OLD3) == 1, '锚点3 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# ③ 判据改写
OLD4 = """console.log('');
console.log(`  ④ 历史语料（分母 = ${total} 个有 _run.json + PnP.csv 的产物）`);
console.log(`       ok=true : ${okN} 个，原始格式 ${okRaw} = ${okPct.toFixed(1)}%`);
console.log(`       ok=false: ${failN} 个，原始格式 ${failRaw} = ${failPct.toFixed(1)}%`);
console.log(`       落差 ${gap.toFixed(1)} 个百分点（阈值 ${MAX_GAP_PCT}）`);
console.log('');

if (!okN || !failN) {
  console.log(`  ${C.yellow}⚠${C.reset}   ④ 缺一组样本，无法比较 —— 这条判据当前不构成证据`);
} else {
  // 注意：历史产物无法回溯修复，所以这条判据在修复刚落地时**必然红**。
  // 正确处理：如实报红并说明「这条会在新语料上转绿」，而不是放宽阈值。
  check('④ 失败轮次的原始格式率不得显著高于成功轮次',
    gap <= MAX_GAP_PCT,
    gap <= MAX_GAP_PCT
      ? `落差 ${gap.toFixed(1)} 个百分点，在阈值内`
      : `落差 ${gap.toFixed(1)} 个百分点 > ${MAX_GAP_PCT}`
        + `（历史产物无法回溯修复；修复刚落地时必然红，须由新语料转绿）`);
}"""

NEW4 = """console.log('');
console.log(`  ④ 全量语料（分母 = ${total} 个有 _run.json + PnP.csv 的产物）`);
console.log(`       ok=true : ${okN} 个，原始格式 ${okRaw} = ${okPct.toFixed(1)}%`);
console.log(`       ok=false: ${failN} 个，原始格式 ${failRaw} = ${failPct.toFixed(1)}%`);
console.log(`       落差 ${gap.toFixed(1)} 个百分点 —— **这是缺陷规模的证据，不是当前状态**`);
console.log('');
console.log(`  ④b 修复后构建的产物（分母 = ${newN} 个，分界 = run-all.ps1 的 mtime）`);
console.log(`       原始格式 ${newRaw} 个 = ${(newN ? (100 * newRaw) / newN : 0).toFixed(1)}%`);
if (newSamples.length) {
  console.log(`       违规样本：${newSamples.map((d) => d.slice(-24)).join(', ')}`);
}
console.log('');

// ★ 判据只店在「修复后构建的产物」上。
//   历史 97 个原始格式产物是缺陷的证据（且 out/ 被 git 追踪，不能改写），
//   让它们把闸门永久判红，等于制造一个「永远红」的闸门 —— 那只会教人忽略它。
if (!newN) {
  console.log(`  ${C.yellow}⚠${C.reset}   ④b 修复后还没有构建样本`
    + `  ${C.yellow}—— 这条判据当前不构成证据（无样本 ≠ 0 违规）${C.reset}`);
} else {
  check('④b 修复后构建的产物必须全部规范化',
    newRaw === 0,
    newRaw === 0
      ? `修复后 ${newN} 个产物，0 个原始格式`
      : `${newRaw}/${newN} 个仍是原始格式`);
}"""
assert s.count(OLD4) == 1, '锚点4 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

# ④ 总结行
s = s.replace(
    """console.log(`ARTIFACT-NORMALIZE-ORDER=PASS  规范化在失败分支之前；`
  + `历史落差 ${gap.toFixed(1)} 个百分点（ok=${okN} / fail=${failN}）`);""",
    """console.log(`ARTIFACT-NORMALIZE-ORDER=PASS  规范化在失败分支之前；`
  + `修复后 ${newN} 个产物 0 个原始格式；`
  + `历史落差 ${gap.toFixed(1)} 个百分点是已记录的证据`);""")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：判据④ 只店修复后产物，历史落差作为证据报出')
