// 查 gerber.coord.outside（blocker）× 38 到底是什么。
//
// 注意区分：
//   gerber.coord.outside.silk  = warn（丝印超框，会被裁，可接受）
//   gerber.coord.outside       = blocker（这是什么层？）
//
// 若 blocker 版本也是丝印/文档层，那可能是**过严的判据**（丝印超框不影响功能）；
// 若涉及铜层，那是真的不能下单。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const OUT = 'out';
const rows = [];
const layerAgg = new Map();

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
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
  const go = blockers.find((b) => b.id === 'gerber.coord.outside');
  if (!go) continue;
  const msg = String(go.msg || '');
  rows.push({ dir: d, msg, ev: go.evidence });
  // 抽层名
  for (const m of (msg.match(/\b(GTL|GBL|GTO|GBO|GTS|GBS|GTP|GKO|GDL|GDD)\b/g) || [])) {
    layerAgg.set(m, (layerAgg.get(m) || 0) + 1);
  }
}

console.log('=== gerber.coord.outside（blocker）===');
console.log(`  分母：${rows.length} 个产物带该阻断`);
console.log('');
console.log('  涉及层:');
for (const [k, v] of [...layerAgg.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`    ${k}  ${v} 次`);
}
console.log('');
console.log('  逐产物（前 12）:');
for (const r of rows.slice(0, 12)) {
  console.log(`    ${r.dir.slice(-30).padEnd(32)}`);
  console.log(`      ${r.msg.slice(0, 160)}`);
}

console.log('');
console.log('=== fabcheck 里这两个 id 的产生处 ===');
const fc = readFileSync('scripts/fabcheck.js', 'utf8').split('\n');
for (let i = 0; i < fc.length; i++) {
  if (/gerber\.coord\.outside/.test(fc[i])) {
    for (let k = Math.max(0, i - 8); k <= Math.min(fc.length - 1, i + 4); k++) {
      console.log(`${String(k + 1).padStart(5)}| ${fc[k].slice(0, 116)}`);
    }
    console.log('    ----');
  }
}
