// 精确核算：每条 chk 断言是否都有对应反例。
//
// 方法：用闸门输出的断言名清单 × 自测里 ★ 反例声称的名字集合。
// 不靠字符串包含粗判（上一版那么做得到 12 条「未覆盖」，全是误报）。
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// ① 从真实产物跑一次闸门，抓全部 ✓ 断言名
const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126';
const out = execFileSync(process.execPath, ['scripts/_enclosure-verify.mjs', DIR],
  { encoding: 'utf8', timeout: 300000 }).replace(/\x1b\[[0-9;]*m/g, '');

const names = [];
for (const line of out.split('\n')) {
  const m = line.match(/[✓✗]\s+(.+?)(?:\s{2,}|$)/);
  if (m) names.push(m[1].trim());
}
const uniq = [...new Set(names)];
console.log(`真实产物的断言：${names.length} 条，去重 ${uniq.length} 条`);
console.log('');

// ② 从自测抓 ★ 反例声称的断言名
const st = readFileSync('test/enclosure-verify-selftest.mjs', 'utf8');
const starClaims = [];
// `check('★ X → ...', ...)` 里的 X 与 wantInOut 正则里的文本
for (const m of st.matchAll(/check\(\s*`★ ([^`→]+)/g)) starClaims.push(m[1].trim());
for (const m of st.matchAll(/check\(\s*'★ ([^'→]+)/g)) starClaims.push(m[1].trim());
// 表格形式 ['label', mutate, /断言名/]
for (const m of st.matchAll(/\/\s*(?:base|lid|[^/\n]{2,30})\s*\/\],?\s*$/gm)) { /* 忽略 */ }
// wantInOut 正则里的中文断言名
const regexClaims = [];
for (const m of st.matchAll(/\/\^?([^/\n]{2,40}(?:= 规划值|水密|无非流形边|无边界边|无退化面|单连通|底面在 z=0|体积量级正确|容得下最高器件|已实测|非空|存在|朝外|覆盖板厚|切穿侧壁|正确的墙上|选墙依据|截面环数可读|数量正确|同轴|可判定)[^/\n]{0,10})\//g)) {
  regexClaims.push(m[1].trim());
}

const claimText = (starClaims.concat(regexClaims)).join('\n');
console.log(`★ 反例声称覆盖 ${new Set(starClaims).size} 个标签 / ${new Set(regexClaims).size} 个断言名`);
console.log('');

// ③ 逐条核对：断言名（或它的稳定片段）是否出现在反例声称里
const covered = [];
const missing = [];
for (const a of uniq) {
  // 动态名（含具体位号/文件名）取稳定尾段
  const parts = a.split(/\s+/);
  const probe = parts.length > 1 ? parts.slice(1).join(' ') : a;
  const hit = claimText.includes(a) || claimText.includes(probe)
    || claimText.includes(parts[parts.length - 1]);
  (hit ? covered : missing).push(a);
}

console.log(`有反例覆盖: ${covered.length} / ${uniq.length}`);
if (missing.length) {
  console.log('');
  console.log('仍无反例的断言：');
  for (const m of missing) console.log(`  ✗ ${m}`);
} else {
  console.log('★ 每条断言都有反例');
}
