// _copperVoids 是声明式禁布区（从设计文件读），与永远 found=0 的 slotKeepout 并存。
// 关键问题：它有没有真的建成过？如果没有，那这条路也是死的。
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rows = [];
for (const d of readdirSync('out')) {
  if (d.startsWith('_') || d === 'latest') continue;
  const p = join('out', d);
  try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
  const lp = join(p, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ev = (lg.entries || []).find((e) => e && e.s === 'copperVoids');
  if (!ev || !ev.v) continue;
  const v = ev.v;
  rows.push({
    d,
    declared: v.declared || 0,
    built: v.built || 0,
    skipped: v.skipped || 0,
    listLen: Array.isArray(v.list) ? v.list.length : 0,
    skippedWhy: v.skipped && typeof v.skipped === 'string' ? v.skipped : null,
  });
}

console.log(`分母：out/ 里带 copperVoids 遥测的产物 = ${rows.length}`);
console.log('（2026-12-07 扫描；受 cleanup.ps1 影响）');
console.log('');

const declaredPos = rows.filter((r) => r.declared > 0);
const builtPos = rows.filter((r) => r.built > 0);
console.log(`  declared > 0（设计文件里声明了）：${declaredPos.length} / ${rows.length}`);
console.log(`  built > 0（禁布区真的建成）：     ${builtPos.length} / ${rows.length}`);
console.log('');
const cnt = (f) => {
  const m = new Map();
  for (const r of rows) m.set(r[f], (m.get(r[f]) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
console.log('  declared 分布：', cnt('declared').map(([k, n]) => `${k}=${n}`).join(', '));
console.log('  built 分布：   ', cnt('built').map(([k, n]) => `${k}=${n}`).join(', '));
console.log('  skipped 分布：  ', cnt('skipped').map(([k, n]) => `${k}=${n}`).join(', '));
console.log('');

if (builtPos.length > 0) {
  console.log(`  ★ built>0 的产物（${builtPos.length} 份）—— 这条路是**活的**：`);
  for (const r of builtPos.slice(0, 10)) {
    console.log(`    ${r.d.slice(0, 46).padEnd(48)} declared=${r.declared} built=${r.built} skipped=${r.skipped}`);
  }
} else if (declaredPos.length > 0) {
  console.log('  声明过但从未建成 —— 这条路声明了但没生效：');
  for (const r of declaredPos.slice(0, 10)) {
    console.log(`    ${r.d.slice(0, 46).padEnd(48)} declared=${r.declared} built=${r.built} skipped=${r.skipped}`);
  }
} else {
  console.log('  ★ 没有任何产物声明过 _copperVoids —— 这条路从未被使用过。');
  console.log('    （skipped 字段多半是「设计文件没有 _copperVoids」那句提示）');
  const why = new Set(rows.map((r) => r.skippedWhy).filter(Boolean));
  console.log('    skipped 值样本：', [...why].slice(0, 3));
}

// 顺便：哪些设计文件里真的声明了 _copperVoids
console.log('');
const designWithVoids = [];
for (const f of readdirSync('designs')) {
  if (!f.endsWith('.json')) continue;
  let d;
  try { d = JSON.parse(readFileSync(join('designs', f), 'utf8')); } catch { continue; }
  if (Array.isArray(d._copperVoids) && d._copperVoids.length) {
    designWithVoids.push({ f, n: d._copperVoids.length, sample: d._copperVoids[0] });
  }
}
console.log(`  designs/ 里声明了 _copperVoids 的文件：${designWithVoids.length} 个`);
for (const x of designWithVoids.slice(0, 6)) {
  console.log(`    ${x.f}  条数=${x.n}`);
  console.log(`      样例: ${JSON.stringify(x.sample).slice(0, 230)}`);
}
