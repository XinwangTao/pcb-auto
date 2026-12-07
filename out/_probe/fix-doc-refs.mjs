// 修 docs/FAILURES.md 里失效的内容锚点行号 —— 按**精确偏移**改，不整行替换。
//
// 为什么按偏移：一行里可能有多个引用（例如 `pipeline3.js:8069 "..."; fabcheck.js:445-448`），
// 整行替换或全局 replace 会连带改到别人。偏移替换是唯一不会误伤的方式。
//
// 为什么不去「加一个常数偏移」：本仓库自己实测过漂移量不是常数。
// 这里的做法是**按锚点文字在源文件里定位**，漂移多少都不影响。
//
// 幂等：每个引用只改一次；改完立刻重跑 doc-refs 验证。
//
// 用法:
//   node out/_probe/fix-doc-refs.mjs            # 只报告
//   node out/_probe/fix-doc-refs.mjs --write    # 写回
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';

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
const srcNorm = readFileSync(SRC, 'utf8').split(/\r?\n/).map(normLine);

const edits = [];
let m;
REF_RE.lastIndex = 0;
while ((m = REF_RE.exec(docText))) {
  const [whole, path, spec, anchor] = m;
  if (!/pipeline3\.(js|mjs)$/.test(path)) continue;
  if (!anchor) continue;                       // 无锚点的不动

  const a = normLine(anchor);
  const first = Number(String(spec).split(',')[0].split(/[-–]/)[0].trim());
  if (!Number.isFinite(first)) continue;
  if ((srcNorm[first - 1] || '').includes(a)) continue;   // 没失效

  // 锚点在源文件里的所有位置
  const cands = [];
  for (let i = 0; i < srcNorm.length; i++) if (srcNorm[i].includes(a)) cands.push(i + 1);
  if (!cands.length) {
    console.log(`  ✗ 跳过（源文件已找不到这段）: "${anchor.slice(0, 70)}"`);
    continue;
  }
  if (cands.length > 1) {
    // 多处出现：取**第一处**，但必须留痕，不能装作唯一
    console.log(`  ⚠ "${anchor.slice(0, 60)}" 在源文件出现 ${cands.length} 次（${cands.join(',')}）→ 取 ${cands[0]}，需人工复核是否该指其中某处`);
  }
  const to = cands[0];

  // 定位 `spec` 这个数字 token 在文档中的精确偏移
  // whole = path + ':' + spec (+ 可选 "anchor")，行号 token 紧跟在 path: 之后
  const specOffset = m.index + whole.indexOf(spec, path.length);
  // spec 可能形如 `6759` 或 `6759-6800` 或 `6759,6802`：只改第一个数
  const leadWs = spec.match(/^\s*/)[0].length;
  const numText = spec.trim().split(/[,\-–]/)[0].trim();
  const numOffset = specOffset + leadWs;

  edits.push({ numOffset, numLen: numText.length, from: Number(numText), to, anchor: a.slice(0, 60) });
}

console.log(`\n  共 ${edits.length} 处要改`);
for (const e of edits) console.log(`    @${e.numOffset}  ${e.from} → ${e.to}   "${e.anchor}"`);

if (!process.argv.includes('--write')) {
  console.log('\n  （未写盘，加 --write）');
  process.exit(0);
}

// 从后往前替换，偏移才不会被前面的改动影响
const sorted = [...edits].sort((x, y) => y.numOffset - x.numOffset);
let out = docText;
let changed = 0;
for (const e of sorted) {
  const cur = out.slice(e.numOffset, e.numOffset + e.numLen);
  if (cur !== String(e.from)) {
    console.log(`  ✗ 偏移漂移，跳过 @${e.numOffset}（期望 "${e.from}"，实得 "${cur}"）`);
    continue;
  }
  out = out.slice(0, e.numOffset) + String(e.to) + out.slice(e.numOffset + e.numLen);
  changed++;
}

copyFileSync(DOC, 'out/_probe/FAILURES.before-fixrefs.md');
writeFileSync(DOC, out, 'utf8');
console.log(`\n  ✓ 已改 ${changed} 处，写入 ${DOC}`);
console.log('  备份: out/_probe/FAILURES.before-fixrefs.md');
