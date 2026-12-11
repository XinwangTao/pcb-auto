// 查 file.missing 的 24 个阻断：缺什么文件？
//
// 若缺的是可补齐的（如 TestPoints.xlsx），那 fix-artifacts 能补 —— 直接降阻断数。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const OUT = 'out';
const rows = [];
const missingAgg = new Map();

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  // 只查有 _run.json 的（fabcheck 需要）
  if (!existsSync(join(full, '_run.json'))) continue;
  let out;
  try {
    out = execFileSync(process.execPath, ['scripts/fabcheck.js', full], {
      encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    out = (e.stdout || '') + (e.stderr || '');
  }
  const i = out.indexOf('{');
  if (i < 0) continue;
  let j;
  try { j = JSON.parse(out.slice(i)); } catch { continue; }
  const blockers = Array.isArray(j.blockers) ? j.blockers : [];
  const fm = blockers.find((b) => b.id === 'file.missing');
  if (!fm) continue;
  rows.push({ dir: d, msg: String(fm.msg || '') });
  // 抽出缺失文件名
  const names = (String(fm.msg || '').match(/[A-Za-z0-9_.]+\.(csv|xlsx|pdf|json|zip|step)/gi) || []);
  for (const n of names) missingAgg.set(n, (missingAgg.get(n) || 0) + 1);
  // 也看 evidence
  if (fm.evidence && typeof fm.evidence === 'object') {
    for (const v of Object.values(fm.evidence)) {
      if (typeof v === 'string') {
        for (const n of (v.match(/[A-Za-z0-9_.]+\.(csv|xlsx|pdf|json|zip|step)/gi) || [])) {
          missingAgg.set(n, (missingAgg.get(n) || 0) + 1);
        }
      }
    }
  }
}

console.log(`=== file.missing 阻断 ===`);
console.log(`  分母：扫到 ${rows.length} 个产物带 file.missing 阻断`);
console.log('');
console.log('  缺失文件聚合:');
for (const [k, v] of [...missingAgg.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`    ${k.padEnd(24)} ${v} 次`);
}
console.log('');
console.log('  逐产物（前 20）:');
for (const r of rows.slice(0, 20)) {
  console.log(`    ${r.dir.slice(-30).padEnd(32)} ${r.msg.slice(0, 90)}`);
}
