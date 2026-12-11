// 一次性侦察（非交付物）：对 24 个假阴性目录跑独立校验器 verify-artifacts.js，
// 只用 `<dir>/_design.snapshot.json` 作为设计意图（那是这一轮真正用的设计）。
// 目的：区分「判定层冤枉了它」（独立校验也过）与「fabcheck 只管能不能造，
// 不管电路对不对」（独立校验也挂）。只读。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = 'D:/dsh/ws/pcb-auto';
const R = JSON.parse(fs.readFileSync(path.join(ROOT, 'out/_probe/judgment-recall/replay.json'), 'utf8'));
const out = [];
for (const fn of R.falseNegatives) {
  const dirAbs = path.join(ROOT, 'out', fn.dir);
  const design = path.join(dirAbs, '_design.snapshot.json');
  if (!fs.existsSync(design)) {
    out.push({ dir: fn.dir, error: 'no _design.snapshot.json' });
    continue;
  }
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-artifacts.js'), dirAbs, design], {
    cwd: ROOT, encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024, windowsHide: true,
  });
  const txt = String(r.stdout || '');
  const fails = txt.split(/\r?\n/).filter((l) => l.includes('[FAIL]')).map((l) => l.trim());
  const summary = (txt.match(/结果: .*$/m) || [''])[0];
  out.push({ dir: fn.dir, classId: fn.classId, exit: r.status, summary, fails });
}
fs.writeFileSync(path.join(ROOT, 'out/_probe/judgment-recall/_second-opinion.json'), JSON.stringify(out, null, 2));
for (const o of out) {
  if (o.error) { console.log(`!! ${o.dir} — ${o.error}`); continue; }
  console.log(`\n${o.exit === 0 ? '[独立校验 PASS]' : '[独立校验 FAIL]'} ${o.dir}`);
  console.log(`   ${o.summary}`);
  if (o.fails.length) o.fails.slice(0, 6).forEach((f) => console.log('     ' + f));
}
const pass = out.filter((o) => o.exit === 0).length;
const fail = out.filter((o) => o.exit === 1).length;
const err = out.filter((o) => o.error || (o.exit !== 0 && o.exit !== 1)).length;
console.log(`\n汇总: 独立校验 PASS ${pass} / FAIL ${fail} / 其它 ${err}`);
