// 实测确认：expand 后的板框原点在哪？用两个已知锚点反推。
//
// 已知锚点（产物坐标系，来自 DRC + 钻孔，二者互相印证）：
//   NPTH 柱心 x = 186.54, y = -2674.17 / -2445.83
//   MEMS 开口中心 x = 650, y = -231.5
//
// 设计坐标系声明板 1300×3700；产物坐标系 1625×3700。
// 若 expand 是「右边加 325」⇒ 原点不动 ⇒ 设计坐标 = 产物坐标
// 若 expand 是「两边各加 162.5」⇒ 设计坐标 = 产物坐标 - 162.5
//
// 怎么判别？找 PnP 里的器件坐标，与设计 _placement 对比。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-031629';
const design = JSON.parse(readFileSync('designs/mic-esp32s3-v3.json', 'utf8'));

console.log('=== 设计声明 ===');
console.log(`  板: ${design.boardWidthMil} × ${design.boardHeightMil}`);
const pl = design._placement || {};
console.log(`  _placement 条数: ${Object.keys(pl).length}`);
const sample = Object.entries(pl).slice(0, 5);
for (const [k, v] of sample) console.log(`    ${k}: (${v.x}, ${v.y}) rot=${v.rot}`);

console.log('');
console.log('=== 产物 PnP ===');
const lines = readFileSync(join(D, 'PnP.csv'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const hdr = lines[0].split(',');
const idx = (re) => hdr.findIndex((h) => re.test(h));
const iDes = idx(/^Designator$/i), iMidX = idx(/Mid X/i), iMidY = idx(/Mid Y/i);
const iRot = idx(/^Rotation$/i);
const pnp = new Map();
for (const line of lines.slice(1)) {
  const f = line.split(',');
  pnp.set(f[iDes], { x: Number(f[iMidX]), y: Number(f[iMidY]), rot: Number(f[iRot]) });
}
for (const [k] of sample) {
  const p = pnp.get(k);
  if (p) console.log(`  ${k}: (${p.x}, ${p.y}) rot=${p.rot}   设计 (${pl[k].x}, ${pl[k].y}) rot=${pl[k].rot}`);
}

console.log('');
console.log('=== 逐个比对：设计坐标 vs 产物坐标 ===');
const deltas = [];
for (const [k, v] of Object.entries(pl)) {
  const p = pnp.get(k);
  if (!p) continue;
  deltas.push({ des: k, dx: +(p.x - v.x).toFixed(2), dy: +(p.y - v.y).toFixed(2),
    dRot: p.rot - v.rot, design: [v.x, v.y], art: [p.x, p.y] });
}
for (const d of deltas) {
  console.log(`  ${d.des.padEnd(5)} dx=${String(d.dx).padStart(8)} dy=${String(d.dy).padStart(8)}`
    + `  dRot=${String(d.dRot).padStart(6)}   设计(${d.design}) → 产物(${d.art})`);
}
console.log('');

const dxs = [...new Set(deltas.map((d) => d.dx))];
const dys = [...new Set(deltas.map((d) => d.dy))];
console.log('  唯一 dx 值:', dxs);
console.log('  唯一 dy 值:', dys);
console.log('');
if (dxs.length === 1 && dxs[0] === 0 && dys.every((y) => y === 0)) {
  console.log('  ✓ **原点不动** —— 设计坐标 = 产物坐标，expand 只加在右边/上边。');
  console.log('    ⇒ _copperVoids 可以直接用 slotGeoCmp / 钻孔给出的坐标。');
} else if (dxs.length === 1) {
  console.log(`  ⇒ 有统一平移 dx=${dxs[0]}，设计坐标 = 产物坐标 - (${dxs[0]})`);
} else {
  console.log('  ⇒ 平移不一致，需进一步查（可能是 layout 重排）');
}
