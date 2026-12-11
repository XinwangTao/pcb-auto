// 打印 leaf-type-breakdown 里判据② 那段的确切源码，用于精确定位锚点。
import { readFileSync } from 'node:fs';

const src = readFileSync('test/leaf-type-breakdown.mjs', 'utf8');
const lines = src.split('\n');

const i = lines.findIndex((l) => l.includes('有信息量的是归零率'));
if (i < 0) { console.log('找不到标记行'); process.exit(1); }

console.log('=== 判据② 附近源码（含行号与转义）===');
for (let k = Math.max(0, i - 8); k < Math.min(lines.length, i + 40); k++) {
  console.log(`${String(k + 1).padStart(4)}| ${lines[k]}`);
}
