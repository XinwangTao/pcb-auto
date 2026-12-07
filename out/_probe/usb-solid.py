"""从 EDA 导出的 OBJ 里分离出单个元件的三维几何（用连通组件+高度筛选）。

上一版错在哪：用「USB 中点周围 7mm 的盒子」取面，结果把整块板面都框进来了
（包围盒 y 方向 34.9mm = 整板宽），于是「长轴伸出方向」实际上是在量板子。
本版改用：先取 z 高于板面的面（元件本体），再做连通组件，取离 USB1 中点最近的那个组件。

用法: python usb-solid.py <board.obj> <pnp.csv> <des> [--board W,H]
"""
import csv
import io
import sys
from collections import defaultdict

import numpy as np


def load_obj(path):
    vs, faces, fmat = [], [], []
    cur = None
    for line in io.open(path, encoding='utf-8', errors='replace'):
        if not line or line[0] == '#':
            continue
        p = line.split()
        if not p:
            continue
        if p[0] == 'v':
            vs.append((float(p[1]), float(p[2]), float(p[3])))
        elif p[0] == 'usemtl':
            cur = ' '.join(p[1:])
        elif p[0] == 'f':
            idx = [int(t.split('/')[0]) - 1 for t in p[1:] if t]
            for k in range(1, len(idx) - 1):
                faces.append((idx[0], idx[k], idx[k + 1]))
                fmat.append(cur)
    return np.asarray(vs, dtype=np.float64), np.asarray(faces, dtype=np.int64), fmat


def components(faces, nverts):
    """并查集求顶点连通分量，返回 [[face_idx...], ...]（按面归组）。"""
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

    groups = defaultdict(list)
    for i, f in enumerate(faces):
        groups[find(f[0])].append(i)
    return list(groups.values())


def main():
    obj_path, pnp_path, des = sys.argv[1], sys.argv[2], sys.argv[3]
    rows = list(csv.DictReader(io.open(pnp_path, encoding='utf-8-sig')))
    row = next((r for r in rows if r['Designator'].strip() == des), None)
    if row is None:
        print(f'  {des} 不在 PnP')
        return
    ux, uy = float(row['Mid X']), float(row['Mid Y'])
    rot = row['Rotation']

    V, F, _ = load_obj(obj_path)
    tri = V[F]
    zmin = tri[:, :, 2].min()
    zmax = tri[:, :, 2].max()
    print(f'  全模型 z=[{zmin:.2f}, {zmax:.2f}]  {len(V):,} 顶点 / {len(F):,} 面')

    # 只保留「高出板面」的面。板面在 z≈-0.1，元件从 0 往上升。
    # 门槛取 z > zmin + 0.4（板厚约 1.6，元件本体远高于此）。
    comps = components(F, len(V))
    print(f'  连通组件 {len(comps)} 个')

    # 逐个组件算 bbox，挑「包含最高点 / 离 USB 中点最近」的那个
    best = None
    for ci, fl in enumerate(comps):
        t = tri[fl]
        pts = t.reshape(-1, 3)
        zhi = pts[:, 2].max()
        if zhi < 0.3:
            continue                                    # 板面本身
        cen = pts.mean(axis=0)
        d = ((cen[0] - ux) ** 2 + (cen[1] - uy) ** 2) ** 0.5
        # 元件中心应该在中点附近（同一点），用距离挑
        if best is None or d < best[0]:
            best = (d, ci, pts)

    if best is None:
        print('  找不到高出板面的组件')
        return
    d, ci, pts = best
    x0, x1 = pts[:, 0].min(), pts[:, 0].max()
    y0, y1 = pts[:, 1].min(), pts[:, 1].max()
    z0, z1 = pts[:, 2].min(), pts[:, 2].max()
    print(f'  组件 #{ci}（距 {des} 中点 {d:.2f} mm）')
    print(f'  实体 bbox x=[{x0:.2f},{x1:.2f}] y=[{y0:.2f},{y1:.2f}] z=[{z0:.2f},{z1:.2f}]')
    print(f'  尺寸 {(x1-x0):.2f} × {(y1-y0):.2f} × {(z1-z0):.2f} mm')
    print(f'  PnP 中点 ({ux:.2f}, {uy:.2f})  rot={rot}')
    print(f'  实体中心 ({(x0+x1)/2:.2f}, {(y0+y1)/2:.2f})  偏差'
          f' ({(x0+x1)/2-ux:+.2f}, {(y0+y1)/2-uy:+.2f})')


if __name__ == '__main__':
    main()
