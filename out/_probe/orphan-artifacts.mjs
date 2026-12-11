// 孤儿产物普查：out/ 里有多少产物没有对应的 designs/*.json？
// 这些产物永远无法重建，它们的失败会永久污染「通过率」分母。
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const DESIGNS = 'designs';

// 设计名集合
const designNames = new Set();
const nameToFile = new Map();
for (const f of readdirSync(DESIGNS).filter((x) => x.endsWith('.json') && !x.startsWith('_'))) {
  try {
    const j = JSON.parse(readFileSync(join(DESIGNS, f), 'utf8'));
    if (j.name) { designNames.add(j.name); nameToFile.set(j.name, f); }
  } catch { /* */ }
}

export function census() {
  const rows = [];
  for (const d of readdirSync(OUT)) {
    if (d.startsWith('_') || d === 'latest') continue;
    const full = join(OUT, d);
    try { if (!statSync(full).isDirectory()) continue; } catch { continue; }

    // 设计名：优先快照，退回目录名
    let name = null;
    try {
      const s = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8'));
      name = s.name || null;
    } catch { /* */ }
    if (!name) { const m = d.match(/^(.+)-\d{8}-\d{6}$/); if (m) name = m[1]; }
    if (!name) continue;

    // 板尺寸
    let w = null, h = null;
    try {
      const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
      w = r.boardWidthMil; h = r.boardHeightMil;
    } catch { /* */ }

    // 天线遥测
    let overhang = null, edge = null, detail = null;
    try {
      const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
      const ak = (lg.entries || []).find((e) => e && e.s === 'antennaKeepout');
      if (ak && ak.v && ak.v.overhangMil !== undefined && ak.v.overhangMil !== null) {
        overhang = ak.v.overhangMil;
        edge = ak.v.overhangDetail ? ak.v.overhangDetail.antennaEdge : null;
        detail = ak.v.overhangDetail || null;
      }
    } catch { /* */ }

    rows.push({ dir: d, name, w, h, overhang, edge, detail,
      hasDesign: designNames.has(name) });
  }
  return { rows, designNames };
}

if (process.argv[1] && process.argv[1].endsWith('orphan-artifacts.mjs')) {
  const { rows, designNames } = census();
  const orphan = rows.filter((r) => !r.hasDesign);
  const alive = rows.filter((r) => r.hasDesign);

  console.log('孤儿产物普查');
  console.log('='.repeat(80));
  console.log(`  扫描时刻：${new Date().toISOString()}`);
  console.log(`  designs/ 里的设计名：${designNames.size}`);
  console.log(`  out/ 里有设计名的产物：${rows.length}`);
  console.log(`    有对应设计文件：${alive.length}`);
  console.log(`    **孤儿（设计文件不存在）：${orphan.length}**`);
  console.log('');

  // 孤儿里有多少在「天线埋入」上失败
  const orphanBuried = orphan.filter((r) => r.overhang !== null && r.overhang <= 0);
  console.log(`  孤儿产物里带 antennaKeepout 遥测的：${orphan.filter((r) => r.overhang !== null).length}`);
  console.log(`  其中被判埋入（overhang<=0）：${orphanBuried.length}`);
  console.log('');

  if (orphanBuried.length) {
    console.log('  孤儿 + 埋入（永远无法修复，因为设计文件没了）：');
    for (const r of orphanBuried) {
      console.log(`    ${r.name}`);
      console.log(`      ${r.dir}`);
      console.log(`      板 ${r.w}×${r.h}  overhang=${r.overhang}  贴边=${r.edge || '?'}`);
    }
    console.log('');
  }

  // 按设计名聚合孤儿
  const byName = new Map();
  for (const r of orphan) {
    if (!byName.has(r.name)) byName.set(r.name, []);
    byName.get(r.name).push(r);
  }
  console.log(`  孤儿产物涉及 ${byName.size} 个已不存在的设计名：`);
  for (const [n, arr] of [...byName.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const buried = arr.filter((r) => r.overhang !== null && r.overhang <= 0).length;
    console.log(`    ${n.padEnd(34)} ${String(arr.length).padStart(3)} 个产物`
      + (buried ? `  (${buried} 个埋入)` : ''));
  }
}
