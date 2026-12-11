// 对每处 doc-refs 失败，查锚点文本是否仍在 pipeline3.js 里（只是行号偏移），
// 还是代码已被删除/改写（需要改用稳定锚点或删掉引用）。
import { readFileSync } from 'node:fs';

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

const src = readFileSync('scripts/pipeline3.js', 'utf8').replace(/\r\n/g, '\n').split('\n');
const srcNorm = src.map(norm);

// 从 doc-refs 输出里取失败项
import { execFileSync } from 'node:child_process';
let out = '';
try {
  out = execFileSync(process.execPath, ['test/doc-refs.mjs'], { encoding: 'utf8', timeout: 600000 });
} catch (e) {
  out = (e.stdout || '') + (e.stderr || '');
}
const ansi = /\x1b\[[0-9;]*m/g;
out = out.replace(ansi, '');

const fails = [];
for (const line of out.split('\n')) {
  const m = line.match(/✗\s+(\S+)\s+→\s+(\S+?):(\d+)\s+锚点「(.+?)」/);
  if (m) fails.push({ doc: m[1], file: m[2], line: Number(m[3]), anchor: m[4] });
}

console.log(`解析到失败项：${fails.length}\n`);
console.log('='.repeat(92));

let movable = 0, gone = 0;
const plan = [];
for (const f of fails) {
  const want = norm(f.anchor);
  const hits = [];
  for (let i = 0; i < srcNorm.length; i++) {
    if (srcNorm[i].includes(want)) hits.push(i + 1);
  }
  if (hits.length === 0) {
    gone++;
    console.log(`✗ ${f.file}:${f.line}  「${f.anchor}」`);
    console.log(`    锚点在 ${f.file} 里**完全找不到** —— 代码被删/改写，需要换锚点或删引用`);
  } else if (hits.includes(f.line)) {
    console.log(`? ${f.file}:${f.line}  「${f.anchor}」`);
    console.log(`    行号是对的但闸门说不对？可能是多行/空白差异`);
  } else {
    movable++;
    console.log(`↔ ${f.file}:${f.line} → ${hits.join(', ')}  「${f.anchor}」`);
    console.log(`    锚点仍在（${hits.length} 处），行号偏移 ${f.line} → ${hits[0]}`
      + (hits.length > 1 ? `  ⚠ 多处命中，选哪个要人工定` : ''));
    if (hits.length === 1) plan.push({ ...f, newLine: hits[0] });
  }
  console.log('');
}

console.log('='.repeat(92));
console.log(`  可机械修正（唯一命中）: ${plan.length}`);
console.log(`  锚点已消失（需人工）  : ${gone}`);
console.log(`  合计: ${fails.length}`);

// 输出可自动修的映射
if (plan.length) {
  console.log('\n可机械修正的映射：');
  for (const p of plan) console.log(`  ${p.file}:${p.line} -> ${p.newLine}   「${p.anchor}」`);
}
import { writeFileSync } from 'node:fs';
writeFileSync('out/_probe/docrefs-plan.json', JSON.stringify(plan, null, 2));
