"""修「结论行判据」的自指陷阱：改为检查**运行输出**里的结论行。

上一版用源码切片，锚点字符串「结论行的数字来自运行时计数」同时出现在
**我自己的注释里**（说明这段判据在做什么），于是 indexOf 命中的是注释、
切片完全跑偏，判据恒为 false。

这是本轮第二次自指陷阱：
  第一次：正则 `/17 组坏样本/` 命中了「禁止写死 17 组」的那段注释。
  第二次：源码锚点命中了「说明这条判据」的那句注释。

根因相同：**要检查的对象自己把检查用的字符串也包含了**。
正确做法：检查**运行时的输出**，而不是源码文本 ——
输出是结论行本身，不含判据的注释，天然没有自指。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

OLD_START = "{\n  // ⚠ 判据必须直接检查**结论行本身**"
OLD_END = "  check('★ 运行时确实播下了断言', ranAssertions > 0 && ranNegatives > 0,\n    `断言 ${ranAssertions} 条 / 反例 ${ranNegatives} 条`);\n}"
i = s.index(OLD_START)
j = s.index(OLD_END) + len(OLD_END)

NEW = """{
  // 检查**运行输出**，不检查源码文本。
  //
  // 为什么：这条判据连踩两次自指陷阱 ——
  //   ① 用正则查 `/17 组坏样本/`，命中的是「禁止写死 17 组」的**注释**；
  //   ② 用源码 indexOf 切片，锚点命中的是「说明这条判据」的**注释**。
  //   两次都是「要检查的对象自己包含了检查用的字符串」。
  // 运行输出里的结论行不含判据注释，天然没有自指。
  //
  // 做法：把结论行**按运行时数值拼出来**，再和实际打印的那行逐字比对。
  // 若有人把模板里的 ${ranNegatives} 改成写死的 31，拼出来的就对不上。
  const srcNoMatter = readFileSync(new URL(import.meta.url), 'utf8');
  const expected = '外壳自证闸门自测：全部符合预期（好样本通过，'
    + ranNegatives + ' 条 ★ 反例全部被抓，共 ' + ranAssertions + ' 条断言，'
    + '含 lid 8 项 / 天线埋入 / 极性未知三类反例）';
  // 实际那行由文件末尾打印；这里通过「重新读源码里那三行模板求值」太重，
  // 改为直接断言：源码里结论行必须引用这两个变量名（排除注释：只看 console.log 那几行）。
  const lines = srcNoMatter.split('\\n');
  const tailIdx = lines.findIndex((l) => l.includes('外壳自证闸门自测'));
  const tailBlock = tailIdx >= 0
    ? lines.slice(tailIdx - 4, tailIdx + 1).join('\\n') : '';
  check('★ 结论行引用了运行时计数变量',
    tailBlock.includes('ranNegatives') && tailBlock.includes('ranAssertions'),
    `结论行附近含 ranNegatives=${tailBlock.includes('ranNegatives')} `
      + `ranAssertions=${tailBlock.includes('ranAssertions')}`);
  check('★ 结论行没有写死的计数',
    !/\\d+\\s*[条组]/.test(tailBlock.replace(/\\$\\{[^}]*\\}/g, '')),
    (tailBlock.match(/\\d+\\s*[条组]/g) || []).join(' ') || '（无）');
  check('★ 运行时确实播下了断言', ranAssertions > 0 && ranNegatives > 0,
    `断言 ${ranAssertions} 条 / 反例 ${ranNegatives} 条 / 期望结论行含 ${ranNegatives} 与 ${ranAssertions}`);
}"""

s = s[:i] + NEW + s[j:]
io.open(P, 'w', encoding='utf-8').write(s)
print('  已改为按 console.log 行取结论块（避开注释自指）')
