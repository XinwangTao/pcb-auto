// 直接读 Gerber.zip 里的三个钻孔文件，统计重复孔位。
//
// fabcheck 报：声明 194 孔 / 唯一 101 孔 / 93 处重复。
// 要分清三种"重复"：
//   (a) 同一坐标同一工具写了两遍 —— 真重复，该去重（计费翻倍）
//   (b) 同一坐标不同工具 —— 是两个不同孔（例如定位孔 + 过孔），不该去重
//   (c) 槽孔的起点与另一孔的坐标重合 —— 也是真重复
//
// 用 zlib 手动解 zip（零依赖，避免 Expand-Archive 的目录问题）。
import { readFileSync } from 'node:fs';

const ZIP = 'out/ESP32S3_Wireless_Mic_V3-20261208-063502/Gerber.zip';
const buf = readFileSync(ZIP);

// ── 最小 ZIP 读取（只支持 stored/deflate，文件名在中央目录）──────────
function readZip(b) {
  // 找 End of Central Directory
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('no EOCD');
  const n = b.readUInt16LE(eocd + 10);
  let off = b.readUInt32LE(eocd + 16);
  const out = [];
  for (let k = 0; k < n; k++) {
    if (b.readUInt32LE(off) !== 0x02014b50) break;
    const method = b.readUInt16LE(off + 10);
    const csize = b.readUInt32LE(off + 20);
    const usize = b.readUInt32LE(off + 24);
    const nameLen = b.readUInt16LE(off + 28);
    const extraLen = b.readUInt16LE(off + 30);
    const cmtLen = b.readUInt16LE(off + 32);
    const localOff = b.readUInt32LE(off + 42);
    const name = b.slice(off + 46, off + 46 + nameLen).toString('utf8');
    // 从 local header 定位数据
    const lNameLen = b.readUInt16LE(localOff + 26);
    const lExtraLen = b.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = b.slice(dataStart, dataStart + csize);
    if (method === 0) out.push({ name, data: raw, usize });
    else if (method === 8) {
      out.push({ name, deflated: raw, usize });
    }
    off += 46 + nameLen + extraLen + cmtLen;
  }
  return out;
}

const entries = readZip(buf);
console.log(`=== Gerber.zip 内 ${entries.length} 项 ===`);
for (const e of entries) {
  console.log(`  ${e.name}  ${e.usize} B  ${e.deflated ? 'deflate' : 'stored'}`);
}

// 用 DecompressionStream 解 deflate-raw（Node 18+ 有 zlib 的 inflateRawSync）
import zlib from 'node:zlib';
function text(e) {
  if (e.data) return e.data.toString('utf8');
  return zlib.inflateRawSync(e.deflated).toString('utf8');
}

const drills = entries.filter((e) => /\.DRL$/i.test(e.name));
console.log('');
console.log(`=== 钻孔文件 ${drills.length} 个 ===`);

function parseDrill(txt) {
  const lines = txt.split(/\r?\n/);
  const tools = new Map();
  const marks = [];
  let cur = null;
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    let m = /^T(\d+)C([\d.]+)/.exec(l);
    if (m) { tools.set(Number(m[1]), Number(m[2])); continue; }
    m = /^T(\d+)$/.exec(l);
    if (m) { cur = Number(m[1]); continue; }
    m = /^X(-?[\d.]+)Y(-?[\d.]+)G85X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
    if (m) { marks.push({ x: +m[1], y: +m[2], tool: cur, slot: true }); continue; }
    m = /^X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
    if (m) marks.push({ x: +m[1], y: +m[2], tool: cur, slot: false });
  }
  return { tools, marks };
}

let allMarks = [];
for (const e of drills) {
  const t = text(e);
  const { tools, marks } = parseDrill(t);
  const name = e.name.replace(/^Drill_|\.DRL$/g, '');
  console.log('');
  console.log(`--- ${e.name} ---`);
  console.log(`  工具: ${[...tools.entries()].map(([k, v]) => `T${k}=${v}mm`).join(' ')}`);
  console.log(`  孔位记录: ${marks.length}   槽孔: ${marks.filter((m) => m.slot).length}`);

  const byXY = new Map();
  for (const m of marks) {
    const k = `${m.x.toFixed(3)},${m.y.toFixed(3)}`;
    if (!byXY.has(k)) byXY.set(k, []);
    byXY.get(k).push(m);
  }
  const dups = [...byXY.entries()].filter(([, v]) => v.length > 1);
  let same = 0, diff = 0, slot = 0;
  for (const [, v] of dups) {
    const ts = new Set(v.map((x) => x.tool));
    if (ts.size === 1) same++; else diff++;
    if (v.some((x) => x.slot)) slot++;
  }
  console.log(`  唯一坐标: ${byXY.size}   重复组: ${dups.length}`
    + `   (同工具=${same} 不同工具=${diff} 含槽孔=${slot})`);
  for (const [k, v] of dups.slice(0, 6)) {
    console.log(`      (${k}) ×${v.length}: ${v.map((x) => `T${x.tool}${x.slot ? '/SLOT' : ''}`).join(' ')}`);
  }
  allMarks.push(...marks.map((m) => ({ ...m, file: name })));
}

console.log('');
console.log('=== 三个文件合计 ===');
console.log(`  孔位记录总数: ${allMarks.length}`);
const g = new Map();
for (const m of allMarks) {
  const k = `${m.x.toFixed(3)},${m.y.toFixed(3)}`;
  if (!g.has(k)) g.set(k, []);
  g.get(k).push(m);
}
console.log(`  唯一坐标: ${g.size}`);
const dupAll = [...g.entries()].filter(([, v]) => v.length > 1);
console.log(`  重复坐标组: ${dupAll.length}   多出孔数: ${allMarks.length - g.size}`);
console.log('');
console.log('  跨文件重复（同一坐标出现在 2+ 个钻孔文件里）:');
let crossFile = 0;
for (const [k, v] of dupAll) {
  const files = new Set(v.map((x) => x.file));
  if (files.size > 1) {
    crossFile++;
    if (crossFile <= 8) {
      console.log(`      (${k}) ×${v.length}: ${v.map((x) => `T${x.tool}@${x.file}`).join(' ')}`);
    }
  }
}
console.log(`  跨文件重复组: ${crossFile} / ${dupAll.length}`);
