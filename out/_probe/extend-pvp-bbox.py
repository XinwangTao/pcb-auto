"""扩闸门：除 obsBox 外也扫 bBox（trackDogleg 用），否则改后拿不到样本。

## 实测发现

v3 修复后 `clearanceSkipNoPush` **不再发生**（布线器不再「两侧都堵死」而放弃），
所以 `obsBox` 变成 0 条 —— 判据③ 永远没有改后样本。

但 `trackDogleg.bBox` 有值，而且它同样来自焊盘几何：

| 版本 | trackDogleg.bBox |
|---|---|
| v2（错） | `[-2434,-2446,162,162]` = 2596×2608 mil 假盒子 |
| v3（修好） | `[111,-2446,162,-2422]` = **51×24 mil 真实** |

另一个：v2 `[-263,-263,656,656]`（919×919）→ v3 `[617,-263,656,-198]`（39×65）。

**所以闸门必须同时扫 obsBox 和 bBox**，否则修好了反而看不见。
"""
import io

P = 'test/polygon-vertex-parse.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  for (const e of (lg.entries || [])) {
    if (!e || typeof e !== 'object' || !e.v || typeof e.v !== 'object') continue;
    const b = e.v.obsBox;
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) continue;
    stat.total++;"""

NEW = """  for (const e of (lg.entries || [])) {
    if (!e || typeof e !== 'object' || !e.v || typeof e.v !== 'object') continue;
    // ★ 必须同时扫 obsBox 和 bBox。
    //   实测：v3 修好后 `clearanceSkipNoPush` 不再发生（布线器不再「两侧都堵死」
    //   而放弃），于是 obsBox 变 0 条 —— 只看 obsBox 会永远没有改后样本。
    //   而 trackDogleg.bBox 同样来自焊盘几何，且变化明显：
    //     v2 [-2434,-2446,162,162]（2596x2608 假） → v3 [111,-2446,162,-2422]（51x24 真）
    //     v2 [-263,-263,656,656]（919x919 假）     → v3 [617,-263,656,-198]（39x65 真）
    const b = Array.isArray(e.v.obsBox) ? e.v.obsBox
      : (Array.isArray(e.v.bBox) ? e.v.bBox : null);
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) continue;
    stat.total++;"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已扩：同时扫 obsBox 和 bBox')
