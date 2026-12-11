r"""修 add-drill-sec6 的插入位置错误。

## 错在哪

`const need = [...]` 在 L273，而 L272 是 `{`（第 5 节的块开始）。
我把新代码插在 L273 位置 —— 于是第 6 节的函数定义**落在了第 5 节的块内部**：

```js
// ---------- 5. 交付清单的自洽性 ----------
{
  // ---------- 6. Gerber.zip 里的冗余钻孔文件 ----------
  ...
  function parseDrillText(txt) { ... }
  function dropRedundantDrill(dir) { ... }
  const need = [...];
  ...
}
```

函数声明在块内是合法的（ES2015+ 块级函数），但：
- 第 6 节的标题出现在第 5 节内部，**文档结构撒谎**
- `dropRedundantDrill` 作用域被限制在第 5 节块内

## 修法

把第 6 节整体移到第 5 节**之前**（即 L271 的 `// ---------- 5.` 之前）。

## 教训

**插入锚点要选「块的边界」，不要选块内的语句。**
`const need = ...` 看着像个顶层语句，其实它在 `{` 里面。
上一轮我修 doc-refs 时也踩过「锚点选在语义边界之外」——
这次是「锚点选在块内部」。
"""
import io

P = 'scripts/fix-artifacts.js'
s = io.open(P, encoding='utf-8').read()

SEC6_START = "// ---------- 6. Gerber.zip 里的冗余钻孔文件 ----------"
SEC5_MARK = "// ---------- 5. 交付清单的自洽性 ----------"

i6 = s.find(SEC6_START)
i5 = s.find(SEC5_MARK)
assert i6 >= 0, '找不到第 6 节'
assert i5 >= 0, '找不到第 5 节'
assert i6 > i5, '第 6 节应在第 5 节之后（当前 %d vs %d）' % (i6, i5)

# 第 6 节从 i6 到 `const need = ` 之前
need_i = s.find("const need = ['Gerber.zip'", i6)
assert need_i > i6, '找不到 need'

sec6 = s[i6:need_i].rstrip() + '\n\n'
assert 'function dropRedundantDrill' in sec6
assert 'function parseDrillText' in sec6

# 从原位置删除（连带后面的空行）
rest = s[need_i:]
s_new = s[:i6] + rest

# 插到第 5 节之前
i5b = s_new.find(SEC5_MARK)
assert i5b >= 0
s_new = s_new[:i5b] + sec6 + s_new[i5b:]

io.open(P, 'w', encoding='utf-8').write(s_new)

# 校验：第 6 节必须在第 5 节之前，且不在任何 `{` 之后立刻出现
lines = s_new.split('\n')
l6 = next(i for i, ln in enumerate(lines) if SEC6_START in ln)
l5 = next(i for i, ln in enumerate(lines) if SEC5_MARK in ln)
assert l6 < l5, '第 6 节仍不在第 5 节之前'

print(f'  第 6 节 L{l6 + 1}  →  第 5 节 L{l5 + 1}  ✓ 顺序正确')

# 校验：第 6 节的 function 不在 { } 块内（缩进为 0）
for i in range(l6, l6 + 200):
    ln = lines[i]
    if 'function dropRedundantDrill' in ln or 'function parseDrillText' in ln:
        assert ln == ln.lstrip(), f'L{i + 1} 缩进不为 0，仍在块内: {ln[:60]!r}'
        print(f'  L{i + 1} 顶层函数 ✓')

# 括号配平粗查
assert s_new.count('{') == s_new.count('}'), (
    '花括号不配平 %d vs %d' % (s_new.count('{'), s_new.count('}')))
print(f'  花括号配平 ✓  ({s_new.count("{")} 对)')
