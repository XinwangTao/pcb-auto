// 决定性：按叶子类型分解，看哪个类型随机、哪个稳定。
// 如果 SMD Pad to Track 恒定 7，那它就是一个**稳定可归因**的缺陷 —— 应该能被修掉。
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const PREFIX = 'ESP32S3_Wireless_Mic_V3-20261208';

console.log('=== Mic_V3 五次构建：按类型分解 ===');
const types = new Map();   // type -> [values]
const builds = [];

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
  builds.push({ d: d.slice(-6), nv, total: run.gates.drcLeafCount, bt });
  for (const [k, v] of Object.entries(bt)) {
    if (!types.has(k)) types.set(k, []);
    types.get(k).push(v);
  }
}

const hdr = ['目录', '禁布区', '总数'];
for (const k of types.keys()) hdr.push(k.replace('Clearance Error | ', '').replace('Connection Error | ', 'CONN:'));
console.log('  ' + hdr.map((h) => String(h).padEnd(14)).join(''));
console.log('  ' + '-'.repeat(hdr.length * 14));
for (const b of builds) {
  const row = [b.d, String(b.nv), String(b.total)];
  for (const k of types.keys()) row.push(String(b.bt[k] || 0));
  console.log('  ' + row.map((h) => String(h).padEnd(14)).join(''));
}

console.log('');
console.log('=== 各类型的波动 ===');
console.log('  ' + '类型'.padEnd(40) + '值序列'.padEnd(28) + '极差');
for (const [k, vals] of [...types.entries()].sort((a, b) => {
  const ra = Math.max(...a[1]) - Math.min(...a[1]);
  const rb = Math.max(...b[1]) - Math.min(...b[1]);
  return ra - rb;
})) {
  const spread = Math.max(...vals) - Math.min(...vals);
  const mark = spread === 0 ? '  ← 恒定' : '';
  console.log('  ' + k.padEnd(40) + vals.join(',').padEnd(28) + spread + mark);
}

console.log('');
console.log('=== 判定 ===');
const smd = types.get('Clearance Error | SMD Pad to Track') || [];
if (smd.length && Math.max(...smd) === Math.min(...smd)) {
  console.log(`  ★ SMD Pad to Track 在 ${smd.length} 次构建里**恒定为 ${smd[0]}** —— 不是随机量。`);
  console.log('    这意味着它是一个**可归因、可修复**的缺陷，而不是噪声。');
  console.log('    之前「叶子 18/13/7 波动」来自其他类型。');
} else {
  console.log('  SMD Pad to Track 有波动，需进一步查。');
}
