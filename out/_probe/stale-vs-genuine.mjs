// 区分「修复前的旧产物」与「当前真问题」。
//
// 上一轮修了 NPTH 定位柱禁布区（commit c6c1466，约 01:00+08:00）。
// 那 4 个只有 Slot Region 叶子的产物（233329/211552/194455/200204）
// 都产生于修复**之前**——它们的叶子理应还在，重构建应该归零。
//
// 若把它们算进「当前 10/40 阻断」，就是在拿旧账当现值。
import { readdirSync, statSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const FIX_COMMIT = 'c6c1466';
const dirs = readdirSync('out')
  .filter((d) => {
    try { return !d.startsWith('_') && d !== 'latest' && statSync(join('out', d)).isDirectory(); }
    catch { return false; }
  })
  .map((d) => ({ d, m: statSync(join('out', d)).mtimeMs }))
  .sort((a, b) => b.m - a.m)
  .slice(0, 40)
  .map((x) => x.d);

// 修复提交的时间戳
const fixTime = (() => {
  try {
    const t = execFileSync('git', ['log', '-1', '--format=%ct', FIX_COMMIT],
      { encoding: 'utf8', timeout: 60000 }).trim();
    return Number(t) * 1000;
  } catch { return null; }
})();
console.log(`修复提交 ${FIX_COMMIT} 时间: ${fixTime ? new Date(fixTime).toISOString() : '(取不到)'}`);
console.log(`当前时刻: ${new Date().toISOString()}\n`);

const rows = [];
for (const d of dirs) {
  const r = spawnSync(process.execPath, ['scripts/fabcheck.js', `out/${d}`],
    { encoding: 'utf8', timeout: 300000 });
  let ids = [];
  try {
    const out = (r.stdout || '') + (r.stderr || '');
    const j = JSON.parse(out.slice(out.indexOf('{')));
    ids = Array.isArray(j.blockers) ? j.blockers.map((b) => b.id) : [];
  } catch { /* ignore */ }
  // 产物生成时间：用 _run.json 的 generatedAt 更准（mtime 会被读操作影响吗？不会，但更严谨）
  let genAt = null;
  try {
    const rj = JSON.parse(readFileSync(join('out', d, '_run.json'), 'utf8'));
    if (rj.generatedAt) genAt = new Date(rj.generatedAt).getTime();
  } catch { /* ignore */ }
  let types = {};
  try {
    const lg = JSON.parse(readFileSync(join('out', d, '_log.json'), 'utf8'));
    const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
    if (dl && dl.v) types = dl.v.byType || {};
  } catch { /* ignore */ }
  rows.push({ d, code: r.status, ids, genAt, types });
}

const blocked = rows.filter((r) => r.code !== 0);
console.log(`有阻断：${blocked.length} / ${rows.length}\n`);
console.log('产物'.padEnd(52) + '生成时刻'.padEnd(22) + '修复前?'.padEnd(9) + '叶子');
console.log('-'.repeat(110));
let stale = 0, genuine = 0, unknown = 0;
for (const b of blocked) {
  const isStale = b.genAt && fixTime ? b.genAt < fixTime : null;
  const tag = isStale === true ? '旧产物' : (isStale === false ? '修复后' : '?');
  if (isStale === true) stale++;
  else if (isStale === false) genuine++;
  else unknown++;
  const n = Object.values(b.types).reduce((a, c) => a + Number(c), 0);
  console.log(`${b.d.slice(0, 50).padEnd(52)}`
    + `${(b.genAt ? new Date(b.genAt).toISOString() : '?').padEnd(22)}`
    + `${tag.padEnd(9)}${n}`);
  console.log(`    阻断: ${b.ids.join(', ')}`);
  if (n) console.log(`    类型: ${JSON.stringify(b.types)}`);
}

console.log('');
console.log('='.repeat(80));
console.log(`  修复前的旧产物: ${stale}   ← 它们的阻断是预期内的，不该算「当前问题」`);
console.log(`  修复后仍阻断  : ${genuine}   ← 这才是当前真问题`);
console.log(`  时间不明      : ${unknown}`);
console.log('');
if (genuine) {
  console.log('当前真问题的产物：');
  for (const b of blocked) {
    const isStale = b.genAt && fixTime ? b.genAt < fixTime : null;
    if (isStale === false) {
      const n = Object.values(b.types).reduce((a, c) => a + Number(c), 0);
      console.log(`  ${b.d}  (${n} 叶子)  ${JSON.stringify(b.types)}`);
    }
  }
}
