// 给「未加 _placement」的 9 个天线设计找现成产物目录（antenna-placement 需要 PnP）。
//
// 判定用 _design.snapshot.json 的 name 精确匹配 —— 不能按目录名模糊匹配：
// 12 块板的目录名都是 AI_ESP32_C3_最小系统_*，模糊匹配会把它们全指到同一个目录。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const NEED = [
  'd10-esp32c3', 'demo-stepper-closed-loop', 'esp32-button', 'esp32-imu',
  'esp32-mic', 'esp32-speaker', 'esp32c3-min', 'gen-stepper-demo', 'mic-esp32s3',
];

const OUT = 'out';
const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});

// 建 name → [{dir, mtime}] 索引
const byName = new Map();
for (const d of dirs) {
  const snap = join(OUT, d, '_design.snapshot.json');
  if (!existsSync(snap)) continue;
  let name;
  try { name = JSON.parse(readFileSync(snap, 'utf8')).name; } catch { continue; }
  if (!name) continue;
  let mt = 0;
  try { mt = statSync(join(OUT, d)).mtimeMs; } catch { /* 忽略 */ }
  if (!byName.has(name)) byName.set(name, []);
  byName.get(name).push({ dir: d, mt });
}

console.log('未加 _placement 的天线设计 → 现成产物');
console.log('');
const missing = [];
for (const n of NEED) {
  const list = (byName.get(n) || []).sort((a, b) => b.mt - a.mt);
  if (!list.length) {
    console.log(`  ✗ ${n.padEnd(26)} 没有产物（要先 build 一次才有 PnP）`);
    missing.push(n);
    continue;
  }
  const best = list[0];
  const hasPnp = existsSync(join(OUT, best.dir, 'PnP.csv'));
  console.log(`  ${hasPnp ? '✓' : '✗'} ${n.padEnd(26)} ${best.dir}  （共 ${list.length} 份产物${hasPnp ? '' : '，但缺 PnP.csv'}）`);
  if (!hasPnp) missing.push(n);
}

console.log('');
console.log(`可直接 --apply：${NEED.length - missing.length} / ${NEED.length}`);
if (missing.length) console.log('需要先构建：' + missing.join(', '));
process.exit(missing.length ? 1 : 0);
