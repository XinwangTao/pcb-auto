// 决定性对比：两次构建的 7 条 SMD Pad to Track 叶子**位置不同** ⇒ 不是结构性的。
// 同时列出 Mic_V3 全部构建的叶子数，看它本身波动多大。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function leaves(dir) {
  const lg = JSON.parse(readFileSync(join(dir, '_log.json'), 'utf8'));
  const e = (lg.entries || []).find((x) => x && x.s === 'drcLeaves');
  if (!e || !e.v) return null;
  return { total: e.v.total, byType: e.v.byType || {}, sample: e.v.sample || [] };
}

const A = 'out/ESP32S3_Wireless_Mic_V3-20261208-031629';   // 无禁布区
const B = 'out/ESP32S3_Wireless_Mic_V3-20261208-034125';   // 有 3 条禁布区

const la = leaves(A), lb = leaves(B);
console.log('=== 两次构建的 SMD Pad to Track 叶子位置 ===');
console.log('  无禁布区 (03:16):');
for (const s of la.sample.filter((x) => x.ot === 'SMD Pad to Track')) {
  console.log(`    (${s.x}, ${s.y})  cur=${s.cur} need=${s.need}`);
}
console.log('  有禁布区 (03:41):');
for (const s of lb.sample.filter((x) => x.ot === 'SMD Pad to Track')) {
  console.log(`    (${s.x}, ${s.y})  cur=${s.cur} need=${s.need}`);
}

const setA = new Set(la.sample.filter((x) => x.ot === 'SMD Pad to Track').map((s) => `${s.x},${s.y}`));
const setB = new Set(lb.sample.filter((x) => x.ot === 'SMD Pad to Track').map((s) => `${s.x},${s.y}`));
const common = [...setA].filter((k) => setB.has(k));
console.log('');
console.log(`  相同位置：${common.length} 个 ${JSON.stringify(common)}`);
console.log(`  只出现于 A：${[...setA].filter((k) => !setB.has(k)).length} 个`);
console.log(`  只出现于 B：${[...setB].filter((k) => !setA.has(k)).length} 个`);
console.log('');
if (common.length === 0) {
  console.log('  ★ **两组的叶子位置完全不同** —— 数量都是 7，但集合不相交。');
  console.log('    这不支持「结构性缺陷」假设：同一个结构缺陷会在同一个位置复现。');
} else {
  console.log('  有共同位置，可能是结构性的。');
}

// 全部 Mic_V3 构建
console.log('');
console.log('=== Mic_V3 全部构建的叶子数（看波动）===');
const rows = [];
for (const d of readdirSync('out')) {
  if (!d.startsWith('ESP32S3_Wireless_Mic_V3-')) continue;
  const full = join('out', d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  let name = null;
  try {
    name = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8')).name;
  } catch { continue; }
  if (name !== 'ESP32S3_Wireless_Mic_V3') continue;
  const l = leaves(full);
  let board = '?';
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    board = `${r.boardWidthMil}x${r.boardHeightMil}`;
  } catch { /* */ }
  rows.push({ dir: d, board, total: l ? l.total : '?', slot: l && l.byType ? (l.byType['Clearance Error | Slot Region to Track'] || 0) : '?' });
}
rows.sort((x, y) => x.dir.localeCompare(y.dir));
console.log('  ' + '目录'.padEnd(44) + '板'.padEnd(12) + '叶子'.padEnd(7) + 'Slot');
console.log('  ' + '-'.repeat(74));
for (const r of rows) {
  console.log('  ' + r.dir.slice(-30).padEnd(44) + String(r.board).padEnd(12)
    + String(r.total).padEnd(7) + String(r.slot));
}
const totals = rows.map((r) => r.total).filter((x) => typeof x === 'number');
if (totals.length > 1) {
  console.log('');
  console.log(`  叶子数范围 ${Math.min(...totals)} ~ ${Math.max(...totals)}，${totals.length} 次构建`);
  console.log(`  ⇒ ${Math.max(...totals) - Math.min(...totals)} 的波动幅度`);
}
