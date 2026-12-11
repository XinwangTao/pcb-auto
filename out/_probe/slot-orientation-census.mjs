// 全库统计：pipeline 的 slotHoleUsed.holeBox 朝向 vs 钻孔 G85 朝向，有多少条对不上。
//
// 这是目标第 2 条头号阻断的机制性根因候选：
//   pipeline3.js L6564 `const horiz = Math.abs(((rot % 180) + 180) % 180) < 45;`
//   rot=180 ⇒ horiz=true（长轴沿 X）
//   但钻孔 G85 在 rot=180 的槽上给的是 Δx=0（长轴沿 Y）
// 若成立，clearance 修的是一个旋转 90° 的矩形 ⇒ 推走线推不到真位置 ⇒
// 修完仍违规甚至更多（日志 clearanceReverted from 4 to 9 正是这个形状）。
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const MIL = 39.3700787;
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';

const dirs = readdirSync('out').filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join('out', d)).isDirectory(); }
  catch { return false; }
});

const drillCache = new Map();
function drillSlotsOf(dir) {
  const zip = join('out', dir, 'Gerber.zip');
  if (!existsSync(zip)) return null;
  if (drillCache.has(zip)) return drillCache.get(zip);
  let out = null;
  try {
    const names = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
for n in z.namelist(): print(n)
`], { encoding: 'utf8', timeout: 60000 }).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (!names.includes('Drill_PTH_Through.DRL')) { drillCache.set(zip, null); return null; }
    const drill = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
print(z.read('Drill_PTH_Through.DRL').decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 60000, maxBuffer: 20 * 1024 * 1024 })
      .replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const tools = new Map();
    for (const m of drill.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
    const slots = [];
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
        (Math.min(...xs) - r) * MIL, (Math.min(...ys) - r) * MIL,
        (Math.max(...xs) + r) * MIL, (Math.max(...ys) + r) * MIL,
      ];
      const w = box[2] - box[0], h = box[3] - box[1];
      slots.push({
        center: [(xs[0] + xs[1]) / 2 * MIL, (ys[0] + ys[1]) / 2 * MIL],
        w, h, horiz: w > h,
      });
    }
    out = slots;
  } catch { out = null; }
  drillCache.set(zip, out);
  return out;
}

const rows = [];
for (const d of dirs) {
  const lp = join('out', d, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ent = lg.entries || [];
  const used = ent.filter((e) => e && e.s === 'slotHoleUsed').map((e) => e.v);
  if (!used.length) continue;

  let name = d;
  try {
    const s = JSON.parse(readFileSync(join('out', d, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) name = s.name;
  } catch { /* 目录名兜底 */ }

  const ds = drillSlotsOf(d);
  rows.push({ dir: d, name, used, drill: ds });
}

console.log(`分母：out/ 里带 slotHoleUsed 遥测的产物 = ${rows.length}`);
console.log(`（total dirs=${dirs.length}；扫描时刻 2026-12-08，受 cleanup.ps1 影响）`);
console.log('');

let comparable = 0, mismatched = 0, agree = 0, noDrill = 0, noMatch = 0;
const mismatchSamples = [];
const agreeSamples = [];

for (const r of rows) {
  if (!r.drill || !r.drill.length) { noDrill++; continue; }
  for (const u of r.used) {
    const xy = u.slotXY || [];
    const hb = u.holeBox || [];
    if (hb.length < 4) continue;
    let best = null;
    for (const s of r.drill) {
      const dd = Math.hypot(s.center[0] - xy[0], s.center[1] - xy[1]);
      if (!best || dd < best.d) best = { s, d: dd };
    }
    if (!best || best.d > 15) { noMatch++; continue; }
    comparable++;
    const w = hb[2] - hb[0], h = hb[3] - hb[1];
    const pipeHoriz = w > h;
    if (pipeHoriz === best.s.horiz) { agree++; agreeSamples.push({ dir: r.dir, name: r.name, pipe: [w, h], drill: [Math.round(best.s.w), Math.round(best.s.h)] }); }
    else { mismatched++; mismatchSamples.push({ dir: r.dir, name: r.name, xy, pipe: [w, h], drill: [Math.round(best.s.w), Math.round(best.s.h)], dist: best.d }); }
  }
}

console.log(`  可对照的槽条数：${comparable}`);
console.log(`    朝向一致：  ${agree}`);
console.log(`    朝向不一致：${mismatched}  ★`);
console.log(`  无法对照：无钻孔文件 ${noDrill} 个产物；找不到对应槽 ${noMatch} 条`);
console.log('');

if (mismatchSamples.length) {
  console.log('★ 朝向不一致的样本（pipeline 宽×高 vs 钻孔宽×高）：');
  const seen = new Set();
  for (const m of mismatchSamples.slice(0, 10)) {
    const k = m.name + JSON.stringify(m.xy);
    if (seen.has(k)) continue;
    seen.add(k);
    console.log(`  ${m.name.slice(0, 40).padEnd(42)} @${JSON.stringify(m.xy)}`
      + `  pipeline ${m.pipe[0]}×${m.pipe[1]}  vs  钻孔 ${m.drill[0]}×${m.drill[1]}`
      + `  (中心距 ${m.dist.toFixed(1)})`);
  }
  console.log('');
}
if (agreeSamples.length) {
  console.log('朝向一致的样本（若这些存在，说明不是所有 rot 都判错，需要看 rot 值）：');
  const seen = new Set();
  for (const a of agreeSamples.slice(0, 6)) {
    const k = a.name;
    if (seen.has(k)) continue;
    seen.add(k);
    console.log(`  ${a.name.slice(0, 40).padEnd(42)} pipeline ${a.pipe[0]}×${a.pipe[1]}  vs  钻孔 ${a.drill[0]}×${a.drill[1]}`);
  }
}

// 关键：把 slot rot 与「pipeline 判的水平/竖直」「钻孔的实际」放在一起看
console.log('');
console.log('rot 与朝向的联合分布（用于确认 L6564 的判定规则是否整体反了）：');
const combo = new Map();
for (const r of rows) {
  if (!r.drill || !r.drill.length) continue;
  for (const u of r.used) {
    const xy = u.slotXY || []; const hb = u.holeBox || [];
    if (hb.length < 4) continue;
    let best = null;
    for (const s of r.drill) {
      const dd = Math.hypot(s.center[0] - xy[0], s.center[1] - xy[1]);
      if (!best || dd < best.d) best = { s, d: dd };
    }
    if (!best || best.d > 15) continue;
    const w = hb[2] - hb[0], h = hb[3] - hb[1];
    const k = `rot=${u.horiz ? 'horiz判定' : 'vert判定'} pipeline=${w > h ? '水平' : '竖直'} drill=${best.s.horiz ? '水平' : '竖直'}`;
    combo.set(k, (combo.get(k) || 0) + 1);
  }
}
for (const [k, n] of combo.entries()) console.log(`  ${String(n).padStart(4)}  ${k}`);
