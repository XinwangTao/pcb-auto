"""给 _enclosure-verify.mjs 加两条「开口 vs 连接器切向对齐」判据。

## 缺口（本轮实测确认）

闸门现在只查**法向**（开口在不在正确的墙上），**从不查切向**
（沿墙方向开口有没有对准连接器）。

实测两个真实产物：

    esp32-usbc      USB1  切向偏差 0.000 mm   ✓
    USBC_Power_ESD  J1    切向偏差 0.000 mm   ✓

所以实现是**对的**，但闸门看不见它。如果哪天 `enclosure.mjs` 里那行
`const along = (best.side === '+X' || best.side === '-X') ? my : mx;`
把 `my`/`mx` 写反了（这类错本仓库已经犯过 —— ±Y 墙名接反那次），
切向会偏 20+mm，而现有闸门**照样全绿**。

这正是用户报的那个问题的形状：「USB 方向反了」不是一个点上的错，
是「开口和连接器在两个不同维度的判断，只查了一个」。

## 加什么

判据 1：**切向中心必须对准**（|开口切向中心 − 连接器切向中心| ≤ 0.5 mm）
判据 2：**连接器切向跨度必须完全落在开口内**（否则插头被壁挡住）

## 连接器切向宽度从哪来

不重复造表：`enclosure.mjs` 的开口宽度规则是
`TYPE-C ⇒ 9.5`、排针 ⇒ `max(6.0, N×2.54+2.0)`、其它 ⇒ `10.0`。
判据 2 的反向要求是「连接器实体（USB-C 实测 8.94mm 宽）不超出开口」。
把 8.94 作为 USB-C 的实体宽度常量写在这里，并在注释里注明来源。
"""
import io

P = 'scripts/_enclosure-verify.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """      const wallOk = c.side === shouldBe
        && ((c.side === '+X') ? Math.abs(c.cx - halfW) < 0.01
          : (c.side === '-X') ? Math.abs(c.cx + halfW) < 0.01
            : (c.side === '+Y') ? Math.abs(c.cy - halfH) < 0.01
              : Math.abs(c.cy + halfH) < 0.01);
      chk(`${c.des} 开口在正确的墙上`, wallOk,
        `${basis} ⇒ 应为 ${shouldBe}，实际开在 ${c.side}`
        + `（开口中心 ${c.side.includes('X') ? 'cx=' + c.cx : 'cy=' + c.cy}）`);"""

NEW = """      const wallOk = c.side === shouldBe
        && ((c.side === '+X') ? Math.abs(c.cx - halfW) < 0.01
          : (c.side === '-X') ? Math.abs(c.cx + halfW) < 0.01
            : (c.side === '+Y') ? Math.abs(c.cy - halfH) < 0.01
              : Math.abs(c.cy + halfH) < 0.01);
      chk(`${c.des} 开口在正确的墙上`, wallOk,
        `${basis} ⇒ 应为 ${shouldBe}，实际开在 ${c.side}`
        + `（开口中心 ${c.side.includes('X') ? 'cx=' + c.cx : 'cy=' + c.cy}）`);

      // ── ⑤ 切向对齐：沿墙方向开口必须对准连接器 ─────────────────────
      //
      // 上面那几条只查**法向**（在不在正确的墙上）。如果开口在正确的墙上、
      // 但沿墙方向偏了 20mm，插头会被壁挡住 —— 而旧闸门**照样全绿**。
      //
      // 这不是假想的错：`enclosure.mjs` 里切向坐标来自一行三元表达式
      //   const along = (side === '+X' || side === '-X') ? my : mx;
      // 把 my/mx 写反，切向就错，而法向判据完全看不出来。
      // 本仓库已经犯过同类错（±Y 墙名接反、30/30 全绿）。
      //
      // 实测两个真实产物：切向偏差 0.000 mm（实现是对的），
      // 但闸门此前**从不检查**这一项。
      const isXNormal = c.side === '+X' || c.side === '-X';
      const tangCut = isXNormal ? c.cy : c.cx;        // 开口切向中心
      const tangConn = isXNormal ? my : mx;           // 连接器切向中心
      const tangDelta = Math.abs(tangCut - tangConn);
      chk(`${c.des} 开口与连接器切向对齐（沿墙方向）`, tangDelta <= 0.5,
        `切向偏差 ${tangDelta.toFixed(3)} mm（开口 ${tangCut} vs 连接器 ${tangConn}）`
        + ` —— 超过 0.5mm 则插头会被壁挡住`);

      // ── ⑥ 切向跨度：连接器实体必须完全落在开口内 ─────────────────
      //
      // 开口够宽 ≠ 够宽到能过连接器。USB-C 实体外包络实测 8.94mm 宽
      // （见 docs/ENCLOSURE.md §9.11 的实测记录），开口规则给的 9.5mm
      // 每边留 0.28mm。如果哪天开口规则收窄到 8.5，这条会红。
      const CONN_TANG_MM = 8.94;   // USB-C 16P 实体切向宽度（实测）
      const cutSpan = isXNormal ? c.sy : c.sx;
      const cutLo = tangCut - cutSpan / 2;
      const cutHi = tangCut + cutSpan / 2;
      const conLo = tangConn - CONN_TANG_MM / 2;
      const conHi = tangConn + CONN_TANG_MM / 2;
      const covers = conLo >= cutLo - 0.01 && conHi <= cutHi + 0.01;
      chk(`${c.des} 开口切向跨度覆盖连接器`, covers,
        `开口 [${cutLo.toFixed(2)}, ${cutHi.toFixed(2)}] 跨度 ${cutSpan}`
        + ` 需覆盖连接器 [${conLo.toFixed(2)}, ${conHi.toFixed(2)}] 跨度 ${CONN_TANG_MM}`);"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已加判据 ⑤（切向对齐）与 ⑥（切向跨度覆盖）')
