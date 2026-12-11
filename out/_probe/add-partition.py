"""加「四态划分不变量」断言 —— 让分类代码被改坏时闸门会红。

## 为什么需要

反向证明注入①把 `clean` 的判据改成 `leaves >= 0`（即把 0/0 也算成「真的干净」），
闸门**仍然 exit 0** —— 因为分类塌陷后只是让「真的干净」从 0 变成 247，
而闸门只把「真的干净变多」当成「测量段修好了」的缩小提示，不判红。

于是：如果谁把分类代码改坏，闸门会打印出一个**完全错误但看起来像好消息**的分布
（「真的干净 247 份！」），而且 PASS。这正是我这一轮反复踩的那类：
数字确凿、方向完全错误、且不报错。

## 修法

四态必须是**严格划分**（互斥 + 穷尽）：
    clean + zz + real + nul === rows.length
且每一份只落在一态里。把这条写成断言，分类塌陷时立刻违反 → 退 1。

这条不需要新的外部输入，纯内部一致性，但恰好能抓住「量具自己坏了」。
"""
import io

P = 'test/drc-zero-zero.mjs'
s = io.open(P, encoding='utf-8').read()

ANCHOR = """const real = rows.filter((r) => r.leaves > 0);
const clean = rows.filter((r) => r.leaves === 0 && r.total > 0);
const zz = rows.filter((r) => r.leaves === 0 && r.total === 0);
const nul = rows.filter((r) => r.leaves === null);"""
assert s.count(ANCHOR) == 1, '锚点不唯一: %d' % s.count(ANCHOR)

NEW = """const real = rows.filter((r) => r.leaves > 0);
const clean = rows.filter((r) => r.leaves === 0 && r.total > 0);
const zz = rows.filter((r) => r.leaves === 0 && r.total === 0);
const nul = rows.filter((r) => r.leaves === null);

// ── 划分不变量：四态必须互斥且穷尽 ──────────────────────────────────
//
// 为什么要有这条：反向证明时我把 clean 的判据改成 `leaves >= 0`
// （即把 0/0 也算成「真的干净」），闸门**仍然 PASS** ——
// 它把分类塌陷误读成「测量段修好了」，打印出「真的干净 247 份！」
// 这种**完全错误但看起来像好消息**的分布，而且不报错。
//
// 这正是本轮反复遇到的那类失败：数字确凿、方向错误、不报错。
// 划分不变量是纯内部一致性检查，不需要外部输入，却恰好能抓住「量具自己坏了」。
{
  const sum = real.length + clean.length + zz.length + nul.length;
  const problems = [];
  if (sum !== rows.length) {
    problems.push(`四态合计 ${sum} ≠ 总数 ${rows.length}（有样本被重复归类或漏掉）`);
  }
  // 互斥：任一目录不能出现在两个态里
  const seen = new Map();
  for (const [tag, list] of [['real', real], ['clean', clean], ['zz', zz], ['nul', nul]]) {
    for (const r of list) {
      if (seen.has(r.dir)) problems.push(`${r.dir} 同时属于 ${seen.get(r.dir)} 与 ${tag}`);
      else seen.set(r.dir, tag);
    }
  }
  if (problems.length) {
    console.error(`✗ 四态划分不成立 —— 分类代码有问题，上面那份分布不可信：`);
    for (const p of problems.slice(0, 6)) console.error('    ' + p);
    console.error('  注意：这可能是「量具坏了」而非「数据变了」。');
    console.error('  在这种状态下打印的任何比例都不该被引用。');
    process.exit(1);
  }
}"""
s = s.replace(ANCHOR, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已加四态划分不变量')
