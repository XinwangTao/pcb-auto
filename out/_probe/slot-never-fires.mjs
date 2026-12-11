// 核实：slotKeepout 这个功能是不是从来没生效过？
// 闸门文档写「禁布区创建数 created > 0 : 0 / 239」。核实这个 0。
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rows = [];
for (const d of readdirSync('out')) {
  if (d.startsWith('_') || d === 'latest') continue;
  const p = join('out', d);
  try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
  const lp = join(p, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ev = (lg.entries || []).find((e) => e && e.s === 'slotKeepout');
  if (!ev || !ev.v) continue;
  const v = ev.v;
  rows.push({
    d,
    found: v.found || 0,
    created: v.created || 0,
    failed: v.failed || 0,
    skippedBig: v.skippedBig || 0,
    slotCount: v.slotCount || 0,
    padTotal: v.padTotal || 0,
    censusEmpty: v.censusEmpty,
    areasLen: Array.isArray(v.areas) ? v.areas.length : 0,
  });
}

console.log(`分母：out/ 里带 slotKeepout 遥测的产物 = ${rows.length}`);
console.log('（2026-12-07 扫描；受 cleanup.ps1 影响）');
console.log('');

const createdPos = rows.filter((r) => r.created > 0);
const withSlots = rows.filter((r) => r.slotCount > 0);
const withSlotsNotCreated = rows.filter((r) => r.slotCount > 0 && r.created === 0);

console.log(`  created > 0（禁布区真的建了过）：${createdPos.length} / ${rows.length}`);
console.log(`  有槽孔（slotCount>0）：          ${withSlots.length} / ${rows.length}`);
console.log(`  有槽孔 但 created===0：          ${withSlotsNotCreated.length} / ${rows.length}`);
console.log('');

// 聚合分布
const cnt = (f) => {
  const m = new Map();
  for (const r of rows) m.set(r[f], (m.get(r[f]) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
console.log('  found 分布：', cnt('found').map(([k, n]) => `${k}=${n}`).join(', '));
console.log('  created 分布：', cnt('created').map(([k, n]) => `${k}=${n}`).join(', '));
console.log('  censusEmpty 分布：', cnt('censusEmpty').map(([k, n]) => `${k}=${n}`).join(', '));
console.log('  slotCount 分布：', cnt('slotCount').map(([k, n]) => `${k}=${n}`).join(', '));
console.log('');

if (createdPos.length === 0) {
  console.log('  ★ created 恒为 0 —— 这个功能在有遥测的全部产物上**一次都没生效**。');
  console.log('    这不是「部分生效」，是**完全死掉**。');
} else {
  console.log(`  created>0 的产物（${createdPos.length} 份）：`);
  for (const r of createdPos.slice(0, 8)) {
    console.log(`    ${r.d.padEnd(48)} created=${r.created} slotCount=${r.slotCount} areas=${r.areasLen}`);
  }
}
console.log('');
console.log('  有槽孔的样本（前 8 份，看 found 与 slotCount 的关系）：');
for (const r of withSlots.slice(0, 8)) {
  console.log(`    ${r.d.slice(0, 44).padEnd(46)} slotCount=${String(r.slotCount).padStart(2)} `
    + `found=${String(r.found).padStart(2)} created=${r.created} censusEmpty=${r.censusEmpty} areas=${r.areasLen}`);
}
