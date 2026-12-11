// 修复后对照：Slot Region 叶子归零了吗？
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const RUNS = [
  ['修复前 233329', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329'],
  ['修复前 001024（带槽禁区）', 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-001024'],
  ['修复后 003234', 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-003234'],
];

for (const [tag, dir] of RUNS) {
  console.log('='.repeat(80));
  console.log(tag);
  if (!existsSync(dir)) { console.log('  目录不存在'); continue; }
  const rj = JSON.parse(readFileSync(dir + '/_run.json', 'utf8'));
  const g = rj.gates || {};
  console.log(`  drcPassed=${g.drcPassed} leaves=${g.drcLeafCount} total=${g.drcTotalCount}`
    + `  routeState=${g.routeState}  耗时=${Math.round((rj.elapsedMs || 0) / 1000)}s`);

  const lg = JSON.parse(readFileSync(dir + '/_log.json', 'utf8'));
  const ent = lg.entries || [];
  const dl = ent.find((e) => e && e.s === 'drcLeaves');
  if (dl && dl.v) {
    console.log(`  DRC 叶子 n=${dl.v.n}  byType=${JSON.stringify(dl.v.byType)}`);
    for (const x of (dl.v.sample || []).slice(0, 6)) {
      console.log(`    ${(x.t || '')} | ${(x.ot || '')} @(${x.x},${x.y}) ${x.layer || ''} cur=${x.cur} need=${x.need}`);
    }
  } else {
    console.log('  无 drcLeaves 事件（可能 0 叶子）');
  }

  // slotHoleUsed 的朝向是否已修正
  const used = ent.filter((e) => e && e.s === 'slotHoleUsed').map((e) => e.v);
  for (const u of used) {
    const hb = u.holeBox || [];
    const w = hb[2] - hb[0], h = hb[3] - hb[1];
    console.log(`  slotHoleUsed: slotNum=${u.slotNum} horiz=${u.horiz} holeBox=${w}×${h}`
      + ` ⇒ ${w > h ? '水平' : '竖直'}`);
  }
  // clearance 轮次
  for (const n of ['clearanceRound', 'clearanceReverted', 'clearanceFixes']) {
    for (const e of ent.filter((x) => x && x.s === n)) {
      console.log(`  ${n}: ${JSON.stringify(e.v).slice(0, 180)}`);
    }
  }

  const r = spawnSync(process.execPath, ['scripts/fabcheck.js', dir], { encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout || '') + (r.stderr || '');
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    const ids = Array.isArray(j.blockers) ? j.blockers.map((b) => b.id) : Object.keys(j.blockers || {});
    console.log(`  fabcheck blockers: ${JSON.stringify(ids)}`);
  } catch { console.log('  fabcheck 解析失败'); }
  console.log('');
}
