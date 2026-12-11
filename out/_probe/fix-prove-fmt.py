r"""修 prove-fmt-null 的 analyze()：正则匹配到了注释里的示例代码。

## 实际失败原因（不是代码的问题）

`run-all.ps1` 的注释里写了示例：

```
L1377: #   成功分支直接读 L1370 `$fmtBad = $script:LastFmtBad` ⇒ 拿到 $null
L1398: $fmtBad = $script:LastFmtBad      ← 真代码
```

`analyze()` 用 `re.search(r'\$fmtBad\s*=\s*\$script:LastFmtBad', line)` 找 `readLine`，
**先命中了 L1377 的注释**，于是 readLine=1377，
而初始化在 L1384、调用在 L1387 —— 都在「读取点之后」，所以 init=False、call=False。

## 教训

**注释里的代码示例会冒充代码。** 这不是第一次：
仓库里 `test/drill-semantics.mjs` 的判据① 踩过同一个坑
——`/dropRedundantDrill\(dir\)/` 同时匹配函数定义行，导致「只定义不调用」也判 true。
当时代码里的修法是 `filter((l) => !/^\s*function\s/.test(l))`。

这里对应的修法是：**扫描前先剔掉注释行**。

## 修法

在 analyze() 里定义 `decl(l)`：去掉行首 `#` 开头的行，以及块注释内的行。
所有 `re.search` 都只对 `decl(l)` 做。
"""
import io

P = 'out/_probe/prove-fmt-null.py'
s = io.open(P, encoding='utf-8').read()

OLD = '''def analyze(text):
    """返回 (ok_init_before_read, ok_call_before_read, has_call_in_ok_branch, call_line)."""
    lines = text.split('\\n')
    okBranch = None
    for i, l in enumerate(lines):
        if '流水线自述通过，开始独立校验' in l:
            okBranch = i + 1
            break
    if okBranch is None:
        return (False, False, False, None)

    # 成功分支起点之后，找第一个 `$fmtBad = $script:LastFmtBad`
    readLine = None
    for i in range(okBranch, len(lines)):
        if re.search(r'\\$fmtBad\\s*=\\s*\\$script:LastFmtBad', lines[i]):
            readLine = i + 1
            break
    if readLine is None:
        return (False, False, False, None)

    # 成功分支内、读取点之前：是否有 $false 初始化
    initBefore = None
    for i in range(okBranch, readLine):
        if re.search(r'LastFmtBad\\s*=\\s*\\$false', lines[i]):
            initBefore = i + 1
            break

    # 成功分支内、读取点之前：是否有 fix-artifacts 调用
    callLine = None
    for i in range(okBranch, readLine):
        if 'fix-artifacts.js' in lines[i] and not lines[i].lstrip().startswith('#'):
            callLine = i + 1
            break

    return (initBefore is not None, callLine is not None, callLine is not None, callLine)'''

NEW = '''def _live_lines(lines):
    """返回每行「去掉注释后」的文本；注释行返回空串。

    ★ 必须剔注释：run-all.ps1 的注释里写了示例代码
      `#   成功分支直接读 L1370 \\`$fmtBad = $script:LastFmtBad\\` ⇒ 拿到 $null`，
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
    lines = text.split('\\n')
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
        if re.search(r'\\$fmtBad\\s*=\\s*\\$script:LastFmtBad', live[i]):
            readLine = i + 1
            break
    if readLine is None:
        return (False, False, False, None)

    # 成功分支内、读取点之前：是否有 $false 初始化
    initBefore = None
    for i in range(okBranch, readLine):
        if re.search(r'LastFmtBad\\s*=\\s*\\$false', live[i]):
            initBefore = i + 1
            break

    # 成功分支内、读取点之前：是否有 fix-artifacts 调用
    callLine = None
    for i in range(okBranch, readLine):
        if 'fix-artifacts.js' in live[i] and 'nodeVerify' in live[i]:
            callLine = i + 1
            break

    return (initBefore is not None, callLine is not None, callLine is not None, callLine)'''

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# mut2/mut3 里也用 live 判断注释
OLD2 = """        if skip and re.search(r'\\$fmtBad\\s*=\\s*\\$script:LastFmtBad', l):
            skip = False
            out.append(l)
            continue"""
NEW2 = """        if skip and re.search(r'^\\s*\\$fmtBad\\s*=\\s*\\$script:LastFmtBad', l):
            skip = False
            out.append(l)
            continue"""
if s.count(OLD2) == 1:
    s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  ✓ analyze() 已剔除注释行')
