// 查清 PTH_Through 的 99 孔构成：6 个插件孔 + 93 个过孔？
//
// fabcheck 报 drill.tht.mismatch：插件焊盘孔 99 个，但 GBS 底层阻焊开窗只有 6 个。
// 若 93 个过孔本来就不该有阻焊开窗，那 PTH 文件把它们算成「插件焊盘孔」是错的。
//
// 判据：
//   · PTH 里 93 个（与 Via 重合的）孔的直径分布
//   · 6 个不重合孔的直径与位置
//   · GBS 的 6 个开窗坐标，看是否与那 6 个孔对上
//   · 过孔直径通常 ≤0.3mm，插件孔 0.8~1.0mm
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';

const ZIP = 'out/ESP32S3_Wireless_Mic_V3-20261208-063502/Gerber.zip';
const buf = readFileSync(ZIP);

function readZip(b) {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  const n = b.readUInt16LE(eocd + 10);
  let off = b.readUInt32LE(eocd + 16);
  const out = [];
  for (let k = 0; k < n; k++) {
    const method = b.readUInt16LE(off + 10);
    const csize = b.readUInt32LE(off + 20);
    const nameLen = b.readUInt16LE(off + 28);
    const extraLen = b.readUInt16LE(off + 30);
    const cmtLen = b.readUInt16LE(off + 32);
    const localOff = b.readUInt32LE(off + 42);
    const name = b.slice(off + 46, off + 46 + nameLen).toString('utf8');
    const lNameLen = b.readUInt16LE(localOff + 26);
    const lExtraLen = b.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    out.push({ name, method, data: b.slice(dataStart, dataStart + csize) });
    off += 46 + nameLen + extraLen + cmtLen;
  }
  return out;
}

const entries = readZip(buf);
const TEXT = (e) => (e.method === 0 ? e.data.toString('utf8') : zlib.inflateRawSync(e.data).toString('utf8'));

function parse(txt) {
  const tools = new Map(); const marks = []; let cur = null;
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim(); if (!l) continue;
    let m = /^T(\d+)C([\d.]+)/.exec(l);
    if (m) { tools.set(+m[1], +m[2]); continue; }
    m = /^T(\d+)$/.exec(l);
    if (m) { cur = +m[1]; continue; }
    m = /^X(-?[\d.]+)Y(-?[\d.]+)G85X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
    if (m) { marks.push({ x: +m[1], y: +m[2], tool: cur, slot: true }); continue; }
    m = /^X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
    if (m) marks.push({ x: +m[1], y: +m[2], tool: cur, slot: false });
  }
  return { tools, marks };
}

const pth = parse(TEXT(entries.find((e) => e.name === 'Drill_PTH_Through.DRL')));
const via = parse(TEXT(entries.find((e) => e.name === 'Drill_PTH_Through_Via.DRL')));
const npth = parse(TEXT(entries.find((e) => e.name === 'Drill_NPTH_Through.DRL')));

const k = (m) => `${m.x.toFixed(3)},${m.y.toFixed(3)}`;
const viaKeys = new Set(via.marks.map(k));

console.log('=== PTH_Through 的 99 孔按「是否与 Via 重合」分组 ===');
const overlapMarks = pth.marks.filter((m) => viaKeys.has(k(m)));
const onlyMarks = pth.marks.filter((m) => !viaKeys.has(k(m)));
console.log(`  与 Via 重合: ${overlapMarks.length} 孔`);
console.log(`  只在 PTH  : ${onlyMarks.length} 孔`);

function diaHist(marks, tools, label) {
  const h = new Map();
  for (const m of marks) {
    const d = tools.get(m.tool);
    const key = d === undefined ? 'undefined' : d.toFixed(5);
    h.set(key, (h.get(key) || 0) + 1);
  }
  console.log(`  ${label}:`);
  for (const [d, n] of [...h.entries()].sort((a, b) => +a[0] - +b[0])) {
    console.log(`    ${d} mm : ${n} 孔`);
  }
  return h;
}

console.log('');
diaHist(overlapMarks, pth.tools, '与 Via 重合的孔（应为过孔）');
console.log('');
diaHist(onlyMarks, pth.tools, '只在 PTH 的孔（应为插件孔）');

console.log('');
console.log('=== 槽孔（G85）分布 ===');
console.log(`  与 Via 重合的槽: ${overlapMarks.filter((m) => m.slot).length}`);
console.log(`  只在 PTH 的槽  : ${onlyMarks.filter((m) => m.slot).length}`);

console.log('');
console.log('=== 只在 PTH 的 6 孔位置 ===');
for (const m of onlyMarks) {
  console.log(`  (${k(m)}) T${m.tool}=${pth.tools.get(m.tool)}mm${m.slot ? ' [SLOT]' : ''}`);
}

console.log('');
console.log('=== GBS（底层阻焊）开窗坐标 ===');
const gbsTxt = TEXT(entries.find((e) => e.name === 'Gerber_BottomSolderMaskLayer.GBS'));
// 找所有 D03（闪）坐标
const flashes = [];
for (const raw of gbsTxt.split(/\r?\n/)) {
  const l = raw.trim();
  const m = /^X(-?[\d.]+)Y(-?[\d.]+)D03/.exec(l);
  if (m) flashes.push({ x: +m[1], y: +m[2] });
}
console.log(`  闪（D03）数量: ${flashes.length}`);
for (const f of flashes.slice(0, 12)) console.log(`    (${f.x.toFixed(3)},${f.y.toFixed(3)})`);

console.log('');
console.log('=== 关键比对：GBS 开窗是否与「只在 PTH 的 6 孔」对应 ===');
// GBS 单位可能是 mm 或 inch；先看数量
const unit = /%MOMM\*%/.test(gbsTxt) ? 'mm' : (/%MOIN\*%/.test(gbsTxt) ? 'inch' : '?');
console.log(`  GBS 单位: ${unit}`);
console.log(`  开窗 ${flashes.length} 个，只在 PTH 的孔 ${onlyMarks.length} 个`);
if (flashes.length === onlyMarks.length) {
  console.log('  ★ **数量一致（6 = 6）** —— 说明只有那 6 个插件孔需要阻焊开窗，');
  console.log('    93 个过孔本来就不开窗（盖油）。');
  console.log('');
  console.log('    所以 PTH_Through 把 93 个过孔算进「插件焊盘孔」是错的 ——');
  console.log('    这不是「去重」问题，是**文件语义**问题：');
  console.log('      PTH_Through 应该是「插件孔」，不该包含过孔；');
  console.log('      Via 文件是过孔。两者本该互补，却成了包含关系。');
  console.log('');
  console.log('    正确的去冗余不是删 Via，而是**从 PTH 里删掉那 93 个过孔**，');
  console.log('    让 PTH 只剩 6 个插件孔 + 4 个槽孔。');
}
