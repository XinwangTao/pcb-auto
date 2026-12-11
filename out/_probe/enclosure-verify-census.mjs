// 全库扫外壳验证：那项「螺柱 4 个 / 钻孔 0 个」还红在几份产物上？
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dirs = readdirSync('out')
  .filter((d) => {
    try {
      return !d.startsWith('_') && d !== 'latest' && statSync(join('out', d)).isDirectory()
        && existsSync(join('out', d, 'enclosure'));
    } catch { return false; }
  })
  .map((d) => ({ d, m: statSync(join('out', d)).mtimeMs }))
  .sort((a, b) => b.m - a.m)
  .map((x) => x.d);

console.log(`有 enclosure/ 目录的产物：${dirs.length}`);
console.log(`扫描时刻 ${new Date().toISOString()}\n`);

let pass = 0, fail = 0, envErr = 0;
const fails = [];
const failReasons = new Map();
const t0 = Date.now();

for (const d of dirs) {
  const r = spawnSync(process.execPath, ['scripts/_enclosure-verify.mjs', `out/${d}`],
    { encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout || '') + (r.stderr || '');
  if (r.status === 0) { pass++; continue; }
  if (r.status !== 1) { envErr++; continue; }
  fail++;
  // 抽 ✗ 行
  const bad = out.split('\n').filter((l) => l.includes('✗')).map((l) => l.trim());
  for (const b of bad) failReasons.set(b.slice(0, 90), (failReasons.get(b.slice(0, 90)) || 0) + 1);
  fails.push({ d, bad });
}

const sec = ((Date.now() - t0) / 1000).toFixed(1);
console.log('='.repeat(80));
console.log(`  通过（exit 0）: ${pass} / ${dirs.length}  (${(pass * 100 / dirs.length).toFixed(1)}%)`);
console.log(`  失败（exit 1）: ${fail} / ${dirs.length}`);
console.log(`  测不出        : ${envErr}`);
console.log(`  耗时 ${sec}s`);
console.log('');

if (failReasons.size) {
  console.log('  失败项分布（分母 = 有失败的产物）:');
  for (const [k, v] of [...failReasons.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(v).padStart(3)}  ${k}`);
  }
  console.log('');
}
if (fails.length) {
  console.log('  失败的产物:');
  for (const f of fails.slice(0, 10)) {
    console.log(`    ${f.d.slice(0, 52)}`);
    for (const b of f.bad.slice(0, 4)) console.log(`      ${b}`);
  }
}
