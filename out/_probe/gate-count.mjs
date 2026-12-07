// 查明「闸门条数」这个数的三个来源为何不一致：
//   · scripts/run-gates.mjs 的清单
//   · package.json 的 scripts.test
//   · README 里写的数
// 一个数有三个来源，必然漂移 —— 这正是 AGENTS.md「文件数别记」那条禁令的由来。
import { readFileSync } from 'node:fs';

const src = readFileSync('scripts/run-gates.mjs', 'utf8');

// 清单可能是数组字面量，也可能是拼接出来的。都试着数一遍。
const arr = src.match(/const\s+GATES\s*=\s*\[([\s\S]*?)\n\]/);
if (arr) {
  const items = arr[1].split('\n').filter((l) => /^\s*['"]/.test(l));
  console.log(`  run-gates.mjs 的 GATES 数组：${items.length} 条`);
  for (const l of items.slice(0, 60)) console.log('    ' + l.trim());
} else {
  console.log('  没找到 `const GATES = [...]` 字面量，清单可能是动态拼的');
}

// README 里所有「N 道闸门」「N 项闸门」这类说法
const readme = readFileSync('README.md', 'utf8');
const hits = [...readme.matchAll(/(\d+)\s*(?:道|项|个)\s*闸门/g)];
console.log(`\n  README.md 里「N 道闸门」出现 ${hits.length} 处：`);
for (const h of hits) {
  const line = readme.slice(0, h.index).split(/\r?\n/).length;
  console.log(`    L${line}: ${h[0]}`);
}

// package.json 的 scripts.test
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
console.log(`\n  package.json scripts.test = ${JSON.stringify(pkg.scripts?.test)}`);
console.log(`  scripts 段总数 = ${Object.keys(pkg.scripts || {}).length}`);

// numbers-consistency 期望的数是哪来的
const nc = readFileSync('test/numbers-consistency.mjs', 'utf8');
const m = nc.match(/闸门条数[\s\S]{0,1200}?\}\)/);
if (m) {
  console.log('\n  numbers-consistency 的「闸门条数」检查：');
  console.log(m[0].split('\n').slice(0, 26).map((l) => '    ' + l.trim()).join('\n'));
}
