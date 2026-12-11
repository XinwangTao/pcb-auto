// 查「Track → Track cur=0」的 53 条到底是真重叠，还是同一段重复记账。
//
// 假设 A：两条不同的走线真的交叉重叠 ⇒ 真短路
// 假设 B：同一条走线以两个 id 出现 ⇒ 记账问题，不是缺陷
//
// 判据：看 o1/o2 是否成对稳定出现；同一 at 是否被多次记录。
// 另外查「Track → SMD Pad」74 条：那条我已在 Mic_V3 上验证过是真的（侵入 4.47 mil）。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const recs = [];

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
    if (Number(v.cur) !== 0) continue;
    const key = `${v.at}|${v.o1}|${v.o2}`;
    if (seen.has(key)) continue;
    seen.add(key);
    recs.push({
      dir: d, at: v.at, o1: v.o1, o2: v.o2,
      t1: v.t1, t2: v.t2, need: Number(v.need),
    });
  }
}

console.log(`=== cur=0 共 ${recs.length} 条 ===`);
console.log('');

// ── Track → Track ──
const tt = recs.filter((r) => /Track/.test(r.t1) && /Track/.test(r.t2));
console.log(`=== Track → Track：${tt.length} 条 ===`);
console.log('  按产物分组:');
const byDir = new Map();
for (const r of tt) {
  if (!byDir.has(r.dir)) byDir.set(r.dir, []);
  byDir.get(r.dir).push(r);
}
for (const [d, list] of [...byDir.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`    ${d.slice(-26).padEnd(28)} ${list.length} 条`);
  for (const r of list.slice(0, 4)) {
    console.log(`       at=${JSON.stringify(r.at)} need=${r.need} o1=${r.o1.slice(-6)} o2=${r.o2.slice(-6)}`
      + `  同id=${r.o1 === r.o2}`);
  }
}
console.log('');

// 同一 o1 是否反复出现
const o1Count = new Map();
for (const r of tt) o1Count.set(r.o1, (o1Count.get(r.o1) || 0) + 1);
const multiO1 = [...o1Count.entries()].filter(([, n]) => n > 1);
console.log(`  o1 重复出现（同一走线多个违规点）: ${multiO1.length} 个 id`);
for (const [id, n] of multiO1.slice(0, 5)) {
  console.log(`    ${id.slice(-6)}: ${n} 个违规点`);
  const pts = tt.filter((r) => r.o1 === id).map((r) => r.at);
  console.log(`       位置: ${JSON.stringify(pts)}`);
}
console.log('');

// o1 === o2？
const sameId = tt.filter((r) => r.o1 === r.o2).length;
console.log(`  o1 === o2 的: ${sameId} / ${tt.length}`);
console.log(`  同一 at 被记多次的: ${tt.length - new Set(tt.map((r) => JSON.stringify(r.at))).size}`);
console.log('');

// ── Track → SMD Pad ──
const tp = recs.filter((r) => /Track/.test(r.t1) && /Pad/.test(r.t2));
console.log(`=== Track → SMD Pad：${tp.length} 条（已在 Mic_V3 上人工验证为真侵入 4.47 mil）===`);
const tpDirs = new Set(tp.map((r) => r.dir));
console.log(`  分布在 ${tpDirs.size} 个产物`);
const tpByDir = new Map();
for (const r of tp) tpByDir.set(r.dir, (tpByDir.get(r.dir) || 0) + 1);
for (const [d, n] of [...tpByDir.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)) {
  console.log(`    ${d.slice(-26).padEnd(28)} ${n} 条`);
}
console.log('');

// 每个产物的 need 是否一致（说明规则口径统一）
const needs = new Map();
for (const r of tp) needs.set(r.need, (needs.get(r.need) || 0) + 1);
console.log('  need 分布:');
for (const [k, v] of [...needs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
  console.log(`    ${k}: ${v} 条`);
}
