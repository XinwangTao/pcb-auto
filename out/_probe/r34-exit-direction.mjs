// 关键判断：5V 焊盘从哪一侧出线才不穿过 GND 焊盘？
//
// 几何事实：
//   GND(e36) 中心 y=-2434，box y 范围 [-2445.827, -2422.204]，高 23.62
//   5V (e37) 中心 y=-2465.5
//   两者中心距 31.5 mil
//   GND 下边缘 -2445.827，5V 上边缘 ≈ -2465.5 + 11.81 = -2453.69
//   ⇒ 两者之间只有 7.9 mil 空隙
//
// 而 need = 5.98，5V 走线半宽 5 ⇒ 走线边缘要在 GND 边缘外 5.98
//   ⇒ 5V 走线中心至少要在 -2445.827 - 5.98 - 5 = -2456.81 以下
//   而 5V 焊盘中心在 -2465.5 ⇒ 走线中心 -2456.81 在焊盘上方 8.7 mil，可行
//
// 但实测走线端点在 (110.474, -2440.184) —— **y=-2440 比 GND 下边缘 -2445.8 还高**，
// 也就是说走线端点跑到了 GND 焊盘的 y 范围内！
//
// ⇒ 5V 走线是从焊盘的 **-x 侧**向 +y（上方）引出，直接撞进 GND 焊盘。
//   正确方向应该是向 -y（下方）或 +x（右侧）引出。
//
// 这不是「净距参数不够」，是**出线方向错了**。
import { readFileSync } from 'node:fs';

// 探针实测
const TRACKS = [
  { id: '76de0e84f7d76907', x1: 136.0645, y1: -2461.8375, x2: 126.222, y2: -2451.995, w: 10, net: '5V' },
  { id: 'ffd12c1113f41fe3', x1: 108.5055, y1: -2442.1525, x2: 110.474, y2: -2440.184, w: 10, net: '5V' },
  { id: 'b4dc6dfcb75e629a', x1: 122.285, y1: -2451.995, x2: 110.474, y2: -2440.184, w: 10, net: '5V' },
  { id: 'e6546e719459e8fd', x1: 108.5055, y1: -2456.1368, x2: 108.5055, y2: -2442.1525, w: 6.5, net: '5V' },
];

const GND = { x0: 111.001, y0: -2445.827, x1: 162.181, y1: -2422.204 };
const V5 = { x: 136.6, y: -2465.5, hw: 11.81 };   // 假设同 GND 高度
const NEED = 5.98;

console.log('=== GND 焊盘与 5V 焊盘的 y 关系 ===');
console.log(`  GND:  y [${GND.y0.toFixed(3)}, ${GND.y1.toFixed(3)}]  高 ${(GND.y1 - GND.y0).toFixed(2)}`);
console.log(`  5V :  中心 y=${V5.y}，若同高则 y [${(V5.y - V5.hw).toFixed(3)}, ${(V5.y + V5.hw).toFixed(3)}]`);
const gapBetween = GND.y0 - (V5.y + V5.hw);
console.log(`  两者间隙: ${gapBetween.toFixed(2)} mil`);
console.log('');
console.log(`  5V 走线中心要满足距 GND 边缘 >= ${NEED}，且走线半宽 5：`);
const minCenterY = GND.y0 - NEED - 5;
console.log(`    ⇒ 走线中心 y <= ${minCenterY.toFixed(2)}`);
console.log(`    而 5V 焊盘中心 y = ${V5.y}`);
console.log(`    ⇒ 走线可以在焊盘上方 ${(minCenterY - V5.y).toFixed(2)} mil 处，可行`);
console.log('');

console.log('=== 实测 4 条走线的端点 y 值 vs 安全线 ===');
for (const t of TRACKS) {
  const ok1 = t.y1 <= minCenterY;
  const ok2 = t.y2 <= minCenterY;
  console.log(`  ${t.id.slice(-8)}  w=${t.w}`);
  console.log(`    (${t.x1}, ${t.y1})   ${ok1 ? '✓' : '✗ 超过安全线'}  (差 ${(t.y1 - minCenterY).toFixed(2)})`);
  console.log(`    (${t.x2}, ${t.y2})   ${ok2 ? '✓' : '✗ 超过安全线'}  (差 ${(t.y2 - minCenterY).toFixed(2)})`);
}
console.log('');

console.log('=== 判定 ===');
const badEnds = TRACKS.flatMap((t) => [
  { id: t.id.slice(-8), x: t.x1, y: t.y1, d: t.y1 - minCenterY },
  { id: t.id.slice(-8), x: t.x2, y: t.y2, d: t.y2 - minCenterY },
]).filter((p) => p.d > 0);
console.log(`  端点超过安全线的: ${badEnds.length} / ${TRACKS.length * 2}`);
for (const p of badEnds) {
  console.log(`    ${p.id} (${p.x}, ${p.y})  超出 ${p.d.toFixed(2)} mil`);
}
console.log('');
console.log('  ⇒ 5V 走线从焊盘 **向上（+y）** 引出，直接撞进 GND 焊盘。');
console.log('    正确方向是向 -y（下）或 +x（右，远离 GND 左边缘）。');
console.log('');
console.log('  这不是净距参数问题，是**出线方向错误**。');
console.log('  净距参数调多大都没用 —— 因为线段本身就压在障碍物上。');
