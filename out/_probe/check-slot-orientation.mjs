// 核对：pipeline3 的 slotHoleUsed.holeBox 朝向 vs 钻孔文件 G85 的实际朝向。
//
// 日志证据（233329）：
//   slotHoleUsed: {"slotNum":"1","hole":[31.496,59.055],"horiz":true,"slotXY":[247,-290],
//                  "holeBox":[217,-306,276,-274]}   ← 59 宽 × 32 高 = 水平
//   钻孔 G85:     Δx=0, Δy=0.7mm ⇒ 中心线竖直，包围盒应是 31.5 宽 × 59 高
//
// 若 pipeline 把槽当成水平而实际是竖直，那么 clearance 修的就是一个**旋转了 90° 的矩形**，
// 这能解释为什么它修不动（甚至越修越多：clearanceReverted from 4 to 9）。
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329';
const MIL = 39.3700787;
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';

// ── ① 日志里的全部 slotHoleUsed ────────────────────────────────────
const lg = JSON.parse(readFileSync(DIR + '/_log.json', 'utf8'));
const ent = lg.entries || [];
const used = ent.filter((e) => e && e.s === 'slotHoleUsed').map((e) => e.v);
console.log(`slotHoleUsed 事件：${used.length} 条`);
for (const u of used) {
  const hb = u.holeBox || [];
  const w = hb[2] - hb[0], h = hb[3] - hb[1];
  console.log(`  slotNum=${u.slotNum} net=${u.slotNet} slotXY=${JSON.stringify(u.slotXY)}`
    + ` hole=${JSON.stringify(u.hole)} horiz=${u.horiz}`);
  console.log(`    holeBox=${JSON.stringify(hb)}  宽=${w} 高=${h}`
    + `  ⇒ 形状是 ${w > h ? '水平' : '竖直'}`);
}

// ── ② 钻孔文件里的权威朝向 ────────────────────────────────────────
const zip = DIR + '/Gerber.zip';
if (!existsSync(zip)) { console.log('\n没有 Gerber.zip'); process.exit(1); }
const drill = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
print(z.read('Drill_PTH_Through.DRL').decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 60000, maxBuffer: 20 * 1024 * 1024 })
  .replace(/\r\n/g, '\n').replace(/\r/g, '\n');

const tools = new Map();
for (const m of drill.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));

const drillSlots = [];
let tool = null;
for (const line of drill.split('\n')) {
  const tl = line.match(/^T(\d+)\s*$/);
  if (tl) { tool = tl[1]; continue; }
  const g = line.match(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)G85X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)/);
  if (!g) continue;
  const dia = tools.get(tool) ?? 0.8;
  const xs = [Number(g[1]), Number(g[3])], ys = [Number(g[2]), Number(g[4])];
  const r = dia / 2;
  const box = [
    Math.round((Math.min(...xs) - r) * MIL), Math.round((Math.min(...ys) - r) * MIL),
    Math.round((Math.max(...xs) + r) * MIL), Math.round((Math.max(...ys) + r) * MIL),
  ];
  const w = box[2] - box[0], h = box[3] - box[1];
  drillSlots.push({
    center: [Math.round((xs[0] + xs[1]) / 2 * MIL), Math.round((ys[0] + ys[1]) / 2 * MIL)],
    box, w, h, horiz: w > h, dia,
    deltaMm: [Math.abs(xs[1] - xs[0]), Math.abs(ys[1] - ys[0])],
  });
}

console.log(`\n钻孔 G85 槽段（权威）：${drillSlots.length} 条`);
for (const s of drillSlots) {
  console.log(`  center=${JSON.stringify(s.center)} box=${JSON.stringify(s.box)}`
    + `  宽=${s.w} 高=${s.h}  => 形状是 ${s.horiz ? '水平' : '竖直'}`
    + `  (Δmm=${s.deltaMm.map((x) => x.toFixed(4)).join(',')})`);
}

// ── ③ 逐条对照：按中心点匹配，比较朝向 ─────────────────────────────
console.log('\n' + '='.repeat(80));
console.log('逐条对照（按 slotXY/center 匹配，容差 15 mil）');
console.log('='.repeat(80));
let mismatches = 0;
for (const u of used) {
  const xy = u.slotXY || [];
  let best = null;
  for (const s of drillSlots) {
    const d = Math.hypot(s.center[0] - xy[0], s.center[1] - xy[1]);
    if (!best || d < best.d) best = { s, d };
  }
  if (!best || best.d > 15) {
    console.log(`  slotNum=${u.slotNum} slotXY=${JSON.stringify(xy)} → 找不到对应钻孔槽（最近 ${best ? best.d.toFixed(1) : 'n/a'} mil）`);
    continue;
  }
  const hb = u.holeBox || [];
  const w = hb[2] - hb[0], h = hb[3] - hb[1];
  const pipeHoriz = w > h;
  const agree = pipeHoriz === best.s.horiz;
  if (!agree) mismatches++;
  console.log(`  slotNum=${u.slotNum} @${JSON.stringify(xy)} ↔ 钻孔 @${JSON.stringify(best.s.center)} (距 ${best.d.toFixed(1)} mil)`);
  console.log(`    pipeline: ${JSON.stringify(hb)} ${w}×${h} ⇒ ${pipeHoriz ? '水平' : '竖直'}`);
  console.log(`    钻孔:     ${JSON.stringify(best.s.box)} ${best.s.w}×${best.s.h} ⇒ ${best.s.horiz ? '水平' : '竖直'}`);
  console.log(`    ${agree ? '✓ 朝向一致' : '★ 朝向不一致 —— 修的是旋转 90° 的矩形'}`);
}

console.log('');
if (mismatches) {
  console.log(`✗ ${mismatches} 条朝向不一致 —— 这就是 clearance 修不动槽违规的机制性原因：`);
  console.log('  它按一个旋转 90° 的矩形去推走线，推完原位仍然违规（甚至推出新的）。');
  console.log('  日志侧面印证：clearanceReverted {"from":4,"to":9,"why":"这一轮 clearance 越修越多，整轮撤回"}');
} else {
  console.log('朝向全部一致 —— 槽矩形朝向不是问题所在，需要另找原因。');
}

// ── ④ 顺带把 clearance 修不动的证据打全 ───────────────────────────
console.log('\n' + '='.repeat(80));
console.log('clearance 修复轮次的完整证据链');
console.log('='.repeat(80));
for (const n of ['clearanceRound', 'clearanceFixes', 'clearanceReverted', 'connAfterClearance', 'drcLeafCount']) {
  const hits = ent.filter((e) => e && e.s === n);
  for (const h of hits) console.log(`  ${n}: ${JSON.stringify(h.v).slice(0, 240)}`);
}
