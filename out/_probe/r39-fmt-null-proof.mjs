// 精确确认 artifactsFormat = null 的根因。
//
// 假设：
//   $script:LastFmtBad 只在**失败分支**（ok=false，L1347）里被初始化为 $false。
//   成功分支（L1364 起）直接读 L1370 `$fmtBad = $script:LastFmtBad`，
//   但从未初始化它 ⇒ $fmtBad = $null ⇒ $bestFmtBad = $null ⇒ $gFmt = $null
//   ⇒ gates.artifactsFormat = $null ⇒ 被判成「没能测量」⇒ exit 2。
//
// 证据要求：
//   ① fix-artifacts 的调用点是否只在失败分支内
//   ② LastFmtBad 的 $false 初始化是否只在失败分支内
//   ③ 成功构建的日志里有没有 fix-artifacts 的任何输出
import { existsSync, readFileSync } from 'node:fs';

const src = readFileSync('run-all.ps1', 'utf8');
const lines = src.split('\n');

console.log('=== ① fix-artifacts.js 的调用点 ===');
const fixCalls = [];
for (let i = 0; i < lines.length; i++) {
  if (/fix-artifacts\.js/.test(lines[i]) && !/^\s*#/.test(lines[i])) fixCalls.push(i + 1);
}
for (const n of fixCalls) console.log(`  L${n}`);
console.log(`  共 ${fixCalls.length} 处`);

console.log('');
console.log('=== ② LastFmtBad 的 $false 初始化点 ===');
const init = [];
for (let i = 0; i < lines.length; i++) {
  if (/LastFmtBad\s*=\s*\$false/.test(lines[i])) init.push(i + 1);
}
for (const n of init) console.log(`  L${n}`);
console.log(`  共 ${init.length} 处`);

// 判断这两个点是否在同一个 if 块内（即失败分支）
function enclosingIf(lineNo) {
  // 向上找最近的一个「更浅缩进」的 if
  const target = lines[lineNo - 1];
  const indent = target.length - target.trimStart().length;
  for (let k = lineNo - 1; k >= 1; k--) {
    const t = lines[k - 1];
    if (!t.trim()) continue;
    const ind = t.length - t.trimStart().length;
    if (ind >= indent) continue;
    if (/^\s*(if|elseif|else)\b/.test(t)) return { line: k, text: t.trim() };
  }
  return null;
}

console.log('');
console.log('=== ③ 调用点所处的 if 条件 ===');
for (const n of [...fixCalls, ...init]) {
  const e = enclosingIf(n);
  console.log(`  L${n}  ← 外层 ${e ? `L${e.line}: ${e.text.slice(0, 88)}` : '（无 if，顶层）'}`);
}

console.log('');
console.log('=== ④ 成功分支的起点 ===');
let okBranch = null;
for (let i = 0; i < lines.length; i++) {
  if (/流水线自述通过，开始独立校验/.test(lines[i])) { okBranch = i + 1; break; }
}
console.log(`  「流水线自述通过」在 L${okBranch}`);

console.log('');
console.log('=== ⑤ $fmtBad = $script:LastFmtBad 的读取点 ===');
for (let i = 0; i < lines.length; i++) {
  if (/\$fmtBad\s*=\s*\$script:LastFmtBad/.test(lines[i])) console.log(`  L${i + 1}`);
}

console.log('');
console.log('=== 判断 ===');
const readLine = (() => {
  for (let i = 0; i < lines.length; i++) if (/\$fmtBad\s*=\s*\$script:LastFmtBad/.test(lines[i])) return i + 1;
  return null;
})();
const lastFixCall = fixCalls.length ? Math.max(...fixCalls) : null;
const lastInit = init.length ? Math.max(...init) : null;

console.log(`  读取点 L${readLine}，在此之前最后一次 fix-artifacts 调用 L${lastFixCall}，最后一次初始化 L${lastInit}`);
if (lastFixCall !== null && readLine !== null && lastFixCall > readLine) {
  console.log('  ✗ fix-artifacts 的调用在读取点**之后** —— 成功分支读到的是未初始化的值');
} else if (lastFixCall !== null && readLine !== null && lastFixCall < readLine) {
  console.log('  ✓ fix-artifacts 在读取点之前调用过');
}
if (lastInit !== null && readLine !== null && lastInit > readLine) {
  console.log(`  ✗ 初始化 L${lastInit} 在读取点 L${readLine} **之后** —— 成功分支读到 $null`);
} else if (lastInit !== null && readLine !== null) {
  console.log(`  初始化 L${lastInit} 在读取点 L${readLine} 之前`);
}
