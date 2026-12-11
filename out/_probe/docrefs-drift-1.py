"""改进 doc-refs：区分「行号漂移」与「锚点消失」，并加验证式 --fix。

## 为什么

`docs/FAILURES.md` 的 16 处引用此刻全红，但实测：**16 处锚点文本全部还在
pipeline3.js 里**，只是行号漂移了 +2（别的会话编辑 pipeline3.js 造成）。

闸门现在的输出只说「锚点已不在这一行」，不区分两种情况：
  · **漂移**：锚点还在，只是行号错了 → 机械可修，且修完能自验
  · **消失**：锚点内容在文件里彻底找不到 → 文档在说一件**不存在**的事，
    严重得多（「自查记录」变成「编造证据」）

这跟本 session 反复出现的主题一致：**把「可修的小事」和「严重的事」分开报**，
否则人只会看到一片红然后忽略它。

## 改法

1. 锚点不符时，在目标文件里搜锚点文本：
   - 找到 → `kind: 'drift'`，记 `newLine`（唯一命中）或 `hits`（多处）
   - 找不到 → `kind: 'gone'`
2. 报告分开打印，数字分开统计
3. `--fix`：只修 `drift` 且**修完能自验**的那些：
   - 单数字 spec：要求锚点在该文件唯一命中
   - 逗号/范围 spec：对每个候选位移 delta 检查 spec 里**所有**数字
     是否都落在含锚点的行上，取唯一可行的 delta
   - 修完重跑一遍闸门；仍有红就退 1（不许「我改了就算好」）

## 为什么不是「删掉行号只留锚点」

闸门自己的设计意图（L30-31）写着：发布文档里的引用指错了就是错，
因为 FAILURES.md 的全部可信度来自「每条都给了代码位置」。
行号是有用的（人能直接跳过去）；要做的是让它**能被机械校验并修正**，
而不是放弃它。
"""
import io

P = 'test/doc-refs.mjs'
s = io.open(P, encoding='utf-8').read()

# ── ① 锚点不符的分支：区分 drift / gone ───────────────────────────
OLD = """    const anchor = m[3]
    if (anchor) {
      anchoredRefs += 1
      const first = parseNumbers(spec)[0]
      if (first && first <= L.length && !anchorOk(L[first - 1], anchor)) {
        sink.push({
          doc,
          ref: `${target.rel}:${first}`,
          why: `锚点「${anchor}」已不在这一行（现在这行是「${normLine(L[first - 1]).slice(0, 60)}」）`,
        })
      }
    }"""

NEW = """    const anchor = m[3]
    if (anchor) {
      anchoredRefs += 1
      const first = parseNumbers(spec)[0]
      if (first && first <= L.length && !anchorOk(L[first - 1], anchor)) {
        // 【漂移 vs 消失】这两种情况严重性完全不同，必须分开报：
        //   · drift —— 锚点文本还在文件里，只是行号错了。机械可修，修完能自验。
        //   · gone  —— 锚点内容在文件里彻底找不到。文档在描述一件**不存在**的事，
        //              这是「自查记录」退化成「编造证据」的信号。
        // 旧版一律说「锚点已不在这一行」，读者无法分辨该改文档还是该紧张。
        const want = normLine(anchor)
        const hits = []
        for (let i = 0; i < L.length; i += 1) {
          if (normLine(L[i]).includes(want)) hits.push(i + 1)
        }
        if (hits.length) {
          sink.push({
            doc,
            ref: `${target.rel}:${first}`,
            kind: 'drift',
            spec,
            anchor,
            hits,
            why: `锚点还在，行号漂了：第 ${first} 行现在是`
              + `「${normLine(L[first - 1]).slice(0, 48)}」；`
              + `锚点「${anchor}」实际在第 ${hits.join('/')} 行`,
          })
        } else {
          sink.push({
            doc,
            ref: `${target.rel}:${first}`,
            kind: 'gone',
            anchor,
            why: `锚点「${anchor}」在 ${target.rel} 里**完全找不到** —— `
              + `文档在引用一段不存在的代码（现在第 ${first} 行是`
              + `「${normLine(L[first - 1]).slice(0, 48)}」）`,
          })
        }
      }
    }"""
assert s.count(OLD) == 1, '锚点分支不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  ① 已加 drift / gone 区分')
