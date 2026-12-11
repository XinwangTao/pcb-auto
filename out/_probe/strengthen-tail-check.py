"""加强「结论行不许写死数字」的判据。

上一版判据只查 `/const ASSERTIONS = \\d+/` —— 而我把数字**内联进模板字符串**
（`${ranNegatives}` → `31`）时，它不违反那条正则，于是注入④没被抓到。
这条判据量的是「有没有那个常量名」，不是「结论行里的数字从哪来」。

正确判据：结论行必须**引用运行时变量**。做法是直接检查结论行本身：
  · 必须同时出现 `${ranNegatives}` 与 `${ranAssertions}`
  · 结论行里不许出现裸的 `\\d+ 条` / `\\d+ 组` 这类写死计数
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """{
  check('★ 结论行用的是运行时计数（源码里没有写死的断言总数）',
    !/const ASSERTIONS = \\d+/.test(readFileSync(new URL(import.meta.url), 'utf8')));
  check('★ 运行时确实播下了断言', ranAssertions > 0 && ranNegatives > 0,
    `断言 ${ranAssertions} 条 / 反例 ${ranNegatives} 条`);
}"""

NEW = """{
  // ⚠ 判据必须直接检查**结论行本身**，不能只查「有没有某个常量名」。
  //   上一版查 `/const ASSERTIONS = \\d+/`，而把数字内联进模板字符串
  //   （`${ranNegatives}` → 写死 `31`）并不违反那条正则 ⇒ 注入没被抓到。
  //   一条量不到它要量对象的判据，等于没有。
  const src = readFileSync(new URL(import.meta.url), 'utf8');
  // 取出结论行那三行的源码（从「结论行的数字来自运行时计数」到那一行 console.log）
  const tpl = src.slice(src.indexOf('结论行的数字来自运行时计数'),
    src.indexOf('含 lid 8 项 / 天线埋入 / 极性未知三类反例'));
  check('★ 结论行引用了运行时计数变量',
    tpl.includes('${ranNegatives}') && tpl.includes('${ranAssertions}'),
    `模板里含 ranNegatives=${tpl.includes('${ranNegatives}')} `
      + `ranAssertions=${tpl.includes('${ranAssertions}')}`);
  // 反向：结论行里不许出现写死的「N 条 / N 组」
  check('★ 结论行没有写死的计数',
    !/\\d+\\s*[条组]/.test(tpl.replace(/\\$\\{[^}]*\\}/g, '')),
    (tpl.match(/\\d+\\s*[条组]/g) || []).join(' ') || '（无）');
  check('★ 运行时确实播下了断言', ranAssertions > 0 && ranNegatives > 0,
    `断言 ${ranAssertions} 条 / 反例 ${ranNegatives} 条`);
}"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已加强结论行判据（直接检查模板是否引用运行时变量）')
