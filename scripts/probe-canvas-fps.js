// 测「连续抓 EDA 画布」能达到多少帧率 —— 决定「AI 操控 EDA」那段能不能是真运动画面。
//
// 背景：gdigrab 抓桌面时，流水线连续调 API 写图元期间浏览器拿不到合成帧，
// 实测 93~97% 的帧是冻结的（video/public/real/*.mp4）。所以必须换抓法：
// `getCurrentRenderedAreaImage()` 是 EDA **自己把画布渲染成图**，不依赖桌面合成。
// 这里只问一件事：一次 取图+落盘 要多久。
const A = __CLI__.args || {};
const DIR = String(A.outDir || '');
const N = Math.max(4, Math.min(200, Number(A.n) || 30));
const SLEEP = Math.max(0, Number(A.sleepMs) || 0);
const fs = eda.sys_FileSystem;
const ec = eda.dmt_EditorControl;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const out = { dir: DIR, n: N, sleepMs: SLEEP, samples: [], errors: [] };
if (!DIR) return { ok: false, why: 'outDir 为空' };

let okCount = 0;
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const s = Date.now();
  try {
    const img = await ec.getCurrentRenderedAreaImage();
    const tGrab = Date.now() - s;
    if (!img) { out.errors.push({ i, why: 'null image' }); continue; }
    const buf = await img.arrayBuffer();
    const tBuf = Date.now() - s;
    const blob = new Blob([buf], { type: img.type || 'image/png' });
    const name = `f${String(i).padStart(4, '0')}.png`;
    const w = await fs.saveFileToFileSystem(DIR + '/' + name, blob, '');
    const tAll = Date.now() - s;
    if (!w) out.errors.push({ i, why: 'save false' });
    else okCount++;
    out.samples.push({ i, bytes: blob.size, grabMs: tGrab, bufMs: tBuf - tGrab, saveMs: tAll - tBuf, totalMs: tAll });
  } catch (e) {
    out.errors.push({ i, why: String(e && e.message).slice(0, 120) });
  }
  if (SLEEP) await sleep(SLEEP);
}
const wall = Date.now() - t0;
const totals = out.samples.map((s) => s.totalMs).sort((a, b) => a - b);
out.okCount = okCount;
out.wallMs = wall;
out.fps = okCount > 1 ? Number(((okCount - 1) / (wall / 1000)).toFixed(2)) : 0;
out.medianTotalMs = totals.length ? totals[Math.floor(totals.length / 2)] : null;
out.p95TotalMs = totals.length ? totals[Math.min(totals.length - 1, Math.floor(totals.length * 0.95))] : null;
out.distinctBytes = new Set(out.samples.map((s) => s.bytes)).size;
return out;
