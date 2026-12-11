// 验证 Mic_V3 的天线修复是真的：旧 -664（埋入）→ 新 +261（悬出）
import { readFileSync } from 'node:fs';

const OLD = 'out/ESP32S3_Wireless_Mic_V3-20261126-171654';
const NEW = 'out/ESP32S3_Wireless_Mic_V3-20261208-031629';

function read(d) {
  const lg = JSON.parse(readFileSync(`${d}/_log.json`, 'utf8'));
  const ak = (lg.entries || []).find((e) => e && e.s === 'antennaKeepout');
  const r = JSON.parse(readFileSync(`${d}/_run.json`, 'utf8'));
  const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
  return {
    board: `${r.boardWidthMil}×${r.boardHeightMil}`,
    overhang: ak && ak.v ? ak.v.overhangMil : null,
    detail: ak && ak.v ? ak.v.overhangDetail : null,
    edge: ak && ak.v && ak.v.overhangDetail ? ak.v.overhangDetail.antennaEdge : null,
    leaves: r.gates.drcLeafCount,
    byType: dl ? dl.v.byType : null,
  };
}

const o = read(OLD);
const n = read(NEW);

console.log('Mic_V3 天线修复验证');
console.log('='.repeat(78));
console.log('  项'.padEnd(16) + '旧 (2026-11-26)'.padEnd(26) + '新 (2026-12-08)');
console.log('  ' + '-'.repeat(72));
console.log('  板尺寸'.padEnd(16) + o.board.padEnd(26) + n.board);
console.log('  overhang'.padEnd(16) + String(o.overhang).padEnd(26) + String(n.overhang));
console.log('  贴边'.padEnd(16) + String(o.edge || '?').padEnd(26) + String(n.edge));
console.log('  drcLeaves'.padEnd(16) + String(o.leaves).padEnd(26) + String(n.leaves));
console.log('');
console.log('  旧 detail:', JSON.stringify(o.detail));
console.log('  新 detail:', JSON.stringify(n.detail));
console.log('');
console.log('判定：');
const oldBuried = o.overhang !== null && o.overhang <= 0;
const newOut = n.overhang !== null && n.overhang > 0;
console.log(`  旧: overhang=${o.overhang} ⇒ ${oldBuried ? '埋入 ✗' : '悬出'}`);
console.log(`  新: overhang=${n.overhang} ⇒ ${newOut ? '悬出 ✓' : '埋入 ✗'}`);
console.log('');
if (oldBuried && newOut) {
  console.log('  ✓ 天线从「埋入 664 mil」变成「悬出 261 mil」—— 这是一个真实的功能性修复。');
  console.log('    原因：旧那次 W 和 H **都**扩了 1.25 倍（1300×3700 → 1625×4625），');
  console.log('          H 从 3700 变 4625，天线（在下边缘）被埋进板内 664 mil。');
  console.log('          现在 x-only：W 1300→1625，H 3700→3700 不变 ⇒ 天线正常悬出。');
} else {
  console.log('  ✗ 未按预期改善，需复查');
}
console.log('');
console.log('剩余问题（与几何无关）：');
console.log(`  drcLeaves=${n.leaves}（旧 ${o.leaves}）`);
if (n.byType) {
  for (const [k, v] of Object.entries(n.byType).sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(v).padStart(3)}  ${k}`);
  }
}
