"""给 npth-void-generalization 加一条判据：盒必须在**当前构建**的坐标系里命中。

## 为什么需要

本轮踩到的坑：`USBC_Power_ESD` 的盒坐标取自**走了 expand-1.25x 的旧产物**
（1875×1500），而新产物是 1500×1200，盒中心距柱心 238 mil。

判据③（盒命中钻孔特征）**已经抓到了它** —— 但这暴露了一个更深的问题：
判据③只比对「盒 vs 钻孔」，没比对「盒 vs 板尺寸是否一致」。如果一个设计声明
`boardWidthMil: 1500` 但产物是 1875×1500（走了 expand 阶梯），
那么从该产物读出的坐标就不能直接写进设计文件。

## 加判据④

**产物板尺寸必须等于设计的声明板尺寸。** 否则：
- 从该产物读出的任何 PCB 坐标都不能直接写进设计（坐标系不同）
- 判据③的「命中」也可能只是偶然

这条判据把「同名设计 ≠ 同块板」这个第 13 轮的教训固化成断言。
"""
import io

P = 'test/npth-void-generalization.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 索引时同时记录产物板尺寸
OLD1 = """  const prev = latest.get(name);
  if (!prev || d > prev) latest.set(name, d);
}"""
NEW1 = """  const prev = latest.get(name);
  if (!prev || d > prev) latest.set(name, d);
}

// 设计声明板尺寸（用于判据④：产物板尺寸必须与之一致）
const declaredBoard = new Map();
for (const f of readdirSync(DESIGNS).filter((x) => x.endsWith('.json') && !x.startsWith('_'))) {
  try {
    const j = JSON.parse(readFileSync(join(DESIGNS, f), 'utf8'));
    if (!j.name) continue;
    if (Number.isFinite(j.boardWidthMil) && Number.isFinite(j.boardHeightMil)) {
      declaredBoard.set(j.name, { w: j.boardWidthMil, h: j.boardHeightMil });
    }
  } catch { /* 跳过 */ }
}"""
assert s.count(OLD1) == 1, '索引尾锚点 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② rows 里带上产物板尺寸
OLD2 = """  rows.push({ ...decl, dir, slotLeaves, otherLeaves, hasLog, boxHits, boxDetail });"""
NEW2 = """  // 产物实际板尺寸（判据④用）
  let boardW = null, boardH = null;
  try {
    const rj = JSON.parse(readFileSync(join(OUT, dir, '_run.json'), 'utf8'));
    if (Number.isFinite(rj.boardWidthMil)) boardW = rj.boardWidthMil;
    if (Number.isFinite(rj.boardHeightMil)) boardH = rj.boardHeightMil;
  } catch { /* 无 _run.json */ }

  rows.push({ ...decl, dir, slotLeaves, otherLeaves, hasLog, boxHits, boxDetail, boardW, boardH });"""
assert s.count(OLD2) == 1, 'rows 锚点 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ③ 加判据④
OLD3 = """check('③ 每个声明的禁布盒都真的包住一个钻孔特征（中心距 ≤ 2.5 mil）',
  boxOk,
  boxOk ? '全部命中'
    : boxBad.map((r) => `${r.name}: ${r.boxHits}/${r.voids.length} ${r.boxDetail.join('; ')}`).join(' | '));"""
NEW3 = """check('③ 每个声明的禁布盒都真的包住一个钻孔特征（中心距 ≤ 2.5 mil）',
  boxOk,
  boxOk ? '全部命中'
    : boxBad.map((r) => `${r.name}: ${r.boxHits}/${r.voids.length} ${r.boxDetail.join('; ')}`).join(' | '));

// ④ 产物板尺寸必须等于设计声明的板尺寸。
//
// 为什么必须单列一条：实测踩过 —— USBC_Power_ESD 的旧产物走了 `expand-1.25x`
// 重试阶梯（1875×1500），而设计声明的是 1500×1200。从那种产物读出的 PCB 坐标
// 平移了 (-97, +300) mil，直接写进设计就是错位的禁布盒（实测差 238 mil）。
//
// 这条把「同名设计 ≠ 同块板」固化成断言：坐标系对不上时，
// 判据③的「命中」也可能只是偶然。
const boardMismatch = measured.filter((r) => {
  const decl2 = declaredBoard.get(r.name);
  if (!decl2) return false;                       // 设计没声明尺寸，不判
  if (r.boardW === null || r.boardH === null) return true;   // 读不到产物尺寸 = 判不了 → 算不符
  return r.boardW !== decl2.w || r.boardH !== decl2.h;
});
check('④ 产物板尺寸 = 设计声明板尺寸（否则坐标不可直接搬）',
  boardMismatch.length === 0,
  boardMismatch.length === 0
    ? `${measured.length} 个产物全部一致`
    : boardMismatch.map((r) => {
      const decl2 = declaredBoard.get(r.name);
      return `${r.name}: 产物 ${r.boardW}×${r.boardH} vs 声明 ${decl2 ? `${decl2.w}×${decl2.h}` : '?'}`;
    }).join(' | '));"""
assert s.count(OLD3) == 1, '判据③ 锚点 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# ④ 表格加板尺寸列
OLD4 = """console.log('  设计'.padEnd(32) + '声明盒'.padEnd(8) + '盒命中'.padEnd(8)
  + 'Slot叶子'.padEnd(10) + '其它叶子');"""
NEW4 = """console.log('  设计'.padEnd(30) + '声明盒'.padEnd(7) + '盒命中'.padEnd(7)
  + 'Slot叶子'.padEnd(9) + '其它'.padEnd(6) + '产物板尺寸');"""
assert s.count(OLD4) == 1, '表头锚点 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

OLD5 = """  const flag = r.slotLeaves > 0 ? `  ${C.red}★${C.reset}` : '';
  console.log('  ' + String(r.name).slice(0, 30).padEnd(32)
    + String(r.voids.length).padEnd(8) + String(r.boxHits).padEnd(8)
    + String(r.slotLeaves).padEnd(10) + String(r.otherLeaves) + flag);"""
NEW5 = """  const flag = r.slotLeaves > 0 ? `  ${C.red}★${C.reset}` : '';
  const bs = r.boardW === null ? '?' : `${r.boardW}×${r.boardH}`;
  console.log('  ' + String(r.name).slice(0, 28).padEnd(30)
    + String(r.voids.length).padEnd(7) + String(r.boxHits).padEnd(7)
    + String(r.slotLeaves).padEnd(9) + String(r.otherLeaves).padEnd(6) + bs + flag);"""
assert s.count(OLD5) == 1, '表格行锚点 %d' % s.count(OLD5)
s = s.replace(OLD5, NEW5)

OLD6 = """      + String(r.voids.length).padEnd(8) + String(r.boxHits).padEnd(8) + '（无 DRC 遥测）');"""
NEW6 = """      + String(r.voids.length).padEnd(7) + String(r.boxHits).padEnd(7) + '（无 DRC 遥测）');"""
assert s.count(OLD6) == 1, '表格行2 锚点 %d' % s.count(OLD6)
s = s.replace(OLD6, NEW6)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已加判据④：产物板尺寸 = 设计声明板尺寸')
