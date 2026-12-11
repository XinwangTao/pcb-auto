// 全库检查：遥测里有没有 layer 信息，能否不靠 EDA 就判断「net 是否换层」？
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const layerKeys = new Map();
let filesWithLayer = 0;
let total = 0;
const sampleRecs = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  total++;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ents = lg.entries || [];
  let has = false;
  for (const e of ents) {
    if (!e || !e.v || typeof e.v !== 'object') continue;
    for (const k of Object.keys(e.v)) {
      if (/layer/i.test(k)) {
        has = true;
        layerKeys.set(k, (layerKeys.get(k) || 0) + 1);
        if (sampleRecs.length < 6) sampleRecs.push({ ev: e.s, k, val: e.v[k] });
      }
    }
  }
  if (has) filesWithLayer++;
}

console.log(`=== 遥测里的 layer 字段（分母 ${total} 个产物）===`);
console.log(`  含 layer 字段的产物: ${filesWithLayer} / ${total} = ${((100 * filesWithLayer) / total).toFixed(1)}%`);
console.log('');
console.log('  字段名分布:');
for (const [k, v] of [...layerKeys.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`    ${k}: ${v} 次`);
}
console.log('');
console.log('  样本:');
for (const s of sampleRecs) console.log(`    [${s.ev}] ${s.k} = ${JSON.stringify(s.val)}`);

// 查 trackDogleg / trackRerouted 是否带 layer
console.log('');
console.log('=== 布线相关事件的字段 ===');
for (const evName of ['trackDogleg', 'trackRerouted', 'clearanceSkipTooShort', 'clearanceSkipNoPush']) {
  let n = 0;
  const keys = new Set();
  for (const d of readdirSync(OUT)) {
    if (d.startsWith('_') || d === 'latest') continue;
    const full = join(OUT, d);
    try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
    const lp = join(full, '_log.json');
    if (!existsSync(lp)) continue;
    let lg;
    try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
    for (const e of (lg.entries || [])) {
      if (e && e.s === evName && e.v) {
        n++;
        for (const k of Object.keys(e.v)) keys.add(k);
      }
    }
  }
  console.log(`  ${evName}: ${n} 条，字段 ${[...keys].join(', ')}`);
}
