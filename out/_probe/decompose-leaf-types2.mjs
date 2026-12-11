// 修 decompose-leaf-types：类型在某次构建里缺失时必须记 0，不是跳过。
//
// 上一版的 bug：
//   for (const [k,v] of Object.entries(bt)) { types.get(k).push(v); }
// 只在类型**存在**时 push ⇒ 「Track to Via 3, 极差 0」其实只有一个样本，
// 而真相是 3,0,0,0,0（极差 3）。
//
// 这种「缺失当不存在」正是 AGENTS.md 反复记的那类错：
// 空集合让下游报出一份看起来正常的结论。
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const PREFIX = 'ESP32S3_Wireless_Mic_V3-20261208';

const builds = [];
const allTypeSet = new Set();

for (const d of readdirSync('out').filter((x) => x.startsWith(PREFIX)).sort()) {
  const full = join('out', d);
  if (!existsSync(join(full, '_log.json'))) continue;
  let lg, run;
  try {
    lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
    run = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
  } catch { continue; }
  const dl = (lg.entries || []).find((x) => x && x.s === 'drcLeaves');
  const bt = (dl && dl.v && dl.v.byType) ? dl.v.byType : {};
  const cv = (lg.entries || []).find((x) => x && x.s === 'copperVoids');
  const nv = cv && cv.v && Number.isFinite(cv.v.declared) ? cv.v.declared : 0;
  for (const k of Object.keys(bt)) allTypeSet.add(k);
  builds.push({ d: d.slice(-6), nv, total: run.gates.drcLeafCount, bt });
}

// Set 没有 .map/.filter —— 转成数组再用。
// 这是本 session 第 N 次 JS/Python 混淆的镜像：Set 不是 Array。
const allTypes = [...allTypeSet];

// 每种类型在每次构建里的值 —— 缺失记 0
const series = new Map();
for (const k of allTypes) {
  series.set(k, builds.map((b) => (Number.isFinite(b.bt[k]) ? b.bt[k] : 0)));
}

const short = (k) => k.replace('Clearance Error | ', '').replace('Connection Error | ', 'CONN:');

console.log('=== Mic_V3 五次构建：按类型分解（缺失记 0）===');
const hdr = ['目录', '禁布区', '总数', ...allTypes.map(short)];
console.log('  ' + hdr.map((h) => String(h).padEnd(13)).join(''));
console.log('  ' + '-'.repeat(hdr.length * 13));
for (const b of builds) {
  const row = [b.d, String(b.nv), String(b.total),
    ...allTypes.map((k) => String(Number.isFinite(b.bt[k]) ? b.bt[k] : 0))];
  console.log('  ' + row.map((h) => String(h).padEnd(13)).join(''));
}

console.log('');
console.log('=== 各类型波动（缺失=0）===');
console.log('  ' + '类型'.padEnd(40) + '值序列'.padEnd(26) + '极差  有盒均值 / 无盒均值');
for (const [k, vals] of [...series.entries()].sort((a, b) => {
  const ra = Math.max(...a[1]) - Math.min(...a[1]);
  const rb = Math.max(...b[1]) - Math.min(...b[1]);
  return rb - ra;
})) {
  const spread = Math.max(...vals) - Math.min(...vals);
  const wb = vals.filter((_, i) => builds[i].nv > 0);
  const nb = vals.filter((_, i) => builds[i].nv === 0);
  const avg = (a) => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : '—');
  console.log('  ' + k.padEnd(40) + vals.join(',').padEnd(26)
    + String(spread).padEnd(6) + `${avg(wb)} / ${avg(nb)}`
    + (spread === 0 ? '  ← 恒定' : ''));
}

console.log('');
console.log('=== 判定 ===');
const smd = series.get('Clearance Error | SMD Pad to Track') || [];
const constTypes = [...series.entries()].filter(([, v]) => Math.max(...v) === Math.min(...v));
const volatileTypes = [...series.entries()].filter(([, v]) => Math.max(...v) !== Math.min(...v));

console.log(`  恒定的类型 ${constTypes.length} 个：`);
for (const [k, v] of constTypes) console.log(`    ${short(k)} = ${v[0]}（${v.length} 次全同）`);
console.log(`  波动的类型 ${volatileTypes.length} 个：`);
for (const [k, v] of volatileTypes) {
  console.log(`    ${short(k)} = ${v.join(',')}（极差 ${Math.max(...v) - Math.min(...v)}）`);
}

if (smd.length && Math.max(...smd) === Math.min(...smd)) {
  console.log('');
  console.log(`  ★ SMD Pad to Track 在 ${smd.length} 次构建里恒定为 ${smd[0]} —— 不是随机量。`);
  console.log('    它是一个**可归因、可修复**的缺陷。');
  const totalSpread = Math.max(...builds.map((b) => b.total)) - Math.min(...builds.map((b) => b.total));
  const volSum = volatileTypes.reduce((a, [, v]) => a + (Math.max(...v) - Math.min(...v)), 0);
  console.log(`    总叶子极差 ${totalSpread}，而波动类型极差之和 ${volSum}`
    + ` ⇒ 波动${volSum >= totalSpread ? '**全部**' : '主要'}来自 ${volatileTypes.map(([k]) => short(k)).join(' + ')}`);
}
