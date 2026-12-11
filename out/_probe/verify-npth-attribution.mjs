// 验证：那 4 个 DRC 叶子是不是「走线离 NPTH 定位柱太近」？
//
// 已知：
//   NPTH 定位柱（Drill_NPTH_Through.DRL, T01=0.6mm=23.62mil）在
//     (531.2, -270.5) 与 (302.8, -270.5)
//   DRC 4 个叶子（Slot Region to Track, need=11.811 mil）：
//     (515,-270) cur=3   (295,-252) cur=12   (291,-270) cur=0   (519,-282) cur=5
//
// 若叶子是「走线上离柱最近的点」，则 |叶子 - 柱心| 应 ≈ 柱半径 + cur。
// 柱半径 = 11.81 mil。判据：dist - 11.81 ≈ cur（容差 3 mil）。
import { execFileSync } from 'node:child_process';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-003234';
const ZIP = DIR + '/Gerber.zip';
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';
const MIL = 39.3700787;

// 从 NPTH 钻孔文件取权威柱心
const body = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(ZIP)})
print(z.read('Drill_NPTH_Through.DRL').decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 10 * 1024 * 1024 })
  .replace(/\r\n/g, '\n').replace(/\r/g, '\n');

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
  // 只取 0.6mm 那一档（定位柱），排除 3.2mm 安装孔
  if (Math.abs(dMil - 23.62) > 2) continue;
  posts.push({ x: Number(p[1]) * MIL, y: Number(p[2]) * MIL, dia: dMil });
}

console.log(`NPTH 0.6mm 定位柱：${posts.length} 个`);
for (const p of posts) console.log(`  (${p.x.toFixed(2)}, ${p.y.toFixed(2)})  直径 ${p.dia.toFixed(2)} mil  半径 ${(p.dia / 2).toFixed(2)}`);

const LEAVES = [
  { x: 515, y: -270, cur: 3, layer: 'Top' },
  { x: 295, y: -252, cur: 12, layer: 'Top' },
  { x: 291, y: -270, cur: 0, layer: 'Top' },
  { x: 519, y: -282, cur: 5, layer: 'Bottom' },
];
const NEED = 11.811;

console.log('\n判据：dist(叶子, 柱心) - 柱半径 ≈ cur ?');
console.log('-'.repeat(78));
let ok = 0;
for (const l of LEAVES) {
  let best = null;
  for (const p of posts) {
    const d = Math.hypot(p.x - l.x, p.y - l.y);
    if (!best || d < best.d) best = { p, d };
  }
  const surfaceDist = best.d - best.p.dia / 2;
  const delta = surfaceDist - l.cur;
  const pass = Math.abs(delta) <= 3;
  if (pass) ok++;
  console.log(`  叶子 (${String(l.x).padStart(3)},${String(l.y).padStart(4)}) cur=${String(l.cur).padStart(2)}`);
  console.log(`    最近柱 (${best.p.x.toFixed(1)}, ${best.p.y.toFixed(1)})  中心距 ${best.d.toFixed(2)}`
    + `  柱面距 ${surfaceDist.toFixed(2)}  (柱面距 - cur) = ${delta.toFixed(2)}  ${pass ? '✓ 吻合' : '✗'}`);
}
console.log('');
console.log(`吻合 ${ok}/${LEAVES.length}`);
if (ok === LEAVES.length) {
  console.log('★★ 结论：4 个 DRC 叶子就是「走线离 NPTH 定位柱太近」（need 11.811 mil）。');
  console.log('   DRC 把 NPTH 定位柱归类为 "Slot Region to Track"，而它其实是不镀铜的圆孔。');
} else if (ok >= 3) {
  console.log('大部分吻合 —— 归因方向对，但有个别叶子不符合（需逐条看）。');
} else {
  console.log('不吻合 —— 这个归因也不成立，别再用它。');
}

// 附：DRC 报的障碍物 bbox 24.62 vs 柱直径 23.62
console.log('\n附：DRC 障碍物 bbox 24.62 mil vs 柱直径 23.62 mil，差 1.00 mil（每侧 0.5 mil 余量）');
