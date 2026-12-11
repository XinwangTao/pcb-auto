"""修 obstacle-geometry-honesty 的判据③：`contour` 是**历史证据**，不是新违规。

## 闸门第一次运行就量出了缺陷的规模

```
有 obsSrc 的遥测条数（分母）：210
  contour    147 条  70%   ← 那个不劳而获的默认值
  bbox        60 条  28.6% 伪几何
  slotHole     3 条  1.4%
```

**70% 的障碍物几何来源被打印成 `contour`，而其中大部分只是外接盒。**
这正是缺陷的规模 —— 但它存在于**改动前**的产物里，那些产物改不了。

## 所以判据③ 要改成 baseline 式

- `contour` 进 `DEPRECATED_SET`：历史产物允许有，**改后的产物不许有**
- 判据：`generatedAt > SRC_FIX_AT` 的产物里出现 `contour` ⇒ exit 1
- 同时如实报出「历史里 contour 占 X%」—— 那是缺陷规模的证据，不是失败

`SRC_FIX_AT` 必须写成声明式常量并带理由（这是本仓库的规矩：
已知修不好的旧账要登记，且登记项要能被「应该消失」验证）。
"""
import io

P = 'test/obstacle-geometry-honesty.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 闭集拆分 + 修复时刻常量
OLD1 = """// obsSrc 的合法取值闭集。新标签必须在这里登记 —— 否则闸门红。
const SRC_CLOSED_SET = ['line', 'via', 'pad-bbox', 'poly-unparsed', 'bbox', 'slotHole',
  'unlabeled', 'poly'];"""
NEW1 = """// obsSrc 的合法取值闭集。新标签必须在这里登记 —— 否则闸门红。
const SRC_CLOSED_SET = ['line', 'via', 'pad-bbox', 'poly-unparsed', 'bbox', 'slotHole',
  'unlabeled', 'poly'];

// `contour` 是**已废弃**的标签：它是 `obs.src || 'contour'` 这个默认值的产物，
// 而默认值不劳而获 —— 焊盘的外接盒也会被它打印成「轮廓」。
//
// 实测（本节闸门第一次运行，分母 210 条 obsSrc）：`contour` 占 147 条 = 70%。
// 那 70% 就是缺陷的规模，也是「默认值冒充测量」有多普遍的直接证据。
//
// 历史产物改不了，所以它们允许带 contour；**改后的产物一条都不许有**。
// SRC_FIX_AT 就是这个分界线：它是本次改动落地的时刻（ISO 8601）。
// 若将来发现晚于此时刻的产物仍带 contour，说明有别的分支还在造这个默认值。
const DEPRECATED_SET = new Set(['contour']);
const SRC_FIX_AT = '2026-12-07T21:10:00Z';"""
assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② 收集时按时间分组
OLD2 = """const counts = new Map();
let scanned = 0, withSrc = 0, pseudo = 0;
const samples = [];"""
NEW2 = """const counts = new Map();
let scanned = 0, withSrc = 0, pseudo = 0;
const samples = [];
const postFix = [];      // 改动后产物里出现的 obsSrc
const deprecatedHits = [];  // 改动后产物里出现的废弃标签"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

OLD3 = """  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  for (const e of (lg.entries || [])) {"""
NEW3 = """  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }

  // 该产物的生成时刻（用于判断是否晚于修复点）
  let genAt = null;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    genAt = r.generatedAt || null;
  } catch { /* 无 _run.json */ }
  const isPostFix = genAt ? (Date.parse(genAt) > Date.parse(SRC_FIX_AT)) : false;

  for (const e of (lg.entries || [])) {"""
assert s.count(OLD3) == 1, '锚点3 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

OLD4 = """    withSrc++;
    counts.set(os, (counts.get(os) || 0) + 1);"""
NEW4 = """    withSrc++;
    counts.set(os, (counts.get(os) || 0) + 1);
    if (isPostFix) {
      postFix.push(os);
      if (DEPRECATED_SET.has(os)) deprecatedHits.push({ dir: d, tag: os, genAt, rule: e.s });
    }"""
assert s.count(OLD4) == 1, '锚点4 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

# ③ 判据③ 改成 baseline 式
OLD5 = """const unknown = [...counts.keys()].filter((k) => !SRC_CLOSED_SET.includes(k));
const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
for (const [k, n] of sorted) {
  const tag = PSEUDO.has(k) ? `${C.yellow}伪几何${C.reset}` : '';
  const bad = SRC_CLOSED_SET.includes(k) ? '' : `${C.red}未登记${C.reset}`;
  console.log(`      ${String(k).padEnd(16)} ${String(n).padStart(6)} 条`
    + `  ${(Math.round((1000 * n) / withSrc) / 10).toString().padStart(5)}%  ${tag}${bad}`);
}
console.log('');

check('③ 历史遥测里 obsSrc 的取值全部落在闭集内',
  unknown.length === 0,
  unknown.length === 0
    ? `${sorted.length} 种取值全部已登记`
    : `未登记：${unknown.join(', ')}`);"""

NEW5 = """const unknown = [...counts.keys()].filter((k) => !SRC_CLOSED_SET.includes(k) && !DEPRECATED_SET.has(k));
const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
for (const [k, n] of sorted) {
  const tags = [];
  if (PSEUDO.has(k)) tags.push(`${C.yellow}伪几何${C.reset}`);
  if (DEPRECATED_SET.has(k)) tags.push(`${C.yellow}已废弃（默认值产物）${C.reset}`);
  if (!SRC_CLOSED_SET.includes(k) && !DEPRECATED_SET.has(k)) tags.push(`${C.red}未登记${C.reset}`);
  console.log(`      ${String(k).padEnd(16)} ${String(n).padStart(6)} 条`
    + `  ${(Math.round((1000 * n) / withSrc) / 10).toString().padStart(5)}%  ${tags.join(' ')}`);
}
console.log('');

check('③ obsSrc 的取值全部已登记（现役闭集 或 已废弃集合）',
  unknown.length === 0,
  unknown.length === 0
    ? `${sorted.length} 种取值全部已登记（其中 ${DEPRECATED_SET.size} 种已废弃）`
    : `未登记：${unknown.join(', ')}`);

// ★ 关键判据：废弃标签是「旧账」，不许出现在改动后的产物里。
//   这条让「历史 70% 是 contour」变成可验证的旧账，而不是永久的沉默。
check(`③b 改动后（> ${SRC_FIX_AT}）的产物里不许再有废弃标签 ${[...DEPRECATED_SET].join('/')}`,
  deprecatedHits.length === 0,
  deprecatedHits.length === 0
    ? `改动后产物 ${postFix.length} 条 obsSrc，0 条废弃标签`
    : `${deprecatedHits.length} 条：${deprecatedHits.slice(0, 3).map((h) => `${h.dir.slice(-18)}(${h.genAt})`).join(' | ')}`);"""
assert s.count(OLD5) == 1, '锚点5 %d' % s.count(OLD5)
s = s.replace(OLD5, NEW5)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改判据③：contour 进已废弃集合 + 「改动后不许再有」的硬判据')
