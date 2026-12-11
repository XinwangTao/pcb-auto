// 检查 USBC_Power_ESD 的 Slot Region 叶子到底是什么，以及 NPTH 柱在哪。
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'out/USBC_Power_ESD-20261126-090912';
const MIL = 39.3700787;
const PY = process.env.PCB_AUTO_PYTHON || 'python';

console.log('=== 产物 ===');
console.log(`  ${DIR}`);
console.log('');

// DRC 叶子
const lg = JSON.parse(readFileSync(join(DIR, '_log.json'), 'utf8'));
const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
console.log('DRC 叶子:', JSON.stringify(dl ? dl.v : null));
console.log('');

// slotGeoCmp 详情（含障碍物 bbox）
const cps = (lg.entries || []).filter((e) => e && e.s === 'slotGeoCmp').map((e) => e.v);
console.log(`slotGeoCmp: ${cps.length} 条`);
for (const cp of cps) {
  console.log(`  障碍物 bbox=${JSON.stringify(cp.obBBox)} wh=${JSON.stringify(cp.obWH)}`
    + ` 中心=${JSON.stringify(cp.obCenter)} violInRealHole=${cp.violInRealHole}`);
  if (cp.slots) console.log(`  槽 ${cp.slots.length} 条`);
}
console.log('');

// NPTH 钻孔
const zip = join(DIR, 'Gerber.zip');
if (!existsSync(zip)) { console.log('无 Gerber.zip'); process.exit(0); }
const body = execFileSync(PY, ['-c', `
import zipfile, sys
z = zipfile.ZipFile(sys.argv[1])
print(z.read('Drill_NPTH_Through.DRL').decode('utf-8','replace'))
`, zip], { encoding: 'utf8', timeout: 120000, maxBuffer: 10 * 1024 * 1024 })
  .replace(/\r\n/g, '\n');

const tools = new Map();
for (const m of body.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
console.log('NPTH 工具:', [...tools.entries()].map(([k, v]) => `T${k}=${v}mm`).join(', '));

const holes = [];
let tool = null;
for (const line of body.split('\n')) {
  const tl = line.match(/^T(\d+)\s*$/);
  if (tl) { tool = tl[1]; continue; }
  if (/G85/.test(line)) continue;
  const p = line.match(/^X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)\s*$/);
  if (!p) continue;
  const dia = tools.get(tool);
  if (!dia) continue;
  holes.push({ x: Number(p[1]) * MIL, y: Number(p[2]) * MIL, dia: dia * MIL });
}
console.log(`NPTH 孔 ${holes.length} 个：`);
for (const h of holes) {
  console.log(`  (${h.x.toFixed(2)}, ${h.y.toFixed(2)}) mil  Ø${h.dia.toFixed(2)} mil`
    + ` = ${(h.dia / MIL).toFixed(3)} mm`);
}

// 小圆孔 vs 障碍物中心
const HALF = 11.811; // clearance need
console.log('');
for (const cp of cps) {
  const bb = cp.obBBox || [];
  if (bb.length < 4) continue;
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
  let best = null;
  for (const h of holes) {
    const d = Math.hypot(h.x - cx, h.y - cy);
    if (!best || d < best.d) best = { h, d };
  }
  const w = ((bb[2] - bb[0]) + (bb[3] - bb[1])) / 2;
  console.log(`  障碍物中心 (${cx.toFixed(1)}, ${cy.toFixed(1)}) wh≈${w.toFixed(2)}`);
  if (best) {
    console.log(`    最近 NPTH 孔 (${best.h.x.toFixed(1)}, ${best.h.y.toFixed(1)}) `
      + `Ø${best.h.dia.toFixed(2)} 中心距 ${best.d.toFixed(2)} mil`
      + `${best.d < 2 ? '  ★ 同一位置' : ''}`);
    // 建议禁布盒
    const half = best.h.dia / 2 + HALF;
    console.log(`    建议禁布盒 [${Math.round(best.h.x - half)}, ${Math.round(best.h.y - half)}, `
      + `${Math.round(best.h.x + half)}, ${Math.round(best.h.y + half)}]`
      + ` 边长 ${(half * 2).toFixed(2)} mil`);
  }
}
