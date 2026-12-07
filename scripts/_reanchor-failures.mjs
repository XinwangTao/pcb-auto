#!/usr/bin/env node
// 重锚工具：把 docs/FAILURES.md 里对 scripts/pipeline3.js 的行号引用，按**内容**搬到当前位置。
//
// 为什么需要它：pipeline3.js 会被并发修改（本机有 lceda-promo / motor-showcase 跑同一仓库），
// 每次改动都让 docs/FAILURES.md 的行号锚点漂移，doc-anchors / doc-refs 转红。
// 手工修一次可以，但要修很多次就必须有工具 —— 而且必须是**按内容**而非按偏移。
//
// 为什么不用「加常数偏移」：本仓库自己实测过漂移量不是常数
// （docs/FAILURES.md 里记着 stitchErr +497、patchNoGeo +582），
// 加偏移会把对的引用也改错，而且改错后仍然「指向非空行」，闸门看不出来。
//
// 判据与修法：
//   1. 每个受保护符号，至少有一处引用指向「含该符号的行」。
//      不满足时：找到文档里讨论该符号的那一行，把它的引用改成该符号的当前行号。
//   2. 引用端点落在空行 ⇒ doc-refs 会红。挪到最近的非空行。
//   （范围 a-b：a 向下找非空、b 向上找非空，保证范围不塌陷也不膨胀太多。）
//
// 用法：
//   node scripts/_reanchor-failures.mjs            # 只报告，不写
//   node scripts/_reanchor-failures.mjs --write    # 写回，并打印新的 ANCHOR-BASE 建议
//
// 写回之后**必须**再跑：node test/doc-anchors.mjs && node test/doc-refs.mjs
// 两者都绿了，才把 ANCHOR-BASE 更新成当前哈希。顺序反了等于改量具让闸门变绿。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DOC = path.join(ROOT, 'docs', 'FAILURES.md');
const SRC = path.join(ROOT, 'scripts', 'pipeline3.js');
const WRITE = process.argv.includes('--write');

// 与 test/doc-anchors.mjs 的 SYMBOLS 保持同一份清单 —— 那边新增符号时这里也要加。
const SYMBOLS = [
  'clearanceRound', 'clearanceReverted', 'clearanceRevertViaRestoreFail',
  'clearanceRevertViaUnverified', 'viaRestoreDiag',
  'stitchErr', 'stitchRound',
  'patchNoGeo', 'patchNoNet', 'patchNoObj', 'patchTooFar', 'patchIslandPair',
  'patchCrossLayerNoObj', 'patchedCrossLayer',
  'coverage', 'connErrs', 'skipNoAnchor',
  'createPolygon', 'outlineFit', 'PAD_OFFBOARD_TOL',
  'MAX_ROUTE_ITERS', 'routeIter', 'variants',
  'NO_WIRES', 'antennaKeepout',
  '显式摆放',
];

let doc, src;
try { doc = fs.readFileSync(DOC, 'utf8'); } catch (e) { console.error('读不到 docs/FAILURES.md: ' + e.message); process.exit(2); }
try { src = fs.readFileSync(SRC, 'utf8'); } catch (e) { console.error('读不到 scripts/pipeline3.js: ' + e.message); process.exit(2); }

const srcLines = src.split('\n');
const N = srcLines.length;
const docLines = doc.split('\n');

const isBlank = (n) => !(n >= 1 && n <= N) || srcLines[n - 1].trim() === '';

function symLines(sym) {
  const out = [];
  for (let i = 0; i < N; i++) if (srcLines[i].includes(sym)) out.push(i + 1);
  return out;
}

function nudgeDown(n, max = 6) {
  for (let d = 0; d < max; d++) if (!isBlank(n + d)) return n + d;
  return n;
}
function nudgeUp(n, max = 6) {
  for (let d = 0; d < max; d++) if (!isBlank(n - d)) return n - d;
  return n;
}

// 引用形态：`scripts/pipeline3.js:12,34-56` 或裸写 `pipeline3.js:12`
const REF = /(scripts\/pipeline3\.js[：:]|(?<!scripts\/)pipeline3\.js[：:])([\d,\-]+)/g;

function parseToks(str) {
  return str.split(',').map((raw) => {
    const t = raw.trim();
    const m = t.match(/^(\d+)-(\d+)$/);
    if (m) return { kind: 'range', a: +m[1], b: +m[2] };
    if (/^\d+$/.test(t)) return { kind: 'one', a: +t };
    return null;
  }).filter(Boolean);
}
const renderToks = (toks) => toks.map((t) => (t.kind === 'range'
  ? (t.a === t.b ? String(t.a) : `${t.a}-${t.b}`) : String(t.a))).join(',');

