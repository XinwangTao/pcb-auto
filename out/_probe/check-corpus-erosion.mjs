// 核实：Mic_V5 的 52 次有盒构建还在不在？清理是否吃掉了那一批自然实验证据？
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const byDesign = new Map();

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
  const cv = (lg.entries || []).find((x) => x && x.s === 'copperVoids');
  const nv = (cv && cv.v && Number.isFinite(cv.v.declared)) ? cv.v.declared : 0;
  const W = run.boardWidthMil, H = run.boardHeightMil;
  let nm = null;
  try { nm = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8')).name; } catch { /* */ }
  if (!nm) { const m = d.match(/^(.+)-(\d{8})-(\d{6})$/); if (m) nm = m[1]; }
  if (!nm) continue;
  const k = nm;
  if (!byDesign.has(k)) byDesign.set(k, { total: 0, withVoid: 0, sizes: new Map(), dirs: [] });
  const v = byDesign.get(k);
  v.total++;
  if (nv > 0) v.withVoid++;
  const sz = `${W}x${H}`;
  v.sizes.set(sz, (v.sizes.get(sz) || 0) + 1);
  if (nv > 0) v.dirs.push(d);
}

console.log('=== 每个设计的有盒/无盒构建数（当前 out/）===');
console.log('  ' + '设计'.padEnd(40) + '总数'.padEnd(7) + '有盒'.padEnd(7) + '板框');
const rows = [...byDesign.entries()].sort((a, b) => b[1].total - a[1].total);
for (const [k, v] of rows.slice(0, 12)) {
  const sizes = [...v.sizes.entries()].sort((a, b) => b[1] - a[1])
    .map(([s, n]) => `${s}x${n}`).join(' ');
  console.log('  ' + k.slice(0, 38).padEnd(40)
    + String(v.total).padEnd(7) + String(v.withVoid).padEnd(7) + sizes);
}

console.log('');
console.log('=== Mic_V5 的有盒构建（关键：§9.22/§9.23 的 52 次自然实验）===');
const mv5 = byDesign.get('ESP32S3_Wireless_Mic_V5');
if (!mv5) {
  console.log('  ✗ 设计名找不到');
} else {
  console.log(`  总数 ${mv5.total}，有盒 ${mv5.withVoid}`);
  console.log(`  板框分布: ${[...mv5.sizes.entries()].map(([s, n]) => `${s}x${n}`).join('  ')}`);
  console.log('');
  if (mv5.withVoid < 20) {
    console.log(`  ★ **有盒样本只剩 ${mv5.withVoid} 次**（§9.22 记录的是 52 次）。`);
    console.log('    out/ 会被 cleanup.ps1 自动清理（保留最新 40 个 + 每个设计最新 1 个），');
    console.log('    所以那批自然实验的产物**已经不在磁盘上**。');
    console.log('');
    console.log('    影响：');
    console.log('      · §9.22 的「52 vs 6」结论**无法再从这个 out/ 复算**');
    console.log('      · 但它是**当时**的测量，记录在文档里，不算错');
    console.log('      · 必须如实标注「该证据已随产物清理失效」');
    console.log('');
    console.log('    有盒目录：');
    for (const d of mv5.dirs.slice(0, 20)) console.log(`      ${d}`);
  } else {
    console.log(`  有盒样本 ${mv5.withVoid} 次，仍在`);
  }
}

console.log('');
console.log('=== out/ 总量 ===');
console.log(`  有 _log.json + _run.json 的目录: ${[...byDesign.values()].reduce((a, v) => a + v.total, 0)}`);
console.log(`  不同设计名: ${byDesign.size}`);
