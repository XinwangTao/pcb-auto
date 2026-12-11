"""修反向证明 ① 的两处错误。

## 错误 1：判定串撞上了横幅

判据写的是 `'静默变绿' in out`，而闸门的开场横幅就有「不许静默变绿」四个字
⇒ 这个判定**永远为真**。这是本 session 反复踩的「断言恒真」形状。

改成匹配真正的失败行：`个闸门在零样本下静默通过` / `✗ 静默变绿（`。

## 错误 2：注入不彻底

`drc-zero-zero` 在零样本时的行为是：**先打印「没有样本」，再 `process.exit(2)`**。
我只把 `exit(2)` 改成 `exit(0)`，保留了那句打印 ——
于是闸门正确地判定「退 0 但明确说了没有样本」，这不是 bug，是我的注入没造出坏样本。

真正的坏样本是「退 0 且什么也没说」。所以注入要同时抹掉 no-sample 措辞。
"""
import io

P = 'out/_probe/prove-zero-sample.py'
s = io.open(P, encoding='utf-8').read()

OLD1 = """def make_silent_green(src):
    # 把 process.exit(2) 改成 process.exit(0)，且不打印任何「没有样本」字样
    return re.sub(r'process\\.exit\\(2\\)', 'process.exit(0)', src)"""
NEW1 = """def make_silent_green(src):
    \"\"\"造出真正的坏样本：退 0 **且什么也不说**。

    注意：只改 exit(2)→exit(0) 是不够的 —— 原闸门会先打印「没有样本」再退 2，
    那样闸门会正确地判成「退 0 但明确说了没有样本」，不是 bug。
    必须同时抹掉 no-sample 措辞，才构成「静默变绿」。
    \"\"\"
    out = re.sub(r'process\\.exit\\(2\\)', 'process.exit(0)', src)
    for w in ['没有样本', '没测成', '无样本', '无法测量', '不适用', '没有任何',
              '零样本', '0 个产物', 'ENVSKIP']:
        out = out.replace(w, '---')
    assert out != src
    return out"""
assert s.count(OLD1) == 1, '注入① 锚点不唯一: %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

OLD2 = """results.append(('① 依赖产物的闸门零样本退 0 → 红', code, 1,
                '静默变绿' in out))"""
NEW2 = """# 判定串不能用横幅里也有的「静默变绿」（那句话每次都打印 ⇒ 断言恒真）。
# 用真正的失败行。
results.append(('① 依赖产物的闸门零样本退 0 → 红', code, 1,
                '个闸门在零样本下静默通过' in out))"""
assert s.count(OLD2) == 1, '判定① 锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

OLD3 = """results.append(('② 自带样本却说不清来源 → 红', code, 1,
                '说不清样本' in out))"""
NEW3 = """results.append(('② 自带样本却说不清来源 → 红', code, 1,
                '个闸门在零样本下静默通过' in out or '说不清样本' in out))"""
assert s.count(OLD3) == 1, '判定② 锚点不唯一: %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修注入① 与两处恒真判定')
