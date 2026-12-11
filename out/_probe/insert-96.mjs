// 把 9.6 节插到 docs/ENCLOSURE.md 里「9.5」之后（幂等守卫：已存在就停）。
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';

const P = 'docs/ENCLOSURE.md';
const SEC = readFileSync('out/_probe/enclosure-96.md', 'utf8');
copyFileSync(P, 'out/_probe/ENCLOSURE.before-96.md');
const s = readFileSync(P, 'utf8');

if (s.includes('## 9.6 · 两种「天线保护」机制')) {
  console.error('  已有 9.6 节，停止（幂等守卫）');
  process.exit(1);
}

// 找 9.5 之后的最后一个同级标题，或文件末尾
const m = s.match(/^## 9\.5[\s\S]*?(?=^## (?!9\.6)|\z)/m);
if (!m) {
  console.error('🔴 找不到 9.5 节，不能确定插入点 —— 停止，不乱插');
  process.exit(2);
}
const insertAt = m.index + m[0].length;
const out = s.slice(0, insertAt).replace(/\s*$/, '\n\n') + SEC.trimEnd() + '\n' + s.slice(insertAt);
writeFileSync(P, out, 'utf8');
console.log('  已插入 9.6 节（' + SEC.split('\n').length + ' 行）在 9.5 之后');
