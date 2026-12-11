"""① 修 test/build-board-args.mjs 里会误导的读数（成功时也打印失败文案）。
② 反向证明：把 scripts/build-board.mjs 的修复临时撤回，测试必须变红。
"""
import io
import shutil

# ── ① 修 detail ──────────────────────────────────────────────────────
p = 'test/build-board-args.mjs'
s = io.open(p, encoding='utf-8').read()
old = "!/耗时:\\s*\\d/.test(out), '(出现了耗时汇总)')"
new = "!/耗时:\\s*\\d/.test(out), /耗时:\\s*\\d/.test(out) ? '出现了耗时汇总' : '')"
n = s.count(old)
print('  ① detail 锚点 count =', n)
assert n == 1, '锚点不唯一'
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8').write(s)
print('  ① 已修：detail 只在失败时给文案')

# ── ② 反向证明 ────────────────────────────────────────────────────────
shutil.copyfile('scripts/build-board.mjs', 'out/_probe/build-board.good.mjs')
g = io.open('scripts/build-board.mjs', encoding='utf-8').read()
assert 'const designAbs = resolve(ROOT, designArg);' in g
broken = g.replace(
    'const designAbs = resolve(ROOT, designArg);',
    'const designAbs = join(ROOT, designArg);  /* TEMP-BROKEN 反向证明用 */',
)
io.open('scripts/build-board.mjs', 'w', encoding='utf-8').write(broken)
print('  ② 已临时注入旧写法 join()（备份在 out/_probe/build-board.good.mjs）')
