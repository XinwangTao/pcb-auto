#!/usr/bin/env node
/**
 * scripts/place-mst.mjs · 布线难度代理量具的单测
 *
 * ── 为什么需要 ────────────────────────────────────────────────────
 * `antenna-placement.mjs` 现在会报「这次挪动让布线变难了多少」。
 * 那个数是**决策依据**，量具本身错了，结论就会错 —— 而错的量具
 * 不会报错，只会给出一个看起来合理的数字。
 *
 * ── 三层验证 ──────────────────────────────────────────────────────
 *   ① 算法自证：手算得出的 MST 与实现比对（含单点网、零距离、共线）
 *   ② 口径自证：电源/地网必须被排除（否则巨大 plane 网会淹没信号网）
 *   ③ **复现实测**：能精确复现 `core/place-audit.mjs` 在真实产物上报的
 *      `mstLengthMm`（238.686 / 202.599 / 205.255，误差 <0.01mm）。
 *      第 ③ 层是最硬的 —— 不是「我的算法看起来对」，而是独立实现在同一份
 *      真实数据上给出同一个数。它由 out/_probe/verify-mst-reproduce.mjs
 *      在有产物的机器上跑；本文件在没有产物时把第 ③ 层标为「未测」而不是「通过」。
 *
 * 用法: node test/place-mst.test.mjs
 * 退出码: 0 全过 / 1 有断言失败 / 2 环境问题
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mstLength, mstByNet, netsFromConnections, compareMst, PLANE_RE } from '../scripts/place-mst.mjs';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));

let fails = 0;
const ok = (n, c, d) => {
  if (c) console.log(`  ${C.green}ok${C.reset}   ${n}${d ? C.dim + '  ' + d + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${n}${d ? '  — ' + d : ''}`); fails++; }
};
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

console.log('place-mst 量具单测');
console.log('='.repeat(70));

// ── ① 算法自证 ────────────────────────────────────────────────────────
console.log('\n[1] mstLength 手算对照');
ok('0 点 → 0（单点网不需要走线，不是测量失败）', mstLength([]) === 0);
ok('1 点 → 0', mstLength([[3, 4]]) === 0);
ok('2 点 (0,0)-(3,4) → 5', near(mstLength([[0, 0], [3, 4]]), 5));
// 正方形四点：MST = 3 条边 = 3
ok('正方形 4 点边长 1 → 3（不是周长 4）', near(mstLength([[0, 0], [1, 0], [1, 1], [0, 1]]), 3));
// 三点共线 0,1,2：MST = 1+1 = 2
ok('三点共线 0/1/2 → 2', near(mstLength([[0, 0], [1, 0], [2, 0]]), 2));
// 零距离点（同坐标）不应产生负值或 NaN
ok('重复坐标不产生 NaN', Number.isFinite(mstLength([[1, 1], [1, 1], [2, 1]])));

// ── ② 口径自证 ────────────────────────────────────────────────────────
console.log('\n[2] 电源/地网必须被排除（口径同 place-audit）');
for (const n of ['GND', '3V3', '+5V', 'VCC', 'VDD', 'VBUS', 'AGND', 'DGND', 'VSS']) {
  ok(`  ${n} 命中 PLANE_RE`, PLANE_RE.test(n));
}
for (const n of ['USB_DN', 'EN', 'IO0', 'RXD', 'CC1']) {
  ok(`  ${n} 不命中 PLANE_RE`, !PLANE_RE.test(n));
}

{
  const conns = [
    ['U1', '1', 'GND'], ['U2', '1', 'GND'], ['U3', '1', 'GND'],
    ['U1', '2', 'SIG'], ['U2', '2', 'SIG'],
  ];
  const nets = netsFromConnections(conns);
  const pos = { U1: { x: 0, y: 0 }, U2: { x: 10, y: 0 }, U3: { x: 20, y: 0 } };
  const r = mstByNet({ nets, pos });
  ok('GND 被排除，只剩 SIG', r.excluded.includes('GND') && r.netsAnalyzed === 1,
    `排除=${r.excluded.join(',')} 分析=${r.netsAnalyzed}`);
  ok('SIG 的 MST = 10', near(r.total, 10, 1e-6), `得到 ${r.total}`);
}

{
  // fanout 门槛：连点多的网即使名字不是电源，也要排除（place-audit 口径）
  const conns = [];
  for (let i = 0; i < 10; i++) conns.push(['U' + i, '1', 'BIG']);
  const nets = netsFromConnections(conns);
  const pos = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['U' + i, { x: i * 5, y: 0 }]));
  const r = mstByNet({ nets, pos, fanoutAtLeast: 8 });
  ok('连点 ≥fanoutAtLeast 的网被当电源排除', r.excluded.includes('BIG'),
    `排除=${r.excluded.join(',')}`);
}

{
  // 缺坐标必须被报出来，不能静默当成「这个网不存在」
  const conns = [['U1', '1', 'SIG'], ['GHOST', '1', 'SIG']];
  const r = mstByNet({ nets: netsFromConnections(conns), pos: { U1: { x: 0, y: 0 } } });
  ok('★ 缺坐标的器件被记入 droppedNoPos（不许静默）',
    r.droppedNoPos.length === 1 && r.droppedNoPos[0].includes('GHOST'),
    r.droppedNoPos.join(' | ') || '(空)');
}

// ── compareMst 的边界 ────────────────────────────────────────────────
console.log('\n[3] compareMst 的边界（0 基线时百分比没有意义）');
{
  const r = compareMst(0, 0);
  ok('0 → 0 报 similar 且 deltaPct=null（不编造 0%）',
    r.verdict === 'similar' && r.deltaPct === null, r.why);
  const r2 = compareMst(0, 100);
  ok('★ 0 → 100 不报 ∞%，报绝对差', r2.deltaPct === null && r2.verdict === 'worse', r2.why);
  const r3 = compareMst(100, 100);
  ok('100 → 100 报 similar', r3.verdict === 'similar' && r3.deltaPct === 0);
  const r4 = compareMst(100, 130);
  ok('100 → 130 报 much-worse（>25%）', r4.verdict === 'much-worse', r4.why);
  const r5 = compareMst(100, 50);
  ok('100 → 50 报 better', r5.verdict === 'better', r5.why);
  const r6 = compareMst(NaN, 5);
  ok('★ 非数字输入不崩、报 unknown', r6.verdict === 'unknown', r6.why);
}

// ── ③ 复现实测：能跑就验，跑不了就明说「未测」 ──────────────────────
console.log('\n[4] 复现 core/place-audit.mjs 的实测读数');
const RUNS = [
  ['out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552', 205.255],
];
const have = RUNS.filter(([d]) => existsSync(join(ROOT, d, '_design.snapshot.json'))
  && existsSync(join(ROOT, d, 'PnP.csv')));

if (!have.length) {
  // 「没测」不是「通过」。这一段必须显眼地说出来，而不是悄悄跳过。
  console.log(`  ${C.yellow}⚠ 未测${C.reset}  out/ 里没有可用于复现的产物目录`);
  console.log('     ' + C.dim + '第 ③ 层（复现实测）没跑 —— 这不是通过。有产物时自动会跑；'
    + '也可手动跑 out/_probe/verify-mst-reproduce.mjs' + C.reset);
} else {
  // 动态 import 只在真有产物时才拉 readPnp（避免无产物目录时报错）
  const { readPnp } = await import('../scripts/pnp-io.mjs');
  const { readFileSync } = await import('node:fs');
  for (const [dir, expect] of have) {
    try {
      const snap = JSON.parse(readFileSync(join(ROOT, dir, '_design.snapshot.json'), 'utf8'));
      const r = readPnp(join(ROOT, dir));
      if (!r.ok) { ok(`${dir.split('/').pop()} 复现`, false, 'PnP 读不到: ' + r.why); continue; }
      const pos = new Map(r.rows.map((x) => [x.des, { x: x.x, y: x.y }]));
      const fanout = Math.max(8, Math.ceil(0.3 * r.rows.length));
      const got = mstByNet({ nets: netsFromConnections(snap.connections || []), pos, fanoutAtLeast: fanout });
      ok(`${dir.split('/').pop()} 复现 place-audit ${expect}mm`,
        Math.abs(got.total - expect) < 0.01,
        `实得 ${got.total.toFixed(3)}mm（差 ${Math.abs(got.total - expect).toFixed(4)}）`);
    } catch (e) {
      ok(`${dir.split('/').pop()} 复现`, false, String((e && e.message) || e).slice(0, 100));
    }
  }
}

console.log('');
if (fails) {
  console.error(`✗ ${fails} 项不过 —— 布线代价量具不可信，antenna-placement 报的代价也就不可信`);
  process.exit(1);
}
console.log('PLACE-MST=PASS  算法自证 + 口径自证 + （有产物时）复现实测');
process.exit(0);
