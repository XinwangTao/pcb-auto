import sys, io

p = sys.argv[1]
raw = io.open(p, 'rb').read()
print(f'文件大小 {len(raw):,} B')
print('前 64 字节 (hex):', raw[:64].hex(' '))
print()
# 找第一个非 ASCII 字节
for i, b in enumerate(raw):
    if b > 127:
        print(f'第一个非 ASCII 字节在 offset {i}: 0x{b:02X}')
        print('  上下文:', raw[max(0, i-40):i+40])
        break
else:
    print('全是 ASCII')

# 试各种编码
for enc in ('utf-8', 'gb18030', 'gbk', 'big5', 'shift_jis', 'cp1252', 'latin-1'):
    try:
        t = raw.decode(enc)
        bad = sum(1 for ch in t if ord(ch) == 0xFFFD)
        print(f'  {enc:12} OK  (替换字符 {bad} 个)')
    except UnicodeDecodeError as e:
        print(f'  {enc:12} FAIL {e.reason} at {e.start}')

# 打印前几行（latin-1 保底）
print()
print('=== 前 15 行 (latin-1) ===')
for ln in raw[:1200].decode('latin-1').split('\n')[:15]:
    print('  ', ln[:110])
