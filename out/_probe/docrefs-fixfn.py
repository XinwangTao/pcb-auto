"""给 doc-refs 加 --fix（验证式）与 drift/gone 分类汇总。

## --fix 的规则（严格，宁可少修）

只修 `kind: 'drift'` 的引用，且必须**修完能自验**：

1. 从 spec 里取全部数字 `nums`。
2. 对每个候选位移 `delta`（= hit − nums[0]，hit ∈ 锚点命中行）：
   检查 `nums.map(n => n + delta)` 里**每一个**数字所在的行是否都含锚点。
   只保留全部通过的 delta。
3. 恰好一个可行 delta → 改写 `path:spec "anchor"` → `path:newSpec "anchor"`。
   零个或多个 → 不修，打印原因（多个 = 无法判定该用哪个）。

修完**重跑整条闸门**，把结果作为退出码。不许「我改了就算好」。

## 为什么用「全体数字都通过」而不是「对齐第一个数字」

`pipeline3.js:8101,8199 "closestPair"` 这种逗号列表，两个数字指的是同一段代码的
两处。整体位移 +2 之后两个都应落在含锚点的行上。只对齐第一个数字的话，
第二个数字可能悄悄指错，而闸门只检查第一个（锚点只跟首个数字比，见 L181-182）
—— 那就修出了一个「绿灯的错引用」。
"""
import io
import re

P = 'test/doc-refs.mjs'
s = io.open(P, encoding='utf-8').read()

# ── ① 加 --fix 实现：插在主流程之前 ────────────────────────────────
ANCHOR = "/* ────────────────────────── 主流程 ────────────────────────── */"
assert s.count(ANCHOR) == 1, '主流程锚点不唯一'

FIX_FN = '''/* ────────────────────────── --fix（验证式行号修正）────────────────────────── */
/*
 * 只修「锚点还在、但行号漂了」的引用。规则见文件头。
 * 返回 { fixed: [...], skipped: [...] }，不做任何「改完就算好」的事 ——
 * 调用方修完必须重跑整条闸门。
 */
function planDriftFixes(problems) {
  const byDoc = new Map()
  const skipped = []
  for (const p of problems) {
    if (p.kind !== 'drift') continue
    const nums = parseNumbers(p.spec)
    if (!nums.length) { skipped.push({ ...p, why: 'spec 里没有数字' }); continue }
    // spec 里数字的字符形态（保留逗号/范围写法）
    const feasible = []
    for (const hit of p.hits) {
      const delta = hit - nums[0]
      if (!delta) continue
      // 目标文件的每一行（重新取，避免依赖外部状态）
      const targetAbs = RESOLVE_CACHE_FOR_FIX.get(p.ref.split(':')[0])
      if (!targetAbs) continue
      const L = lines(targetAbs)
      if (!L) continue
      const want = normLine(p.anchor)
      const allOk = nums.every((n) => {
        const nn = n + delta
        return nn >= 1 && nn <= L.length && normLine(L[nn - 1]).includes(want)
      })
      if (allOk) feasible.push(delta)
    }
    const uniq = [...new Set(feasible)]
    if (uniq.length !== 1) {
      skipped.push({
        ...p,
        why: uniq.length === 0
          ? '没有任何整体位移能让 spec 里全部行号都含锚点'
          : `有 ${uniq.length} 个可行位移（${uniq.join(', ')}），无法判定该用哪个`,
      })
      continue
    }
    const delta = uniq[0]
    // 重建 spec：把每个数字按原位置替换（保留 , 与 - 分隔符）
    let out = ''
    let last = 0
    for (const mm of p.spec.matchAll(/\\d+/g)) {
      out += p.spec.slice(last, mm.index) + (Number(mm[0]) + delta)
      last = mm.index + mm[0].length
    }
    out += p.spec.slice(last)
    const list = byDoc.get(p.doc) || []
    list.push({ oldSpec: p.spec, newSpec: out, anchor: p.anchor, delta, ref: p.ref })
    byDoc.set(p.doc, list)
  }
  return { byDoc, skipped }
}

/** ref 里的路径（`pipeline3.js:8162` 的 `pipeline3.js`）→ 绝对路径。 */
const RESOLVE_CACHE_FOR_FIX = new Map()

function fixDocs(problems) {
  const { byDoc, skipped } = planDriftFixes(problems)
  const fixed = []
  for (const [doc, list] of byDoc) {
    const abs = join(ROOT, doc)
    if (!existsSync(abs)) { skipped.push({ doc, why: '文档不存在' }); continue }
    let text = readFileSync(abs, 'utf8')
    for (const it of list) {
      // 精确替换：`<spec> "<anchor>"` —— 锚点文本唯一，所以不会改错地方
      const from = `${it.oldSpec} "${it.anchor}"`
      const to = `${it.newSpec} "${it.anchor}"`
      const count = text.split(from).length - 1
      if (count !== 1) {
        skipped.push({ doc, ref: it.ref, anchor: it.anchor, why: `文档里「${from}」出现 ${count} 次，不是 1 次` })
        continue
      }
      text = text.replace(from, to)
      fixed.push({ doc, ...it })
    }
    writeFileSync(abs, text)
  }
  return { fixed, skipped }
}

'''

s = s.replace(ANCHOR, FIX_FN + ANCHOR)

# ── ② 需要 writeFileSync 导入 ────────────────────────────────────
OLD_IMP = "import { existsSync, readFileSync } from 'node:fs'"
if OLD_IMP in s and 'writeFileSync' not in s.split('\n')[0:60].__str__():
    s = s.replace(OLD_IMP, "import { existsSync, readFileSync, writeFileSync } from 'node:fs'")
    print('  已补 writeFileSync 导入')

io.open(P, 'w', encoding='utf-8').write(s)
print('  ① 已加 --fix 实现框架')
