// 反推 TYPE-C 槽孔的矩形几何，并核对它与 4 个 DRC 叶子的坐标关系。
//
// 已知（233329 遥测）：
//   槽孔 4 个，都是 GND、layer=12(MULTI)、rot=180、d=31.496 mil：
//     S1 at (247, -126) len 47.244
//     S2 at (247, -290) len 59.055
//     S3 at (587, -290) len 59.055
//     S4 at (587, -126) len 47.244
//
//   4 个 DRC Clearance Error | Slot Region to Track 的坐标：
//     (515, -270) cur=3  need=12  Top
//     (295, -252) cur=12 need=12  Top
//     (291, -270) cur=0  need=12  Top
//     (519, -282) cur=5  need=12  Bottom
//
// 假设：rot=180 且 len>d，槽是「竖直」长条（沿 Y）。
//   那么 S2 (247,-290) 的 Y 范围 = -290 ± len/2 = -290 ± 29.5 → [-319.5, -260.5]
//        X 范围 = 247 ± d/2 = 247 ± 15.748 → [231.25, 262.75]
//   DRC 叶子 (295,-252) 与 (291,-270) 的 X≈291-295，不在 [231,263] 内 —— 差约 30~45 mil。
//
// 所以要么槽其实是「水平」的（沿 X），要么我需要把 inflate 也算进去。
// 两种都算出来，让数据说话。
const SLOTS = [
  { name: 'S1', x: 247, y: -126, len: 47.244 },
  { name: 'S2', x: 247, y: -290, len: 59.055 },
  { name: 'S3', x: 587, y: -290, len: 59.055 },
  { name: 'S4', x: 587, y: -126, len: 47.244 },
];
const D = 31.496;
const DRC = [
  { x: 515, y: -270, cur: 3, need: 12, layer: 'Top' },
  { x: 295, y: -252, cur: 12, need: 12, layer: 'Top' },
  { x: 291, y: -270, cur: 0, need: 12, layer: 'Top' },
  { x: 519, y: -282, cur: 5, need: 12, layer: 'Bottom' },
];

const boxOf = (s, vertical) => {
  const halfL = s.len / 2, halfD = D / 2;
  return vertical
    ? { x0: s.x - halfD, x1: s.x + halfD, y0: s.y - halfL, y1: s.y + halfL }
    : { x0: s.x - halfL, x1: s.x + halfL, y0: s.y - halfD, y1: s.y + halfD };
};

const inside = (b, p, pad = 0) => p.x >= b.x0 - pad && p.x <= b.x1 + pad
  && p.y >= b.y0 - pad && p.y <= b.y1 + pad;

for (const vertical of [true, false]) {
  console.log('='.repeat(76));
  console.log(`假设槽是 ${vertical ? '竖直（沿 Y）' : '水平（沿 X）'} 长条：`);
  for (const s of SLOTS) {
    const b = boxOf(s, vertical);
    // 哪些 DRC 叶子落在框内（含 ±60 mil 容差试算）
    const hit0 = DRC.filter((p) => inside(b, p, 0)).map((p) => `(${p.x},${p.y})`);
    const hit60 = DRC.filter((p) => inside(b, p, 60)).map((p) => `(${p.x},${p.y})`);
    console.log(`  ${s.name} (${s.x},${s.y}) len=${s.len}`);
    console.log(`    box x[${b.x0.toFixed(1)},${b.x1.toFixed(1)}] y[${b.y0.toFixed(1)},${b.y1.toFixed(1)}]`);
    console.log(`    框内叶子(0容差): ${hit0.length ? hit0.join(' ') : '无'}`);
    console.log(`    框内叶子(±60):   ${hit60.length ? hit60.join(' ') : '无'}`);
  }
}

// 换一个角度：从 DRC 叶子反推，看它们聚成几簇
console.log('');
console.log('='.repeat(76));
console.log('DRC 叶子聚类（按 X 分左右两簇，对应 S2/S1 与 S3/S4）：');
const left = DRC.filter((p) => p.x < 400);
const right = DRC.filter((p) => p.x >= 400);
for (const [tag, pts] of [['左簇 x<400', left], ['右簇 x>=400', right]]) {
  if (!pts.length) continue;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  console.log(`  ${tag}: n=${pts.length} x[${Math.min(...xs)},${Math.max(...xs)}] `
    + `y[${Math.min(...ys)},${Math.max(...ys)}]`);
}
console.log('');
console.log('对照槽孔中点：S1/S2 的 x=247，S3/S4 的 x=587');
console.log('  → 若叶子是「槽边到走线」的最近点，叶子的 x 应贴近 247±d/2 或 587±d/2');
console.log(`  → 247+15.75=${(247 + D / 2).toFixed(1)}  587-15.75=${(587 - D / 2).toFixed(1)}`);
console.log(`  实测左簇 x∈{291,295}、右簇 x∈{515,519}`);
console.log('  ⇒ 与「槽竖直、d=31.5、x=247/587」不符；差 44~72 mil。需要更多信息。');
