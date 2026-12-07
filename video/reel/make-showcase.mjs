/**
 * make-showcase.mjs —— 一条命令出「总演示片」（89 s：teaser → 片头 → 板子 → AI 建模 →
 * 外壳+装配 → 嵌入式仿真 → Agent 回放 → 数字收尾）。
 *
 * 章节长度全部由数据算（见 src/Showcase.jsx 的 chapters()，两处必须一致）：
 *   teaser 60（剪辑常数）· title 90（常数）· **input 150（新增：真实输入原文 + 一次跑通的回执）**
 *   板子 = reel.timeline.totalFrames（504）
 *   AI 建模 = public/showcase/modeling-video.json 的 chapter.totalFrames（354）
 *   外壳+装配 = video/assembly/manifest.json 的 frames（390）
 *   嵌入式仿真 = public/showcase/sim.json 的 frames（204：三个事件窗口 = 2 条识别成功 + 1 条词表外被正确拒绝）
 *   Agent 回放 = replay JSON 的 phases.fromFrame → artifacts.toFrame（510；不再只取 frames 段）
 *   收尾 120（常数）
 *
 * 为什么加了 input 章：对抗审查的结论是「容器对了、论证错了」——原来全片没有任何一帧
 * 展示**输入**，观众无法区分「AI 做的」和「人画的」。回执里的每个数字都能对回
 * out/<run>/_run.json 与 _gates.independent.json（见 prepare-receipt.mjs 的校验）。
 *
 * 这一步只做「准备 + 拼装 + 验收」：
 *   - 回执：prepare-receipt.mjs（跨文件一致性校验；不一致就退出 1）
 *   - 板子 / 建模 / 外壳 / 仿真 / 回放 都在 Showcase 里按各自数据渲染或播放
 *   - 配乐：make-score.py（事件随章节与网络点亮走）
 *   - 人声：narrate.py（可选 --voice；同一条画面 mux 出第二版音频，不改画面）
 *   - 闸门：check-glyphs.mjs（字体子集是否覆盖上屏汉字）+ check-film.py（容器/黑帧/死气/切点/响度）
 *
 * 用法：
 *   node video/reel/make-showcase.mjs                  # 全流程（含素材准备）
 *   node video/reel/make-showcase.mjs --skip-prepare    # 素材已就绪，直接拼装
 *   node video/reel/make-showcase.mjs --skip-render     # 只重做配乐/混音/闸门
 *   node video/reel/make-showcase.mjs --check           # 只打印计划
 *   node video/reel/make-showcase.mjs --voice           # 额外产出人声版（showcase-voice.mp4）
 *
 * 退出码：0 全过 / 1 有一关没过 / 2 环境或输入缺失
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..');
const REPO = path.resolve(VIDEO, '..');
const OUT = path.join(HERE, 'out', 'v4');
const PUB = path.join(VIDEO, 'public', 'showcase');

const CHROME = process.env.REMOTION_CHROME
  || path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe');
const FFMPEG = process.env.REEL_FFMPEG || 'ffmpeg';
const PYTHON = process.env.REEL_PYTHON || 'python';
const LUFS = -15.0;
const SIM_EVENTS = Number(process.env.SHOWCASE_SIM_EVENTS || 3); // 兼容旧参数；新的 prepare-sim 默认两段

const TEASER = 60;
const TITLE = 90;
const INPUT = 150;
const END = 120;

const argv = process.argv.slice(2);
const SKIP_RENDER = argv.includes('--skip-render');
const SKIP_PREPARE = argv.includes('--skip-prepare');
const DRY = argv.includes('--check');
const PROPS_ONLY = argv.includes('--props-only');
const WITH_VOICE = argv.includes('--voice') || process.env.SHOWCASE_VOICE === '1'; // 只生成 public/showcase/props.json（给抽帧检查用）

const log = (...a) => console.log(...a);
const fail = (code, msg) => {
  console.error(`[make-showcase] ${msg}`);
  process.exit(code);
};
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const run = (cmd, args, cwd = REPO) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.status !== 0 && r.stderr) process.stderr.write(r.stderr);
  return r;
};
const jsonOut = (stdout) => {
  const t = String(stdout || '').trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; } }
  return null;
};

// ── 0. 准备两个新章的素材（幂等；可 --skip-prepare 跳过）─────────────────
if (!SKIP_PREPARE && !DRY) {
  log('[0/6] 准备素材（一次跑通的回执 / AI 建模 / 嵌入式仿真）');
  for (const [name, script, extra] of [
    ['receipt', path.join('reel', 'prepare-receipt.mjs')],
    ['modeling-iso', path.join('modeling', 'prepare-modeling.mjs')],
    ['modeling-video', path.join('modeling', 'condense-modeling.mjs')],
    ['sim', path.join('sim', 'prepare-sim.mjs')],
  ]) {
    const r = run(process.execPath, [script, ...(extra || [])], VIDEO);
    if (r.status !== 0) fail(1, `${name} 素材准备失败（exit ${r.status}）`);
  }
}

// ── 输入 ───────────────────────────────────────────────────────────────────
const reelDir = path.join(VIDEO, 'public', 'reel');
const reelFiles = fs.existsSync(reelDir) ? fs.readdirSync(reelDir).filter((f) => f.endsWith('.json')) : [];
const reelPicked = reelFiles
  .map((f) => {
    const p = path.join(reelDir, f);
    let name = '';
    let mtime = 0;
    try {
      name = String(JSON.parse(fs.readFileSync(p, 'utf8')).board?.name || '');
      mtime = fs.statSync(p).mtimeMs;
    } catch { /* 坏文件跳过 */ }
    return { p, name, mtime };
  })
  .sort((a, b) => {
    const av = /v6a/i.test(a.name) ? 1 : 0;
    const bv = /v6a/i.test(b.name) ? 1 : 0;
    if (av !== bv) return bv - av;
    return b.mtime - a.mtime;
  });
