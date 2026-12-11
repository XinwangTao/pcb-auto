// 全量清点：哪些设计带天线模组，它们的摆放是否已修好。
//
// 目标第 1 条要求「模组天线贴板边或悬出」。上一轮只修了 esp32-usbc 与
// esp32-usbc-esd 两块，其余带模组的设计还没动过 ——
// 「修好两块」不等于「这条规则守住了」。
//
// ⚠ 设计 JSON 的元件形状是 { des, lcsc, value }，**没有** device / footprint
//   （那两个字段是 PnP.csv 里才有的）。第一版脚本按 device/footprint 取键，
//   对 65 个设计全部返回「0 个带天线模组」—— 一个空集，看起来像「这条规则
//   在本仓库不适用」。实际上是因为取错了键名。这里改用 value + lcsc。
//
// 用法: node out/_probe/scan-antenna-designs.mjs
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { moduleGeom } from '../../scripts/enclosure.mjs';

const MODULE_RE = /ESP32|ESP8266|WROOM|WROVER/i;
const DIR = 'designs';
const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));

const rows = [];
for (const f of files) {
  let d;
  try { d = JSON.parse(readFileSync(join(DIR, f), 'utf8')); } catch { continue; }
  const comps = d.components || [];
  const ants = [];
  for (const c of comps) {
    const hay = [c.value, c.lcsc, c.des, c.device, c.footprint].filter(Boolean).join(' ');
    if (!MODULE_RE.test(hay)) continue;
    const g = moduleGeom(hay);
    ants.push({ des: c.des, hay: hay.slice(0, 60), geom: g ? 'yes' : 'NO-GEOM' });
  }
  if (!ants.length) continue;

  const W = d.boardWidthMil, H = d.boardHeightMil;
  const place = d._placement ? Object.keys(d._placement).length : 0;
  const firstAnt = ants[0];
  const u = d._placement ? d._placement[firstAnt.des] : null;

  rows.push({
    file: f,
    ants,
    board: W + '×' + H,
    place,
    u1Rot: u ? u.rot : null,
    u1: u ? `(${u.x}, ${u.y})` : '-',
  });
}

console.log(`带天线模组的设计：${rows.length} 个（分母 = designs/ 下 ${files.length} 个 JSON）`);
console.log('');
if (!rows.length) {
  console.log('  一个都没有 —— 这条规则在本仓库当前语料上是空集');
  process.exit(0);
}

const fixed = rows.filter((r) => r.place > 0);
const unfixed = rows.filter((r) => r.place === 0);
const noGeom = rows.filter((r) => r.ants.some((a) => a.geom === 'NO-GEOM'));

console.log(`  已加显式摆放（_placement）：${fixed.length}`);
for (const r of fixed) {
  console.log(`    ✓ ${r.file.padEnd(32)} 板 ${r.board.padEnd(12)} ${r.ants[0].des} rot=${r.u1Rot} @ ${r.u1}`);
}
console.log('');
console.log(`  未加（靠 autoLayout，天线朝向不可控）：${unfixed.length}`);
for (const r of unfixed) {
  console.log(`    ✗ ${r.file.padEnd(32)} 板 ${r.board.padEnd(12)} ${r.ants.map((a) => a.des + ':' + a.hay).join(' | ')}`);
}
if (noGeom.length) {
  console.log('');
  console.log(`  ⚠ 封装不在几何表里（天线位置无法判定，闸门会报 unknown）：${noGeom.length}`);
  for (const r of noGeom) console.log(`      ${r.file}  ${r.ants.filter((a) => a.geom === 'NO-GEOM').map((a) => a.hay).join(' | ')}`);
}

console.log('');
if (unfixed.length) {
  console.log(`待办：对上面 ${unfixed.length} 个跑 node scripts/antenna-placement.mjs <design> <run-dir> --apply`);
  console.log('（需要一份产物目录才能读 PnP 实测坐标）');
  process.exit(1);
}
console.log('全部带天线模组的设计都有显式摆放表');
process.exit(0);
