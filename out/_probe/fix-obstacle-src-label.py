"""给障碍物几何加诚实的 src 标签，并消灭「默认值冒充测量」的写法。

## 缺陷（从代码可证，不需要构建）

`resolveObstacle` 拿到的几何对象 `obs` 通过三条路径产生：

| 路径 | 返回的几何 | 是否设 `src` |
|---|---|---|
| `resolveByOwner('line')` L6456 | 真实线段读数 | ✗ 没有 |
| `resolveByOwner('via')` L6467 | 真实圆形读数 | ✗ 没有 |
| `resolveByOwner('pad')` L6506 | **外接盒四个角**（伪轮廓） | ✗ 没有 |
| `resolveByOwner('region'…)` L6549 | 真实多边形 | 可能来自 poly |
| `universalGeo` L6797 | **外接盒四个角**（伪轮廓） | ✓ `'bbox'` |
| slotHole L6917 | 真槽孔 | ✓ `'slotHole'` |

而下游三处遥测都写：
```js
obsSrc: obs.src || 'contour'
```

**所以焊盘的外接盒会被打印成 `obsSrc: 'contour'`。** `contour` 这个词读起来是
「读到了真实轮廓」，而 L6505 的注释自己写着「焊盘用外接矩形当轮廓」——
**注释说它是盒子，遥测说它是轮廓。**

L6791-6797 的注释早就为 `universalGeo` 承认过这件事并加了 `src: 'bbox'`，
但 `resolveByOwner` 的焊盘分支漏了。同一份认知只落实了一半。

## 为什么这不只是命名问题（实测证据）

`Mic_V3` 的 `SMD Pad to Track` 五次构建**恒定为 7**（§9.23），其中一条：
```
clearanceSkipNoPush: obstacleType="SMD Pad", padKind="POLYGON",
  obsSrc="contour", obsBox=[-263,-263,656,656], obsWH=[919,919],
  bothSidesTried=true
```
板坐标是 x∈[0,1625]、y∈[-3700,0]，那个盒子 y 最大 **+656** —— 板上没有正 y。
919×919 mil ≈ 23×23 mm，不可能是一个 SMD 焊盘的真实轮廓。

**一个假的大盒子会让布线器以为两侧都堵死，于是直接放弃**（`bothSidesTried: true`）。
如果这是恒定 7 条的来源，那「诚实标签」就是定位它的第一步：
只有标签诚实，才能统计「有多少条违规是因为几何是假的而修不动」。

## 改法（只改标签，不改任何几何/决策行为）

1. 三个分支各自设置诚实的 `src`：
   - line → `'line'`（真实线段读数）
   - via → `'via'`（真实圆读数）
   - pad → **`'pad-bbox'`**（外接盒，不是轮廓）
   - region/polyline/fill → `poly.src` 有则用，无则 `'poly-unparsed'`
2. `obs.src || 'contour'` 全部改成 `obs.src || 'unlabeled'`：
   **一个没设的来源不该被打印成一个看起来像测量的词。**

几何数值、判定逻辑、返回结构一律不动 —— 这决定了它不影响任何已有结果，
只让遥测开始说真话。
"""
import io

P = 'scripts/pipeline3.js'
s = io.open(P, encoding='utf-8').read()

# ── ① line 分支 ────────────────────────────────────────────────────
OLD1 = "    return { kind: 'seg', x1, y1, x2, y2, w, owner, padKind: 'TRACK' };"
NEW1 = ("    // src 必须诚实：这是**真实线段读数**（getState_StartX/EndX 等），不是轮廓。\n"
        "    return { kind: 'seg', x1, y1, x2, y2, w, owner, padKind: 'TRACK', src: 'line' };")
assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ── ② via 分支 ─────────────────────────────────────────────────────
OLD2 = "    return { kind: 'circle', cx, cy, r, owner, padKind: /hole/.test(t) ? 'HOLE' : 'VIA' };"
NEW2 = ("    // src 必须诚实：这是**真实圆形读数**（getState_X/Y/Diameter）。\n"
        "    return { kind: 'circle', cx, cy, r, owner, src: 'via',\n"
        "      padKind: /hole/.test(t) ? 'HOLE' : 'VIA' };")
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ── ③ pad 分支（关键）──────────────────────────────────────────────
OLD3 = """    // 焊盘用外接矩形当轮廓：bbox ⊇ 真实焊盘铜，走廊只会更远不会更近（保守方向安全）
    return {
      kind: 'poly', owner, padKind: pk || 'PAD',
      pts: [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]],
    };"""
