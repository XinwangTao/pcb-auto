"""修 prove-pvp 的 sha 计算：Python 文本模式会转换换行，必须二进制读。

## 错在哪

```python
t = io.open(path, encoding='utf-8').read()      # newline=None ⇒ CRLF 转 LF
return hashlib.sha256(t.encode('utf-8')).hexdigest()[:12]
```

Node 那边是 `readFileSync(PIPE,'utf8')` —— **不做换行转换**，`\r\n` 原样保留。
于是同一文件在两边算出不同的 sha，注入③⑤ 的「改后产物」判定失效。

**这是本轮第二次栽在「同一个文件、两种读法」上。**
（第一次是替换公式吃掉空格；都是「文本模式的隐式行为」。）

## 修法

二进制读、二进制哈希：
```python
raw = open(path, 'rb').read()
return hashlib.sha256(raw).hexdigest()[:12]
```
"""
import io

P = 'out/_probe/prove-pvp.py'
s = io.open(P, encoding='utf-8').read()

OLD = """def sha12(root):
    t = io.open(os.path.join(root, PIPE_REL), encoding='utf-8').read()
    return hashlib.sha256(t.encode('utf-8')).hexdigest()[:12]"""

NEW = """def sha12(root):
    # ★ 必须二进制读。
    #   `io.open(path, encoding='utf-8').read()` 在 Windows 上会把 CRLF 转成 LF
    #   （newline=None 的默认行为），而 Node 的 readFileSync(...,'utf8') 不转换。
    #   两边算出的 sha 因此不同，注入③⑤ 的「改后产物」判定失效。
    with open(os.path.join(root, PIPE_REL), 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()[:12]"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：sha12 用二进制读')
