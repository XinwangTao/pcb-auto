// 找出所有扫 out/ 的闸门，并检查它们是否有「零样本」守卫。
import { readdirSync, readFileSync } from 'node:fs';

const files = readdirSync('test').filter((f) => f.endsWith('.mjs'));
const rows = [];

for (const f of files) {
  const s = readFileSync('test/' + f, 'utf8');
  const scansOut = /readdirSync\(/.test(s) && /(OUT\b|'out'|"out")/.test(s);
  if (!scansOut) continue;

  // 找 readdirSync 的目标变量
  const m = s.match(/readdirSync\(\s*([A-Za-z_$][\w$]*)/);
  const target = m ? m[1] : '?';

  // no-sample 守卫的迹象
  const guards = {
    noSampleArr: /noSample/.test(s),
    exit2: /process\.exit\(2\)/.test(s),
    emptyCheck: /\.length\s*===?\s*0/.test(s),
    noSampleWord: /没有样本|没测成|一条都没有|无样本/.test(s),
    ENVSKIP: /ENVSKIP/.test(s),
  };
  const score = Object.values(guards).filter(Boolean).length;

  rows.push({ f, target, guards, score });
}

console.log(`扫 out/ 的闸门：${rows.length} 个\n`);
console.log('文件'.padEnd(40) + 'readdir'.padEnd(12) + '守卫迹象');
console.log('-'.repeat(96));
for (const r of rows.sort((a, b) => a.score - b.score)) {
  const g = Object.entries(r.guards).filter(([, v]) => v).map(([k]) => k).join(',');
  console.log(r.f.padEnd(40) + r.target.padEnd(12) + (g || '⚠ 无'));
}

console.log('\n没有 exit(2) 的（= 零样本时可能静默通过）：');
const noExit2 = rows.filter((r) => !r.guards.exit2);
if (!noExit2.length) console.log('  （全部都有 exit(2)）');
for (const r of noExit2) console.log(`  ⚠ test/${r.f}`);
