// 三个产物的对照：231232（带禁区，2 阻断）vs 233329（带禁区，1 阻断）vs 211552（无禁区，1 阻断）
//
// 要回答的问题：上一轮「禁区让 DRC 叶子 4→125」是真的因果，还是**运行间抖动**？
// AGENTS.md 明确警告过重试阶梯会让结果变差，所以「一次构建的叶子数」不是稳定量。
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const RUNS = [
  ['211552  无禁区（基线）', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552'],
  ['231232  带禁区 A', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-231232'],
  ['233329  带禁区 B', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329'],
];

const rows = [];
for (const [tag, dir] of RUNS) {
  if (!existsSync(dir)) { console.log(tag + ' → 目录不存在'); continue; }
  const row = { tag };

  try {
    const rj = JSON.parse(readFileSync(dir + '/_run.json', 'utf8'));
    const g = rj.gates || {};
    row.ok = rj.ok;
    row.leaves = g.drcLeafCount;
    row.total = g.drcTotalCount;
    row.routeState = g.routeState;
    row.poured = g.pouredCount;
    row.elapsed = rj.elapsedMs ? Math.round(rj.elapsedMs / 1000) + 's' : '';
  } catch { /* ignore */ }

  try {
    const lg = JSON.parse(readFileSync(dir + '/_log.json', 'utf8'));
    const ev = (lg.entries || []).find((e) => e && e.s === 'antennaKeepout');
    row.keepout = ev && ev.v && ev.v.built ? `built box=${JSON.stringify(ev.v.box)}` : '(无)';
    // 重试阶梯
    const phases = (lg.entries || []).filter((e) => e && e.s === 'PHASE').map((e) => e.v);
    row.phases = phases.length;
  } catch { /* ignore */ }

  const r = spawnSync(process.execPath, ['scripts/fabcheck.js', dir], { encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout || '') + (r.stderr || '');
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    row.blockers = j.blockers ? (Array.isArray(j.blockers) ? j.blockers.map((b) => b.id).join(',') : Object.keys(j.blockers)) : '';
    if (!row.blockers && j.blockerIds) row.blockers = j.blockerIds.join(',');
    row.copper = j.facts && j.facts.antennaKeepout ? j.facts.antennaKeepout.copperHits : '-';
  } catch { row.blockers = '(解析失败)'; }

  rows.push(row);
}

console.log('产物对照');
console.log('='.repeat(96));
const pad = (s, n) => String(s === undefined ? '-' : s).padEnd(n);
console.log(pad('产物', 26) + pad('叶子', 8) + pad('总', 7) + pad('耗时', 8)
  + pad('禁区', 34) + '阻断');
for (const r of rows) {
  console.log(pad(r.tag, 26) + pad(r.leaves, 8) + pad(r.total, 7) + pad(r.elapsed, 8)
    + pad(r.keepout, 34) + (r.blockers || ''));
}
console.log('');
console.log('净空带内铜图元数：');
for (const r of rows) console.log('  ' + pad(r.tag, 26) + r.copper);

console.log('');
console.log('要读准：如果两个「带禁区」的叶子数差异很大，说明叶子数受路由抖动主导，');
console.log('不能把 4→125 单独归因给禁区。判据应当是**多次**构建的分布，不是单次。');
