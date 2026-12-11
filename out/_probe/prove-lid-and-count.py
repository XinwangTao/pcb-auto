"""反向证明：lid 反例 + 运行时计数都真的会红。

四处注入，两处打「被判闸门」、两处打「自测自己」：
  ① 闸门 lid 循环读成 base → lid 反例必须抓到
  ② 删掉「有 lid 部件」chk → 缺 lid 反例必须抓到
  ③ 闸门 lid 宽容差放到 10mm → lid 宽反例必须抓到
  ④ 把结论行改回写死数字 → 「结论行用运行时计数」这条自洽断言必须抓到

④ 是这轮新加的：它防的是「结论行撒谎」这件事本身复发。
"""
import io
import re
import subprocess
import sys

GATE = 'scripts/_enclosure-verify.mjs'
SELF = 'test/enclosure-verify-selftest.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')


def run():
    r = subprocess.run(['node', SELF], capture_output=True, text=True)
    out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    fails = [l.strip() for l in out.split('\n') if l.strip().startswith('FAIL')]
    return r.returncode, fails


gate_good = io.open(GATE, encoding='utf-8').read()
self_good = io.open(SELF, encoding='utf-8').read()

INJECTIONS = [
    ('① 闸门 lid 循环读成 base', GATE, gate_good,
     "for (const name of ['base', 'lid']) {\n  const p = parts[name];",
     "for (const name of ['base', 'lid']) {\n  const p = parts['base']; /* TB */"),
    ('② 删掉「有 lid 部件」', GATE, gate_good,
     "chk('有 lid 部件', !!parts.lid);", "/* TB */"),
    ('③ lid 宽容差放到 10mm', GATE, gate_good,
     "chk('lid 宽 = 规划值', Math.abs(parts.lid.size[0] - plan.outerMm.w) <= 0.1,",
     "chk('lid 宽 = 规划值', Math.abs(parts.lid.size[0] - plan.outerMm.w) <= 10,"),
    ('④ 结论行改回写死数字', SELF, self_good,
     "${ranNegatives} 条 ★ 反例全部被抓，共 ${ranAssertions} 条断言，",
     "31 条 ★ 反例全部被抓，共 64 条断言，"),
]

results = []
for label, path, base, old, new in INJECTIONS:
    n = base.count(old)
    if n != 1:
        results.append((label, None, '锚点出现 %d 次，未能注入' % n))
        continue
    io.open(path, 'w', encoding='utf-8').write(base.replace(old, new))
    code, fails = run()
    results.append((label, code == 1, code,
                    'exit=%s，FAIL=%d；例：%s'
                    % (code, len(fails), fails[0][:60] if fails else '-')))
    io.open(path, 'w', encoding='utf-8').write(base)

io.open(GATE, 'w', encoding='utf-8').write(gate_good)
io.open(SELF, 'w', encoding='utf-8').write(self_good)

code, fails = run()
results.append(('恢复后 → PASS', code == 0, code, 'exit=%s' % code))

print('反向证明：lid 反例 + 运行时计数')
print('=' * 72)
allok = True
for label, ok, code, detail in results:
    if not ok:
        allok = False
    print('  %s  %-34s %s' % ('✓' if ok else '✗', label, detail))
print('')
print('四处注入全部被抓到，恢复后 PASS' if allok else '有注入没被抓到')
sys.exit(0 if allok else 1)
