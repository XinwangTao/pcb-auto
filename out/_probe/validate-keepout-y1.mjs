// 补验上一轮漏掉的一维：_antennaKeepout 的 y1 能否由摆放推导。
//
// 上一轮验证了 y0（板边，8/8 复现）与 x（3/8），但**没验 y1** ——
// 而 y1 才是真正决定「禁区会不会压住焊盘」的那条边。
//
// 假设（来自 pipeline3.js 的注释与 v5 的实测）：
//   rot=180（天线朝 -Y）时，焊盘区底 = cy - back，禁区 y1 就画在那里
//   rot=0  （天线朝 +Y）时，焊盘区顶 = cy + back
// 其中 back 是 moduleGeom 给的「焊盘中心 → 后端」距离。
//
// 用 8 个手工配置交叉验证。若 8/8 复现，这个公式就是可信的。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { moduleGeom } from '../../scripts/enclosure.mjs';

const MM_PER_MIL = 0.0254;
const toMil = (mm) => Math.round(mm / MM_PER_MIL);
const MODULE_RE = /ESP32|ESP8266|WROOM|WROVER/i;
const TOL = 2;   // mil

const FILES = [
  'd14b-stepper-closed-loop', 'mic-esp32s3-v2', 'mic-esp32s3-v3',
  'mic-esp32s3-v4', 'mic-esp32s3-v5', 'mic-esp32s3-v6a-usb',
  '_d14b-coltest', '_d14b-repair-selftest',
];

console.log('y1 能否由摆放推导（焊盘区底 = cy - back）');
console.log('='.repeat(78));

let hitY1 = 0, hitY0 = 0, hitX = 0, total = 0;
for (const f of FILES) {
  let d;
  try { d = JSON.parse(readFileSync(join('designs', f + '.json'), 'utf8')); } catch { continue; }
  const K = d._antennaKeepout;
  if (!K) continue;
  total++;

  const comps = d.components || [];
  let mod = null, geom = null;
  for (const c of comps) {
    const hay = [c.value, c.lcsc, c.des, c.device, c.footprint].filter(Boolean).join(' ');
    if (MODULE_RE.test(hay) && moduleGeom(hay)) { mod = c.des; geom = moduleGeom(hay); break; }
  }
  const P = d._placement && mod ? d._placement[mod] : null;
  const W = d.boardWidthMil, H = d.boardHeightMil;
  const back = geom ? toMil(geom.back) : null;
  const halfW = geom ? toMil(geom.halfW) : null;

  // 推导
  const rot = P ? P.rot : null;
  let predY0, predY1;
  if (rot === 180) { predY0 = -H; predY1 = P.y - back; }
  else if (rot === 0) { predY0 = P.y + back; predY1 = 0; }
  else { predY0 = null; predY1 = null; }
  const predX0 = P ? P.x - halfW : null;
  const predX1 = P ? P.x + halfW : null;

  const y1ok = predY1 !== null && Math.abs(predY1 - K.y1) <= TOL;
  const y0ok = predY0 !== null && Math.abs(predY0 - K.y0) <= TOL;
  const xok = predX0 !== null && Math.abs(predX0 - K.x0) <= TOL && Math.abs(predX1 - K.x1) <= TOL;
  if (y1ok) hitY1++;
  if (y0ok) hitY0++;
  if (xok) hitX++;

  console.log(`${f}  rot=${rot} cy=${P ? P.y : '?'} back=${back}`);
  console.log(`  实际 [${K.x0}, ${K.y0}, ${K.x1}, ${K.y1}]  高 ${Math.round(K.y1 - K.y0)} mil`);
  console.log(`  推导 [${predX0}, ${predY0}, ${predX1}, ${predY1}]`);
  console.log(`  y1 ${y1ok ? '✓' : '✗'}  y0 ${y0ok ? '✓' : '✗'}  x ${xok ? '✓' : '✗'}`);
  console.log('');
}

console.log('='.repeat(78));
console.log(`y1 复现: ${hitY1} / ${total}`);
console.log(`y0 复现: ${hitY0} / ${total}`);
console.log(`x  复现: ${hitX} / ${total}`);
console.log('');
if (hitY1 === total) {
  console.log('结论：y1 = cy ∓ back 在全部 8 个手工配置上都成立 ⇒ 这条边可以推导。');
} else {
  console.log(`结论：y1 有 ${total - hitY1} 个复现不了 ⇒ 不能当作通用公式。`);
}
