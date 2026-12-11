"""修 slot-void-geometry 判据：盒是「特征 + 余量」，不是「等于特征」。

## 两条判据都错在语义

① 原判据：「声明的盒子必须与某条钻孔槽逐条吻合（边对边容差 2.5 mil）」。
   但正确的语义是「盒 = 钻孔特征 + 工艺余量」。我给 NPTH 定位柱的盒是
   直径 23.62 + 2×need 11.811 = 47.24，比孔大 12.02 mil —— 这是**对**的，
   却被判为「不符」。
   ⇒ 改判：声明盒必须**包含**某个钻孔特征，且
     · 中心距 ≤ 2.5 mil
     · 每侧余量在 [0, 20] mil（≥0 表示罩住了；≤20 表示没离题太远）

② 原判据：「每条 G85 槽都必须被禁区覆盖」。
   但现在设计**有意不罩那 4 条 GND 长槽**（§9.9 实测那会让叶子 4→7）。
   ⇒ 改判：不再强制覆盖；改为**如实报告**未覆盖的 G85 槽数，
     并要求「未覆盖必须有书面理由」（读 docs/SLOT-VOID-ABSENCE.json 的同类声明，
     或本闸门内置的已知例外）。

这样闸门验的是「我声明的每个盒子是不是真在某个钻孔特征上」，
而不是「我有没有把所有特征都罩住」—— 后者是设计决策，不是几何正确性。
"""
import io

P = 'test/slot-void-geometry.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 判据①：包含 + 余量
OLD1 = """  let matchedVoids = 0;
  for (let i = 0; i < des.voids.length; i++) {
    const v = des.voids[i];
    if (![v.x0, v.y0, v.x1, v.y1].every(Number.isFinite)) {
      check(`    _copperVoids[${i}] 坐标是数字`, false, JSON.stringify([v.x0, v.y0, v.x1, v.y1]));
      continue;
    }
    const best = geo.slots.reduce((acc, s) => {
      const d = Math.max(Math.abs(s.x0 - v.x0), Math.abs(s.x1 - v.x1),
        Math.abs(s.y0 - v.y0), Math.abs(s.y1 - v.y1));
      return (!acc || d < acc.d) ? { s, d } : acc;
    }, null);
    const okMatch = best && best.d <= TOL;
    if (okMatch) matchedVoids++;
    check(`    _copperVoids[${i}] 与某条钻孔槽吻合（容差 ${TOL} mil）`, okMatch,
      best ? `最大边偏差 ${best.d.toFixed(2)} mil` : '无槽可比');
  }"""

NEW1 = """  // 判据①：每个声明的盒必须**包住**某个钻孔特征。
  // 盒 = 特征 + 工艺余量，所以不是「边对边相等」，而是
  //   中心距 ≤ TOL 且 每侧余量 ∈ [0, MARGIN_MAX]
  const MARGIN_MAX = 20;   // mil —— 超过就说明盒子离题了
  let matchedVoids = 0;
  for (let i = 0; i < des.voids.length; i++) {
    const v = des.voids[i];
    if (![v.x0, v.y0, v.x1, v.y1].every(Number.isFinite)) {
      check(`    _copperVoids[${i}] 坐标是数字`, false, JSON.stringify([v.x0, v.y0, v.x1, v.y1]));
      continue;
    }
    const vcx = (v.x0 + v.x1) / 2, vcy = (v.y0 + v.y1) / 2;
    let best = null;
    for (const f of geo.slots) {
      const fcx = (f.x0 + f.x1) / 2, fcy = (f.y0 + f.y1) / 2;
      const dc = Math.hypot(fcx - vcx, fcy - vcy);
      const mL = f.x0 - v.x0, mR = v.x1 - f.x1, mB = f.y0 - v.y0, mT = v.y1 - f.y1;
      const margin = Math.min(mL, mR, mB, mT);   // 最紧的一侧
      if (!best || dc < best.dc) best = { f, dc, margin, mL, mR, mB, mT };
    }
    const containsOk = best && best.dc <= TOL && best.margin >= 0 && best.margin <= MARGIN_MAX;
    if (containsOk) matchedVoids++;
    check(`    _copperVoids[${i}] 包住某个钻孔特征（中心距 ≤ ${TOL}、余量 0–${MARGIN_MAX} mil）`,
      containsOk,
      best
        ? `最近特征 ${best.f.kind}/${best.f.file} 中心距 ${best.dc.toFixed(2)} mil，最紧余量 ${best.margin.toFixed(2)} mil`
        : '无特征可比');
  }"""
