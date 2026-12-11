
## 9.24 · 70% 的障碍物几何来源被一个默认值冒充成「轮廓」

### 缺陷：`obs.src || 'contour'`

`resolveObstacle` 的几何对象有六条来源路径，其中**三条返回的是外接盒四个角**
（伪轮廓），三条是真实读数。改前只有一条路径设了 `src`：

| 路径 | 返回的几何 | 改前 `src` |
|---|---|---|
| `resolveByOwner('line')` | 真实线段读数 | ✗ 未设 |
| `resolveByOwner('via')` | 真实圆读数 | ✗ 未设 |
| **`resolveByOwner('pad')`** | **外接盒 4 角（伪轮廓）** | ✗ 未设 |
| `resolveByOwner('region'…)` | 真多边形 / 或解析失败 | ✗ 未设 |
| `universalGeo` | 外接盒 4 角（伪轮廓） | ✓ `bbox` |
| `slotHole` | 真槽孔 | ✓ `slotHole` |

而下游三处遥测都写：

```js
obsSrc: obs.src || 'contour'
```

**于是焊盘的外接盒被打印成 `obsSrc: 'contour'`** —— 一个读起来像
「读到了真实轮廓」的词。而 L6505 的注释自己写着「焊盘用外接矩形当轮廓」。
**注释说它是盒子，遥测说它是轮廓。**

### 规模：不是个别现象

新闸门第一次运行就量出来了（分母 = 有 `obsSrc` 的遥测条数）：

```
扫描 260 个产物目录
有 obsSrc 的遥测条数（分母）：210
  contour    147 条   70%    ← 那个不劳而获的默认值
  bbox        60 条   28.6%  伪几何
  slotHole     3 条    1.4%
```

**70% 被默认值冒充，28.6% 明标伪几何 —— 合起来 98.6% 的障碍物几何不是真轮廓。**

### 为什么这不只是命名问题

`Mic_V3` 的 `SMD Pad to Track` 五次构建**恒定为 7**（§9.23），其中一条：

```
clearanceSkipNoPush: obstacleType="SMD Pad", padKind="POLYGON",
  obsSrc="contour", obsBox=[-263,-263,656,656], obsWH=[919,919],
  bothSidesTried=true
```

板坐标是 x∈[0,1625]、y∈[-3700,0]，那个盒子 **y 最大 +656** —— 板上没有正 y。
919×919 mil ≈ 23×23 mm，不可能是 SMD 焊盘的真实轮廓。

**一个假的大盒子会让布线器以为两侧都堵死，于是直接放弃**（`bothSidesTried: true`）。
如果这是恒定 7 条的来源，那「诚实标签」就是定位它的第一步：
只有标签诚实，才能统计「多少条违规是因为几何是假的而修不动」。

### 改法（只改标签，不动任何几何或决策）

| 路径 | 新 `src` |
|---|---|
| line | `line` |
| via | `via` |
| **pad** | **`pad-bbox`** |
| region/polyline/fill | `poly.src` 或 `poly-unparsed` |
| universalGeo | `bbox`（不变） |
| slotHole | `slotHole`（不变） |

下游 `obs.src || 'contour'` → `obs.src || 'unlabeled'`：
**一个没设的来源不该被打印成一个看起来像测量的词。**

几何数值、判定逻辑、返回结构一律不动 ⇒ 这个改动不影响任何已有结果，
只让遥测开始说真话。

### 第 83 道闸门 `test/obstacle-geometry-honesty.mjs`

| # | 判据 |
|---|---|
| ① | 代码里不许再有 `obs.src \|\| 'contour'` 默认值（**注释里可以引用**旧写法） |
| ② | `resolveByOwner` 的每个几何返回点必须显式设置 `src` |
| ③ | 历史遥测 `obsSrc` 的取值必须落在闭集内；`contour` 进**已废弃**集合 |
| ③b | **改动后**（> `2026-12-07T21:10:00Z`）的产物不许再有废弃标签 |
| ④ | 报出伪几何占比（分母 = 有 `obsSrc` 的遥测条数） |

判据③ 是 baseline 式的：历史 147 条 `contour` 是旧账（改不了），
但**改后一条都不许有** —— 这样旧账不会变成永久的沉默。

### 我自己在这轮上把一份 1800 行的文档砍成了 30 行

修 `doc-refs` 行号漂移时，我的替换公式错了两次：

**错 1：漏掉匹配之后的文本**

```python
text = text[:m.start()] + repl + m.group(0)[q:]
#                                        ↑ 只到匹配结束，text[m.end():] 从未拼回
```

因为循环是 `reversed(matches)`，**第一次就处理最右侧的匹配** ——
于是它之后的整个文档尾巴被砍掉。实测替换 #1 就把 78204 字符砍到 30253。

**错 2：吃掉行号与引号之间的空格**

`m.group(0)[q:]` 从引号开始，原文是 `pipeline3.js:8348 "…"`（数字后有空格），
替换后变成 `pipeline3.js:8366"…"`。语义没变，但**一份文档被「修」成排版错乱，
同样算损坏**。

**救了我的是我自己上一版顺手加的「写回前行数自检」**：

```
AssertionError: docs\FAILURES.md 行数会从 1800 掉到 35 —— 拒绝写回（这是截断，不是修改）
```

自检救了文件，但**修复必须是公式正确，不是靠自检兜底**。正确公式：

```python
q = m.group(0).index('"')
head = m.group(0)[:q]            # 'pipeline3.js:8348 '
numpart = head.rstrip()
sep = head[len(numpart):]        # ' '
text = text[:m.start()] + repl + sep + m.group(0)[q:] + text[m.end():]
```

### 还有一条：引用可以是「行号列表」

`docs/FAILURES.md` 有一条引用是 `pipeline3.js:7051,7025,7036 "log('viaRestoreDiag'"` ——
**三个行号**，而锚点正好有 **3 处**（L7069/7076/7087）。

我的正则只支持 `(\d+)(?:,(\d+))?`（最多两个），所以整条没被匹配 ——
这就是「扫到 29 条、修正 15 条」里缺的那些之一。

正确处理：**列表 ↔ 列表，按出现顺序映射**；数量对不上就报错不猜
（锚点数 ≠ 文档列举数 ⇒ 这条引用已经不是原来的意思了）。

修好后 `doc-refs` 的锚点核对数从 **47** 升到 **62** ——
说明这些修复让更多引用真的对上了内容，而不只是「指到非空行」。

### 结果

```
OBSTACLE-GEOMETRY-HONESTY=PASS
  6 条几何路径全部有诚实 src；历史 210 条 obsSrc 落在闭集内
  （伪几何 60 条 = 改前产物）；③b 无样本（改动后尚无产物）
```

闸门 82 → **83**。

### 复算

```powershell
node test/obstacle-geometry-honesty.mjs     # PASS（判据③b 报无样本，不冒充 0 违规）
python out/_probe/prove-ogh.py                7 处注入全抓
node out/_probe/check-label-state.mjs         六个几何路径的 src 现状
python out/_probe/debug-transform.py           截断 bug 的逐步复现
python out/_probe/diff-failures.py            FAILURES.md 相对 HEAD 的逐行差异
```
