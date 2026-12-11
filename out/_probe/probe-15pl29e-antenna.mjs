// 查 15pl29e 的天线方向矛盾：设计 rot=0 应按约定朝 +Y，闸门却报 -Y。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const D = 'out/AI_ESP32_C3_最小系统_15pl29e-20261206-141003';
const p = JSON.parse(readFileSync(join(D, 'enclosure', 'proof.json'), 'utf8'));

console.log('=== proof.json 的 plan 关键字段 ===');
const k = ['boardMm', 'outerMm', 'baseH', 'antennas', 'antenna', 'antennaSide'];
for (const x of k) {
  if (p.plan && p.plan[x] !== undefined) console.log(`  plan.${x} = ${JSON.stringify(p.plan[x])}`);
}
console.log('  plan 全部键:', Object.keys(p.plan || {}).join(', '));

console.log('\n=== proof 顶层键 ===');
console.log(' ', Object.keys(p).join(', '));

// 找任何含 antenna 的字段
function walk(o, path = '') {
  if (o === null || typeof o !== 'object') return;
  for (const [kk, vv] of Object.entries(o)) {
    const np = path ? `${path}.${kk}` : kk;
    if (/antenna|ant/i.test(kk)) console.log(`  ${np} = ${JSON.stringify(vv).slice(0, 160)}`);
    else if (typeof vv === 'object' && path.split('.').length < 3) walk(vv, np);
  }
}
walk(p);

console.log('\n=== 闸门怎么算 antennaSide 的 ===');
const src = readFileSync('scripts/_enclosure-verify.mjs', 'utf8').split('\n');
src.forEach((l, i) => {
  if (/antennaSide|ANT_BASE|antTip|MODULE_GEOM|朝外/.test(l)) {
    console.log(`  L${String(i + 1).padStart(3)}: ${l.trim().slice(0, 118)}`);
  }
});
