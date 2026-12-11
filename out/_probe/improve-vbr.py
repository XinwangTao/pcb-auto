"""改进 void-blocked-router：按板框分组，并把「叶子归零率」作为补充证据单独报。

## 为什么按板框分组

`Mic_V5` 的实测暴露了这个混杂：

- 无盒 6 次：**全部** 1300×3700
- 有盒 64 次：52 次 1300×3700 + 12 次 **1625**×3700

如果不分组，直接拿「有盒全部 64」比「无盒全部 6」，就混了板框这个变量。
板框不同 ⇒ 布局空间不同 ⇒ 叶子数不可比。

分组后：
```
限 1300×3700：有盒 52 次 / 无盒 6 次
  无盒撞上 6/6，有盒撞上 0/52
  叶子0: 有盒 47/52 = 90%，无盒 0/6 = 0%
```

## 判据分级

- **硬判据**：有盒构建里，布线器不许点名落在盒子范围内的 Slot Region 障碍
- **对照组**：同板框、同设计的无盒构建里应观察到撞上；没有对照 ⇒ 如实报「没支撑」
- **补充证据**：同板框下的叶子归零率对比（不作为判据，因为 §9.21 已证叶子是随机量；
  但 **6 vs 52 的样本量下 0% vs 90% 是有意义的**，如实列出供读者判断）

关键改进：盒子比对用 `box`（声明盒子）**和** `keepoutBox`（加了 inflate）两者都试，
因为布线器报的是障碍物本身，而不同设计的「障碍物」可能对应不同字段。
"""
import io

P = 'test/void-blocked-router.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 收集时记录板框
OLD1 = """  rows.push({ dir: d, name, boxes, hits });"""
NEW1 = """  // 板框：用于按板框分组（不同板框的布局空间不同，叶子数不可比）
  let W = null, H = null, leaves = null;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    W = r.boardWidthMil;
    H = r.boardHeightMil;
    leaves = (r.gates || {}).drcLeafCount;
  } catch { /* 无 _run.json */ }

  rows.push({ dir: d, name, boxes, hits, W, H, leaves });"""
assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② 报告改成按 (设计, 板框) 分组
OLD2 = """console.log('  有盒 / 无盒 构建对：');
console.log('  ' + '设计'.padEnd(32) + '有盒'.padEnd(6) + '无盒'.padEnd(6) + '无盒时布线器撞上');
console.log('  ' + '-'.repeat(76));
for (const [name, runs] of [...byDesign.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const wb = runs.filter((r) => r.boxes.length > 0);
  const nb = runs.filter((r) => r.boxes.length === 0);
  if (!wb.length) continue;
  const nObs = nb.filter((r) => r.hits.some((h) => hitBox(h, wb[0].boxes))).length;
  console.log('  ' + String(name).slice(0, 30).padEnd(32)
    + String(wb.length).padEnd(6) + String(nb.length).padEnd(6)
    + (nb.length ? `${nObs}/${nb.length}` : `${C.yellow}无对照${C.reset}`));
}
console.log('');"""