const REEL_JSON = reelPicked.length ? reelPicked[0].p : null;

const replayCandidates = fs.existsSync(path.join(VIDEO, 'public', 'replay'))
  ? fs.readdirSync(path.join(VIDEO, 'public', 'replay')).filter((f) => f.endsWith('.json'))
  : [];
const replayJson = replayCandidates.length ? path.join(VIDEO, 'public', 'replay', replayCandidates[0]) : null;

const asmManifestPath = path.join(VIDEO, 'assembly', 'manifest.json');
const asmClip = path.join(VIDEO, 'assembly', 'assembly-chapter.mp4');
const replayClipMuxed = path.join(VIDEO, 'replay', 'out', 'agent-replay-9x16-score.mp4');
const replayClipRaw = path.join(VIDEO, 'replay', 'out', 'agent-replay-9x16.mp4');
const replayClip = fs.existsSync(replayClipMuxed) ? replayClipMuxed : replayClipRaw;
const modelingManifest = path.join(PUB, 'modeling.json');
const modelingVideoManifest = path.join(PUB, 'modeling-video.json');
const modelingVideoClip = path.join(PUB, 'modeling-real.mp4');
const simManifest = path.join(PUB, 'sim.json');
const simClip = path.join(PUB, 'sim.mp4');
const receiptPath = path.join(PUB, 'run-receipt.json');
const voiceMix = path.join(PUB, 'voice-mix.wav');

for (const [name, p] of [['chrome', CHROME], ['reel json', REEL_JSON], ['replay json', replayJson],
  ['assembly manifest', asmManifestPath], ['assembly clip', asmClip], ['replay clip', replayClip],
  ['modeling manifest', modelingManifest], ['modeling video manifest', modelingVideoManifest],
  ['modeling video clip', modelingVideoClip], ['sim manifest', simManifest], ['sim clip', simClip],
  ['run receipt', receiptPath]]) {
  if (!p || !fs.existsSync(p)) fail(2, `缺 ${name}：${p}`);
}

