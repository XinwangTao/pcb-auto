// 把 DRC 违规按「短路 vs 间距不足」分开量化。
//
// 为什么要分：
//   cur=0        ⇒ 铜层重叠 = **短路** = 板子通电即死，打出来绝对不能用
//   0<cur<need   ⇒ 间距不足   = 制造风险，但通常还能用
//
// 现在 fabcheck 把两者都叫「DRC 叶子」，读起来像同一个严重度。
// 实际上一个是「电气层面已死」，一个是「工艺余量不足」。
//
// 这些记录在 _log.json 的 clearDiag 里（rule=copperThickness1oz, cur, need）。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const rows = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ents = lg.entries || [];
  const diags = ents.filter((e) => e && e.s === 'clearDiag' && e.v
    && Number.isFinite(Number(e.v.cur)) && Number.isFinite(Number(e.v.need)));
  if (!diags.length) continue;
  let leaves = null;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    leaves = r.gates && Number.isFinite(r.gates.drcLeafCount) ? r.gates.drcLeafCount : null;
  } catch { /* 无 _run.json */ }

  // 按「位置 + 两个对象」去重，避免同一违规被记多次
  const seen = new Set();
  let shortN = 0, clrN = 0;
  for (const e of diags) {
    const v = e.v;
    const key = `${v.at}|${v.o1}|${v.o2}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cur = Number(v.cur);
    if (cur <= 0.0001) shortN++; else clrN++;
  }
  if (!shortN && !clrN) continue;
  rows.push({ d, shortN, clrN, leaves, uniq: seen.size });
}

const totalShort = rows.reduce((a, r) => a + r.shortN, 0);
const totalClr = rows.reduce((a, r) => a + r.clrN, 0);
const dirsWithShort = rows.filter((r) => r.shortN > 0).length;

console.log('=== DRC 违规按「短路 vs 间距」分类 ===');
console.log(`  扫描分母：${rows.length} 个产物的 _log.json 里有 clearDiag`);
console.log(`  去重后违规点：短路 ${totalShort} 条 / 间距不足 ${totalClr} 条`
  + `  合计 ${totalShort + totalClr}`);
console.log(`  含至少一条短路的产物：${dirsWithShort} / ${rows.length}`
  + ` = ${((100 * dirsWithShort) / rows.length).toFixed(1)}%`);
console.log('');

console.log('=== 短路最多的 10 个产物 ===');
const byShort = rows.filter((r) => r.shortN > 0).sort((a, b) => b.shortN - a.shortN);
for (const r of byShort.slice(0, 10)) {
  console.log(`  ${r.d.slice(-28).padEnd(30)} 短路 ${String(r.shortN).padStart(3)}`
    + `  间距 ${String(r.clrN).padStart(3)}  叶子 ${r.leaves ?? '?'}`);
}

console.log('');
console.log('=== Mic_V3 最新产物 070557 的明细 ===');
const mv = rows.find((r) => r.d.includes('Mic_V3-20261208-070557'));
if (mv) {
  console.log(`  短路 ${mv.shortN} 条 / 间距 ${mv.clrN} 条（去重后共 ${mv.uniq} 个违规点）`);
  console.log(`  流水线自述叶子数 ${mv.leaves}`);
  console.log('');
  if (mv.shortN > 0) {
    console.log(`  ★ **${mv.shortN} 条是短路（cur=0）** —— 这是「打出来不能用」的直接证据，`);
    console.log('    不是「工艺余量不足」。两者严重度差一个数量级。');
  }
} else {
  console.log('  找不到');
}

// 全库「短路」的规则分布
console.log('');
console.log('=== 短路的规则类型分布（全库）===');
const ruleAgg = new Map();
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const seen = new Set();
  for (const e of (lg.entries || [])) {
    if (!e || e.s !== 'clearDiag' || !e.v) continue;
    const v = e.v;
    if (!Number.isFinite(Number(v.cur))) continue;
    if (Number(v.cur) > 0.0001) continue;
    const key = `${v.at}|${v.o1}|${v.o2}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const k = `${v.t1 || '?'} → ${v.t2 || '?'}`;
    ruleAgg.set(k, (ruleAgg.get(k) || 0) + 1);
  }
}
for (const [k, v] of [...ruleAgg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
  console.log(`  ${k.padEnd(30)} ${v} 条短路`);
}
