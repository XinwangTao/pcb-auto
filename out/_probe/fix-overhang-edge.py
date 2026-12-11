"""修 antennaKeepout 的 overhang 判据：它硬编码了「底边」公式。

## 实测到的错误（决定性证据）

`overhangMil = Math.round(bMinY - bb.minY)` —— **无条件用底边公式**。

但净空盒可以贴**任一条边**：

| 设计 | 净空盒 y | 贴哪条边 | 器件 y 范围 | 真实情况 | 旧算法结果 |
|---|---|---|---|---|---|
| `esp32-usbc`（13pc12u） | [-1375, -1151] | **下边** | [-1398.8, -603.4] | 悬出 18.8 ✓ | `-1380 - (-1398.8)` = **+18.8 ✓ 对** |
| `esp32-usbc-esd`（15pl29e） | [-224, 0] | **上边** | [-771.6, +23.8] | 悬出 18.8 ✓ | `-1380 - (-771.6)` = **-608.4 ✗ 误判** |

15pl29e 的器件 `partMaxY = +23.8`，而板上边 ≈ +5（5mil 线宽）
⇒ **它确实悬出 18.8 mil，几何是对的**。旧算法算的是「底边到器件底边」，
对一个朝上的天线完全没有意义。

## 为什么这条错很隐蔽

它只在「净空盒贴下边」时正确 —— 而语料里恰好多数如此，
所以这个 bug 一直没暴露。**一个只在半数样本上成立的公式，看起来像是对的。**

## 修法

先判断净空盒贴哪条边（离哪条板边最近且 < 容差），再按该边算：
  贴下边(-Y): overhang = boardMinY - partMinY
  贴上边(+Y): overhang = partMaxY - boardMaxY
  贴左边(-X): overhang = boardMinX - partMinX
  贴右边(+X): overhang = partMaxX - boardMaxX

四条边都实现（不只 Y），因为禁布盒机制本身不限定方向。
判不出贴哪条边 ⇒ 记 `edgeUndetermined` 并**报错**（不许沉默）。
"""
import io

P = 'scripts/pipeline3.js'
s = io.open(P, encoding='utf-8').read()

# ① 板框 bbox：同时取 minY / maxY / minX / maxX
OLD1 = """      // 板边界用**实测**板框 bbox：7.2 的自愈可能放大过板框，拿设计值当板边界会判错对象。
      let bMinY = -bh0;
      for (const pid of (await eda.pcb_PrimitivePolyline.getAllPrimitiveId()) || []) {
        const pl = await eda.pcb_PrimitivePolyline.get(pid);
        if (pl?.getState_Layer?.() !== 11) continue;
        const bb = await eda.pcb_Primitive.getPrimitivesBBox([pid]);
        if (bb && Number.isFinite(bb.minY)) bMinY = bb.minY;
        break;
      }"""

NEW1 = """      // 板边界用**实测**板框 bbox：7.2 的自愈可能放大过板框，拿设计值当板边界会判错对象。
      //
      // 四条边都要，不能只取 minY —— 见下面 overhang 的计算：
      // 净空盒贴哪条边是不定的，只用底边公式会误判朝上的天线。
      // 实测 `esp32-usbc-esd`：盒贴上边、器件 partMaxY=+23.8、板上边≈+5，
      // 真实悬出 18.8 mil（几何正确），而旧算法按底边算出 -608.4 判成埋入。
      let bMinY = -bh0;
      let bMaxY = 0;
      let bMinX = 0;
      let bMaxX = bw0;
      for (const pid of (await eda.pcb_PrimitivePolyline.getAllPrimitiveId()) || []) {
        const pl = await eda.pcb_PrimitivePolyline.get(pid);
        if (pl?.getState_Layer?.() !== 11) continue;
        const bb = await eda.pcb_Primitive.getPrimitivesBBox([pid]);
        if (bb && Number.isFinite(bb.minY)) {
          bMinY = bb.minY;
          if (Number.isFinite(bb.maxY)) bMaxY = bb.maxY;
          if (Number.isFinite(bb.minX)) bMinX = bb.minX;
          if (Number.isFinite(bb.maxX)) bMaxX = bb.maxX;
        }
        break;
      }"""

