"""把 EDA 导出的 OBJ/MTL 从 GB18030 转成 UTF-8，供 forma 加载。

EDA 的 get3DFile 写出的 OBJ 用了本地 ANSI 编码（中文位号/材质名），
forma 的 load() 要求 UTF-8，直接读会报 invalid utf-8 sequence。
只转编码，不改任何几何数据。
"""
import sys, io, os

def convert(src, dst):
    raw = io.open(src, 'rb').read()
    for enc in ('utf-8', 'gb18030', 'gbk'):
        try:
            text = raw.decode(enc)
            used = enc
            break
        except UnicodeDecodeError:
            continue
    else:
        raise SystemExit(f'无法解码 {src}')
    # 保留原始换行
    io.open(dst, 'w', encoding='utf-8', newline='').write(text)
    n = text.count('\n') + 1
    print(f'  {os.path.basename(src)}: {enc_hint(raw)} -> {used.upper()} -> UTF-8  ({len(raw):,} B, {n:,} 行)')

def enc_hint(raw):
    try:
        raw.decode('utf-8')
        return 'utf-8'
    except UnicodeDecodeError:
        return 'ansi'

if __name__ == '__main__':
    for pair in sys.argv[1:]:
        a, b = pair.split('=>')
        convert(a, b)
