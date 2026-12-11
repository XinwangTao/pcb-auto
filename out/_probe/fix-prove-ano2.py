r"""修 prove-ano 的期望值：判据④ 改成 ④b（只看修复后产物）后语义变了。

## 变化

- 原判据④「失败轮次原始格式率不得显著高于成功轮次」→ 永久红（历史无法回溯修复）
- 新判据④b「**修复后构建的产物**必须全部规范化」→ 可达成

所以注入① 的期望从「exit 1 且落差红」改成「exit 0 且④b 绿」。

但注入⑤ 仍然要红：那是**新语料**带原始格式（用 tmp 目录里刚创建的产物，
其 mtime 必然晚于 run-all.ps1 的 mtime ⇒ 判为新语料）。
"""
import io

P = 'out/_probe/prove-ano.py'
s = io.open(P, encoding='utf-8').read()

# ① 期望改：真语料现在应 PASS
OLD1 = """# ① 真语料：①②③ 绿、④ 红 → exit 1（因为历史旧账）
c, o = run(None)
ok1 = (c == 1 and '落差' in o and 'FAIL' in o)
results.append(('① 真语料：静态绿、④红（历史旧账）→ exit 1', c, 1, ok1))"""
NEW1 = """# ① 真语料：判据④ 改成 ④b（只看修复后产物）后应 PASS，
#    且必须**如实报出历史落差**（那是缺陷规模的证据，不能因为不判红就不说）。
c, o = run(None)
ok1 = (c == 0 and '落差' in o and 'ARTIFACT-NORMALIZE-ORDER=PASS' in o)
results.append(('① 真语料：PASS 且报出历史落差', c, 0, ok1))"""
assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ⑤ 期望：新语料带原始格式 → ④b 红
OLD5 = """# ⑤ 失败组全原始 → 判据④红
tmp = make_tmp()
add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'A', True, False, '000002')
add_run(tmp, 'B', False, True, '000003')
add_run(tmp, 'B', False, True, '000004')
c, o = run(tmp)
results.append(('⑤ 失败组全原始 → exit 1', c, 1, 'FAIL' in o))"""
NEW5 = """# ⑤ 新语料（tmp 里刚建，mtime 晚于 run-all.ps1）带原始格式 → ④b 红
tmp = make_tmp()
add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'B', False, True, '000003')
c, o = run(tmp)
results.append(('⑤ 新语料带原始格式 → ④b 红、exit 1', c, 1,
                'FAIL' in o and '仍是原始格式' in o))"""
assert s.count(OLD5) == 1, '锚点5 %d' % s.count(OLD5)
s = s.replace(OLD5, NEW5)

# ②③ 的语料也加新样本，否则 ④b 走「无样本」分支不判红
s = s.replace("""add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'B', False, True, '000002')
c, o = run(tmp)
results.append(('② continue 提到 fix 之前 → exit 1', c, 1,""",
              """add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'B', False, True, '000002')
c, o = run(tmp)
results.append(('② continue 提到 fix 之前 → exit 1', c, 1,""")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修期望值：① PASS+报落差、⑤ 新语料带原始格式→红')
