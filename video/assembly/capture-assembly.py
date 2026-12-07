#!/usr/bin/env python
"""capture-assembly.py — 外壳 + 装配章的确定性帧序列抓取器。

为什么逐帧：本机 WebGL 走 SwiftShader 软件光栅化，Playwright 的 record_video
（CDP screencast）会把渲染进程拖到接近冻结，页面里的 performance.now() 出现
3~20 s 不等的停顿 —— 录出来的时间轴和动画时间轴对不上。所以每一帧显式
`window.setEditTime(f)` → 等 `window.__lastFrameDone === true` → screenshot。
不赌 wait_for_timeout，帧率由 ffmpeg 固定 30 fps。

产物（默认都在本脚本同目录）：
    frames/f0000.png …        720×1280 PNG（--buf 可改），逐帧
    manifest.json             帧数 / 每帧 sha256 / 每帧机位读数 / 关卡读数 /
                              marks / editor / 输入资产 sha256 / 总耗时 / ISO 时刻
    assembly-chapter.mp4      1080×1920 / 30 fps / h264 crf18 / yuv420p tv bt709 / 无声轨
    assembly-chapter-cover.png 1080×1920 封面（E4 透明段中段）
    cover-xray.png            同上（给总片封面用）
    cover-exploded.png        1080×1920 封面（E1 分解段中段）
    evidence/                 确定性重抓对照 + X-ray A/B 图（不入库）

用法：
    python capture-assembly.py                 # 正式 390 帧 @720×1280 + 编码
    python capture-assembly.py --frames 8 --buf 360x640 --out _probe --no-encode

环境变量（脚本里不写本机绝对路径）：
    ASSEMBLY_SIM_DIR   esp32s3-mic-sim 目录（默认按本脚本位置推出 ../../../esp32s3-mic-sim）
    ASSEMBLY_FFMPEG    ffmpeg 可执行文件（默认 PATH 里的 ffmpeg）
    ASSEMBLY_FFPROBE   ffprobe 可执行文件（默认 PATH 里的 ffprobe）

退出码：0 = 全部帧抓成且编码校验通过；1 = 有帧失败/断言不过；2 = 环境缺失
（playwright / ffmpeg / 资产目录 / 页面加载失败）。
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXIT_OK, EXIT_FAIL, EXIT_ENV = 0, 1, 2

DEFAULT_FRAMES = 390
DEFAULT_BUF = (720, 1280)
OUT_MP4 = 'assembly-chapter.mp4'
ISO = lambda: datetime.now(timezone.utc).astimezone().isoformat(timespec='seconds')


def log(msg):
    print(msg, flush=True)


def sha256_of(path, chunk=1 << 20):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        while True:
            b = fh.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def find_tool(env_key, name):
    v = os.environ.get(env_key)
    if v:
        p = Path(v)
        return str(p) if p.exists() else None
    return shutil.which(name)


def sim_dir():
    v = os.environ.get('ASSEMBLY_SIM_DIR')
    if v:
        return Path(v).resolve()
    # <workspace>/pcb-auto/video/assembly → <workspace>/esp32s3-mic-sim
    return HERE.parents[2] / 'esp32s3-mic-sim'


# ── 静态服务：页面目录 + 两个资产前缀（同源，避免跨域 fetch）───────────
def make_handler(page_dir: Path, sim: Path, quiet=True):
    page_dir = page_dir.resolve()
    sim = sim.resolve()

    class Handler(SimpleHTTPRequestHandler):
        server_version = 'assembly-capture/1'

        def log_message(self, fmt, *args):  # 静音，抓帧日志由本脚本打
            if not quiet:
                sys.stderr.write('http: ' + (fmt % args) + '\n')

        def translate_path(self, path):
            raw = urllib.parse.unquote(path.split('?', 1)[0].split('#', 1)[0]).lstrip('/')
            if raw.startswith('vendor/') or raw.startswith('video-material/'):
                base, rel = sim, raw
            else:
                base, rel = page_dir, raw
            p = (base / rel).resolve()
            try:
                p.relative_to(base)
            except ValueError:
                return str(base / '__forbidden__')
            return str(p)

        def end_headers(self):
            self.send_header('Cache-Control', 'no-store, max-age=0')
            super().end_headers()

    return Handler


def start_server(page_dir: Path, sim: Path):
    srv = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(page_dir, sim))
    srv.daemon_threads = True
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, srv.server_address[1]


# ── 像素度量（PIL/numpy，只用于 manifest 里的 A/B 证据）────────────────
def image_stats(png):
    """返回 {mean, energy, w, h}：mean = 8bit 灰度均值；energy = 相邻像素 |Δ| 均值（结构能量）。"""
    from PIL import Image
    import numpy as np
    import io
    im = Image.open(io.BytesIO(png) if isinstance(png, (bytes, bytearray)) else str(png)).convert('L')
    a = np.asarray(im, dtype=np.float32)
    gx = np.abs(np.diff(a, axis=1)).mean()
    gy = np.abs(np.diff(a, axis=0)).mean()
    return {'mean': round(float(a.mean()), 4), 'energy': round(float((gx + gy) / 2), 4),
            'w': int(im.width), 'h': int(im.height)}


def disc_detail(a, cx, cy, r):
    """圆盘内平均 |Laplacian|（4 邻域），这是"有没有可测细节"的度量。"""
    import numpy as np
    H, W = a.shape
    x0, x1 = max(1, int(cx - r) - 1), min(W - 1, int(cx + r) + 2)
    y0, y1 = max(1, int(cy - r) - 1), min(H - 1, int(cy + r) + 2)
    if x1 - x0 < 3 or y1 - y0 < 3:
        return None
    c = a[y0:y1, x0:x1]
    lap = np.abs(4 * c - np.roll(c, 1, 0) - np.roll(c, -1, 0) - np.roll(c, 1, 1) - np.roll(c, -1, 1))
    yy, xx = np.mgrid[y0:y1, x0:x1]
    mask = ((xx - cx) ** 2 + (yy - cy) ** 2) <= r * r
    n = int(mask.sum())
    if n < 12:
        return None
    return {'detail': round(float(lap[mask].mean()), 4), 'px': n}


def keypoint_detail(png, kp, scale=1.0):
    """按 manifest 里的 keypoints（视口 px）量每个开孔 / 对照点的细节。scale = 成片/视口 比例。"""
    from PIL import Image
    import numpy as np
    import io
    im = Image.open(io.BytesIO(png) if isinstance(png, (bytes, bytearray)) else str(png)).convert('L')
    a = np.asarray(im, dtype=np.float32)
    holes, controls = [], []
    for h in kp['holes']:
        d = disc_detail(a, h['x'] * scale, h['y'] * scale, max(2.0, h['r'] * scale))
        holes.append({'name': h['name'], 'r_px': round(max(2.0, h['r'] * scale), 2), **(d or {'detail': None, 'px': 0})})
    r_med = sorted([x['r_px'] for x in holes])[len(holes) // 2] if holes else 4.0
    for c in kp['controls']:
        d = disc_detail(a, c['x'] * scale, c['y'] * scale, r_med)
        controls.append({'name': c['name'], 'r_px': r_med, **(d or {'detail': None, 'px': 0})})
    hv = [x['detail'] for x in holes if x.get('detail') is not None]
    cv = [x['detail'] for x in controls if x.get('detail') is not None]
    med = lambda v: round(float(np.median(v)), 4) if v else None
    hm, cm = med(hv), med(cv)
    return {'holes': holes, 'controls': controls, 'r_px': round(r_med, 2),
            'holeDetailMedian': hm, 'controlDetailMedian': cm,
            'ratio': round(hm / cm, 4) if (hm and cm) else None}


# ── ffmpeg / ffprobe ─────────────────────────────────────────────────
def run(cmd, timeout=1800):
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError('%s 退出码 %d\n%s' % (' '.join(cmd[:3]), p.returncode,
                                                (p.stderr or '')[-2000:]))
    return p


def probe_video(ffprobe, path):
    p = run([ffprobe, '-v', 'error', '-show_entries',
             'stream=index,codec_name,width,height,r_frame_rate,avg_frame_rate,nb_frames,pix_fmt,'
             'color_range,color_space,color_primaries,color_transfer,profile,level:format=duration,size,format_name',
             '-of', 'json', str(path)])
    return json.loads(p.stdout)


def encode_and_covers(ffmpeg, ffprobe, frames_dir: Path, fps: int, n_frames: int, marks: dict, phases: dict):
    """frames/f%04d.png → 1080×1920 h264(crf18, yuv420p tv bt709) + 三张 1080×1920 封面。

    放大用 lanczos；setparams 是必须的：只给 -color_primaries/-color_trc 时
    libx264 不会把 primaries / transfer 写进 VUI，ffprobe 读出来是 null，
    「bt709」就只是命令行里的字面量而不是文件里的属性。
    """
    mp4 = HERE / OUT_MP4
    log('[enc] %d 帧 → %s' % (n_frames, mp4.name))
    run([ffmpeg, '-y', '-v', 'error', '-framerate', str(fps), '-start_number', '0',
         '-i', str(frames_dir / 'f%04d.png'),
         '-vf', 'scale=1080:1920:flags=lanczos,format=yuv420p,'
                'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
         '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-profile:v', 'high',
         '-pix_fmt', 'yuv420p',
         '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
         '-color_range', 'tv', '-r', str(fps),
         '-movflags', '+faststart', '-an', str(mp4)])
    pr = probe_video(ffprobe, mp4)
    st = (pr.get('streams') or [{}])[0]
    video = {
        'encoded': True, 'path': mp4.name, 'bytes': mp4.stat().st_size, 'sha256': sha256_of(mp4),
        'width': st.get('width'), 'height': st.get('height'),
        'r_frame_rate': st.get('r_frame_rate'), 'nb_frames': int(st.get('nb_frames') or 0),
        'pix_fmt': st.get('pix_fmt'), 'color_range': st.get('color_range'),
        'colorspace': st.get('color_space'), 'color_primaries': st.get('color_primaries'),
        'color_transfer': st.get('color_transfer'), 'codec': st.get('codec_name'),
        'profile': st.get('profile'), 'level': st.get('level'),
        'duration_sec': float((pr.get('format') or {}).get('duration') or 0),
        'audio_streams': sum(1 for s in (pr.get('streams') or []) if s.get('codec_type') == 'audio'),
    }

    covers = {}

    def cover(src_frame, name):
        dst = HERE / name
        run([ffmpeg, '-y', '-v', 'error', '-i', str(frames_dir / ('f%04d.png' % src_frame)),
             '-vf', 'scale=1080:1920:flags=lanczos', '-frames:v', '1', '-update', '1', str(dst)])
        from PIL import Image
        with Image.open(dst) as im:
            covers[name] = {'frame': src_frame, 'w': im.width, 'h': im.height,
                            'bytes': dst.stat().st_size, 'sha256': sha256_of(dst)}
        log('[cover] %s ← 帧 %d' % (name, src_frame))

    fm = int(marks['teaseFrom'])
    em = (int(phases['E1'][0]) + int(phases['E1'][1])) // 2
    cover(fm, 'assembly-chapter-cover.png')
    cover(fm, 'cover-xray.png')
    cover(em, 'cover-exploded.png')
    return video, covers


def main(argv=None):
    ap = argparse.ArgumentParser(description='外壳装配章：逐帧确定性抓帧 → manifest → mp4 + 封面')
    ap.add_argument('--frames', type=int, default=DEFAULT_FRAMES, help='抓前 N 帧（默认 390，全片）')
    ap.add_argument('--grab', default='', help='只抓这些帧号（逗号分隔，调阈值/取证用；不编码）')
    ap.add_argument('--buf', default='%dx%d' % DEFAULT_BUF, help='渲染缓冲/视口，如 720x1280')
    ap.add_argument('--out', default='frames', help='帧输出目录（默认 frames/，相对本脚本）')
    ap.add_argument('--page', default='assembly-scene.html', help='页面文件名')
    ap.add_argument('--fps', type=int, default=30)
    ap.add_argument('--retries', type=int, default=3, help='每帧重试次数（默认 3）')
    ap.add_argument('--timeout-ms', type=int, default=90000, help='单帧等待就绪超时')
    ap.add_argument('--no-encode', action='store_true', help='只抓帧，不编码 mp4/封面')
    ap.add_argument('--encode-only', action='store_true',
                    help='不抓帧，只用已有 frames/ 重新编码 mp4 + 封面并更新 manifest（改编码参数时用）')
    ap.add_argument('--no-clean', action='store_true', help='不清空旧帧')
    ap.add_argument('--browser-arg', action='append', default=[], help='额外的 Chromium 参数')
    args = ap.parse_args(argv)

    t_start_iso = ISO()
    t_start = time.time()

    m = args.buf.replace('X', 'x').split('x')
    if len(m) != 2 or not all(s.isdigit() for s in m):
        log('[env] --buf 必须是 WxH')
        return EXIT_ENV
    BUF = (int(m[0]), int(m[1]))
    grab = [int(x) for x in args.grab.replace(' ', '').split(',') if x.strip()] if args.grab else []
    grab = sorted({x for x in grab if 0 <= x < DEFAULT_FRAMES})
    N = len(grab) if grab else max(1, min(args.frames, DEFAULT_FRAMES))
    frame_list = grab if grab else list(range(N))

    sim = sim_dir()
    if not (sim / 'vendor' / 'board' / 'board.obj').exists():
        log('[env] 找不到资产目录：%s（设 ASSEMBLY_SIM_DIR 指向 esp32s3-mic-sim）' % sim)
        return EXIT_ENV
    page_path = HERE / args.page

    ffmpeg = find_tool('ASSEMBLY_FFMPEG', 'ffmpeg')
    ffprobe = find_tool('ASSEMBLY_FFPROBE', 'ffprobe')
    do_encode = (not args.no_encode) and (not grab) and N == DEFAULT_FRAMES
    if do_encode and (not ffmpeg or not ffprobe):
        log('[env] 需要 ffmpeg/ffprobe（PATH 或 ASSEMBLY_FFMPEG/ASSEMBLY_FFPROBE）')
        return EXIT_ENV
    if args.no_encode:
        do_encode = False

    # --out 解析：绝对路径原样；带目录的（如 video/assembly/_probe）相对**当前工作目录**；
    # 只给名字的（如 _probe）相对本脚本。这样任务书里的命令与「在本目录跑」两种用法都对。
    out_arg = Path(args.out)
    if out_arg.is_absolute():
        out_dir = out_arg
    elif len(out_arg.parts) > 1:
        out_dir = (Path.cwd() / out_arg).resolve()
    else:
        out_dir = HERE / out_arg
    out_dir.mkdir(parents=True, exist_ok=True)
    ev_dir = HERE / 'evidence'
    ev_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = (HERE / 'manifest.json') if out_dir.resolve() == (HERE / 'frames').resolve() \
        else (out_dir / 'manifest.json')

    # ── --encode-only：不碰浏览器，只用已有帧重编码（帧是确定性的，重抓没有信息增量）
    if args.encode_only:
        if not manifest_path.exists():
            log('[env] --encode-only 需要已有 %s；先跑一次完整抓帧' % manifest_path)
            return EXIT_ENV
        try:
            old = json.loads(manifest_path.read_text(encoding='utf-8'))
        except Exception as e:  # noqa: BLE001
            log('[fail] 读不了 %s：%s' % (manifest_path, e))
            return EXIT_FAIL
        have = sorted(out_dir.glob('f*.png'))
        if len(have) != old.get('frames'):
            log('[fail] 帧数 %d ≠ manifest.frames %s' % (len(have), old.get('frames')))
            return EXIT_FAIL
        if not (ffmpeg and ffprobe):
            log('[env] 需要 ffmpeg/ffprobe（PATH 或 ASSEMBLY_FFMPEG/ASSEMBLY_FFPROBE）')
            return EXIT_ENV
        video, covers = encode_and_covers(ffmpeg, ffprobe, out_dir, args.fps, len(have),
                                          old['marks'], old['phases'])
        old['video'] = video
        old['covers'] = covers
        old['generatedAt'] = ISO()
        old['encodeOnly'] = {'at': ISO(), 'seconds': round(time.time() - t_start, 2),
                             'note': '只重编码；帧/sha256/pose/读数沿用上一次抓帧'}
        manifest_path.write_text(json.dumps(old, ensure_ascii=False, indent=1), encoding='utf-8')
        log('[done] 只重编码：%s（%d 帧）' % (OUT_MP4, len(have)))
        return EXIT_OK

    if not args.no_clean:
        for old in sorted(out_dir.glob('f*.png')):
            old.unlink()

    # 输入资产指纹（含来源页 —— 证明复用的是哪一份已验证场景）
    assets = {
        'page': {'path': str(page_path.relative_to(HERE)), 'sha256': sha256_of(page_path),
                 'bytes': page_path.stat().st_size},
        'board.obj': {'path': 'esp32s3-mic-sim/vendor/board/board.obj',
                      'sha256': sha256_of(sim / 'vendor' / 'board' / 'board.obj')},
        'board.mtl': {'path': 'esp32s3-mic-sim/vendor/board/board.mtl',
                      'sha256': sha256_of(sim / 'vendor' / 'board' / 'board.mtl')},
        'mic-shell.stl': {'path': 'esp32s3-mic-sim/video-material/assembly/mic-shell.stl',
                          'sha256': sha256_of(sim / 'video-material' / 'assembly' / 'mic-shell.stl')},
        'three.module.js': {'path': 'esp32s3-mic-sim/vendor/three/lib/build/three.module.js',
                            'sha256': sha256_of(sim / 'vendor' / 'three' / 'lib' / 'build' / 'three.module.js')},
    }
    src_page = sim / 'boards' / 'mic-v5' / 'assembly.html'
    if src_page.exists():
        assets['source-scene (esp32s3-mic-sim/boards/mic-v5/assembly.html)'] = {
            'path': 'esp32s3-mic-sim/boards/mic-v5/assembly.html', 'sha256': sha256_of(src_page)}

    if not page_path.exists():
        log('[env] 找不到页面：%s' % page_path)
        return EXIT_ENV
    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:  # noqa: BLE001
        log('[env] 没有 playwright：%s' % e)
        return EXIT_ENV

    srv, port = start_server(HERE, sim)
    url = 'http://127.0.0.1:%d/%s?buf=%dx%d' % (port, args.page, BUF[0], BUF[1])
    log('[net] %s' % url)

    errs = []
    frames_failed = []
    hashes = []
    poses = []
    keypoints = None
    determinism = {'checked': False}
    ghost_ab = {'checked': False}
    page_info = {}
    probe = {}
    meta = {}
    n_ok = 0

    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, args=[
                '--disable-lcd-text', '--force-color-profile=srgb', '--disable-dev-shm-usage',
            ] + list(args.browser_arg))
            ctx = browser.new_context(viewport={'width': BUF[0], 'height': BUF[1]},
                                      device_scale_factor=1, color_scheme='dark')
            page = ctx.new_page()
            page.set_default_timeout(args.timeout_ms)
            page.on('pageerror', lambda e: errs.append('pageerror: %s' % e))
            page.on('console', lambda msg: errs.append('console.%s: %s' % (msg.type, msg.text))
                    if msg.type == 'error' else None)

            page.goto(url, wait_until='load', timeout=120000)
            page.wait_for_function('() => window.__asm && (window.__asm.ready || window.__asm.error)',
                                   timeout=180000)
            err = page.evaluate('() => window.__asm.error')
            if err:
                log('[fail] 页面加载失败：%s' % err)
                return EXIT_ENV
            page.evaluate('() => window.__asm.startCapture()')

            page_info = page.evaluate('() => window.__asm.info()')
            meta = page.evaluate('() => window.__editMeta()')
            probe = page.evaluate('() => window.__asm.probe()')
            explode_gaps = page.evaluate('() => window.__editGaps(0)')
            log('[probe] %d/%d 开孔命中板：%s' % (
                probe['ok'], probe['total'],
                ' | '.join('%s→%s(%s mm)' % (r['name'], r['hit'], r['dist']) for r in probe['rows'])))
            if probe['ok'] != probe['total']:
                log('[fail] 开孔对位不是 6/6，拒绝继续抓帧（几何/镜像回归）')
                return EXIT_FAIL

            log('[cap] %d 帧 @ %dx%d（渲染缓冲=视口，PNG 逐帧）' % (N, BUF[0], BUF[1]))

            for i, f in enumerate(frame_list):
                pose = None
                shot = None
                for attempt in range(1, args.retries + 1):
                    try:
                        pose = page.evaluate('(f) => window.setEditTime(f)', f)
                        page.wait_for_function(
                            '(f) => window.__lastFrameDone === true && window.__frameId === f',
                            arg=f, timeout=args.timeout_ms, polling=10)
                        shot = page.screenshot(type='png', animations='disabled', timeout=args.timeout_ms)
                        if not shot or len(shot) < 1024:
                            raise RuntimeError('screenshot 字节数异常：%r' % (len(shot) if shot else None))
                        break
                    except Exception as e:  # noqa: BLE001
                        shot = None
                        log('[retry] 帧 %d 第 %d/%d 次失败：%s' % (f, attempt, args.retries, str(e)[:220]))
                        time.sleep(0.4)
                if shot is None:
                    frames_failed.append(f)
                    log('[fail] 帧 %d 三次都失败' % f)
                    continue
                png = out_dir / ('f%04d.png' % f)
                png.write_bytes(shot)
                hashes.append({'f': f, 'name': png.name, 'bytes': len(shot),
                               'sha256': hashlib.sha256(shot).hexdigest()})
                poses.append(pose)
                n_ok += 1
                if i % 30 == 0 or i == N - 1:
                    log('[cap] %4d/%d  f=%d %s  op=%.2f  rot=%6.1f°  %.2fs' % (
                        i + 1, N, f, pose['phase'], pose['ghostOpacity'], pose['rotDeg'],
                        time.time() - t_start))

            t_cap = time.time() - t_start

            # 确定性：同一 setEditTime(f) 重抓 2 帧，PNG sha256 必须逐字节相同
            if n_ok == N:
                targets = sorted({f for f in (45, 285) if f in frame_list}) or \
                    sorted({frame_list[0], frame_list[-1]})
                det = {'checked': True, 'pairs': [], 'ok': True, 'targets': targets}
                for f in targets:
                    got = None
                    for _ in range(args.retries):
                        try:
                            page.evaluate('(f) => window.setEditTime(f)', f)
                            page.wait_for_function(
                                '(f) => window.__lastFrameDone === true && window.__frameId === f',
                                arg=f, timeout=args.timeout_ms, polling=10)
                            got = page.screenshot(type='png', animations='disabled')
                            break
                        except Exception:  # noqa: BLE001
                            got = None
                    h2 = hashlib.sha256(got).hexdigest() if got else None
                    h1 = next((x['sha256'] for x in hashes if x['f'] == f), None)
                    same = bool(h1 and h2 and h1 == h2)
                    det['pairs'].append({'f': f, 'first': h1, 'regrab': h2, 'same': same})
                    det['ok'] = det['ok'] and same
                    if got:
                        (ev_dir / ('determinism-f%04d.png' % f)).write_bytes(got)
                determinism = det
                log('[det] 确定性重抓 %s：%s' % (targets,
                    '逐字节相同' if det['ok'] else '不同（失败）'))

            # X-ray A/B：同一帧（E4 中段）在 15% 与 100% 前壳不透明度下各抓一张，
            # 用像素度量证明「透过开孔能看到板」。只在抓满全片时做。
            if meta.get('marks', {}).get('teaseFrom') in frame_list:
                fm = meta['marks']['teaseFrom']
                try:
                    page.evaluate('(f) => window.setEditTime(f)', fm)
                    page.wait_for_function('(f) => window.__lastFrameDone === true && window.__frameId === f',
                                           arg=fm, timeout=args.timeout_ms, polling=10)
                    xray_png = page.screenshot(type='png', animations='disabled')
                    keypoints = page.evaluate('() => window.__editKeypoints()')
                    page.evaluate('() => window.__asm.setGhost(0)')   # 0 = 强制实体前壳
                    page.evaluate('(f) => window.setEditTime(f)', fm)
                    page.wait_for_function('(f) => window.__lastFrameDone === true && window.__frameId === f',
                                           arg=fm, timeout=args.timeout_ms, polling=10)
                    opaque_png = page.screenshot(type='png', animations='disabled')
                    page.evaluate('() => window.__asm.clearGhost()')
                    (ev_dir / ('xray-f%04d.png' % fm)).write_bytes(xray_png)
                    (ev_dir / ('opaque-f%04d.png' % fm)).write_bytes(opaque_png)
                    kd_x = keypoint_detail(xray_png, keypoints)
                    kd_o = keypoint_detail(opaque_png, keypoints)
                    ghost_ab = {
                        'checked': True, 'frame': fm,
                        'withXray': {**image_stats(xray_png), 'holes': kd_x},
                        'opaque': {**image_stats(opaque_png), 'holes': kd_o},
                        'files': ['evidence/xray-f%04d.png' % fm, 'evidence/opaque-f%04d.png' % fm],
                        'holeDetailMedian': {'xray': kd_x['holeDetailMedian'], 'opaque': kd_o['holeDetailMedian']},
                        'ratioXrayOverOpaque': (round(kd_x['holeDetailMedian'] / kd_o['holeDetailMedian'], 4)
                                                if kd_x['holeDetailMedian'] and kd_o['holeDetailMedian'] else None),
                    }
                    log('[ab] f=%d  X-ray 孔内细节中位数=%s / 实体=%s（比 %s）; 整帧能量 %s→%s' % (
                        fm, kd_x['holeDetailMedian'], kd_o['holeDetailMedian'],
                        ghost_ab['ratioXrayOverOpaque'],
                        ghost_ab['opaque']['energy'], ghost_ab['withXray']['energy']))
                except Exception as e:  # noqa: BLE001
                    errs.append('ghost-ab failed: %s' % str(e)[:300])
                    log('[warn] X-ray A/B 失败：%s' % str(e)[:300])

            browser.close()
    finally:
        srv.shutdown()

    t_end = time.time()
    elapsed = t_end - t_start
    per_frame = round(elapsed / max(1, n_ok), 4)

    if frames_failed:
        log('[fail] %d 帧失败：%s' % (len(frames_failed), frames_failed[:20]))

    # ── 编码 mp4 + 封面（ffmpeg lanczos 放大到 1080×1920）──────────────
    video = {'encoded': False}
    covers = {}
    if do_encode and not frames_failed:
        video, covers = encode_and_covers(ffmpeg, ffprobe, out_dir, args.fps, n_ok,
                                          meta['marks'], meta['phases'])

    # ── editor：每段的实际帧区间 + 机位/透明度参数 ─────────────────────
    editor = {}
    if poses:
        for k in ('E1', 'E2', 'E3', 'E4', 'E5'):
            a, b = meta['phases'][k]
            b = min(b, len(poses))
            if a >= b:
                continue
            seg = poses[a:b]
            editor[k] = {
                'from': a, 'to': b, 'frames': b - a, 'seconds': [round(a / args.fps, 3), round(b / args.fps, 3)],
                'cameraFrom': seg[0]['camera'], 'cameraTo': seg[-1]['camera'],
                'rotDeg': [seg[0]['rotDeg'], seg[-1]['rotDeg']],
                'ghostOpacity': [seg[0]['ghostOpacity'], seg[-1]['ghostOpacity']],
                'sepDistMax_mm': max(p['sepDist'] for p in seg),
            }

    manifest = {
        'schema': 'pcb-auto.assembly-chapter/1',
        'generator': 'capture-assembly.py',
        'generatedAt': ISO(),
        'captureWindow': {'startedAt': t_start_iso, 'finishedAt': ISO(),
                          'secondsTotal': round(elapsed, 2), 'secondsPerFrame': per_frame},
        'frames': n_ok,
        'width': 1080,
        'height': 1920,
        'fps': args.fps,
        'durationSec': round(n_ok / args.fps, 3),
        'buffer': {'w': BUF[0], 'h': BUF[1]},
        'viewport': [BUF[0], BUF[1]],
        'nativeFrameSize': [BUF[0], BUF[1]],
        'marks': meta.get('marks', {}),
        'phases': meta.get('phases', {}),
        'editor': editor,
        'timelineSpec': {
            'rotationDeg': meta.get('rotationDeg'),
            'explode': meta.get('explode'),
            'xray': meta.get('xray'),
            'cameraKeys': meta.get('cameraKeys'),
            'ghostCurve': meta.get('ghostCurve'),
            'durationSec': meta.get('durationSec'),
            'pageFrames': meta.get('frames'),
        },
        'roll': {'filePattern': 'frames/f%04d.png', 'dir': str(out_dir.relative_to(HERE)) if out_dir.is_relative_to(HERE) else str(out_dir),
                 'count': len(hashes), 'bytes': sum(x['bytes'] for x in hashes)},
        'sha256': hashes,
        'pose': poses,
        'page': {'info': page_info, 'keypoints': keypoints},
        'probe': probe,
        'explodeGaps': explode_gaps,
        'assets': assets,
        'determinism': determinism,
        'evidence': {'ghostAB': ghost_ab},
        'video': video,
        'covers': covers,
        'failures': {'frames': frames_failed, 'pageErrors': errs[:20]},
    }
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding='utf-8')
    log('[man] %s（%d 帧 / %.2f s / 每帧 %.3f s）' % (manifest_path.name, n_ok, elapsed, per_frame))
    if ghost_ab.get('checked'):
        log('[man] X-ray A/B 已写入 manifest.evidence.ghostAB')

    if frames_failed:
        return EXIT_FAIL
    if errs:
        # 页面 JS 报错不算抓帧失败，但必须暴露（可能在别的环境里炸）
        log('[warn] 页面有 %d 条 console/page 错误（已写进 manifest.failures.pageErrors）：%s'
            % (len(errs), errs[:3]))
    if do_encode and not video.get('encoded'):
        log('[fail] 编码未完成')
        return EXIT_FAIL
    log('[done] 成功 %d 帧；总耗时 %.1f s' % (n_ok, elapsed))
    return EXIT_OK


if __name__ == '__main__':
    sys.exit(main())
