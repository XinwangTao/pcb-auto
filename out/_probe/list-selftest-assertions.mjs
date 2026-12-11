// 抽出 selftest 的全部 check(...) 断言名，与 32 项判据对照。
// 用脚本而不是 node -e：内联正则里带引号会被 PowerShell 吃掉（已踩过多次）。
import { readFileSync } from 'node:fs';

const src = readFileSync('test/enclosure-verify-selftest.mjs', 'utf8');

// check('名字', ...) 或 check(`名字`, ...)
const names = [];
const re = /check\(\s*(['"`])([\s\S]*?)\1/g;
let m;
while ((m = re.exec(src)) !== null) names.push(m[2]);

console.log(`selftest 里 check(...) 断言数: ${names.length}`);
console.log('');
names.forEach((n, i) => console.log(`  ${String(i + 1).padStart(2)}. ${n}`));

// 哪些判据名完全没在任何断言里出现
const RUN = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552';
import { spawnSync } from 'node:child_process';
const r = spawnSync(process.execPath, ['scripts/_enclosure-verify.mjs', RUN], { encoding: 'utf8', timeout: 300000 });
const gateNames = [];
for (const line of ((r.stdout || '') + (r.stderr || '')).split('\n')) {
  const mm = line.match(/^\s*[✓✗]\s+(.+?)\s*$/);
  if (mm) gateNames.push(mm[1]);
}
console.log('');
console.log(`闸门判据数: ${gateNames.length}`);
const joined = names.join('\n');
const missing = gateNames.filter((g) => {
  // 断言里必须出现判据名的核心词（去掉括号补充与数字）
  const core = g.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
  const words = core.split(/[\s、，,]+/).filter((w) => w.length >= 2);
  return !words.some((w) => joined.includes(w));
});
console.log(`断言里完全没出现相关词的判据: ${missing.length}`);
for (const x of missing) console.log('  ✗ ' + x);
