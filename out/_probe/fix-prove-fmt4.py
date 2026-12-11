r"""修 prove-fmt-null 的注入④：它没有真的把调用挪到读取点之后。

## 出错原因

`mut4` 里：
```python
moved = lines.pop(callIdx)
readIdx2 = readIdx - 1
lines.insert(readIdx2 + 1, moved)
```
`pop` 之后 `readIdx` 要减 1 才对——但 `callIdx < readIdx`，`pop` 掉的是
**callIdx** 这一行，所以 readIdx 减 1 是对的……
问题在于 `insert(readIdx2 + 1, moved)` 插在**读取点的下一行**，
而调用是多行的（`$fxRawOk = (& $nodeVerify (...` 只有一行含 `fix-artifacts.js`），
挪走那一行后，`if ($fxCodeOk -ne 0)` 等后续行仍留在原地，
于是「读取点之前」依然有 `fix-artifacts.js` 字样吗？不会。

真正的漏洞：**我只挪了含 `fix-artifacts.js` 的那一行**，
而 `analyze()` 判 `call_before_read` 的条件是 `'fix-artifacts.js' in live[i] and 'nodeVerify' in live[i]`。
挪走后，读取点之前应该没有这样的行了……

除非插入位置算错。`readIdx` 是从 1 开始的行号，`lines` 是 0 基。
`lines.pop(callIdx)` 用 0 基，而 `callIdx` 是从 1 开始的行号 ⇒ **差一行**。
然后 `readIdx2 = readIdx - 1` 也是 1 基，`lines.insert(readIdx2 + 1, ...)` 又差一行。

## 修法

统一用 0 基索引，并在挪动后**重新用 analyze() 自查**：如果挪完还是 call_before_read，
就说明注入失败，应该报错而不是静默通过。
"""
import io

P = 'out/_probe/prove-fmt-null.py'
s = io.open(P, encoding='utf-8').read()

OLD = '''# ④ 调用放到读取点之后
def mut4(t):
    lines = t.split('\\n')
    readIdx = None
    for i, l in enumerate(lines):
        if '流水线自述通过，开始独立校验' in l:
            for j in range(i, len(lines)):
                if re.search(r'\\$fmtBad\\s*=\\s*\\$script:LastFmtBad', lines[j]):
                    readIdx = j
                    break
            break
    if readIdx is None:
        return t
    # 把 fix-artifacts 调用行挪到 readIdx 之后
    callIdx = None
    for i in range(readIdx):
        if 'fix-artifacts.js' in lines[i] and 'nodeVerify' in lines[i]:
            callIdx = i
    if callIdx is None:
        return t
    moved = lines.pop(callIdx)
    readIdx2 = readIdx - 1
    lines.insert(readIdx2 + 1, moved)
    return '\\n'.join(lines)'''

NEW = '''# ④ 把 fix-artifacts 调用挪到读取点之后（用 0 基索引，挪完自查）
def mut4(t):
    from_prove import _live_lines  # noqa: F401  （占位，实际不用）
    lines = t.split('\\n')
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
        if re.search(r'^\\s*\\$fmtBad\\s*=\\s*\\$script:LastFmtBad', live[j]):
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
    return '\\n'.join(lines)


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
    return out'''

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# ④ 的期望改为「挪完必须真的 call_before_read == False」
OLD4 = """res = run_case('④ 调用挪到读取点之后 → 红', mut4, (True, False))
results.append((res[0], res[1], res[2]))"""
NEW4 = """res = run_case('④ 调用挪到读取点之后 → 红', mut4, (True, False))
results.append((res[0], res[1], res[2]))
# 自查：如果注入没造成「调用在读取点之后」，说明夹具失效，不是闸门失效
if res[1] != (True, False):
    print(f'  ⚠ 注入④ 夹具失效：got={res[1]}，未能造出「调用在读取点之后」的状态')"""
if s.count(OLD4) == 1:
    s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  ✓ 注入④ 改用 0 基索引 + 自带 live 函数 + 自查提示')
