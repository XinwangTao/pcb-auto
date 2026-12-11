// 外壳闸门现状普查：对 out/ 下每个有 enclosure/proof.json 的目录跑闸门。
//
// 数字必须带三样东西（AGENTS.md 第 3 条）：
//   · 分母：哪些目录被计入（有 proof.json 的目录；这个集合会随 out/ 清理而变）
//   · 为什么可以变：out/ 被 run-overnight 按「最新 40 + 每设计名最新 1」清理，
//     且在飞构建会新增目录
//   · 时刻：ISO 8601
//
// 用法: node out/_probe/enclosure-census.mjs
import { readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const OUT = 'out';
const dirs = readdirSync(OUT)
  .filter((d) => !d.startsWith('_') && d !== 'latest')
  .filter((d) => {
    try { return statSync(join(OUT, d)).isDirectory(); } catch { return false; }
  })
  .filter((d) => existsSync(join(OUT, d, 'enclosure', 'proof.json')));

const rows = [];
for (const d of dirs) {
  const r = spawnSync(process.execPath, ['scripts/_enclosure-verify.mjs', join(OUT, d), '--quiet'], {
    encoding: 'utf8', timeout: 120000,
  });
  const out = (r.stdout || '') + (r.stderr || '');
  const passLine = out.split('\n').find((l) => /项通过/.test(l)) || '';
  const fails = out.split('\n').filter((l) => /^\s+✗/.test(l)).map((l) => l.trim());
  rows.push({
    dir: d,
    code: r.status,
    ratio: (passLine.match(/(\d+)\/(\d+)/) || [])[1] + '/' + (passLine.match(/(\d+)\/(\d+)/) || [])[2],
    fails,
  });
}

const ok = rows.filter((r) => r.code === 0);
const bad = rows.filter((r) => r.code === 1);
const env = rows.filter((r) => r.code === 2 || r.code === null);

console.log('外壳自证闸门普查');
console.log('  时刻(ISO 8601): ' + new Date().toISOString());
console.log('  分母: out/ 下含 enclosure/proof.json 的目录 = ' + rows.length
  + '（该集合会变：out/ 按「最新 40 + 每设计名最新 1」清理，且在飞构建会新增）');
console.log(`  通过 ${ok.length} / 判据不过 ${bad.length} / 环境问题 ${env.length}`);
console.log('');
for (const r of [...bad, ...env]) {
  console.log(`  ✗ ${r.dir}  (${r.ratio})`);
  for (const f of r.fails) console.log('      ' + f.slice(0, 150));
}
if (!bad.length && !env.length) console.log('  全部通过');
