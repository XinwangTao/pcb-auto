"""给 test/enclosure-verify-selftest.mjs 补 lid 反例（8 项判据此前全无反例）。

为什么必须补：目标第 1 条要求「每条判据都必须有会红的反例自测」。
实测（out/_probe/enclosure-counterexample-coverage.mjs）32 项判据里，
**lid 的 8 项一条反例都没有**：

  有 lid 部件 / lid 水密 / lid 无非流形边 / lid 无边界边 / lid 无退化面 /
  lid 单连通 / lid 宽 = 规划值 / lid 高 = 规划值

而闸门里这 8 项是 `for (const name of ['base','lid'])` 循环出来的：
反例只针对 base 造过，lid 走同一段代码但**从未被喂过坏值**。
后果：lid 判定整段被改坏（比如把 lid 的字段读错成 base 的），套件照样全绿 ——
盖子塌了 / 尺寸不对 / 漏打印，都拦不住。

插入位置：天线那组之后、最终汇总之前。用唯一锚点断言，避免改错地方。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

ANCHOR = "console.log('');\nif (fails) {\n  console.error(`✗ 自证失败 ${fails} 项"
assert s.count(ANCHOR) == 1, '锚点不唯一: %d' % s.count(ANCHOR)

SECTION = r'''// ── 17. ★ lid 的 8 项判据各来一个反例 ────────────────────────────────
//
// 为什么单独补这一组：闸门里这 8 项是 `for (const name of ['base','lid'])`
// 循环出来的，而反例此前**只针对 base 造过**。lid 走同一段代码，却从未被喂过坏值。
//
// 后果很具体：lid 判定整段被改坏（比如把 lid 的字段读错成 base 的、或某条 chk
// 的索引写错），套件照样全绿 —— 盖子不水密 / 尺寸不对 / 部件缺失，全都拦不住。
//
// 每条都给一个**单点坏值**（只改 lid 的一个字段），这样红了就能定位到是哪一项。
{
  const badLids = [
    ['lid 水密', (p) => { p.lid.watertight = false; }, /lid 水密/],
    ['lid 无非流形边', (p) => { p.lid.non_manifold_edges = 3; }, /lid 无非流形边/],
    ['lid 无边界边', (p) => { p.lid.boundary_edges = 2; }, /lid 无边界边/],
    ['lid 无退化面', (p) => { p.lid.degenerate_faces = 5; }, /lid 无退化面/],
    ['lid 单连通', (p) => { p.lid.components = 2; }, /lid 单连通/],
    ['lid 宽 = 规划值', (p) => { p.lid.size[0] += 1.5; }, /lid 宽 = 规划值/],
    ['lid 高 = 规划值', (p) => { p.lid.size[2] += 1.5; }, /lid 高 = 规划值/],
  ];

  for (const [label, mutate, wantInOut] of badLids) {
    const p = goodParts();
    mutate(p);
    const d = makeOutDir(p);
    const r = runGate(d);
    check(`★ ${label} 被改坏 → exit 1`, r.code === 1, `exit=${r.code}`);
    check(`★ ${label} → 指出是哪一项`, wantInOut.test(r.out),
      r.out.split('\n').find((l) => /lid/.test(l)) || '(无 lid 相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 缺 lid 整个部件 ⇒ 必须红，且不许因为「lid 那 8 项被 continue 跳过」而变绿。
  // 这条防的是：`if (!p) continue;` 让 8 项判据全被跳过，只剩「有 lid 部件」一条在拦。
  {
    const p = goodParts();
    delete p.lid;
    const d = makeOutDir(p);
    const r = runGate(d);
    check('★ 缺 lid 部件 → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 缺 lid 部件 → 指出没有 lid', /有 lid 部件|没有 lid/.test(r.out),
      r.out.split('\n').find((l) => /lid/.test(l)) || '(无 lid 相关输出)');
    rmSync(d, { recursive: true, force: true });
  }
}

'''

s = s.replace(ANCHOR, SECTION + ANCHOR)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已插入 lid 反例组（%d 行）' % len(SECTION.split('\n')))
