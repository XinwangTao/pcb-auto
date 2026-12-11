// 查 overhangMil 异常值：出现 -608、19、412、261 这样跨两个数量级的分布。
//
// 语义（从 antenna-overhang-consistency 的判据推）：
//   overhangMil = 模组超出板边的距离（正值 = 悬出，负值 = 埋入板内）
//   ANT_FLUSH_MM = 3.0  ⇒ 贴边阈值约 118 mil
//   ANT_BAD_MM   = 8.0  ⇒ 埋入阈值约 315 mil
//
// 若 overhangMil = -608（埋入 608 mil ≈ 15.4 mm），那是**深度埋入**，
// 天线完全被板子盖住 —— 射频会废掉。这是「打出来不能用」的真问题。
//
// 判据：overhangMil 的完整分布 + 每个异常值对应的产物与器件。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
// 阈值（mm → mil）
const MM2MIL = 39.3700787;
const FLUSH_MIL = 3.0 * MM2MIL;   // 118.1
const BAD_MIL = 8.0 * MM2MIL;     // 315.0

const recs = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  for (const e of (lg.entries || [])) {
    if (!e || !e.v || typeof e.v !== 'object') continue;
    if (!Number.isFinite(Number(e.v.overhangMil))) continue;
    recs.push({
      dir: d,
      mil: Number(e.v.overhangMil),
      des: (e.v.overhangDetail && e.v.overhangDetail.des) || '?',
      edge: (e.v.overhangDetail && e.v.overhangDetail.antennaEdge) || null,
      detail: e.v.overhangDetail || null,
    });
  }
}

console.log('=== overhangMil 分布 ===');
console.log(`  分母：${recs.length} 条记录，来自 ${new Set(recs.map((r) => r.dir)).size} 个产物`);
console.log('');
const vals = recs.map((r) => r.mil).sort((a, b) => a - b);
const q = (p) => vals[Math.floor(p * (vals.length - 1))];
console.log(`  最小 ${vals[0]}  p05 ${q(0.05)}  p25 ${q(0.25)}  中位 ${q(0.5)}  p75 ${q(0.75)}  最大 ${vals[vals.length - 1]}`);
console.log('');
console.log(`  阈值：贴边 ${FLUSH_MIL.toFixed(1)} mil（3.0mm），埋入警戒 ${BAD_MIL.toFixed(1)} mil（8.0mm）`);
console.log('');
console.log('  分类:');
const embedded = recs.filter((r) => r.mil < -BAD_MIL);
const shallow = recs.filter((r) => r.mil >= -BAD_MIL && r.mil < -FLUSH_MIL);
const flush = recs.filter((r) => r.mil >= -FLUSH_MIL && r.mil <= FLUSH_MIL);
const over = recs.filter((r) => r.mil > FLUSH_MIL);
console.log(`    深度埋入（< -${BAD_MIL.toFixed(0)}）: ${embedded.length} = ${((100 * embedded.length) / recs.length).toFixed(1)}%`);
console.log(`    浅埋入（-${BAD_MIL.toFixed(0)} ~ -${FLUSH_MIL.toFixed(0)}）: ${shallow.length} = ${((100 * shallow.length) / recs.length).toFixed(1)}%`);
console.log(`    贴边（±${FLUSH_MIL.toFixed(0)}）: ${flush.length} = ${((100 * flush.length) / recs.length).toFixed(1)}%`);
console.log(`    悬出（> ${FLUSH_MIL.toFixed(0)}）: ${over.length} = ${((100 * over.length) / recs.length).toFixed(1)}%`);

console.log('');
console.log('=== 深度埋入的那些（天线被板子盖住，射频会废）===');
if (!embedded.length) {
  console.log('  无');
} else {
  const byDir = new Map();
  for (const r of embedded) {
    if (!byDir.has(r.dir)) byDir.set(r.dir, []);
    byDir.get(r.dir).push(r);
  }
  for (const [d, list] of [...byDir.entries()].slice(0, 10)) {
    console.log(`  ${d}`);
    for (const r of list.slice(0, 3)) {
      console.log(`    ${r.des}  埋入 ${(-r.mil).toFixed(0)} mil = ${(-r.mil / MM2MIL).toFixed(2)} mm`);
      if (r.detail) {
        console.log(`      ${JSON.stringify(r.detail).slice(0, 200)}`);
      }
    }
  }
}

console.log('');
console.log('=== 最小的几条（最深的埋入）===');
for (const r of recs.slice().sort((a, b) => a.mil - b.mil).slice(0, 5)) {
  console.log(`  ${r.dir.slice(-34)}  ${r.des}  ${r.mil} mil = ${(r.mil / MM2MIL).toFixed(2)} mm  edge=${r.edge}`);
}

console.log('');
console.log('=== 结论 ===');
if (embedded.length) {
  console.log(`  ★ **${embedded.length} 条记录的天线深度埋入（> 8mm）** —— 这是「打出来不能用」的具体项。`);
  console.log('    天线被板子完全盖住，射频无法辐射。');
  console.log('    而 antenna-overhang-consistency 报 PASS，说明它检查的是「自洽」而非「够不够好」。');
  console.log('');
  console.log('    这是一个**判据覆盖缺口**：自洽 ≠ 合格。');
} else {
  console.log('  没有深度埋入的记录。');
}