const asm = JSON.parse(fs.readFileSync(asmManifestPath, 'utf8'));
const asmFrames = Number(asm.frames) > 0 ? Number(asm.frames) : 0;
const modelingIso = JSON.parse(fs.readFileSync(modelingManifest, 'utf8'));
const modelingVid = JSON.parse(fs.readFileSync(modelingVideoManifest, 'utf8'));
const modeling = { ...modelingIso, video: modelingVid };
const sim = JSON.parse(fs.readFileSync(simManifest, 'utf8'));
if (!asmFrames) fail(2, 'assembly manifest 里没有 frames');
if (!(Number(modeling.video.chapter && modeling.video.chapter.totalFrames) > 0)) fail(2, 'modeling-video.json 里没有 chapter.totalFrames');
if (!(Number(sim.frames) > 0)) fail(2, 'sim manifest 里没有 frames');

// ── 片头 hook 的选段：按**实测运动量**挑，不按写死的 mark ────────────────────
// 对抗审查发现 teaser 原来的起点（manifest 的 teaseFrom=285，落在 E4 半透明段）实测
// mean d1=0.00292（源片 270×480 灰度，285–345 帧窗口；旧成片 teaser 章 0.00208，
// 两份读数差在渐变遮罩上），不到全片中位数 0.00537 的一半；在 720p 投放版上那段连续 32 帧几乎不动，
// 直接撞 F3 分章预算（20）。所以改成在装配片里找「60 帧窗口里最慢的那一帧也够动」的
// 位置 —— 用 p10 而不是均值：均值会被一两帧硬切拉高，掩盖中间冻住。
const TEASER_FRAMES = TEASER;
const chooseTeaser = (clip) => {
  const AW = 270;
  const AH = 480;
  const probe = spawnSync(FFMPEG, ['-v', 'error', '-i', clip, '-vf', `scale=${AW}:${AH}`,
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { cwd: REPO, maxBuffer: 1024 * 1024 * 256 });
  if (probe.status !== 0 || !probe.stdout) return null;
  const buf = Buffer.from(probe.stdout);
  const fsz = AW * AH;
  const total = Math.floor(buf.length / fsz);
  if (total < TEASER_FRAMES + 2) return null;
  const d1 = new Float64Array(total);
  for (let i = 1; i < total; i += 1) {
    const a = i * fsz;
    const b = (i - 1) * fsz;
    let s = 0;
    for (let k = 0; k < fsz; k += 1) s += Math.abs(buf[a + k] - buf[b + k]);
    d1[i] = s / fsz / 255;
  }
  let best = null;
  for (let s = 1; s <= total - TEASER_FRAMES; s += 1) {
    const seg = Array.from(d1.subarray(s, s + TEASER_FRAMES)).sort((x, y) => x - y);
    const p10 = seg[Math.floor(seg.length * 0.1)];
    const mean = seg.reduce((n, v) => n + v, 0) / seg.length;
    if (!best || p10 > best.p10) best = { from: s, p10, mean };
  }
  return best ? { ...best, totalFrames: total, analysisSize: `${AW}x${AH}` } : null;
};

// 章节表（与 src/Showcase.jsx 的 chapters() 同一套规则）
const reelFrames = Number(JSON.parse(fs.readFileSync(REEL_JSON, 'utf8')).timeline.totalFrames) || 504;
const replayData = JSON.parse(fs.readFileSync(replayJson, 'utf8'));
const segs = replayData.timeline.segments || [];
const phasesSeg = segs.find((s) => s.id === 'phases');
const artSeg = segs.find((s) => s.id === 'artifacts');
const replayFrom = phasesSeg ? Number(phasesSeg.fromFrame) : 60;
const replayTo = artSeg ? Number(artSeg.toFrame) : 570;
const replayLen = Math.max(60, replayTo - replayFrom);
const modelFrames = Number(modeling.video.chapter && modeling.video.chapter.totalFrames) || Number(modeling.video.totalFrames) || 462;
const simFrames = Number(sim.frames);

const p1 = TEASER + TITLE;
const p1b = p1 + INPUT;
const p2 = p1b + reelFrames;
const p3 = p2 + modelFrames;
const p4 = p3 + asmFrames;
const p5 = p4 + simFrames;
const p6 = p5 + replayLen;
const totalFrames = p6 + END;

// 每章的「静止预算」（帧）。默认 20（0.67 s）；只有**真实录屏**的章节可以更宽，
// 且必须在数据里显式声明 —— 这是替代原来 `--hold-limit 0` 的做法：把「某章允许静止」
// 变成一条可审阅的政策，而不是一个把判据整体关掉的参数。
const chapters = [
  { id: 'teaser', from: 0, to: TEASER, maxStillFrames: 20 },
  { id: 'title', from: TEASER, to: p1, static: true },
  { id: 'input', from: p1, to: p1b, maxStillFrames: 20 },
  { id: 'board', from: p1b, to: p2, maxStillFrames: 20 },
  { id: 'modeling', from: p2, to: p3, maxStillFrames: 20 },
  { id: 'assembly', from: p3, to: p4, maxStillFrames: 20 },
  // 仿真章是**真实屏幕录像**：两次喂入之间页面本来就不动。1.6 s 的预算是显式政策，
  // 不是闸门失效；超过一样红。
  { id: 'sim', from: p4, to: p5, maxStillFrames: 48 },
  { id: 'replay', from: p5, to: p6, maxStillFrames: 20 },
  { id: 'end', from: p6, to: totalFrames, static: true },
];
const cuts = chapters.slice(1).map((c) => c.from);

if (DRY) {
  log(`[check] 章节 ${chapters.map((c) => `${c.id}:${c.from}-${c.to}`).join(' ')}`);
  log(`[check] 总 ${totalFrames} 帧 = ${(totalFrames / 30).toFixed(2)} s（input ${INPUT} / 板子 ${reelFrames} / 建模 ${modelFrames} / 外壳 ${asmFrames} / 仿真 ${simFrames} / 回放 ${replayLen}）`);
  log(`[check] 静止预算 ${chapters.filter((c) => !c.static).map((c) => `${c.id}:${c.maxStillFrames}`).join(' ')}`);
  process.exit(0);
}

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(PUB, { recursive: true });

// ── 1. 素材进 public ───────────────────────────────────────────────────────
log('[1/6] 拷贝素材到 public/showcase/');
{
  const dst = path.join(PUB, 'assembly-chapter.mp4');
  fs.copyFileSync(asmClip, dst);
  log(`      ${path.basename(dst)}  ${(fs.statSync(dst).size / 1e6).toFixed(2)} MB  sha256=${sha(dst).slice(0, 12)}`);
}
for (const [src, name] of [[replayClip, 'replay-916.mp4']]) {
  const dst = path.join(PUB, name);
  fs.copyFileSync(src, dst);
  log(`      ${name}  ${(fs.statSync(dst).size / 1e6).toFixed(2)} MB  sha256=${sha(dst).slice(0, 12)}`);
}

// ── 2. props ──────────────────────────────────────────────────────────────
log('[2/6] 组装 props');
const receiptData = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
// 片头 hook 起点：实测运动量最高的 60 帧窗口（见 chooseTeaser 注释）。
const teaserPick = chooseTeaser(asmClip);
const asmMarks = { ...(asm.marks || {}) };
if (teaserPick) {
  asmMarks.teaseFrom = teaserPick.from;
  log(`      teaser 起点 ${teaserPick.from}（${teaserPick.analysisSize} 灰度实测 60 帧窗口 p10 d1=${teaserPick.p10.toFixed(5)}、mean d1=${teaserPick.mean.toFixed(5)}；原 mark=${asm.marks && asm.marks.teaseFrom}）`);
} else {
  log('      [warn] 装配片读不出来，teaser 起点退回 manifest 的 teaseFrom');
}
const props = {
  data: JSON.parse(fs.readFileSync(REEL_JSON, 'utf8')),
  replay: replayData,
  assembly: { frames: asmFrames, marks: asmMarks, sha256: sha(asmClip) },
  modeling,
  sim,
  receipt: receiptData,
};
const propsPath = path.join(PUB, 'props.json');
fs.writeFileSync(propsPath, JSON.stringify(props));
log(`      章节 ${chapters.map((c) => `${c.id}:${c.from}-${c.to}`).join(' ')}  总 ${totalFrames} 帧（${(totalFrames / 30).toFixed(2)} s）`);
log(`      回执：${receiptData.run.elapsedClock} · ${receiptData.run.components} 器件 / ${receiptData.run.connections} 连接 · ${receiptData.gates.passed}/${receiptData.gates.total} 闸门 · idea ${receiptData.idea.chars} 字`);

// 字体覆盖闸门：投影到屏幕上的汉字必须都在 base64 内联的**子集字体**里，
// 缺字不会报错、只会变成方框（本仓库踩过）。放在渲染之前，失败即失败。
const glyphGate = path.join(HERE, 'check-glyphs.mjs');
if (fs.existsSync(glyphGate)) {
  const r = run(process.execPath, ['reel/check-glyphs.mjs', '--props', path.relative(VIDEO, propsPath)], VIDEO);
  if (r.status !== 0) fail(1, `字体覆盖闸门没过（exit ${r.status}）`);
} else {
  log('      [warn] 缺 check-glyphs.mjs —— 字体覆盖未校验');
}

if (PROPS_ONLY) {
  log('[props-only] 已写出 props.json，未渲染');
  process.exit(0);
}

// ── 3. 配乐 ───────────────────────────────────────────────────────────────
log('[3/6] 配乐');
const scorePath = path.join(PUB, 'showcase.wav');
{
  const r = run(PYTHON, [path.join('reel', 'make-score.py'),
    '--props', path.relative(VIDEO, REEL_JSON), '--out', path.relative(VIDEO, scorePath),
    '--seconds', String(totalFrames / 30), '--offset', String(p1b),
    '--hits', cuts.join(','), '--lufs', String(LUFS), '--json'], VIDEO);
  if (r.status !== 0) fail(1, `配乐失败（exit ${r.status}）`);
  const rep = jsonOut(r.stdout) || {};
  log(`      ${rep.seconds}s  ${rep.netBeats} 个网络点 + ${(rep.hits || []).length} 个章节重音，实测 ${rep.measuredLufs} LUFS / TP ${rep.measuredTruePeak}`);
}

// ── 4. 渲染 ───────────────────────────────────────────────────────────────
const raw = path.join(OUT, 'showcase.mp4');
if (!SKIP_RENDER) {
  log(`[4/6] 渲染 PcbReel-Showcase ${totalFrames} 帧（1080x1920，约 ${Math.round(totalFrames / 30)} s）`);
  const r = run(process.execPath, [
    path.join('node_modules', '@remotion', 'cli', 'remotion-cli.js'), 'render', 'reel/src/entry.js', 'PcbReel-Showcase',
    path.relative(VIDEO, raw), `--props=${path.relative(VIDEO, propsPath)}`,
    `--browser-executable=${CHROME}`, '--codec=h264', '--log=error',
  ], VIDEO);
  if (r.status !== 0) fail(1, `渲染失败（exit ${r.status}）`);
} else if (!fs.existsSync(raw)) {
  fail(2, `--skip-render 但缺 ${path.relative(REPO, raw)}`);
}

// ── 5. 混音 + 闸门 ────────────────────────────────────────────────────────
const final = path.join(OUT, 'showcase-score.mp4');
log('[5/6] 混音 + 成片闸门');
{
  const r = run(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', raw, '-i', scorePath,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-crf', '18', '-preset', 'medium',
    '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-shortest', '-movflags', '+faststart', final]);
  if (r.status !== 0) fail(1, `混音失败（exit ${r.status}）`);
}

