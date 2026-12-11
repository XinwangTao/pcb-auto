// 量清影响范围：多少设计声明了绝对坐标？多少产物板尺寸与声明不符？
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DESIGNS = 'designs';
const OUT = 'out';

// ① 统计声明了绝对坐标机制的设计
const withAbs = [];
for (const f of readdirSync(DESIGNS).filter((x) => x.endsWith('.json') && !x.startsWith('_'))) {
  let j;
  try { j = JSON.parse(readFileSync(join(DESIGNS, f), 'utf8')); } catch { continue; }
  const mech = [];
  if (j._placement && Object.keys(j._placement).length) mech.push('_placement');
  if (j._antennaKeepout) mech.push('_antennaKeepout');
  if ((j._copperVoids || []).length) mech.push('_copperVoids');
  if (!mech.length) continue;
  withAbs.push({ file: f, name: j.name, w: j.boardWidthMil, h: j.boardHeightMil, mech });
}

console.log(`designs/ 下声明了绝对坐标机制的设计：${withAbs.length} / ${readdirSync(DESIGNS).filter((x) => x.endsWith('.json')).length}`);
console.log('');

// ② 每个设计的产物：板尺寸是否等于声明
const byName = new Map();
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  let name = null, w = null, h = null;
  try {
    const s = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8'));
    name = s.name || null;
  } catch { /* */ }
  if (!name) { const m = d.match(/^(.+)-\d{8}-\d{6}$/); if (m) name = m[1]; }
  if (!name) continue;
  try {
    const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    w = r.boardWidthMil; h = r.boardHeightMil;
  } catch { /* 无 _run.json */ }
  if (!byName.has(name)) byName.set(name, []);
  byName.get(name).push({ d, w, h });
}

let match = 0, mismatch = 0, noArt = 0, noRun = 0;
const mismatches = [];
for (const a of withAbs) {
  const arts = (byName.get(a.name) || []).filter((x) => x.w !== null);
  if (!arts.length) {
    noArt++;
    continue;
  }
  // 看最新一份
  arts.sort((x, y) => y.d.localeCompare(x.d));
  const latest = arts[0];
  if (latest.w === a.w && latest.h === a.h) match++;
  else {
    mismatch++;
    mismatches.push({ ...a, art: latest.d, aw: latest.w, ah: latest.h });
  }
}

console.log('产物板尺寸 vs 设计声明：');
console.log(`  一致:        ${match} / ${withAbs.length}`);
console.log(`  不一致:      ${mismatch} / ${withAbs.length}`);
console.log(`  无产物:      ${noArt} / ${withAbs.length}`);
console.log('');
if (mismatches.length) {
  console.log('板尺寸不一致的（这些产物的绝对坐标全部失效）：');
  console.log('  ' + '设计'.padEnd(30) + '声明'.padEnd(14) + '产物'.padEnd(14) + '机制');
  console.log('  ' + '-'.repeat(84));
  for (const m of mismatches) {
    console.log('  ' + String(m.name).slice(0, 28).padEnd(30)
      + `${m.w}×${m.h}`.padEnd(14) + `${m.aw}×${m.ah}`.padEnd(14) + m.mech.join(','));
    console.log(`     产物: ${m.art}`);
  }
}

// ③ 反向：产物板尺寸不一致的，有几个已经报错 / 有几个还是绿的
console.log('');
console.log('这些不一致的产物里，有几个已经因为坐标失效而报错：');
let errored = 0, silentGreen = 0;
for (const m of mismatches) {
  try {
    const r = JSON.parse(readFileSync(join(OUT, m.art, '_run.json'), 'utf8'));
    const errs = (r.gates && r.gates.errorList) || [];
    const coordErr = errs.filter((e) => /antennaKeepout|copperVoid|placement|板边|禁区/.test(e));
    if (coordErr.length) { errored++; console.log(`  ✓ 已报错: ${m.art.slice(-24)}`); coordErr.forEach((e) => console.log(`      ${e}`)); }
    else { silentGreen++; console.log(`  ⚠ 未报错（坐标可能已错但没人发现）: ${m.art.slice(-24)}`); }
  } catch { /* */ }
}
console.log(`  → 已报错 ${errored} / ${mismatches.length}，静默 ${silentGreen} / ${mismatches.length}`);
