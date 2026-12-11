// 取 fabcheck 对「天线净空带里有铜」的完整证据。
import { spawnSync } from 'node:child_process';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-231232';
const r = spawnSync(process.execPath, ['scripts/fabcheck.js', DIR], { encoding: 'utf8', timeout: 300000 });
const out = (r.stdout || '') + (r.stderr || '');
let j;
try { j = JSON.parse(out); } catch {
  // 可能前面有非 JSON 行，取第一个 { 到最后
  const i = out.indexOf('{');
  j = JSON.parse(out.slice(i));
}

console.log('  verdict:', j.verdict, ' exit:', j.exit, ' orderable:', j.orderable);
console.log('  blockers 类型:', typeof j.blockers, Array.isArray(j.blockers) ? 'len=' + j.blockers.length : '');
const arr = Array.isArray(j.blockers) ? j.blockers : [];
for (const b of arr) {
  console.log('  ─── ' + (b.id || b));
  if (typeof b === 'object') {
    console.log('     msg:', (b.message || b.msg || '').slice(0, 160));
    console.log('     detail:', JSON.stringify(b.detail || b).slice(0, 1400));
  }
}
const f = j.facts && j.facts.antennaKeepout;
if (f) {
  console.log('');
  console.log('  facts.antennaKeepout:');
  console.log('    boxMm:', JSON.stringify(f.boxMm));
  console.log('    copperHits:', f.copperHits, ' silkHits:', f.silkHits);
  for (const L of f.layers || []) {
    console.log(`    ${L.layer} copper=${L.copper} segHits=${L.segHits}/${L.segs} flashHits=${L.flashHits}/${L.flash}`);
  }
}
