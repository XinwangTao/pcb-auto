// 关键问题：81 个阻断产物里，有多少是「过期快照」——
// 即同一设计已有**更新的**产物且那个更新的产物可下单？
//
// 为什么这决定一切：
//   可打样率 195/276 = 70.7% 把 out/ 下**所有目录**当分母，
//   包括同一设计的历史失败快照。但「这个设计现在能不能做」问的是**最新那份**。
//
//   两者是完全不同的问题：
//     · 「历史上有多少份产物不能下单」 —— 追溯价值
//     · 「现在有多少个设计不能做」 —— 决策价值
//
//   把前者当后者读，会得到一个**系统性偏低**的数字，并让人去修早就修好的东西。
//
// 判据：
//   · 按 designName 分组
//   · 每组取 generatedAt 最新的那份，用 fabcheck 判它
//   · 统计：有多少设计的最新产物可下单 / 有多少阻断产物的设计已更新
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const OUT = 'out';

// ── 收集所有产物的元信息 ──
const arts = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const rp = join(full, '_run.json');
  if (!existsSync(rp)) continue;
  let j;
  try { j = JSON.parse(readFileSync(rp, 'utf8')); } catch { continue; }
  const design = String(j.designName || '').trim();
  arts.push({
    dir: d,
    design: design || `(无 designName) ${d}`,
    generatedAt: String(j.generatedAt || ''),
    selfOk: j.ok === true,
    leaf: j.gates && Number.isFinite(j.gates.drcLeafCount) ? j.gates.drcLeafCount : null,
  });
}

console.log('=== 产物与设计 ===');
console.log(`  有 _run.json 的产物: ${arts.length}`);
const designs = new Map();
for (const a of arts) {
  if (!designs.has(a.design)) designs.set(a.design, []);
  designs.get(a.design).push(a);
}
console.log(`  不同 designName: ${designs.size}`);
console.log(`  有 designName 的产物: ${arts.filter((a) => !a.design.startsWith('(无')).length}`);
console.log('');

// ── 用 census 报告拿 fab 判定（避免重跑 276 次 fabcheck）──
const rep = JSON.parse(readFileSync('out/fab-census.last.json', 'utf8'));
const fabById = new Map();
for (const r of (rep.rows || [])) {
  fabById.set(r.dir, r.fab_exit === 0);
}

// ── 每个设计取最新 ──
let latestOk = 0;
let latestBlocked = 0;
let latestUnknown = 0;
const blockedLatest = [];
const superseded = [];

for (const [design, list] of designs) {
  const sorted = list.slice().sort((a, b) => String(b.generatedAt).localeCompare(String(a.generatedAt)));
  const latest = sorted[0];
  const ok = fabById.get(latest.dir);
  if (ok === undefined) { latestUnknown++; continue; }
  if (ok) latestOk++;
  else { latestBlocked++; blockedLatest.push({ design, dir: latest.dir }); }

  // 阻断的旧快照：同名设计已有更新的且可下单
  for (const a of sorted.slice(1)) {
    if (fabById.get(a.dir) === false && ok === true) {
      superseded.push({ design, dir: a.dir, by: latest.dir });
    }
  }
}

const judged = latestOk + latestBlocked;
console.log('=== 按设计取最新产物（这才是「现在有多少设计能做」）===');
console.log(`  分母：${judged} 个设计（另有 ${latestUnknown} 个无 census 读数）`);
console.log(`  ${'可下单'.padEnd(8)}: ${latestOk} = ${((100 * latestOk) / judged).toFixed(1)}%`);
console.log(`  阻断    : ${latestBlocked} = ${((100 * latestBlocked) / judged).toFixed(1)}%`);
console.log('');

console.log('=== 对比：按产物数（census 的口径）===');
console.log(`  分母：${rep.all.n} 个产物目录`);
console.log(`  可下单：${rep.all.fab_ok} = ${((100 * rep.all.fab_ok) / rep.all.n).toFixed(1)}%`);
console.log(`  阻断  ：${rep.all.fab_blocked} = ${((100 * rep.all.fab_blocked) / rep.all.n).toFixed(1)}%`);
console.log('');

console.log('=== 被阻断但设计已更新且最新可下单（= 过期快照）===');
console.log(`  ${superseded.length} 个产物属于这一类`);
for (const s of superseded.slice(0, 10)) {
  console.log(`    ${s.dir.slice(-40)}`);
  console.log(`       已被 ${s.by.slice(-40)} 取代`);
}

console.log('');
console.log('=== 仍然阻断的设计（这些才是真要修的）===');
for (const b of blockedLatest.slice(0, 15)) {
  console.log(`    ${b.design.slice(0, 44).padEnd(46)} ${b.dir.slice(-24)}`);
}

console.log('');
console.log('=== 结论 ===');
if (latestOk + latestBlocked > 0) {
  const rate = (100 * latestOk) / judged;
  const oldRate = (100 * rep.all.fab_ok) / rep.all.n;
  console.log(`  按设计取最新：${latestOk}/${judged} = ${rate.toFixed(1)}% 可下单`);
  console.log(`  按全部产物  ：${rep.all.fab_ok}/${rep.all.n} = ${oldRate.toFixed(1)}%`);
  console.log(`  **差 ${(rate - oldRate).toFixed(1)} 个百分点**`);
  console.log('');
  if (rate > oldRate) {
    console.log(`  ⇒ 「按产物数」这个口径**系统性偏低**，因为分母混入了历史失败快照。`);
    console.log(`     ${superseded.length} 个阻断产物已被同一设计的更新版本取代。`);
    console.log('     这两个数字都对，但回答的是**不同问题**：');
    console.log('       · 按产物数 = 历史上有多少份产物不能下单（追溯）');
    console.log(`       · 按设计最新 = 现在有多少个设计不能做（决策）`);
    console.log('');
    console.log('     ⚠ 决策时该看**后者**；但报前者时不许说成「现在 70.7% 的设计不能做」。');
  } else {
    console.log('  两个口径一致或前者更高，没有过期快照效应。');
  }
}
