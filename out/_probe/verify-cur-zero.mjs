// `cur=0` 的怀疑：不是真短路，而是「几何取不到所以记 0」？
//
// 疑点：186/372 = 50.0% 恰好是一半。
//   这个整齐比例很可疑 —— 若 `cur` 是真实间距，不该正好一半为 0。
//
// 三种可能：
//   (a) 真短路（铜层确实重叠）
//   (b) 几何取不到（例如障碍物是 POLYGON 但解析失败 ⇒ 距离算成 0）
//   (c) 语义约定：cur=0 表示「未知/未计算」，不是「零距离」
//
// 判据：看 cur=0 的记录里，o1/o2/at 是否正常；以及 cur 的取值分布。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const vals = [];
const samples = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const seen = new Set();
  for (const e of (lg.entries || [])) {
    if (!e || e.s !== 'clearDiag' || !e.v) continue;
    const v = e.v;
    const cur = Number(v.cur);
    if (!Number.isFinite(cur)) continue;
    const key = `${v.at}|${v.o1}|${v.o2}`;
    if (seen.has(key)) continue;
    seen.add(key);
    vals.push(cur);
    if (cur === 0 && samples.length < 10) {
      samples.push({ dir: d, v });
    }
  }
}

vals.sort((a, b) => a - b);
const n = vals.length;
console.log(`=== cur 的取值分布（分母 = ${n} 条去重后的 clearDiag）===`);
console.log(`  最小值 ${vals[0]}   中位数 ${vals[Math.floor(n / 2)]}   最大值 ${vals[n - 1]}`);
console.log(`  恰好 0: ${vals.filter((x) => x === 0).length} 条`);
console.log(`  0 < x <= 0.1: ${vals.filter((x) => x > 0 && x <= 0.1).length} 条`);
console.log(`  0.1 < x <= 1: ${vals.filter((x) => x > 0.1 && x <= 1).length} 条`);
console.log(`  1 < x <= 3: ${vals.filter((x) => x > 1 && x <= 3).length} 条`);
console.log(`  x > 3: ${vals.filter((x) => x > 3).length} 条`);
console.log('');

console.log('=== cur=0 的样本（看字段是否完整）===');
for (const s of samples) {
  const v = s.v;
  console.log(`  ${s.dir.slice(-24)}`);
  console.log(`    rule=${v.rule} t1=${v.t1} t2=${v.t2} at=${JSON.stringify(v.at)}`);
  console.log(`    cur=${v.cur} need=${v.need} o1=${v.o1} o2=${v.o2}`);
}
console.log('');

// 关键判据：cur=0 是否集中在某些「障碍类型」上
console.log('=== cur=0 按障碍对象类型分组 ===');
const agg = new Map();
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const seen = new Set();
  for (const e of (lg.entries || [])) {
    if (!e || e.s !== 'clearDiag' || !e.v) continue;
    const v = e.v;
    if (Number(v.cur) !== 0) continue;
    const key = `${v.at}|${v.o1}|${v.o2}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const k = `${v.t1} → ${v.t2}`;
    agg.set(k, (agg.get(k) || 0) + 1);
  }
}
const tot = [...agg.values()].reduce((a, b) => a + b, 0);
for (const [k, v] of [...agg.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${k.padEnd(28)} ${String(v).padStart(4)} = ${((100 * v) / tot).toFixed(1)}%`);
}

console.log('');
console.log('=== 关键判断 ===');
const zero = vals.filter((x) => x === 0).length;
const positive = n - zero;
console.log(`  cur=0 占 ${((100 * zero) / n).toFixed(1)}%（${zero}/${n}）`);
console.log(`  cur>0 占 ${((100 * positive) / n).toFixed(1)}%（${positive}/${n}）`);
console.log('');
if (zero === positive) {
  console.log('  ★ **恰好一半** —— 这个整齐比例本身就说明 cur 不是连续测量值，');
  console.log('    而是「0 或非 0」的二值标记（间距 = 0 vs 间距 > 0）。');
  console.log('    所以 cur=0 很可能是**语义约定**：「两侧几何重叠」。');
} else {
  console.log(`  不是恰好一半（差 ${Math.abs(zero - positive)}），cur 更像连续测量值。`);
}
