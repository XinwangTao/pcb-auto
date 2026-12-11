// 致命问题：020725 的叶子为 0，但我的禁布盒位置是错的（差 300 mil）。
// 那么叶子为什么归零？必须查清 —— 不能因为「叶子没了」就认定是我的盒子起效。
//
// 三个可能：
//   A. 板尺寸变了（1875×1500 → 1500×1200），布线结果本来就不同，Slot 叶子自然没了
//   B. 盒子位置虽错但恰好罩住了别的东西，起了意外的阻碍作用
//   C. 静态电气审计修复（noConnect）+ 别的原因
//
// 关键证据：改动前的同一份设计（1500×1200）构建过吗？
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
}).filter((d) => /USBC_Power_ESD|d12-usbc/.test(d)).sort();

console.log('所有 USBC_Power_ESD 产物：');
console.log('目录'.padEnd(42) + '板尺寸'.padEnd(14) + '叶子'.padEnd(8) + 'copperVoids');
console.log('-'.repeat(96));
for (const d of dirs) {
  let w = '?', h = '?', leaves = '?', cv = '-';
  try {
    const rj = JSON.parse(readFileSync(join(OUT, d, '_run.json'), 'utf8'));
    w = rj.boardWidthMil; h = rj.boardHeightMil;
    if (rj.gates && Number.isFinite(rj.gates.drcLeafCount)) leaves = rj.gates.drcLeafCount;
  } catch { /* no _run */ }
  try {
    const lg = JSON.parse(readFileSync(join(OUT, d, '_log.json'), 'utf8'));
    const c = (lg.entries || []).find((e) => e && e.s === 'copperVoids');
    if (c && c.v) cv = `declared=${c.v.declared} built=${c.v.built}`;
  } catch { /* no log */ }
  console.log(d.slice(0, 40).padEnd(42) + `${w}×${h}`.padEnd(14) + String(leaves).padEnd(8) + cv);
}

console.log('');
console.log('=== 关键：020644 / 020705 这两次失败的运行有没有 _log.json 记录板尺寸 ===');
for (const d of ['USBC_Power_ESD-20261208-020644', 'USBC_Power_ESD-20261208-020705']) {
  console.log(`  ${d}:`);
  try {
    const s = JSON.parse(readFileSync(join(OUT, d, '_design.snapshot.json'), 'utf8'));
    console.log(`    _design.snapshot boardW=${s.boardWidthMil} boardH=${s.boardHeightMil}`
      + ` _copperVoids=${JSON.stringify((s._copperVoids || []).map((v) => [v.x0, v.y0, v.x1, v.y1]))}`);
  } catch { console.log('    无 _design.snapshot.json'); }
}

console.log('');
console.log('=== git 历史：d12-usbc-typec.json 的板尺寸改过吗 ===');
