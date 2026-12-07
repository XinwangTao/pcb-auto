"""从 EDA 导出的 OBJ 里分离出 USB1 的几何，量出它相对板框的真实位置和朝向。

为什么需要：判断「USB 方向反了没有」不能靠看图。需要知道：
  1. 连接器实体在板上的包围盒
  2. 它朝哪一边伸出（出线面在哪一头）
  3. 那一头离板边多远 / 是否已经出框

做法：OBJ 坐标就是 PCB 坐标（x 同向、y 取负、z 是高度）。
    先找 USB1 附近的连通几何簇，再按「从 PnP 中点出发各方向的延伸量」定方向。

用法: python usb-orient.py <board.obj> <pnp.csv> <boardW> <boardH> <des>
"""
import csv
import io
import sys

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
    return np.asarray(vs), np.asarray(faces), fmat


def main():
    obj_path, pnp_path = sys.argv[1], sys.argv[2]
    W, H = float(sys.argv[3]), float(sys.argv[4])
    des = sys.argv[5] if len(sys.argv) > 5 else 'USB1'

    rows = list(csv.DictReader(io.open(pnp_path, encoding='utf-8-sig')))
    row = next((r for r in rows if r['Designator'].strip() == des), None)
    if row is None:
        print(f'  {des} 不在 PnP 里')
        return
    ux, uy = float(row['Mid X']), float(row['Mid Y'])
    rot = row['Rotation']

    V, F, _ = load_obj(obj_path)
    tri = V[F]
    cen = tri.mean(axis=1)

    # 取 USB1 周围 7mm 内的三角形（连接器本体 + 少量邻近件）
    near = (np.abs(cen[:, 0] - ux) < 7.0) & (np.abs(cen[:, 1] - uy) < 7.0) & (cen[:, 2] > -2.2)
    if not near.any():
        print(f'  {des} 附近没有几何（坐标可能不在同一坐标系）')
        return
    sub = tri[near]
    pts = sub.reshape(-1, 3)

    x0, x1 = pts[:, 0].min(), pts[:, 0].max()
    y0, y1 = pts[:, 0].min(), pts[:, 0].max()
    y0, y1 = pts[:, 1].min(), pts[:, 1].max()
    z0, z1 = pts[:, 2].min(), pts[:, 2].max()

    print(f'  {des} PnP 中点 ({ux:.3f}, {uy:.3f})  rot={rot}')
    print(f'  该件包围盒 x=[{x0:.2f}, {x1:.2f}] y=[{y0:.2f}, {y1:.2f}] z=[{z0:.2f}, {z1:.2f}]')
    print(f'  尺寸  {(x1-x0):.2f} × {(y1-y0):.2f} × {(z1-z0):.2f} mm')

    out_l = x0          # 向左伸到哪
    out_r = W - x1      # 向右
    out_t = -y1         # 向上（y=0 是板顶）
    out_b = H + y0      # 向下
    print(f'  距板边：左 {out_l:6.2f}  右 {out_r:6.2f}  上 {out_t:6.2f}  下 {out_b:6.2f}')
    if min(out_l, out_r, out_t, out_b) < 0:
        print(f'  ⚠ 该件已越过板框（最近边距为负）')

    # 出线面方向：连接器沿长轴伸出的一端就是接线口那一头。
    # 用「从中点出发的最大延伸」判断（先归一到以 PnP 中点为中心）
    dxp, dxn = x1 - ux, ux - x0
    dyp, dyn = uy - y1, y0 - uy   # y 轴向上为正
    print(f'  相对中点延伸：+X {dxp:.2f}  -X {dxn:.2f}  +Y(上) {dyp:.2f}  -Y(下) {dyn:.2f}')
    dirs = [('+X', dxp), ('-X', dxn), ('+Y', dyp), ('-Y', dyn)]
    big = max(dirs, key=lambda t: t[1])
    print(f'  长轴伸出方向（≈接线口朝向）：{big[0]}  {big[1]:.2f} mm')

    edge = min([('左', out_l), ('右', out_r), ('上', out_t), ('下', out_b)], key=lambda t: t[1])
    print(f'  最近的板边：{edge[0]}（{edge[1]:.2f} mm）')
    m = {'+X': '右', '-X': '左', '+Y': '上', '-Y': '下'}
    verdict = '✓ 一致（口朝最近边）' if m[big[0]] == edge[0] else f'✗ 不一致（口朝{m[big[0]]}，最近边是{edge[0]}）'
    print(f'  判定：{verdict}')


if __name__ == '__main__':
    main()
