// 关键复核：esp32-usbc 那次修复（§9.11）的禁布盒坐标，是不是也取自放大的坐标系？
//
// 如果 esp32-usbc 的盒子也是错的，那「叶子 4→0」的归因同样可疑。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIL = 39.3700787;
const PY = process.env.PCB_AUTO_PYTHON || 'python';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-020725';
const ESP = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126';

console.log('=== esp32-usbc 设计里的盒子 ===');
const design = JSON.parse(readFileSync('designs/esp32-usbc.json', 'utf8'));
const boxes = (design._copperVoids || []).filter((v) => v.kind === 'slot')
  .map((v) => [v.x0, v.y0, v.x1, v.y1]);
console.log('  ', JSON.stringify(boxes));
console.log(`  设计声明 boardWidthMil=${design.boardWidthMil} boardHeightMil=${design.boardHeightMil}`);

console.log('\n=== 产物实际板尺寸 ===');
for (const d of [ESP]) {
  const rj = JSON.parse(readFileSync(join(d, '_run.json'), 'utf8'));
  console.log(`  ${d.slice(-15)}: ${rj.boardWidthMil}×${rj.boardHeightMil} mil  叶子=${rj.gates.drcLeafCount}`);
}

console.log('\n=== 该产物钻孔里的 0.6mm 定位柱 ===');
const body = execFileSync(PY, ['-c', `
import zipfile, sys
z = zipfile.ZipFile(sys.argv[1])
print(z.read('Drill_NPTH_Through.DRL').decode('utf-8','replace'))
`, join(ESP, 'Gerber.zip')], { encoding: 'utf8', timeout: 120000, maxBuffer: 10 * 1024 * 1024 })
  .replace(/\r\n/g, '\n');
const tools = new Map();
for (const m of body.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
const posts = [];
let tool = null;
for (const line of body.split('\n')) {
  const tl = line.match(/^T(\d+)\s*$/);
  if (tl) { tool = tl[1]; continue; }
  if (/G85/.test(line)) continue;
  const p = line.match(/^X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)\s*$/);
  if (!p) continue;
  const dia = tools.get(tool);
  if (!dia) continue;
  const dMil = dia * MIL;
  if (Math.abs(dMil - 23.62) > 2) continue;
  posts.push({ x: Number(p[1]) * MIL, y: Number(p[2]) * MIL });
}
for (const p of posts) console.log(`  (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`);

console.log('\n=== 盒 vs 柱 中心距 ===');
for (let i = 0; i < Math.min(boxes.length, posts.length); i++) {
  const b = boxes[i];
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  // 最近柱
  let best = null;
  for (const p of posts) {
    const d = Math.hypot(p.x - cx, p.y - cy);
    if (!best || d < best.d) best = { p, d };
  }
  console.log(`  #${i} 盒中心 (${cx.toFixed(1)}, ${cy.toFixed(1)})`
    + ` 最近柱 (${best.p.x.toFixed(1)}, ${best.p.y.toFixed(1)}) 距 ${best.d.toFixed(2)} mil`
    + `${best.d <= 2.5 ? '  ✓ 命中' : '  ✗ 偏移'}`);
}
