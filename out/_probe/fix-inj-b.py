"""把反向证明的 B 改成有意义的组合注入。

## B 原来为什么是空转

原 B 只删掉划分不变量的 sum 检查，但**没有注入塌陷** —— 正常态本来就通过，
删掉检查当然也通过。它测的是「删检查不破坏正常态」，
而我想证明的是「不变量是抓住塌陷的**唯一**防线」。

## 改成

B = 注入 A（clean 与 zz 重叠）**同时**把不变量的 `process.exit(1)` 改成只 warn。
期望 exit 0 —— 这与 A 的 exit 1 形成对照，证明：
  · 有闸门 → 塌陷被抓住（exit 1）
  · 无闸门 → 塌陷静默通过（exit 0）
也就是说这个不变量确实是唯一防线，而不是别的东西碰巧抓住了它。
"""
import io

P = 'out/_probe/prove-zz.py'
s = io.open(P, encoding='utf-8').read()

# 让 INJ 支持「一次注入多处」
OLD_B = """    ('B 删掉划分不变量的 sum 检查',
     "if (sum !== rows.length) {",
     "if (false) { /* TEMP-BROKEN */",
     0),"""
NEW_B = """    # B = 注入 A 的塌陷 + 把不变量的 exit 改成只 warn。
    # 期望 exit 0：与 A 的 exit 1 对照，证明不变量是抓住塌陷的**唯一**防线。
    # 原 B 只删 sum 检查、不注入塌陷，正常态本来就通过 —— 那是空转。
    ('B 塌陷 + 关掉不变量（验证它是唯一防线）',
     "const clean = rows.filter((r) => r.leaves === 0 && r.total > 0);",
     "const clean = rows.filter((r) => r.leaves === 0); /* TEMP-BROKEN */",
     0,
     # 第二处替换：把不变量里的 exit(1) 降级
     ("    process.exit(1);\\n  }\\n}\\n\\nconsole.log('  \\u56db\\u6001\\u5206\\u5e03", None)),"""
assert s.count(OLD_B) == 1, 'B 锚点不唯一'
s = s.replace(OLD_B, NEW_B)
io.open(P, 'w', encoding='utf-8').write(s)
print('  B 已改成组合注入（但还需要改执行逻辑）')
