// Mic_V3 的 3 条 Slot Region 叶子：是不是和 esp32-usbc 同一个 NPTH 定位柱机制？
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-031629';
const MIL = 39.3700787;
const PY = process.env.PCB_AUTO_PYTHON || 'python';

const lg = JSON.parse(readFileSync(join(D, '_log.json'), 'utf8'));
const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
console.log('=== DRC 叶子 ===');
console.log('  byType:', JSON.stringify(dl.v.byType));
if (dl.v.sample) {
  console.log('  sample:');
  for (const s of dl.v.sample) console.log('   ', JSON.stringify(s));
}

console.log('');
const cps = (lg.entries || []).filter((e) => e && e.s === 'slotGeoCmp').map((e) => e.v);
console.log(`=== slotGeoCmp: ${cps.length} 条 ===`);
for (const cp of cps) console.log('   ', JSON.stringify(cp).slice(0, 240));

for (const key of ['slotHoleUsed', 'holeTypes', 'copperVoids', 'slotKeepout']) {
  const e = (lg.entries || []).find((x) => x && x.s === key);
  if (e) console.log(`  ${key}: ${JSON.stringify(e.v).slice(0, 240)}`);
}

// NPTH 钻孔
console.log('');
const zip = join(D, 'Gerber.zip');
if (!existsSync(zip)) { console.log('无 Gerber.zip'); process.exit(0); }

const body = execFileSync(PY, ['-c', `
import zipfile, sys
z = zipfile.ZipFile(sys.argv[1])
for nm in ("Drill_NPTH_Through.DRL", "Drill_PTH_Through.DRL"):
    try:
        print("@@@" + nm)
        print(z.read(nm).decode("utf-8","replace"))
    except KeyError:
        pass
`, zip], { encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024 });

const sections = String(body).split('@@@').filter((x) => x.trim());
for (const sec of sections) {
  const nl = sec.indexOf('\n');
  const fname = sec.slice(0, nl).trim();
  const text = sec.slice(nl + 1).replace(/\r\n/g, '\n');
  const tools = new Map();
  for (const m of text.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
  console.log(`=== ${fname} === 工具: ${[...tools.entries()].map(([k, v]) => `T${k}=${v}mm`).join(', ')}`);
  const holes = [];
  let tool = null;
  for (const line of text.split('\n')) {
    const tl = line.match(/^T(\d+)\s*$/);
    if (tl) { tool = tl[1]; continue; }
    if (/G85/.test(line)) continue;
    const p = line.match(/^X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)\s*$/);
    if (!p) continue;
    const dia = tools.get(tool);
    if (!dia) continue;
    holes.push({ x: +(Number(p[1]) * MIL).toFixed(2), y: +(Number(p[2]) * MIL).toFixed(2), dia: +(dia * MIL).toFixed(2) });
  }
  console.log(`  圆孔 ${holes.length} 个`);
  // 只列小孔（可能是定位柱）
  const small = holes.filter((h) => h.dia < 60);
  if (small.length) {
    console.log(`  小孔（Ø<60mil）${small.length} 个：`);
    for (const h of small.slice(0, 12)) console.log(`    (${h.x}, ${h.y}) Ø${h.dia} mil = ${(h.dia / MIL).toFixed(3)} mm`);
    if (small.length > 12) console.log(`    …另 ${small.length - 12} 个`);
  }
}
