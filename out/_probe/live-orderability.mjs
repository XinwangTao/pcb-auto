// 自己做一次真实测量：最近 N 个产物逐个跑 fabcheck（权威=退出码）。
// 不用 census 的 snapshot（它 refreshed:false，读的是旧报告）。
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const N = Number(process.argv[2]) || 40;

const dirs = readdirSync('out')
  .filter((d) => {
    try { return !d.startsWith('_') && d !== 'latest' && statSync(join('out', d)).isDirectory(); }
    catch { return false; }
  })
  .map((d) => ({ d, m: statSync(join('out', d)).mtimeMs }))
  .sort((a, b) => b.m - a.m)          // 最新优先
  .slice(0, N)
  .map((x) => x.d);

console.log(`真实测量：最近 ${dirs.length} 个产物目录，逐个 fabcheck（权威=退出码）`);
console.log(`时刻：${new Date().toISOString()}  分母=${dirs.length}\n`);

let ok = 0, blocked = 0, envErr = 0;
const okList = [];
const blockedMap = new Map();
const t0 = Date.now();

for (const d of dirs) {
  const r = spawnSync(process.execPath, ['scripts/fabcheck.js', `out/${d}`],
    { encoding: 'utf8', timeout: 300000 });
  const code = r.status;
  let verdict = '?';
  try {
    const out = (r.stdout || '') + (r.stderr || '');
    const j = JSON.parse(out.slice(out.indexOf('{')));
    verdict = j.verdict || '?';
    if (code === 0) {
      ok++;
      okList.push(d);
    } else {
      blocked++;
      const ids = Array.isArray(j.blockers) ? j.blockers.map((b) => b.id) : [];
      for (const id of ids) blockedMap.set(id, (blockedMap.get(id) || 0) + 1);
    }
  } catch {
    envErr++;
  }
  if (code !== 0 && code !== 1) envErr++;
}

const sec = ((Date.now() - t0) / 1000).toFixed(1);
console.log('='.repeat(76));
console.log(`  可下单（exit 0）: ${ok} / ${dirs.length}  (${(ok * 100 / dirs.length).toFixed(1)}%)`);
console.log(`  阻断（exit 1）  : ${blocked} / ${dirs.length}`);
console.log(`  测不出（非 0/1）: ${envErr}`);
console.log(`  耗时 ${sec}s`);
console.log('');
if (okList.length) {
  console.log('  可下单的产物：');
  for (const d of okList) console.log(`    ✓ ${d}`);
  console.log('');
}
if (blockedMap.size) {
  console.log('  阻断原因分布（分母 = 有阻断的产物）:');
  for (const [k, v] of [...blockedMap.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(v).padStart(3)}  ${k}`);
  }
}
