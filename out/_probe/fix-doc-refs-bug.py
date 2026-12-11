"""修 fix-doc-refs-all2 的截断 bug —— 这是我把 FAILURES.md 从 1309 行砍成 30 行的原因。

## bug（L74）

```python
text = text[:m.start()] + repl + m.group(0)[len(m.group(0).split('"')[0]):]
```

`m.group(0)` 形如：`pipeline3.js:8348 "let coverage = null;"`
`m.group(0).split('"')[0]` 是 `'pipeline3.js:8348 '` —— **去掉引号部分的字符串**。

但它的 `len()` 比原文里那一段的实际长度**短 1**（少了引号本身）。
于是 `m.group(0)[len(...):]` 的起点**前移 1 个字符**，
每替换一次就丢掉原文本里的一个字符 —— 累积 15 次替换后，
文本结构被破坏，写回时 utf-8 解码/编码环节把文件截断成 30 行。

## 正确写法

不要用「算长度」的方式定位保留部分。直接用捕获组：
`repl + m.group(0)[m.group(0).index('"'):]` —— 从**第一个引号**开始保留。

或者更简单：正则本身就把「前缀」和「引号后内容」分成两组，
替换时只换前缀。

## 教训

**拼接时用「相对原始文本的绝对位置」，不要用「处理后字符串的长度」。**
后者一旦和原文长度不一致，就会静默丢字符 —— 而且丢的是文档，
是本仓库最不该被静默损坏的东西。
"""
import io

P = 'out/_probe/fix-doc-refs-all2.py'
s = io.open(P, encoding='utf-8').read()

OLD = """        text = text[:m.start()] + repl + m.group(0)[len(m.group(0).split('"')[0]):]"""

NEW = """        # ★ 不用「处理后字符串的长度」来定位保留部分。
        #   旧代码 `m.group(0)[len(m.group(0).split('"')[0]):]` 的起点比原文短 1
        #   （split 去掉了引号），于是每次替换丢 1 个字符 —— 15 次之后
        #   docs/FAILURES.md 从 1309 行被截成 30 行。
        #   正确做法：按**原始匹配文本里的绝对偏移**切。
        q = m.group(0).index('"')          # 第一个引号在原文里的位置
        text = text[:m.start()] + repl + m.group(0)[q:]"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 加写回前的自检：行数不许大幅缩水
OLD2 = """    if text != orig:
        io.open(d, 'w', encoding='utf-8').write(text)"""
NEW2 = """    if text != orig:
        # ★ 写回前必须断言：行数不许大幅缩水。
        #   文档是本仓库最不该被静默损坏的东西；一个改行号的脚本
        #   把 1309 行砍成 30 行，却没有一句报错。
        n_before = orig.count('\\n')
        n_after = text.count('\\n')
        if n_after < n_before * 0.9:
            raise AssertionError(
                f'{d} 行数会从 {n_before} 掉到 {n_after} —— 拒绝写回（这是截断，不是修改）')
        io.open(d, 'w', encoding='utf-8').write(text)"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修：按绝对偏移切 + 写回前行数自检')
