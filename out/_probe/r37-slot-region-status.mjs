// 本轮核心问题：目标点名的「头号阻断」
//   `Clearance Error | Slot Region to Track`（leaf 2/4）
// **在当前代码下还会产生吗？**
//
// 做法：
//   ① 全库统计叶子类型分布（按产物 mtime 分成「历史」与「当前代码后」）
//   ② 若「当前代码后」仍有 Slot Region → 头号阻断未修，继续攻它
//   ③ 若已消失 → 目标里那条「已知待修」已经达成，应如实记录
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const PIPE = 'scripts/pipeline3.js';
let FIX_MS = null;
try { FIX_MS = statSync(PIPE).mtimeMs; } catch { /* */ }
console.log(`  pipeline3.js mtime: ${FIX_MS ? new Date(FIX_MS).toISOString() : '取不到'}`);
console.log('');

const OUT = 'out';
const typeHist = new Map();      // 类型 -> 条数
const typeHistNew = new Map();   // 仅「当前代码后」的产物
const typeHistOld = new Map();
let dirsWithLeaves = 0;
let dirsNew = 0;
let dirsOld = 0;
const slotRegionDirs = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  let st;
  try { st = statSync(full); if (!st.isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }

  // 找 drcLeaves 事件
  const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
  if (!dl || !dl.v) continue;
  const byType = dl.v.byType || dl.v;
  if (typeof byType !== 'object') continue;

  const isNew = FIX_MS !== null && st.mtimeMs >= FIX_MS;
  if (isNew) dirsNew++; else dirsOld++;
  dirsWithLeaves++;

  let hasSlot = false;
  for (const [k, v] of Object.entries(byType)) {
    if (!Number.isFinite(Number(v))) continue;
    const n = Number(v);
    typeHist.set(k, (typeHist.get(k) || 0) + n);
    const tgt = isNew ? typeHistNew : typeHistOld;
    tgt.set(k, (tgt.get(k) || 0) + n);
    if (/Slot Region/i.test(k)) hasSlot = true;
  }
  if (hasSlot) slotRegionDirs.push({ dir: d, isNew, types: byType });
}

console.log('=== 全库叶子类型分布 ===');
console.log(`  分母：${dirsWithLeaves} 个产物带 drcLeaves 遥测（新语料 ${dirsNew} / 历史 ${dirsOld}）`);
console.log('');
const tot = [...typeHist.values()].reduce((a, b) => a + b, 0);
console.log(`  叶子总数: ${tot}`);
for (const [k, v] of [...typeHist.entries()].sort((a, b) => b[1] - a[1])) {
  const nNew = typeHistNew.get(k) || 0;
  const nOld = typeHistOld.get(k) || 0;
  console.log(`    ${String(k).padEnd(46)} 总 ${String(v).padStart(5)}`
    + `  新 ${String(nNew).padStart(4)}  历史 ${String(nOld).padStart(5)}`
    + `  ${((100 * v) / tot).toFixed(1)}%`);
}

console.log('');
console.log('=== 目标点名的「Slot Region to Track」 ===');
const slotTotal = [...typeHist.entries()].filter(([k]) => /Slot Region/i.test(k))
  .reduce((a, [, v]) => a + v, 0);
const slotNew = [...typeHistNew.entries()].filter(([k]) => /Slot Region/i.test(k))
  .reduce((a, [, v]) => a + v, 0);
console.log(`  全库: ${slotTotal} 条叶子，分布在 ${slotRegionDirs.length} 个产物`);
console.log(`  **当前代码后（新语料）: ${slotNew} 条**`);
console.log('');
if (slotRegionDirs.length) {
  console.log('  涉及产物:');
  for (const s of slotRegionDirs.slice(0, 12)) {
    console.log(`    ${s.isNew ? '[新]' : '[旧]'} ${s.dir.slice(-38)}`);
    console.log(`         ${JSON.stringify(s.types)}`);
  }
}

console.log('');
console.log('=== 判断 ===');
if (slotNew > 0) {
  console.log(`  ✗ **当前代码下仍有 ${slotNew} 条 Slot Region 叶子** —— 头号阻断未修。`);
  console.log('    目标里那条「已知待修」仍然成立，应继续攻它。');
} else if (slotTotal > 0) {
  console.log(`  ✓ **当前代码后 0 条**，历史上有 ${slotTotal} 条（分布在 ${slotRegionDirs.length} 个产物）。`);
  console.log('    ⇒ 目标里点名的「头号阻断」在当前代码下**已经不再产生**。');
  console.log('    ⇒ 那些历史产物需要重跑，而不是继续改代码。');
} else {
  console.log('  全库都没有 Slot Region 叶子 —— 该类型已彻底消失。');
}
