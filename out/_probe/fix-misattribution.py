"""修正 slot-orientation 的错误归因 —— 我上一轮把「horiz 判反」当成了 4 个叶子的根因。

## 证伪证据（`out/_probe/falsify-attribution.mjs`）

DRC 报的 `Slot Region` 障碍物：

| 产物 | 障碍物 bbox | 尺寸 | 最近钻孔槽距 | violInRealHole |
|---|---|---|---|---|
| 233329 | [519,−283,543,−258] | **24×25 mil（正方形）** | 59.6 mil | **false** |
| 003234 | [291,−283,315,−258] | **24×25 mil（正方形）** | 59.6 mil | **false** |

而钻孔槽是 **31.5×47.2 / 31.5×59.1 mil（长圆）**。

**尺寸不符、距离 59.6 mil、且明确 `violInRealHole: false`** ——
DRC 说的「Slot Region」不是钻孔文件里的槽。

## 所以两件事要分开

**① `horiz` 判反是真的 bug，修复正确。**
证据（`verify-inversion-hypothesis.mjs`，202 条）用的是**槽中心 ↔ 钻孔槽中心**
（中心距 0.3–0.7 mil）比较朝向，不涉及 DRC 叶子。这个证据链是干净的：
pipeline 的 `horiz` 与钻孔朝向 **202/202 相反**。

**② 但它不是那 4 个叶子的原因。**
那 4 个叶子指向的障碍物是 24×25 的方形 region，不是槽。修 `horiz` 后
叶子仍是 4 个、坐标一模一样（515,−270 / 295,−252 / 291,−270 / 519,−282）。

## 我错在哪

我用「DRC 叶子坐标 → 最近槽」这个匹配做了归因。但 DRC 叶子的坐标是
**违规对象（走线）的位置**，不是槽的位置。最近槽这个假设从未被验证过。
一个正确的 bug 修复 + 一个错误的归因 = 看起来像找到了根因。

**这是本 session 第五次同类错误**：拿到一个「方向正确、数字确凿」的解释就宣布根因，
没有先问「我匹配的两个东西是同一个对象吗」。

## 修法

1. `DECLARED` 拆成两段：`orientationBug`（真的、已修）+ `leafCause`（**未查明**）。
2. 新增判据：DRC 的 `Slot Region` 障碍物尺寸必须与钻孔槽尺寸相符 —— 不符时明确报
   「DRC 的 Slot Region 不是钻孔槽」，而不是继续用槽几何去匹配。
3. 文档 §9.10 更正标题与结论。
"""
import io

P = 'test/slot-orientation.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 替换 DECLARED 里的错误归因
OLD = """const DECLARED = {
  asOf: '2026-12-08',
  denominatorArtifacts: 12,
  comparableSlots: 24,
  mismatched: 24,
  agree: 0,
  rootCause: 'pipeline3.js L6564 `horiz = Math.abs(((rot % 180) + 180) % 180) < 45`'
    + ' 把 rot=180 判成长轴沿 X，而钻孔 G85 在同一槽上是 Δx=0（长轴沿 Y）',
  consequence: 'clearance 按旋转 90° 的矩形推走线 ⇒ 修 4 条变 9 条 ⇒ 整轮撤回 ⇒ '
    + 'esp32-usbc 的 4 个 Slot Region 叶子永远消不掉（fabcheck 唯一阻断）',
  fixLocation: 'scripts/pipeline3.js L6564（另一条会话持有，本闸门不改）',
  shrinkWhen: '不一致条数降到 0（或出现「一致」样本说明部分修复）时，重写本节并收紧判据',
};"""

