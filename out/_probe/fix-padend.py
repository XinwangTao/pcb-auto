"""修 measure-slot-variance：Python 没有 str.padEnd（那是 JS 的）。"""
import io

P = 'out/_probe/measure-slot-variance.py'
s = io.open(P, encoding='utf-8').read()

# JS 的 padEnd → Python 的 ljust
s = s.replace(
    "print('  ' + '设计'.padEnd(36) + '次数'.padEnd(6) + '范围'.padEnd(10) + '极差'.padEnd(6) + '出现过的值')",
    "print('  ' + '设计'.ljust(36) + '次数'.ljust(6) + '范围'.ljust(10) + '极差'.ljust(6) + '出现过的值')")
s = s.replace(
    "    print('  ' + String(r['name']).slice(0, 34).padEnd(36)\n"
    "          + str(r['runs']).padEnd(6) + f\"{r['min']}~{r['max']}\".padEnd(10)\n"
    "          + str(r['spread']).padEnd(6) + ','.join(map(str, sorted(set(r['values'])))))",
    "    nm = str(r['name'])[:34].ljust(36)\n"
    "    rr = f\"{r['min']}~{r['max']}\".ljust(10)\n"
    "    print('  ' + nm + str(r['runs']).ljust(6) + rr\n"
    "          + str(r['spread']).ljust(6) + ','.join(map(str, sorted(set(r['values'])))))")

# 兜底：把残留的 String(...) 与 .slice 也改掉（Python 里没有这些）
s = s.replace('str(r["spread"]).padEnd(6)', 'str(r["spread"]).ljust(6)')
s = s.replace("String(r['name'])", "str(r['name'])")
s = s.replace("String(r['des'])", "str(r['des'])")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修 padEnd → ljust')
