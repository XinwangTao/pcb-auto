// 找 SMD Pad to Track 的二元当场信号：
// 哪些 clearance 遥测是「布线器放弃/无处理办法」类的，且与叶子数相关？
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-044256';
const lg = JSON.parse(readFileSync(join(D, '_log.json'), 'utf8'));

const WANT = [
  'clearanceUnclaimable', 'clearanceThinHopeless', 'clearanceCorridorNone',
  'clearanceSkipNoPush', 'clearanceSkipTooShort', 'clearanceNoHandler',
  'clearanceFixes', 'clearanceRound', 'clearanceFlippedSide',
  'clearDiag', 'trackDogleg', 'trackThinned', 'connAfterClearance',
  'pourClearedForRouting',
];

console.log('=== 有盒构建 (044256) 的 clearance 遥测 ===');
for (const k of WANT) {
  const e = (lg.entries || []).find((x) => x && x.s === k);
  if (!e) { console.log(`  ${k}: **无事件**`); continue; }
  const s = JSON.stringify(e.v);
  console.log(`  ${k}: ${s.length > 260 ? s.slice(0, 260) + '…' : s}`);
}

// 与叶子对比
const run = JSON.parse(readFileSync(join(D, '_run.json'), 'utf8'));
const dl = (lg.entries || []).find((x) => x && x.s === 'drcLeaves');
console.log('');
console.log(`  叶子总数: ${run.gates.drcLeafCount}`);
console.log(`  byType: ${JSON.stringify(dl.v.byType)}`);

// 多次构建对比：哪些字段随 SMD Pad to Track 叶子数变化
console.log('');
console.log('=== 多次构建：这些字段 vs SMD Pad to Track 叶子数 ===');
const runs = readdirSync('out')
  .filter((d) => d.startsWith('ESP32S3_Wireless_Mic_V3-20261208'))
  .sort();

for (const k of WANT) {
  const row = [];
  for (const d of runs) {
    const full = join('out', d);
    if (!existsSync(join(full, '_log.json'))) continue;
    let lg2;
    try { lg2 = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8')); } catch { continue; }
    let run2;
    try { run2 = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8')); } catch { continue; }
    const dl2 = (lg2.entries || []).find((x) => x && x.s === 'drcLeaves');
    const smd = dl2 && dl2.v && dl2.v.byType ? (dl2.v.byType['Clearance Error | SMD Pad to Track'] || 0) : 0;
    const e2 = (lg2.entries || []).find((x) => x && x.s === k);
    let val;
    if (!e2) val = '—';
    else if (e2.v && typeof e2.v === 'object' && 'n' in e2.v) val = String(e2.v.n);
    else if (e2.v && typeof e2.v === 'object' && 'round' in e2.v) val = `r${e2.v.round}`;
    else if (typeof e2.v === 'number') val = String(e2.v);
    else val = '有';
    row.push(`${d.slice(-6)}:smd=${smd} ${k}=${val}`);
  }
  if (row.length) {
    console.log(`  ${k}`);
    for (const r of row) console.log(`    ${r}`);
  }
}
