// 查 poly 分支的返回语句现状 + 附近上下文。
import { readFileSync } from 'node:fs';

const lines = readFileSync('scripts/pipeline3.js', 'utf8').split('\n');

let found = false;
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes('...poly, owner')) {
    found = true;
    console.log('=== 找到 ...poly 返回语句 ===');
    for (let k = i - 4; k <= i + 4; k++) {
      if (lines[k] !== undefined) {
        console.log(`${String(k + 1).padStart(5)}| ${lines[k].slice(0, 116)}`);
      }
    }
    break;
  }
}
if (!found) console.log('没找到 ...poly 返回语句');

console.log('');
console.log('=== 是否有 poly.src 的赋值（geoPolyFromPolygon 里）===');
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes('poly.src') || lines[i].includes('src,') && lines[i].includes('pts')) {
    console.log(`${String(i + 1).padStart(5)}| ${lines[i].trim().slice(0, 116)}`);
  }
}
