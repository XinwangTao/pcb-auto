// 目标第 1 条要求：每条判据都必须有「会红」的反例自测。
// 现在 selftest 有 30 条 ★ 反例 / 63 条断言 —— 算出哪些断言没有反例。
//
// 方法：
//   ① 从 _enclosure-verify.mjs 抽出所有断言名（chk('...') 的第一个参数）
//   ② 从 enclosure-verify-selftest.mjs 抽出所有反例的 label 与它声称覆盖的断言
//   ③ 求差集
import { readFileSync } from 'node:fs';

const verify = readFileSync('scripts/_enclosure-verify.mjs', 'utf8');
const selftest = readFileSync('test/enclosure-verify-selftest.mjs', 'utf8');

// ① 断言名：chk('名字', ...) / chk(`名字`, ...)
const asserts = [];
for (const m of verify.matchAll(/chk\(\s*['"`]([^'"`]+)['"`]/g)) asserts.push(m[1]);
// 动态拼接的（模板串里有 ${}）单独记
const dyn = asserts.filter((a) => a.includes('${'));
const staticAsserts = asserts.filter((a) => !a.includes('${'));
console.log(`断言总数（chk 调用）: ${asserts.length}（其中静态名 ${staticAsserts.length}、含插值 ${dyn.length}）`);
console.log(`去重后静态断言名: ${new Set(staticAsserts).size}`);
console.log('');

// ② 反例：找 selftest 里 negative/chk 注入的代码块
// 策略：抽所有 `label:` 与 `chk(` 里出现的中文/断言名，以及 runBad({...}) 的键
const negLabels = new Set();
for (const m of selftest.matchAll(/label:\s*['"`]([^'"`]+)['"`]/g)) negLabels.add(m[1]);
console.log(`反例 label 数: ${negLabels.size}`);
for (const l of [...negLabels].sort()) console.log(`  · ${l}`);
console.log('');

// ③ 每个断言名是否在 selftest 文本里出现过（粗判：说明至少被反例覆盖或提及）
const text = selftest;
const covered = [];
const uncovered = [];
for (const a of new Set(staticAsserts)) {
  // 断言名可能带插值前缀，取稳定片段
  const probe = a.replace(/^[^\p{L}]+/u, '');
  if (text.includes(probe)) covered.push(a);
  else uncovered.push(a);
}

console.log(`在 selftest 里出现过的断言名: ${covered.length}`);
console.log(`从未出现的断言名: ${uncovered.length}`);
console.log('');
if (uncovered.length) {
  console.log('从未在 selftest 里出现的断言（需要补反例）:');
  for (const a of uncovered) console.log(`  ✗ ${a}`);
}
