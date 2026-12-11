// 查 pipeline3.js 当前状态：残留的 || 'contour' 与已到位的标签。
import { readFileSync } from 'node:fs';

const s = readFileSync('scripts/pipeline3.js', 'utf8');
const lines = s.split('\n');

console.log('=== 残留 "|| \'contour\'" 的行 ===');
let n = 0;
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes("|| 'contour'")) {
    console.log(`  L${i + 1}| ${lines[i].trim().slice(0, 120)}`);
    n++;
  }
}
console.log(`  共 ${n} 处`);

console.log('');
console.log('=== 各标签出现次数 ===');
for (const k of ["src: 'line'", "src: 'via'", "src: 'pad-bbox'",
  "src: 'poly-unparsed'", "src: 'bbox'", "src: 'slotHole'", "'unlabeled'"]) {
  const c = s.split(k).length - 1;
  console.log(`  ${k}: ${c} 次`);
}

console.log('');
console.log('=== 三处 obsSrc 行的现状 ===');
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes('obsSrc:')) {
    console.log(`  L${i + 1}| ${lines[i].trim().slice(0, 120)}`);
  }
}
