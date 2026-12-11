// 用既有产物回答「4 个叶子是稳定值还是运气」。
//
// 上一轮我拿单次读数（叶子=4）当基线，然后被自己的另一次构建（叶子=125, TIMEOUT）
// 打脸。教训是「单次读数不是基线，要分布」。这一轮**不跑构建**，
// 直接用 out/ 里同一设计的历史产物算分布 —— 分母已经存在，只是之前没去看。
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const TARGET = 'AI_ESP32_C3_最小系统_13pc12u';

const rows = [];
for (const d of readdirSync('out')) {
  if (d.startsWith('_') || d === 'latest') continue;
  const p = join('out', d);
  try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
  const snap = join(p, '_design.snapshot.json');
  if (!existsSync(snap)) continue;
  let name;
  try { name = JSON.parse(readFileSync(snap, 'utf8')).name; } catch { continue; }
  if (name !== TARGET) continue;

  let g = {}, ok = null, elapsed = null;
  try {
    const rj = JSON.parse(readFileSync(join(p, '_run.json'), 'utf8'));
    g = rj.gates || {};
    ok = rj.ok;
    elapsed = rj.elapsedMs;
  } catch { /* ignore */ }

  // 归空带是否有铜（fabcheck 的判据来源）
  let keep = '(无)';
  let copperInBand = null;
  try {
    const lg = JSON.parse(readFileSync(join(p, '_log.json'), 'utf8'));
    const ev = (lg.entries || []).find((e) => e && e.s === 'antennaKeepout');
    if (ev && ev.v) {
      keep = ev.v.built ? 'built' : (ev.v.skipped ? 'skipped' : '?');
    }
  } catch { /* ignore */ }

  rows.push({
    dir: d,
    ok,
    leaves: Number.isFinite(g.drcLeafCount) ? g.drcLeafCount : null,
    total: Number.isFinite(g.drcTotalCount) ? g.drcTotalCount : null,
    routeState: g.routeState === undefined ? '(无)' : String(g.routeState),
    recovered: g.routeRecovered === true,
    poured: g.pouredCount,
    keep,
    elapsed: elapsed ? Math.round(elapsed / 1000) : null,
  });
}

console.log(`设计：${TARGET}`);
console.log(`产物份数（分母）：${rows.length}  —— 来自 out/ 的历史留存，`);
console.log('  该集合受 cleanup.ps1（保留最新 40 + 每设计最新 1）影响，不是全部历史构建。');
console.log('');

const pad = (s, n) => String(s === null ? '-' : s).padEnd(n);
console.log('  目录时间戳       routeState    recovered  叶子/总    poured  禁区     耗时');
for (const r of rows.sort((a, b) => (a.dir < b.dir ? -1 : 1))) {
  const ts = r.dir.match(/(\d{8}-\d{6})$/);
  console.log('  ' + pad(ts ? ts[1] : r.dir.slice(-15), 16)
    + pad(r.routeState, 13)
    + pad(r.recovered, 11)
    + pad(`${r.leaves}/${r.total}`, 10)
    + pad(r.poured, 8)
    + pad(r.keep, 9)
    + pad(r.elapsed, 8));
}

// 分布
const done = rows.filter((r) => r.routeState === 'completed' && r.leaves !== null);
const notDone = rows.filter((r) => r.routeState !== 'completed');
console.log('');
console.log(`  routeState=completed 的份数：${done.length} / ${rows.length}`);
console.log(`  routeState!=completed 的份数：${notDone.length} / ${rows.length}`);
if (done.length) {
  const ls = done.map((r) => r.leaves).sort((a, b) => a - b);
  const uniq = [...new Set(ls)];
  console.log(`  completed 的叶子数集合：{${uniq.join(', ')}}  （n=${done.length}）`);
  console.log(`  ⇒ ${uniq.length === 1
    ? `在 completed 样本里，叶子数恒为 ${uniq[0]} —— 这个值在这块板上是**稳定**的`
    : `在 completed 样本里叶子数有 ${uniq.length} 种取值 —— 单次读数**不可**当基线`}`);
  if (uniq.length === 1) {
    const v = uniq[0];
    console.log(`     但这只说明「${v} 是可复现的结果」，不代表「${v} 是可接受的」。`);
    console.log(`     fabcheck 判可下单需要叶子数对应 0 阻断，而当前是 drc.leaves.open 阻断。`);
  }
}
if (notDone.length) {
  const nl = notDone.map((r) => r.leaves);
  console.log(`  非 completed 的叶子数：{${[...new Set(nl)].join(', ')}}`);
}
