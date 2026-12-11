// 查「0/0」到底是「干净」还是「没测量」。
//
// AGENTS.md 反复警告 `dirs: 0` 不是「全部通过」而是「没有样本」。
// `drcLeafCount=0 && drcTotalCount=0` 是同一形状：DRC 一条都没检查，
// 却可能被下游当成「0 个叶子 = 没问题」。
//
// 实测需要回答三件事：
//   ① 有多少产物处于 0/0
//   ② 这些产物的 routeState 是什么（completed 还是没跑完）
//   ③ fabcheck 对它们怎么判（可下单？）
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const rows = [];
for (const d of readdirSync('out')) {
  if (d.startsWith('_') || d === 'latest') continue;
  const p = join('out', d);
  try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
  const rp = join(p, '_run.json');
  if (!existsSync(rp)) continue;
  let j;
  try { j = JSON.parse(readFileSync(rp, 'utf8')); } catch { continue; }
  const g = j.gates || {};
  if (g.drcLeafCount === undefined && g.drcTotalCount === undefined) continue;
  rows.push({
    d,
    ok: j.ok,
    leaves: Number.isFinite(g.drcLeafCount) ? g.drcLeafCount : null,
    total: Number.isFinite(g.drcTotalCount) ? g.drcTotalCount : null,
    routeState: g.routeState === undefined ? '(无)' : String(g.routeState),
    drcPassed: g.drcPassed,
  });
}

console.log('分母：out/ 里带 drcLeafCount/drcTotalCount 的产物 =', rows.length);
console.log('（2026-12-07 扫描；受 cleanup.ps1 影响，不是全部历史构建）');
console.log('');

const zeroZero = rows.filter((r) => r.leaves === 0 && r.total === 0);
const zeroLeafNonZeroTotal = rows.filter((r) => r.leaves === 0 && r.total > 0);
const nullLeaf = rows.filter((r) => r.leaves === null);
const real = rows.filter((r) => r.leaves > 0);

console.log('  leaves>0（真的测出叶子）      :', real.length);
console.log('  leaves=0 且 total>0（真的干净）:', zeroLeafNonZeroTotal.length);
console.log('  ★ leaves=0 且 total=0（0/0）   :', zeroZero.length);
console.log('  leaves=null（DRC 从未测量）    :', nullLeaf.length);
console.log('');

if (zeroZero.length) {
  console.log('★ 0/0 样本明细（叶子 0、总数 0 —— 疑似「没测量」，不是「没违规」）：');
  const byState = new Map();
  for (const r of zeroZero) byState.set(r.routeState, (byState.get(r.routeState) || 0) + 1);
  console.log('  routeState 分布:', [...byState.entries()].map(([k, n]) => `${k}=${n}`).join(', '));
  for (const r of zeroZero.slice(0, 12)) {
    console.log(`    ${r.d.padEnd(48)} routeState=${r.routeState} ok=${r.ok} drcPassed=${r.drcPassed}`);
  }

  // fabcheck 怎么判它们
  let orderable = 0;
  const orderableDirs = [];
  for (const r of zeroZero) {
    const res = spawnSync(process.execPath, ['scripts/fabcheck.js', join('out', r.d)],
      { encoding: 'utf8', timeout: 120000 });
    const out = (res.stdout || '') + (res.stderr || '');
    try {
      const j = JSON.parse(out.slice(out.indexOf('{')));
      if (j.orderable === true || j.exit === 0 || j.exitCode === 0) { orderable++; orderableDirs.push(r.d); }
    } catch { /* ignore */ }
  }
  console.log('');
  console.log(`  fabcheck 判其中「可下单」的份数：${orderable} / ${zeroZero.length}`);
  for (const d of orderableDirs.slice(0, 8)) console.log('    ' + d);
  console.log('');
  if (orderable > 0) {
    console.log('  ⇒ 这些产物的 DRC **一条都没检查**，而 fabcheck 判可下单。');
    console.log('    「0 个叶子」被当成了「没有违规」—— 与 `dirs: 0` 读成 100% 是同一种错。');
  }
} else {
  console.log('  没有 0/0 样本。');
}
