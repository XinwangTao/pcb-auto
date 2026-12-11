"""修 decompose-leaf-types2：Set 没有 .map（那是 Array 的方法）。"""
import io

P = 'out/_probe/decompose-leaf-types2.mjs'
s = io.open(P, encoding='utf-8').read()

# 把 allTypes 从 Set 改成数组（保留去重）
s = s.replace("const allTypes = new Set();", "const allTypeSet = new Set();")
s = s.replace("  for (const k of Object.keys(bt)) allTypes.add(k);",
              "  for (const k of Object.keys(bt)) allTypeSet.add(k);")

OLD = "// 每种类型在每次构建里的值 —— 缺失记 0"
NEW = ("// Set 没有 .map/.filter —— 转成数组再用。\n"
       "// 这是本 session 第 N 次 JS/Python 混淆的镜像：Set 不是 Array。\n"
       "const allTypes = [...allTypeSet];\n\n"
       "// 每种类型在每次构建里的值 —— 缺失记 0")
assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修：Set → Array')
