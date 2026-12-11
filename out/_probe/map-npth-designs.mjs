// 把这 6 个「有 NPTH 柱 + 仍有 Slot 叶子」的设计，映射到 designs/*.json，
// 并看它们当前的 fabcheck 阻断是什么。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const TARGETS = [
  'ESP32S3_Wireless_Mic_V3',
  'ESP32S3_Wireless_Mic',
  'REAL_143856',
  'ESP32S3_Wireless_Mic_V6a',
  'ESP32S3_Wireless_Mic_V4',
  'USBC_Power_ESD',
];

// 建 design name → designs/*.json 映射
const designFiles = readdirSync('designs').filter((f) => f.endsWith('.json'));
const nameToFile = new Map();
for (const f of designFiles) {
  try {
    const j = JSON.parse(readFileSync(join('designs', f), 'utf8'));
    if (j.name) nameToFile.set(j.name, f);
  } catch { /* 跳过坏 JSON */ }
}

console.log(`designs/ 下有 ${designFiles.length} 个 json，其中 ${nameToFile.size} 个带 name 字段\n`);

// 每个目标：最新产物目录 + fabcheck 阻断
const dirs = readdirSync('out').filter((d) => !d.startsWith('_') && d !== 'latest');
const latest = new Map();
for (const d of dirs) {
  try {
    const s = JSON.parse(readFileSync(join('out', d, '_design.snapshot.json'), 'utf8'));
    if (!s || !s.name) continue;
    if (!TARGETS.includes(s.name)) continue;
    const prev = latest.get(s.name);
    if (!prev || d > prev) latest.set(s.name, d);
  } catch { /* 跳过 */ }
}

console.log('目标'.padEnd(28) + '设计文件'.padEnd(34) + '最新产物'.padEnd(38) + 'fabcheck');
console.log('-'.repeat(120));
for (const t of TARGETS) {
  const f = nameToFile.get(t);
  const dir = latest.get(t);
  let fc = '-';
  let blockers = [];
  if (dir) {
    // 用 spawnSync 而不是 execFileSync —— 后者在 exit 1 时**抛异常**，
    // 而 exit 1 在这里正是我们要读的数据（不是错误）。
    const r = spawnSync(process.execPath, ['scripts/fabcheck.js', `out/${dir}`],
      { encoding: 'utf8', timeout: 300000 });
    fc = `exit ${r.status}`;
    try {
      const j = JSON.parse((r.stdout || '').slice((r.stdout || '').indexOf('{')));
      blockers = Array.isArray(j.blockers) ? j.blockers.map((b) => b.id) : [];
    } catch {
      fc += ' (解析失败)';
    }
  }
  console.log(t.slice(0, 26).padEnd(28)
    + String(f || '★ 无对应设计文件').padEnd(34)
    + String(dir || '-').slice(0, 36).padEnd(38)
    + fc);
  if (blockers.length) console.log(`    阻断: ${[...new Set(blockers)].join(', ')}`);
}
