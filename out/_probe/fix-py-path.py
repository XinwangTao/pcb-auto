import io
p = 'out/_probe/falsify-attribution.mjs'
s = io.open(p, encoding='utf-8').read()
bad = 'C:\\\\Users\\\\UserX\\\\.dsh\\\\dsh-runtimes\\\\dsh-primary-runtime\\\\dependencies\\\\python.exe'
good = 'C:\\\\Users\\\\UserX\\\\.dsh\\\\dsh-runtimes\\\\dsh-primary-runtime\\\\dependencies\\\\python\\\\python.exe'
n = s.count(bad)
print('  坏路径匹配', n)
if n:
    s = s.replace(bad, good)
    io.open(p, 'w', encoding='utf-8').write(s)
    print('  已修')
else:
    # 打印实际的那一行
    for line in s.split('\n'):
        if 'python.exe' in line:
            print('  实际:', repr(line))
