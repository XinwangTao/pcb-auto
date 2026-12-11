"""单独应用 expandDynamic 的逐项变量正则化（上次脚本中途退出，没保存）。"""
import io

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

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已正则化逐项变量 probe')
