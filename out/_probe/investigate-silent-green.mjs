// 逐个查清 5 个「静默变绿」的闸门：是真问题，还是我的清单归类错了？
import { readFileSync } from 'node:fs';

const SUSPECTS = [
  ['test/antenna-keepout-geometry.mjs', '读 designs/ 还是 out/?「9 个被逐条核过」从哪来'],
  ['test/log-timeline-gate.mjs', '自带合成场景？「真实产物」那 1 条是不是静默跳过'],
  ['test/sch-corpus-gate.mjs', '读 designs/（61 个已跟踪设计）→ 零产物不适用'],
  ['test/sch-gap-gate.mjs', '同上'],
  ['test/sch-quality-gate.mjs', '同上'],
];

for (const [f, question] of SUSPECTS) {
  const s = readFileSync(f, 'utf8');
  console.log('='.repeat(84));
  console.log(f);
  console.log(`  待答：${question}`);
  console.log('');

  // 它从哪里取样本
  const reads = [];
  for (const m of s.matchAll(/(?:readdirSync|existsSync|readFileSync)\(([^)]{1,90})\)/g)) reads.push(m[1]);
  const uniqReads = [...new Set(reads)];
  console.log('  读路径（去重前 8 个）：');
  for (const r of uniqReads.slice(0, 8)) console.log(`    ${r.trim().slice(0, 84)}`);
  console.log('');

  // 零样本分支
  const lines = s.split('\n');
  const zeroBranch = [];
  lines.forEach((l, i) => {
    if (/length\s*===?\s*0|!.*length|没有|跳过|skip/i.test(l) && /if|exit|console/.test(l)) {
      zeroBranch.push(`L${i + 1}: ${l.trim().slice(0, 100)}`);
    }
  });
  console.log('  零样本/跳过相关分支（前 8 条）：');
  for (const z of zeroBranch.slice(0, 8)) console.log(`    ${z}`);
  console.log('');
}
