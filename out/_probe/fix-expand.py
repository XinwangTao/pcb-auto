"""修 expandDynamic：区分「循环变量」与「逐项变量」。

## 问题

原实现把**任何** `${xxx}` 都替换成 loopValues（从
`for (const name of ['base','lid'])` 抽到的 base/lid）。于是：

    `${c.des} 选墙依据标注为 rotation`
    → 展开成 ['base 选墙依据标注为 rotation', 'lid 选墙依据标注为 rotation']

而 claim 里写的是「USB1 选墙依据标注为 rotation」—— 对不上，误报未覆盖。

## 正确的两类

1. **循环变量**（`name` 来自 `for (const name of ['base','lid'])`）
   ⇒ 展开成每个取值，**全部**要有反例（循环里每个值都得被喂坏值）。
2. **逐项变量**（`c.des` / `m.des` / `f` 这类，来自被遍历的样本数组）
   ⇒ 静态无法枚举，改用**去掉该插值后的字面余量**作 probe
      （`${c.des} 开口覆盖板厚` → `开口覆盖板厚`），
      并保留长度下限，避免碎片蒙混。

这样既不会把 `${c.des}` 错配成 base/lid，也保留了对循环变量的严格要求。
"""
import io

P = 'test/negative-coverage.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 抽循环变量名 + 取值（带变量名）
OLD1 = """  const loopValues = [];
  for (const m of gateSrc.matchAll(/for\\s*\\(\\s*const\\s+(\\w+)\\s+of\\s+\\[([^\\]]+)\\]\\s*\\)/g)) {
    for (const v of m[1].matchAll(/'([^']+)'/g)) loopValues.push(v[1]);
  }"""

NEW1 = """  // 循环变量：{ 变量名 → 取值列表 }
  const loopVars = new Map();
  for (const m of gateSrc.matchAll(/for\\s*\\(\\s*const\\s+(\\w+)\\s+of\\s+\\[([^\\]]+)\\]\\s*\\)/g)) {
    const vals = [];
    for (const v of m[2].matchAll(/'([^']+)'/g)) vals.push(v[1]);
    if (vals.length) loopVars.set(m[1], vals);
  }"""

assert s.count(OLD1) == 1, 'loopValues 锚点不唯一: %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② 重写 expandDynamic
OLD2 = """  const expandDynamic = (a) => {
    // 把每个 ${xxx} 依次替换成 loopValues 的每个取值，生成具体名集合
    const parts = a.split(/\\$\\{[^}]*\\}/);
    const slots = (a.match(/\\$\\{[^}]*\\}/g) || []).length;
    if (!slots) return [a];
    if (!loopValues.length) return [a.replace(/\\$\\{[^}]*\\}/g, '')];
    // 常见情形：一个插值（循环变量）
    if (slots === 1) return loopValues.map((v) => parts.join(v));
    // 多个插值：用每个循环值填所有槽（闸门里通常只用同一循环变量）
    return loopValues.map((v) => parts.join(v));
  };"""

NEW2 = """  /**
   * 把断言名展开成可匹配的 probe 列表。
   *
   * 两类插值分开处理（原实现一视同仁，导致 `${c.des}` 被错配成 base/lid）：
   *
   * 1. 循环变量（名字能在 `for (const X of [...])` 里找到）
   *    ⇒ 展开成每个取值；调用方要求**所有**取值都被覆盖
   *      （循环里每个值都得被喂过坏值，只覆盖一半不算）。
   * 2. 逐项变量（`c.des` / `m.des` / `f` 等，来自被遍历的样本）
   *    ⇒ 静态无法枚举，去掉该插值、用剩余字面量作 probe。
   */
  const expandDynamic = (a) => {
    const slots = [...a.matchAll(/\\$\\{([^}]*)\\}/g)];
    if (!slots.length) return [a];

    // 情形 1：全部插值都是循环变量
    const varNames = slots.map((m) => String(m[1]).trim());
    if (varNames.every((v) => loopVars.has(v))) {
      let out = [a];
      for (const v of new Set(varNames)) {
        const vals = loopVars.get(v);
        const next = [];
        for (const cur of out) {
          for (const val of vals) next.push(cur.split('${' + v + '}').join(val));
        }
        out = next;
      }
      return [...new Set(out)];
    }

    // 情形 2：含逐项变量 → 去掉插值，用剩余字面量
    const lit = a.replace(/\\$\\{[^}]*\\}/g, ' ').replace(/\\s+/g, ' ').trim();
    return lit ? [lit] : [];
  };"""

assert s.count(OLD2) == 1, 'expandDynamic 锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ③ 情形 2 的 probe 更短，把 isCovered 的阈值放宽一点点但保留完整性要求
OLD3 = """      if (cc.length < 5) return false;
      if (cc.includes(n)) return true;
      return n.includes(cc) && cc.length >= n.length * 0.6;"""
NEW3 = """      if (cc.length < 5) return false;
      // ① claim ⊇ probe（claim 通常更长，带描述）
      if (cc.includes(n)) return true;
      // ② probe ⊇ claim 且 claim 不短于 probe 的 60%（容忍 claim 省略后半）
      return n.includes(cc) && cc.length >= n.length * 0.6;"""
if s.count(OLD3) == 1:
    s = s.replace(OLD3, NEW3)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修 expandDynamic（循环变量 vs 逐项变量）')
