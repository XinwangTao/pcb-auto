// 量清 80 条 drc.leaves.open 的构成：
//   · 每条阻断的叶子数
//   · 叶子数 ≤ 6 的（少量残留）vs 更多的（严重）
//   · self_ok 分布
//   · 与「结构性无解」的交集（用 clearanceSkipTooShort 的 leg 字段判断）
//
// 目的：回答「这 80 条里有多少是流水线本来能修的，有多少是结构性无解的」。
// 若大量是后者，那对它们每轮重试是浪费，应标记为「需人工/布局改动」。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rep = JSON.parse(readFileSync('out/fab-census.last.json', 'utf8'));
const rows = rep.rows || [];

const hit = rows.filter((r) => (r.blockers || []).some((b) => b && b.id === 'drc.leaves.open'));
console.log('=== drc.leaves.open 阻断 ===');
console.log(`  分母：${rows.length} 个产物；带该阻断的 ${hit.length}`);

// 抽叶子数
const leafOf = (r) => {
  for (const b of (r.blockers || [])) {
    if (!b || b.id !== 'drc.leaves.open') continue;
    const m = /还有\s*(\d+)\s*条叶子/.exec(String(b.msg || ''));
    if (m) return Number(m[1]);
  }
  return null;
};
const leaves = hit.map((r) => ({ dir: r.dir, n: leafOf(r), selfOk: r.self_ok }));
const nums = leaves.map((x) => x.n).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
const q = (p) => nums[Math.floor(p * (nums.length - 1))];

console.log(`  叶子数可解析的: ${nums.length} / ${hit.length}`);
console.log(`  最小 ${nums[0]}  p25 ${q(0.25)}  中位 ${q(0.5)}  p75 ${q(0.75)}  最大 ${nums[nums.length - 1]}`);
console.log('');
console.log('  叶子数分档:');
for (const [lo, hi, label] of [[1, 1, '1 条（极少量残留）'], [2, 3, '2~3 条'], [4, 6, '4~6 条'], [7, 20, '7~20 条'], [21, 1e9, '21+ 条']]) {
  const n = nums.filter((x) => x >= lo && x <= hi).length;
  console.log(`    ${label.padEnd(20)} ${String(n).padStart(3)} = ${((100 * n) / nums.length).toFixed(1)}%`);
}
console.log(`  合计 ${nums.reduce((a, b) => a + b, 0)} 条叶子（分母 ${nums.length} 个产物）`);

// self_ok 分布
const okT = leaves.filter((x) => x.selfOk === true).length;
console.log('');
console.log(`  self_ok=true 的: ${okT} / ${leaves.length}`);
console.log(`  self_ok=false 的: ${leaves.length - okT} / ${leaves.length}`);

// 与结构性无解的交集
console.log('');
console.log('=== 与「结构性无解」的交集 ===');
let nShort = 0;
let nWithUnfixable = 0;
let nAllUnfixable = 0;
const details = [];
for (const h of hit) {
  const d = join('out', h.dir);
  const lp = join(d, '_log.json');
  if (!existsSync(lp)) { details.push({ ...h, note: '无 _log.json' }); continue; }
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const sk = (lg.entries || []).filter((e) => e && e.s === 'clearanceSkipTooShort' && e.v);
  if (!sk.length) { details.push({ ...h, nSkip: 0, note: '无 skip 记录' }); continue; }
  nShort++;
  // 结构性无解 = leg < need
  const isStruct = (v) => {
    const a = Number(v.legA); const b = Number(v.legB); const nd = Number(v.need) || 6;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    return a < nd || b < nd;
  };
  const structN = sk.filter((e) => isStruct(e.v)).length;
  const uniq = new Set(sk.map((e) => `${e.v.line}|${e.v.len}|${e.v.push}|${e.v.legA}|${e.v.legB}`)).size;
  if (structN > 0) nWithUnfixable++;
  if (structN > 0 && structN === sk.length) nAllUnfixable++;
  details.push({ dir: h.dir, nSkip: sk.length, uniq, structN, leaf: leafOf(h) });
}

console.log(`  有 clearanceSkipTooShort 记录的: ${nShort} / ${hit.length}`);
console.log(`  含至少一条结构性无解的: ${nWithUnfixable} / ${nShort}`);
console.log(`  **全部都是结构性无解的: ${nAllUnfixable} / ${nShort}**`);

if (nShort) {
  console.log('');
  console.log('  前 12 个（叶子数 / skip 记录 / 去重后 / 结构性无解数）:');
  for (const d of details.filter((x) => x.nSkip > 0).slice(0, 12)) {
    console.log(`    ${d.dir.slice(-32).padEnd(34)} leaf=${String(d.leaf).padStart(3)}`
      + `  skip=${String(d.nSkip).padStart(2)}  去重=${String(d.uniq).padStart(2)}`
      + `  无解=${String(d.structN).padStart(2)}`);
  }
}

console.log('');
console.log('=== 结论 ===');
if (nShort && nAllUnfixable === nShort) {
  console.log(`  ★ **${nAllUnfixable} 个产物的叶子全部是结构性无解**（leg < need）。`);
  console.log('    对它们继续跑同一套绕行/平移，结果只会是同一批警告重复出现。');
} else if (nShort) {
  console.log(`  混合：${nAllUnfixable} 个全无解 / ${nWithUnfixable - nAllUnfixable} 个部分无解 / `
    + `${nShort - nWithUnfixable} 个有可修部分。`);
} else {
  console.log('  没有可用的 skip 记录 —— 无法判断构成。');
}