NEW3 = """    // 焊盘用外接矩形当轮廓：bbox ⊇ 真实焊盘铜，走廊只会更远不会更近（保守方向安全）
    //
    // ★ src 必须是 'pad-bbox'，不能留空。
    //   留空时下游 `obs.src || 'contour'` 会把它打印成 `contour` —— 一个读起来像
    //   「读到了真实轮廓」的词，而这里的 pts 只是外接盒的四个角。
    //   L6791-6797 的注释早就为 universalGeo 承认过同一件事并加了 `src: 'bbox'`，
    //   这个分支漏了；同一份认知只落实了一半。
    //
    //   这不是纯命名问题：实测 Mic_V3 的 SMD Pad to Track 五次恒定为 7，其中一条
    //   报 obsSrc='contour'、padKind='POLYGON'、obsBox=[-263,-263,656,656]
    //   （919×919 mil，且 y 最大 +656 —— 板上没有正 y）。一个假的大盒子会让布线器
    //   以为两侧都堵死而直接放弃（bothSidesTried:true）。
    //   只有标签诚实，才能统计「多少条违规是因为几何是假的而修不动」。
    return {
      kind: 'poly', owner, padKind: pk || 'PAD', src: 'pad-bbox',
      pts: [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]],
    };"""
assert s.count(OLD3) == 1, '锚点3 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# ── ④ region/polyline/fill 分支：poly.src 有则用，无则标明未解析 ────
OLD4 = "      return { ...poly, owner, padKind: owner.toUpperCase() };"
NEW4 = ("      // poly.src 是 geoPolyFromPolygon 从 getSource() 解出来的来源；\n"
        "      // 没有就标 'poly-unparsed'，不许留空被下游默认成 'contour'。\n"
        "      return { ...poly, owner, padKind: owner.toUpperCase(),\n"
        "        src: poly.src || 'poly-unparsed' };")
assert s.count(OLD4) == 1, '锚点4 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

# ── ⑤ 三处 `|| 'contour'` 默认值 → 'unlabeled' ─────────────────────
# 按 obsSrc 行数校验 —— 不要用子串计数：
# `s.count("obs.src || 'contour'")` 会把 `obs ? (obs.src || 'contour') : null` 里
# 那一段**也**数上，于是 3 处被数成 5 处。
n = len([ln for ln in s.split('\n') if "obsSrc:" in ln and "'contour'" in ln])
assert n == 3, '预期 3 处 obsSrc 默认值，实际 %d' % n
s = s.replace("obsSrc: obs ? (obs.src || 'contour') : null,",
              "obsSrc: obs ? (obs.src || 'unlabeled') : null,")
s = s.replace("obsSrc: obs.src || 'contour',",
              "obsSrc: obs.src || 'unlabeled',")

io.open(P, 'w', encoding='utf-8').write(s)

# 自检
#
# ★ 只检查代码行，跳过注释行。
#   上一个版本用 `back.count("|| 'contour'") == 0`，结果被**本脚本自己插入的注释**
#   误报：那条注释正当引用旧写法 `obs.src || 'contour'` 来说明它错在哪。
#   一条解释「旧代码错在哪」的注释，让「旧代码已改掉」的检查失败 ——
#   锚点必须钉在语义上，不能钉在子串上。
back = io.open(P, encoding='utf-8').read()
code_lines = [ln for ln in back.split('\n') if not ln.strip().startswith('//')]
code = '\n'.join(code_lines)
assert code.count("|| 'contour'") == 0, '代码里还有 contour 默认值'
assert code.count("src: 'line'") == 1
assert code.count("src: 'via'") == 1
assert code.count("src: 'pad-bbox'") == 1
assert code.count("src: 'poly-unparsed'") == 1
assert code.count("src: 'bbox'") == 1
assert code.count("src: 'slotHole'") == 1
print('  ✓ 五个几何来源全部有诚实标签，contour 默认值已清零')
import hashlib
print('  sha256_12 改后: ' + hashlib.sha256(back.encode('utf-8')).hexdigest()[:12])