// 分镜表：章节切点 + board 段内部的 take 切点（整体后移 p1b = 板子章的起点）
const shotsPath = path.join(OUT, 'shots.json');
const MIN_INNER_CUTS = 6;
let innerCuts = [];
{
  const r = run(process.execPath, [path.join('reel', 'shots.mjs'), '--props', path.relative(VIDEO, REEL_JSON)], VIDEO);
  // 这里原来不看退出码、jsonOut 失败就当空数组 —— 结果「检查项缩水」会变成假绿：
  // shots.json 只剩章节切点时，F4-cuts 仍然报 N/N PASS，board 段 8 个 take 无人验证。
  // （对抗审查 _scratch/adv/repro/report.md「静默降级点」第 1 条）
  if (r.status !== 0) fail(1, `shots.mjs 失败（exit ${r.status}）—— 分镜表缩水会让 F4-cuts 变成自指的假绿`);
  const sj = jsonOut(r.stdout);
  if (!sj || !Array.isArray(sj.cuts) || sj.cuts.length === 0) fail(1, 'shots.mjs 没有给出 board 段内切点');
  innerCuts = sj.cuts.map((c) => Number(c) + p1b);
  if (innerCuts.length < MIN_INNER_CUTS) {
    fail(1, `board 段内切点只有 ${innerCuts.length} 个（期望 >= ${MIN_INNER_CUTS}）`);
  }
}
const allCuts = [...new Set([...cuts, ...innerCuts].filter((c) => c > 0 && c < totalFrames))].sort((a, b) => a - b);
fs.writeFileSync(shotsPath, JSON.stringify({ cuts: allCuts, chapterCuts: cuts, innerCuts, chapters }, null, 2));
log(`      分镜表：${allCuts.length} 个切点（章节 ${cuts.length} + board 段内 ${innerCuts.length}）`);

