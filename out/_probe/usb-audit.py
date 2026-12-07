"""判定每个 USB 连接器的实际出线方向，并与外壳开口所在墙对比。

判据（不是猜）：
  1. 用连通组件分离出连接器实体（排除整块板面）。
  2. 对 USB-C 卧式贴片座，本体是「宽 × 深 × 高」三段。
     跨板子的那条短边（≈8.94mm）是**宽度**，垂直于插入方向；
     另一条水平边（≈7.9mm）才是**深度 = 插入方向**。
     用「哪条水平边更长」来定插入轴，不看角度、不看命名。
  3. 插入方向上，离板边近的那一头就是**出线面**（排线/插头要够得着）。
  4. 与 enclosure/proof.json 里记录的开口墙对比，不一致就是真 bug。

用法: python usb-audit.py <board.obj> <pnp.csv> <proof.json>
"""
import csv
import io
import json
import sys
from collections import defaultdict

import numpy as np

EDGES = ['+X', '-X', '+Y', '-Y']


def load_obj(path):
    vs, faces = [], []
    for line in io.open(path, encoding='utf-8', errors='replace'):
        if not line or line[0] == '#':
            continue
        p = line.split()
        if not p:
            continue
        if p[0] == 'v':
            vs.append((float(p[1]), float(p[2]), float(p[3])))
        elif p[0] == 'f':
            idx = [int(t.split('/')[0]) - 1 for t in p[1:] if t]
            for k in range(1, len(idx) - 1):
                faces.append((idx[0], idx[k], idx[k + 1]))
    return np.asarray(vs, dtype=np.float64), np.asarray(faces, dtype=np.int64)


def components(faces, nverts):
    parent = list(range(nverts))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for f in faces:
        union(f[0], f[1])
        union(f[1], f[2])
    g = defaultdict(list)
    for i, f in enumerate(faces):
        g[find(f[0])].append(i)
    return list(g.values())


def audit(obj_path, pnp_path, proof_path, des='USB1'):
    rows = list(csv.DictReader(io.open(pnp_path, encoding='utf-8-sig')))
    row = next((r for r in rows if r['Designator'].strip() == des), None)
    if row is None:
        return {'err': f'{des} 不在 PnP'}
    ux, uy = float(row['Mid X']), float(row['Mid Y'])

    proof = json.load(io.open(proof_path, encoding='utf-8'))
    W = proof['plan']['boardMm']['w']
    H = proof['plan']['boardMm']['h']

    V, F = load_obj(obj_path)
    tri = V[F]
    comps = components(F, len(V))

    best = None
    for fl in comps:
        pts = tri[fl].reshape(-1, 3)
        if pts[:, 2].max() < 0.3:            # 板面本身
            continue
        c = pts.mean(axis=0)
        d = ((c[0] - ux) ** 2 + (c[1] - uy) ** 2) ** 0.5
        if best is None or d < best[0]:
            best = (d, pts)
    if best is None:
        return {'err': '找不到连接器实体'}
    d, pts = best

    x0, x1 = pts[:, 0].min(), pts[:, 0].max()
    y0, y1 = pts[:, 1].min(), pts[:, 1].max()
    z0, z1 = pts[:, 2].min(), pts[:, 2].max()
    sx, sy = x1 - x0, y1 - y0

    # 到四边的距离（y=0 是板顶，y=-H 是板底）
    dist = {
        '+X': W - x1,
        '-X': x0,
        '+Y': -y1,
        '-Y': H + y0,
    }
    # 插入轴 = 水平方向里较短的那条边（USB-C 宽 8.94 > 深 7.9）
    axis = 'X' if sx <= sy else 'Y'
    a, b = (x0, x1) if axis == 'X' else (y0, y1)
    # 插入方向上离板边近的那一头 = 出线面
    pos_side = '+' + axis
    neg_side = '-' + axis
    mating = pos_side if dist[pos_side] <= dist[neg_side] else neg_side

    cut = (proof.get('cutouts') or [])
    cut_sides = [c['side'] for c in cut]

    return {
        'des': des, 'W': W, 'H': H, 'pnp': (ux, uy),
        'bbox': (x0, x1, y0, y1, z0, z1), 'size': (sx, sy, z1 - z0),
        'dist': dist, 'axis': axis, 'mating': mating,
        'cutSides': cut_sides,
        'ok': mating in cut_sides,
    }


if __name__ == '__main__':
    r = audit(sys.argv[1], sys.argv[2], sys.argv[3],
              sys.argv[4] if len(sys.argv) > 4 else 'USB1')
    if 'err' in r:
        print('  ' + r['err'])
        sys.exit(2)
    x0, x1, y0, y1, z0, z1 = r['bbox']
    sx, sy, sz = r['size']
    print(f"  板框 {r['W']:.2f} x {r['H']:.2f} mm   PnP 中点 ({r['pnp'][0]:.2f}, {r['pnp'][1]:.2f})")
    print(f"  连接器 bbox x=[{x0:.2f},{x1:.2f}] y=[{y0:.2f},{y1:.2f}] z=[{z0:.2f},{z1:.2f}]")
    print(f"  尺寸 {sx:.2f} x {sy:.2f} x {sz:.2f}  → 插入轴 {r['axis']}（宽 {max(sx,sy):.2f} 垂直）")
    print(f"  距板边 " + '  '.join(f"{k} {v:.2f}" for k, v in r['dist'].items()))
    print(f"  ★ 实际出线面: {r['mating']}")
    print(f"  ★ 外壳开口墙: {r['cutSides'] or '(无开口)'}")
    print(f"  判定: {'✓ 一致' if r['ok'] else '✗ 不一致 —— 打出来插不进线'}")
    sys.exit(0 if r['ok'] else 1)
