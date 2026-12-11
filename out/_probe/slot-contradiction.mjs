// 量化「槽禁布区从未生效」这件事，并检查它与 DRC 的对应关系。
//
// ── 已确认的事实（2026-12-07T22:14+08:00 实测）──────────────────────
//   · out/ 下 307 个产物目录，其中 239 个有 _log.json
//   · 239/239 都记录了 slotKeepout 事件
//   · 239/239 都是 {found:0, created:0, censusEmpty:true, fillCensus 全 0}
//   · **created > 0 的：0 / 239** —— 那段「把槽罩成禁布区」的代码
//     在整个语料上从未创建过一个禁布区
//   · 同时 holeTypes 是 {ROUND:14, SLOT:4} —— 板上**有 4 个槽孔**
//
// 而 DRC 报的违规恰恰是 `Clearance Error | Slot Region to Track`。
// 所以「板上没有槽」（普查结论）与「走线离槽太近」（DRC 结论）互相矛盾，
// 至少有一个是错的 —— 而流水线只是把 censusEmpty:true 写进日志就继续跑了。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});

const rows = [];
for (const d of dirs) {
  const lp = join(OUT, d, '_log.json');
  let log;
  try { log = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const L = log.entries || [];
  if (!Array.isArray(L)) continue;
  const ev = L.find((e) => e && e.s === 'slotKeepout');
  if (!ev) continue;
  const v = ev.v || {};

  // DRC：看看这份产物有没有 Slot Region 违规
  let slotDrc = 0;
  let leaf = 0;
  const txt = JSON.stringify(L);   // drcDetails 可能在别处；先粗扫
  const hist = (txt.match(/Slot Region to Track/g) || []).length;
  slotDrc = hist;
  for (const e of L) {
    if (e && e.s === 'drcFix' && e.v && e.v.leafCount !== undefined) leaf = e.v.leafCount;
  }

  rows.push({
    dir: d,
    found: v.found,
    created: v.created,
    censusEmpty: v.censusEmpty,
    holeTypes: v.holeTypes,
    slot: v.slotCount,
    padTotal: v.padTotal,
    slotDrcHits: slotDrc,
  });
}

console.log(`分母：out/ 下有 slotKeepout 遥测的产物目录 = ${rows.length}（2026-12-07T22:14+08:00 实测，会随 out/ 清理变）`);
console.log('');

const created = rows.filter((r) => r.created > 0).length;
const censusEmpty = rows.filter((r) => r.censusEmpty === true).length;
const hasSlots = rows.filter((r) => r.holeTypes && r.holeTypes.SLOT > 0).length;
const withSlotDrc = rows.filter((r) => r.slotDrcHits > 0).length;

console.log('  created > 0（禁布区真的被创建过）: ' + created + ' / ' + rows.length);
console.log('  censusEmpty === true（普查说板上没有槽）: ' + censusEmpty + ' / ' + rows.length);
console.log('  板上确实有 SLOT 孔（holeTypes.SLOT > 0）: ' + hasSlots + ' / ' + rows.length);
console.log('  _log.json 里出现 "Slot Region to Track": ' + withSlotDrc + ' / ' + rows.length);
console.log('');

// 矛盾：普查说没槽，但板上就是有槽孔
const contradiction = rows.filter((r) => r.censusEmpty === true && r.holeTypes && r.holeTypes.SLOT > 0);
console.log(`★ 自相矛盾（censusEmpty=true 但 holeTypes.SLOT>0）: ${contradiction.length} / ${rows.length}`);
const bySlot = new Map();
for (const r of rows) {
  const k = r.holeTypes && r.holeTypes.SLOT !== undefined ? r.holeTypes.SLOT : 'n/a';
  bySlot.set(k, (bySlot.get(k) || 0) + 1);
}
console.log('  holeTypes.SLOT 分布: ' + [...bySlot.entries()].map(([k, v]) => `SLOT=${k}:${v}`).join(', '));

// 抽样：有 Slot DRC 命中的那几份
const withDrc = rows.filter((r) => r.slotDrcHits > 0).slice(0, 8);
if (withDrc.length) {
  console.log('');
  console.log('有 "Slot Region to Track" 痕迹的产物（抽样）：');
  for (const r of withDrc) {
    console.log(`  ${r.dir}`);
    console.log(`    found=${r.found} created=${r.created} censusEmpty=${r.censusEmpty} `
      + `SLOT=${r.holeTypes && r.holeTypes.SLOT} 命中=${r.slotDrcHits}`);
  }
}
