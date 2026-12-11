// 修复后 slotHoleUsed 为什么消失？是回归还是预期？
import { readFileSync, existsSync } from 'node:fs';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-003234';
const lg = JSON.parse(readFileSync(DIR + '/_log.json', 'utf8'));
const ent = lg.entries || [];

console.log('=== 全部事件名（按出现顺序去重）===');
const seen = [];
for (const e of ent) if (e && e.s && !seen.includes(e.s)) seen.push(e.s);
console.log(seen.join(', '));

console.log('\n=== 与 slot / geo / clearance 相关的事件 ===');
const rel = ent.filter((e) => e && /slot|geo|clear|drc/i.test(String(e.s)));
for (const e of rel) {
  const s = JSON.stringify(e.v);
  console.log(`  ${String(e.s).padEnd(28)} ${s.slice(0, 260)}`);
}

console.log('\n=== 特别检查：是否有错误事件 ===');
const errs = ent.filter((e) => e && /err|Err|fail|Fail/.test(String(e.s)));
if (!errs.length) console.log('  （无错误事件）');
for (const e of errs) console.log(`  ${e.s}: ${JSON.stringify(e.v).slice(0, 200)}`);

console.log('\n=== 对照：修复前 233329 的同类事件 ===');
const DIR2 = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-233329';
if (existsSync(DIR2)) {
  const lg2 = JSON.parse(readFileSync(DIR2 + '/_log.json', 'utf8'));
  const ent2 = lg2.entries || [];
  const rel2 = ent2.filter((e) => e && /slotHoleUsed|slotGeoCmp|slotPad|slotGeoErr/.test(String(e.s)));
  for (const e of rel2) console.log(`  ${String(e.s).padEnd(28)} ${JSON.stringify(e.v).slice(0, 300)}`);
}

console.log('\n=== 修复后是否有 slotGeoCmp ===');
const cmp = ent.filter((e) => e && e.s === 'slotGeoCmp');
console.log(`  ${cmp.length} 条`);
for (const e of cmp.slice(0, 2)) {
  const v = e.v || {};
  console.log(`  obBBox=${JSON.stringify(v.obBBox)} obWH=${JSON.stringify(v.obWH)} viol=${JSON.stringify(v.viol)}`);
  console.log(`  violInFabricatedBox=${v.violInFabricatedBox} violInRealHole=${v.violInRealHole}`);
  for (const n of (v.nearest || [])) {
    console.log(`    nearest num=${n.num} xy=${JSON.stringify(n.xy)} rot=${n.rot} `
      + `holeD=${n.holeD} holeLen=${n.holeLen} horiz=${n.horiz}`);
    console.log(`      holeBox=${JSON.stringify(n.holeBox)}`);
    if (n.padBox) console.log(`      padBox=${JSON.stringify(n.padBox)}`);
    if (n.box) console.log(`      box=${JSON.stringify(n.box)}`);
  }
}
