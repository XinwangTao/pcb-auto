// 精确核实：那 5 条深埋记录是否真的被 antenna-overhang-consistency 排除在外？
//
// 代码事实（antenna-overhang-consistency.mjs）：
//   L131  for (const r of withEdge.sort(...))     ← 只遍历带 antennaEdge 的
//   L160  if (withoutEdge.length) { ...只打印前 8 条，不判定... }
//
// 而 withEdge 的定义需要 overhangDetail.antennaEdge 存在。
// 上一个探针显示那 5 条深埋记录的 edge 全是 null ⇒ 它们落在 withoutEdge 里。
//
// 若成立，这就是「读不到输入就保持沉默」的实例：
//   天线深埋 15~91mm 的产物，因为缺 antennaEdge 字段，**从未被判定过**。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const MM2MIL = 39.3700787;
const BAD_MIL = 8.0 * MM2MIL;

const withEdge = [];
const withoutEdge = [];
const noDetail = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  for (const e of (lg.entries || [])) {
    if (!e || !e.v || typeof e.v !== 'object') continue;
    if (!Number.isFinite(Number(e.v.overhangMil))) continue;
    const det = e.v.overhangDetail || null;
    const rec = { dir: d, mil: Number(e.v.overhangMil), detail: det };
    if (!det) { noDetail.push(rec); continue; }
    if (det.antennaEdge) withEdge.push(rec); else withoutEdge.push(rec);
  }
}

const all = [...withEdge, ...withoutEdge, ...noDetail];
console.log('=== 复现闸门的分组（分母 ' + all.length + ' 条 overhangMil 记录）===');
console.log(`  withEdge（带 antennaEdge，被 L131 判定）: ${withEdge.length}`);
console.log(`  withoutEdge（缺 antennaEdge，只打印不判定）: ${withoutEdge.length}`);
console.log(`  无 overhangDetail: ${noDetail.length}`);
console.log('');

const deep = all.filter((r) => r.mil < -BAD_MIL);
console.log(`=== 深度埋入（<-${BAD_MIL.toFixed(0)} mil）共 ${deep.length} 条，落在哪一组？===`);
let deepInWith = 0;
let deepInWithout = 0;
for (const r of deep) {
  const grp = withEdge.includes(r) ? 'withEdge（会被判定）'
    : withoutEdge.includes(r) ? '**withoutEdge（不被判定）**'
      : '无 detail（不被判定）';
  if (withEdge.includes(r)) deepInWith++; else deepInWithout++;
  console.log(`  ${r.dir.slice(-36)}`);
  console.log(`    mil=${r.mil}  ${grp}`);
}
console.log('');
console.log(`  深度埋入里：被判定 ${deepInWith} 条 / **不被判定 ${deepInWithout} 条**`);

console.log('');
console.log('=== 结论 ===');
if (deepInWithout > 0 && deepInWith === 0) {
  console.log(`  ★★ **${deepInWithout} 条天线深埋（15.4~91.5 mm）全部落在「不判定」组。**`);
  console.log('');
  console.log('    原因：它们缺 overhangDetail.antennaEdge 字段。');
  console.log('    而闸门 L131 只遍历 withEdge，L160 对 withoutEdge 只打印前 8 条、不做判定。');
  console.log('');
  console.log('    ⇒ 这是「读不到输入就保持沉默」的实例：');
  console.log('      天线被板子盖住 91mm 的产物，因为缺一个字段，从未被判定过。');
  console.log('');
  console.log('    这正是目标标准 #1「模组天线贴板边或悬出」的判定缺口。');
} else if (deepInWithout > 0) {
  console.log(`  既有被判定也有不被判定：with=${deepInWith} without=${deepInWithout}`);
} else {
  console.log('  深埋记录都在被判定组里 —— 假设不成立。');
}
