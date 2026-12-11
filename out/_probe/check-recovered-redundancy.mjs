// 核实 !r.recovered 是否冗余：有没有 recovered=true 且 leaves===null 的样本？
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rows = [];
for (const d of readdirSync('out')) {
  if (d.startsWith('_') || d === 'latest') continue;
  try { if (!statSync(join('out', d)).isDirectory()) continue; } catch { continue; }
  const p = join('out', d, '_run.json');
  if (!existsSync(p)) continue;
  let j; try { j = JSON.parse(readFileSync(p, 'utf8')); } catch { continue; }
  const g = j.gates || {};
  if (g.routeState === undefined) continue;
  rows.push({
    d,
    state: String(g.routeState),
    recovered: g.routeRecovered === true,
    leaves: Number.isFinite(g.drcLeafCount) ? g.drcLeafCount : null,
  });
}

const recNull = rows.filter((r) => r.recovered && r.leaves === null);
const notRecNull = rows.filter((r) => !r.recovered && r.leaves === null);
console.log('分母:', rows.length);
console.log('  recovered=true  且 leaves=null :', recNull.length, recNull.slice(0, 5).map((r) => r.d));
console.log('  recovered=false 且 leaves=null :', notRecNull.length, notRecNull.slice(0, 5).map((r) => r.d));
console.log('');
if (recNull.length === 0) {
  console.log('结论：!r.recovered 在当前语料上是**冗余条件** ——');
  console.log('  recovered=true 的样本 leaves 都是 0（不是 null），已被 leaves===null 排除。');
  console.log('  按「不许留无法失败的条件」应删掉它，或明确标为 defense-in-depth。');
} else {
  console.log('结论：!r.recovered 有必要 —— 存在 recovered=true 且 leaves=null 的样本。');
}
// 再看 recovered 与 leaves 的联合分布
const combo = new Map();
for (const r of rows) {
  const k = `recovered=${r.recovered} leaves=${r.leaves === null ? 'null' : (r.leaves === 0 ? '0' : '>0')}`;
  combo.set(k, (combo.get(k) || 0) + 1);
}
console.log('');
console.log('  联合分布：');
for (const [k, n] of [...combo.entries()].sort()) console.log(`    ${k.padEnd(34)} ${n}`);
