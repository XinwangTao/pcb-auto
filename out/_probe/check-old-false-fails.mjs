// 关键：旧产物里 overhang<=0 的，是真埋入还是同一个 bug 的假失败？
// 逐个按「净空盒贴哪条边」重算，与旧公式对比。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const rows = [];

for (const dir of readdirSync(OUT)) {
  if (dir.startsWith('_') || dir === 'latest') continue;
  const full = join(OUT, dir);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ent = (lg.entries || []).find((e) => e && e.s === 'antennaKeepout');
  if (!ent || !ent.v || ent.v.overhangMil === undefined || ent.v.overhangMil === null) continue;
  const v = ent.v;
  if (v.overhangMil > 0) continue;          // 只看「被判埋入」的
  const d = v.overhangDetail;
  if (!d || !Number.isFinite(d.partMinY)) continue;

  // 净空盒
  const box = v.box;
  if (!box || box.length < 4) continue;
  const [x0, y0, x1, y1] = box;

  // 板框：从 detail 拿（旧 detail 有 boardMinY；没有 boardMaxY）
  const bMinY = d.boardMinY;
  const H = bMinY > 0 ? null : Math.abs(bMinY) - 5;   // 近似：板高 + 5mil 线宽

  // 判断贴哪条边
  const distBottom = Number.isFinite(bMinY) ? Math.abs(y0 - bMinY) : Infinity;
  const distTop = Math.abs(y1 - 0);
  const edge = distBottom <= distTop ? '-Y' : '+Y';

  // 按该边重算
  let re = null;
  if (edge === '-Y' && Number.isFinite(d.partMinY) && Number.isFinite(bMinY)) {
    re = bMinY - d.partMinY;
  } else if (edge === '+Y' && Number.isFinite(d.partMaxY)) {
    // bMaxY ≈ +5（5mil 线宽）
    re = d.partMaxY - 5;
  }

  rows.push({ dir, recorded: v.overhangMil, edge, re, detail: d, box });
}

console.log(`旧公式判为「埋入 / 齐边」（overhang<=0）的产物：${rows.length}\n`);
console.log('  产物'.padEnd(42) + '记录'.padEnd(8) + '贴边'.padEnd(7) + '重算'.padEnd(9) + '判定');
console.log('  ' + '-'.repeat(86));

const falseFail = [];
for (const r of rows.sort((a, b) => a.dir.localeCompare(b.dir))) {
  let verdict;
  if (r.re === null) verdict = '? 无法重算';
  else if (r.re > 0) { verdict = '★ 假失败（实际悬出）'; falseFail.push(r); }
  else verdict = '真埋入';
  console.log('  ' + r.dir.slice(0, 40).padEnd(42)
    + String(r.recorded).padEnd(8) + r.edge.padEnd(7)
    + String(r.re === null ? '?' : r.re.toFixed(1)).padEnd(9) + verdict);
}

console.log('');
console.log(`按贴边重算后「其实是悬出的」（旧公式假失败）：${falseFail.length} / ${rows.length}`);
if (falseFail.length) {
  console.log('');
  for (const r of falseFail) {
    console.log(`  ${r.dir}`);
    console.log(`    净空盒 [${r.box}]  贴 ${r.edge} 边`);
    console.log(`    器件 y[${r.detail.partMinY}, ${r.detail.partMaxY}]  板 minY=${r.detail.boardMinY}`);
    console.log(`    旧公式 ${r.recorded} → 按贴边重算 ${r.re.toFixed(1)}`);
  }
}
