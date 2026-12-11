// 查 run-all.ps1 里 artifactsFormat 为什么是 null。
//
// 从 _gates.independent.json 看：
//   pipelineSelfOk  : true   ← ok=true, leaf=0
//   verifyArtifacts : true
//   drcIndependent  : true
//   fabcheck        : true   ← exit 0
//   **artifactsFormat: null**  ← 唯独这个没读数
//   deliverableDocs : true
//
// 而实际文件全在（Gerber.zip 39197B / BOM.xlsx / PnP.csv / Netlist.json /
// TestPoints.xlsx / Board.pdf / Board.step），Gerber 14 文件 8 层齐全，
// fabcheck exit=0。所以「产物格式」这个闸门是**假阴性**：
// 它本该 PASS，却报「没有读数」，进而把整轮判成 exit 2（没能测量）。
//
// 这是「闸门不许静默」的镜像缺陷：
// 不是「读不到输入却报通过」，而是**读得到输入却报「没读到」**，
// 后果同样严重 —— 一个通过的构建被判成「没能测量」。
import { readFileSync } from 'node:fs';

const src = readFileSync('run-all.ps1', 'utf8');
const lines = src.split('\n');
console.log(`  run-all.ps1: ${lines.length} 行`);

console.log('');
console.log('=== artifactsFormat 的所有出现处 ===');
const hits = [];
for (let i = 0; i < lines.length; i++) {
  if (/artifactsFormat|产物格式/.test(lines[i])) hits.push(i + 1);
}
for (const n of hits) {
  console.log(`  L${n}`);
}
console.log(`  共 ${hits.length} 处`);

console.log('');
console.log('=== 逐处上下文（重点看赋值与判据）===');
for (const n of hits) {
  console.log('');
  console.log(`  ───── L${n} ─────`);
  for (let k = Math.max(1, n - 6); k <= Math.min(lines.length, n + 6); k++) {
    const mark = k === n ? '>>' : '  ';
    console.log(`  ${mark}${String(k).padStart(5)}| ${lines[k - 1].slice(0, 118)}`);
  }
}
