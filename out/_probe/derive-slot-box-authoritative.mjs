// 权威槽几何（Drill_PTH_Through.DRL 的 4 条 G85 段，全部 Δx=0 ⇒ 沿 Y 竖直）。
//
// 坐标系注意：钻孔文件用的是**板子左下角为原点**的 METRIC 坐标（Y 向上）；
// 而设计文件/遥测用 mil、PCB 原点在左上（Y 向下）。上一轮我拿两种坐标直接比，
// 这就是「两种朝向假设都不吻合」的真因 —— 不是朝向不确定，是我没做坐标变换。
//
// 先验证变换，再算禁区盒子。
const SLOT_G85 = [
  { a: [6.26684, -3.38993], b: [6.26684, -2.98994] },
  { a: [6.26684, -7.71986], b: [6.26684, -7.01986] },
  { a: [14.91676, -7.71983], b: [14.91676, -7.01984] },
  { a: [14.91676, -3.38993], b: [14.91676, -2.98994] },
];
const DIA = 0.8;                  // T02
const MIL = 39.3700787;
const BOARD_W_MIL = 1750, BOARD_H_MIL = 1375;
const BOARD_W_MM = BOARD_W_MIL * 0.0254;   // 44.45
const BOARD_H_MM = BOARD_H_MIL * 0.0254;   // 34.925

// 遥测（mil，PCB 坐标 Y 向下）
const TELE = [
  { name: 'S1', x: 247, y: -126, len: 47.244 },
  { name: 'S2', x: 247, y: -290, len: 59.055 },
  { name: 'S3', x: 587, y: -290, len: 59.055 },
  { name: 'S4', x: 587, y: -126, len: 47.244 },
];

console.log('钻孔文件的 G85 段（METRIC，Y 向上，原点左下）：');
for (const s of SLOT_G85) {
  const dy = Math.abs(s.b[1] - s.a[1]);
  const dx = Math.abs(s.b[0] - s.a[0]);
  console.log(`  (${s.a[0]},${s.a[1]}) → (${s.b[0]},${s.b[1]})  Δx=${dx} Δy=${dy.toFixed(5)}`
    + `  ${dx === 0 ? '**沿 Y 竖直**' : '沿 X'}  长=${(dy * MIL).toFixed(2)} mil`);
}

// 变换假设：钻孔 X → PCB X（同向）；钻孔 Y → -PCB Y（因为钻孔 Y 向上、PCB Y 向下）
// 先验证：钻孔 X 换算 mil 后应接近遥测 x=247 / 587
console.log('\n坐标变换验证（钻孔 METRIC → PCB mil）：');
console.log('  假设 A：pcbX = drillX * MIL，pcbY = -drillY * MIL');
for (const s of SLOT_G85) {
  const cx = (s.a[0] + s.b[0]) / 2 * MIL;
  const cy = -(s.a[1] + s.b[1]) / 2 * MIL;
  // 找最近遥测
  let best = null;
  for (const t of TELE) {
    const d = Math.hypot(t.x - cx, t.y - cy);
    if (!best || d < best.d) best = { t, d };
  }
  console.log(`  钻孔中 → PCB (${cx.toFixed(1)}, ${cy.toFixed(1)}) mil`
    + `  ↔ 遥测 ${best.t.name} (${best.t.x},${best.t.y})  距离 ${best.d.toFixed(1)} mil`);
}

// 再试：钻孔 Y 也可能以板子**上沿**为原点，或者整体平移。试算比例/平移。
console.log('\n若上面距离很大，试「钻孔 Y 以板子底边为 0、PCB Y 以上沿为 0」：');
console.log(`  板高 = ${BOARD_H_MM.toFixed(3)} mm = ${BOARD_H_MIL} mil`);
for (const s of SLOT_G85) {
  const cx = (s.a[0] + s.b[0]) / 2 * MIL;
  const cyLower = -(s.a[1] + s.b[1]) / 2 * MIL;              // Y 向下，底边 0 ⇒ 负
  const cyUpper = -(s.a[1] + s.b[1]) / 2 * MIL + 0;          // 同上
  const cyFlip = ((s.a[1] + s.b[1]) / 2) * MIL - BOARD_H_MIL; // 上沿 0，Y 向下
  console.log(`  drillY=${((s.a[1] + s.b[1]) / 2).toFixed(5)}mm → `
    + `cy(直接)=${cyLower.toFixed(1)}  cy(上沿0)=${cyFlip.toFixed(1)}`);
}

// 决定性判据：遥测槽长 47.244 / 59.055 mil = 1.20 / 1.50 mm
console.log('\n========== 决定性对照：长度 ==========');
const teleLens = [1.20, 1.50];
for (const s of SLOT_G85) {
  const lenMm = Math.abs(s.b[1] - s.a[1]);
  console.log(`  钻孔段长 ${lenMm.toFixed(5)} mm = ${(lenMm * MIL).toFixed(2)} mil`
    + `  ${teleLens.some((t) => Math.abs(t - lenMm) < 0.01) ? '← 与遥测 1.20/1.50mm 吻合' : ''}`);
}
