// 231232 这个产物的开口跨度只有 7.08mm（< 连接器 8.94mm）—— 真 bug。查原因。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const D = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-231232';
console.log('=== proof.json 的 cutouts ===');
const p = JSON.parse(readFileSync(join(D, 'enclosure', 'proof.json'), 'utf8'));
for (const c of p.cutouts || []) {
  console.log(`  ${JSON.stringify(c, null, 1)}`);
}

console.log('\n=== PnP 里的 J1 / USB1 ===');
const lines = readFileSync(join(D, 'PnP.csv'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const hdr = lines[0].split(',');
const iDes = hdr.indexOf('Designator');
const iFp = hdr.indexOf('Footprint');
console.log(`  列: des=${iDes} fp=${iFp} (${hdr[iFp]})`);
for (const line of lines.slice(1)) {
  const f = line.split(',');
  if (/^USB|^J1/i.test(f[iDes])) {
    console.log(`  ${f[iDes]}  footprint="${f[iFp]}"`);
  }
}

console.log('\n=== 与已通过的 011126 对比 ===');
const D2 = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126';
const p2 = JSON.parse(readFileSync(join(D2, 'enclosure', 'proof.json'), 'utf8'));
for (const c of p2.cutouts || []) {
  console.log(`  ${c.des}  side=${c.side}  sx=${c.sx}  footprint="${c.footprint}"  width=${c.width}`);
}
const lines2 = readFileSync(join(D2, 'PnP.csv'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const hdr2 = lines2[0].split(',');
const iDes2 = hdr2.indexOf('Designator');
const iFp2 = hdr2.indexOf('Footprint');
for (const line of lines2.slice(1)) {
  const f = line.split(',');
  if (/^USB|^J1/i.test(f[iDes2])) {
    console.log(`  ${f[iDes2]}  footprint="${f[iFp2]}"`);
  }
}

console.log('\n=== 结论 ===');
console.log('  开口宽度规则（enclosure.mjs L311-314）：');
console.log('    TYPE-C  ⇒ width = 9.5');
console.log('    含 N P  ⇒ width = max(6.0, N*2.54+2.0)');
console.log('    其它    ⇒ width = 10.0');
console.log('  7.08 = ? 若是 N*2.54+2.0 ⇒ N = ', (7.08 - 2.0) / 2.54);
