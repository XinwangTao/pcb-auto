// 解开 Gerber.zip，找钻孔文件，逐孔位统计重复。
//
// fabcheck 报：声明 194 孔 / 唯一 101 孔 / 93 处重复。
// 要查清：重复是
//   (a) 同一坐标被写了两遍（真重复，该去重）
//   (b) 同一坐标但不同工具（那是两个不同孔，不该去重）
//   (c) 多份钻孔文件叠加（例如 PTH + NPTH 各写一遍槽孔的起点）
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const SRC = 'out/ESP32S3_Wireless_Mic_V3-20261208-063502/Gerber.zip';
const TMP = 'out/_probe/_drill_extract';

if (!existsSync(SRC)) { console.error('缺 Gerber.zip'); process.exit(2); }
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

execFileSync('powershell', ['-NoProfile', '-Command',
  `Expand-Archive -LiteralPath '${SRC}' -DestinationPath '${TMP}' -Force`], { stdio: 'pipe' });

console.log('=== 解压后的文件 ===');
function walk(dir, depth = 0) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { console.log('  '.repeat(depth) + `[${e.name}]/`); walk(p, depth + 1); }
    else console.log('  '.repeat(depth) + e.name);
  }
}
walk(TMP);

// 找所有钻孔文件
const drillFiles = [];
function collect(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) collect(p);
    else if (/\.(drl|txt)$/i.test(e.name) && /drill|npth|pth/i.test(e.name)) drillFiles.push(p);
  }
}
collect(TMP);
console.log('');
console.log('=== 钻孔文件 ===');
for (const f of drillFiles) console.log(`  ${f}  ${readFileSync(f).length} B`);

function parseDrill(path) {
  const txt = readFileSync(path, 'utf8');
  const lines = txt.split(/\r?\n/);
  const tools = new Map();
  const marks = [];
  let cur = null, dec = 3, inch = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^METRIC|,M71|\bLZ\b/i.test(line)) { inch = false; continue; }
    if (/^INCH|,M72/i.test(line)) { inch = true; continue; }
    let m = /^T(\d+)C([\d.]+)/.exec(line);
    if (m) { tools.set(Number(m[1]), Number(m[2])); continue; }
    m = /^T(\d+)$/.exec(line);
    if (m) { cur = Number(m[1]); continue; }
    m = /^X(-?[\d.]+)Y(-?[\d.]+)G85X(-?[\d.]+)Y(-?[\d.]+)/.exec(line);
    if (m) {
      marks.push({ x: Number(m[1]), y: Number(m[2]), tool: cur, slot: true,
        x2: Number(m[3]), y2: Number(m[4]) });
      continue;
    }
    m = /^X(-?[\d.]+)Y(-?[\d.]+)/.exec(line);
    if (m) marks.push({ x: Number(m[1]), y: Number(m[2]), tool: cur, slot: false });
  }
  return { tools, marks, inch, dec };
}

console.log('');
for (const f of drillFiles) {
  const { tools, marks, inch } = parseDrill(f);
  console.log(`=== ${f.split(/[\\/]/).pop()} ===`);
  console.log(`  工具: ${[...tools.entries()].map(([t, d]) => `T${t}=${d}`).join(' ')}`);
  console.log(`  孔位记录: ${marks.length}`);

  // 按坐标分组
  const byXY = new Map();
  for (const m of marks) {
    const k = `${m.x.toFixed(3)},${m.y.toFixed(3)}`;
    if (!byXY.has(k)) byXY.set(k, []);
    byXY.get(k).push(m);
  }
  const dupGroups = [...byXY.entries()].filter(([, v]) => v.length > 1);
  console.log(`  唯一坐标: ${byXY.size}`);
  console.log(`  重复坐标组: ${dupGroups.length}`);

  // 重复的性质
  let sameTool = 0, diffTool = 0, slotStartDup = 0;
  for (const [, v] of dupGroups) {
    const toolSet = new Set(v.map((x) => x.tool));
    if (toolSet.size === 1) sameTool++; else diffTool++;
    if (v.some((x) => x.slot)) slotStartDup++;
  }
  console.log(`    同工具重复（真重复）: ${sameTool}`);
  console.log(`    不同工具（是两个不同孔）: ${diffTool}`);
  console.log(`    含槽孔标记: ${slotStartDup}`);
  console.log(`  重复样本（前 8 组）:`);
  for (const [k, v] of dupGroups.slice(0, 8)) {
    console.log(`    (${k}) × ${v.length}: `
      + v.map((x) => `T${x.tool}${x.slot ? '/SLOT' : ''}`).join(' '));
  }
  console.log('');
}
