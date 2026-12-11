// 决定性验算：芯片是否真的悬出？按两条边分别算。
import { readFileSync } from 'node:fs';

const D = 'out/AI_ESP32_C3_最小系统_15pl29e-20261208-024530';
const lg = JSON.parse(readFileSync(`${D}/_log.json`, 'utf8'));
const v = (lg.entries || []).find((e) => e && e.s === 'antennaKeepout').v;
const od = v.overhangDetail;

console.log('实测数据（来自本次构建的 antennaKeepout 遥测）：');
console.log(`  器件 ${od.des}  y 范围 [${od.partMinY}, ${od.partMaxY}]`);
console.log(`  净空盒 y[${v.box[1]}, ${v.box[3]}]`);
console.log(`  板下边 bMinY = ${od.boardMinY}（板高 1375 + 5mil 线宽）`);
console.log('');
console.log('净空盒贴哪条边？');
const H = 1375;
console.log(`  盒 y1=${v.box[3]}，上边 y=0 → |${v.box[3]} - 0| = ${Math.abs(v.box[3])} mil`
  + ` ⇒ ${Math.abs(v.box[3]) < 20 ? '**贴上边**' : '不贴上边'}`);
console.log(`  盒 y0=${v.box[1]}，下边 y=-${H} → |${v.box[1]} + ${H}| = ${Math.abs(v.box[1] + H)} mil`
  + ` ⇒ ${Math.abs(v.box[1] + H) < 20 ? '贴下边' : '**不贴下边**'}`);
console.log('');
console.log('两个方向各算一次：');
const topOver = od.partMaxY - 5;   // 板上边实测 ≈ +5（5mil 线宽）
const botOver = od.boardMinY - od.partMinY;
console.log(`  朝上（贴顶边）: partMaxY - 板上边 = ${od.partMaxY} - 5 = ${topOver.toFixed(1)} mil`
  + ` ⇒ ${topOver > 0 ? '**悬出 ✓**' : '埋入 ✗'}`);
console.log(`  朝下（贴底边）: bMinY - partMinY = ${od.boardMinY} - ${od.partMinY} = ${botOver.toFixed(1)} mil`
  + ` ⇒ ${botOver > 0 ? '悬出 ✓' : '**埋入 ✗**'}`);
console.log('');
console.log('结论：');
console.log(`  净空盒贴上边、器件朝上、悬出 ${topOver.toFixed(1)} mil —— **几何是对的**。`);
console.log(`  现算法无条件用底边公式（bMinY - partMinY），算出 ${botOver.toFixed(1)} ⇒ 误判为埋入。`);
console.log('');
console.log('对照 13pc12u（通过的）：');
const lg2 = JSON.parse(readFileSync('out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126/_log.json', 'utf8'));
const v2 = (lg2.entries || []).find((e) => e && e.s === 'antennaKeepout').v;
const od2 = v2.overhangDetail;
console.log(`  净空盒 y[${v2.box[1]}, ${v2.box[3]}] 贴下边（-1375）`);
console.log(`  器件 y[${od2.partMinY}, ${od2.partMaxY}]`);
console.log(`  底边公式: ${od2.boardMinY} - ${od2.partMinY} = ${(od2.boardMinY - od2.partMinY).toFixed(1)} ⇒ 悬出 ✓`);
console.log('  → 它贴下边，所以底边公式正好对它有效。**算法只在贴底边时正确。**');
