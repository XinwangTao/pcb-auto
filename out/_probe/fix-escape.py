"""修掉 out/_probe/widen-tail-window.py 里的无效转义（syntax-gate 报的真错）。

那个反斜杠-反引号出现在一段中文说明里，Python 3.12 起对无效转义报 SyntaxWarning，
syntax-gate 把它算成「真错」。改成正常文字即可。
"""
import io

P = 'out/_probe/widen-tail-window.py'
s = io.open(P, encoding='utf-8').read()
bad = '\\`'
n = s.count(bad)
print('  无效转义出现 %d 次' % n)
s = s.replace(bad, '`')
io.open(P, 'w', encoding='utf-8').write(s)
print('  已修')
