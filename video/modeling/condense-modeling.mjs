/**
 * condense-modeling.mjs —— 把「SolidWorks 真实建模录屏」剪成一段**连续动的视频**。
 *
 * 为什么不直接用逐特征静帧：一帧一张图就是 PPT，用户明确说「要动起来，要视频流」。
 * 也不直接把 1500 s 录屏丢进来：实测 95% 的时间画面是静止的（median diff = 0，
 * 6000 帧里只有 72 s 有动作），那就是 25 分钟的等待。
 *
 * 做法（全部可复算）：
 *   1. 以 4 fps / 400×250 灰度解码整段，算相邻帧平均差 → 每秒活动度
 *   2. 合并间隔 ≤ gap 秒的活跃秒 → 连续操作段；实测会暴露两三个几十秒的连续段
 *   3. 在每个连续段里切 3.5 s 窗口，按活动度打分，按时间顺序贪心选互不重叠的 N 个
 *   4. 每个窗口 `setpts=PTS/SPEED` 加速、缩到 1440 宽、30 fps，再 concat 成一条
 *
 * 倍速不再写死在文案里：片子里写的 `N× ENCODED` 来自本文件 `segments[].speed`，
 * 而 speed 是**从真正传给 ffmpeg 的 setpts 滤镜串里解析出来的**（不是第二份字面量）。
 * 每个窗口的源起止秒也进数据（时间跳跃在数据里可见，不是暗剪）。
 *
 * 产出：
 *   video/public/showcase/modeling-real.mp4    连续视频（默认 2× 速，约 14 s）
 *   video/public/showcase/modeling-video.json  每段在源里的起止秒 + 倍速 + 输出帧区间
 *
 * 章节总帧数（建模章在总片里占多少帧）由组件协议决定，本脚本**不 import 组件**，
 * 用 `--chapter-frames <n>` 传入；缺省时按 STEP_HOLD/LIVE_HOLD/ORBIT_PER_IMG 的算式自校验。
 *
 * 用法：node video/modeling/condense-modeling.mjs [--speed 2] [--seconds 14]
 *       [--chapter-frames 324] [--check]
 * 退出码：0 成功 / 1 数据不合法 / 2 环境或输入缺失
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..');
const REPO = path.resolve(VIDEO, '..');
const WORKSPACE = path.resolve(REPO, '..');

const SRC = path.join(WORKSPACE, 'sw-ai-modeling', 'out', 'shell-video', 'modeling-v2.mp4');
const OUTDIR = path.join(VIDEO, 'public', 'showcase');
const OUTFILE = path.join(OUTDIR, 'modeling-real.mp4');
const MANIFEST = path.join(OUTDIR, 'modeling-video.json');
const ISO_MANIFEST = path.join(OUTDIR, 'modeling.json');
const CACHE = path.join(HERE, '.cache', 'activity.json');
const TMP = path.join(HERE, '.cache', 'windows');

// 组件帧表协议（reel/src/lib/modelingTimeline.js 的常量）。本脚本不 import 组件，
// 所以这里**从 modeling.json 的 plan 现算**，只把 LIVE_HOLD / ORBIT_PER_IMG 留成常数。
// 为什么不再写死 STEP_HOLD：2026-11-30 建模素材做了视觉去重（36 张里 29 张是重复渲染），
// plan 里只剩 7 个不同特征、每项 hold=18，章长 324；再写死一个「6」就会自校验出一份
// 与组件不一致的协议数字（旧值 354），而广播出去的是错的。
const LIVE_HOLD = 45;
const ORBIT_PER_IMG = 2;
const LIVE_INSERTS = 2;
const FALLBACK_STEPS = 36;
const FALLBACK_ORBITS = 24;
const FALLBACK_STEP_HOLD = 18;

const argv = process.argv.slice(2);
const argOf = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : def;
};
const SPEED = argOf('speed', 2);
const TARGET_SEC = argOf('seconds', 14);
const CHAPTER_FRAMES_ARG = argOf('chapter-frames', null);
const CHECK = argv.includes('--check');

const log = (...a) => console.log('[modeling-video]', ...a);
const warn = (...a) => console.warn('[modeling-video]', ...a);
const fail = (code, msg) => {
  console.error(`[modeling-video] ${msg}`);
  process.exit(code);
};
const ffmpeg = process.env.REEL_FFMPEG || 'ffmpeg';
const ffprobe = process.env.REEL_FFPROBE || 'ffprobe';
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/** 从真正传给 ffmpeg 的滤镜串里读编码倍速（报错就退 1，不许再写一份字面量）。 */
const speedFromFilter = (filter) => {
  const m = /setpts=PTS\/([0-9]+(?:\.[0-9]+)?)/.exec(String(filter));
  return m ? Number(m[1]) : NaN;
};

