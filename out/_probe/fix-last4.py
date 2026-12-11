"""改最后 4 处注释/标签，让它们含断言名。

用「按行号 + 内容前缀」替换，避免破折号数量差异导致锚点失配。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
L = io.open(P, encoding='utf-8').read().split('\n')

# 行号 → 新内容（1-based）
CHANGES = {
    331: '// ── 10. ★ USB1 开口覆盖板厚：没覆盖 → 必须 exit 1 ─────────────────',
    348: '// ── 11. ★ USB1 开口切穿侧壁：切深不够 → 必须 exit 1 ───────────────',
    363: '// ── 12. ★ USB1 开口在正确的墙上：开在对面墙 → 必须 exit 1 ─────────',
    392: '// ── 14. ★ 螺柱数量正确（截面环数）：3 孔板 → 8 环 ─────────────────',
}

n = 0
for lineno, new in CHANGES.items():
    old = L[lineno - 1]
    assert '★' in old or '── 12.' in old, f'L{lineno} 不是预期行: {old[:70]}'
    L[lineno - 1] = new
    n += 1
    print(f'  L{lineno}: {old.strip()[:56]}')
    print(f'      → {new.strip()[:56]}')

io.open(P, 'w', encoding='utf-8').write('\n'.join(L))
print(f'  已改 {n} 处')
