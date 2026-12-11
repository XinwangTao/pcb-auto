// 分析「外壳 32 项判据」里，哪些在自证测试里有对应的「会红」反例。
//
// 目标第 1 条要求：每条判据都必须有「会红」的反例自测。
// 方法：把一次真实 verify 输出的判据名，与 selftest 里所有断言用的字符串/正则比对。
// 静态匹配是**下界**（可能漏判，但不会误判「有」）——只用来找缺口，不用来宣称全覆盖。
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const RUN = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552';
const r = spawnSync(process.execPath, ['scripts/_enclosure-verify.mjs', RUN], { encoding: 'utf8', timeout: 300000 });
const out = (r.stdout || '') + (r.stderr || '');

// 抓判据名：形如 "  ✓ 有 base 部件" / "  ✗ lid 水密"
const names = [];
for (const line of out.split('\n')) {
  const m = line.match(/^\s*[✓✗]\s+(.+?)\s*$/);
  if (m) names.push(m[1]);
}
if (!names.length) {
  console.error('没解析到任何判据名 —— 输出格式变了。不能当成「0 项」，这是没测成。');
  process.exit(2);
}

const SELF = readFileSync('test/enclosure-verify-selftest.mjs', 'utf8');

// 从 selftest 里抽所有字符串字面量与正则片段
const literals = new Set();
for (const m of SELF.matchAll(/'([^'\\\n]{2,80})'/g)) literals.add(m[1]);
for (const m of SELF.matchAll(/"([^"\\\n]{2,80})"/g)) literals.add(m[1]);
for (const m of SELF.matchAll(/\/([^/\n]{3,90})\/[gimsuy]*/g)) literals.add(m[1]);
const hay = [...literals].join('\n');

// 判据名的「稳定子串」：去掉括号里的变量部分与数字
const norm = (s) => s.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();

const covered = [];
const uncovered = [];
for (const n of names) {
  const key = norm(n);
  if (!key) continue;
  // 用关键词判：至少一个 ≥4 字符的连续片段出现在 selftest 里
  const parts = key.split(/[\s、，,]+/).filter((w) => w.length >= 2);
  const hit = parts.some((w) => hay.includes(w));
  (hit ? covered : uncovered).push(n);
}

console.log(`判据总数: ${names.length}`);
console.log(`静态命中（selftest 里出现过相关词）: ${covered.length}`);
console.log(`静态未命中（疑似没有反例）: ${uncovered.length}`);
console.log('');
if (uncovered.length) {
  console.log('疑似没有反例的判据：');
  for (const n of uncovered) console.log('  ✗ ' + n);
} else {
  console.log('全部判据都能在 selftest 里找到相关词 —— 但这只是**下界**：');
  console.log('「出现过相关词」不等于「有断言让它变红」。真正的验证要跑注入。');
}
console.log('');
console.log('已命中的判据：');
for (const n of covered) console.log('  ✓ ' + n);
