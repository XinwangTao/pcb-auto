// 检查 curW 与 HALF 是否在同一作用域（用括号计数，正确处理字符串/注释/正则）。
import { readFileSync } from 'node:fs';

const src = readFileSync('scripts/pipeline3.js', 'utf8');
const lines = src.split('\n');

// 逐字符扫描，跳过字符串/模板/注释/正则，统计花括号深度
function depths(lines) {
  const out = new Array(lines.length).fill(0);
  let depth = 0;
  let inBlockComment = false;
  for (let i = 0; i < lines.length; i++) {
    out[i] = depth;
    const s = lines[i];
    let j = 0;
    let inS = null; // ' " `
    while (j < s.length) {
      const c = s[j];
      const n = s[j + 1];
      if (inBlockComment) {
        if (c === '*' && n === '/') { inBlockComment = false; j += 2; continue; }
        j++; continue;
      }
      if (inS) {
        if (c === '\\') { j += 2; continue; }
        if (c === inS) inS = null;
        j++; continue;
      }
      if (c === '/' && n === '/') break;           // 行注释
      if (c === '/' && n === '*') { inBlockComment = true; j += 2; continue; }
      if (c === "'" || c === '"' || c === '`') { inS = c; j++; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      j++;
    }
  }
  return out;
}

const d = depths(lines);

function findLine(re) {
  for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return i + 1;
  return null;
}

const wLine = findLine(/const curW = Number\(tl\.getState_LineWidth/);
const hLine = findLine(/const HALF = halfKnowable \? curW \/ 2 : 3\.25;/);

console.log(`  curW 定义   : L${wLine}  (深度 ${d[wLine - 1]})`);
console.log(`  HALF 使用   : L${hLine}  (深度 ${d[hLine - 1]})`);
console.log('');

// 找两者之间是否有「闭合到更浅」的边界（说明 curW 已出作用域）
const wDepth = d[wLine - 1];
let escaped = null;
for (let k = wLine; k < hLine; k++) {
  if (d[k] < wDepth) { escaped = k + 1; break; }
}
if (escaped) {
  console.log(`  ✗ curW 在 L${escaped} 出作用域（深度降到 ${d[escaped - 1]} < ${wDepth}）`);
  console.log('    ⇒ HALF 那里引用 curW 会 ReferenceError');
  process.exit(1);
}
console.log(`  ✓ curW 在 HALF 处仍在作用域内（中间没有闭合到深度 < ${wDepth}）`);

// 也确认 HALF 与 NEED 同深度
const nLine = findLine(/const NEED = NEED_CLEAR \+ HALF \+ 1\.0;/);
console.log(`  NEED 使用   : L${nLine}  (深度 ${d[nLine - 1]})`);
if (d[nLine - 1] !== d[hLine - 1]) {
  console.log('  ✗ HALF 与 NEED 深度不同 —— 结构异常');
  process.exit(1);
}
console.log('  ✓ HALF 与 NEED 同深度');
