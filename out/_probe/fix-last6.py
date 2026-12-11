"""最后两步：
① 逐项变量的 probe 改成**正则**（`产物 ${f} 存在` → /产物 .* 存在/）
② 把仍留在注释里的 ★ 标签改成含断言名
"""
import io

# ── ① 闸门侧：逐项变量用正则匹配 ──────────────────────────────────
P = 'test/negative-coverage.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """    const lit = a.replace(/\\$\\{[^}]*\\}/g, ' ').replace(/\\s+/g, ' ').trim();
    return lit ? [lit] : [];
  };"""
NEW = """    // 逐项变量：把插值换成通配符，交给正则匹配。
    // 直接拼字面量会得到「产物 存在」，而真实 claim 是「产物 enclosure.step 存在」——
    // 子串匹配对不上。用 /产物 .* 存在/ 才表达出正确语义。
    const pat = a
      .split(/\\$\\{[^}]*\\}/)
      .map((x) => x.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&'))
      .join('[\\\\s\\\\S]{0,40}');
    return pat.trim() ? ['RE:' + pat.trim()] : [];
  };"""
assert s.count(OLD) == 1, 'probe 锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

OLD2 = """  const isCovered = (concreteName) => {
    const n = concreteName.replace(/\\s+/g, ' ').trim();
    if (!n) return false;
    return claimsList.some((c) => {
      const cc = String(c).replace(/\\s+/g, ' ').trim();
      if (cc.length < 5) return false;
      // ① claim ⊇ probe（claim 通常更长，带描述）
      if (cc.includes(n)) return true;
      // ② probe ⊇ claim 且 claim 不短于 probe 的 60%（容忍 claim 省略后半）
      return n.includes(cc) && cc.length >= n.length * 0.6;
    });
  };"""
NEW2 = """  const isCovered = (probe) => {
    // probe 以 'RE:' 开头 = 逐项变量的正则形态
    if (probe.startsWith('RE:')) {
      let re;
      try { re = new RegExp(probe.slice(3)); } catch { return false; }
      return claimsList.some((c) => {
        const cc = String(c).replace(/\\s+/g, ' ').trim();
        return cc.length >= 5 && re.test(cc);
      });
    }
    const n = probe.replace(/\\s+/g, ' ').trim();
    if (!n) return false;
    return claimsList.some((c) => {
      const cc = String(c).replace(/\\s+/g, ' ').trim();
      if (cc.length < 5) return false;
      // ① claim ⊇ probe（claim 通常更长，带描述）
      if (cc.includes(n)) return true;
      // ② probe ⊇ claim 且 claim 不短于 probe 的 60%（容忍 claim 省略后半）
      return n.includes(cc) && cc.length >= n.length * 0.6;
    });
  };"""
assert s.count(OLD2) == 1, 'isCovered 锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)
io.open(P, 'w', encoding='utf-8').write(s)
print('  ① 逐项变量改成正则匹配')

# ── ② 自测侧：注释里的 ★ 标签改成含断言名 ─────────────────────────
P2 = 'test/enclosure-verify-selftest.mjs'
t = io.open(P2, encoding='utf-8').read()

SUBS = [
    ('// ── 14. ★ 环数期望必须跟着孔数走（3 孔板 → 8 环）────────────────────',
     '// ── 14. ★ 螺柱数量正确（截面环数）：3 孔板 → 8 环 ──────────────────────'),
    ('// ── 10. ★ 开口没覆盖板厚 → 必须 exit 1 ─────────────────────────────',
     '// ── 10. ★ USB1 开口覆盖板厚：没覆盖 → 必须 exit 1 ──────────────────'),
    ('// ── 11. ★ 开口切深不够（没切穿侧壁）→ 必须 exit 1 ──────────────────',
     '// ── 11. ★ USB1 开口切穿侧壁：切深不够 → 必须 exit 1 ────────────────'),
]
n = 0
for old, new in SUBS:
    if t.count(old) == 1:
        t = t.replace(old, new)
        n += 1
    else:
        print(f'  ⚠ 跳过（{t.count(old)} 次）: {old[:50]}')
io.open(P2, 'w', encoding='utf-8').write(t)
print(f'  ② 已改 {n} / {len(SUBS)} 处注释标签')
