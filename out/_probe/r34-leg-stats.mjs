// 全库测：有多少走线的**端点**距离异网焊盘 < 线宽/2？
//
// 这是「结构性无解」的可判定特征：
//   端点被 dogleg 钉死 ⇒ 端点距障碍物 < 半宽 ⇒ 无论怎么平移中段，
//   端点处的铜仍压在障碍物上 ⇒ 净距参数调多大都修不好。
//
// 判据（从遥测就能算，不需要 EDA）：
//   clearanceSkipTooShort 里同时给出 legA / legB / push / need。
//   legA / legB 是「腿到障碍物的距离」。若 leg < need，说明腿的一端已经在障碍物旁。
//   而腿的一端就是原线段的端点（未动） ⇒ 该端点距障碍物 < need。
//
// 用 leg 的分布来量化「结构性无解」的比例。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const rows = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const seen = new Set();
  for (const e of (lg.entries || [])) {
    if (!e || e.s !== 'clearanceSkipTooShort' || !e.v) continue;
    const v = e.v;
    const key = `${v.line}|${v.len}|${v.push}|${v.legA}|${v.legB}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      dir: d, line: String(v.line || ''), len: Number(v.len),
      push: Number(v.push), need: Number(v.need),
      legA: Number(v.legA), legB: Number(v.legB),
    });
  }
}

const dirs = new Set(rows.map((r) => r.dir));
console.log('=== clearanceSkipTooShort 全库统计 ===');
console.log(`  分母：${rows.length} 条去重记录，来自 ${dirs.size} 个产物`);
console.log('');

// leg < need 的比例（= 腿不足，即端点已在障碍物旁）
const needOf = (r) => (Number.isFinite(r.need) && r.need > 0 ? r.need : 6);
// 实际门槛是 NEED = need + HALF + 1，HALF 因线宽而异。
// 保守用 need 本身做下限（腿连裸净距都达不到 ⇒ 一定不够）
let legBad = 0, legOk = 0;
for (const r of rows) {
  const n = needOf(r);
  if (r.legA < n || r.legB < n) legBad++; else legOk++;
}
console.log(`  腿 < need（端点贴着障碍物）：${legBad} / ${rows.length} = ${((100 * legBad) / rows.length).toFixed(1)}%`);
console.log(`  腿 >= need（只是长度不够）：${legOk} / ${rows.length} = ${((100 * legOk) / rows.length).toFixed(1)}%`);
console.log('');

// leg 取值分布
const legs = [...rows.map((r) => r.legA), ...rows.map((r) => r.legB)]
  .filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
const q = (p) => legs[Math.floor(p * (legs.length - 1))];
console.log('=== leg 距离分布（两个端点合并）===');
console.log(`  分母 ${legs.length} 个腿`);
console.log(`  最小 ${legs[0]}  p25 ${q(0.25)}  中位 ${q(0.5)}  p75 ${q(0.75)}  最大 ${legs[legs.length - 1]}`);
console.log(`  leg = 0（端点正好在障碍物边界上）: ${legs.filter((x) => x === 0).length}`);
console.log(`  0 < leg < 1: ${legs.filter((x) => x > 0 && x < 1).length}`);
console.log(`  1 <= leg < 6: ${legs.filter((x) => x >= 1 && x < 6).length}`);
console.log(`  6 <= leg: ${legs.filter((x) => x >= 6).length}`);
console.log('');

// 逐产物：有几条是「腿不足」的
const byDir = new Map();
for (const r of rows) {
  const n = needOf(r);
  const bad = (r.legA < n || r.legB < n) ? 1 : 0;
  if (!byDir.has(r.dir)) byDir.set(r.dir, { n: 0, bad: 0 });
  const b = byDir.get(r.dir);
  b.n++; b.bad += bad;
}
const dirsWithBad = [...byDir.values()].filter((b) => b.bad > 0).length;
console.log('=== 逐产物 ===');
console.log(`  含「腿不足」记录的产物: ${dirsWithBad} / ${byDir.size} = ${((100 * dirsWithBad) / byDir.size).toFixed(1)}%`);
console.log('');
console.log('  前 8 个产物:');
for (const [d, b] of [...byDir.entries()].sort((a, b) => b[1].bad - a[1].bad).slice(0, 8)) {
  console.log(`    ${d.slice(-28).padEnd(30)} 腿不足 ${b.bad}/${b.n}`);
}

console.log('');
console.log('=== 结论 ===');
if (legs.length && q(0.5) < 6) {
  console.log('  ★ 腿距离的**中位数**就低于 need —— 这不是个别现象。');
  console.log('    含义：大量走线的端点本身就贴在异网障碍物旁，');
  console.log('    而 dogleg 的设计前提是「两个端点必须留在原位」。');
  console.log('');
  console.log('    ⇒ 对这类违规，平移在**结构上**无解，与净距参数无关。');
  console.log('      能修的是长度不足但腿够远的那部分；腿不足的这部分必须');
  console.log('      改布线策略（出线方向）或改布局。');
} else {
  console.log('  腿距离中位数 >= need，说明多数是长度问题，dogleg 设计仍适用。');
}