const staticOk = chapters.filter((c) => c.static).map((c) => `${c.from}-${c.to}`).join(',');
// 闸门参数：分辨率与帧率过去从没断言过（480×360 冒充 9:16 也能过）；
// `--hold-limit 0` 现在的语义是 auto（有章节表就按每章的静止预算判），不是「关掉」。
const gateFilm = (videoPath) => run(PYTHON, [path.join('video', 'reel', 'check-film.py'),
  '--video', path.relative(REPO, videoPath), '--props', path.relative(REPO, REEL_JSON),
  '--shots', path.relative(REPO, shotsPath), '--expect-frames', String(totalFrames),
  '--expect-size', '1080x1920', '--expect-fps', '30', '--hold-limit', '0', '--static-ok', staticOk,
  '--lufs', String(LUFS), '--json'], REPO);

const gate = gateFilm(final);
const res = jsonOut(gate.stdout);
if (!res) fail(2, `闸门没给出读数（exit ${gate.status}）`);
const reds = (res.checks || []).filter((c) => !c.ok);

// 人声版：同一条画面，只换音轨（不改画面 → 不需要重渲）。闸门对两版都跑。
let voice = null;
if (WITH_VOICE) {
  if (!fs.existsSync(voiceMix)) fail(2, `--voice 但缺 ${path.relative(REPO, voiceMix)}（先跑 node video/reel/narrate.py 的等价 python 脚本）`);
  log('[5/6] 人声版混音');
  const vfinal = path.join(OUT, 'showcase-voice.mp4');
  const r = run(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', raw, '-i', voiceMix,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-crf', '18', '-preset', 'medium',
    '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-shortest', '-movflags', '+faststart', vfinal]);
  if (r.status !== 0) fail(1, `人声版混音失败（exit ${r.status}）`);
  const gv = jsonOut(gateFilm(vfinal).stdout);
  if (!gv) fail(2, '人声版闸门没给出读数');
  const vreds = (gv.checks || []).filter((c) => !c.ok);
  for (const c of gv.checks) log(`      [voice] ${c.ok ? 'PASS' : 'FAIL'} ${c.id}: ${c.actual}  (expect ${c.expect})`);
  voice = {
    file: path.relative(REPO, vfinal).split(path.sep).join('/'),
    bytes: fs.statSync(vfinal).size, sha256: sha(vfinal),
    ok: vreds.length === 0, lufs: gv.audio?.lufs, truePeak: gv.audio?.truePeak,
    checks: gv.checks,
  };
}

