// 确认 pipeline3.js 里我的两处改动都还在，并检查是否有他人改动混入。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const src = readFileSync('scripts/pipeline3.js', 'utf8');
const sha = createHash('sha256').update(src).digest('hex').slice(0, 12);
console.log(`  当前 sha256_12: ${sha}`);
console.log(`  行数: ${src.split('\n').length}`);
console.log('');

const CHECKS = [
  ['§9.24 src: line', "src: 'line'"],
  ['§9.24 src: via', "src: 'via'"],
  ['§9.24 src: pad-bbox', "src: 'pad-bbox'"],
  ['§9.24 src: poly-unparsed', "src: 'poly-unparsed'"],
  ['§9.24 unlabeled 默认值', "|| 'unlabeled'"],
  ['§9.24 contour 已清除', "|| 'contour'"],
  ['§9.29 按格式选步长', 'const step = hasCmd ? 3 : 2;'],
  ['§9.29 新遍历', 'for (let i = 0; i + 1 < vidx.length; i += step)'],
  ['§9.29 旧写法已清除', 'for (let i = 0; i < vidx.length - 1; i++) {'],
];
for (const [name, pat] of CHECKS) {
  const n = src.split(pat).length - 1;
  const expectGone = name.includes('已清除');
  const ok = expectGone ? n === 0 : n >= 1;
  console.log(`  ${ok ? '✓' : '✗'} ${name.padEnd(28)} 出现 ${n} 次`);
}

// 代码行（非注释）里检查 —— 注释里引用旧写法是正当的
const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const codeContour = code.split("|| 'contour'").length - 1;
console.log(`\n  代码行里的 contour 默认值: ${codeContour} 处（应为 0）`);

console.log('\n=== git: pipeline3.js 的改动统计 ===');
try {
  const out = execSync('git diff --numstat scripts/pipeline3.js', { encoding: 'utf8' });
  console.log('  (工作区 vs HEAD) ' + out.trim());
  const staged = execSync('git diff --cached --numstat scripts/pipeline3.js', { encoding: 'utf8' });
  console.log('  (暂存 vs HEAD) ' + (staged.trim() || '无'));
} catch (e) {
  console.log('  git 读不到: ' + e.message.slice(0, 60));
}

// HEAD 版本的 sha
try {
  const headSrc = execSync('git show HEAD:scripts/pipeline3.js', { encoding: 'utf8' });
  const headSha = createHash('sha256').update(headSrc).digest('hex').slice(0, 12);
  console.log(`\n  HEAD 的 sha256_12: ${headSha}`);
  console.log(`  HEAD 行数: ${headSrc.split('\n').length}`);
} catch (e) {
  console.log('  读 HEAD 失败');
}
