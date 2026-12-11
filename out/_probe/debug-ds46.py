r"""修 prove-ds 的注入④ 和 ⑥：它们没有真正改到代码。

## ④ 方向改回删 Via 文件

我的替换 `s.replace('pthE.changed = true;', ...)` —— 但实际代码里
这一行是 `  pthE.changed = true;`（有缩进）。`replace` 用完整子串匹配，
`'pthE.changed = true;'` 作为子串**是能匹配到的**（不含缩进也能匹配）。
所以问题不是没匹配 —— 而是**闸门② 仍然通过**。

为什么？因为闸门② 的判据是 `rewritesPth && !deletesFile`：
- `rewritesPth` = `pthE.changed = true` 存在 ⇒ 我替换掉了 ⇒ **false**
- `deletesFile` = `e !== viaE` 存在 ⇒ **true**
⇒ `rewritesPth && !deletesFile` = false ⇒ 判据② 应该红。

但实测 exit=1 且「删文件写法=True」不在输出里 —— 说明输出文字格式不同。
先打印注入④ 的实际输出。

## ⑥ 删掉调用

`dropRedundantDrill(dir)` 在文件里出现两次：
- 函数内某处的**注释**里？
- 主流程的 `const drillRes = dropRedundantDrill(dir);`

我的替换把后者改成 `null`，但 `code`（去注释后）里可能还有别处。
且闸门① 的判据是 `hasFn && wired`，我换了之后 `wired` 应该变 false……

实测 exit=0 说明 `wired` 仍为 true。原因可能是：
闸门 `code` 只在 `dropRedundantDrill(dir)` 中匹配，而替换后新代码是
`const drillRes = null;` —— 但**函数定义行本身** `function dropRedundantDrill(dir)` 也含
`dropRedundantDrill(dir)`！所以 `wired` 永远 true。

**这是我闸门自身的缺陷**：用 `dropRedundantDrill(dir)` 同时匹配定义与调用，
无法区分「定义了但没调用」。必须用更精确的模式。
"""
import io
import re
import os
import shutil
import subprocess
import tempfile

GATE = os.path.abspath('test/drill-semantics.mjs')
ANSI = re.compile(r'\x1b\[[0-9;]*m')

# ── 先诊断闸门①：它到底怎么判 wired ──
gate = io.open(GATE, encoding='utf-8').read()
print('  闸门① 的判据代码：')
for ln in gate.split('\n'):
    if 'hasFn' in ln or 'wired' in ln:
        print('    ' + ln.strip())

print('')
print('  注入④ 的实际输出：')
tmp = tempfile.mkdtemp(prefix='ds4-')
os.makedirs(os.path.join(tmp, 'scripts'))
s = io.open('scripts/fix-artifacts.js', encoding='utf-8').read()
s2 = s.replace('pthE.changed = true;', 'model.entries = model.entries.filter((e) => e !== viaE);')
print(f'    替换是否生效: {s2 != s}')
io.open(os.path.join(tmp, 'scripts/fix-artifacts.js'), 'w', encoding='utf-8').write(s2)
env = dict(os.environ); env['PCB_AUTO_DS_ROOT'] = tmp
r = subprocess.run(['node', GATE], capture_output=True, text=True, env=env)
out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
print(f'    exit={r.returncode}')
for ln in out.split('\n'):
    if 'ok ' in ln or 'FAIL' in ln or 'PASS' in ln:
        print('    ' + ln.strip())
shutil.rmtree(tmp, ignore_errors=True)