// ── 6. 发布副本 ───────────────────────────────────────────────────────────
// 这两份以前是**手工拷**的：没有命令、没有 sha 记录，而且和母版不是同一个文件
// （解码后 SSIM 0.994，说明又编了一次）。现在由同一条命令产出并记进 manifest。
// 口径：母版是 `out/v4/showcase-score.mp4`（crf 18，~32 MB，留档用，gitignored）；
// `docs/media/` 里放**投放版**（crf 26 / 720p，手机上看不出差别，仓库体积可控）。
// 闸门红了就不发布 —— 以前会把一条过不了闸门的片子拷进 docs/media。
const publishOk = reds.length === 0 && (!voice || voice.ok);
log(`[6/6] 发布副本 → docs/media/${publishOk ? '' : '（闸门未全过，跳过）'}`);
const mediaDir = path.join(REPO, 'docs', 'media');
fs.mkdirSync(mediaDir, { recursive: true });
const publish = [];
const encode = (src, dst, extra) => {
  const r = run(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, ...extra,
    '-c:v', 'libx264', '-crf', '26', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', dst]);
  if (r.status !== 0) fail(1, `发布副本编码失败（${path.basename(dst)}，exit ${r.status}）`);
};
if (publishOk) {
  const pub1080 = path.join(mediaDir, 'showcase-1080p.mp4');
  encode(final, pub1080, []);
  publish.push({ file: path.relative(REPO, pub1080).split(path.sep).join('/'),
    bytes: fs.statSync(pub1080).size, sha256: sha(pub1080),
    note: '投放版 1080×1920 crf26；母版（crf18）见 video/reel/out/v4/showcase-score.mp4' });
  const pub720 = path.join(mediaDir, 'showcase.mp4');
  encode(final, pub720, ['-vf', 'scale=720:1280:flags=lanczos']);
  publish.push({ file: path.relative(REPO, pub720).split(path.sep).join('/'),
    bytes: fs.statSync(pub720).size, sha256: sha(pub720), note: '720×1280 投放版' });
  if (voice) {
    // 人声版只发 720p 投放版：32 MB 的母版不适合进仓库，一条命令可重出。
    const pubVoice = path.join(mediaDir, 'showcase-voice.mp4');
    encode(path.join(OUT, 'showcase-voice.mp4'), pubVoice, ['-vf', 'scale=720:1280:flags=lanczos']);
    publish.push({ file: path.relative(REPO, pubVoice).split(path.sep).join('/'),
      bytes: fs.statSync(pubVoice).size, sha256: sha(pubVoice),
      note: '人声版 720×1280 投放版；母版见 video/reel/out/v4/showcase-voice.mp4' });
  }
  for (const p of publish) log(`      ${p.file}  ${(p.bytes / 1e6).toFixed(2)} MB  sha256=${p.sha256.slice(0, 12)}`);
}
// 32 MB 的人声母版不进 docs/media（之前写进去过一次，仓库白胖 32 MB）。
for (const stale of ['showcase-voice-1080p.mp4']) {
  const p = path.join(mediaDir, stale);
  if (fs.existsSync(p)) {
    fs.unlinkSync(p);
    log(`      删除过期的 ${stale}（母版在 out/ 里，不入库）`);
  }
}

const inputList = [REEL_JSON, replayJson, asmClip, modelingManifest, modelingVideoManifest,
  modelingVideoClip, simManifest, simClip, receiptPath, path.join(VIDEO, 'src', 'fonts.css')]
  .filter((p) => p && fs.existsSync(p))
  .map((p) => ({ file: path.relative(REPO, p).split(path.sep).join('/'), bytes: fs.statSync(p).size, sha256: sha(p) }));

const manifest = {
  schema: 'pcb-auto.showcase-manifest/4',
  finishedAt: new Date().toISOString(),
  ok: reds.length === 0 && (!voice || voice.ok),
  mode: SKIP_PREPARE ? (SKIP_RENDER ? 'skip-prepare+skip-render' : 'skip-prepare') : (SKIP_RENDER ? 'skip-render' : 'full'),
  argv: process.argv.slice(2),
  video: { file: path.relative(REPO, final).split(path.sep).join('/'), bytes: fs.statSync(final).size, sha256: sha(final) },
  raw: { file: path.relative(REPO, raw).split(path.sep).join('/'), bytes: fs.statSync(raw).size, sha256: sha(raw) },
  frames: res.frames, fps: res.fps, width: res.w, height: res.h,
  chapters, cuts: allCuts,
  score: { file: path.relative(REPO, scorePath).split(path.sep).join('/'), bytes: fs.statSync(scorePath).size, lufs: res.audio?.lufs, truePeak: res.audio?.truePeak },
  voice,
  publish,
  inputs: inputList,
  receipt: { file: path.relative(REPO, receiptPath).split(path.sep).join('/'), sha256: sha(receiptPath), run: receiptData.provenance.runDir },
  tools: { node: process.version, ffmpeg: (run(FFMPEG, ['-version']).stdout || '').split('\n')[0] },
  sources: {
    reel: path.relative(REPO, REEL_JSON).split(path.sep).join('/'),
    modeling: path.relative(REPO, modelingManifest).split(path.sep).join('/'),
    assembly: path.relative(REPO, asmClip).split(path.sep).join('/'),
    sim: path.relative(REPO, simManifest).split(path.sep).join('/'),
    replay: path.relative(REPO, replayJson).split(path.sep).join('/'),
  },
  teaser: teaserPick ? { from: teaserPick.from, p10d1: Number(teaserPick.p10.toFixed(6)), meanD1: Number(teaserPick.mean.toFixed(6)), analysisSize: teaserPick.analysisSize, method: 'max p10 of per-frame mean-abs-diff over 60-frame windows' } : null,
  metrics: { shotCount: res.shotCount, maxShotFrames: res.maxShotFrames, maxChapterFrames: res.maxChapterFrames, worstStillRun: res.worstStillRun, chapterStill: res.chapterStill, darkFrames: res.darkFrames, tailMotion: res.tailMotion, lumaMean: res.lumaMean },
  checks: res.checks,
};
fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
// out/ 被 gitignore 覆盖 ⇒ manifest 永远不入库，而它正是「这份母版出自哪些输入」的唯一证据。
// 所以同时写一份到被跟踪的 manifests/ 下。
fs.mkdirSync(path.join(HERE, 'manifests'), { recursive: true });
fs.writeFileSync(path.join(HERE, 'manifests', 'showcase.json'), `${JSON.stringify(manifest, null, 2)}\n`);
fs.copyFileSync(shotsPath, path.join(HERE, 'manifests', 'shots.json'));
for (const c of res.checks) log(`      ${c.ok ? 'PASS' : 'FAIL'} ${c.id}: ${c.actual}  (expect ${c.expect})`);
log(`[make-showcase] ${manifest.ok ? 'OK' : 'FAIL'} → ${path.relative(REPO, final)}${voice ? ` + ${path.relative(REPO, path.join(OUT, 'showcase-voice.mp4'))}` : ''}`);
process.exit(manifest.ok ? 0 : 1);
