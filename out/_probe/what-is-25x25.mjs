// 那个 24×25 mil 的物体在 (531,-270)/(303,-270)，到底是什么？
//
// 离线方法：从 Gerber 各层的 D03 闪点（焊盘）与 G36/G37 区域里找它。
// 这是不依赖 EDA 的独立证据。
import { execFileSync } from 'node:child_process';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-003234';
const ZIP = DIR + '/Gerber.zip';
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';

const TARGETS = [
  { name: 'obBBox A', x: 531, y: -270.5 },
  { name: 'obBBox B', x: 303, y: -270.5 },
  { name: 'viol 1', x: 515, y: -270 },
  { name: 'viol 2', x: 295, y: -252 },
  { name: 'viol 3', x: 291, y: -270 },
  { name: 'viol 4', x: 519, y: -282 },
];
const TOL = 20;   // mil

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

// 解析某层的 D03 闪点（带孔径 D 码）与 G36 区域
function parseLayer(body) {
  const fsM = body.match(/%FSLAX(\d)(\d)Y(\d)(\d)\*%/);
  const dec = fsM ? Number(fsM[2]) : 4;
  const scale = Math.pow(10, dec);
  const apertures = new Map();
  for (const m of body.matchAll(/%ADD(\d+)([A-Za-z_0-9]+),([\d.Xx]+)\*%/g)) {
    apertures.set(m[1], { shape: m[2], params: m[3].split('X').map(Number) });
  }
  const flashes = [];
  let curD = null;
  // 逐行，跟踪 D 码选择
  for (const line of body.split('\n')) {
    const dsel = line.match(/^D(\d+)\*$/);
    if (dsel && Number(dsel[1]) >= 10) { curD = dsel[1]; continue; }
    // D03 闪点（可能带 X Y）
    const f = line.match(/X(-?\d+)Y(-?\d+)D0?3\*/);
    if (f) {
      flashes.push({
        x: Number(f[1]) / scale, y: Number(f[2]) / scale,
        d: curD, ap: apertures.get(curD) || null,
      });
    }
  }
  return { flashes, apertures, hasRegion: /G36/.test(body) };
}

console.log('目标位置：');
for (const t of TARGETS) console.log(`  ${t.name.padEnd(10)} (${t.x}, ${t.y})`);
console.log(`容差 ${TOL} mil\n`);

const LAYERS = ['Gerber_TopLayer.GTL', 'Gerber_BottomLayer.GBL',
  'Gerber_TopSolderMaskLayer.GTS', 'Gerber_BottomSolderMaskLayer.GBS'];

for (const layer of LAYERS) {
  if (!names.includes(layer)) continue;
  const { flashes, apertures, hasRegion } = parseLayer(read(layer));
  console.log('='.repeat(78));
  console.log(`${layer}：D03 闪点 ${flashes.length} 个，孔径定义 ${apertures.size} 个，含 G36 区域: ${hasRegion}`);

  let found = 0;
  for (const t of TARGETS) {
    const near = flashes.filter((f) => Math.hypot(f.x - t.x, f.y - t.y) <= TOL);
    if (!near.length) continue;
    found++;
    console.log(`  ${t.name} (${t.x}, ${t.y}) 附近 ${near.length} 个闪点：`);
    for (const f of near.slice(0, 4)) {
      const ap = f.ap ? `${f.ap.shape}(${f.ap.params.join(',')})` : '?';
      // 圆形孔径的参数是直径；矩形是 w×h
      const sz = f.ap && f.ap.params.length >= 2
        ? `${f.ap.params[0]}×${f.ap.params[1]}` : (f.ap ? String(f.ap.params[0]) : '?');
      console.log(`     (${f.x.toFixed(1)}, ${f.y.toFixed(1)}) D${f.d} ${ap}  尺寸 ${sz} mil`
        + `  距目标 ${Math.hypot(f.x - t.x, f.y - t.y).toFixed(1)}`);
    }
  }
  if (!found) console.log('  （目标位置附近没有闪点）');
  console.log('');
}

// 若 G36 区域存在，也统计一下
console.log('='.repeat(78));
console.log('G36/G37 区域（覆铜多边形）统计：');
for (const layer of LAYERS) {
  if (!names.includes(layer)) continue;
  const body = read(layer);
  const g36 = (body.match(/G36\*/g) || []).length;
  const g37 = (body.match(/G37\*/g) || []).length;
  if (g36 || g37) console.log(`  ${layer}: G36×${g36} G37×${g37}`);
}
