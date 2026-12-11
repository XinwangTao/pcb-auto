import io

SEC = io.open('out/_probe/enclosure-913.md', encoding='utf-8').read()
P = 'docs/ENCLOSURE.md'
t = io.open(P, encoding='utf-8').read()
if '## 9.13 ·' in t:
    print('  已有 9.13，跳过')
else:
    io.open(P, 'w', encoding='utf-8').write(t.rstrip('\n') + '\n\n' + SEC.strip('\n') + '\n')
    print('  已追加 §9.13')
