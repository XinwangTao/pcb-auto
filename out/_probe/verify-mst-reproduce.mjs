// 复现验证：我的 mstByNet 能不能算出 place-audit 报出来的同一批数字？
//
// 这是最硬的验证方式 —— 不是「我的算法看起来对」，而是「独立实现在同一份
// 真实产物上给出同一个数」。三个产物三种摆放，任何一个对不上就说明口径不同。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mstByNet, netsFromConnections } from '../../scripts/place-mst.mjs';
import { readPnp } from '../../scripts/pnp-io.mjs';

// place-audit 报出的真值（2026-12-07T22:00Z 实测，见 out/_probe/place-cost2.mjs 输出）
const TRUTH = [
  ['A autoLayout+旧流水线', 'out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639', 238.686],
  ['B autoLayout+当前流水线', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-200204', 202.599],
  ['C 我的天线摆放+当前', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552', 205.255],
];

let fails = 0;
const ok = (n, c, d) => { if (c) console.log(`  ok   ${n}${d ? '  ' + d : ''}`); else { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++; } };

console.log('复现 place-audit 的 mstLengthMm（口径一致性验证）');
console.log('='.repeat(74));

for (const [tag, dir, expect] of TRUTH) {
  // 连接关系：从设计快照读（产物目录里就有）
  const snap = JSON.parse(readFileSync(join(dir, '_design.snapshot.json'), 'utf8'));
  const conns = snap.connections || [];
  const nets = netsFromConnections(conns);

  // 坐标：PnP 的 Mid X/Y 是 mm
  const r = readPnp(dir);
  if (!r.ok) { ok(tag, false, 'PnP 读不到: ' + r.why); continue; }
  const pos = new Map();
  for (const row of r.rows) pos.set(row.des, { x: row.x, y: row.y });

  const got = mstByNet({ nets, pos });
  // 器件数决定 fanout 门槛（place-audit: max(8, ceil(0.3 × 器件数))）
  const nComp = r.rows.length;
  const fanout = Math.max(8, Math.ceil(0.3 * nComp));
  const got2 = mstByNet({ nets, pos, fanoutAtLeast: fanout });

  const diff = Math.abs(got2.total - expect);
  ok(`${tag.padEnd(26)} ${got2.total.toFixed(3)} vs place-audit ${expect.toFixed(3)}`,
    diff < 0.01, diff < 0.01 ? `差 ${diff.toFixed(4)} mm` : `差 ${diff.toFixed(3)} mm ✗`);
  console.log(`       器件 ${nComp} → fanout 门槛 ${fanout}；可分析网 ${got2.netsAnalyzed}；排除 ${got2.excluded.join(',')}`);
  if (got2.droppedNoPos.length) console.log(`       ⚠ 缺坐标: ${got2.droppedNoPos.join(' | ')}`);
}

console.log('');
if (fails) {
  console.error(`✗ ${fails} 个产物对不上 —— 口径与 place-audit 不一致，报出来的数不能互相对照`);
  process.exit(1);
}
console.log('PLACE-MST=REPRODUCED  三个真实产物全部复现 place-audit 的 mstLengthMm（误差 <0.01mm）');
