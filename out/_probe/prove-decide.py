"""反向证明：故意改坏 _matrix-decide.mjs，看 fabcheck-matrix-decide.mjs 会不会红。

三处独立注入，每处注入后跑一次闸门、记录退出码，然后恢复：

  ① 把「一个都没量成 ⇒ 2」改成 fallthrough（落到 1）—— 这是最贵的那个错
  ② 把 undeclared 改成「包含已声明」—— 基线就成了彻底的免罪符
  ③ 把 envErr 的优先级降到最后 —— 环境问题被当成设计问题

三处都必须让闸门变红（exit 1）。任何一处仍绿，说明那条断言是假的。
"""
import io
import shutil
import subprocess
import sys

P = 'test/_matrix-decide.mjs'
GATE = 'test/fabcheck-matrix-decide.mjs'
shutil.copyfile(P, 'out/_probe/_matrix-decide.good.mjs')
good = io.open(P, encoding='utf-8').read()

INJECTIONS = [
    (
        '① 没量成不再是 2（落到 1）',
        'if (notMeasured >= total) {',
        'if (false) {  /* TEMP-BROKEN 反向证明 */',
    ),
    (
        '② undeclared 含已声明（基线成免罪符）',
        'const undeclared = (failing || []).filter((n) => !declaredSet.has(n));',
        'const undeclared = (failing || []);  /* TEMP-BROKEN 反向证明 */',
    ),
    (
        '③ envErr 优先级降到底',
        'if (envErr) {',
        'if (false) {  /* TEMP-BROKEN 反向证明 */',
    ),
]

results = []
for label, old, new in INJECTIONS:
    assert good.count(old) == 1, '%s 锚点不唯一：%d' % (label, good.count(old))
    io.open(P, 'w', encoding='utf-8').write(good.replace(old, new))
    r = subprocess.run([sys.executable.replace('python.exe', 'python.exe'), '-c', 'pass'],
                       capture_output=True)  # 占位，真正跑的是下面 node
    r = subprocess.run(['node', GATE], capture_output=True, text=True, shell=False)
    code = r.returncode
    fails = [l for l in (r.stdout or '').split('\n') if 'FAIL' in l or '\u2717' in l]
    results.append((label, code, fails[:2]))
    io.open(P, 'w', encoding='utf-8').write(good)

io.open(P, 'w', encoding='utf-8').write(good)  # 确保恢复
print('反向证明结果：')
allred = True
for label, code, fails in results:
    ok = (code == 1)
    if not ok:
        allred = False
    print('  %s  exit=%s  %s' % ('✓ 红' if ok else '✗ 仍绿（假守卫!）', code, label))
    for f in fails:
        print('      ' + f.strip()[:110])
print('')
print('全部注入都让闸门变红' if allred else '有注入未让闸门变红 —— 那些断言是假的')
sys.exit(0 if allred else 1)