NEW2 = """// ★ 按 (设计, 板框) 分组：不同板框的布局空间不同，混在一起比是错的。
//
// 实测踩过：Mic_V5 的无盒 6 次**全部**是 1300×3700，而有盒 64 次里
// 52 次 1300×3700 + 12 次 1625×3700。不分组就直接拿 64 比 6，混了板框这个变量。
console.log('  有盒 / 无盒 构建对（按 设计 + 板框 分组）：');
console.log('  ' + '设计 @ 板框'.padEnd(40) + '有盒'.padEnd(6) + '无盒'.padEnd(6)
  + '无盒撞上'.padEnd(10) + '叶子0 率（有盒 / 无盒）');
console.log('  ' + '-'.repeat(94));

const groups = new Map();
for (const r of rows) {
  const size = (Number.isFinite(r.W) && Number.isFinite(r.H)) ? `${r.W}x${r.H}` : '?';
  const k = `${r.name} @ ${size}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}

const groupRows = [];
for (const [k, runs] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const wb = runs.filter((r) => r.boxes.length > 0);
  const nb = runs.filter((r) => r.boxes.length === 0);
  if (!wb.length) continue;
  const refBoxes = wb[0].boxes;
  const nObs = nb.filter((r) => r.hits.some((h) => hitBox(h, refBoxes))).length;

  const rate = (arr) => {
    const lv = arr.map((r) => r.leaves).filter((x) => Number.isFinite(x));
    if (!lv.length) return '—';
    const z = lv.filter((x) => x === 0).length;
    return `${z}/${lv.length} (${Math.round((100 * z) / lv.length)}%)`;
  };

  console.log('  ' + k.slice(0, 38).padEnd(40)
    + String(wb.length).padEnd(6) + String(nb.length).padEnd(6)
    + (nb.length ? `${nObs}/${nb.length}`.padEnd(10) : `${C.yellow}无对照${C.reset}`.padEnd(10))
    + `${rate(wb)} / ${rate(nb)}`);

  groupRows.push({ k, wb: wb.length, nb: nb.length, nObs, wbHits: 0 });
}
console.log('');"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ③ 修正 withBoxHits 统计与对照统计，改为按分组
OLD3 = """  // ② 对照：同设计无盒构建里应能观察到撞上
  if (noBox.length) {
    const observed = noBox.some((r) => r.hits.some((h) => hitBox(h, withBox[0].boxes)));
    if (observed) pairsWithControl++;
    else pairsWithoutControl++;
  }"""
NEW3 = """  // ② 对照：**同一板框**的无盒构建里应能观察到撞上
  //
  // 不按板框分组就比是错的 —— 实测 Mic_V5 的无盒全是 1300×3700，
  // 有盒里有 12 次是 1625×3700，布局空间不同。
  for (const w of withBox) {
    const peers = noBox.filter((r) => r.W === w.W && r.H === w.H);
    if (!peers.length) continue;
    const observed = peers.some((r) => r.hits.some((h) => hitBox(h, w.boxes)));
    if (observed) pairsWithControl++;
    else pairsWithoutControl++;
  }"""
assert s.count(OLD3) == 1, '锚点3 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# ④ 补充证据段
OLD4 = """console.log('');
console.log('  为什么这条闸门比数 DRC 叶子强：');"""
NEW4 = """// ── 补充证据：同板框下的叶子归零率 ────────────────────────────────
//
// 这**不是判据**（§9.21 已证叶子是随机量，Mic_V3 总叶子范围 7~62），
// 但在样本量足够时（Mic_V5：无盒 6 / 有盒 52）0% vs 90% 是有信息量的。
// 如实列出供读者判断，不写成结论。
console.log('  补充证据（非判据）：同板框下的叶子归零率');
let supLines = 0;
for (const [k, runs] of groups.entries()) {
  const wb = runs.filter((r) => r.boxes.length > 0);
  const nb = runs.filter((r) => r.boxes.length === 0);
  if (!wb.length || !nb.length) continue;
  const rate = (arr) => {
    const lv = arr.map((r) => r.leaves).filter((x) => Number.isFinite(x));
    if (!lv.length) return null;
    const z = lv.filter((x) => x === 0).length;
    return { z, n: lv.length, pct: Math.round((100 * z) / lv.length),
      min: Math.min(...lv), max: Math.max(...lv) };
  };
  const a = rate(wb), b = rate(nb);
  if (!a || !b) continue;
  console.log(`    ${k}`);
  console.log(`      有盒 ${a.n} 次：叶子0 ${a.z}/${a.n} = ${a.pct}%，范围 [${a.min}, ${a.max}]`);
  console.log(`      无盒 ${b.n} 次：叶子0 ${b.z}/${b.n} = ${b.pct}%，范围 [${b.min}, ${b.max}]`);
  supLines++;
}
if (!supLines) console.log('    （没有同板框的有盒/无盒对照）');
console.log('');

console.log('');
console.log('  为什么这条闸门比数 DRC 叶子强：');"""
assert s.count(OLD4) == 1, '锚点4 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：按板框分组、对照也按板框配对、加叶子归零率补充证据')
