// 决定性检查：USB-C 的 5V 出线在物理上放得下吗？
//
// 几何：
//   GND 焊盘(e36)  box y [−2445.827, −2422.204]，高 23.62
//   5V  焊盘(e37)  中心 y=−2465.5，若同高则上边缘 −2453.69
//   两者间隙 7.86 mil
//
// 一条 5V 走线要穿过这个间隙，需要：
//   净距 5.98（在 GND 一侧）+ 线宽 w（走线本身）+ 净距 5.98（在 5V 一侧）？
//   不对 —— 5V 焊盘是**同一个 net**，不需要净距。
//   只有 GND 一侧需要 5.98。
//
// 所以要求：走线边缘距 GND 边缘 >= 5.98
//   走线中心 = GND_edge + 5.98 + w/2
//   走线另一侧边缘 = GND_edge + 5.98 + w
//   必须仍在 5V 焊盘范围内或可连接到它
//
// 最小线宽 6.5 ⇒ 走线中心距 GND 下边缘 5.98+3.25 = 9.23
//   ⇒ 中心 y = −2445.827 − 9.23 = −2455.06
//   而 5V 焊盘上边缘 −2453.69
//   ⇒ 走线中心 −2455.06 **在 5V 焊盘内部**（−2477.31 ~ −2453.69）✓ 可行！
//
// 等等 —— 那为什么实测算出来不行？
// 因为实测走线是 **10 mil** 宽，不是 6.5：
//   中心 = −2445.827 − 5.98 − 5 = −2456.81
//   5V 焊盘上边缘 −2453.69 ⇒ −2456.81 在焊盘内 ✓ 仍可行！
//
// ⇒ **几何上是可行的**。问题在别处。
//
// 重新审视：实测端点 (110.474, −2440.184) —— x=110.474 在 GND 焊盘 **x 范围之外**
// （GND box x [111.001, 162.181]）。所以端点在焊盘左侧 0.527 mil，不在焊盘下方。
//
// 违规不是因为"从焊盘引出"，而是**走线横向贴着焊盘左边缘走**，
// 且线宽 10 mil ⇒ 右边缘 x = 110.474+5 = 115.474 侵入了焊盘（x>=111.001）。
//
// ⇒ 正确的修法：把这条纵向走线**向左移**，使 115.474 → <= 111.001 − 5.98 = 105.02
//   ⇒ 走线中心 x <= 100.02
//   当前 110.474 ⇒ 需要左移 10.45 mil。
//
// 这是 dogleg 应该做的事！但它失败是因为**端点被钉死**：
//   端点 (110.474,−2440.184) 是走线结点，dogleg 不动端点。
//   若把整条线左移，端点也必须左移 ⇒ 需要"结点平移"。
import { readFileSync } from 'node:fs';

const GND = { x0: 111.001, y0: -2445.827, x1: 162.181, y1: -2422.204 };
const NEED = 5.98;

console.log('=== 重新分析：违规的真实方向 ===');
console.log(`  GND 焊盘 box: x[${GND.x0}, ${GND.x1}]  y[${GND.y0}, ${GND.y1}]`);
console.log('');

const TRACKS = [
  { id: '76de0e84f7d76907', x1: 136.0645, y1: -2461.8375, x2: 126.222, y2: -2451.995, w: 10 },
  { id: 'ffd12c1113f41fe3', x1: 108.5055, y1: -2442.1525, x2: 110.474, y2: -2440.184, w: 10 },
  { id: 'b4dc6dfcb75e629a', x1: 122.285, y1: -2451.995, x2: 110.474, y2: -2440.184, w: 10 },
  { id: 'e6546e719459e8fd', x1: 108.5055, y1: -2456.1368, x2: 108.5055, y2: -2442.1525, w: 6.5 },
];

function distPtRect(px, py, r) {
  const dx = Math.max(r.x0 - px, 0, px - r.x1);
  const dy = Math.max(r.y0 - py, 0, py - r.y1);
  return Math.hypot(dx, dy);
}
// 线段到矩形的最短距离（粗略：采样 + 端点）
function distSegRect(x1, y1, x2, y2, r) {
  let best = Infinity;
  const N = 200;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    const d = distPtRect(px, py, r);
    if (d < best) best = d;
  }
  return best;
}

console.log('=== 每条走线的中心线到 GND 焊盘的距离 vs 半宽 ===');
for (const t of TRACKS) {
  const d = distSegRect(t.x1, t.y1, t.x2, t.y2, GND);
  const half = t.w / 2;
  const edgeDist = d - half;
  const ok = edgeDist >= NEED;
  console.log(`  ${t.id.slice(-8)} w=${t.w}`);
  console.log(`    中心线距焊盘 ${d.toFixed(2)} mil，半宽 ${half}`);
  console.log(`    ⇒ 铜边缘距焊盘 ${edgeDist.toFixed(2)} mil，需要 ${NEED}  ${ok ? '✓' : '✗ 违规'}`);
  if (!ok) {
    const need = NEED - edgeDist;
    console.log(`    ⇒ 需要再让开 ${need.toFixed(2)} mil`);
    // 向左移多少
    const needX = GND.x0 - NEED - half;
    const minX = Math.min(t.x1, t.x2);
    console.log(`    ⇒ 若向左平移：走线最大 x 必须 <= ${needX.toFixed(2)}，当前 ${Math.max(t.x1, t.x2).toFixed(2)}`
      + ` ⇒ 左移 ${(Math.max(t.x1, t.x2) - needX).toFixed(2)} mil`);
  }
}

console.log('');
console.log('=== 关键：这些端点能否平移？===')
console.log('  端点是走线之间的共享结点（不是焊盘）:');
console.log('    f41fe3 与 59e8fd 共享 (108.5055, -2442.1525)');
console.log('    f41fe3 与 5e629a 共享 (110.474, -2440.184)');
console.log('');
console.log('  ⇒ 可以平移，但必须**成组平移**（把共享该结点的所有走线端点一起移），');
console.log('    否则会断开连接造出 Connection Error。');
console.log('');
console.log('=== 另一个更简单的可能 ===');
console.log('  76de0e84 的端点 (136.0645, -2461.8375) 在 5V 焊盘附近（中心 136.6,-2465.5）。');
console.log('  若把 76de0e84 之外的三条（f41fe3/5e629a/59e8fd）整体左移，');
console.log('  它们与 76de0e84 的连接点 (126.222,-2451.995) 也会变 ⇒ 需一起处理。');
console.log('');
console.log('  所以这四条是一个连通链，须整体重布。');
