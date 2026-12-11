// 看 GBS 原始内容，找开窗（闪）到底怎么写的。
import { readFileSync } from 'node:fs';
import { readZip } from '../../scripts/normalize-exports.js';

const m = readZip(readFileSync('out/_probe/_drilltest/Gerber.zip'));
const e = m.entries.find((x) => /GBS/i.test(x.fileName));
if (!e) { console.error('找不到 GBS'); process.exit(2); }
const t = e.data.toString('utf8');
const L = t.split(/\r?\n/);
console.log(`  文件: ${e.fileName}  行数: ${L.length}  ${e.data.length} B`);
console.log('');
console.log('=== 前 45 行 ===');
L.slice(0, 45).forEach((l, i) => console.log(`  ${String(i + 1).padStart(3)}| ${l.slice(0, 100)}`));

console.log('');
console.log('=== 统计各类操作码 ===');
const ops = new Map();
for (const raw of L) {
  const l = raw.trim();
  const m2 = /D(0?1|0?2|0?3)\*?$/.exec(l);
  if (m2) ops.set('D' + m2[1], (ops.get('D' + m2[1]) || 0) + 1);
  if (/^%ADD/.test(l)) ops.set('ADD', (ops.get('ADD') || 0) + 1);
}
for (const [k, v] of ops) console.log(`  ${k}: ${v}`);

console.log('');
console.log('=== 所有含 D03 的行 ===');
const d03 = L.filter((l) => /D03/.test(l));
console.log(`  数量: ${d03.length}`);
for (const l of d03.slice(0, 15)) console.log(`    ${l.trim()}`);
