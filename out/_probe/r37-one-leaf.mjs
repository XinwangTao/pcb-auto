// 找出那 3 个「只差 1 条叶子」的产物，并查清那 1 条是什么。
//
// 为什么这是最高杠杆：可打样率按**产物数**算，不按叶子数算。
// 修好 1 个只差 1 条叶子的板 = +1 可下单；修好一个 351 条叶子的板也是 +1。
// 所以应该先修叶子数最少的那些。
//
// 输出：每个 1 叶产物的 clearDiag 详情 + 是否结构性无解 + 是否历史产物。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rep = JSON.parse(readFileSync('out/fab-census.last.json', 'utf8'));
const rows = rep.rows || [];
const hit = rows.filter((r) => (r.blockers || []).some((b) => b && b.id === 'drc.leaves.open'));

const leafOf = (r) => {
  for (const b of (r.blockers || [])) {
    if (!b || b.id !== 'drc.leaves.open') continue;
    const m = /还有\s*(\d+)\s*条叶子/.exec(String(b.msg || ''));
    if (m) return Number(m[1]);
  }
  return null;
};

const sorted = hit.map((r) => ({ ...r, leaf: leafOf(r) }))
  .filter((r) => Number.isFinite(r.leaf))
  .sort((a, b) => a.leaf - b.leaf);

console.log('=== 叶子数最少的 12 个产物 ===');
for (const r of sorted.slice(0, 12)) {
  console.log(`  leaf=${String(r.leaf).padStart(3)}  ${r.dir}`);
}
console.log('');
console.log(`  叶子数 <= 3 的: ${sorted.filter((r) => r.leaf <= 3).length} 个`);
console.log(`  叶子数 <= 6 的: ${sorted.filter((r) => r.leaf <= 6).length} 个`);

// 逐个查「只差 1 条」的详情
console.log('');
console.log('=== 只差 1 条叶子的产物：那 1 条是什么？ ===');
for (const r of sorted.filter((x) => x.leaf === 1)) {
  const d = join('out', r.dir);
  console.log('');
  console.log(`  ── ${r.dir}`);
  console.log(`     self_ok=${r.self_ok}  fab_exit=${r.fab_exit}  其他阻断=${r.n_blockers - 1}`);
  const lp = join(d, '_log.json');
  if (!existsSync(lp)) { console.log('     无 _log.json'); continue; }

  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { console.log('     _log.json 解析失败'); continue; }
  // 唯一的 clearDiag
  const seen = new Set();
  const diags = [];
  for (const e of (lg.entries || [])) {
    if (!e || e.s !== 'clearDiag' || !e.v) continue;
    const k = `${e.v.at}|${e.v.o1}|${e.v.o2}`;
    if (seen.has(k)) continue;
    seen.add(k);
    diags.push(e.v);
  }
  console.log(`     clearDiag 去重后 ${diags.length} 条:`);
  for (const v of diags.slice(0, 5)) {
    const cur = Number(v.cur);
    console.log(`       at=${JSON.stringify(v.at)}  cur=${cur}  need=${v.need}`
      + `  ${v.t1} → ${v.t2}  ${cur <= 1e-4 ? '★短路' : '间距'}`);
    console.log(`       o1=${String(v.o1).slice(-8)}  o2=${String(v.o2).slice(-8)}  layer=${JSON.stringify(v.layer)}`);
  }
  // 是否有 skip 记录、是否结构性无解
  const sk = (lg.entries || []).filter((e) => e && e.s === 'clearanceSkipTooShort' && e.v);
  console.log(`     clearanceSkipTooShort: ${sk.length} 条`);
  for (const e of sk.slice(0, 4)) {
    const v = e.v;
    const isStruct = (Number(v.legA) < Number(v.need) || Number(v.legB) < Number(v.need));
    console.log(`       len=${v.len} push=${v.push} legA=${v.legA} legB=${v.legB} need=${v.need}`
      + `  ${isStruct ? '✗ 结构性无解' : '✓ 可修'}`);
  }
  // 其他 skip 键
  for (const key of ['clearanceSkipNoPush', 'clearanceSkipNoGeo', 'clearanceSkipDegenerate', 'clearanceSkipNoPos', 'clearanceSkipNoLine']) {
    const list = (lg.entries || []).filter((e) => e && e.s === key);
    if (list.length) console.log(`     ${key}: ${list.length} 条`);
  }
  // 产物的 mtime vs pipeline3.js
  try {
    const dm = statSync(d).mtimeMs;
    const pm = statSync('scripts/pipeline3.js').mtimeMs;
    console.log(`     目录 mtime ${new Date(dm).toISOString().slice(0, 16)}  `
      + `${dm < pm ? '→ 历史旧账（早于 pipeline3.js）' : '→ 新语料'}`);
  } catch { /* */ }
}
