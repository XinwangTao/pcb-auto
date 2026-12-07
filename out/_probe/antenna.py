"""分析 ESP32 模组的三维形状，确定天线在哪一端。

原理：ESP32-C3-WROOM 系列模组 = 金属屏蔽罩（高 ~3.2mm）+ 一端的 PCB 印刷天线
（平板，高 ~1.0mm）。所以把模组实体按「沿长轴的位置」切成若干条，
统计每条的最大高度：高的那段是屏蔽罩，矮的那段就是天线。

用法: python antenna.py <board.obj> <pnp.csv> <des> <boardW> <boardH>
"""
import csv
import io
import sys
from collections import defaultdict

import numpy as np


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
    return np.asarray(vs), np.asarray(faces)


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


def main():
    obj, pnp, des = sys.argv[1], sys.argv[2], sys.argv[3]
    W, H = float(sys.argv[4]), float(sys.argv[5])

    rows = list(csv.DictReader(io.open(pnp, encoding='utf-8-sig')))
    row = next(r for r in rows if r['Designator'].strip() == des)
    ux, uy = float(row['Mid X']), float(row['Mid Y'])
    rot = row['Rotation']

    V, F = load_obj(obj)
    tri = V[F]
    comps = components(F, len(V))

    # 找离模组中点最近、且高出板面的实体
    best = None
    for fl in comps:
        pts = tri[fl].reshape(-1, 3)
        if pts[:, 2].max() < 0.3:
            continue
        c = pts.mean(axis=0)
        d = ((c[0] - ux) ** 2 + (c[1] - uy) ** 2) ** 0.5
        if best is None or d < best[0]:
            best = (d, pts)
    d, pts = best
    x0, x1 = pts[:, 0].min(), pts[:, 0].max()
    y0, y1 = pts[:, 1].min(), pts[:, 1].max()
    z0, z1 = pts[:, 2].min(), pts[:, 2].max()
    print(f'  {des} rot={rot}  实体 bbox x=[{x0:.2f},{x1:.2f}] y=[{y0:.2f},{y1:.2f}] z=[{z0:.2f},{z1:.2f}]')
    print(f'  尺寸 {(x1-x0):.2f} × {(y1-y0):.2f} × {(z1-z0):.2f} mm')

    # 长轴
    if (x1 - x0) >= (y1 - y0):
        axis, lo, hi, other = 'X', x0, x1, 'Y'
        coord = pts[:, 0]
    else:
        axis, lo, hi, other = 'Y', y0, y1, 'X'
        coord = pts[:, 1]

    n = 12
    edges = np.linspace(lo, hi, n + 1)
    print(f'  长轴 {axis} 分成 {n} 段，每段最高点（屏蔽罩高 / 天线区矮）：')
    prof = []
    for i in range(n):
        m = (coord >= edges[i]) & (coord < edges[i + 1] + (1e-9 if i == n - 1 else 0))
        if not m.any():
            prof.append(None)
            print(f'    段{i:2d} [{edges[i]:7.2f},{edges[i+1]:7.2f}] — 无面')
            continue
        zhi = pts[m][:, 2].max()
        prof.append(zhi)
        bar = '#' * int(max(0, zhi - z0) * 6)
        print(f'    段{i:2d} [{edges[i]:7.2f},{edges[i+1]:7.2f}] zmax={zhi:6.2f} {bar}')

    valid = [(i, v) for i, v in enumerate(prof) if v is not None]
    zmax = max(v for _, v in valid)
    zmin = min(v for _, v in valid)
    # 矮的一端 = 天线
    low_idx = [i for i, v in valid if v < zmin + (zmax - zmin) * 0.35]
    if low_idx:
        mid_low = np.mean([(edges[i] + edges[i + 1]) / 2 for i in low_idx])
        # 哪一头更近
        antenna_side = f'+{axis}' if abs(mid_low - hi) < abs(mid_low - lo) else f'-{axis}'
        print(f'  ★ 矮区（天线）在 {axis}≈{mid_low:.2f}  → 天线朝 {antenna_side}')
        # 该侧离板边多远
        if antenna_side == f'+{axis}':
            dist = (W - hi) if axis == 'X' else (-hi)
        else:
            dist = lo if axis == 'X' else (H + lo)
        print(f'  ★ 天线端到最近板边距离 {dist:.2f} mm')
        if dist > 3.0:
            print(f'  ⚠ 天线端离板边 {dist:.2f} mm —— 金属/铜层会挡信号，天线应尽量贴板边')
    else:
        print('  高度剖面没有明显矮区，无法判定天线端')


if __name__ == '__main__':
    main()
