"""修 slot-void-geometry：把匹配目标从「只有 G85 槽」扩成「钻孔特征」。

## 问题

我给 esp32-usbc 加的第 3 组 `_copperVoids`（`kind: 'slot'`）罩的是
**NPTH 0.6mm 圆孔**（TYPE-C 定位柱），不是 G85 槽。而闸门只拿 G85 槽去匹配，
于是这 2 条被判「与钻孔槽不符」→ 退 1。

这又是「把不适用判成失败」——和我在 §9.9 后修过一次的同一类错误
（当时是 MEMS 硅麦的封装内开口被拿槽去匹配）。

## 修法

`kind: 'slot'` 的语义本来就是「罩在**钻孔特征**上的禁布区」。所以匹配目标应该是
**钻孔特征全集** = G85 槽 + NPTH 圆孔（含 PTH 圆孔也可以，但当前用途是这两类）。

把 `readArtifactGeometry` 返回的 `slots` 扩成 `features`：
  · G85 槽 → { kind:'slot', box }
  · 圆孔  → { kind:'hole', box }（边长 = 直径）

判据不变：每条声明的盒子必须匹配一个钻孔特征（容差 2.5 mil）；
每条槽/孔不必被全覆盖（圆孔很多，只要求「声明的都真实存在」）。

ⓑ 判据（反向覆盖）只对 G85 槽要求全覆盖 —— 因为槽是必须罩的（走线会穿），
而圆孔只有一部分需要罩（那些走线靠近的）。
"""
import io

P = 'test/slot-void-geometry.mjs'
s = io.open(P, encoding='utf-8').read()

# ① readArtifactGeometry：合并 G85 槽 + NPTH 圆孔
OLD = """  const drill = pyRead(drillName);
  const tools = new Map();
  for (const m of drill.matchAll(/^T(\\d+)C([\\d.]+)/gm)) tools.set(m[1], Number(m[2]));

  const slots = [];
  let tool = null;
  for (const line of drill.split('\\n')) {
    const tl = line.match(/^T(\\d+)\\s*$/);
    if (tl) { tool = tl[1]; continue; }
    const g = line.match(/X(-?\\d+(?:\\.\\d+)?)Y(-?\\d+(?:\\.\\d+)?)G85X(-?\\d+(?:\\.\\d+)?)Y(-?\\d+(?:\\.\\d+)?)/);
    if (!g) continue;
    const dia = tools.get(tool) ?? 0.8;
    const r = dia / 2;
    const xs = [Number(g[1]), Number(g[3])], ys = [Number(g[2]), Number(g[4])];
    slots.push({
      tool, dia,
      x0: (Math.min(...xs) - r) * MIL, x1: (Math.max(...xs) + r) * MIL,
      y0: (Math.min(...ys) - r) * MIL, y1: (Math.max(...ys) + r) * MIL,
    });
  }"""

NEW = """  // 钻孔特征全集：G85 槽 + NPTH/PTH 圆孔。
  // `kind: 'slot'` 的语义是「罩在钻孔特征上的禁布区」—— 那个特征可以是长圆槽，
  // 也可以是不镀铜的圆孔（如 TYPE-C 0.6mm 定位柱）。
  // 只拿 G85 槽去匹配会把「圆孔禁布区」判成「不符」，那正是 §9.9 后修过的
  // 「把不适用判成失败」的同一个错。
  const parseDrill = (body, fileKind) => {
    const t = new Map();
    for (const m of body.matchAll(/^T(\\d+)C([\\d.]+)/gm)) t.set(m[1], Number(m[2]));
    const feats = [];
    let tl2 = null;
    for (const line of body.split('\\n')) {
      const sel = line.match(/^T(\\d+)\\s*$/);
      if (sel) { tl2 = sel[1]; continue; }
      const dia = t.get(tl2);
      if (!dia) continue;
      const r = dia / 2;
      const g = line.match(/X(-?\\d+(?:\\.\\d+)?)Y(-?\\d+(?:\\.\\d+)?)G85X(-?\\d+(?:\\.\\d+)?)Y(-?\\d+(?:\\.\\d+)?)/);
      if (g) {
        const xs = [Number(g[1]), Number(g[3])], ys = [Number(g[2]), Number(g[4])];
        feats.push({
          kind: 'slot', file: fileKind, dia,
          x0: (Math.min(...xs) - r) * MIL, x1: (Math.max(...xs) + r) * MIL,
          y0: (Math.min(...ys) - r) * MIL, y1: (Math.max(...ys) + r) * MIL,
        });
        continue;
      }
      const p = line.match(/^X(-?\\d+(?:\\.\\d+)?)Y(-?\\d+(?:\\.\\d+)?)\\s*$/);
      if (p) {
        const x = Number(p[1]) * MIL, y = Number(p[2]) * MIL;
        feats.push({
          kind: 'hole', file: fileKind, dia,
          x0: x - r * MIL, x1: x + r * MIL, y0: y - r * MIL, y1: y + r * MIL,
        });
      }
    }
    return feats;
  };

  const drill = pyRead(drillName);
  const slots = parseDrill(drill, 'PTH');
  // NPTH 圆孔也纳入匹配目标
  if (names.includes('Drill_NPTH_Through.DRL')) {
    try {
      for (const f of parseDrill(pyRead('Drill_NPTH_Through.DRL'), 'NPTH')) slots.push(f);
    } catch { /* 读不到 NPTH 就只用 PTH */ }
  }"""
