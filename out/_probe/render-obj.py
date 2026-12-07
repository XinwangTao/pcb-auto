"""把 EDA 导出的 OBJ 渲染成真实配色的三维图。

为什么不用 forma：forma 的 load() 只把 OBJ 当一块几何，丢掉 30 个材质分组，
出来是一整块灰。而这块板的信息恰恰在分组里 —— PCB 绿油、芯片黑、焊盘金、
排针银。所以这里自己写一个最小光栅化器：

  OBJ 解析 → 按 usemtl 分组 → 从 MTL 取 Kd 漫反射色
  → 相机变换（等轴测/俯视）→ Z-buffer 三角形填充 → Lambert 双光源 → PNG

只依赖 numpy + PIL。17k 面秒级完成。

用法：
  python render-obj.py <board.obj> <out.png> [--view iso|top|hero] [--size 1600]
"""
from __future__ import annotations

import argparse
import math
from pathlib import Path

import numpy as np
from PIL import Image

# ── OBJ / MTL 解析 ─────────────────────────────────────────────────


def parse_mtl(path: Path) -> dict:
    """返回 {材质名: (r,g,b)}，Kd 为 0..1。"""
    mats = {}
    if not path.exists():
        return mats
    cur = None
    for line in path.read_text(encoding='utf-8', errors='replace').splitlines():
        p = line.split()
        if not p:
            continue
        if p[0] == 'newmtl':
            cur = ' '.join(p[1:])
            mats[cur] = (0.75, 0.75, 0.75)
        elif p[0] == 'Kd' and cur and len(p) >= 4:
            try:
                mats[cur] = (float(p[1]), float(p[2]), float(p[3]))
            except ValueError:
                pass
    return mats


def parse_obj(path: Path):
    """返回 (verts Nx3, faces Kx3 int, face_mat K, mats dict)。"""
    vs, faces, fmat = [], [], []
    mats = {}
    cur = None
    for line in path.read_text(encoding='utf-8', errors='replace').splitlines():
        if not line or line[0] == '#':
            continue
        p = line.split()
        t = p[0]
        if t == 'v':
            vs.append((float(p[1]), float(p[2]), float(p[3])))
        elif t == 'usemtl':
            cur = ' '.join(p[1:])
        elif t == 'f':
            idx = []
            for tok in p[1:]:
                # 支持 v / v/vt / v//vn
                head = tok.split('/')[0]
                if not head:
                    continue
                i = int(head)
                idx.append(i - 1 if i > 0 else len(vs) + i)
            # 多边形三角化（扇形）
            for k in range(1, len(idx) - 1):
                faces.append((idx[0], idx[k], idx[k + 1]))
                fmat.append(cur)
    return np.asarray(vs, dtype=np.float64), np.asarray(faces, dtype=np.int64), fmat, mats


# ── 相机 ──────────────────────────────────────────────────────────


def look_at(eye, target, up):
    eye = np.asarray(eye, dtype=np.float64)
    target = np.asarray(target, dtype=np.float64)
    up = np.asarray(up, dtype=np.float64)
    fwd = target - eye
    fwd /= np.linalg.norm(fwd)
    right = np.cross(fwd, up)
    right /= np.linalg.norm(right)
    trueup = np.cross(right, fwd)
    # 视图矩阵：世界 → 相机（相机看向 -z）
    m = np.eye(4)
    m[0, :3] = right
    m[1, :3] = trueup
    m[2, :3] = -fwd
    m[0, 3] = -right @ eye
    m[1, 3] = -trueup @ eye
    m[2, 3] = fwd @ eye
    return m


def make_camera(view, center, radius, W, H):
    """返回视图矩阵。

    注意 'top' 的 up 取 (0,-1,0)：世界 +Y 落在图像**下方**，
    所以图像上方对应 y 更小（更负）的一侧。别把这个方向搞反。
    """
    if view == 'top':
        eye = center + np.array([0.0, 0.0, radius * 3.0])
        up = np.array([0.0, -1.0, 0.0])
    elif view == 'hero':
        d = radius * 2.4
        eye = center + np.array([d * 0.62, -d * 0.72, d * 0.42])
        up = np.array([0.0, 0.0, 1.0])
    elif view in ('front', 'back', 'left', 'right'):
        # 沿轴直视：用来判断「哪一端是开口」。
        # front = 从 -Y 侧看（相机在 y 更负处，朝 +Y 看）
        d = radius * 3.0
        if view == 'front':
            eye = center + np.array([0.0, -d, 0.0])
        elif view == 'back':
            eye = center + np.array([0.0, d, 0.0])
        elif view == 'left':
            eye = center + np.array([-d, 0.0, 0.0])
        else:
            eye = center + np.array([d, 0.0, 0.0])
        up = np.array([0.0, 0.0, 1.0])
    else:  # iso
        d = radius * 2.6
        eye = center + np.array([d * 0.72, -d * 0.72, d * 0.66])
        up = np.array([0.0, 0.0, 1.0])
    return look_at(eye, center, up)


