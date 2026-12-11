"""修 POLYGON 顶点解析（第二次）—— 真实格式是「开头一个 'L'，之后全部数字」。

## 实测数据（EDA 探针直接 dump，2026-12-08T06:0x）

6 个 POLYGON 焊盘的 `raw[1]`：

```
id=81ca202538ba8bf3e35  arrLen=337  types={number:336, string:1}
  first12 = [650.145, -209.726, "L", 648.835, -209.767, 647.53, -209.89, ...]
id=49a3e8d5c80dc72ae35  arrLen=19   types={number:18, string:1}
  first12 = [162.183, -2674.172, "L", 162.183, -2685.982, 162.189, -2685.982, ...]
```

**格式是**：`[x0, y0, "L", x1, y1, x2, y2, x3, y3, ...]`

即：**开头一对坐标，然后一个 `"L"` 指令，之后全是连续的坐标对**（没有交错指令）。

## 我的 `hasCmd ? 3 : 2` 为什么还是错

`hasCmd=true` ⇒ 选步长 3 ⇒ 取 (0,1)=(x0,y0)、（3,4）、（6,7）…
但真实坐标对是 (3,4)、(5,6)、(7,8)… —— **步长 3 跳过了一半坐标，且错位**。

两种步长的实测结果（同一个焊盘）：

```
boxStep2 = [-263.269, -209.726, 650.145, 656.041]   ← 错位（把 y 当 x）
boxStep3 = [-263.269, -263.229, 656.041, 656.041]   ← 与遥测 obsBox 一致，也是错的
```

`boxStep3` 恰好等于观测到的 `[-263,-263,656,656]`（遥测里四舍五入后，
且 x0≈y0、x1≈y1 因为纠错后 min/max 落在同样的混合集合上）。

**真正正确的结果**：先剥掉开头的 `"L"` 及之前那一对，剩下的纯数字按步长 2 读。
或者更稳：**先过滤掉所有字符串元素，剩下的数字每两个一组**。

```
数字流 = [650.145, -209.726, 648.835, -209.767, 647.53, -209.89, ...]
按 2 分组 ⇒ (650.145,-209.726) (648.835,-209.767) (647.53,-209.89) ...
```

对 `e35`：数字 336 个 ⇒ 168 个点，是那个环形焊盘的真实轮廓。
bbox 才是有意义的。

## 验证：用真实数据算

`e35` 的数字流极值（我脚本里算的 boxStep2 是把 y 当 x，所以不能用）。
正确做法：数字流按 2 分组后取每组第一个为 x、第二个为 y。

## 为什么必须修

这个焊盘 center=(623.4, -230.6)，而 `SMD Pad to Track` 的违规点就在 (617,-231) ——
**正是这个焊盘**。它的真实 bbox 会比 919x919 小得多，布线器就不会判定
「两侧都堵死」。
"""
import hashlib
import io

P = 'scripts/pipeline3.js'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """      const vidx = raw[1];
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
      }"""

NEW = """      const vidx = raw[1];
      if (Array.isArray(vidx)) {
        // ★★ 真实格式（EDA 探针直接 dump 实测，2026-12-08T06:0x）：
        //
        //   [x0, y0, 'L', x1, y1, x2, y2, x3, y3, ...]
        //
        //   即「开头一对坐标 + 一个 'L' 指令 + 之后全部是连续坐标对」。
        //   实测 6 个 POLYGON 焊盘，types 全是 {number: 336 或 18, string: 1}
        //   —— **只有 1 个字符串**，位置在索引 2。
        //
        //   之前两版都错：
        //     v1  `for (i = 0; i < n-1; i++)`  + typeof 双条件
        //         ⇒ 对纯数字区段取出重叠对 (x0,y0)(y0,x1)(x1,y1)… 错位
        //     v2  `hasCmd ? 3 : 2`（我上一版的「修法」）
        //         ⇒ hasCmd=true 选步长 3，跳过一半坐标且错位
        //
        //   实测两种步长都错（同一个焊盘）：
        //     step2 box = [-263.269, -209.726, 650.145, 656.041]
        //     step3 box = [-263.269, -263.229, 656.041, 656.041]  ← 与遥测一致，仍错
        //
        //   正确做法：**先把所有字符串元素滤掉，剩下的数字每两个一组**。
        //   这样对上述任何变体都成立（无论 'L' 出现在开头、中间还是多处）。
        const nums = [];
        for (const v of vidx) {
          if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
        }
        const vx = [], vy = [];
        for (let i = 0; i + 1 < nums.length; i += 2) {
          vx.push(nums[i]); vy.push(nums[i + 1]);
        }
        if (vx.length >= 3) {
          box = [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)];
        }
      }"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

back = io.open(P, encoding='utf-8').read()
assert back.count('for (const v of vidx) {') == 1
assert 'const step = hasCmd ? 3 : 2;' not in back
assert back.count('for (let i = 0; i + 1 < nums.length; i += 2)') == 1
print('  ✓ 已改为「滤掉字符串 → 数字每两两一组」')