if (!fs.existsSync(SRC)) fail(2, `缺建模录屏：${SRC}`);
if (!Number.isFinite(SPEED) || SPEED <= 0) fail(1, `--speed 必须是正数（读到 ${SPEED}）`);

// ── 章节总帧数：--chapter-frames 优先；缺省按 modeling.json 的 plan 现算 ──────
// 每个项的帧数取 `it.hold`（去重后 step=18 / final=15 / orbit=2）；没有 hold 的旧
// manifest 退回 LEGACY_STEP_HOLD=9（那时是 36 张不重复的图，每张 9 帧）。
const LEGACY_STEP_HOLD = 9;
const countIso = () => {
  try {
    const iso = JSON.parse(fs.readFileSync(ISO_MANIFEST, 'utf8'));
    const planArr = Array.isArray(iso.plan) ? iso.plan : [];
    const steps = planArr.filter((it) => it.kind === 'step');
    const finals = planArr.filter((it) => it.kind === 'final');
    const orbits = planArr.filter((it) => it.kind === 'orbit');
    if (steps.length > 0 && orbits.length > 0) {
      const holdOf = (it) => (Number(it.hold) > 0 ? Number(it.hold) : LEGACY_STEP_HOLD);
      const planFrames = steps.reduce((n, it) => n + holdOf(it), 0)
        + finals.reduce((n, it) => n + holdOf(it), 0)
        + orbits.length * ORBIT_PER_IMG;
      const stepHold = holdOf(steps[0]);
      return {
        steps: steps.length, finals: finals.length, orbits: orbits.length,
        stepHold, planFrames, holds: [...new Set([...steps, ...finals].map(holdOf))].sort((a, b) => a - b),
        from: path.relative(VIDEO, ISO_MANIFEST).replace(/\\/g, '/'),
      };
    }
  } catch { /* 没就退到协议缺省 */ }
  return { steps: FALLBACK_STEPS, finals: 4, orbits: FALLBACK_ORBITS, stepHold: FALLBACK_STEP_HOLD,
    planFrames: FALLBACK_STEPS * FALLBACK_STEP_HOLD + 4 * 15 + FALLBACK_ORBITS * ORBIT_PER_IMG,
    holds: [FALLBACK_STEP_HOLD], from: 'protocol fallback' };
};
const isoCount = countIso();
const computedChapterFrames = isoCount.planFrames + LIVE_INSERTS * LIVE_HOLD;
const formula = `${isoCount.steps} 特征×${isoCount.stepHold} + ${isoCount.finals} 成品 + ${isoCount.orbits} 环绕×${ORBIT_PER_IMG}（plan ${isoCount.planFrames}） + ${LIVE_INSERTS} 录屏×${LIVE_HOLD}`;
const chapterFrames = Number.isFinite(CHAPTER_FRAMES_ARG) && CHAPTER_FRAMES_ARG > 0
  ? Number(CHAPTER_FRAMES_ARG)
  : computedChapterFrames;
const chapterSource = Number.isFinite(CHAPTER_FRAMES_ARG) && CHAPTER_FRAMES_ARG > 0 ? '--chapter-frames' : 'computed';
log(`章节帧数 ${chapterFrames}（来源 ${chapterSource}）` +
  (chapterSource === 'computed'
    ? `：${formula} = ${computedChapterFrames}`
    : `；协议算式 ${formula} = ${computedChapterFrames}`));
if (chapterFrames !== computedChapterFrames) {
  warn(`--chapter-frames ${chapterFrames} 与协议算式 ${computedChapterFrames} 不一致 —— 以传参为准（plan 的 hold 变了就同步传）`);
}

const ANALYZE_FPS = 4;
const THR = 0.35;      // 每秒平均差阈值（实测 0.35 能保住 111–178 / 190–279 两段）
const GAP = 8;         // 间隔 ≤8 s 的空闲并进同一段（SolidWorks 计算停顿）
const WIN = 3.5;       // 每个窗口 3.5 s（源时间）

// ── 1. 活动度（带缓存；同一份源 + 同一组参数 → 同一份结果）────────────────
let activity = null;
const srcSha = sha(SRC);
let cacheHit = false;
if (fs.existsSync(CACHE)) {
  try {
    const c = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    if (c.srcSha === srcSha && c.fps === ANALYZE_FPS) { activity = c; cacheHit = true; }
  } catch { /* 缓存坏了就重算 */ }
}
if (!activity) {
  log(`分析 ${path.relative(WORKSPACE, SRC)}（4 fps 灰度解码，约 1–2 分钟）…`);
  const probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries',
    'stream=width,height,nb_frames,r_frame_rate:format=duration', '-of', 'json', SRC], { encoding: 'utf8' }));
  const fdur = Number(probe.format.duration);
  const buf = execFileSync(ffmpeg, ['-v', 'error', '-i', SRC, '-vf', `fps=${ANALYZE_FPS},scale=400:250`,
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 30 });
  const w = 400;
  const h = 250;
  const fsz = w * h;
  const n = Math.floor(buf.length / fsz);
  const suits = [];
  let prev = null;
  for (let i = 0; i < n; i += 1) {
    const off = i * fsz;
    let sum = 0;
    for (let p = 0; p < fsz; p += 1) {
      if (prev) sum += Math.abs(buf[off + p] - prev[p]);
    }
    suits.push(prev ? sum / fsz : 0);
    prev = buf.subarray(off, off + fsz);
  }
  activity = { srcSha, fps: ANALYZE_FPS, duration: fdur, perFrameDiff: suits };
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(activity));
}
log(`活动度缓存${cacheHit ? '命中（复用 .cache/activity.json）' : '重建'}`);

