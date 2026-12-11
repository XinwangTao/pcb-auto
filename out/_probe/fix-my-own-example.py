"""修 §9.24 里我自己的代码示例被 doc-refs 当成引用。

## 问题

我在 §9.24 写了：

```
`m.group(0)[q:]` 从引号开始，原文是 `pipeline3.js:8348 "…"`（数字后有空格），
head = m.group(0)[:q]            # 'pipeline3.js:8348 '
```

`doc-refs` 把 `pipeline3.js:8348 "…"` 当成**真引用**去核对，
于是报「锚点『…』实际在 14 处」——锚点是字面省略号，当然对不上。

## 为什么不能改 doc-refs 去忽略

改闸门让它跳过「锚点是省略号」是给错误开口子：真有人引用 `"…"` 时也会被漏掉。

**正确做法：代码示例不该长得像真引用。** 把示例里的行号换成占位符：

```
pipeline3.js:<旧行号> "…"
```

`<旧行号>` 不匹配 `\\d+`，`doc-refs` 自然不管；读者看也明白那是示例。

这是本仓库「锚点要钉在稳定语义上」的延伸：
**写示例时也要注意别让示例触发为真引用设的检查。**
"""
import io

P = 'docs/ENCLOSURE.md'
s = io.open(P, encoding='utf-8').read()
n_before = len(s.splitlines())
orig = s

# 两处：正文示例 + 代码块里的注释
s = s.replace(
    '`m.group(0)[q:]` 从引号开始，原文是 `pipeline3.js:8348 "…"`（数字后有空格），',
    '`m.group(0)[q:]` 从引号开始，原文形如 `pipeline3.js:<旧行号> "…"`（数字后有空格），')
s = s.replace(
    "head = m.group(0)[:q]            # 'pipeline3.js:8348 '",
    "head = m.group(0)[:q]            # 'pipeline3.js:<旧行号> '")

assert s != orig, '没有任何替换生效'
n_after = len(s.splitlines())
assert n_after == n_before, f'行数变了 {n_before} → {n_after}'

io.open(P, 'w', encoding='utf-8').write(s)
print(f'  已改 {n_before} 行不变；2 处代码示例不再像真引用')

# 复核：文档里不该再有 `pipeline3.js:<数字> "…"`
import re
left = re.findall(r'pipeline3\.js:\d+\s+"…"', s)
print(f'  残留可疑引用: {len(left)} 条')
assert not left
print('  ✓ 已清零')
