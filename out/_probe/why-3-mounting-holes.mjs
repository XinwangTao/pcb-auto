// 为什么只注入了 3 个安装孔（缺 (40.95,-31.425)）？
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-005227';
const ZIP = DIR + '/Gerber.zip';
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';
const MIL = 39.3700787;

const read = (n) => execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(ZIP)})
print(z.read(${JSON.stringify(n)}).decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 30 * 1024 * 1024 })
  .replace(/\r\n/g, '\n').replace(/\r/g, '\n');

const body = read('Drill_NPTH_Through.DRL');
const tools = new Map();
for (const m of body.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
const holes = [];
let tool = null;
for (const line of body.split('\n')) {
  const tl = line.match(/^T(\d+)\s*$/);
  if (tl) { tool = tl[1]; continue; }
  if (/G85/.test(line)) continue;
  const p = line.match(/^X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)\s*$/);
  if (!p) continue;
  holes.push({
    x: Number(p[1]), y: Number(p[2]),
    diaMm: tools.get(tool) ?? null,
  });
}
console.log(`NPTH 钻孔：${holes.length} 个`);
const isMount = (h) => h.diaMm != null && Math.abs(h.diaMm - 3.2) < 0.05;
const mounts = holes.filter(isMount);
console.log(`  3.2mm 安装孔：${mounts.length} 个`);
for (const h of mounts) {
  console.log(`    (${h.x.toFixed(3)}, ${h.y.toFixed(3)}) mm = (${(h.x * MIL).toFixed(1)}, ${(h.y * MIL).toFixed(1)}) mil`) ;
}
const posts = holes.filter((h) => h.diaMm != null && Math.abs(h.diaMm - 0.6) < 0.05);
console.log(`  0.6mm 定位柱：${posts.length} 个`);
for (const h of posts) console.log(`    (${h.x.toFixed(3)}, ${h.y.toFixed(3)}) mm`);

// 板框尺寸
const gko = read('Gerber_BoardOutlineLayer.GKO');
const fsM = gko.match(/%FSLAX(\d)(\d)Y(\d)(\d)\*%/);
const scale = Math.pow(10, fsM ? Number(fsM[2]) : 4);
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
for (const m of gko.matchAll(/X(-?\d+)Y(-?\d+)/g)) {
  const x = Number(m[1]) / scale, y = Number(m[2]) / scale;
  if (x < minX) minX = x; if (x > maxX) maxX = x;
  if (y < minY) minY = y; if (y > maxY) maxY = y;
}
const MILX = 'mil';
console.log(`\n板框 bbox（GKO，mil）：X[${minX.toFixed(1)}, ${maxX.toFixed(1)}] Y[${minY.toFixed(1)}, ${maxY.toFixed(1)}]`);
console.log(`  尺寸 ${(maxX - minX).toFixed(1)} × ${(maxY - minY).toFixed(1)} mil`);

// 期望的 4 个角孔（3.5mm 内缩）
const W_MM = (maxX - minX) * 0.0254, H_MM = (maxY - minY) * 0.0254;
console.log(`\n板尺寸 ${W_MM.toFixed(3)} × ${H_MM.toFixed(3)} mm`);
console.log('期望 4 个角孔（3.5mm 内缩，Y 负向）：');
const expect = [
  [3.5, -3.5], [W_MM - 3.5, -3.5],
  [3.5, -(H_MM - 3.5)], [W_MM - 3.5, -(H_MM - 3.5)],
];
const GKO_Y0 = minY * 0.0254;   // 板框在 Y 方向的基准
for (const [ex, ey] of expect) {
  const hit = mounts.some((h) => Math.hypot(h.x - ex, h.y - ey) < 0.3);
  console.log(`  (${ex.toFixed(3)}, ${ey.toFixed(3)})  ${hit ? '✓ 已注入' : '★ 缺失'}`);
}

// enclosure 的螺柱数
console.log('\n=== 外壳螺柱 ===');
try {
  const enc = readFileSync(DIR + '/_enclosure.json', 'utf8');
  const j = JSON.parse(enc);
  const s = JSON.stringify(j);
  console.log('  _enclosure.json 顶层键:', Object.keys(j).join(', '));
  const m = s.match(/"posts?"\s*:\s*\[[^\]]*\]/);
  if (m) console.log('  posts:', m[0].slice(0, 400));
  const cnt = s.match(/"postCount"\s*:\s*(\d+)/);
  if (cnt) console.log('  postCount =', cnt[1]);
} catch (e) {
  console.log('  无 _enclosure.json，找其它文件：');
  const fs = require('fs');
  for (const f of fs.readdirSync(DIR)) if (/enclos|shell/i.test(f)) console.log('   ', f);
}
