"""只保留指定元件附近的几何，输出一个精简 OBJ，便于单独放大渲染。

用法: python crop-obj.py <in.obj> <out.obj> <cx> <cy> <half> [zmin]
"""
import io
import sys


def main():
    src, dst = sys.argv[1], sys.argv[2]
    cx, cy, half = float(sys.argv[3]), float(sys.argv[4]), float(sys.argv[5])
    zmin = float(sys.argv[6]) if len(sys.argv) > 6 else 0.3

    vs, faces, fmat, cur = [], [], [], None
    mtllib = None
    for line in io.open(src, encoding='utf-8', errors='replace'):
        if not line:
            continue
        s = line.strip()
        if s.startswith('mtllib'):
            mtllib = s
        p = s.split()
        if not p:
            continue
        if p[0] == 'v':
            vs.append((float(p[1]), float(p[2]), float(p[3])))
        elif p[0] == 'usemtl':
            cur = ' '.join(p[1:])
        elif p[0] == 'f':
            idx = [int(t.split('/')[0]) - 1 for t in p[1:] if t]
            for k in range(1, len(idx) - 1):
                faces.append(((idx[0], idx[k], idx[k + 1]), cur))

    keep = []
    for (a, b, c), m in faces:
        pa, pb, pc = vs[a], vs[b], vs[c]
        mx = (pa[0] + pb[0] + pc[0]) / 3
        my = (pa[1] + pb[1] + pc[1]) / 3
        mz = (pa[2] + pb[2] + pc[2]) / 3
        if abs(mx - cx) <= half and abs(my - cy) <= half and mz >= zmin:
            keep.append(((a, b, c), m))

    used = sorted({i for f, _ in keep for i in f})
    remap = {old: new for new, old in enumerate(used)}

    out = []
    if mtllib:
        out.append(mtllib)
    for old in used:
        x, y, z = vs[old]
        out.append(f'v {x:.6f} {y:.6f} {z:.6f}')
    last = None
    for (a, b, c), m in keep:
        if m != last:
            out.append(f'usemtl {m}')
            last = m
        out.append(f'f {remap[a]+1} {remap[b]+1} {remap[c]+1}')

    io.open(dst, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
    print(f'  {len(keep):,} 面 / {len(used):,} 顶点 → {dst}')


if __name__ == '__main__':
    main()
