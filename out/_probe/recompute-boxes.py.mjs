// 验算：给 020725 的禁布盒是否真的包住它自己的定位柱。
// 020725 的柱心：(97.64, -929.18) 与 (325.98, -929.18)
// 我写的盒：      [171,-1253,218,-1206] 与 [399,-1253,446,-1206]
// 两者差 300 mil —— 板宽从 1875 变 1500，差 375；板高 1500 变 1200，差 300。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIL = 39.3700787;
const PY = process.env.PCB_AUTO_PYTHON || 'python';
const D = 'out/USBC_Power_ESD-20261208-020725';

const body = execFileSync(PY, ['-c', `
import zipfile, sys
z = zipfile.ZipFile(sys.argv[1])
print(z.read('Drill_NPTH_Through.DRL').decode('utf-8','replace'))
`, join(D, 'Gerber.zip')], { encoding: 'utf8', timeout: 120000, maxBuffer: 10 * 1024 * 1024 })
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
  posts.push({ x: Number(p[1]) * MIL, y: Number(p[2]) * MIL, dia: dMil });
}

console.log('020725 的 0.6mm 定位柱（权威，来自钻孔文件）：');
for (const p of posts) console.log(`  (${p.x.toFixed(2)}, ${p.y.toFixed(2)})  Ø${p.dia.toFixed(2)}`);

const NEED = 11.811;
console.log('\n正确的禁布盒（柱心 ± (直径/2 + need)）：');
const correct = [];
for (const p of posts) {
  const half = p.dia / 2 + NEED;
  const box = [Math.round(p.x - half), Math.round(p.y - half), Math.round(p.x + half), Math.round(p.y + half)];
  correct.push(box);
  console.log(`  [${box[0]}, ${box[1]}, ${box[2]}, ${box[3]}]  边长 ${(half * 2).toFixed(2)} mil`);
}

const CURRENT = [[171, -1253, 218, -1206], [399, -1253, 446, -1206]];
console.log('\n当前设计里写的盒：');
for (const b of CURRENT) console.log(`  [${b[0]}, ${b[1]}, ${b[2]}, ${b[3]}]`);

console.log('\n差值（旧盒 → 正确盒）：');
for (let i = 0; i < Math.min(CURRENT.length, correct.length); i++) {
  const a = CURRENT[i], b = correct[i];
  console.log(`  #${i}: dx0=${b[0] - a[0]} dy0=${b[1] - a[1]} dx1=${b[2] - a[2]} dy1=${b[3] - a[3]}`);
}

// 板尺寸与坐标变换验证
const rj = JSON.parse(readFileSync(join(D, '_run.json'), 'utf8'));
console.log(`\n020725 板尺寸: ${rj.boardWidthMil}×${rj.boardHeightMil} mil`);
console.log('  旧产物 1875×1500 → 新 1500×1200');
console.log(`  宽度差 ${1875 - 1500}，模型 x 平移一半 = ${(1875 - 1500) / 2}`);
console.log(`  高度差 ${1500 - 1200}，模型 y 平移一半 = ${(1500 - 1200) / 2}`);
console.log('  实测 x 偏移:', (194.47 - posts[0].x).toFixed(2), '期望', (1875 - 1500) / 2);
console.log('  实测 y 偏移:', (-1229.18 - posts[0].y).toFixed(2), '期望', -(1500 - 1200) / 2);
