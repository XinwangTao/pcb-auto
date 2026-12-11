// 关键核查：antennaKeepout 判出「天线未悬出」时，流水线**真的失败了吗**？
//
// 为什么这是要害：pipeline3.js 对 overhang<=0 执行
//   errors.push('antennaKeepout: 天线未悬出板边 ...')
// 如果这些 errors **没有**让 _run.json.ok 变 false，那么「检查发现了失败」
// 与「构建带着失败继续交付」就是同一件事 —— 那正是本仓库反复记录的病。
//
// 这是可离线判定的：把 antennaKeepout 的判据结果与同一产物的 _run.json.ok /
// gates.drcPassed 对上，看两者是否一致。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});

const rows = [];
for (const d of dirs) {
  let log;
  try { log = JSON.parse(readFileSync(join(OUT, d, '_log.json'), 'utf8')); } catch { continue; }
  const L = log.entries || [];
  if (!Array.isArray(L)) continue;
  const ev = L.find((e) => e && e.s === 'antennaKeepout');
  if (!ev || !ev.v || ev.v.built !== true) continue;

  const v = ev.v;
  // 这一轮是否被判为「天线有问题」
  const antBad = (v.overhangMil !== null && v.overhangMil !== undefined && v.overhangMil <= 0)
    || (v.intruders || []).length > 0
    || (v.padsInBox || 0) > 0;

  let run = null;
  try { run = JSON.parse(readFileSync(join(OUT, d, '_run.json'), 'utf8')); } catch { /* 无 */ }

  rows.push({
    dir: d,
    antBad,
    overhang: v.overhangMil,
    ok: run ? run.ok : null,
    drcPassed: run && run.gates ? run.gates.drcPassed : null,
    errorsSeen: L.filter((e) => e && e.s === 'errors').length,
  });
}

const N = rows.length;
console.log(`分母：antennaKeepout built===true 的产物 = ${N}（2026-12-07T22:32+08:00 实测，会随 out/ 清理变）`);
console.log('');

const bad = rows.filter((r) => r.antBad);
const good = rows.filter((r) => !r.antBad);
console.log(`  天线判据不通过（overhang<=0 / 有侵入 / 有焊盘）: ${bad.length} / ${N}`);
console.log(`  天线判据通过                                  : ${good.length} / ${N}`);
console.log('');

// 要害：判据不通过的那些，构建有没有失败？
const badOkTrue = bad.filter((r) => r.ok === true);
const badOkFalse = bad.filter((r) => r.ok === false);
const badOkNull = bad.filter((r) => r.ok === null);
console.log('★ 天线判据不通过的产物里，构建结果：');
console.log(`    _run.json.ok === false（正确：该失败就失败）: ${badOkFalse.length} / ${bad.length}`);
console.log(`    _run.json.ok === true （★ 判出问题却报 ok）  : ${badOkTrue.length} / ${bad.length}`);
console.log(`    读不到 ok                                    : ${badOkNull.length} / ${bad.length}`);
console.log('');

if (badOkTrue.length) {
  console.log('★★ 这些产物「天线判据不通过」但 _run.json.ok === true（自相矛盾）：');
  for (const r of badOkTrue) {
    console.log(`    ${r.dir}`);
    console.log(`      overhang=${r.overhang}  ok=${r.ok}  drcPassed=${r.drcPassed}`);
  }
  console.log('');
  console.log('  含义：errors 被 push 了，但没有传到 _run.json.ok。');
  console.log('  这正是「闸门不许静默」那条要抓的形态 —— 检查发现了失败，交付物却写着成功。');
}

// 反向对照：判据通过的，ok 应该是 true
const goodOkFalse = good.filter((r) => r.ok === false);
if (goodOkFalse.length) {
  console.log(`  参考：天线判据通过但构建 ok=false 的有 ${goodOkFalse.length} 个（这些是别的阶段失败，正常）`);
}

// 给出每个设计的「最后一次」判据结果，看当前配置的状态
console.log('');
console.log('每个设计的最后一轮 antennaKeepout 结果（按目录名时间后缀排序）：');
const byDesign = new Map();
for (const d of dirs) {
  const m = d.match(/^(.*)-(\d{8})-(\d{6})$/);
  const name = m ? m[1] : d;
  const ts = m ? m[2] + m[3] : '';
  if (!byDesign.has(name)) byDesign.set(name, []);
  byDesign.get(name).push({ dir: d, ts });
}
const lastMap = new Map();
for (const [name, list] of byDesign) {
  list.sort((a, b) => (a.ts < b.ts ? 1 : -1));
  const last = list[0];
  const hit = rows.find((r) => r.dir === last.dir);
  if (hit) lastMap.set(name, hit);
}
for (const [name, r] of [...lastMap.entries()].sort()) {
  console.log(`  ${name.padEnd(32)} overhang=${String(r.overhang).padStart(6)}  ok=${r.ok}  ${r.antBad ? '★判据不通过' : '通过'}`);
}
