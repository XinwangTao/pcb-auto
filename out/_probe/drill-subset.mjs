// 深挖：PTH_Through_Via.DRL 的 93 孔是否严格是 PTH_Through.DRL 的子集？
//
// 若是，则这两个文件描述同一批通孔 —— 一份是"所有 PTH"（含元件孔 + 过孔），
// 另一份是"只有过孔"。两份都提交给厂，厂会按 194 孔计费并按 194 孔钻。
//
// 判据：
//   · Via 的 93 个坐标是否 100% 出现在 PTH 里
//   · PTH 的 99 孔里，扣掉 Via 的 93 个，剩 6 个是什么（元件孔 + 槽孔？）
//   · 工具表是否一致（同一直径）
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
    if (m) { marks.push({ x: +m[1], y: +m[2], tool: cur, slot: true, x2: +m[3], y2: +m[4] }); continue; }
    m = /^X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
    if (m) marks.push({ x: +m[1], y: +m[2], tool: cur, slot: false });
  }
  return { tools, marks };
}

const pthE = entries.find((e) => e.name === 'Drill_PTH_Through.DRL');
const viaE = entries.find((e) => e.name === 'Drill_PTH_Through_Via.DRL');
const npthE = entries.find((e) => e.name === 'Drill_NPTH_Through.DRL');

const pth = parse(TEXT(pthE));
const via = parse(TEXT(viaE));

const key = (m) => `${m.x.toFixed(3)},${m.y.toFixed(3)}`;
const pthSet = new Map(pth.marks.map((m) => [key(m), m]));

console.log('=== 工具表对比 ===');
console.log(`  PTH_Through     : ${[...pth.tools.entries()].map(([k, v]) => `T${k}=${v}`).join(' ')}`);
console.log(`  PTH_Through_Via : ${[...via.tools.entries()].map(([k, v]) => `T${k}=${v}`).join(' ')}`);
console.log('');

console.log('=== Via 的 93 孔是否全在 PTH 里 ===');
let inPth = 0, notInPth = 0;
const notIn = [];
const toolMismatch = [];
for (const m of via.marks) {
  const hit = pthSet.get(key(m));
  if (hit) {
    inPth++;
    // 同坐标但工具号不同时，比直径
    const dVia = via.tools.get(m.tool);
    const dPth = pth.tools.get(hit.tool);
    if (dVia !== dPth) toolMismatch.push({ k: key(m), dVia, dPth });
  } else {
    notInPth++;
    if (notIn.length < 8) notIn.push(m);
  }
}
console.log(`  在 PTH 里: ${inPth}/${via.marks.length}`);
console.log(`  不在 PTH 里: ${notInPth}`);
if (notIn.length) {
  console.log('  不在 PTH 的样本:');
  for (const m of notIn) console.log(`    (${key(m)}) T${m.tool}=${via.tools.get(m.tool)}mm`);
}
const actualMismatch = toolMismatch.filter((x) => x.dVia !== x.dPth);
console.log(`  同坐标但直径不同: ${actualMismatch.length}`);

console.log('');
console.log('=== PTH 里扣掉 Via 后剩下什么 ===');
const viaKeys = new Set(via.marks.map(key));
const leftover = pth.marks.filter((m) => !viaKeys.has(key(m)));
console.log(`  PTH ${pth.marks.length} 孔 - Via ${via.marks.length} 孔 = 剩 ${leftover.length} 孔`);
const byTool = new Map();
for (const m of leftover) {
  const t = m.tool;
  if (!byTool.has(t)) byTool.set(t, { n: 0, slot: 0 });
  const v = byTool.get(t);
  v.n++; if (m.slot) v.slot++;
}
for (const [t, v] of [...byTool.entries()].sort((a, b) => a[0] - b[0])) {
  console.log(`    T${t} (${pth.tools.get(t)}mm): ${v.n} 孔，其中槽孔 ${v.slot}`);
}
console.log('  剩下孔的位置:');
for (const m of leftover.slice(0, 12)) {
  console.log(`    (${key(m)}) T${m.tool}=${pth.tools.get(m.tool)}mm${m.slot ? ' [SLOT]' : ''}`);
}

console.log('');
console.log('=== 结论 ===');
if (notInPth === 0 && actualMismatch.length === 0) {
  console.log('  ★ **Via 的 93 孔是 PTH 的严格子集，直径也一致。**');
  console.log('    这两个文件描述同一批孔 —— 一份是"全部 PTH"，另一份是"其中的过孔"。');
  console.log('    厂按 194 孔计费、按 194 孔钻，其中 93 个是同一位置钻第二遍。');
  console.log('');
  console.log('    正解：只交一份。要么删掉 Via 文件（PTH 已含全部），');
  console.log('    要么把 PTH 拆成"元件孔"和"过孔"两份互不重叠。');
  console.log('    前者更简单：PTH_Through 已含全部 99 孔，Via 文件是冗余。');
} else {
  console.log('  两者不是严格包含关系，需要逐孔核对。');
}
