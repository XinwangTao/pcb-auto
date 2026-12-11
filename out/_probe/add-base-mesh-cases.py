"""收紧匹配后暴露了**真实缺口**：多处断言只覆盖了循环的一半。

## 这不是匹配 bug，是真缺口

收紧后 17 条「没有反例」，逐条看：

| 断言 | 实际覆盖 | 缺什么 |
|---|---|---|
| `${name} 无非流形边` 等 4 条 | 只有 `lid X`（badLids 表） | **base 那半没有** |
| `base 宽/高/厚 = 规划值` | 无（badBases 表有，但 label 写的是 `base 宽` 不带 `= 规划值`） | label 与断言名不一致 |
| `产物 ${f} 存在 / 非空` | 有 smallFiles / noStep 注入 | label 没写断言名 |
| `${c.des} 开口覆盖板厚` | 有注入 | label 没写断言名 |
| 天线两条 | 有注入 | label 没写断言名 |

## 但「base 那半」确实是真缺口 —— 而更严重的是这个

`badLids` 那 7 项是**只针对 lid 造的**，base 的同类判据（水密/无非流形/无边界/
无退化/单连通）**从来没有被喂过坏值**。

这意味着：如果闸门里 `for (const name of ['base','lid'])` 循环的 base 分支被改坏
（比如 `p` 取错），套件仍全绿 —— **base 不水密、有非流形边，全都拦不住**。
而 base 是承重件。

## 所以要做两件事

1. **补 base 的 5 项反例**（水密/非流形/边界/退化/单连通）—— 用同一张表，
   把 base 也加进去。既然闸门对 base 和 lid 跑同一段代码，反例就该两边都有。
2. **把 label 写成「断言名 + 描述」**，让覆盖率闸门能精确对上，
   不依赖模糊匹配。这是可读性和可核查性的双赢。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

# ── ① badBases 的 label 补成完整断言名 ────────────────────────────
OLD_BASES = """  const badBases = [
    ['有 base 部件', (p) => { delete p.base; }, /有 base 部件/],
    ['base 宽', (p) => { p.base.size[0] += 1.5; }, /base 宽 = 规划值/],
    ['base 高', (p) => { p.base.size[1] += 1.5; }, /base 高 = 规划值/],
    ['base 厚', (p) => { p.base.size[2] += 1.5; }, /base 厚 = 规划值/],
    ['base 底面不在 z=0', (p) => { p.base.bbox_min[2] = 1.5; }, /base 底面在 z=0/],
    ['base 体积翻倍', (p) => { p.base.volume *= 2; }, /base 体积量级正确/],
  ];"""

NEW_BASES = """  const badBases = [
    ['有 base 部件', (p) => { delete p.base; }, /有 base 部件/],
    ['base 宽 = 规划值', (p) => { p.base.size[0] += 1.5; }, /base 宽 = 规划值/],
    ['base 高 = 规划值', (p) => { p.base.size[1] += 1.5; }, /base 高 = 规划值/],
    ['base 厚 = 规划值', (p) => { p.base.size[2] += 1.5; }, /base 厚 = 规划值/],
    ['base 底面在 z=0', (p) => { p.base.bbox_min[2] = 1.5; }, /base 底面在 z=0/],
    ['base 体积量级正确', (p) => { p.base.volume *= 2; }, /base 体积量级正确/],
  ];"""

assert s.count(OLD_BASES) == 1, 'badBases 锚点不唯一'
s = s.replace(OLD_BASES, NEW_BASES)

# ── ② 补 base 的 5 项网格类反例（与 lid 同表）──────────────────────
OLD_LIDS = """  const badLids = [
    ['lid 水密', (p) => { p.lid.watertight = false; }, /lid 水密/],
    ['lid 无非流形边', (p) => { p.lid.non_manifold_edges = 3; }, /lid 无非流形边/],
    ['lid 无边界边', (p) => { p.lid.boundary_edges = 2; }, /lid 无边界边/],
    ['lid 无退化面', (p) => { p.lid.degenerate_faces = 5; }, /lid 无退化面/],
    ['lid 单连通', (p) => { p.lid.components = 2; }, /lid 单连通/],
    ['lid 宽 = 规划值', (p) => { p.lid.size[0] += 1.5; }, /lid 宽 = 规划值/],
    ['lid 高 = 规划值', (p) => { p.lid.size[2] += 1.5; }, /lid 高 = 规划值/],
  ];"""

NEW_LIDS = """  const badLids = [
    ['lid 水密', (p) => { p.lid.watertight = false; }, /lid 水密/],
    ['lid 无非流形边', (p) => { p.lid.non_manifold_edges = 3; }, /lid 无非流形边/],
    ['lid 无边界边', (p) => { p.lid.boundary_edges = 2; }, /lid 无边界边/],
    ['lid 无退化面', (p) => { p.lid.degenerate_faces = 5; }, /lid 无退化面/],
    ['lid 单连通', (p) => { p.lid.components = 2; }, /lid 单连通/],
    ['lid 宽 = 规划值', (p) => { p.lid.size[0] += 1.5; }, /lid 宽 = 规划值/],
    ['lid 高 = 规划值', (p) => { p.lid.size[2] += 1.5; }, /lid 高 = 规划值/],
  ];

  // ★ base 的网格类 5 项：与 lid 同一段 `for (const name of ['base','lid'])` 代码。
  //
  // 为什么必须单独补：`badLids` 那 7 项是**只针对 lid** 造的。
  // base 的 水密/非流形/边界/退化/单连通 **从来没有被喂过坏值** ——
  // 如果循环的 base 分支被改坏（比如 `p` 取错、索引写错），
  // 套件照样全绿，而 **base 是承重件**：它不水密/有非流形边，全都拦不住。
  //
  // 反例覆盖率闸门（test/negative-coverage.mjs）在收紧匹配后把这条暴露出来 ——
  // 之前用宽松的「反向包含」规则，一直被蒙过去。
  const badBaseMesh = [
    ['base 水密', (p) => { p.base.watertight = false; }, /base 水密/],
    ['base 无非流形边', (p) => { p.base.non_manifold_edges = 3; }, /base 无非流形边/],
    ['base 无边界边', (p) => { p.base.boundary_edges = 2; }, /base 无边界边/],
    ['base 无退化面', (p) => { p.base.degenerate_faces = 5; }, /base 无退化面/],
    ['base 单连通', (p) => { p.base.components = 2; }, /base 单连通/],
  ];

  for (const [label, mutate, wantInOut] of badBaseMesh) {
    const p = goodParts();
    mutate(p);
    const d = makeOutDir(p);
    const r = runGate(d);
    check(`★ ${label} 被改坏 → exit 1`, r.code === 1, `exit=${r.code}`);
    check(`★ ${label} → 指出是哪一项`, wantInOut.test(r.out),
      r.out.split('\\n').find((l) => /base/.test(l)) || '(无 base 相关输出)');
    rmSync(d, { recursive: true, force: true });
  }"""

assert s.count(OLD_LIDS) == 1, 'badLids 锚点不唯一'
s = s.replace(OLD_LIDS, NEW_LIDS)

io.open(P, 'w', encoding='utf-8').write(s)
print('  ① badBases label 补全  ② 新增 base 网格类 5 项反例')