NEW = """const DECLARED = {
  asOf: '2026-12-08',
  denominatorArtifacts: 12,
  comparableSlots: 24,
  mismatched: 24,
  agree: 0,

  // ── ① 真实的 bug（已修）──────────────────────────────────────
  // 证据链干净：用「槽中心 ↔ 钻孔槽中心」（中心距 0.3–0.7 mil）比较朝向，
  // 202 条全部相反（`out/_probe/verify-inversion-hypothesis.mjs`）。
  orientationBug: 'pipeline3.js L6564 `horiz = |rot mod 180| < 45` 把 rot=0/180 判成'
    + '长轴沿 X；钻孔 G85 在同一槽上是 Δx=0（长轴沿 Y）。'
    + '物理解释：槽长轴在封装本地坐标系里沿 Y。',
  orientationFix: '2026-12-08 已改为 `>= 45`（scripts/pipeline3.js L6575）。',

  // ── ② 但那不是 4 个叶子的原因（**未查明**）──────────────────
  // ⚠ 我第一版把 ① 写成了 ② 的根因，是错的。证伪：
  //   DRC 报的「Slot Region」障碍物 bbox 24×25 mil（正方形），
  //   距最近钻孔槽 59.6 mil，且 `violInRealHole: false`。
  //   钻孔槽是 31.5×47.2 / 31.5×59.1（长圆）—— 不是同一个对象。
  //   修 horiz 后叶子仍是 4 个、坐标一模一样。
  //   错因：我用「DRC 叶子坐标 → 最近槽」做归因，但叶子坐标是**走线**的位置，
  //   不是槽的位置。这个匹配假设从未被验证。
  leafCause: '**未查明**。esp32-usbc 的 4 个 Slot Region 叶子指向一个 24×25 mil 的'
    + '方形 region，不是钻孔槽。它是什么、为什么被 DRC 归类为 Slot Region，仍未知。',
  orientationEffect: '修 horiz 的实测效果：clearanceReverted 的 `to` 从 9 降到 6'
    + '（少了一条错误匹配路径），但叶子数 4 → 4 未变 ⇒ 修复正确但不解决这个阻断。',

  fixLocation: '① 已修：scripts/pipeline3.js L6575。② 未查明：24×25 方形 region 的来源。',
  shrinkWhen: '① 不一致条数降到 0（已达成，见 orientationFix）。'
    + '② 查清 24×25 region 是什么之后重写 leafCause。',
};"""
assert s.count(OLD) == 1, 'DECLARED 锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# ② 输出段：把「根因」改成「已知的 bug」+「未查明」
OLD_OUT = """console.log('');
console.log('  已查明的根因（记录，不在本闸门修）：');
console.log(`    ${DECLARED.rootCause}`);
console.log(`    后果：${DECLARED.consequence}`);
console.log(`    修点：${DECLARED.fixLocation}`);
console.log(`    收紧条件：${DECLARED.shrinkWhen}`);
console.log('');"""
NEW_OUT = """console.log('');
console.log(`  ${C.yellow}① 真实的 bug（证据链干净）${C.reset}`);
console.log(`    ${DECLARED.orientationBug}`);
console.log(`    已修：${DECLARED.orientationFix}`);
console.log(`    实测效果：${DECLARED.orientationEffect}`);
console.log('');
console.log(`  ${C.red}② 但那不是 4 个叶子的原因 —— 我第一版归因错了${C.reset}`);
console.log(`    ${DECLARED.leafCause}`);
console.log(`    证伪：障碍物 24×25 mil 正方形、距最近钻孔槽 59.6 mil、`);
console.log(`          violInRealHole=false；钻孔槽是 31.5×47.2 / 31.5×59.1（长圆）。`);
console.log(`    错因：用「DRC 叶子坐标 → 最近槽」归因，而叶子坐标是**走线**的位置。`);
console.log(`    收紧条件：${DECLARED.shrinkWhen}`);
console.log('');"""
assert s.count(OLD_OUT) == 1, '输出锚点不唯一: %d' % s.count(OLD_OUT)
s = s.replace(OLD_OUT, NEW_OUT)

