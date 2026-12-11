// 全库扫描：obsBox 满足「x0==y0 && x1==y1」指纹的比例。
//
// 如果 POLYGON 顶点真的是 [x,y,'L',...]（注释说法），
// 那么 bbox 的 x0 与 y0 是**独立**的量，恰好相等的概率极低。
// 反之若实际是纯数字平铺且用 i++ 解析，则每个数字既进 vx 又进 vy，
// 必然导致 box = [minAll, minAll, maxAll, maxAll]。
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const rows = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  for (const e of (lg.entries || [])) {
    if (!e || typeof e !== 'object' || !e.v || typeof e.v !== 'object') continue;
    const box = e.v.obsBox;
    if (!Array.isArray(box) || box.length !== 4) continue;
    if (!box.every((x) => Number.isFinite(x))) continue;
    rows.push({
      dir: d, rule: e.s,
      padKind: e.v.padKind,
      obsSrc: e.v.obsSrc,
      box,
    });
  }
}

console.log(`=== 扫到 ${rows.length} 条带 obsBox 的遥测 ===`);
console.log('');

const byPadKind = new Map();
let fpTotal = 0;
for (const r of rows) {
  const fp = r.box[0] === r.box[1] && r.box[2] === r.box[3];
  if (fp) fpTotal++;
  const k = String(r.padKind || 'null');
  if (!byPadKind.has(k)) byPadKind.set(k, { n: 0, fp: 0 });
  const v = byPadKind.get(k);
  v.n++;
  if (fp) v.fp++;
}

console.log('  按 padKind 分组：');
console.log('  ' + 'padKind'.padEnd(16) + '条数'.padEnd(8) + '满足指纹'.padEnd(10) + '比例');
for (const [k, v] of [...byPadKind.entries()].sort((a, b) => b[1].n - a[1].n)) {
  const pct = ((100 * v.fp) / v.n).toFixed(1);
  console.log('  ' + k.padEnd(16) + String(v.n).padEnd(8) + String(v.fp).padEnd(10) + `${pct}%`);
}

console.log('');
console.log(`  总计：${fpTotal}/${rows.length} = ${((100 * fpTotal) / rows.length).toFixed(1)}% 满足指纹`);
console.log('');

// POLYGON 是最可疑的一类
const poly = rows.filter((r) => String(r.padKind).toUpperCase() === 'POLYGON');
const polyFp = poly.filter((r) => r.box[0] === r.box[1] && r.box[2] === r.box[3]);
console.log(`  ★ padKind=POLYGON：${poly.length} 条，其中 ${polyFp.length} 条满足指纹`
  + `  = ${poly.length ? ((100 * polyFp.length) / poly.length).toFixed(0) : 'N/A'}%`);

if (poly.length) {
  console.log('');
  console.log('  POLYGON 的样本：');
  for (const r of poly.slice(0, 10)) {
    const fp = r.box[0] === r.box[1] && r.box[2] === r.box[3];
    console.log(`    ${fp ? '*' : ' '} ${r.dir.slice(-24)} ${r.rule}`
      + ` obsSrc=${r.obsSrc || '?'} box=[${r.box}]`);
  }
}

// 对照：非 POLYGON 的类型
console.log('');
console.log('  对照：非 POLYGON 且非 null 的类型');
for (const [k, v] of [...byPadKind.entries()]
  .filter(([k]) => k !== 'POLYGON' && k !== 'null')
  .sort((a, b) => b[1].n - a[1].n).slice(0, 6)) {
  const pct = ((100 * v.fp) / v.n).toFixed(1);
  console.log(`    ${k.padEnd(16)} ${v.n} 条，${v.fp} 满足指纹 = ${pct}%`);
}
