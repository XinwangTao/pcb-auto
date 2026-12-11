"""反向证明：新加的 lid 反例真的能抓到「lid 判定被改坏」。

这才是要害。加反例容易，但反例必须在**闸门的 lid 逻辑被破坏时**变红，
否则它只是「又一个会过的断言」。

三处注入，改的是被判闸门 scripts/_enclosure-verify.mjs：
  ① 把 lid 循环里的字段读成 base 的（`const p = parts['base']`）→
     那么 lid 的坏值全被忽略，lid 各项会在好 base 上判绿
  ② 删掉「有 lid 部件」那条 chk → 缺 lid 时必须不再红
  ③ 把 lid 宽判据的容差放大到 10mm → 我注入的 +1.5mm 坏值不再触发

每个注入都期望 selftest 变红（exit 1）。恢复后必须 PASS。
"""
import io
import re
import shutil
import subprocess
import sys

GATE = 'scripts/_enclosure-verify.mjs'
SELF = 'test/enclosure-verify-selftest.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')

good = io.open(GATE, encoding='utf-8').read()
shutil.copyfile(GATE, 'out/_probe/_enclosure-verify.good.mjs')


def run():
    r = subprocess.run(['node', SELF], capture_output=True, text=True)
    out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    fails = [l.strip() for l in out.split('\n') if l.strip().startswith('FAIL')]
    return r.returncode, fails


INJECTIONS = [
    (
        '① lid 循环读成 base 的字段',
        "for (const name of ['base', 'lid']) {\n  const p = parts[name];",
        "for (const name of ['base', 'lid']) {\n  const p = parts['base']; /* TEMP-BROKEN */",
    ),
    (
        '② 删掉「有 lid 部件」',
        "chk('有 lid 部件', !!parts.lid);",
        "/* TEMP-BROKEN 故意删掉 */",
    ),
    (
        '③ lid 宽容差放到 10mm',
        "chk('lid 宽 = 规划值', Math.abs(parts.lid.size[0] - plan.outerMm.w) <= 0.1,",
        "chk('lid 宽 = 规划值', Math.abs(parts.lid.size[0] - plan.outerMm.w) <= 10,",
    ),
]

results = []
for label, old, new in INJECTIONS:
    n = good.count(old)
    if n != 1:
        results.append((label, None, '锚点出现 %d 次，未能注入' % n))
        continue
    io.open(GATE, 'w', encoding='utf-8').write(good.replace(old, new))
    code, fails = run()
    hit = [f for f in fails if 'lid' in f]
    results.append((label, code == 1 and len(hit) > 0, code,
                    'exit=%s，lid 相关 FAIL=%d；例：%s'
                    % (code, len(hit), hit[0][:62] if hit else '-')))
    io.open(GATE, 'w', encoding='utf-8').write(good)

io.open(GATE, 'w', encoding='utf-8').write(good)

code, fails = run()
results.append(('恢复后 → PASS', code == 0, code, 'exit=%s' % code))

print('反向证明：lid 反例能不能抓到「lid 判定被改坏」')
print('=' * 74)
allok = True
for label, ok, code, detail in results:
    if not ok:
        allok = False
    print('  %s  %-32s %s' % ('✓' if ok else '✗', label, detail))
print('')
print('三处注入全部让 selftest 变红，恢复后 PASS' if allok else '有注入没被抓到 —— lid 反例是假的')
sys.exit(0 if allok else 1)
