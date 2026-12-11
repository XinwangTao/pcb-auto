// 验证 POLYGON 顶点解析的潜在 bug。
//
// 代码（pipeline3.js L6480-6491）：
//   const vidx = raw[1];
//   for (let i = 0; i < vidx.length - 1; i++) {
//     if (typeof vidx[i] === 'number' && typeof vidx[i + 1] === 'number') {
//       vx.push(vidx[i]); vy.push(vidx[i + 1]);
//     }
//   }
//
// 注释说顶点格式是 [x, y, 'L', x, y, ...]。
// 用 i++ 遍历：
//   格式 A（含 'L'）: [x0,y0,'L',x1,y1,'L',x2,y2]
//     i=0: (x0,y0) 数字 ✓ push
//     i=1: (y0,'L') 第二个不是数字 → skip
//     i=2: ('L',x1) 第一个不是数字 → skip
//     i=3: (x1,y1) ✓ push
//     ✓ 正确
//
//   格式 B（纯数字平铺）: [x0,y0,x1,y1,x2,y2]
//     i=0: (x0,y0) ✓ push
//     i=1: (y0,x1) **两个都是数字** → 错误 push
//     i=2: (x1,y1) ✓ push
//     i=3: (y1,x2) 错误 push
//     ...
//
// 如果实际是格式 B，bbox 的 min/max 仍然覆盖所有真实坐标
// （因为每个数字都被当成 x 和 y 各用一次），所以**bbox 不会错**。
// 但那意味着 `pts` 根本不是轮廓 —— 只是一堆交错的散点。
//
// 关键：判断真实格式。用一个已知的矩形验证。

console.log('=== 用真实矩形验证两种格式的解析结果 ===');

// 假设真实矩形 4 角 (600,-250) (640,-250) (640,-210) (600,-210)
const CORNERS = [[600, -250], [640, -250], [640, -210], [600, -210]];

function parseCaseA(arr) {
  const vx = [], vy = [];
  for (let i = 0; i < arr.length - 1; i++) {
    if (typeof arr[i] === 'number' && typeof arr[i + 1] === 'number') {
      vx.push(arr[i]); vy.push(arr[i + 1]);
    }
  }
  return { vx, vy };
}

// 格式 A：含 'L' 分隔
const fmtA = [];
for (const [i, [x, y]] of CORNERS.entries()) {
  if (i > 0) fmtA.push('L');
  fmtA.push(x, y);
}
// 格式 B：纯平铺
const fmtB = CORNERS.flat();

for (const [name, arr] of [['格式A(含L)', fmtA], ['格式B(平铺)', fmtB]]) {
  const { vx, vy } = parseCaseA(arr);
  const box = [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)];
  const ok = box[0] === 600 && box[1] === -250 && box[2] === 640 && box[3] === -210;
  console.log(`  ${name}: 得到 ${vx.length} 个点, box=[${box}]  ${ok ? '✓ 正确' : '✗ 错误'}`);
  if (!ok) {
    console.log(`    推入的 x: ${vx}`);
    console.log(`    推入的 y: ${vy}`);
  }
}

console.log('');
console.log('=== 结论 ===');
console.log('  两种格式下，bbox 都覆盖了全部真实坐标（每个数字都被当作 x 和 y 各用一次），');
console.log('  所以 **bbox 不会因为 i++ 而错**。');
console.log('  但格式 B 下 pts 不是轮廓，只是一堆交错散点 —— 这会污染 geoDistSeg。');
console.log('');
console.log('=== 因此 919x919 的盒子是「真实的」===');
console.log('  它必须来自一个真的 919x919 mil 的多边形。');
console.log('  那么问题变成：那是什么多边形？');
console.log('  违规点 (617,-231) 在盒子右下角内侧 39/32 mil —— 贴近一个角。');
console.log('  若该多边形是 L 形/大矩形，违规点贴着它的角 ⇒ 走线沿边界走。');
