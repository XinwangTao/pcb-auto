"""修 fix-doc-refs-all2 的真正的截断 bug：替换公式漏了 `text[m.end():]`。

## 根因（调试实测）

```python
text = text[:m.start()] + repl + m.group(0)[q:]
```

`m.group(0)[q:]` 只保留到**匹配结束为止**的尾部。匹配之后的全部文本
（`text[m.end():]`）**从未被拼接回去**。

因为循环是 `reversed(matches)`，**第一次就处理最右侧那个匹配**，
于是它之后的整个文档尾巴被砍掉。实测：

```
替换 #1（最右）: 78204 → 30253 字符（一次丢 47951）
```

之后每次替换又各丢一小段，最终 1800 行 → 35 行。

## 正确公式

```python
text = text[:m.start()] + repl + m.group(0)[q:] + text[m.end():]
```

三段：前缀 / 替换后的头部 / 尾部。

## 教训

**正则替换必须显式保留「匹配之前」和「匹配之后」两段。**
只拼「之前 + 改写后的匹配内部」会静默丢掉之后的一切 ——
而且因为不报错，只有事后看行数才发现。

我上一版加的「写回前行数自检」正是抓住了它（1800 → 35，拒绝写回），
这一步是对的：**自检救了文件**。但修复必须是公式正确，不是靠自检兜底。
"""
import io

P = 'out/_probe/fix-doc-refs-all2.py'
s = io.open(P, encoding='utf-8').read()

OLD = """        q = m.group(0).index('"')          # 第一个引号在原文里的位置
        text = text[:m.start()] + repl + m.group(0)[q:]"""

NEW = """        q = m.group(0).index('"')          # 第一个引号在原文里的位置
        # ★★★ 三段：匹配之前 / 改写后的匹配内部 / **匹配之后**
        #
        # 旧公式漏了最后一段 `text[m.end():]`：
        #   text = text[:m.start()] + repl + m.group(0)[q:]
        # 而 `m.group(0)[q:]` 只到匹配结束为止。因为循环是 reversed()，
        # 第一次处理的就是最右侧的匹配 —— 于是它之后的整个文档尾巴被砍掉。
        # 实测：替换 #1 就把 78204 字符砍到 30253（丢 47951），最终 1800 行 → 35 行。
        text = (text[:m.start()] + repl + m.group(0)[q:] + text[m.end():])"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修：补齐 text[m.end():]')
