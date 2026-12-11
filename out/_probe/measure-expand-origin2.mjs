// 用 scripts/pnp-io.mjs 正确解析 PnP，再比对设计坐标与产物坐标。
import { readFileSync } from 'node:fs';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-031629';
const design = JSON.parse(readFileSync('designs/mic-esp32s3-v3.json', 'utf8'));
const MIL = 39.3700787;

// 手动解析：TAB 分隔、带引号、单位 mm
const raw = readFileSync(`${D}/PnP.csv`, 'utf8').replace(/^\uFEFF/, '');
const lines = raw.split(/\r?\n/).filter(Boolean);
const hdr = lines[0].split('\t').map((h) => h.replace(/^"|"$/g, '').trim());
const idx = (re) => hdr.findIndex((h) => re.test(h));
const iDes = idx(/^Designator$/i), iMidX = idx(/^Mid X$/i), iMidY = idx(/^Mid Y$/i), iRot = idx(/^Rotation$/i);
const iDev = idx(/^Device$/i), iFp = idx(/^Footprint$/i);

console.log(`列: des=${iDes} midX=${iMidX} midY=${iMidY} rot=${iRot}`);

const pnp = new Map();
for (const line of lines.slice(1)) {
  const f = line.split('\t').map((x) => x.replace(/^"|"$/g, ''));
  if (!f[iDes]) continue;
  const toMil = (s) => (String(s).endsWith('mm') ? Number(String(s).replace('mm', '')) * MIL : Number(s));
  pnp.set(f[iDes], { x: toMil(f[iMidX]), y: toMil(f[iMidY]), rot: Number(f[iRot]) });
}
console.log(`PnP 解析到 ${pnp.size} 个器件`);

const pl = design._placement || {};
console.log('');
console.log('=== 设计坐标 vs 产物坐标 ===');
const deltas = [];
for (const [k, v] of Object.entries(pl)) {
  const p = pnp.get(k);
  if (!p) { console.log(`  ${k.padEnd(6)} 产物里没有`); continue; }
  deltas.push({ des: k, dx: p.x - v.x, dy: p.y - v.y, dRot: p.rot - v.rot,
    design: [v.x, v.y], art: [p.x, p.y] });
}
for (const d of deltas) {
  console.log(`  ${d.des.padEnd(6)} dx=${d.dx.toFixed(2).padStart(9)} dy=${d.dy.toFixed(2).padStart(9)}`
    + `  dRot=${String(d.dRot).padStart(5)}   设计(${d.design}) → 产物(${d.art.map((z) => z.toFixed(2))})`);
}

console.log('');
const dxr = deltas.map((d) => Math.round(d.dx * 10) / 10);
const dyr = deltas.map((d) => Math.round(d.dy * 10) / 10);
const uniq = (a) => [...new Set(a)].sort((x, y) => x - y);
console.log('  唯一 dx:', uniq(dxr));
console.log('  唯一 dy:', uniq(dyr));
console.log('');
const allZeroX = uniq(dxr).every((x) => Math.abs(x) < 1.5);
const allZeroY = uniq(dyr).every((y) => Math.abs(y) < 1.5);
if (allZeroX && allZeroY) {
  console.log('  ✓ **原点不动**：设计坐标 = 产物坐标（expand 只加板框，不移动器件）');
  console.log('    ⇒ _copperVoids 可以直接用 slotGeoCmp / 钻孔给出的坐标');
} else if (uniq(dxr).length === 1) {
  console.log(`  ⇒ 统一平移 dx=${uniq(dxr)[0]}：设计坐标 = 产物坐标 − ${uniq(dxr)[0]}`);
} else {
  console.log('  ⇒ 平移不一致，需进一步查');
}
