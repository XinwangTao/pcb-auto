// 用权威钻孔几何算 _copperVoids 盒子，并做**安全校验**：盒子里不能有焊盘。
//
// 已知（Drill_PTH_Through.DRL 的 4 条 G85 段 + 遥测交叉验证）：
//   · G85 段 = 槽的**中心线**（两圆端圆心），长度 = 遥测 len − 直径
//       47.244 − 31.496 = 15.748 ↔ 实测 15.75 ✓
//       59.055 − 31.496 = 27.559 ↔ 实测 27.56 ✓
//   · 变换是恒等缩放：pcb_mil = drill_mm × 39.3700787（不翻转）
//       drill x 6.26684 → 246.72 ↔ 遥测 247 ✓
//       drill y −3.18994 → −125.59 ↔ 遥测 −126 ✓
//       drill x 14.91676 → 587.28 ↔ 遥测 587 ✓
//       drill y −7.36985 → −290.15 ↔ 遥测 −290 ✓
//
// 安全校验（对应代码 L4693 的风险「罩偏了会把通道堵死」）：
//   在 GTS（阻焊开窗 = 焊盘）与 GTL 的 D03 闪点里，数落在盒子内的个数。
//   若 > 0，说明盒子罩住了焊盘 —— 那会把那些焊盘的出线全部封死，必须放弃。
import { execFileSync } from 'node:child_process';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329';
const ZIP = DIR + '/Gerber.zip';
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';
const MIL = 39.3700787;

const pyRead = (name) => execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(ZIP)})
print(z.read(${JSON.stringify(name)}).decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 60000, maxBuffer: 30 * 1024 * 1024 })
  .replace(/\r\n/g, '\n').replace(/\r/g, '\n');

// ── ① 读 G85 槽段 ────────────────────────────────────────────────
const drill = pyRead('Drill_PTH_Through.DRL');
const tools = new Map();
for (const m of drill.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
const fmtM = drill.match(/METRIC,LZ,0*\.?(0*)/);
const slots = [];
let tool = null;
for (const line of drill.split('\n')) {
  const tl = line.match(/^T(\d+)\s*$/);
  if (tl) { tool = tl[1]; continue; }
  const g = line.match(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)G85X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)/);
  if (!g) continue;
  // 该文件是 METRIC 且坐标已带小数（如 X6.26684Y-3.38993），直接解析为 mm
  slots.push({
    tool, dia: tools.get(tool) ?? 0.8,
    a: [Number(g[1]), Number(g[2])], b: [Number(g[3]), Number(g[4])],
  });
}
console.log(`G85 槽段：${slots.length} 条，刀具直径 ${[...new Set(slots.map((s) => s.dia))].join(', ')} mm`);

// ── ② 算盒子（mil，PCB 坐标） ────────────────────────────────────
const boxes = slots.map((s, i) => {
  const rMm = s.dia / 2;
  const x0 = (Math.min(s.a[0], s.b[0]) - rMm) * MIL;
  const x1 = (Math.max(s.a[0], s.b[0]) + rMm) * MIL;
  const y0 = (Math.min(s.a[1], s.b[1]) - rMm) * MIL;
  const y1 = (Math.max(s.a[1], s.b[1]) + rMm) * MIL;
  return {
    i, tool: s.tool, dia: s.dia,
    x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x1), y1: Math.round(y1),
  };
});

console.log('\n权威槽包围盒（mil，PCB 坐标，已含刀具半径）：');
for (const b of boxes) {
  console.log(`  #${b.i} T${b.tool} d=${b.dia}mm  [${b.x0}, ${b.y0}, ${b.x1}, ${b.y1}]`
    + `  宽 ${b.x1 - b.x0} 高 ${b.y1 - b.y0} mil`);
}

// ── ③ 安全校验：GTS/GTL 的 D03 闪点是否落在盒内 ──────────────────
const parseFlashes = (body) => {
  const out = [];
  // 取坐标格式
  const fs = body.match(/%FSLAX(\d)(\d)Y(\d)(\d)\*%/);
  const dec = fs ? Number(fs[2]) : 4;
  const scale = Math.pow(10, dec);
  for (const m of body.matchAll(/X(-?\d+)Y(-?\d+)[^XD]*?D0?3\*/g)) {
    out.push([Number(m[1]) / scale, Number(m[2]) / scale]);
  }
  return out;
};

let totalPadsInBox = 0;
for (const layer of ['Gerber_TopSolderMaskLayer.GTS', 'Gerber_TopLayer.GTL']) {
  const body = pyRead(layer);
  const fl = parseFlashes(body);
  console.log(`\n${layer}: D03 闪点 ${fl.length} 个`);
  if (!fl.length) {
    console.log('  （解析不到闪点，检查 FS 格式）：'
      + (body.match(/%FS[^*]*\*%/) || ['(无)'])[0]);
    continue;
  }
  let inAny = 0;
  for (const [x, y] of fl) {
    for (const b of boxes) {
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) {
        inAny++;
        if (inAny <= 6) console.log(`  ★ 焊盘 (${x.toFixed(1)},${y.toFixed(1)}) 落在盒 #${b.i} 内`);
        break;
      }
    }
  }
  totalPadsInBox += inAny;
  console.log(`  落在任一盒内的焊盘：${inAny} / ${fl.length}`);
}

console.log('\n' + '='.repeat(78));
if (totalPadsInBox === 0) {
  console.log('安全校验通过：盒子内没有焊盘 —— 可以写进 _copperVoids。');
} else {
  console.log(`✗ 安全校验失败：共 ${totalPadsInBox} 个焊盘落在盒内。`);
  console.log('  按代码 L4693 的理由（罩偏了会把 GND 通道堵死），**不能**这样写。');
  console.log('  需要先把盒子缩小到只覆盖槽本体，或改用别的机制。');
}
