// 决定性检验：上一轮我说「176 份 0/0 是 DRC 没测量」。
// 但 pipeline3.js L8605-8626 有一条「假阴性救援」路径：
//   DRC 布尔说 false，verbose 查两次都是 0 违规 ⇒ drcPassed 翻成 true，
//   并写 `drcFalseNegative` 事件（was:false, confirmed:2）。
//
// 如果那些 0/0 + drcPassed=true 的产物有 `drcFalseNegative` 事件，
// 那么 0/0 = **查了两次、确认空树**，不是「没测量」—— 我上一轮的结论就错了。
//
// 判据（三种可能，必须查日志区分，不能靠推断）：
//   A. 有 drcFalseNegative + confirmed=2 → 「已复核的空树」，0/0 是合法结论
//   B. 无该事件 + drcPassed=true       → 0/0 直接来自 boolean check，可疑
//   C. 无该事件 + drcPassed 非 true    → 未测量
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rows = [];
for (const d of readdirSync('out')) {
  if (d.startsWith('_') || d === 'latest') continue;
  const p = join('out', d);
  try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
  const rp = join(p, '_run.json');
  if (!existsSync(rp)) continue;
  let j;
  try { j = JSON.parse(readFileSync(rp, 'utf8')); } catch { continue; }
  const g = j.gates || {};
  if (g.drcLeafCount === undefined && g.drcTotalCount === undefined) continue;
  rows.push({
    d,
    leaves: Number.isFinite(g.drcLeafCount) ? g.drcLeafCount : null,
    total: Number.isFinite(g.drcTotalCount) ? g.drcTotalCount : null,
    drcPassed: g.drcPassed,
  });
}

const zz = rows.filter((r) => r.leaves === 0 && r.total === 0);
console.log(`分母：带 drc 计数的产物 ${rows.length}；其中 0/0 的 ${zz.length} 份`);
console.log('');

const A = [], B = [], C = [];
let noLog = 0;
for (const r of zz) {
  const lp = join('out', r.d, '_log.json');
  if (!existsSync(lp)) { noLog++; continue; }
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { noLog++; continue; }
  const ent = lg.entries || [];
  const fn = ent.find((e) => e && e.s === 'drcFalseNegative');
  const rejected = ent.find((e) => e && e.s === 'drcFalseNegativeRejected');
  r.fn = fn ? fn.v : null;
  r.rejected = rejected ? rejected.v : null;
  // 也找 drcLeafCount 事件（它记录 passed/leaves/total/usable）
  const dl = ent.find((e) => e && e.s === 'drcLeafCount');
  r.dlc = dl ? dl.v : null;

  if (fn && fn.confirmed >= 2) A.push(r);
  else if (r.drcPassed === true) B.push(r);
  else C.push(r);
}

const pad = (s, n) => String(s === null || s === undefined ? '-' : s).padEnd(n);
console.log(`  A. 有 drcFalseNegative 且 confirmed=2（**已复核两次的空树**）：${A.length}`);
console.log(`  B. 无该事件但 drcPassed=true（0/0 直接来自 boolean）：     ${B.length}`);
console.log(`  C. drcPassed 非 true（未测量）：                          ${C.length}`);
console.log(`  （另有 ${noLog} 份读不到 _log.json）`);
console.log('');

if (A.length) {
  console.log('A 组样本（这些是「查了两次、都空」—— 0/0 在它们身上是**合法结论**）：');
  for (const r of A.slice(0, 8)) {
    console.log(`  ${r.d.slice(0, 46).padEnd(48)} fn=${JSON.stringify(r.fn).slice(0, 110)}`);
  }
  console.log('');
}
if (B.length) {
  console.log('B 组样本（可疑：0/0 但没有复核记录）：');
  for (const r of B.slice(0, 10)) {
    console.log(`  ${r.d.slice(0, 46).padEnd(48)} drcLeafCount事件=${JSON.stringify(r.dlc).slice(0, 100)}`);
  }
  console.log('');
}
if (C.length) {
  console.log('C 组样本（drcPassed 非 true）：');
  for (const r of C.slice(0, 8)) console.log(`  ${r.d.slice(0, 46).padEnd(48)} drcPassed=${r.drcPassed}`);
  console.log('');
}

console.log('='.repeat(80));
if (A.length > 0) {
  console.log(`结论：0/0 里至少 ${A.length} 份是「**已复核两次的空树**」，`);
  console.log('  即 pipeline3 的假阴性救援路径生效并留了痕。');
  console.log('  我上一轮「176 份 0/0 都是没测量」的说法**需要修正**。');
} else {
  console.log('结论：没有一份 0/0 带有 drcFalseNegative 记录 —— 假阴性救援没有生效，');
  console.log('  所以 0/0 不能解释成「复核过的空树」。上一轮的结论站得住。');
}