# ── 渲染 ──────────────────────────────────────────────────────────


def render(verts, faces, fmat, mats, view='iso', size=1600, ss=2, tint=None):
    """ss = 超采样倍数（抗锯齿）。tint = 给「板面」材质套的显示色（不改几何）。"""
    W = H = size * ss

    lo = verts.min(axis=0)
    hi = verts.max(axis=0)
    center = (lo + hi) / 2.0
    radius = float(np.linalg.norm(hi - lo)) / 2.0
    if radius <= 0:
        radius = 1.0

    V = make_camera(view, center, radius, W, H)

    # 世界坐标 → 相机坐标（正交投影：相机 x/y 就是屏幕方向）
    vh = np.hstack([verts, np.ones((len(verts), 1))])
    cam = (V @ vh.T).T[:, :3]

    # 自适应取景：先算投影后的 2D 包围盒，再等比缩放到画布内。
    # 第一版用了固定 fov 缩放，结果板子超出画布只剩灰底 —— 别再用「猜一个尺度」。
    margin = 0.045
    xs, ys = cam[:, 0], cam[:, 1]
    cx, cy = (xs.min() + xs.max()) / 2.0, (ys.min() + ys.max()) / 2.0
    ex, ey = (xs.max() - xs.min()) / 2.0, (ys.max() - ys.min()) / 2.0
    ex = max(ex, 1e-9)
    ey = max(ey, 1e-9)
    scale = (1.0 - 2 * margin) * min((W / 2.0) / ex, (H / 2.0) / ey)

    sx = (xs - cx) * scale + W / 2.0
    sy = -(ys - cy) * scale + H / 2.0
    sz = cam[:, 2]

    # 背面剔除用：世界空间面法线
    tri = verts[faces]
    fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    nl = np.linalg.norm(fn, axis=1, keepdims=True)
    nl[nl == 0] = 1.0
    fn = fn / nl

    # 双光源（世界空间，z 朝上）
    L1 = np.array([0.45, -0.35, 0.82]); L1 /= np.linalg.norm(L1)
    L2 = np.array([-0.55, -0.62, 0.55]); L2 /= np.linalg.norm(L2)
    lam1 = np.clip(fn @ L1, 0, 1)
    lam2 = np.clip(fn @ L2, 0, 1)
    # 忠实使用 MTL 的 Kd，只做温和的方向光调制。
    # 教训：上一版为了「好看」把 Kd 提亮 1.55 倍并加饱和，结果把绿油压成纯白 ——
    #       渲染的第一职责是**如实反映文件里的数据**，不是调色。
    shade = 0.80 + 0.34 * lam1 + 0.14 * lam2
    shade = np.clip(shade, 0, 1.25)

    # 每个面的颜色
    base = np.array([mats.get(m, (0.75, 0.75, 0.75)) for m in fmat], dtype=np.float64)
    if base.ndim != 2 or base.shape[0] != len(faces):
        base = np.tile(np.array([0.75, 0.75, 0.75]), (len(faces), 1))

    # 显示配色（可选）：把「板面」材质涂成阻焊绿。
    #
    # 为什么需要：EDA 的 get3DFile 把顶面材质导出成近白（实测 usbc-port 顶面
    # mtl15 = 1.0/1.0/1.0；旧板同样 —— 是导出行为，不是解析错误）。真实 PCB
    # 顶面是阻焊层颜色。此开关只改显示色，不动几何与坐标。
    #
    # 怎么找板面：用 Z 高度直方图。把所有「法线朝上」的三角形按 z 分桶，
    # 面积最大的那一层就是板顶面（板子是块平板，顶面是一整层同高的水平面）。
    # 试错记录：用「总面积最大」→选中底面+侧壁；用「朝上面积最大」→仍选中
    # 含底面的材质（底面法线朝上时 z 更低但面积并入同一材质）。必须按 z 分层。
    if tint:
        from collections import defaultdict
        tri0 = verts[faces]
        cr = np.cross(tri0[:, 1] - tri0[:, 0], tri0[:, 2] - tri0[:, 0])
        ar = 0.5 * np.linalg.norm(cr, axis=1)
        nl0 = np.linalg.norm(cr, axis=1, keepdims=True)
        nl0[nl0 == 0] = 1.0
        up = (cr / nl0)[:, 2] > 0.9
        zc = tri0[:, :, 2].mean(axis=1)
        # 按 0.05mm 分层，找面积最大的一层
        hist = defaultdict(float)
        for i in np.nonzero(up)[0]:
            hist[round(float(zc[i]) / 0.05) * 0.05] += ar[i]
        z_top = max(hist, key=hist.get)
        near = np.abs(zc - z_top) < 0.06
        bymat = defaultdict(float)
        for i in np.nonzero(up & near)[0]:
            bymat[fmat[i]] += ar[i]
        # 关键：板顶同一 z 上**有多层共面材质**（实测 usbc-port 在 z=-0.10 同时有
        # mtl16 橄榄色 1650mm² 和 mtl15 纯白 1569mm²，白的那层盖在上面 →
        # 只涂最大的那个仍露出白顶）。所以把顶层里**每一块面积够大的**都涂绿；
        # 用 100mm² 门槛把丝印文字（小面积）留下，不然字会跟着变绿看不见。
        big = [m for m, a in bymat.items() if a >= 100.0]
        if big:
            idx = np.array([m in big for m in fmat])
            base[idx] = np.array(tint, dtype=np.float64)
            detail = '，'.join(f'{m}({bymat[m]:.0f}mm²)' for m in sorted(big, key=lambda x: -bymat[x]))
            print(f'  显示配色：板顶面 z={z_top:.2f} mm，涂绿 {detail}')

    col = np.clip(base * shade[:, None], 0, 1)
    col8 = (col * 255).astype(np.uint8)

    # Z-buffer 光栅化
    img = np.zeros((H, W, 3), dtype=np.uint8)
    zbuf = np.full((H, W), -np.inf)
    # 背景：深色渐变，给板子留对比
    yy = np.linspace(0.10, 0.20, H)[:, None]
    img[:, :, 0] = np.clip(yy * 255, 0, 255).astype(np.uint8)
    img[:, :, 1] = np.clip(yy * 255 + 3, 0, 255).astype(np.uint8)
    img[:, :, 2] = np.clip(yy * 255 + 9, 0, 255).astype(np.uint8)

    order = np.argsort(-sz[faces].mean(axis=1))   # 远→近，减少 overdraw 冲突
    for fi in order:
        i0, i1, i2 = faces[fi]
        x0, y0, z0 = sx[i0], sy[i0], sz[i0]
        x1, y1, z1 = sx[i1], sy[i1], sz[i1]
        x2, y2, z2 = sx[i2], sy[i2], sz[i2]

        minx = max(int(math.floor(min(x0, x1, x2))), 0)
        maxx = min(int(math.ceil(max(x0, x1, x2))), W - 1)
        miny = max(int(math.floor(min(y0, y1, y2))), 0)
        maxy = min(int(math.ceil(max(y0, y1, y2))), H - 1)
        if minx > maxx or miny > maxy:
            continue

        den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(den) < 1e-12:
            continue

        ys, xs = np.mgrid[miny:maxy + 1, minx:maxx + 1]
        w0 = ((y1 - y2) * (xs - x2) + (x2 - x1) * (ys - y2)) / den
        w1 = ((y2 - y0) * (xs - x2) + (x0 - x2) * (ys - y2)) / den
        w2 = 1.0 - w0 - w1
        mask = (w0 >= -1e-9) & (w1 >= -1e-9) & (w2 >= -1e-9)
        if not mask.any():
            continue

        zz = w0 * z0 + w1 * z1 + w2 * z2
        sub = zbuf[miny:maxy + 1, minx:maxx + 1]
        # 相机朝 -z 看，所以 z 越大越近。第一版写成 zz < sub 时画出来的是最远的面。
        better = mask & (zz > sub)
        if not better.any():
            continue
        sub[better] = zz[better]
        img[miny:maxy + 1, minx:maxx + 1][better] = col8[fi]

    out = Image.fromarray(img, 'RGB')
    if ss > 1:
        out = out.resize((size, size), Image.LANCZOS)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('obj')
    ap.add_argument('out')
    ap.add_argument('--view', default='iso',
                    choices=['iso', 'top', 'hero', 'front', 'back', 'left', 'right'])
    ap.add_argument('--size', type=int, default=1600)
    ap.add_argument('--ss', type=int, default=2)
    ap.add_argument('--pcb-green', action='store_true',
                    help='把板面材质显示成阻焊绿（只改显示色，不动几何）')
    a = ap.parse_args()

    obj = Path(a.obj)
    mtl = obj.with_suffix('.mtl')
    mats = parse_mtl(mtl)
    verts, faces, fmat, _ = parse_obj(obj)
    print(f'  {obj.name}: {len(verts):,} 顶点 / {len(faces):,} 三角形 / {len(set(fmat))} 组材质')
    lo, hi = verts.min(axis=0), verts.max(axis=0)
    print(f'  包围盒 {hi[0]-lo[0]:.2f} × {hi[1]-lo[1]:.2f} × {hi[2]-lo[2]:.2f} mm')

    tint = (0.06, 0.28, 0.17) if a.pcb_green else None
    im = render(verts, faces, fmat, mats, view=a.view, size=a.size, ss=a.ss, tint=tint)
    im.save(a.out)
    print(f'  OK {a.out} {im.width}x{im.height}')


if __name__ == '__main__':
    main()