assert s.count(OLD) == 1, 'readArtifactGeometry 锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# ② 判据② 只要求「G85 槽被全覆盖」；圆孔不要求
OLD2 = """  // ② 反过来：每条槽都必须被覆盖
  let coveredSlots = 0;
  for (const s of geo.slots) {
    const hit = des.voids.some((v) => Math.abs(s.x0 - v.x0) <= TOL && Math.abs(s.x1 - v.x1) <= TOL
      && Math.abs(s.y0 - v.y0) <= TOL && Math.abs(s.y1 - v.y1) <= TOL);
    if (hit) coveredSlots++;
  }
  check(`    每条钻孔槽都有禁区覆盖（${coveredSlots}/${geo.slots.length}）`,
    coveredSlots === geo.slots.length,
    coveredSlots === geo.slots.length ? '' : `有 ${geo.slots.length - coveredSlots} 条槽没被罩住`);"""

NEW2 = """  // ② 反过来：每条 **G85 槽**都必须被覆盖（槽是走线会穿的必要禁布对象）。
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
assert s.count(OLD2) == 1, '判据②锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ③ 打印时带上特征构成
s = s.replace(
    "  console.log(`    钻孔槽 ${geo.slots.length} 条，声明槽禁区 ${des.voids.length} 条`\n"
    "    + `（另有 ${des.otherCount || 0} 条非槽禁区未核），焊盘闪点 ${geo.flashes.length} 个`);",
    "  const nG85 = geo.slots.filter((f) => f.kind === 'slot').length;\n"
    "  const nHole = geo.slots.length - nG85;\n"
    "  console.log(`    钻孔特征 ${geo.slots.length} 个（G85 槽 ${nG85} / 圆孔 ${nHole}），`\n"
    "    + `声明禁区 ${des.voids.length} 条（另有 ${des.otherCount || 0} 条非槽禁区未核），`\n"
    "    + `焊盘闪点 ${geo.flashes.length} 个`);")

# ④ 头部补说明
s = s.replace(
    " * ── 只核 kind='slot'（一条自我纠错）────────────────────────────────",
    " * ── 匹配目标是「钻孔特征全集」，不只是 G85 槽（第二次自我纠错）──────\n"
    " * 第一版只拿 G85 槽去匹配，于是「罩 NPTH 圆孔（TYPE-C 0.6mm 定位柱）」的\n"
    " * 禁区被判「与钻孔槽不符」→ 退 1。`kind:'slot'` 的语义是「罩在**钻孔特征**上」，\n"
    " * 特征可以是长圆槽，也可以是圆孔。现在匹配目标是 G85 槽 ∪ 圆孔；\n"
    " * 只有 G85 槽要求「被全覆盖」（走线会穿），圆孔只要求「声明的都真实存在」。\n"
    " *\n"
    " * ── 只核 kind='slot'（一条自我纠错）────────────────────────────────")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修：匹配目标扩成钻孔特征全集')
