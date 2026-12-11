// 确认：DRC 报的 "Slot Region" 障碍物尺寸 vs 钻孔槽尺寸。
//
// 这是对上一轮归因的**证伪**检查。
// 上一轮我断言 horiz 判反是那 4 个叶子的根因。若 DRC 的障碍物 bbox
// 与钻孔槽 bbox 尺寸不符，则它们不是同一个对象，归因错误。
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const MIL = 39.3700787;
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';

const RUNS = [
  ['修复前 233329', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329'],
  ['修复后 003234', 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-003234'],
];

function drillSlots(zip) {
  const drill = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
print(z.read('Drill_PTH_Through.DRL').decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 20 * 1024 * 1024 })
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const tools = new Map();
  for (const m of drill.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
  const out = [];
  let tool = null;
  for (const line of drill.split('\n')) {
    const tl = line.match(/^T(\d+)\s*$/);
    if (tl) { tool = tl[1]; continue; }
    const g = line.match(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)G85X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)/);
    if (!g) continue;
    const dia = tools.get(tool) ?? 0.8;
    const xs = [Number(g[1]), Number(g[3])], ys = [Number(g[2]), Number(g[4])];
    out.push({
      center: [(xs[0] + xs[1]) / 2 * MIL, (ys[0] + ys[1]) / 2 * MIL],
      w: (Math.max(...xs) - Math.min(...xs) + dia) * MIL,
      h: (Math.max(...ys) - Math.min(...ys) + dia) * MIL,
    });
  }
  return out;
}

for (const [tag, dir] of RUNS) {
  console.log('='.repeat(80));
  console.log(tag);
  if (!existsSync(dir + '/_log.json')) { console.log('  无日志'); continue; }
  const lg = JSON.parse(readFileSync(dir + '/_log.json', 'utf8'));
  const ent = lg.entries || [];
  const cps = ent.filter((e) => e && e.s === 'slotGeoCmp').map((e) => e.v);
  const drill = drillSlots(dir + '/Gerber.zip');

  console.log(`  钻孔槽（权威）${drill.length} 条：`);
  for (const s of drill) {
    console.log(`    中心 (${s.center[0].toFixed(1)}, ${s.center[1].toFixed(1)})  ${s.w.toFixed(1)}×${s.h.toFixed(1)} mil`);
  }

  console.log(`\n  DRC 报的「Slot Region」障碍物（slotGeoCmp）${cps.length} 条：`);
  for (const cp of cps) {
    const bb = cp.obBBox || [];
    const w = bb[2] - bb[0], h = bb[3] - bb[1];
    const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    // 找最近的钻孔槽
    let best = null;
    for (const s of drill) {
      const dd = Math.hypot(s.center[0] - cx, s.center[1] - cy);
      if (!best || dd < best.d) best = { s, d: dd };
    }
    const sizeMatch = best && Math.abs(best.s.w - w) < 3 && Math.abs(best.s.h - h) < 3;
    console.log(`    bbox=[${bb.map((v) => Math.round(v)).join(',')}]  ${w}×${h} mil  中心 (${cx.toFixed(1)}, ${cy.toFixed(1)})`);
    console.log(`      violInRealHole=${cp.violInRealHole}  最近钻孔槽距 ${best ? best.d.toFixed(1) : 'n/a'} mil`
      + ` (该槽 ${best ? best.s.w.toFixed(1) : '?'}×${best ? best.s.h.toFixed(1) : '?'})`
      + `  ${sizeMatch ? '尺寸相符' : '★ 尺寸不符 —— 不是同一个对象'}`);
  }
  console.log('');
}

console.log('='.repeat(80));
console.log('结论判据：');
console.log('  · 若障碍物尺寸 ≠ 钻孔槽尺寸（且 violInRealHole=false）→ 它们不是同一对象，');
console.log('    则「horiz 判反」不是这些叶子的原因，上一轮的归因是错的。');
console.log('  · 若尺寸相符 → 归因成立，horiz 就是根因。');
