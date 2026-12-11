"""修 pipeline3.js 注释里残留的错误归因。

注释最后一行写「⇒ esp32-usbc 的 4 个 Slot Region 叶子永远消不掉（fabcheck 唯一阻断）」，
但实测证明这个 bug **不是**那 4 个叶子的原因（障碍物是 24×25 方形 region，
不是槽）。留着会误导后来的人，且与 §9.10 的结论矛盾。
"""
import io

P = 'scripts/pipeline3.js'
s = io.open(P, encoding='utf-8').read()

OLD = """      //   后果（改前）：horiz 决定 clearance 用的矩形，旋转 90° 后推离的是错误方向的边缘，
      //   日志实测 clearanceRound{fixed:4} → clearanceReverted{from:4,to:9,"越修越多，整轮撤回"}
      //   ⇒ esp32-usbc 的 4 个 Slot Region 叶子永远消不掉（fabcheck 唯一阻断）。"""
NEW = """      //   实测效果（2026-12-08 同流程 A/B）：clearanceReverted 的 to 从 9 降到 6
      //   （少了一条错误匹配路径），但 esp32-usbc 的 DRC 叶子 4 → 4 未变。
      //   ⚠ 这个 bug **不是**那 4 个叶子的原因：DRC 报的「Slot Region」障碍物是
      //     24×25 mil 的方形 region（距最近钻孔槽 59.6 mil，violInRealHole=false），
      //     不是 31.5×59.1 的长圆槽。真因**未查明**，见 docs/ENCLOSURE.md §9.10。"""
assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已修注释里的错误归因')
