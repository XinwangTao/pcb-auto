// Mic_V3 现在 9 次构建的逐类型数据 —— 检查 §9.23「SMD Pad to Track 恒定 7」
// 是否被第 6 次有盒构建（叶子 6）否掉。
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const PREFIX = 'ESP32S3_Wireless_Mic_V3-20261208';
const rows = [];

for (const d of readdirSync('out').filter((x) => x.startsWith(PREFIX)).sort()) {
  const full = join('out', d);
  if (!existsSync(join(full, '_log.json'))) continue;
  let lg, run;
  try {
    lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
    run = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
  } catch { continue; }
  const dl = (lg.entries || []).find((x) => x && x.s === 'drcLeaves');
  const bt = (dl && dl.v && dl.v.byType) ? dl.v.byType : {};
  const cv = (lg.entries || []).find((x) => x && x.s === 'copperVoids');
  const nv = cv && cv.v && Number.isFinite(cv.v.declared) ? cv.v.declared : 0;
  rows.push({ d: d.slice(-6), nv, total: run.gates.drcLeafCount, bt });
}

const types = [...new Set(rows.flatMap((r) => Object.keys(r.bt)))];
const short = (k) => k.replace('Clearance Error | ', '').replace('Connection Error | ', 'CONN:');

console.log('=== Mic_V3 全部构建（逐类型，缺失记 0）===');
console.log('  ' + '构建'.padEnd(8) + '禁布区'.padEnd(8) + '总数'.padEnd(6)
  + types.map((t) => short(t).slice(0, 14).padEnd(16)).join(''));
for (const r of rows) {
  console.log('  ' + r.d.padEnd(8) + String(r.nv).padEnd(8) + String(r.total).padEnd(6)
    + types.map((t) => String(r.bt[t] || 0).padEnd(16)).join(''));
}

console.log('');
console.log('=== 逐类型：恒定 or 波动 ===');
for (const t of types) {
  const vals = rows.map((r) => r.bt[t] || 0);
  const spread = Math.max(...vals) - Math.min(...vals);
  console.log(`  ${short(t).padEnd(30)} ${vals.join(',').padEnd(30)} 极差=${spread}`
    + (spread === 0 ? '  ← 恒定' : ''));
}

console.log('');
console.log('=== §9.23 的结论「SMD Pad to Track 恒定为 7」现在成立吗 ===');
const smd = types.filter((t) => /SMD Pad to Track/.test(t))[0];
if (smd) {
  const vals = rows.map((r) => r.bt[smd] || 0);
  const uniq = [...new Set(vals)];
  console.log(`  值序列: ${vals.join(',')}`);
  console.log(`  不同取值: ${uniq.join(',')}`);
  if (uniq.length === 1) {
    console.log('  ✓ 仍恒定');
  } else {
    console.log(`  ✗ **不再恒定** —— 出现 ${uniq.length} 种取值。`);
    console.log('    §9.23 的「恒定=确定性缺陷」结论基于 5 次构建，第 6 次推翻了「恒定」。');
    console.log('    正确表述应是「**近恒定**：6~7，且 6 出现在修复 POLYGON 之后」。');
    const before = rows.slice(0, 6).map((r) => r.bt[smd] || 0);
    const after = rows.slice(6).map((r) => r.bt[smd] || 0);
    console.log(`    修复前 6 次: ${before.join(',')}`);
    console.log(`    修复后 3 次: ${after.join(',')}`);
  }
}

console.log('');
console.log('=== 关键：POLYGON 修复前后，各类型怎么变 ===');
const PRE = rows.slice(0, 6);
const POST = rows.slice(6);
console.log('  ' + '类型'.padEnd(30) + '修复前(6次)'.padEnd(26) + '修复后(3次)');
for (const t of types) {
  const a = PRE.map((r) => r.bt[t] || 0);
  const b = POST.map((r) => r.bt[t] || 0);
  const changed = a.join() !== b.join();
  console.log('  ' + short(t).padEnd(30) + a.join(',').padEnd(26) + b.join(',')
    + (changed ? '  ← 变' : ''));
}
