// 分析 docs/FAILURES.md 里失效的内容锚点：那段代码现在还在 pipeline3.js 里吗？
//
// 判据完全照抄 test/doc-refs.mjs（不要另立一套）：
//   · 引用格式 `path:123 "锚点文字"`，锚点在**双引号**里
//   · 命中条件 normLine(当前行).includes(normLine(锚点))
//   · 锚点只跟行号列表里的第一个数比
//
// 每处失效只有两种处置，**必须分开**：
//   (a) 代码还在，只是行号漂了      → 把行号改成它现在的位置
//   (b) 代码被删/被改写/多处出现    → 文档在陈述一个不存在的事实，要改文字
// 把 (b) 当 (a) 硬改行号，会把引用指到碰巧含相似字串的地方，
// 闸门变绿而文档更假 —— 比红着更糟。
//
// 用法: node out/_probe/analyze-doc-refs.mjs [--json]
import { readFileSync } from 'node:fs';

const DOC = 'docs/FAILURES.md';
const SRC = 'scripts/pipeline3.js';

const normLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

const REF_RE = new RegExp(
  String.raw`([\p{L}\p{N}_][\p{L}\p{N}_./\\-]*(?:\.m?js|\.mjs|\.ps1|\.py|\.json|\.md))`
  + String.raw`:\s*(\d+(?:\s*[-–,]\s*\d+)*)`
  + String.raw`(?:\s+"([^"\n]{1,120})")?`,
  'gu',
);

const docText = readFileSync(DOC, 'utf8');
const srcLines = readFileSync(SRC, 'utf8').split(/\r?\n/);
const srcNorm = srcLines.map(normLine);

// 文档行号（在同一行内定位，便于报告）
const docLines = docText.split(/\r?\n/);

const refs = [];
let m;
REF_RE.lastIndex = 0;
while ((m = REF_RE.exec(docText))) {
  const [whole, path, spec, anchor] = m;
  if (!/pipeline3\.(js|mjs)$/.test(path)) continue;
  // 这条匹配在文档的哪一行
  const upto = docText.slice(0, m.index);
  const docLine = upto.split(/\r?\n/).length;
  // 行号列表里第一个数
  const first = Number(String(spec).split(',')[0].split(/[-–]/)[0].trim());
  if (!Number.isFinite(first)) continue;
  refs.push({ whole, path, spec, anchor: anchor || null, first, docLine });
}

console.log(`  doc-refs.mjs 口径下解析出 ${refs.length} 处 pipeline3.js 引用`);
const anchored = refs.filter((r) => r.anchor);
console.log(`  其中带内容锚点 ${anchored.length} 处`);

const failures = [];
let okCount = 0;
let noAnchor = 0;
for (const r of refs) {
  if (!r.anchor) { noAnchor++; continue; }
  const cur = srcNorm[r.first - 1] || '';
  if (cur.includes(normLine(r.anchor))) { okCount++; continue; }
  failures.push(r);
}

console.log(`  锚点命中 ${okCount} 处 / 失效 ${failures.length} 处 / 无锚点 ${noAnchor} 处`);

const auto = [];
const manual = [];
for (const f of failures) {
  const p = normLine(f.anchor);
  const all = [];
  for (let i = 0; i < srcNorm.length; i++) {
    if (srcNorm[i].includes(p)) all.push(i + 1);
  }
  if (all.length === 1) auto.push({ ...f, to: all[0] });
  else manual.push({ ...f, cands: all });
}

console.log(`\n  (a) 可自动改行号（锚点在源文件里唯一位置）：${auto.length} 处`);
for (const a of auto) {
  console.log(`    文档 L${a.docLine}  ${a.first} → ${a.to}`);
  console.log(`      "${a.anchor.slice(0, 78)}"`);
  console.log(`      现在 L${a.first}: ${(srcNorm[a.first - 1] || '(空)').slice(0, 78)}`);
}

console.log(`\n  (b) 需人工（代码已不在 / 多处出现）：${manual.length} 处`);
for (const g of manual) {
  const tag = g.cands.length === 0 ? '代码里已找不到这段' : `源文件里出现 ${g.cands.length} 次（${g.cands.slice(0, 5).join(',')}）`;
  console.log(`    文档 L${g.docLine}  L${g.first}  ${tag}`);
  console.log(`      "${g.anchor.slice(0, 78)}"`);
  console.log(`      现在 L${g.first}: ${(srcNorm[g.first - 1] || '(空)').slice(0, 78)}`);
}

if (process.argv.includes('--json')) {
  console.log('\nJSON=' + JSON.stringify({ auto, manual }, null, 2));
}
