// 7 条 SMD Pad to Track 叶子分成两组紧簇：查这两组位置上是什么器件。
//
// 簇 A: (110..126, -2440..-2449)  —— 6 条，16×9 mil 的小区域
// 簇 B: (617, -231)              —— 1 条，正好在我新加的 MEMS 禁布区旁边
import { readFileSync } from 'node:fs';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-034125';
const MIL = 39.3700787;
const design = JSON.parse(readFileSync('designs/mic-esp32s3-v3.json', 'utf8'));

// 簇
const CLUSTERS = [
  { name: '簇 A', pts: [[111, -2440], [126, -2449], [110, -2446], [111, -2441]], n: 6 },
  { name: '簇 B', pts: [[617, -231]], n: 1 },
];

// 我在这次构建里加的禁布区
const voids = design._copperVoids || [];
console.log('=== 我这次加的禁布区 ===');
for (const [i, v] of voids.entries()) {
  const inf = v.inflateMil || 0;
  console.log(`  #${i} ${v.kind} box=[${v.x0},${v.y0},${v.x1},${v.y1}]`
    + ` keepout=[${v.x0 - inf},${v.y0 - inf},${v.x1 + inf},${v.y1 + inf}]`);
}

// 器件位置（_placement，设计坐标系 = 产物坐标系，已实测）
const pl = design._placement || {};
const comps = Object.entries(pl).map(([k, v]) => ({ des: k, x: v.x, y: v.y, rot: v.rot }));

console.log('');
console.log('=== 簇 A 附近 30 mil 内的器件 ===');
for (const [cx, cy] of CLUSTERS[0].pts) {
  const near = comps
    .map((c) => ({ ...c, d: Math.hypot(c.x - cx, c.y - cy) }))
    .filter((c) => c.d < 30)
    .sort((a, b) => a.d - b.d);
  console.log(`  点 (${cx}, ${cy}):`);
  if (!near.length) console.log('    （无器件中心在 30 mil 内）');
  for (const c of near.slice(0, 4)) {
    console.log(`    ${c.des} 中心(${c.x}, ${c.y}) rot=${c.rot}  距 ${c.d.toFixed(1)} mil`);
  }
}

console.log('');
console.log('=== 簇 B 附近 40 mil 内的器件 ===');
for (const [cx, cy] of CLUSTERS[1].pts) {
  const near = comps
    .map((c) => ({ ...c, d: Math.hypot(c.x - cx, c.y - cy) }))
    .filter((c) => c.d < 40)
    .sort((a, b) => a.d - b.d);
  console.log(`  点 (${cx}, ${cy}):`);
  for (const c of near.slice(0, 5)) {
    console.log(`    ${c.des} 中心(${c.x}, ${c.y}) rot=${c.rot}  距 ${c.d.toFixed(1)} mil`);
  }
  // 与 MEMS 禁布区的关系
  const v = voids.find((z) => z.kind === 'package-void');
  if (v) {
    const inf = v.inflateMil || 0;
    console.log(`    → 距 MEMS 禁布区 keepout [${v.x0 - inf},${v.x1 + inf}]`
      + ` 左边界 ${v.x0 - inf - cx} mil`);
  }
}

console.log('');
console.log('=== 器件清单（按 y 排序，看簇 A 在哪个区域）===');
const sorted = [...comps].sort((a, b) => b.y - a.y);
for (const c of sorted) {
  const inA = Math.abs(c.y + 2445) < 60 && Math.abs(c.x - 118) < 60;
  console.log(`  ${c.des.padEnd(5)} (${String(c.x).padStart(5)}, ${String(c.y).padStart(6)}) rot=${String(c.rot).padStart(3)}`
    + (inA ? '  ★ 簇 A 区域' : ''));
}
