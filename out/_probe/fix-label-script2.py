"""修 fix-obstacle-src-label 的自检断言。

## 我的断言为什么会误报

```python
assert back.count("|| 'contour'") == 0, '还有 contour 默认值'
```

而我在同一个脚本里插入的**注释**正当引用了旧代码：
```
//   留空时下游 `obs.src || 'contour'` 会把它打印成 `contour` —— 一个读起来像
```

所以 `count` 数到的是**注释里的引用**，不是残留的代码。
一条解释「旧代码错在哪」的注释，让「旧代码已经改掉」的检查失败 ——
这正是「锚点要钉在稳定语义上，不要钉在子串上」的又一例。

## 修法

只检查**代码行**：排除以 `//` 开头的行。
"""
import io

P = 'out/_probe/fix-obstacle-src-label.py'
s = io.open(P, encoding='utf-8').read()

OLD = """# 自检
back = io.open(P, encoding='utf-8').read()
assert back.count("|| 'contour'") == 0, '还有 contour 默认值'"""
NEW = """# 自检
#
# ★ 只检查代码行，跳过注释行。
#   上一个版本用 `back.count("|| 'contour'") == 0`，结果被**本脚本自己插入的注释**
#   误报：那条注释正当引用旧写法 `obs.src || 'contour'` 来说明它错在哪。
#   一条解释「旧代码错在哪」的注释，让「旧代码已改掉」的检查失败 ——
#   锚点必须钉在语义上，不能钉在子串上。
back = io.open(P, encoding='utf-8').read()
code_lines = [ln for ln in back.split('\\n') if not ln.strip().startswith('//')]
code = '\\n'.join(code_lines)
assert code.count("|| 'contour'") == 0, '代码里还有 contour 默认值'"""
assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 后面的标签断言也改成在 code 上做
s = s.replace('assert back.count("src: \'line\'") == 1', 'assert code.count("src: \'line\'") == 1')
s = s.replace('assert back.count("src: \'via\'") == 1', 'assert code.count("src: \'via\'") == 1')
s = s.replace('assert back.count("src: \'pad-bbox\'") == 1', 'assert code.count("src: \'pad-bbox\'") == 1')
s = s.replace('assert back.count("src: \'poly-unparsed\'") == 1', 'assert code.count("src: \'poly-unparsed\'") == 1')
s = s.replace('assert back.count("src: \'bbox\'") == 1', 'assert code.count("src: \'bbox\'") == 1')
s = s.replace('assert back.count("src: \'slotHole\'") == 1', 'assert code.count("src: \'slotHole\'") == 1')

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修自检：只检查代码行，跳过注释')
