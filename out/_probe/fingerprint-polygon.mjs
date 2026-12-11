// 决定性验证：用真实观测值反推
//
// 观测：obsBox = [-263, -263, 656, 656]
// 若来自格式 B（纯数字平铺）误解析，则：
//   真实顶点坐标为 X = {全部数字}，box = [min(X), min(X), max(X), max(X)]
//   即 box 的 x0 == y0 且 x1 == y1（因为每个数字既进 vx 又进 vy）
//
// 实测 obsBox = [-263,-263,656,656]：x0==y0 (-263) 且 x1==y1 (656)！
// **这是格式 B 误解析的指纹。**
//
// 而如果是真矩形焊盘，几乎不可能恰好 x0==y0 且 x1==y1。

console.log('=== 指纹检验 ===');
const boxes = [
  { name: 'Mic_V3 那个 919 盒子', box: [-263, -263, 656, 656] },
  { name: '对照组：Mic_V3 的另一个', box: [-2446, -2446, 162, 162] },
];

for (const { name, box } of boxes) {
  const fingerprint = (box[0] === box[1]) && (box[2] === box[3]);
  console.log(`  ${name}: [${box}]`);
  console.log(`    x0==y0? ${box[0] === box[1]}   x1==y1? ${box[2] === box[3]}`
    + `   ⇒ ${fingerprint ? '**符合格式B误解析指纹**' : '不符合'}`);
  if (fingerprint) {
    const w = box[2] - box[0];
    console.log(`    误解析出的尺寸 ${w}x${w}`);
    console.log(`    真实顶点坐标范围: [${box[0]}, ${box[2]}]`);
  }
}

console.log('');
console.log('=== 两条观测都是这个形状 ===');
console.log('  clearanceSkipNoPush 两条不同的违规，obsBox 分别');
console.log('    [-263,-263,656,656]   和   [-2446,-2446,162,162]');
console.log('  **两条都满足 x0==y0 且 x1==y1**');
console.log('');
console.log('  真矩形焊盘的 bbox 恰好 x0==y0 且 x1==y1 的概率极低；');
console.log('  两条独立观测都这样就几乎不可能是巧合。');
console.log('');
console.log('=== 所以 ===');
console.log('  1. POLYGON 顶点实际是**纯数字平铺**，不是注释说的 [x,y,\'L\',...]');
console.log('  2. i++ 把坐标对错位，bbox 变成 [minAll, minAll, maxAll, maxAll]');
console.log('  3. 真实焊盘可能只有 40x40 mil，被当成 919x919 mil');
console.log('  4. 布线器以为整片区域都是铜 ⇒ 两侧都堵死 ⇒ bothSidesTried=true 后放弃');
console.log('');
console.log('  这正好解释 SMD Pad to Track 五次恒定为 7：');
console.log('  几何错了 ⇒ 修复策略恒失败 ⇒ 叶子数恒定。');
