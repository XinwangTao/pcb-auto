"""用 PrintWindow 从 SolidWorks 窗口的离屏缓冲抓图 —— 无视任何遮挡。

为什么必须换技术：`ffmpeg -f gdigrab` 抓的是**屏幕像素**，任何盖在上面的窗口都会被录进去。
本轮实测到 SolidWorks 会周期性弹出 `swPM_GhostWindow`（Windows 在窗口"未响应"时画的
幽灵窗口，带深灰底和 "0-30, removed 0)" 之类残留文字），每次约 90 秒、每 ~5 分钟一次，
把图形区挡住 —— 两次重录都栽在这上面。

Windows 的 `PrintWindow(hwnd, hdc, PW_RENDERFULLCONTENT)` 让**窗口自己重绘**到内存 DC，
所以即使被别的窗口盖住，拿到的仍是 SolidWorks 自己的画面。这是抓被遮挡窗口的标准做法。

用法：python capture-printwindow.py <输出目录> <总秒数> [fps]
"""
import ctypes
import ctypes.wintypes as wt
import sys
import threading
import time
from pathlib import Path

import numpy as np
from PIL import Image

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32

PW_RENDERFULLCONTENT = 0x00000002
DIB_RGB_COLORS = 0
SRCCOPY = 0x00CC0020


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wt.DWORD), ("biWidth", wt.LONG), ("biHeight", wt.LONG),
        ("biPlanes", wt.WORD), ("biBitCount", wt.WORD), ("biCompression", wt.DWORD),
        ("biSizeImage", wt.DWORD), ("biXPelsPerMeter", wt.LONG),
        ("biYPelsPerMeter", wt.LONG), ("biClrUsed", wt.DWORD), ("biClrImportant", wt.DWORD),
    ]


class BITMAPINFO(ctypes.Structure):
    _fields_ = [("bmiHeader", BITMAPINFOHEADER), ("bmiColors", wt.DWORD * 3)]


def find_window(title_part: str):
    """按标题子串找顶层窗口。"""
    found = []

    @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def cb(hwnd, _):
        if not user32.IsWindowVisible(hwnd):
            return True
        n = user32.GetWindowTextLengthW(hwnd)
        if n == 0:
            return True
        buf = ctypes.create_unicode_buffer(n + 1)
        user32.GetWindowTextW(hwnd, buf, n + 1)
        if title_part.lower() in buf.value.lower():
            r = wt.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(r))
            found.append((hwnd, buf.value, r.right - r.left, r.bottom - r.top))
        return True

    user32.EnumWindows(cb, 0)
    # 【排除幽灵窗口】SolidWorks 卡住时 Windows 会画一个标题带 "(Not Responding)" 的
    # swPM_GhostWindow。抓它虽然也能拿到画面（Windows 会把底层内容复制过去），
    # 但那是副作用，不该依赖 —— 明确排除，只抓真正的主窗口。
    real = [f for f in found if "not responding" not in f[1].lower()]
    if not real:
        real = found          # 全是幽灵窗口时退回，总比没有强
    real.sort(key=lambda x: x[2] * x[3], reverse=True)
    return real


def grab(hwnd, w, h):
    """PrintWindow 到内存 DIB，返回 (H,W,3) uint8 RGB。"""
    hdc_win = user32.GetWindowDC(hwnd)
    hdc_mem = gdi32.CreateCompatibleDC(hdc_win)
    bmp = gdi32.CreateCompatibleBitmap(hdc_win, w, h)
    gdi32.SelectObject(hdc_mem, bmp)

    bmi = BITMAPINFO()
    bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    bmi.bmiHeader.biWidth = w
    bmi.bmiHeader.biHeight = -h          # 负数 = top-down，省掉翻转
    bmi.bmiHeader.biPlanes = 1
    bmi.bmiHeader.biBitCount = 32
    bmi.bmiHeader.biCompression = 0      # BI_RGB

    ok = user32.PrintWindow(hwnd, hdc_mem, PW_RENDERFULLCONTENT)
    buf = ctypes.create_string_buffer(w * h * 4)
    gdi32.GetDIBits(hdc_mem, bmp, 0, h, buf, ctypes.byref(bmi), DIB_RGB_COLORS)
    arr = np.frombuffer(buf, dtype=np.uint8).reshape(h, w, 4)[:, :, :3].copy()

    gdi32.DeleteObject(bmp)
    gdi32.DeleteDC(hdc_mem)
    user32.ReleaseDC(hwnd, hdc_win)
    return arr, bool(ok)


def grab_with_timeout(hwnd, w, h, timeout=3.0):
    """PrintWindow 在窗口无响应时会无限阻塞，用线程 + 超时兜住。

    返回 (arr|None, ok, timed_out)。
    """
    box = {}

    def work():
        try:
            box["r"] = grab(hwnd, w, h)
        except Exception as e:            # noqa: BLE001
            box["err"] = e

    th = threading.Thread(target=work, daemon=True)
    th.start()
    th.join(timeout)
    if th.is_alive():
        # 线程还卡在 PrintWindow 里 —— 放弃这一帧。daemon 线程会随进程退出被清理。
        return None, False, True
    if "err" in box:
        return None, False, False
    arr, ok = box["r"]
    return arr, ok, False


def main():
    outdir = Path(sys.argv[1] if len(sys.argv) > 1 else "_pwtest")
    seconds = float(sys.argv[2] if len(sys.argv) > 2 else 5)
    fps = float(sys.argv[3] if len(sys.argv) > 3 else 2.0)
    outdir.mkdir(parents=True, exist_ok=True)

    cands = find_window("SOLIDWORKS")
    if not cands:
        print("找不到 SolidWorks 窗口")
        return 1
    for hwnd, title, w, h in cands:
        print(f"  候选: hwnd=0x{hwnd:X}  {w}x{h}  {title[:60]}")
    hwnd, title, w, h = cands[0]
    print(f"选中: 0x{hwnd:X}  {w}x{h}  {title[:60]}")

    n = 0
    fails = 0
    streak = 0
    max_streak = 0
    t0 = time.time()
    interval = 1.0 / fps
    while time.time() - t0 < seconds:
        t = time.time()
        arr, ok, timed_out = grab_with_timeout(hwnd, w, h, timeout=3.0)
        if arr is None:
            fails += 1
            streak += 1
            max_streak = max(max_streak, streak)
            if streak % 5 == 0:
                print(f"  [{time.time()-t0:6.1f}s] 连续失败 {streak} 次"
                      f"（{'PrintWindow 超时' if timed_out else '异常'}）")
            # 连续失败 20 次（约 10 秒）说明窗口真的坏了，退出而不是录一堆重复
            if streak >= 20:
                print(f"  !! 连续 {streak} 次抓帧失败，判定环境异常，提前结束")
                break
            time.sleep(max(0, interval - (time.time() - t)))
            continue
        streak = 0
        mean = float(arr.mean())
        nonblack = float((arr.max(axis=2) > 20).mean() * 100)
        Image.fromarray(arr).save(outdir / f"f{n:05d}.png")
        if n % 20 == 0:
            print(f"  f{n:05d}  t={time.time()-t0:6.1f}s  均值={mean:5.1f}  "
                  f"非黑={nonblack:4.1f}%  失败累计={fails}  耗时={(time.time()-t)*1000:.0f}ms")
        n += 1
        time.sleep(max(0, interval - (time.time() - t)))

    print(f"共 {n} 帧 -> {outdir}")
    print(f"失败 {fails} 次，最长连续失败 {max_streak}")
    if n < 10:
        print("!! 有效帧太少")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
