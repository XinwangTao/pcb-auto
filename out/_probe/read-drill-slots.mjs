// 从 Gerber.zip 里读 Drill_PTH_Through.DRL 的 G85 槽段**精确端点**。
//
// 这是权威几何：G85 直接给槽两端坐标，不用猜朝向。
// pipeline3.js L4692 自己记着这条线索，但没人用它推禁布区矩形 ——
// 都在用遥测里的 at/rot 猜「len 沿哪个轴」，我上一轮猜了两种都不吻合。
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329';
const zip = join(DIR, 'Gerber.zip');
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';

if (!existsSync(zip)) { console.log('没有 Gerber.zip'); process.exit(1); }

const pyRun = (code) => execFileSync(PY, ['-c', code], {
  encoding: 'utf8', timeout: 60000, maxBuffer: 20 * 1024 * 1024,
});
const pyStr = (code) => pyRun(code).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

const ZIP = JSON.stringify(zip);

// ① 列出内容
const list = pyStr(`
import zipfile
z = zipfile.ZipFile(${ZIP})
for n in z.namelist(): print(n)
`).split('\n').map((x) => x.trim()).filter(Boolean);

console.log('Gerber.zip 内容：');
for (const n of list) console.log('  ' + n);

// ② 取 PTH 钻孔文件（精确名字，不做模糊匹配）
const drillName = list.find((n) => n === 'Drill_PTH_Through.DRL');
if (!drillName) {
  console.log('\n✗ 没有 Drill_PTH_Through.DRL，实际文件见上');
  process.exit(1);
}

const body = pyStr(`
import zipfile
z = zipfile.ZipFile(${ZIP})
print(z.read(${JSON.stringify(drillName)}).decode('utf-8', 'replace'))
`);

console.log('\n' + '='.repeat(78));
console.log('文件:', drillName);
console.log('='.repeat(78));

// ③ 刀具定义
const tools = new Map();
for (const m of body.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
console.log('刀具（直径 mm）：', [...tools.entries()].map(([k, v]) => `T${k}=${v}`).join(', '));

// ④ 坐标格式
const fmtM = body.match(/FORMAT=\{(\d):(\d)/);
const dec = fmtM ? Number(fmtM[2]) : 3;
const scale = Math.pow(10, dec);
const mm = (s) => Number(s) / scale;
console.log(`FORMAT 小数位=${dec}`);

// ⑤ G85 槽段（一行内两点）
const slots = [];
let tool = null;
for (const line of body.split('\n')) {
  const tl = line.match(/^T(\d+)\s*$/);
  if (tl) { tool = tl[1]; continue; }
  const g = line.match(/X(-?\d+)Y(-?\d+)G85X(-?\d+)Y(-?\d+)/);
  if (!g) continue;
  slots.push({
    tool, dia: tools.get(tool) ?? null,
    x1: mm(g[1]), y1: mm(g[2]), x2: mm(g[3]), y2: mm(g[4]),
  });
}

console.log(`\nG85 槽段：${slots.length} 条`);
const MIL = 39.3700787;
for (const s of slots) {
  const w = Math.abs(s.x2 - s.x1), h = Math.abs(s.y2 - s.y1);
  const len = Math.hypot(w, h);
  const axis = w > h ? '沿X' : (h > w ? '沿Y' : '圆');
  console.log(`  T${s.tool} d=${s.dia}mm (${s.x1},${s.y1})→(${s.x2},${s.y2})`
    + `  Δ=(${w.toFixed(3)},${h.toFixed(3)}) 长=${len.toFixed(3)}mm  **${axis}**`);
}

// ⑥ 与遥测对照
const TELE = [
  { name: 'S1', x: 247, y: -126, len: 47.244 },
  { name: 'S2', x: 247, y: -290, len: 59.055 },
  { name: 'S3', x: 587, y: -290, len: 59.055 },
  { name: 'S4', x: 587, y: -126, len: 47.244 },
];
console.log('\n与遥测对照（mil）：');
for (const s of slots) {
  const cx = (s.x1 + s.x2) / 2 * MIL, cy = (s.y1 + s.y2) / 2 * MIL;
  const lenMil = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * MIL;
  let best = null;
  for (const t of TELE) {
    const d = Math.hypot(t.x - cx, t.y - cy);
    if (!best || d < best.d) best = { t, d };
  }
  console.log(`  钻孔中 (${cx.toFixed(1)},${cy.toFixed(1)}) 长 ${lenMil.toFixed(2)}`
    + `  ↔ ${best.t.name} (${best.t.x},${best.t.y}) 长 ${best.t.len}  距 ${best.d.toFixed(1)}`);
}

// ⑦ 算每个槽的轴对齐包围盒（mil，含刀具半径），这是 _copperVoids 需要的形状
console.log('\n' + '='.repeat(78));
console.log('每个槽的轴对齐包围盒（mil，PCB 坐标；已含刀具半径）：');
const boxes = [];
for (const s of slots) {
  const r = (s.dia ?? 0.8) / 2;
  const bx0 = (Math.min(s.x1, s.x2) - r) * MIL;
  const bx1 = (Math.max(s.x1, s.x2) + r) * MIL;
  const by0 = (Math.min(s.y1, s.y2) - r) * MIL;
  const by1 = (Math.max(s.y1, s.y2) + r) * MIL;
  const b = {
    x0: Math.round(bx0), y0: Math.round(by0),
    x1: Math.round(bx1), y1: Math.round(by1),
  };
  boxes.push(b);
  console.log(`  [${b.x0}, ${b.y0}, ${b.x1}, ${b.y1}]  `
    + `宽 ${b.x1 - b.x0} 高 ${b.y1 - b.y0} mil`);
}
console.log('\n（换算回 mm：1 mil = 0.0254 mm）');
for (const b of boxes) {
  console.log(`  x[${(b.x0 * 0.0254).toFixed(2)}, ${(b.x1 * 0.0254).toFixed(2)}] `
    + `y[${(b.y0 * 0.0254).toFixed(2)}, ${(b.y1 * 0.0254).toFixed(2)}] mm`);
}
