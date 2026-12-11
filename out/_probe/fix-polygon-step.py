"""修 POLYGON 顶点解析的坐标错位 bug —— 这是 SMD Pad to Track 恒定 7 的真因。

## 缺陷（实测指纹，100% 命中）

`resolveByOwner('pad')` 里解析 POLYGON 顶点：

```js
const vidx = raw[1];
for (let i = 0; i < vidx.length - 1; i++) {        // ← i++ 而不是 i += step
  if (typeof vidx[i] === 'number' && typeof vidx[i + 1] === 'number') {
    vx.push(vidx[i]); vy.push(vidx[i + 1]);
  }
}
box = [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)];
```

若顶点是**纯数字平铺** `[x0,y0,x1,y1,...]`（注释说是 `[x,y,'L',x,y,...]`，
但实测不是），`i++` 会取出**重叠的坐标对**：

```
真实矩形 (600,-250) (640,-250) (640,-210) (600,-210)
推入的 x: 600, -250, 640, -250, 640, -210, 600
推入的 y: -250, 640, -250, 640, -210, 600, -210
box = [-250, -250, 640, 640]      ← 890x890，真实只有 40x40
```

**指纹**：每个数字既进 `vx` 又进 `vy`，所以必然
`box[0] === box[1]` 且 `box[2] === box[3]`。

## 全库实测（分母：71 条带 obsBox 的遥测）

| padKind | 条数 | 满足指纹 | 比例 |
|---|---|---|---|
| **POLYGON** | **54** | **54** | **100.0%** |
| TRACK | 14 | 0 | 0.0% |
| OBSTACLE | 3 | 0 | 0.0% |

**100% vs 0% —— 这不是巧合。** 真实矩形的 bbox 恰好 `x0==y0` 且 `x1==y1`
的概率极低，54/54 全中只能是系统性错位。

样本：
```
obsBox=[-263,-263,683,683]      真实范围 [−263, 683]
obsBox=[-1924,-1924,1667,1667]  3637x3637 mil ≈ 92mm —— 绝不可能是焊盘
obsBox=[-2446,-2446,162,162]    2608x2608 mil
```

## 后果（正好解释 §9.23 的「恒定 7」）

假的大盒子让布线器以为整片区域都是铜 ⇒ 两侧都堵死 ⇒
`bothSidesTried: true` 后**直接放弃**。所以 `SMD Pad to Track` 五次构建恒定为 7：
**几何错了 ⇒ 修复策略恒失败 ⇒ 叶子数恒定。**

## 修法：按实际格式选步长

```js
const hasCmd = vidx.some((x) => typeof x === 'string');
const step = hasCmd ? 3 : 2;   // [x,y,'L',...] vs [x0,y0,x1,y1,...]
for (let i = 0; i + 1 < vidx.length; i += step) { ... }
```

两种格式都对：有指令字符串时步长 3（x,y,cmd），纯数字时步长 2（x,y）。
**不再靠 `typeof` 碰巧跳过**，而是按格式显式选步长。

## 为什么这不是「改小了会放行压线走廊」

代码注释警告过「把禁布区算小比拿不到几何更危险」。但这里不是把真几何算小 ——
是**把一个错的大盒子改回真实大小**。真实 bbox 既不过大也不过小。
"""
import hashlib
import io

P = 'scripts/pipeline3.js'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """    if (Array.isArray(raw) && (pk === 'POLYGON' || pk === 'POLY')) {
      // POLYGON → ['POLYGON', [x,y,'L',x,y,...]]；顶点是画布绝对坐标
      const vidx = raw[1];
      if (Array.isArray(vidx)) {
        const vx = [], vy = [];
        for (let i = 0; i < vidx.length - 1; i++) {
          if (typeof vidx[i] === 'number' && typeof vidx[i + 1] === 'number') {
            vx.push(vidx[i]); vy.push(vidx[i + 1]);
          }
        }
        if (vx.length >= 3) {
          box = [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)];
        }
      }
    } else if"""

NEW = """    if (Array.isArray(raw) && (pk === 'POLYGON' || pk === 'POLY')) {
      // POLYGON → ['POLYGON', <顶点数组>]；顶点是画布绝对坐标。
      //
      // ★★ 顶点数组有两种实际格式，**必须按格式选步长**：
      //   格式 A（带指令）：[x0,y0,'L',x1,y1,'L', ...]  ⇒ 步长 3
      //   格式 B（纯数字）：[x0,y0,x1,y1,x2,y2, ...]    ⇒ 步长 2
      //
      // 旧实现是 `for (i = 0; i < n-1; i++)` + `typeof` 双重条件判断。
      // 对格式 A 靠「第二个是字符串所以跳过」碰巧正确；对格式 B **完全错位**：
      // 它会把 (x0,y0)、(y0,x1)、(x1,y1)… 这样的重叠对当成点。
      //
      // 后果是 bbox 变成 [minAll, minAll, maxAll, maxAll] —— 每个数字既进 vx
      // 又进 vy，所以必然 `box[0]===box[1] && box[2]===box[3]`。这就是指纹。
      //
      // 全库实测（分母 71 条带 obsBox 的遥测）：
      //   padKind=POLYGON  54 条，**54 条满足该指纹 = 100%**
      //   padKind=TRACK    14 条，0 条 = 0%
      //   padKind=OBSTACLE  3 条，0 条 = 0%
      // 100% vs 0% 不是巧合，是系统性错位。真实矩形交互式地满足 x0==y0 的
      // 概率极低，54/54 全中只能是解析错。
      //
      // 样本：obsBox=[-263,-263,683,683]、[-1924,-1924,1667,1667]（3637mil ≈ 92mm，
      // 绝不可能是焊盘）、[-2446,-2446,162,162]。
      //
      // 假的大盒子让布线器以为整片区域都是铜，「两侧都试过」后直接放弃 ——
      // 这正是 `SMD Pad to Track` 五次构建恒定为 7 的机制：
      // **几何错了 ⇒ 修复策略恒失败 ⇒ 叶子数恒定**。
      const vidx = raw[1];
      if (Array.isArray(vidx)) {
        const hasCmd = vidx.some((x) => typeof x === 'string');
        const step = hasCmd ? 3 : 2;
        const vx = [], vy = [];
        for (let i = 0; i + 1 < vidx.length; i += step) {
          const px = vidx[i], py = vidx[i + 1];
          if (typeof px === 'number' && typeof py === 'number'
            && Number.isFinite(px) && Number.isFinite(py)) {
            vx.push(px); vy.push(py);
          }
        }
        if (vx.length >= 3) {
          box = [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)];
        }
      }
    } else if"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# 自检
back = io.open(P, encoding='utf-8').read()
assert back.count('const step = hasCmd ? 3 : 2;') == 1
assert back.count('for (let i = 0; i + 1 < vidx.length; i += step)') == 1
assert 'for (let i = 0; i < vidx.length - 1; i++) {' not in back
print('  ✓ 已改为按格式选步长；旧的 i++ 写法已清除')
