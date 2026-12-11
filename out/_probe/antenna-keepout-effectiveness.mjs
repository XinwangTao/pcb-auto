// 核查已存在的 _antennaKeepout 配置「到底有没有效」。
//
// 为什么这是可判定的：pipeline3.js 在建成禁区后会**读回实测 bbox** 复核三件事，
// 并把结果写进 _log.json 的 antennaKeepout 事件：
//   · intruders        别的器件侵入净空带
//   · padsInBox        净空带里有几个焊盘（NO_WIRES 会封死它们的出线）
//   · overhangMil      天线端相对板边的有符号差值（<=0 = 没悬出，埋在板内）
//
// 所以不需要再跑 EDA 就能统计：这些配置在历史上到底干净不干净。
// 如果大量 built:true 同时 padsInBox>0 或 overhang<=0，那说明「建成了禁区」
// 这句话掩盖了「禁区是错的」—— 与 slotKeepout 的 created 恒为 0 是同一类病：
// 记录了一个数，但没人读。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});

const rows = [];
for (const d of dirs) {
  let log;
  try { log = JSON.parse(readFileSync(join(OUT, d, '_log.json'), 'utf8')); } catch { continue; }
  const L = log.entries || [];
  if (!Array.isArray(L)) continue;
  const ev = L.find((e) => e && e.s === 'antennaKeepout');
  if (!ev) continue;
  const v = ev.v || {};
  if (v.built !== true) continue;                    // 只看真建成的

  let design = d;
  try {
    const s = JSON.parse(readFileSync(join(OUT, d, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) design = s.name;
  } catch { /* 用目录名 */ }

  // _run.json 里有没有 drc 信息（判断这份产物是否可下单）
  let fabOk = null;
  try {
    const g = JSON.parse(readFileSync(join(OUT, d, '_run.json'), 'utf8')).gates || {};
    if (g.drcPassed !== undefined) fabOk = Boolean(g.drcPassed);
  } catch { /* 无 */ }

  rows.push({
    dir: d, design,
    box: v.box,
    h: Array.isArray(v.box) ? Math.round(v.box[3] - v.box[1]) : null,
    intruders: v.intruders || [],
    padsInBox: v.padsInBox === undefined ? null : v.padsInBox,
    overhangMil: v.overhangMil === undefined ? null : v.overhangMil,
    allowSeen: v.allowSeen || [],
    drcPassed: fabOk,
  });
}

const N = rows.length;
const pct = (n) => (N ? (n * 100 / N).toFixed(1) + '%' : 'n/a');
console.log(`分母：out/ 里 _antennaKeepout **built===true** 的产物 = ${N}`);
console.log('（2026-12-07T22:30+08:00 实测；该集合会随 out/ 清理与在飞构建而变）');
console.log('');

const withIntruders = rows.filter((r) => r.intruders.length > 0);
const withPads = rows.filter((r) => (r.padsInBox || 0) > 0);
const noOverhang = rows.filter((r) => r.overhangMil !== null && r.overhangMil <= 0);
const nullOverhang = rows.filter((r) => r.overhangMil === null);
const clean = rows.filter((r) => r.intruders.length === 0
  && (r.padsInBox || 0) === 0 && r.overhangMil !== null && r.overhangMil > 0);

console.log(`  ✅ 三项全干净（无侵入 / 无焊盘 / 悬出>0）: ${clean.length} / ${N}  (${pct(clean.length)})`);
console.log(`  ⚠ 有器件侵入                              : ${withIntruders.length} / ${N}  (${pct(withIntruders.length)})`);
console.log(`  ⚠ 净空带里有焊盘                          : ${withPads.length} / ${N}  (${pct(withPads.length)})`);
console.log(`  ⚠ 天线未悬出（overhang<=0）               : ${noOverhang.length} / ${N}  (${pct(noOverhang.length)})`);
console.log(`  ⚠ 悬出量无从测量（overhang=null）          : ${nullOverhang.length} / ${N}  (${pct(nullOverhang.length)})`);
console.log('');

// 按设计汇总
const byDesign = new Map();
for (const r of rows) {
  if (!byDesign.has(r.design)) byDesign.set(r.design, []);
  byDesign.get(r.design).push(r);
}
console.log('按设计汇总（只列有问题的）：');
for (const [design, list] of [...byDesign.entries()].sort()) {
  const bad = list.filter((r) => r.intruders.length || (r.padsInBox || 0) > 0
    || (r.overhangMil !== null && r.overhangMil <= 0) || r.overhangMil === null);
  if (!bad.length) continue;
  console.log(`  ${design}  (${bad.length}/${list.length} 份有问题)`);
  const hs = [...new Set(list.map((r) => r.h))];
  console.log(`    禁区高度: ${hs.join('/')} mil   悬出量: ${[...new Set(list.map((r) => r.overhangMil))].join('/')}`);
  console.log(`    焊盘数: ${[...new Set(list.map((r) => r.padsInBox))].join('/')}`
    + `   侵入件: ${[...new Set(list.map((r) => r.intruders.join('|') || '无'))].join(' ; ')}`);
}
if (![...byDesign.values()].some((l) => l.some((r) => r.intruders.length || (r.padsInBox || 0) > 0
  || (r.overhangMil !== null && r.overhangMil <= 0)))) {
  console.log('  （无）');
}

console.log('');
console.log('禁区高度分布（15 mil 是很薄的边缘条，240 mil 是整段天线区）：');
const hDist = new Map();
for (const r of rows) hDist.set(r.h, (hDist.get(r.h) || 0) + 1);
for (const [h, n] of [...hDist.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(h).padStart(4)} mil : ${String(n).padStart(3)} 份`);
}
