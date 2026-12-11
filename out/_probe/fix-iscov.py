"""按实际文本替换 isCovered（加正则分支）。"""
import io

P = 'test/negative-coverage.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  const isCovered = (concreteName) => {
    const n = concreteName.replace(/\\s+/g, ' ').trim();
    if (!n) return false;
    return claimsList.some((c) => {
      const cc = String(c).replace(/\\s+/g, ' ').trim();
      if (cc.length < 5) return false;
      if (cc.includes(n)) return true;
      return n.includes(cc) && cc.length >= n.length * 0.6;
    });
  };"""

NEW = """  const isCovered = (probe) => {
    // probe 以 'RE:' 开头 = 逐项变量的正则形态（`产物 ${f} 存在` → /产物 .* 存在/）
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
      if (cc.includes(n)) return true;
      return n.includes(cc) && cc.length >= n.length * 0.6;
    });
  };"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已加正则分支')
