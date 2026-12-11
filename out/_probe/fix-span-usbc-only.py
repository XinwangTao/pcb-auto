"""修判据⑥：8.94mm 是 **USB-C 实测宽度**，不能套到所有连接器上。

## 我犯的错（又是「不适用被记成失败」）

第一版判据⑥对**每个** cutout 都要求「切向跨度 ≥ 8.94mm」。

实测立刻抓到 `231232` 报红：

    ✗ J1 开口切向跨度覆盖连接器
      开口 [-29.26, -22.18] 跨度 7.08 需覆盖连接器 [-30.19, -21.25] 跨度 8.94

但去看那个 `J1` 的封装：**`CONN-TH_XY301V-A-5.0-2P`** —— 一个 2 脚 5.08mm
螺钉端子，不是 USB-C。开口宽度 7.08 = `max(6.0, 2×2.54+2.0)`，正是给它的正确规则。

**我把 USB-C 的实体宽度常量套到了螺钉端子上。** 这是本 session 第七次
「不适用被记成失败」（前六次见 docs/ENCLOSURE.md §9.12）。

## 修法

判据⑥ 只对 **USB-C 类封装**生效（复用已有的 `isUsbC` 判定）。
其它连接器**如实报告「未核对」并说明原因**，不计入失败 ——
因为我没有它们的实测实体宽度，硬编一个数字就是编造判据。

这仍然是收紧而不是放松：USB-C 是唯一有实测数据的类型，
而 USB-C 恰恰是用户报问题的那一类。
"""
import io

P = 'scripts/_enclosure-verify.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """      // ── ⑥ 切向跨度：连接器实体必须完全落在开口内 ─────────────────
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

NEW = """      // ── ⑥ 切向跨度：连接器实体必须完全落在开口内 ─────────────────
      //
      // 开口够宽 ≠ 够宽到能过连接器。USB-C 实体外包络实测 8.94mm 宽
      // （见 docs/ENCLOSURE.md §9.11 的实测记录），开口规则给的 9.5mm
      // 每边留 0.28mm。
      //
      // **只对 USB-C 生效。** 第一版把 8.94 套到所有连接器上，立刻误报了
      // `CONN-TH_XY301V-A-5.0-2P`（2 脚 5.08mm 螺钉端子，开口 7.08 正是它的
      // 正确规则 max(6.0, 2×2.54+2.0)）。那是「不适用被记成失败」——
      // 本 session 第七次（见 docs/ENCLOSURE.md §9.12）。
      //
      // 其它类型**如实报告未核对**，不计入失败：我没有它们的实测实体宽度，
      // 硬编一个数字就是编造判据。
      const CONN_TANG_MM = 8.94;   // USB-C 16P 实体切向宽度（实测）
      if (isUsbC) {
        const cutSpan = isXNormal ? c.sy : c.sx;
        const cutLo = tangCut - cutSpan / 2;
        const cutHi = tangCut + cutSpan / 2;
        const conLo = tangConn - CONN_TANG_MM / 2;
        const conHi = tangConn + CONN_TANG_MM / 2;
        const covers = conLo >= cutLo - 0.01 && conHi <= cutHi + 0.01;
        chk(`${c.des} 开口切向跨度覆盖连接器`, covers,
          `开口 [${cutLo.toFixed(2)}, ${cutHi.toFixed(2)}] 跨度 ${cutSpan}`
          + ` 需覆盖 USB-C 实体 [${conLo.toFixed(2)}, ${conHi.toFixed(2)}] 跨度 ${CONN_TANG_MM}`);
      } else {
        // 不适用 ≠ 失败。但必须说出来，否则「没核对」会被读成「核对过」。
        chk(`${c.des} 开口切向跨度覆盖连接器（未核对）`, true,
          `封装「${String(row.footprint || c.footprint || '')}」不是 USB-C，`
          + `没有实测实体宽度 ⇒ 这一项不判（不是通过，是没核对）`);
      }"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已收窄判据⑥到 USB-C，其它类型如实报「未核对」')
