// 查 pipeline3 的 antennaKeepout 越界检查：overhang=-608mil（板边 -1380 / 器件 -771.6）怎么算的。
import { readFileSync } from 'node:fs';

const L = readFileSync('scripts/pipeline3.js', 'utf8').split('\n');
const hits = [];
L.forEach((l, i) => {
  if (/antennaKeepout/.test(l)) hits.push(i + 1);
});
console.log(`pipeline3.js 里含 antennaKeepout 的行：${hits.length} 处`);
console.log('行号:', hits.join(', '));
console.log('');

// 找那条报错的生成处
const idx = L.findIndex((l) => /天线未悬出板边/.test(l));
if (idx >= 0) {
  console.log(`报错文案在 L${idx + 1}：`);
  const a = Math.max(0, idx - 45), b = Math.min(L.length, idx + 12);
  for (let k = a; k < b; k++) console.log(String(k + 1).padStart(5) + '| ' + (L[k] || '').slice(0, 122));
} else {
  console.log('没找到「天线未悬出板边」文案 —— 可能在别的文件');
  const files = ['scripts/enclosure.mjs', 'scripts/run.js'];
  for (const f of files) {
    try {
      const t = readFileSync(f, 'utf8');
      if (t.includes('天线未悬出板边')) console.log(`  在 ${f} 里`);
    } catch { /* */ }
  }
}