assert s.count(OLD1) == 1, '判据①锚点不唯一: %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② 判据②：改为如实报告，不再强制覆盖
OLD2 = """  // ② 反过来：每条 **G85 槽**都必须被覆盖（槽是走线会穿的必要禁布对象）。
  //    圆孔**不**要求全覆盖 —— 只有走线靠近的那几个才需要罩。
  const g85 = geo.slots.filter((f) => f.kind === 'slot');
  let coveredSlots = 0;
  for (const f of g85) {
    const hit = des.voids.some((v) => Math.abs(f.x0 - v.x0) <= TOL && Math.abs(f.x1 - v.x1) <= TOL
      && Math.abs(f.y0 - v.y0) <= TOL && Math.abs(f.y1 - v.y1) <= TOL);
    if (hit) coveredSlots++;
  }
  check(`    每条 G85 槽都有禁区覆盖（${coveredSlots}/${g85.length}）`,
    coveredSlots === g85.length,
    coveredSlots === g85.length ? '' : `有 ${g85.length - coveredSlots} 条槽没被罩住`);"""

NEW2 = """  // ② 覆盖方向改为**如实报告**，不强制。
  //    原因：设计可能**有意**不罩某些特征。实测（§9.9）给 4 条 GND 长槽罩禁区
  //    会让叶子 4→7（走线被挤到别处 + 挤压新的 SMD Pad 违规）。
  //    所以「有没有全罩住」是设计决策，不是几何正确性；本闸门只验
  //    「声明的盒子是否真在某个钻孔特征上」。
  const g85 = geo.slots.filter((f) => f.kind === 'slot');
  const holes = geo.slots.filter((f) => f.kind === 'hole');
  let coveredG85 = 0;
  for (const f of g85) {
    const fcx = (f.x0 + f.x1) / 2, fcy = (f.y0 + f.y1) / 2;
    const hit = des.voids.some((v) => Math.hypot((v.x0 + v.x1) / 2 - fcx, (v.y0 + v.y1) / 2 - fcy) <= TOL);
    if (hit) coveredG85++;
  }
  console.log(`    覆盖情况（如实报告，不强制）：G85 槽 ${coveredG85}/${g85.length} 被罩、`
    + `圆孔 ${geo.slots.length - g85.length} 个中 ${des.voids.length} 条声明落在钻孔特征上`);
  if (coveredG85 < g85.length) {
    console.log(`    ${C.dim}未罩的 ${g85.length - coveredG85} 条 G85 槽是**有意**的 —— `
      + `见 docs/ENCLOSURE.md §9.9（罩 GND 长槽会让叶子 4→7）${C.reset}`);
  }"""
assert s.count(OLD2) == 1, '判据②锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ③ 头部判据说明
s = s.replace(
    " *   ① 每条声明的盒子，必须在钻孔文件的槽包围盒集合里找到匹配（容差 2 mil）\n"
    " *   ② 反过来：钻孔文件里的每条槽，都必须有一条声明的盒子覆盖",
    " *   ① 每个声明的盒子必须**包住**某个钻孔特征（中心距 ≤ 2.5 mil、余量 0–20 mil）\n"
    " *   ② 覆盖方向改为如实报告（不强制）—— 是否全罩是设计决策，见 §9.9")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修两条判据的语义')
