// 查 _run.json 里到底有没有「槽禁布区」相关的遥测。
//
// 为什么关心这个：drcDetails 里的违规是 `Clearance Error | Slot Region to Track`
// （2 条 GND 走线离槽 0.46/0.51mm）。pipeline3.js 的 7.4 节写着「把板上的槽罩成
// 禁布区，让布线器一开始就绕开」，并声称「必须记 found/created/failed/areas，
// 不许写一句「已加禁布区」就算完」。
// 如果 _run.json 里根本没有这个字段，那么「加了禁布区」这句话就**没有任何证据**，
// 而 DRC 恰好证明它没生效 —— 这正是「闸门不许静默」那条。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
}).filter((d) => {
  try { return statSync(join(OUT, d, '_run.json')).isFile(); } catch { return false; }
});

console.log(`分母：out/ 下带 _run.json 的产物目录 ${dirs.length} 个（2026-12-07 实测，会随清理变）`);
console.log('');

// 哪些键在最常见的 _run.json 里出现
const keyCount = new Map();
const samples = [];
for (const d of dirs) {
  let j;
  try { j = JSON.parse(readFileSync(join(OUT, d, '_run.json'), 'utf8')); } catch { continue; }
  samples.push({ d, j });
  for (const k of Object.keys(j)) keyCount.set(k, (keyCount.get(k) || 0) + 1);
}

const N = samples.length;
console.log(`实际读到 ${N} 份 _run.json`);
console.log('');
console.log('槽/禁布/钻孔 相关键的出现次数：');
for (const pat of [/slot/i, /keep/i, /npth/i, /drill/i, /region/i]) {
  const hits = [...keyCount.entries()].filter(([k]) => pat.test(k));
  console.log(`  ${pat}: ${hits.length ? hits.map(([k, v]) => `${k}=${v}/${N}`).join(', ') : '（无）'}`);
}

console.log('');
console.log('全部键（按出现次数降序，前 40）：');
[...keyCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)
  .forEach(([k, v]) => console.log(`  ${String(v).padStart(4)}/${N}  ${k}`));

// 专门看最新的那份，确认 DRC 细节
const newest = samples.sort((a, b) => (a.d < b.d ? 1 : -1))[0];
if (newest) {
  console.log('');
  console.log(`最新产物 ${newest.d}`);
  const j = newest.j;
  for (const k of ['drcPassed', 'drcLeafCount', 'drcDetailCount', 'gates']) {
    if (j[k] !== undefined) console.log(`  ${k} = ${JSON.stringify(j[k]).slice(0, 200)}`);
  }
}
