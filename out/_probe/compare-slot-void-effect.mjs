// 对照：加了槽孔禁布区（_copperVoids kind=slot）之后，那 4 个槽孔叶子消掉了吗？
import { readFileSync, existsSync } from 'node:fs';

const RUNS = [
  ['基线 233329（无槽禁区）', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329'],
  ['本轮 001024（有槽禁区）', 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-001024'],
];

for (const [tag, dir] of RUNS) {
  console.log('='.repeat(78));
  console.log(tag);
  if (!existsSync(dir + '/_run.json')) { console.log('  无 _run.json'); continue; }
  const rj = JSON.parse(readFileSync(dir + '/_run.json', 'utf8'));
  const g = rj.gates || {};
  console.log(`  drcPassed=${g.drcPassed} leaves=${g.drcLeafCount} total=${g.drcTotalCount}`);
  console.log(`  routeState=${g.routeState} recovered=${g.routeRecovered}`
    + `  耗时=${Math.round((rj.elapsedMs || 0) / 1000)}s`);

  // 槽禁区遥测
  try {
    const lg = JSON.parse(readFileSync(dir + '/_log.json', 'utf8'));
    const ent = lg.entries || [];
    const cv = ent.find((e) => e && e.s === 'copperVoids');
    if (cv && cv.v) {
      console.log(`  copperVoids: declared=${cv.v.declared} built=${cv.v.built} skipped=${cv.v.skipped}`);
      for (const it of (cv.v.list || []).slice(0, 6)) {
        console.log(`    #${it.i} built=${it.built} box=${JSON.stringify(it.box)}`
          + ` keepout=${JSON.stringify(it.keepoutBox)} ownerCheck=${it.ownerCheck || '-'}`
          + (it.err ? ` err=${it.err}` : ''));
      }
    } else {
      console.log('  copperVoids: (无事件)');
    }
    // DRC 叶子明细
    const dl = ent.find((e) => e && e.s === 'drcLeaves');
    if (dl && dl.v) {
      console.log(`  DRC 叶子：n=${dl.v.n}`);
      console.log(`    byType: ${JSON.stringify(dl.v.byType)}`);
      for (const x of (dl.v.sample || []).slice(0, 6)) {
        console.log(`    ${(x.t || '')} | ${(x.ot || '')} @(${x.x},${x.y}) ${x.layer || ''} cur=${x.cur}`);
      }
    }
  } catch (e) { console.log('  _log.json 读取失败:', e.message); }
  console.log('');
}

// fabcheck 对比
import { spawnSync } from 'node:child_process';
console.log('='.repeat(78));
console.log('fabcheck 对比');
for (const [tag, dir] of RUNS) {
  if (!existsSync(dir)) { console.log(`  ${tag}: 目录不存在`); continue; }
  const r = spawnSync(process.execPath, ['scripts/fabcheck.js', dir],
    { encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout || '') + (r.stderr || '');
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    const ids = (j.blockers || []).map ? (j.blockers || []).map((b) => b.id) : Object.keys(j.blockers || {});
    console.log(`  ${tag}`);
    console.log(`    blockerCount=${j.blockerCount} warningCount=${j.warningCount}`);
    console.log(`    blockers: ${JSON.stringify(ids.length ? ids : j.blockerIds)}`);
  } catch { console.log(`  ${tag}: 解析失败`); }
}
