"""修「结论块取太窄」：ranAssertions 在第 5 行，而我取了前 4 行。

上一版 tailIdx-4..tailIdx 只覆盖到 `+ '含 lid 8 项...'`，而 `${ranAssertions}`
在第 5 行（`+ `${ranNegatives} 条 ★ 反例全部被抓，共 ${ranAssertions} 条断言，``）。
取宽一点：tailIdx-6..tailIdx+1。并加断言核验「取到的块里 console.log 只出现 1 次」
—— 防止取太宽反而把别处的 console.log 也卷进来。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  const tailIdx = lines.findIndex((l) => l.includes('外壳自证闸门自测'));
  const tailBlock = tailIdx >= 0
    ? lines.slice(tailIdx - 4, tailIdx + 1).join('\\n') : '';"""

NEW = """  const tailIdx = lines.findIndex((l) => l.includes('外壳自证闸门自测'));
  // ⚠ 取 6 行而非 4 行：`${ranAssertions}` 在结论的**第 5 行**，
  //   上一版取 4 行，于是它判「没引用 ranAssertions」并报红 ——
  //   是判据的取样窗口太窄，不是结论行有问题。
  const tailBlock = tailIdx >= 0
    ? lines.slice(tailIdx - 6, tailIdx + 1).join('\\n') : '';
  // 取样窗口的自检：这一段里应当只有 1 处 console.log（结论行本身），
  // 否则说明窗口把别处的打印也卷进来了，后面的判断不可信。
  const logCount = (tailBlock.match(/console\\.log/g) || []).length;"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 在两条断言后加窗口自检
OLD2 = """  check('★ 结论行没有写死的计数',
    !/\\d+\\s*[条组]/.test(tailBlock.replace(/\\$\\{[^}]*\\}/g, '')),
    (tailBlock.match(/\\d+\\s*[条组]/g) || []).join(' ') || '（无）');"""
NEW2 = """  check('★ 结论行没有写死的计数',
    !/\\d+\\s*[条组]/.test(tailBlock.replace(/\\$\\{[^}]*\\}/g, '')),
    (tailBlock.match(/\\d+\\s*[条组]/g) || []).join(' ') || '（无）');
  check('★ 取样窗口只含结论行这一处 console.log', logCount === 1,
    `窗口内 console.log ${logCount} 处 —— 多于 1 说明窗口取歪，上面两条判据不可信`);"""
assert s.count(OLD2) == 1, '第二锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已加宽取样窗口并加窗口自检')
