r"""反向证明 fix-fmt-null：四处注入。

① 真代码 → 成功分支在读取点之前有 $false 初始化 + fix-artifacts 调用
② 删掉成功分支的初始化与调用（回到旧行为）→ ① 红
③ 只写 `$script:LastFmtBad = $false` 不调用 fix-artifacts（永真判据）→ ② 红
④ 调用点放在读取点之后 → ③ 红
"""
import io
import re

PIPE = 'run-all.ps1'


def load():
    return io.open(PIPE, encoding='utf-8').read()


def line_of(text, pat, after=0):
    lines = text.split('\n')
    for i in range(after, len(lines)):
        if re.search(pat, lines[i]):
            return i + 1
    return None


def _live_lines(lines):
    """返回每行「去掉注释后」的文本；注释行返回空串。

    ★ 必须剔注释：run-all.ps1 的注释里写了示例代码
      `#   成功分支直接读 L1370 `$fmtBad = $script:LastFmtBad` ⇒ 拿到 $null`，
      不剔就会把注释当成真代码，readLine 被钉在示例那一行上。
      与 test/drill-semantics.mjs 判据① 同一个坑（正则匹配到函数定义行）。
    """
    out = []
    inBlock = False
    for l in lines:
        t = l.strip()
        if inBlock:
            if '#>' in t:
                inBlock = False
            out.append('')
            continue
        if t.startswith('<#'):
            inBlock = True
            out.append('')
            continue
        if t.startswith('#'):
            out.append('')
            continue
        # 行尾注释也去掉，避免 `code # $fmtBad = ...` 被当成赋值
        code = re.sub(r'#.*$', '', l)
        out.append(code)
    return out


def analyze(text):
    """返回 (ok_init_before_read, ok_call_before_read, has_call_in_ok_branch, call_line)."""
    lines = text.split('\n')
    live = _live_lines(lines)

    okBranch = None
    for i, l in enumerate(live):
        if '流水线自述通过，开始独立校验' in l:
            okBranch = i + 1
            break
    if okBranch is None:
        return (False, False, False, None)

    # 成功分支起点之后，找第一个**真代码**里的 `$fmtBad = $script:LastFmtBad`
    readLine = None
    for i in range(okBranch, len(live)):
        if re.search(r'\$fmtBad\s*=\s*\$script:LastFmtBad', live[i]):
            readLine = i + 1
            break
    if readLine is None:
        return (False, False, False, None)

    # 成功分支内、读取点之前：是否有 $false 初始化
    initBefore = None
    for i in range(okBranch, readLine):
        if re.search(r'LastFmtBad\s*=\s*\$false', live[i]):
            initBefore = i + 1
            break

    # 成功分支内、读取点之前：是否有 fix-artifacts 调用
    callLine = None
    for i in range(okBranch, readLine):
        if 'fix-artifacts.js' in live[i] and 'nodeVerify' in live[i]:
            callLine = i + 1
            break

    return (initBefore is not None, callLine is not None, callLine is not None, callLine)


def run_case(label, mutate, want):
    orig = load()
    try:
        mod = mutate(orig)
        io.open(PIPE, 'w', encoding='utf-8').write(mod)
        text = io.open(PIPE, encoding='utf-8').read()
        init_ok, call_ok, has_call, call_line = analyze(text)
        got = (init_ok, call_ok)
        return (label, got, want, init_ok, call_ok)
    finally:
        io.open(PIPE, 'w', encoding='utf-8').write(orig)


results = []

# ① 真代码
orig = load()
init_ok, call_ok, has_call, call_line = analyze(orig)
results.append(('① 真代码：读取点前有初始化+调用', (init_ok, call_ok), (True, True)))

# ② 删掉成功分支的初始化与 fix-artifacts 调用（回到旧行为）
def mut2(t):
    lines = t.split('\n')
    # 成功分支起点之后删除新增段（从「成功分支必须自己跑一次」到 $fmtBad = ... 之前）
    out = []
    skip = False
    for l in lines:
        if '成功分支必须**自己**跑一次规范化' in l:
            skip = True
            out.append('  # （已删除：回到旧行为）')
            continue
        if skip and re.search(r'^\s*\$fmtBad\s*=\s*\$script:LastFmtBad', l):
            skip = False
            out.append(l)
            continue
        if skip:
            continue
        out.append(l)
    return '\n'.join(out)


res = run_case('② 删掉初始化+调用 → 红', mut2, (False, False))
results.append((res[0], res[1], res[2]))

# ③ 只写 $false 不调用 fix-artifacts（永真判据）
def mut3(t):
    lines = t.split('\n')
    out = []
    for l in lines:
        if 'fix-artifacts.js' in l and 'nodeVerify' in l and out and any(
                '成功分支必须**自己**跑一次' in x for x in out[-20:]):
            continue
        out.append(l)
    return '\n'.join(out)


res = run_case('③ 只有 $false 无调用 → 红（永真判据）', mut3, (True, False))
results.append((res[0], res[1], res[2]))

# ④ 把 fix-artifacts 调用挪到读取点之后（用 0 基索引，挪完自查）
def mut4(t):
    lines = t.split('\n')
    live = _live_lines_local(lines)

    # 找成功分支起点、读取点（都用 0 基）
    okIdx = None
    for i, l in enumerate(live):
        if '流水线自述通过，开始独立校验' in l:
            okIdx = i
            break
    if okIdx is None:
        return t

    readIdx = None
    for j in range(okIdx, len(live)):
        if re.search(r'^\s*\$fmtBad\s*=\s*\$script:LastFmtBad', live[j]):
            readIdx = j
            break
    if readIdx is None:
        return t

    # 读取点之前的 fix-artifacts 调用行（0 基）
    callIdx = None
    for i in range(okIdx, readIdx):
        if 'fix-artifacts.js' in live[i] and 'nodeVerify' in live[i]:
            callIdx = i
            break
    if callIdx is None:
        return t

    # 整段（调用行）挪到读取点之后
    moved = lines.pop(callIdx)
    # pop 之后 readIdx 前移一位
    readIdx -= 1
    lines.insert(readIdx + 1, moved)
    return '\n'.join(lines)


def _live_lines_local(lines):
    """本地版：剔掉注释行（与 prove-fmt-null.py 里的 _live_lines 同义）。"""
    out = []
    inBlock = False
    for l in lines:
        t = l.strip()
        if inBlock:
            if '#>' in t:
                inBlock = False
            out.append('')
            continue
        if t.startswith('<#'):
            inBlock = True
            out.append('')
            continue
        if t.startswith('#'):
            out.append('')
            continue
        out.append(re.sub(r'#.*$', '', l))
    return out


res = run_case('④ 调用挪到读取点之后 → 红', mut4, (True, False))
results.append((res[0], res[1], res[2]))
# 自查：如果注入没造成「调用在读取点之后」，说明夹具失效，不是闸门失效
if res[1] != (True, False):
    print(f'  ⚠ 注入④ 夹具失效：got={res[1]}，未能造出「调用在读取点之后」的状态')

print('')
print('反向证明：fix-fmt-null（成功分支的产物格式读数）')
print('=' * 92)
allok = True
for label, got, want in results:
    ok = got == want
    if not ok:
        allok = False
    print('  %s  %-46s got=(init=%s,call=%s) 期望=(init=%s,call=%s)'
          % ('✓' if ok else '✗', label, got[0], got[1], want[0], want[1]))
print('')
print('四处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
raise SystemExit(0 if allok else 1)
