// 那 9 个 drc.leaves.open 产物，叶子分别是什么类型？
// 目标：找出最集中的一类，判断是否同类误判（如上一轮的 NPTH 被当 Slot Region）。
import { readdirSync, statSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dirs = readdirSync('out')
  .filter((d) => {
    try { return !d.startsWith('_') && d !== 'latest' && statSync(join('out', d)).isDirectory(); }
    catch { return false; }
  })
  .map((d) => ({ d, m: statSync(join('out', d)).mtimeMs }))
  .sort((a, b) => b.m - a.m)
  .slice(0, 40)
  .map((x) => x.d);

console.log('扫描最近 40 个产物中「有阻断」的那些\n');

const blocked = [];
for (const d of dirs) {
  const r = spawnSync(process.execPath, ['scripts/fabcheck.js', `out/${d}`],
    { encoding: 'utf8', timeout: 300000 });
  if (r.status === 0) continue;
  let ids = [];
  try {
    const out = (r.stdout || '') + (r.stderr || '');
    const j = JSON.parse(out.slice(out.indexOf('{')));
    ids = Array.isArray(j.blockers) ? j.blockers.map((b) => b.id) : [];
  } catch { /* 解析失败 */ }
  blocked.push({ d, ids });
}

console.log(`有阻断的产物：${blocked.length} / ${dirs.length}\n`);
console.log('='.repeat(88));

// 汇总每个产物的 DRC 叶子类型
const byType = new Map();
for (const b of blocked) {
  const lp = join('out', b.d, '_log.json');
  let types = {};
  let n = 0;
  if (existsSync(lp)) {
    try {
      const lg = JSON.parse(readFileSync(lp, 'utf8'));
      const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
      if (dl && dl.v) {
        types = dl.v.byType || {};
        n = dl.v.n || 0;
      }
    } catch { /* ignore */ }
  }
  console.log(`${b.d}`);
  console.log(`  blockers: ${b.ids.join(', ')}`);
  console.log(`  DRC 叶子 n=${n}  byType=${JSON.stringify(types)}`);
  for (const [k, v] of Object.entries(types)) byType.set(k, (byType.get(k) || 0) + Number(v));
  console.log('');
}

console.log('='.repeat(88));
console.log('全部阻断产物的 DRC 叶子类型汇总（合计）:');
for (const [k, v] of [...byType.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(v).padStart(4)}  ${k}`);
}
