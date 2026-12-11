// 修编码：PnP.csv 是 UTF-16LE（不是 UTF-8），字符之间有空字节。
import { readFileSync } from 'node:fs';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-031629';
const design = JSON.parse(readFileSync('designs/mic-esp32s3-v3.json', 'utf8'));
const MIL = 39.3700787;

const buf = readFileSync(`${D}/PnP.csv`);
// BOM 判定：FF FE = UTF-16LE；FE FF = UTF-16BE；EF BB BF = UTF-8
let text;
if (buf[0] === 0xFF && buf[1] === 0xFE) {
  text = buf.toString('utf16le').replace(/^\uFEFF/, '');
  console.log('编码: UTF-16LE（BOM FF FE）');
} else if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
  text = buf.toString('utf8').replace(/^\uFEFF/, '');
  console.log('编码: UTF-8（BOM）');
} else {
  text = buf.toString('utf8');
  console.log('编码: 无 BOM，按 UTF-8');
}

const lines = text.split(/\r?\n/).filter((x) => x.trim());
const sep = lines[0].includes('\t') ? '\t' : ',';
const clean = (s) => String(s).trim().replace(/^"|"$/g, '').trim();
const hdr = lines[0].split(sep).map(clean);
console.log('表头:', hdr.join(' | '));

const idx = (re) => hdr.findIndex((h) => re.test(h));
const iDes = idx(/^Designator$/i), iMidX = idx(/^Mid\s*X$/i), iMidY = idx(/^Mid\s*Y$/i), iRot = idx(/^Rotation$/i);
if (iDes < 0 || iMidX < 0 || iMidY < 0) {
  console.error(`✗ 列定位失败: des=${iDes} midX=${iMidX} midY=${iMidY}`);
  process.exit(2);
}

const toMil = (s) => {
  const t = clean(s);
  if (/mm$/i.test(t)) return Number(t.replace(/mm$/i, '')) * MIL;
  if (/mil$/i.test(t)) return Number(t.replace(/mil$/i, ''));
  return Number(t);
};

const pnp = new Map();
for (const line of lines.slice(1)) {
  const f = line.split(sep).map(clean);
  if (!f[iDes]) continue;
  pnp.set(f[iDes], { x: toMil(f[iMidX]), y: toMil(f[iMidY]), rot: Number(f[iRot]) });
}
console.log(`PnP 解析到 ${pnp.size} 个器件`);

const pl = design._placement || {};
const deltas = [];
for (const [k, v] of Object.entries(pl)) {
  const p = pnp.get(k);
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
  deltas.push({ des: k, dx: p.x - v.x, dy: p.y - v.y, dRot: p.rot - v.rot,
    design: [v.x, v.y], art: [p.x, p.y] });
}

console.log('');
console.log(`=== 可比对器件：${deltas.length} / ${Object.keys(pl).length} ===`);
for (const d of deltas.slice(0, 8)) {
  console.log(`  ${d.des.padEnd(6)} dx=${d.dx.toFixed(2).padStart(9)} dy=${d.dy.toFixed(2).padStart(9)} dRot=${String(d.dRot).padStart(5)}`);
}
if (deltas.length > 8) console.log(`  …另 ${deltas.length - 8} 个`);

if (deltas.length === 0) {
  console.error('');
  console.error('✗ 0 个器件可比对 —— 没测成，不是「原点不动」');
  process.exit(2);
}

const uniq = (a) => [...new Set(a)].sort((x, y) => x - y);
const dxr = uniq(deltas.map((d) => Math.round(d.dx * 10) / 10));
const dyr = uniq(deltas.map((d) => Math.round(d.dy * 10) / 10));
console.log('');
console.log(`  唯一 dx（${dxr.length} 个）:`, dxr.slice(0, 6));
console.log(`  唯一 dy（${dyr.length} 个）:`, dyr.slice(0, 6));
console.log('');

const allZeroX = dxr.every((x) => Math.abs(x) < 1.5);
const allZeroY = dyr.every((y) => Math.abs(y) < 1.5);
if (allZeroX && allZeroY) {
  console.log('  ✓ **原点不动**：设计坐标 = 产物坐标（expand 只加板框，不移动器件）');
  console.log(`    依据：${deltas.length} 个器件的 dx/dy 全部 < 1.5 mil`);
  console.log('    ⇒ _copperVoids 可以直接用 slotGeoCmp / 钻孔给出的坐标');
} else if (dxr.length === 1) {
  console.log(`  ⇒ 统一平移 dx=${dxr[0]}：设计坐标 = 产物坐标 − ${dxr[0]}`);
} else {
  console.log('  ⇒ 平移不一致，需进一步查');
}