const perSec = [];
for (let i = 0; i + ANALYZE_FPS <= activity.perFrameDiff.length; i += ANALYZE_FPS) {
  let s = 0;
  for (let k = 0; k < ANALYZE_FPS; k += 1) s += activity.perFrameDiff[i + k];
  perSec.push(s / ANALYZE_FPS);
}
const active = perSec.map((v) => v > THR);

// ── 2. 合并成连续操作段（间隔 ≤ GAP 秒视为同一段）──────────────────────────
const runs = [];
for (let i = 0; i < active.length; i += 1) {
  if (!active[i]) continue;
  let j = i;
  for (;;) {
    let nxt = -1;
    for (let t = j + 1; t <= Math.min(active.length - 1, j + GAP); t += 1) {
      if (active[t]) { nxt = t; break; }
    }
    if (nxt < 0) break;
    j = nxt;
  }
  runs.push({ from: i, to: j, sec: j - i + 1 });
  i = j;
}
const longRuns = runs.filter((r) => r.sec >= WIN + 2).sort((a, b) => b.sec - a.sec);
if (!longRuns.length) fail(1, `没找到 ≥${WIN + 2}s 的连续操作段（阈值 ${THR}）`);
log(`连续操作段 ${runs.length} 个；可用（≥${WIN + 2}s）${longRuns.length} 个；最长 ${longRuns[0].sec}s`);

// ── 3. 在每段里切窗口、打分、按时间顺序贪心选 ─────────────────────────────
const candidates = [];
for (const r of longRuns) {
  for (let s = r.from; s + WIN <= r.to; s += WIN) {
    let score = 0;
    for (let k = 0; k < WIN; k += 1) score += perSec[s + k] || 0;
    candidates.push({ start: s, dur: WIN, score: score / WIN, runSec: r.sec });
  }
}
candidates.sort((a, b) => b.score - a.score);
const needWindows = Math.max(2, Math.ceil(TARGET_SEC / (WIN / SPEED)));
const picked = [];
for (const c of candidates) {
  if (picked.length >= needWindows) break;
  if (picked.some((p) => Math.abs(p.start - c.start) < WIN * 1.2)) continue;
  picked.push(c);
}
picked.sort((a, b) => a.start - b.start);
log(`选中 ${picked.length} 个窗口（源 ${picked.map((p) => `${p.start}s`).join(' / ')}），${SPEED}× 速 → 约 ${((picked.length * WIN) / SPEED).toFixed(1)} s`);

const plan = [];
let outFrame = 0;
for (let i = 0; i < picked.length; i += 1) {
  const p = picked[i];
  plan.push({
    i: i + 1,
    index: i + 1,                      // 兼容旧字段名（组件按数组顺序取，不依赖这个）
    srcStartSec: p.start,              // 兼容旧字段名
    srcFromSec: p.start,
    srcToSec: Number((p.start + p.dur).toFixed(3)),
    srcDurSec: p.dur,
    activity: Number(p.score.toFixed(3)),
    fromFrame: outFrame,
    frames: Math.round((p.dur / SPEED) * 30),
  });
  outFrame += Math.round((p.dur / SPEED) * 30);
}
const totalSrcSeconds = Number(plan.reduce((n, p) => n + p.srcDurSec, 0).toFixed(3));
// 收尾的 360° 环绕（24 张真渲染，2 帧/张 = 48 帧）：这是「在动的 3D」，不是静帧切换
const ORBIT_FRAMES = 48;
const totalFrames = outFrame + ORBIT_FRAMES;

if (CHECK) {
  log(`--check：视频段 ${plan.length} 个（源合计 ${totalSrcSeconds} s）= ${outFrame} 帧 + 环绕 ${ORBIT_FRAMES} 帧 = ${totalFrames} 帧（${(totalFrames / 30).toFixed(2)} s）；` +
    `章节帧数 ${chapterFrames}（${chapterSource}）；未写盘`);
  if (chapterFrames <= 0) fail(1, `chapter.frames=${chapterFrames} 必须 > 0`);
  process.exit(0);
}

