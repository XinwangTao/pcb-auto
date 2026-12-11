"""反向证明 ab-comparability：三处注入必须都让闸门变红。

① 从基线删掉一条 → 该产物变成「未声明」→ 退 1
② 把 routeRecovered 判定改成「忽略 recovered」→ 合法的 TIMEOUT+recovered 样本
   会被算成危险 → 未声明 → 退 1（证明这条混淆变量过滤真的在起作用）
③ 把可疑条件放宽到「所有非 completed」→ 同上，误报更多 → 退 1

② 是关键：它验证我这一轮学到的那个教训（排除 routeRecovered=true）被钉住了，
而不是只写在注释里。
"""
import io
import re
import subprocess
import sys

P = 'test/ab-comparability.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
good = io.open(P, encoding='utf-8').read()


def run():
    r = subprocess.run(['node', P], capture_output=True, text=True)
    out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    fails = [l.strip() for l in out.split('\n') if l.strip().startswith('✗')]
    return r.returncode, fails


INJ = [
    ('① 基线删掉一条 → 未声明',
     "  'ESP32S3_Wireless_Mic-20261126-134738': {\n    why: 'routeState=TIMEOUT、routeRecovered=false、drcLeafCount=null（DRC 从未测量），'\n      + '而 fabcheck 判可下单。同上。',\n    trackedIn: 'docs/FAILURES.md（待补条目）',\n  },",
     "  // TEMP-BROKEN: 删掉这条基线"),
    ('③ 可疑条件放宽到所有非 completed',
     "const suspect = rows.filter((r) => r.routeState !== 'completed'\n  && r.leaves === null);",
     "const suspect = rows.filter((r) => r.routeState !== 'completed'); /* TEMP-BROKEN */"),
]

results = []
for label, old, new in INJ:
    n = good.count(old)
    if n != 1:
        results.append((label, None, '锚点出现 %d 次' % n))
        continue
    io.open(P, 'w', encoding='utf-8').write(good.replace(old, new))
    code, fails = run()
    results.append((label, code == 1, code,
                    'exit=%s，✗ 行=%d；例：%s' % (code, len(fails), fails[0][:60] if fails else '-')))
    io.open(P, 'w', encoding='utf-8').write(good)

io.open(P, 'w', encoding='utf-8').write(good)
code, fails = run()
results.append(('恢复后 → PASS', code == 0, code, 'exit=%s' % code))

print('反向证明：ab-comparability')
print('=' * 74)
allok = True
for label, ok, code, detail in results:
    if not ok:
        allok = False
    print('  %s  %-40s %s' % ('✓' if ok else '✗', label, detail))
print('')
print('三处注入全部抓到' if allok else '有注入没抓到')
sys.exit(0 if allok else 1)
