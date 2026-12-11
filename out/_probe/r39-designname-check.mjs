// 核实 §9.34 里标记为「未核实」的那一条：
//
//   「过期快照 46 个」的判据是「同一 designName 有更新的产物且最新可下单」。
//   若 designName 重复但实际是不同设计，会被误判为过期快照 —— 未核实这一点。
//
// 怎么核实：designName 来自 _run.json。若同一 designName 下，
// 不同产物的「器件清单」或「板尺寸」不同，那它们其实是不同设计被起了同名。
//
// 判据：对每个 designName 分组，比较组内产物的：
//   · boardWidthMil × boardHeightMil
//   · components 的 des 集合
// 若不一致 ⇒ 同名不同设计 ⇒ §9.34 的「过期快照」判定需要打折。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const byDesign = new Map();

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const rp = join(full, '_run.json');
  if (!existsSync(rp)) continue;
  let j;
  try { j = JSON.parse(readFileSync(rp, 'utf8')); } catch { continue; }
  const des = String(j.designName || '').trim() || `(无) ${d}`;
  const w = Number(j.boardWidthMil);
  const h = Number(j.boardHeightMil);
  const comps = Array.isArray(j.components)
    ? j.components.map((c) => String((c && (c.des || c.designator)) || '')).filter(Boolean).sort()
    : [];
  const t = Date.parse(String(j.generatedAt || ''));
  if (!byDesign.has(des)) byDesign.set(des, []);
  byDesign.get(des).push({ dir: d, w, h, comps, at: Number.isFinite(t) ? t : 0 });
}

console.log('=== designName 分组的一致性核查 ===');
console.log(`  分母：${byDesign.size} 个 designName / ${[...byDesign.values()].reduce((a, l) => a + l.length, 0)} 个产物`);
console.log('');

let sameSize = 0;
let diffSize = 0;
let sameComps = 0;
let diffComps = 0;
const conflicts = [];

for (const [des, list] of byDesign) {
  if (list.length < 2) continue;
  // 板尺寸一致性
  const sizes = new Set(list.map((x) => `${x.w}x${x.h}`));
  if (sizes.size === 1) sameSize++;
  else {
    diffSize++;
    conflicts.push({ des, kind: '板尺寸', values: [...sizes].slice(0, 4), n: list.length });
  }
  // 器件集合一致性
  const compSigs = new Set(list.map((x) => x.comps.join(',')));
  if (compSigs.size === 1) sameComps++;
  else {
    diffComps++;
    conflicts.push({ des, kind: '器件集合', values: [...compSigs].map((s) => s.slice(0, 60)).slice(0, 3), n: list.length });
  }
}

console.log(`  板尺寸一致的分组: ${sameSize} / **不一致: ${diffSize}**`);
console.log(`  器件集合一致的分组: ${sameComps} / **不一致: ${diffComps}**`);
console.log('');

if (conflicts.length) {
  console.log('=== 同名但内容不同的分组 ===');
  const seen = new Set();
  for (const c of conflicts) {
    const key = `${c.des}|${c.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(`  ${c.des.slice(0, 44)}  [${c.kind}]  ${c.n} 个产物`);
    for (const v of c.values) console.log(`      ${v}`);
  }
} else {
  console.log('  没有同名不同内容的分组。');
}

console.log('');
console.log('=== 判断 ===');
if (diffSize === 0 && diffComps === 0) {
  console.log('  ✓ 所有 designName 分组内部板尺寸与器件集合都一致。');
  console.log('    ⇒ §9.34 的「过期快照」判定**站得住**：同名的确实是同一设计的不同尝试。');
} else {
  console.log(`  ✗ 有 ${diffSize} 个分组板尺寸不一致、${diffComps} 个分组器件集合不一致。`);
  console.log('    ⇒ 「同一 designName = 同一设计」这个前提**部分不成立**。');
  console.log('      §9.34 的「过期快照 46 个」这个数字需要打折，不许直接当真。');
}
