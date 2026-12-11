// 给 2 个 NPTH 定位柱算禁布区几何，并检查盒内是否有焊盘。
//
// 依据：
//   柱心 (531.17,-270.46) / (302.83,-270.46)，直径 23.62 mil（钻孔 T01=0.6mm，权威）
//   clearance need = 11.811 mil
//   禁布盒边长 = 直径 + 2×need = 23.62 + 23.62 = 47.24 mil
// 检查：GTS/GTL 闪点是否落在盒内（若在，说明会封死焊盘出线）。
import { execFileSync } from 'node:child_process';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-003234';
const ZIP = DIR + '/Gerber.zip';
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';
const MIL = 39.3700787;

const POSTS = [
  { x: 531.17, y: -270.46 },
  { x: 302.83, y: -270.46 },
];
const DIA = 0.6 * MIL;
const NEED = 11.811;
const HALF = DIA / 2 + NEED;    // 23.62

const boxes = POSTS.map((p, i) => ({
  i,
  x0: Math.round(p.x - HALF), y0: Math.round(p.y - HALF),
  x1: Math.round(p.x + HALF), y1: Math.round(p.y + HALF),
}));
console.log('禁布盒（mil，PCB 坐标；边长 = 直径 23.62 + 2×need 11.811 = 47.24）：');
for (const b of boxes) {
  console.log(`  #${b.i} [${b.x0}, ${b.y0}, ${b.x1}, ${b.y1}]  ${b.x1 - b.x0}×${b.y1 - b.y0} mil`);
}

const names = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(ZIP)})
for n in z.namelist(): print(n)
`], { encoding: 'utf8', timeout: 120000 }).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

const read = (n) => execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(ZIP)})
print(z.read(${JSON.stringify(n)}).decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 30 * 1024 * 1024 })
  .replace(/\r\n/g, '\n').replace(/\r/g, '\n');

const parseFlashes = (body) => {
  const fsM = body.match(/%FSLAX(\d)(\d)Y(\d)(\d)\*%/);
  const scale = Math.pow(10, fsM ? Number(fsM[2]) : 4);
  const out = [];
  for (const m of body.matchAll(/X(-?\d+)Y(-?\d+)[^XD]*?D0?3\*/g)) {
    out.push([Number(m[1]) / scale, Number(m[2]) / scale]);
  }
  return out;
};

let total = 0;
for (const layer of ['Gerber_TopSolderMaskLayer.GTS', 'Gerber_BottomSolderMaskLayer.GBS',
  'Gerber_TopLayer.GTL', 'Gerber_BottomLayer.GBL']) {
  if (!names.includes(layer)) continue;
  const fl = parseFlashes(read(layer));
  let inBox = 0;
  const samples = [];
  for (const [x, y] of fl) {
    for (const b of boxes) {
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) {
        inBox++;
        if (samples.length < 4) samples.push(`(${x.toFixed(1)},${y.toFixed(1)})`);
        break;
      }
    }
  }
  total += inBox;
  console.log(`\n${layer}: 闪点 ${fl.length}，盒内 ${inBox}`
    + (inBox ? `  样例 ${samples.join(' ')}` : ''));
}

console.log('\n' + '='.repeat(70));
if (total === 0) {
  console.log('安全：盒内 0 焊盘 —— 不会封死任何焊盘出线，可以写进 _copperVoids。');
} else {
  console.log(`✗ 盒内有 ${total} 个焊盘 —— 会封死出线，必须缩小盒子。`);
}
