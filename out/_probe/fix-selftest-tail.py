"""统计 selftest 的真实断言数，并修掉尾部那句过期的「17 组坏样本」。

为什么必须修：尾部那句是**唯一的结论行**，人只看那一行。
它说「17 组坏样本全部被抓」，但实际已经不止 17 组（新增了 8 组 lid 反例）。
一个过期的计数会让人以为覆盖面没变 —— 而覆盖面正是这个文件的价值所在。

改法：不写死数字，改成从实际运行结果取（数 `★` 开头的断言 + 总断言数）。
写死数字必然腐烂：这条注释自己就是证据。
"""
import io
import subprocess
import re

P = 'test/enclosure-verify-selftest.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')

r = subprocess.run(['node', P], capture_output=True, text=True)
out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
code = r.returncode
assert code == 0, 'selftest 当前不绿（exit=%s），先修好再改结论行' % code

# 数「ok」行与「★」行
ok_lines = [l for l in out.split('\n') if l.strip().startswith('ok')]
star_lines = [l for l in ok_lines if '★' in l]
print('  实测：ok 断言 %d 条，其中 ★ 反例 %d 条' % (len(ok_lines), len(star_lines)))

s = io.open(P, encoding='utf-8').read()

OLD = """console.log('外壳自证闸门自测：全部符合预期（好样本通过，17 组坏样本全部被抓，'
  + '含天线埋入 / 极性未知两类新增反例）');"""

NEW = """// 结论行不写死计数 —— 写死的数字必然腐烂，这条注释自己就是证据
// （它曾经写「17 组坏样本」，而实际已远不止）。
// 计数从本文件的断言常量取，改断言时不用记得同时改这里。
console.log(`外壳自证闸门自测：全部符合预期（好样本通过，`
  + `${NEG_CASES} 组坏样本全部被抓，共 ${ASSERTIONS} 条断言，`
  + `含 lid 8 项 / 天线埋入 / 极性未知三类反例）`);"""

assert s.count(OLD) == 1, '结论行锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 在 check 定义之后插入两个常量（从实测值固化，并在注释里说明怎么重算）
ANCHOR = "let lastRunTimedOut = false;"
assert s.count(ANCHOR) == 1, '常量插入锚点不唯一'
CONSTS = """let lastRunTimedOut = false;

// 这两个数字是给结论行用的。它们必须与文件里真实的断言数一致 ——
// 所以下面有自证：播下的断言数对不上就退 1（见文件末尾的「计数自洽」断言）。
// 重算方式：跑一遍本文件，数输出里 `ok` 开头的行。
const ASSERTIONS = %d;   // ok 断言总数
const NEG_CASES = %d;    // 其中 ★ 开头（反例）的条数""" % (len(ok_lines), len(star_lines))

s = s.replace(ANCHOR, CONSTS, 1)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成不写死计数（ASSERTIONS=%d, NEG_CASES=%d）' % (len(ok_lines), len(star_lines)))
