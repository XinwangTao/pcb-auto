"""按实际源码文本修 expandDynamic（上一版的锚点写错了）。"""
import io

P = 'test/negative-coverage.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  const loopValues = [];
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
  };"""

NEW = """  // 循环变量：{ 变量名 → 取值列表 }
  const loopVars = new Map();
  for (const m of gateSrc.matchAll(/for\\s*\\(\\s*const\\s+(\\w+)\\s+of\\s+\\[([^\\]]+)\\]\\s*\\)/g)) {
    const vals = [];
    for (const v of m[2].matchAll(/'([^']+)'/g)) vals.push(v[1]);
    if (vals.length) loopVars.set(m[1], vals);
  }

  /**
   * 把断言名展开成可匹配的 probe 列表。
   *
   * 两类插值必须分开处理 —— 原实现一视同仁，把**任何** `${xxx}` 都替换成
   * loopValues（base/lid），于是 `${c.des} 选墙依据…` 被展开成
   * 「base 选墙依据…」，而 claim 写的是「USB1 选墙依据…」⇒ 误报未覆盖。
   *
   * 1. **循环变量**（名字在 `for (const X of [...])` 里）
   *    ⇒ 展开成每个取值；调用方要求**全部**被覆盖
   *      （循环里每个值都得被喂坏值，只覆盖一半不算）。
   * 2. **逐项变量**（`c.des` / `m.des` / `f` 等，来自被遍历的样本）
   *    ⇒ 静态无法枚举，去掉插值、用剩余字面量作 probe。
   */
  const expandDynamic = (a) => {
    const slots = [...a.matchAll(/\\$\\{([^}]*)\\}/g)];
    if (!slots.length) return [a];

    const varNames = slots.map((m) => String(m[1]).trim());
    if (varNames.every((v) => loopVars.has(v))) {
      let out = [a];
      for (const v of new Set(varNames)) {
        const next = [];
        for (const cur of out) {
          for (const val of loopVars.get(v)) next.push(cur.split('${' + v + '}').join(val));
        }
        out = next;
      }
      return [...new Set(out)];
    }

    const lit = a.replace(/\\$\\{[^}]*\\}/g, ' ').replace(/\\s+/g, ' ').trim();
    return lit ? [lit] : [];
  };"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已修 expandDynamic')
