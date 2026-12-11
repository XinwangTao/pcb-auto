"""修 negative-coverage 的匹配：去掉过宽的「反向包含」规则。

## 问题（② 注入没被抓到）

匹配函数里有这条：
    return cc.includes(n) || (n.length >= 4 && n.includes(cc) && cc.length >= 3);

第二个分支是**反向包含**（claim 是断言名的子串也算覆盖）。
它本来是为了容忍「claim 写得更长」的情况，但实测太宽了：
把 `base 底面在 z=0` 改名成 `base 底面贴合原点` 之后，
仍有某条 claim（比如 `base 底面在 z=0` 的旧文本出现在别处、
或某个更短的 claim 片段）被 `n.includes(cc)` 判成命中 —— 于是闸门仍绿。

**一个「改名也能通过」的覆盖率闸门，等于没在查覆盖。**

## 修法

匹配规则收紧成两条之一：
  ① claim 包含完整断言名（claim 写得比断言名长，比如带描述）
  ② 断言名包含完整 claim，且 **claim 长度 ≥ 断言名长度的 60%**
     （容忍「claim 只写了断言名的前半」这种写法，但不允许极短片段蒙混）

并且要求 claim 至少 5 个字符，杜绝 `的`/`在` 这类碎片命中。
"""
import io

P = 'test/negative-coverage.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  const claimsList = claims.filter(Boolean);
  const isCovered = (concreteName) => {
    const n = concreteName.replace(/\\s+/g, ' ').trim();
    if (!n) return false;
    return claimsList.some((c) => {
      const cc = String(c).replace(/\\s+/g, ' ').trim();
      return cc.includes(n) || (n.length >= 4 && n.includes(cc) && cc.length >= 3);
    });
  };"""

NEW = """  const claimsList = claims.filter(Boolean);
  //
  // 匹配必须**紧**。原来有第二个分支 `n.includes(cc)` 只要求 cc 长度 ≥3，
  // 于是把断言名改个名（`base 底面在 z=0` → `base 底面贴合原点`）之后，
  // 某个极短的 claim 片段仍能命中 —— 反向证明的 ② 注入因此**没被抓到**。
  // 一个「改名也能通过」的覆盖率闸门等于没在查覆盖。
  //
  // 现在只认两种：
  //   ① claim ⊇ 断言名（claim 写得更长，通常带描述）
  //   ② 断言名 ⊇ claim 且 claim ≥ 断言名的 60%（容忍省略后半，不允许碎片蒙混）
  const isCovered = (concreteName) => {
    const n = concreteName.replace(/\\s+/g, ' ').trim();
    if (!n) return false;
    return claimsList.some((c) => {
      const cc = String(c).replace(/\\s+/g, ' ').trim();
      if (cc.length < 5) return false;
      if (cc.includes(n)) return true;
      return n.includes(cc) && cc.length >= n.length * 0.6;
    });
  };"""

assert s.count(OLD) == 1, '匹配锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已收紧匹配规则')
