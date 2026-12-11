// 打印闸门内部的 measurable 分组详情 —— 找出第三组是谁。
// 复刻闸门的完整收集逻辑（包括 byType 为空也算）。
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const rows = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json'), rp = join(full, '_run.json');
  if (!existsSync(lp) || !existsSync(rp)) continue;
  let lg, run;
  try {
    lg = JSON.parse(readFileSync(lp, 'utf8'));
    run = JSON.parse(readFileSync(rp, 'utf8'));
  } catch { continue; }
  const dl = (lg.entries || []).find((x) => x && x.s === 'drcLeaves');
  const cv = (lg.entries || []).find((x) => x && x.s === 'copperVoids');
  const nv = (cv && cv.v && Number.isFinite(cv.v.declared)) ? cv.v.declared : 0;
  const W = run.boardWidthMil, H = run.boardHeightMil;
  if (!Number.isFinite(W) || !Number.isFinite(H)) continue;
  let nm = null;
  try { nm = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8')).name; } catch { /* */ }
  if (!nm) { const m = d.match(/^(.+)-(\d{8})-(\d{6})$/); if (m) nm = m[1]; }
  if (!nm) continue;
  rows.push({
    dir: d, name: nm, size: `${W}x${H}`, nv,
    total: (run.gates || {}).drcLeafCount,
    byType: (dl && dl.v && dl.v.byType) ? dl.v.byType : {},
    hasByType: !!(dl && dl.v && dl.v.byType),
  });
}

const groups = new Map();
for (const r of rows) {
  const k = `${r.name} @ ${r.size}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}

console.log('=== 所有有「有盒 + 无盒」的分组（含样本不足的）===');
for (const [k, runs] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const wb = runs.filter((r) => r.nv > 0);
  const nb = runs.filter((r) => r.nv === 0);
  if (!wb.length || !nb.length) continue;
  const enough = wb.length >= 2 && nb.length >= 2;
  const noByType = runs.filter((r) => !r.hasByType).length;
  console.log(`  ${enough ? '[可测]' : '[不足]'} ${k}`);
  console.log(`      有盒 ${wb.length}  无盒 ${nb.length}`
    + `   无 byType 的构建 ${noByType} 个`);
  if (!enough) {
    const types = [...new Set(runs.flatMap((r) => Object.keys(r.byType)))];
    console.log(`      类型数 ${types.length}（样本不足，但闸门会打印它）`);
  }
}

console.log('');
console.log('=== 闸门第②a 打印的「⇒ X 更好」行有几条 ===');
console.log('  闸门对每个有盒+有盒的分组都打印 ⇒ 行，包括样本不足的。');
console.log('  但 measurable 只含 enough 的。所以 FAIL 信息里的 2/3 分母是 3？');
