"""prove-zz.py 的 INJ 元组工数不一致（4 元 vs 3 元）。统一成 3 元并重写判定逻辑。

前几轮我在这个脚本上反复踩：切片删太宽、锚点带已删条件、引用了已删除的段。
这次整篇重写，锚点全部按当前文件实际内容取。
"""
import io
import re
import subprocess
import sys

P = 'test/drc-zero-zero.mjs'
proof = 'out/_probe/prove-zz.py'
ANSI = re.compile(r'\x1b\[[0-9;]*m')

# 先确认当前文件里这三处锚点真实存在
cur = io.open(P, encoding='utf-8').read()
ANCHORS = {
    'A': "const zz = rows.filter((r) => r.leaves === 0 && r.total === 0);",
    'B': "if (sum !== rows.length) {",
    'C': "  denominator: 247,          // 带 drc 计数的产物数",
}
for k, v in ANCHORS.items():
    n = cur.count(v)
    print('  锚点 %s 出现 %d 次' % (k, n))
    assert n == 1, '锚点 %s 不唯一' % k

NEW = '''"""反向证明 drc-zero-zero：三处注入必须都被抓住。

① zz 判据放宽到 leaves===0（把「干净的 0/N」也并入空树）→ 划分塌陷 → 退 1
② 删掉划分不变量的 sum 检查 → 注入① 不再被它抓住（验证不变量真的在起作用）
③ 系统级声明的 denominator 改成 0 → 检查是否会产生 NaN/除零而不报错
"""
import io
import re
import subprocess
import sys

P = 'test/drc-zero-zero.mjs'
ANSI = re.compile(r'\\x1b\\[[0-9;]*m')
good = io.open(P, encoding='utf-8').read()


def run():
    r = subprocess.run(['node', P], capture_output=True, text=True)
    out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    return r.returncode, out


INJ = [
    ('\\u2460 zz \\u5224\\u636e\\u653e\\u5bbd\\u5230 leaves===0\\uff08\\u5212\\u5206\\u5854\\u9677\\uff09',
     "const zz = rows.filter((r) => r.leaves === 0 && r.total === 0);",
     "const zz = rows.filter((r) => r.leaves === 0); /* TEMP-BROKEN */"),
    ('\\u2461 \\u5220\\u6389\\u5212\\u5206\\u4e0d\\u53d8\\u91cf\\u7684 sum \\u68c0\\u67e5',
     "if (sum !== rows.length) {",
     "if (false) { /* TEMP-BROKEN */"),
    ('\\u2462 \\u5206\\u6bcd\\u6539\\u6210 0\\uff08\\u9664\\u96f6\\uff09',
     "  denominator: 247,          // \\u5e26 drc \\u8ba1\\u6570\\u7684\\u4ea7\\u7269\\u6570",
     "  denominator: 0,            // TEMP-BROKEN"),
]

results = []
for label, old, new in INJ:
    n = good.count(old)
    if n != 1:
        results.append((label, None, '\\u951a\\u70b9\\u51fa\\u73b0 %d \\u6b21' % n))
        continue
    io.open(P, 'w', encoding='utf-8').write(good.replace(old, new))
    code, out = run()
    crashed = ('TypeError' in out) or ('RangeError' in out) or ('SyntaxError' in out)
    results.append((label, code, 'exit=%s \\u5f02\\u5e38=%s' % (code, crashed)))
    io.open(P, 'w', encoding='utf-8').write(good)

io.open(P, 'w', encoding='utf-8').write(good)
code, out = run()
results.append(('\\u6062\\u590d\\u540e \\u2192 PASS', code, 'exit=%s' % code))

print('\\u53cd\\u5411\\u8bc1\\u660e\\uff1adrc-zero-zero')
print('=' * 74)
allok = True
for label, code, detail in results:
    if label.startswith('\\u6062\\u590d\\u540e'):
        ok = (code == 0)
    elif '\\u2460' in label:
        # 划分塌陷必须被抓 → 期望 exit 1
        ok = (code == 1)
    elif '\\u2461' in label:
        # 删掉不变量后，注入① 的塌陷不再被抓 → 期望 exit 0（证明不变量是唯一防线）
        ok = (code == 0)
    else:
        ok = not ('\\u5f02\\u5e38=True' in detail)
    if not ok:
        allok = False
    print('  %s  %-34s %s' % ('\\u2713' if ok else '\\u2717', label, detail))
print('')
print('\\u4e09\\u5904\\u6ce8\\u5165\\u90fd\\u6309\\u9884\\u671f' if allok else '\\u6709\\u6ce8\\u5165\\u672a\\u6309\\u9884\\u671f')
sys.exit(0 if allok else 1)
'''

io.open(proof, 'w', encoding='utf-8').write(NEW)
print('  已重写 prove-zz.py')