assert s.count(OLD1) == 1, '板框锚点不唯一: %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② overhang 按「净空盒贴哪条边」算
OLD2 = """        if (allow.has(des)) {
          allowSeen.push(des);
          overhangMil = Math.round(bMinY - bb.minY);
          overhangDetail = {
            des,
            boardMinY: Math.round(bMinY * 10) / 10,
            partMinY: Math.round(bb.minY * 10) / 10,
            partMaxY: Math.round(bb.maxY * 10) / 10,
            partMinX: Math.round(bb.minX), partMaxX: Math.round(bb.maxX),
          };
        } else intruders.push(des);"""

NEW2 = """        if (allow.has(des)) {
          allowSeen.push(des);
          // ── 天线朝哪条边？由**净空盒贴哪条板边**决定，不能硬编码底边 ──
          //
          // 旧代码无条件 `bMinY - bb.minY`（底边公式）。实测它只在净空盒贴下边时
          // 正确：`esp32-usbc` 盒 y[-1375,-1151] 贴下边 ⇒ 算出 +18.8 ✓；
          // 而 `esp32-usbc-esd` 盒 y[-224,0] 贴**上边**、器件 partMaxY=+23.8、
          // 板上边≈+5 ⇒ 真实悬出 18.8 mil（几何正确），
          // 旧算法却算出 -608.4 判成「埋入」—— 一个假失败。
          //
          // 容差 20 mil：板框线宽 5 mil + 设计坐标取整误差。
          const EDGE_TOL = 20;
          const cand = [
            { side: '-Y', d: Math.abs(K.y0 - bMinY), over: bMinY - bb.minY },
            { side: '+Y', d: Math.abs(K.y1 - bMaxY), over: bb.maxY - bMaxY },
            { side: '-X', d: Math.abs(K.x0 - bMinX), over: bMinX - bb.minX },
            { side: '+X', d: Math.abs(K.x1 - bMaxX), over: bb.maxX - bMaxX },
          ].sort((a, b) => a.d - b.d);
          const edge = cand[0];
          if (!edge || edge.d > EDGE_TOL) {
            // 判不出贴哪条边 ⇒ 不许猜，也不许沉默
            overhangMil = null;
            overhangDetail = {
              des, edgeUndetermined: true, nearestDistanceMil: edge ? Math.round(edge.d) : null,
              box: [K.x0, K.y0, K.x1, K.y1],
              board: { minX: Math.round(bMinX), maxX: Math.round(bMaxX),
                minY: Math.round(bMinY), maxY: Math.round(bMaxY) },
              partMinY: Math.round(bb.minY * 10) / 10,
              partMaxY: Math.round(bb.maxY * 10) / 10,
              partMinX: Math.round(bb.minX), partMaxX: Math.round(bb.maxX),
            };
            errors.push('antennaKeepout: 净空盒没贴任何板边，天线朝向无法判定'
              + '（最近边距离 ' + (edge ? Math.round(edge.d) : '?') + ' mil > 容差 ' + EDGE_TOL + '）');
          } else {
            overhangMil = Math.round(edge.over);
            overhangDetail = {
              des,
              antennaEdge: edge.side,
              boardMinY: Math.round(bMinY * 10) / 10,
              boardMaxY: Math.round(bMaxY * 10) / 10,
              partMinY: Math.round(bb.minY * 10) / 10,
              partMaxY: Math.round(bb.maxY * 10) / 10,
              partMinX: Math.round(bb.minX), partMaxX: Math.round(bb.maxX),
            };
          }
        } else intruders.push(des);"""

assert s.count(OLD2) == 1, 'overhang 锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ③ 报错文案带上是哪条边
OLD3 = """      errors.push('antennaKeepout: 天线未悬出板边 overhang=' + overhangMil + 'mil'
        + (overhangDetail ? '（板边 ' + overhangDetail.boardMinY + ' / 器件 ' + overhangDetail.partMinY + '）' : ''));"""
NEW3 = """      errors.push('antennaKeepout: 天线未悬出板边 overhang=' + overhangMil + 'mil'
        + (overhangDetail
          ? '（朝 ' + (overhangDetail.antennaEdge || '?') + '，'
            + '板边 ' + (overhangDetail.antennaEdge === '+Y'
              ? overhangDetail.boardMaxY : overhangDetail.boardMinY)
            + ' / 器件 ' + (overhangDetail.antennaEdge === '+Y'
              ? overhangDetail.partMaxY : overhangDetail.partMinY) + '）'
          : ''));"""
assert s.count(OLD3) == 1, '文案锚点不唯一: %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修 overhang：按净空盒实际贴的边计算（四条边都支持）')
