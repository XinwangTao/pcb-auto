"""修 negative-coverage 的匹配算法 —— 动态断言名要按「插值后的实际名」比对。

## 问题

闸门里有 `for (const name of ['base','lid'])` 循环，断言名是模板串：
  `${name} 无非流形边`  → 实际是 `base 无非流形边` / `lid 无非流形边`

而反例 label 写的是 `lid 无非流形边`（具体名）。
我原来的匹配把 `每次 ${name}` 去掉插值得到 `无非流形边`，然后要求反例文本含
`无非流形边` —— **`badLids` 表里的 label 是 `lid 无非流形边`，含「无非流形边」，
应该能匹配上**。为什么没匹配上？

因为我的 `extractNegativeClaims` 只抓 `check('★ ...')`。
而 `badLids` 表里的反例是这个形状：

    const badLids = [
      ['lid 无非流形边', (p) => { ... }, /lid 无非流形边/],
    ];
    ...
    check(`★ ${label} 被改坏 → exit 1`, ...)

即 label 是 `lid 无非流形边`，但 `check` 的那一行的字符串是
`` `★ ${label} 被改坏 → exit 1` `` —— 我抓到的是 `${label} 被改坏 → exit 1`，
里面没有具体名字。

## 修法

额外抓两类：
1. 反例表格里的字面量标签：`['<label>', ...]` 形式的数组首元素
2. 正则字面量（已有）

然后匹配时用「断言名的字面部分」在**全部 claim 元素各自**里找子串
（而不是拼成一个大字符串 —— 拼起来会让跨条目的偶然子串误判，也会掩盖问题）。

另外要把 `${name}` 展开成循环里的实际取值（base / lid），
否则 `` `${name} 无退化面` `` 只能靠字面部分匹配，容易与 `lid 无退化面` 混淆漏判。
"""
import io

P = 'test/negative-coverage.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 增强 extractNegativeClaims
OLD = """/** 抽 ★ 反例：label 里的文本 + 正则字面量里的文本。 */
function extractNegativeClaims(src) {
  const claims = [];
  // check('★ ...') / check(`★ ...`)
  for (const m of src.matchAll(/check\\(\\s*['"`]★\\s*([^'"`]+)['"`]/g)) claims.push(m[1]);
  // wantInOut 之类的正则字面量：/xxx/ 与 /xxx/.test(...)
  for (const m of src.matchAll(/\\/((?:\\\\.|[^/\\\\\\n]){2,60})\\/(?:[gimsuy]*)\\.test\\(/g)) {
    claims.push(m[1].replace(/\\\\(.)/g, '$1'));
  }
  return claims;
}"""

NEW = """/**
 * 抽 ★ 反例声称覆盖的断言名。四类来源：
 *
 * 1. `check('★ ...')` / ``check(`★ ...`)`` 里的字面文本
 * 2. 反例表格的标签：`['<label>', ...]` 数组首元素
 *    —— `badLids` / `badBases` 就是这个形状，`check` 那一行只有 `` `${label}` ``，
 *       不含具体名字，所以必须从表格里取
 * 3. 正则字面量 `/xxx/.test(...)`（`wantInOut` 那一类）
 * 4. 注释里以 `★` 开头的中文标题（如「★ 同轴判据必须真的会红」）
 */
function extractNegativeClaims(src) {
  const claims = [];
  // ① check('★ ...')
  for (const m of src.matchAll(/check\\(\\s*['"`]★\\s*([^'"`]+)['"`]/g)) claims.push(m[1]);
  // ② 反例表格标签：行首（可有空白）['...'（不是 check/assert 行）
  for (const m of src.matchAll(/^\\s*\\[\\s*'([^']{2,80})'\\s*,/gm)) claims.push(m[1]);
  // ③ 正则字面量
  for (const m of src.matchAll(/\\/((?:\\\\.|[^/\\\\\\n]){2,80})\\/(?:[gimsuy]*)\\.test\\(/g)) {
    claims.push(m[1].replace(/\\\\(.)/g, '$1'));
  }
  // ④ 注释里的 ★ 标题
  for (const m of src.matchAll(/\\/\\/\\s*★\\s*([^\\n]{2,80})/g)) claims.push(m[1]);
  return claims;
}"""

assert s.count(OLD) == 1, 'extract 锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# ② 匹配算法：逐 claim 找，动态名展开成循环取值
OLD2 = """  // 逐条断言：它的名字（或稳定片段）是否出现在某个反例的声称里
  const covered = [];
  const uncovered = [];
  for (const a of uniqAssertions) {
    if (a.includes('${')) {
      // 动态名：取插值后的字面部分（去掉 ${...}）
      const lit = a.replace(/\\$\\{[^}]*\\}/g, '').replace(/\\s+/g, ' ').trim();
      const hit = lit && (claimText.includes(lit) || lit.split(/[\\s（(]/)[0].length >= 2
        && claimText.includes(lit.split(/[\\s（(]/)[0]));
      (hit ? covered : uncovered).push(a);
      continue;
    }
    const hit = claimText.includes(a)
      || claimText.includes(a.split(/\\s+/).slice(1).join(' '))
      || claimText.includes(a.split(/[\\s（(]/)[0]);
    (hit ? covered : uncovered).push(a);
  }"""

NEW2 = """  // 逐条断言判定是否被覆盖。
  //
  // 动态断言名（`${name} 无退化面`）要**展开成循环实参**再比，
  // 否则只能靠去掉插值后的字面部分（`无退化面`）去撞运气 ——
  // 那样既会误判命中，也会掩盖「某个循环值其实没覆盖」。
  // 循环实参从闸门源码里抽：`for (const name of ['base','lid'])`。
  const loopValues = [];
  for (const m of gateSrc.matchAll(/for\\s*\\(\\s*const\\s+\\w+\\s+of\\s+\\[([^\\]]+)\\]\\s*\\)/g)) {
    for (const v of m[1].matchAll(/'([^']+)'/g)) loopValues.push(v[1]);
  }

  const expandDynamic = (a) => {
    // 把每个 ${xxx} 依次替换成 loopValues 的每个取值，生成具体名集合
    const parts = a.split(/\\$\\{[^}]*\\}/);
    const slots = (a.match(/\\$\\{[^}]*\\}/g) || []).length;
    if (!slots) return [a];
    if (!loopValues.length) return [a.replace(/\\$\\{[^}]*\\}/g, '')];
    // 常见情形：一个插值（循环变量）
    if (slots === 1) return loopValues.map((v) => parts.join(v));
    // 多个插值：用每个循环值填所有槽（闸门里通常只用同一循环变量）
    return loopValues.map((v) => parts.join(v));
  };

  const claimsList = claims.filter(Boolean);
  const isCovered = (concreteName) => {
    const n = concreteName.replace(/\\s+/g, ' ').trim();
    if (!n) return false;
    return claimsList.some((c) => {
      const cc = String(c).replace(/\\s+/g, ' ').trim();
      return cc.includes(n) || (n.length >= 4 && n.includes(cc) && cc.length >= 3);
    });
  };

  const covered = [];
  const uncovered = [];
  for (const a of uniqAssertions) {
    const variants = expandDynamic(a);
    // 所有变体都被覆盖才算这条断言被覆盖（循环里每个值都要有反例）
    const allHit = variants.length > 0 && variants.every((v) => isCovered(v));
    (allHit ? covered : uncovered).push(a);
  }"""

assert s.count(OLD2) == 1, '匹配锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# claimText 之后未用，删掉避免 lint 噪音
s = s.replace("  const claimText = claims.join('\\n');\n", "")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修匹配算法（循环实参展开 + 四类来源）')