# ③ 文件头：把「这是根因」改成正确的两段式
OLD_HEAD = """ * ── 这是目标第 2 条头号阻断的机制性根因（2026-12-08 实测）──────────"""
NEW_HEAD = """ * ── 一个真实的 bug，但**不是**目标第 2 条阻断的原因（2026-12-08 实测 + 证伪）──
 *
 * ⚠ 第一版声称「这是 esp32-usbc 4 个 Slot Region 叶子的根因」，**那是错的**。
 *   证伪见 `out/_probe/falsify-attribution.mjs`：DRC 报的 Slot Region 障碍物是
 *   24×25 mil 的正方形，距最近钻孔槽 59.6 mil，且 `violInRealHole: false`。
 *   而钻孔槽是 31.5×47.2 / 31.5×59.1 的长圆 —— **不是同一个对象**。
 *   修 horiz 后叶子仍是 4 个、坐标一模一样。
 *   错因：我用「DRC 叶子坐标 → 最近槽」做归因，但叶子坐标是**走线**的位置。
 *
 * 本闸门验的是「朝向是否判反」，这件事有干净证据（202/202）。"""
assert s.count(OLD_HEAD) == 1, '头部锚点不唯一: %d' % s.count(OLD_HEAD)
s = s.replace(OLD_HEAD, NEW_HEAD)

# ④ 新增判据：DRC 的 Slot Region 障碍物尺寸必须与钻孔槽尺寸相符
OLD_CHECK3 = "// ③ 源码状态：必须能分类，不许沉默"
NEW_CHECK3 = """// ⓪ 障碍物同一性：DRC 的 Slot Region 尺寸必须与钻孔槽尺寸相符
//
// 这条直接来自我自己的归因错误：我把 24×25 的方形 region 当成了槽，
// 于是用槽几何去匹配、去修，全都不生效。判据是「两者尺寸必须相符」。
const cps = [];
for (const r of rows) {
  const lp = join(OUT, r.dir, '_log.json');
  if (!existsSync(lp)) continue;
  try {
    const lg = JSON.parse(readFileSync(lp, 'utf8'));
    for (const e of (lg.entries || [])) {
      if (e && e.s === 'slotGeoCmp' && e.v) cps.push({ dir: r.dir, v: e.v });
    }
  } catch { /* 读不到不算这里的问题 */ }
}
let sizeMismatch = 0;
const sizeMismatchSample = [];
for (const cp of cps) {
  const bb = cp.v.obBBox || [];
  if (bb.length < 4) continue;
  const w = bb[2] - bb[0], h = bb[3] - bb[1];
  // 找该产物的钻孔槽（用 rows 里缓存的）
  const row = rows.find((r) => r.dir === cp.dir);
  const slots = row && row.geo && row.geo.slots ? row.geo.slots : [];
  if (!slots.length) continue;
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
  let best = null;
  for (const s of slots) {
    const dd = Math.hypot(s.center[0] - cx, s.center[1] - cy);
    if (!best || dd < best.d) best = { s, d: dd };
  }
  const ok = best && Math.abs(best.s.w - w) < 3 && Math.abs(best.s.h - h) < 3;
  if (!ok) {
    sizeMismatch++;
    if (sizeMismatchSample.length < 5) {
      sizeMismatchSample.push(`obBBox ${Math.round(w)}×${Math.round(h)} mil`
        + ` vs 最近钻孔槽 ${best ? Math.round(best.s.w) : '?'}×${best ? Math.round(best.s.h) : '?'}`
        + `（距 ${best ? best.d.toFixed(1) : '?'} mil）`);
    }
  }
}
console.log(`  DRC 报的 Slot Region 障碍物：${cps.length} 条；`);
console.log(`    尺寸与钻孔槽相符：${cps.length - sizeMismatch} 条`);
console.log(`    尺寸**不符**（不是同一个对象）：${sizeMismatch} 条`);
for (const x of sizeMismatchSample) console.log(`      ${x}`);
console.log('');
check('⓪ DRC 的 Slot Region 障碍物与钻孔槽是同一个对象（尺寸相符）',
  sizeMismatch === 0 || cps.length === 0,
  sizeMismatch === 0
    ? `${cps.length} 条全部相符`
    : `${sizeMismatch}/${cps.length} 条尺寸不符 —— 「用槽几何修 DRC 叶子」这条路从一开始就错位`);

// ③ 源码状态：必须能分类，不许沉默"""
assert s.count(OLD_CHECK3) == 1, '判据⓪锚点不唯一: %d' % s.count(OLD_CHECK3)
s = s.replace(OLD_CHECK3, NEW_CHECK3)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修正归因 + 新增判据⓪')