// ── 4. 抽段 → 加速 → 拼接 ─────────────────────────────────────────────────
fs.mkdirSync(OUTDIR, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });
const segFiles = [];
let encodedSpeed = null;
for (const p of plan) {
  const seg = path.join(TMP, `w${String(p.i).padStart(2, '0')}.mp4`);
  // 倍速只在这里出现一次：滤镜串就是实际执行的命令，speed 之后再从它解析回来
  const vf = `scale=1440:-2:flags=lanczos,setpts=PTS/${SPEED},fps=30`;
  execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error',
    '-ss', String(p.srcFromSec), '-t', String(p.srcDurSec), '-i', SRC, '-an',
    '-vf', vf,
    '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', seg], { stdio: 'inherit' });
  const pr = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=nb_frames', '-of', 'json', seg], { encoding: 'utf8' }));
  p.frames = Number(pr.streams[0].nb_frames);
  p.speed = speedFromFilter(vf);
  if (!Number.isFinite(p.speed) || p.speed <= 0) fail(1, `段 ${p.i} 的滤镜串解析不出倍速：${vf}`);
  if (!(Math.abs(p.speed - SPEED) < 1e-9)) fail(1, `段 ${p.i} 的倍速 ${p.speed} ≠ --speed ${SPEED}（滤镜串与参数不一致）`);
  encodedSpeed = p.speed;
  segFiles.push(seg);
  log(`  seg ${p.i}: 源 ${p.srcFromSec}–${p.srcToSec}s → ${p.frames} 帧 @ ${p.speed}× 编码`);
}
let acc = 0;
for (const p of plan) { p.fromFrame = acc; acc += p.frames; }
const videoFrames = acc;
if (plan.some((p) => !(p.frames > 0))) fail(1, '有窗口编出来是 0 帧 —— 源区间不对');
const listFile = path.join(TMP, 'concat.txt');
fs.writeFileSync(listFile, segFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));

execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile,
  '-c', 'copy', '-movflags', '+faststart', OUTFILE], { stdio: 'inherit' });

const outProbe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries',
  'stream=width,height,nb_frames,r_frame_rate,pix_fmt,color_range:format=duration,size', '-of', 'json', OUTFILE], { encoding: 'utf8' }));
const ov = outProbe.streams[0];
const total = Number(ov.nb_frames) + ORBIT_FRAMES;
if (Number(ov.nb_frames) !== videoFrames) {
  fail(1, `拼接后帧数对不上：期望 ${videoFrames}，实际 ${ov.nb_frames}`);
}

fs.writeFileSync(MANIFEST, `${JSON.stringify({
  schema: 'pcb-auto.modeling-video/1',
  source: { file: 'sw-ai-modeling/out/shell-video/modeling-v2.mp4', sha256: srcSha, duration: activity.duration },
  analysis: { fps: ANALYZE_FPS, threshold: THR, mergeGapSec: GAP, windowSec: WIN, runs: runs.length, longRuns: longRuns.slice(0, 6) },
  speed: encodedSpeed,
  totalSrcSeconds,
  segments: plan,
  videoFrames,
  orbitFrames: ORBIT_FRAMES,
  totalFrames: total,
  chapter: {
    stepHold: isoCount.stepHold,
    holds: isoCount.holds,
    planFrames: isoCount.planFrames,
    dissolve: 4,
    liveHold: LIVE_HOLD,
    orbitPerImg: ORBIT_PER_IMG,
    liveInserts: Math.min(LIVE_INSERTS, plan.length),
    frames: chapterFrames,
    totalFrames: chapterFrames,       // 兼容 make-showcase.mjs 的既有字段名
    source: chapterSource,
    computedFrom: `${formula} = ${computedChapterFrames}`,
  },
  seconds: Number((total / 30).toFixed(2)),
  derivative: { file: 'public/showcase/modeling-real.mp4', bytes: fs.statSync(OUTFILE).size, sha256: sha(OUTFILE),
    width: Number(ov.width), height: Number(ov.height), frames: Number(ov.nb_frames), fps: ov.r_frame_rate, pixFmt: ov.pix_fmt, colorRange: ov.color_range },
  generatedAt: new Date().toISOString(),
}, null, 2)}\n`);

log(`写出 ${path.relative(REPO, OUTFILE)}：${(fs.statSync(OUTFILE).size / 1e6).toFixed(2)} MB / ${ov.nb_frames} 帧 / ${ov.width}×${ov.height} / ${ov.r_frame_rate}`);
log(`视频 ${videoFrames} 帧（源合计 ${totalSrcSeconds} s @ ${encodedSpeed}×）+ 环绕 ${ORBIT_FRAMES} 帧 = ${total} 帧 = ${(total / 30).toFixed(2)} s；章节 ${chapterFrames} 帧`);
