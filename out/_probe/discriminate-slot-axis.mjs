// 判别槽的朝向：用 DRC 叶子的 `cur`（实测间距）去比对 4 种假设。
//
// slots[] 遥测给出精确几何（at / rot=180 / d=31.496 / len），
// 唯一缺的是「len 沿 X 还是沿 Y」。4 种假设：
//   H1 rot=180 ⇒ len 沿 X（矩形，180° 旋转不变）
//   H2 rot=180 ⇒ len 沿 Y
//   H3 沿 X，但以「槽中心到叶子」的最近点算距离，比对 cur
//   H4 沿 Y，同上
//
// 判据：对每个叶子，算它到矩形的最短距离 dist；
//   DRC 报的是「间距不足」，所以 cur ≈ dist - (铜的半径/线宽一半) 或 cur ≈ dist。
//   若某个假设下 dist 普遍与 cur + something 一致 → 该假设成立。
//
// 注意：叶子坐标很可能是**违规对象**（走线端点）的位置，不是槽边界上的最近点。
// 那么 dist 应当 ≈ need(12) 左右，因为 DRC 只在间距 < need 时报。
// 这条可用来判别：正确假设下 4 个叶子的 dist 都应「略小于 12」或「在 12 附近」。
const SLOTS = [
  { name: 'S1', x: 247, y: -126, len: 47.244 },
  { name: 'S2', x: 247, y: -290, len: 59.055 },
  { name: 'S3', x: 587, y: -290, len: 59.055 },
  { name: 'S4', x: 587, y: -126, len: 47.244 },
];
const D = 31.496;
const NEED = 12;
const DRC = [
  { x: 515, y: -270, cur: 3, layer: 'Top' },
  { x: 295, y: -252, cur: 12, layer: 'Top' },
  { x: 291, y: -270, cur: 0, layer: 'Top' },
  { x: 519, y: -282, cur: 5, layer: 'Bottom' },
];

const boxOf = (s, axis) => {
  const half = s.len / 2, halfD = D / 2;
  return axis === 'x'
    ? { x0: s.x - half, x1: s.x + half, y0: s.y - halfD, y1: s.y + halfD }
    : { x0: s.x - halfD, x1: s.x + halfD, y0: s.y - half, y1: s.y + half };
};

const distToBox = (b, p) => {
  const dx = Math.max(b.x0 - p.x, 0, p.x - b.x1);
  const dy = Math.max(b.y0 - p.y, 0, p.y - b.y1);
  return Math.hypot(dx, dy);
};

for (const axis of ['x', 'y']) {
  console.log('='.repeat(78));
  console.log(`假设 H-${axis}：len 沿 ${axis.toUpperCase()}（rot=180）`);
  let sumAbs = 0, n = 0;
  for (const p of DRC) {
    // 找最近的槽
    let best = null;
    for (const s of SLOTS) {
      const b = boxOf(s, axis);
      const d = distToBox(b, p);
      if (!best || d < best.d) best = { s, b, d };
    }
    const excess = best.d - p.cur;
    sumAbs += Math.abs(excess); n++;
    console.log(`  叶子 (${String(p.x).padStart(3)},${String(p.y).padStart(4)}) cur=${String(p.cur).padStart(2)}`
      + ` → 最近 ${best.s.name} dist=${best.d.toFixed(1)}`
      + `  dist-cur=${excess.toFixed(1)}`
      + `  ${Math.abs(excess) < 3 ? '← 吻合' : ''}`);
  }
  console.log(`  平均 |dist - cur| = ${(sumAbs / n).toFixed(2)}  ${sumAbs / n < 5 ? '★★ 强吻合' : (sumAbs / n < 15 ? '一般' : '不符')}`);
  console.log('');
}

// 另一条独立线索：槽 rot=180 而 d < len，说明这是「长圆孔」。
// TYPE-C 壳体的 GND 脚通常是**横向**长圆孔（沿板子横向，即 X），
// 因为连接器本体宽、脚在两侧。但 esp32-usbc 板宽 1750 mil，
// S1/S4 的 x=247 与 587 相距 340 mil，正是 TYPE-C 壳体两侧脚的间距。
// 若槽沿 X 长 47~59 mil，两只脚的槽在 x 上会各自向中心延伸 —— 合理。
console.log('='.repeat(78));
console.log('几何常识核对：');
console.log(`  S1 与 S4 的 x 相距 ${587 - 247} mil —— TYPE-C 壳体两侧脚的标准间距量级`);
console.log(`  槽 d=${D} mil = ${(D * 0.0254).toFixed(2)} mm，len 47.244/59.055 mil = `
  + `${(47.244 * 0.0254).toFixed(2)}/${(59.055 * 0.0254).toFixed(2)} mm`);
console.log('  代码注释 L4691-4692 记载 DIP GND HOLE_SIZE 31.496 HOLE_LEN 59.055 '
  + '(0.8 x 1.5 mm) —— 与遥测一致，两个来源互证');
