// 查 drill.duplicate：声明 194 孔 / 唯一 101 孔 / 93 处重复。
// 先找出 fabcheck 是怎么算这两个数的，再看钻孔文件实际内容。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-063502';

console.log('=== 产物目录里的所有文件 ===');
function walk(dir, depth = 0) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      console.log('  '.repeat(depth + 1) + `[${e.name}]/`);
      if (depth < 2) walk(p, depth + 1);
    } else {
      const sz = statSync(p).size;
      console.log('  '.repeat(depth + 1) + `${e.name}  (${sz} B)`);
    }
  }
}
walk(D);

console.log('');
console.log('=== fabcheck 里 drill.duplicate 的产生逻辑 ===');
const fc = readFileSync('scripts/fabcheck.js', 'utf8');
const lines = fc.split('\n');
for (let i = 0; i < lines.length; i++) {
  if (/drill\.duplicate/.test(lines[i])) {
    for (let k = Math.max(0, i - 6); k <= Math.min(lines.length - 1, i + 20); k++) {
      console.log(`${String(k + 1).padStart(5)}| ${lines[k].slice(0, 118)}`);
    }
    break;
  }
}