// ---------- 统计当前覆盖 ----------
function covered() {
  const s = new Set();
  for (const line of docLines) {
    let m;
    REF.lastIndex = 0;
    while ((m = REF.exec(line))) {
      for (const t of parseToks(m[2])) {
        if (t.kind === 'one') s.add(t.a);
        else for (let x = Math.min(t.a, t.b); x <= Math.max(t.a, t.b); x++) s.add(x);
      }
    }
  }
  return s;
}

const cov0 = covered();
const uncovered = SYMBOLS.filter((sym) => !symLines(sym).some((n) => cov0.has(n)));
console.log(`受保护符号 ${SYMBOLS.length} 个；当前未覆盖 ${uncovered.length} 个${uncovered.length ? '：' + uncovered.join(', ') : ''}`);

const changes = [];

// ---------- 1. 未覆盖符号：把讨论它的那一行的引用补/改成当前行号 ----------
for (const sym of uncovered) {
  const cur = symLines(sym)[0];
  if (!cur) { console.log(`  ! ${sym} 在源码里不存在，跳过`); continue; }
  // 找文档里既提到该符号、又带引用的行
  let idx = -1;
  for (let i = 0; i < docLines.length; i++) {
    if (docLines[i].includes(sym) && /pipeline3\.js[：:]/.test(docLines[i])) { idx = i; break; }
  }
  if (idx < 0) {
    // 退而求其次：提到该符号的任何行（不含引用），在行尾追加一条引用
    for (let i = 0; i < docLines.length; i++) {
      if (docLines[i].includes(sym) && !docLines[i].startsWith('grep') && !docLines[i].includes('Select-String')) { idx = i; break; }
    }
    if (idx < 0) { console.log(`  ! ${sym} 文档里没提到，跳过（需人工）`); continue; }
    const before = docLines[idx];
    docLines[idx] = before.trimEnd() + `（\`scripts/pipeline3.js:${cur}\`）`;
    changes.push({ line: idx + 1, kind: 'append', sym, from: '(无引用)', to: String(cur) });
    continue;
  }
  const before = docLines[idx];
  REF.lastIndex = 0;
  const all = [...before.matchAll(REF)];
  const last = all[all.length - 1];
  const toks = parseToks(last[2]);
  if (!toks.some((t) => t.kind === 'one' && t.a === cur)) {
    toks.push({ kind: 'one', a: cur });
    toks.sort((x, y) => x.a - y.a);
    docLines[idx] = before.slice(0, last.index) + last[1] + renderToks(toks) + before.slice(last.index + last[0].length);
    changes.push({ line: idx + 1, kind: 'addsym', sym, from: last[2], to: renderToks(toks) });
  }
}

// ---------- 2. 端点落在空行：挪到最近非空 ----------
for (let i = 0; i < docLines.length; i++) {
  const before = docLines[i];
  if (!/pipeline3\.js[：:]/.test(before)) continue;
  let touched = false;
  const after = before.replace(REF, (full, prefix, tokstr) => {
    const toks = parseToks(tokstr);
    const fixed = toks.map((t) => {
      if (t.kind === 'one') {
        const na = nudgeDown(t.a);
        if (na !== t.a) touched = true;
        return { kind: 'one', a: na };
      }
      const na = nudgeDown(t.a);
      const nb = nudgeUp(t.b);
      if (na !== t.a || nb !== t.b) touched = true;
      return { kind: 'range', a: Math.min(na, nb), b: Math.max(na, nb) };
    });
    return prefix + renderToks(fixed);
  });
  if (touched) {
    changes.push({ line: i + 1, kind: 'nudge', sym: '-', from: before.slice(0, 60) + '…', to: after.slice(0, 60) + '…' });
    docLines[i] = after;
  }
}

// ---------- 3. 复算覆盖，给出结论 ----------
const cov1 = covered();
const stillBad = SYMBOLS.filter((sym) => !symLines(sym).some((n) => cov1.has(n)));

console.log(`\n共 ${changes.length} 处改动：`);
for (const c of changes) console.log(`  L${c.line} [${c.kind}] ${c.sym}  ${c.from} -> ${c.to}`);
if (stillBad.length) console.log(`\n★ 仍有未覆盖符号（需人工）：${stillBad.join(', ')}`);

const curSha = crypto.createHash('sha256').update(src, 'utf8').digest('hex').slice(0, 12).toUpperCase();
console.log(`\n当前 pipeline3.js sha256_12 = ${curSha}`);

if (!WRITE) { console.log('\n[dry-run] 加 --write 才会写回。'); process.exit(stillBad.length ? 1 : 0); }

fs.writeFileSync(DOC, docLines.join('\n'), 'utf8');
console.log(`\n已写回 ${path.relative(ROOT, DOC)}`);
console.log('下一步（顺序不能反）：');
console.log('  1) node test/doc-anchors.mjs && node test/doc-refs.mjs   # 两者都绿');
console.log(`  2) 把 docs/FAILURES.md 的 ANCHOR-BASE 改成 sha256_12=${curSha}`);
process.exit(stillBad.length ? 1 : 0);
