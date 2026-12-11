"""doc-refs 第二阶段：填路径缓存 + 报告分类 + 接上 --fix。

改动：
① 在 `const L = lines(target.abs)` 处填 RESOLVE_CACHE_FOR_FIX
② 报告段：把硬红按 drift / gone 分开打印并计数
③ 结论行带上 drift/gone 数
④ 入口：--fix 时先修再重跑（不许改完就算好）
"""
import io

P = 'test/doc-refs.mjs'
s = io.open(P, encoding='utf-8').read()

# ── ① 填路径缓存 ───────────────────────────────────────────────────
OLD1 = "    const L = lines(target.abs)"
NEW1 = ("    // --fix 需要「ref 里的相对路径 → 绝对路径」，就在这里记下来。\n"
        "    RESOLVE_CACHE_FOR_FIX.set(target.rel, target.abs)\n"
        "    const L = lines(target.abs)")
assert s.count(OLD1) == 1, 'L 锚点不唯一: %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ── ② 报告：drift / gone 分开 ──────────────────────────────────────
OLD2 = """section('烂引用（发布文档，必须修）', hard)"""
NEW2 = """// 【漂移 vs 消失分开报】两者的处置完全不同：
//   漂移 = 锚点还在、行号错了 → 可以机械修（--fix），也可人工扫一眼
//   消失 = 锚点在文件里彻底没了 → 文档在描述一段不存在的代码，必须人工重写该条
const hardDrift = hard.filter((b) => b.kind === 'drift')
const hardGone = hard.filter((b) => b.kind === 'gone')
const hardOther = hard.filter((b) => b.kind !== 'drift' && b.kind !== 'gone')
section('烂引用 · 行号漂移（锚点还在，可用 --fix 机械修正）', hardDrift)
section('烂引用 · 锚点消失（文档在引用不存在的代码，必须人工）', hardGone)
section('烂引用（发布文档，必须修）', hardOther)"""
assert s.count(OLD2) == 1, 'section 锚点不唯一'
s = s.replace(OLD2, NEW2)

# ── ③ 结论行带 drift/gone ─────────────────────────────────────────
OLD3 = """      ? `DOCREFS=FAIL  发布文档 ${hard.length} 处 + 对账 ${tallyProblems.length} 处 + 闸门自身 ${selfProblems.length} 处`"""
NEW3 = """      ? `DOCREFS=FAIL  发布文档 ${hard.length} 处`
        + `（其中行号漂移 ${hardDrift.length}、锚点消失 ${hardGone.length}）+ `
        + `对账 ${tallyProblems.length} 处 + 闸门自身 ${selfProblems.length} 处`"""
assert s.count(OLD3) == 1, '结论锚点不唯一'
s = s.replace(OLD3, NEW3)

# ── ④ 入口：--fix ─────────────────────────────────────────────────
OLD4 = """// 退出码：真有错 → 1；没有样本 → 2；否则 0。三态互斥，不允许同时成立。
process.exit(bad ? 1 : (noSample.length ? 2 : 0))"""
NEW4 = """// 退出码：真有错 → 1；没有样本 → 2；否则 0。三态互斥，不允许同时成立。
const exitCode = bad ? 1 : (noSample.length ? 2 : 0)

// ── --fix：只修「行号漂移」，修完**重跑整条闸门**再看退出码 ──────
// 不许「我改了就算好」：修完必须让闸门自己重新判一次，并把它的退出码当结论。
if (process.argv.includes('--fix')) {
  if (!hardDrift.length) {
    console.log('\\n  --fix：没有可机械修正的行号漂移')
  } else {
    const { fixed, skipped } = fixDocs(hardDrift)
    if (fixed.length) {
      console.log(`\\n  ── --fix 已修正 ${fixed.length} 处行号漂移 ──`)
      for (const f of fixed) {
        console.log(`  ✓ ${f.doc}  ${f.oldSpec} → ${f.newSpec}  「${f.anchor}」（位移 ${f.delta > 0 ? '+' : ''}${f.delta}）`)
      }
    }
    if (skipped.length) {
      console.log(`\\n  ── --fix 跳过 ${skipped.length} 处（无法安全修正）──`)
      for (const k of skipped) {
        console.log(`  · ${k.doc} ${k.ref || ''} 「${k.anchor || ''}」：${k.why}`)
      }
    }
    if (fixed.length) {
      // 重跑自己：子进程跑一次不带 --fix 的闸门，用它的退出码当结论。
      // 这样「修完之后还有没有红」由闸门自己回答，不由 fixer 自述。
      console.log('\\n  ── 重跑闸门验证修正结果 ──')
      const { spawnSync } = require('node:child_process')
      const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)],
        { encoding: 'utf8', timeout: 600000 })
      const tail = ((r.stdout || '') + (r.stderr || ''))
        .split('\\n').filter((l) => /DOCREFS=|✗/.test(l)).slice(-8).join('\\n')
      console.log(tail.split('\\n').map((l) => '  ' + l).join('\\n'))
      process.exit(r.status === null ? 2 : r.status)
    }
  }
}
process.exit(exitCode)"""
assert s.count(OLD4) == 1, '退出锚点不唯一'
s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  ② 已完成：路径缓存 + 分类报告 + --fix 入口')
