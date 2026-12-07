/**
 * prepare-sim.mjs —— 把「嵌入式仿真实录」剪成**三个事件窗口** + 字幕事件清单。
 *
 * 数据源（只读，属于 `esp32s3-mic-sim` 的产物）：
 *   esp32s3-mic-sim/video-material/stage-en.mp4        1080×1920 / 30 fps / 1056 帧 / 35.2 s
 *   esp32s3-mic-sim/video-material/stage-en/capture.json
 *     · marks[]          「页面就绪」为零点的秒（原始采集时钟）
 *     · marksVideoTime[] 同一批 marks 在**输出视频**上的秒（= marks + 0.25 s trim；见 report-en.md）
 *     · results[]        5 次喂入：4 条词表内命中 + 第 5 条词表外（ni_hao，0.47 < thr 0.62）
 *     · emuRate.duringTakeEchoRate  本次 take 的仿真速率（0.715×）
 *     · state.cfg.thr    识别阈值（0.62）
 *
 * 为什么是三个**事件窗口**而不是两段连续区间：
 *   真实录屏里「两次喂入之间页面本来就不动」，那不是内容，是等待。成片闸门 F3 的
 *   死气判据修好后，现有发布片的 sim 章自己就红（最长 91 帧 = 3.0 s 画面不动）。
 *   所以只留「识别/拒绝发生」的那一小段：feed0 识别、feed1 识别、feed4 正确拒绝。
 *   窗口之间的时间是**剪掉的**，所以 disclaimers.note 里必须写明 IDLE TIME CUT。
 *
 * 产出：
 *   video/public/showcase/sim.mp4    三段硬切拼接（h264 yuv420p + bt709/tv；30 fps）
 *   video/public/showcase/sim.json   段表 + 本地帧号事件 + 全量 capture 计数 + 免责数字
 *
 * 用法：node video/sim/prepare-sim.mjs [--check] [--self-test]
 *       （`--events N` 是旧参数，现在固定三窗口，传了只会打印一行提示）
 * 退出码：0 成功 / 1 数据不合法 / 2 环境或输入缺失
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..');
const REPO = path.resolve(VIDEO, '..');
const WORKSPACE = path.resolve(REPO, '..');
const SIM = path.resolve(WORKSPACE, 'esp32s3-mic-sim', 'video-material', 'stage-en');
const SRC = path.join(SIM, 'stage-en.mp4');
const CAPTURE = path.join(SIM, 'capture.json');
const DST = path.join(VIDEO, 'public', 'showcase', 'sim.mp4');
const MANIFEST = path.join(VIDEO, 'public', 'showcase', 'sim.json');

const FPS = 30;
const PRE_FRAMES = 30;        // 每个窗口在事件点之前留 1.0 s（听音/送音过程，画面在动）
const POST_COMMAND = 33;      // 识别成功后再留 1.1 s（结果卡落屏 + 读数可读）
const POST_REJECT = 48;       // 拒绝后再留 1.6 s（no-match 面板在 got 之后约 9 帧才落屏）
const MAX_TOTAL_FRAMES = 220; // 三窗口合计上限：这条章不再靠「等待」凑时长
const SHOWN_COMMANDS = 2;     // 只展示前 2 条识别成功的命令；拒绝那条是必须展示的鲁棒性证据
const STATIC_BUDGET_FRAMES = 48; // make-showcase.mjs 里 sim 章的静止预算（窗口内部不得超）

const argv = process.argv.slice(2);
const CHECK = argv.includes('--check');
const SELF_TEST = argv.includes('--self-test');
const log = (...a) => console.log('[sim]', ...a);
const fail = (code, msg) => {
  console.error(`[sim] ${msg}`);
  process.exit(code);
};
const ffmpeg = process.env.REEL_FFMPEG || 'ffmpeg';
const ffprobe = process.env.REEL_FFPROBE || 'ffprobe';
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

class PlanError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// ── 纯函数层（可在内存里造反例，--self-test 用同一份代码）─────────────────
/** 视频时间上的 marks：优先用 capture.json 机器写好的 marksVideoTime，其次按 trim 偏移换算。 */
const marksInVideo = (cap) => {
  if (cap.marksVideoTime && typeof cap.marksVideoTime === 'object') return { ...cap.marksVideoTime, _derived: false };
  const raw = cap.marks || {};
  const offset = Number(cap.loadSeconds) - Number(cap.trim);
  const shift = Number.isFinite(offset) && offset > 0 ? offset : 0;
  const out = {};
  for (const [k, v] of Object.entries(raw)) out[k] = Number(v) + shift;
  out._derived = true;
  return out;
};

const parsePassed = (passed) => {
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(passed == null ? '' : passed).trim());
  return m ? { num: Number(m[1]), den: Number(m[2]) } : null;
};

/**
 * capture.json → { segments, events, frames, capture, shown, disclaimers, marks }
 * 窗口锚点是「该条结果被固件收下」的 marks（feedN_got），前后各留固定帧数。
 */
const buildPlan = (cap, opts = {}) => {
  const fps = Number(opts.fps || FPS);
  const pre = Number(opts.preFrames != null ? opts.preFrames : PRE_FRAMES);
  const postCommand = Number(opts.postCommand != null ? opts.postCommand : POST_COMMAND);
  const postReject = Number(opts.postReject != null ? opts.postReject : POST_REJECT);
  const maxFrames = Number(opts.maxFrames != null ? opts.maxFrames : MAX_TOTAL_FRAMES);
  const shownCommands = Number(opts.shownCommands != null ? opts.shownCommands : SHOWN_COMMANDS);

  const results = Array.isArray(cap.results) ? cap.results : [];
  if (!results.length) throw new PlanError(1, 'capture.json 的 results 为空 —— 没有 ASR 证据就不出片');
  const video = marksInVideo(cap);
  const commands = results.filter((r) => r.word != null && r.ok === true);
  const rejects = results.filter((r) => r.word == null);
  if (!rejects.length) {
    throw new PlanError(1, 'capture.json 里没有「词表外被正确拒绝」那一条 —— 全片最强的鲁棒性证据缺了，拒绝出片');
  }
  if (!commands.length) throw new PlanError(1, 'capture.json 里没有识别成功的命令 —— 没有可展示的读数');

  // 展示哪些：前 N 条识别成功的命令 + 最后一次拒绝（按 capture index 排序 → 保留时间顺序）
  const chosen = commands.slice(0, shownCommands).concat([rejects[rejects.length - 1]]);
  chosen.sort((a, b) => Number(a.index) - Number(b.index));

  const segments = [];
  const events = [];
  let localFrom = 0;
  let commandNo = 0;
  for (const r of chosen) {
    const kind = r.word == null ? 'reject' : 'command';
    const gotKey = `feed${r.index}_got`;
    const anchorSec = Number(video[gotKey]);
    if (!Number.isFinite(anchorSec)) throw new PlanError(1, `capture.json 里缺 ${gotKey}（marks / marksVideoTime）`);
    const anchor = Math.round(anchorSec * fps);
    const post = kind === 'reject' ? postReject : postCommand;
    const srcFrom = anchor - pre;
    const srcTo = anchor + post;
    const frames = srcTo - srcFrom;
    if (srcFrom < 0) throw new PlanError(1, `窗口 ${gotKey} 的起点是源视频第 ${srcFrom} 帧（负数）—— marks 不对`);
    const id = kind === 'reject' ? 'reject' : `ok${commandNo}`;
    if (kind === 'command') commandNo += 1;
    const localTo = localFrom + frames;
    segments.push({
      id,
      kind,
      eventIndex: Number(r.index),
      anchorMark: gotKey,
      anchorSrcFrame: anchor,
      anchorLocalFrame: localFrom + (anchor - srcFrom),
      srcFrom,
      srcTo,
      frames,
      srcSecFrom: Number((srcFrom / fps).toFixed(3)),
      srcSecTo: Number((srcTo / fps).toFixed(3)),
      localFrom,
      localTo,
    });
    const word = r.word == null ? '' : String(r.word);
    const expect = r.expect == null ? '' : String(r.expect);
    const score = Number(r.score);
    events.push({
      index: Number(r.index),
      kind,
      segment: id,
      word,
      expect,
      heardOk: r.ok === true,
      score,
      durMs: r.dur_ms == null ? 0 : Number(r.dur_ms),
      led: r.led == null ? 0 : Number(r.led),
      line: String(r.line || ''),
      label: kind === 'reject'
        ? `no-match · best ${score.toFixed(2)} · rejected as designed`
        : `heard = ${word}`,
      frame: localFrom + (anchor - srcFrom),
      srcFrame: anchor,
    });
    localFrom = localTo;
  }
  const frames = localFrom;
  if (frames > maxFrames) {
    throw new PlanError(1, `三段窗口合计 ${frames} 帧 > 上限 ${maxFrames} 帧 —— 片子开始靠「等待」凑时长了`);
  }

  // 全量计数必须从 results 现算（分母 = 这次 take 真的喂了几条），不许写死
  const p = parsePassed(cap.passed);
  if (!p) throw new PlanError(1, `capture.json 的 passed 不是 N/M 形式（读到 ${JSON.stringify(cap.passed)}）`);
  if (p.num !== results.length || p.den !== results.length) {
    throw new PlanError(1, `capture.json 的 passed=${cap.passed} 与 results 条数 ${results.length} 对不上`);
  }
  const capture = {
    feeds: results.length,
    recognised: commands.length,
    rejected: rejects.length,
    passed: p.num,
  };

  const cfg = (cap.state && cap.state.cfg) || {};
  const threshold = Number(cfg.thr);
  if (!Number.isFinite(threshold)) throw new PlanError(1, 'capture.json 缺 state.cfg.thr（识别阈值）');
  const emuRate = Number(cap.emuRate && cap.emuRate.duringTakeEchoRate);
  if (!Number.isFinite(emuRate)) throw new PlanError(1, 'capture.json 缺 emuRate.duringTakeEchoRate（仿真速率）');

  const shown = {
    feeds: events.length,
    recognised: events.filter((e) => e.kind === 'command').length,
    rejected: events.filter((e) => e.kind === 'reject').length,
  };

  const marks = {};
  for (const [k, v] of Object.entries(video)) {
    if (k === '_derived') continue;
    marks[k] = Number(Number(v).toFixed(3));
  }

  return {
    fps,
    frames,
    seconds: Number((frames / fps).toFixed(2)),
    segments,
    events,
    capture,
    shown,
    disclaimers: {
      emuRate,
      threshold,
      note: 'THE FIRMWARE RUNS ON A WASM EMULATOR, NOT REALTIME · IDLE TIME CUT BETWEEN FEEDS',
    },
    marks,
    marksDerivedFromTrim: video._derived === true,
    maxFrames,
  };
};

/** 段表/事件/计数的自洽断言。返回错误清单（空 = 通过）。 */
const validatePlan = (plan) => {
  const errors = [];
  let acc = 0;
  for (const s of plan.segments) {
    if (s.localFrom !== acc) errors.push(`段 ${s.id} 的 localFrom=${s.localFrom}，应为上一段末帧 ${acc}`);
    const srcLen = s.srcTo - s.srcFrom;
    const localLen = s.localTo - s.localFrom;
    if (srcLen !== localLen) errors.push(`段 ${s.id} 源长 ${srcLen} ≠ 本地长 ${localLen}`);
    if (localLen !== s.frames) errors.push(`段 ${s.id} 本地长 ${localLen} ≠ frames ${s.frames}`);
    if (s.frames <= 0) errors.push(`段 ${s.id} 的 frames=${s.frames}，必须 > 0`);
    if (s.srcFrom < 0) errors.push(`段 ${s.id} 的 srcFrom=${s.srcFrom} 是负数`);
    acc = s.localTo;
  }
  if (acc !== plan.frames) errors.push(`段末帧 ${acc} ≠ frames ${plan.frames}`);
  const sum = plan.segments.reduce((n, s) => n + s.frames, 0);
  if (sum !== plan.frames) errors.push(`段长之和 ${sum} ≠ frames ${plan.frames}`);
  if (plan.frames > plan.maxFrames) errors.push(`frames ${plan.frames} > 上限 ${plan.maxFrames}`);
  if (!plan.events.some((e) => e.kind === 'reject')) errors.push('事件表里没有 kind=reject 的那一条');
  for (const e of plan.events) {
    const seg = plan.segments.find((s) => s.id === e.segment);
    if (!seg) { errors.push(`事件 ${e.index} 指向不存在的段 ${e.segment}`); continue; }
    if (!(e.frame >= seg.localFrom && e.frame < seg.localTo)) {
      errors.push(`事件 ${e.index} 的本地帧 ${e.frame} 不在段 ${e.segment} [${seg.localFrom},${seg.localTo}) 内`);
    }
  }
  if (plan.shown.feeds !== plan.events.length) errors.push(`shown.feeds=${plan.shown.feeds} ≠ 事件数 ${plan.events.length}`);
  if (plan.shown.recognised + plan.shown.rejected !== plan.shown.feeds) errors.push('shown 的 2 项之和 ≠ feeds');
  if (plan.capture.recognised + plan.capture.rejected !== plan.capture.feeds) {
    errors.push('capture 的 recognised + rejected ≠ feeds');
  }
  if (plan.capture.passed !== plan.capture.feeds) errors.push('capture.passed ≠ feeds');
  return errors;
};

const assertPlan = (plan) => {
  const errors = validatePlan(plan);
  if (errors.length) throw new PlanError(1, `段表自洽断言失败：${errors.join('；')}`);
};

// ── 输入 ───────────────────────────────────────────────────────────────────
if (!fs.existsSync(SRC)) fail(2, `缺录像：${SRC}`);
if (!fs.existsSync(CAPTURE)) fail(2, `缺 capture.json：${CAPTURE}`);
const cap = JSON.parse(fs.readFileSync(CAPTURE, 'utf8'));
if (cap.ok !== true) fail(1, 'capture.json 的 ok 不是 true —— 这次录像是失败重试里的，不能用');
if (argv.includes('--events')) {
  log('--events 是旧参数，已忽略：现在固定为 3 个事件窗口（feed0 识别 / feed1 识别 / feed4 拒绝）');
}

// ── --self-test：证明这套窗口选择与断言**能红** ────────────────────────────
if (SELF_TEST) {
  const cases = [];
  const push = (name, pass, detail) => cases.push({ name, pass, detail });
  const clone = (mut) => {
    const c = JSON.parse(JSON.stringify(cap));
    mut(c);
    return c;
  };
  // ① capture 里没有 reject 事件 → 必须退 1（片子的鲁棒性证据不能静默消失）
  try {
    const bad = clone((c) => {
      c.results = c.results.map((r) => ({ ...r, word: r.word == null ? 'ni_hao' : r.word }));
      c.passed = `${c.results.length}/${c.results.length}`;
    });
    buildPlan(bad);
    push('没有 reject 事件时必须退 1', false, 'buildPlan 没有抛错 —— 闸门瞎了');
  } catch (e) {
    const ok = e instanceof PlanError && e.code === 1;
    push('没有 reject 事件时必须退 1', ok, `code=${e.code} ${String(e.message).slice(0, 60)}`);
  }
  // ② 段长与本地帧数不相等 → 必须退 1（拼出来的段表和实际帧数不许各说各话）
  try {
    const plan = buildPlan(cap);
    plan.segments[0].localTo += 1;
    try {
      assertPlan(plan);
      push('段长与本地帧数不相等时必须退 1', false, '按不住 —— 段表错位也放行');
    } catch (e) {
      const ok = e instanceof PlanError && e.code === 1;
      push('段长与本地帧数不相等时必须退 1', ok, `code=${e.code} ${String(e.message).slice(0, 72)}`);
    }
  } catch (e) {
    push('段长与本地帧数不相等时必须退 1', false, `正样本就抛错了：${e.message}`);
  }
  // ③ 三窗口合计 > 220 帧 → 必须退 1（给「下次有人想塞长一点」用的）
  try {
    const wide = buildPlan(cap, { preFrames: 60, postCommand: 80, postReject: 100 });
    push('三窗口合计 > 220 帧时必须退 1', false, `放行了 ${wide.frames} 帧`);
  } catch (e) {
    const ok = e instanceof PlanError && e.code === 1 && /220|上限/.test(String(e.message));
    push('三窗口合计 > 220 帧时必须退 1', ok, `code=${e.code} ${String(e.message).slice(0, 60)}`);
  }
  // ④ 真实数据：正读数 = 3 窗口 / 2 识别 1 拒绝 / 每窗口 60–80 帧 / 拒绝事件落在拒绝段内
  try {
    const plan = buildPlan(cap);
    const errs = validatePlan(plan);
    const segsOk = plan.segments.every((s) => s.frames >= 60 && s.frames <= 80);
    const rejectEvent = plan.events.find((e) => e.kind === 'reject');
    const rejectSeg = plan.segments.find((s) => s.kind === 'reject');
    const inWindow = !!rejectEvent && !!rejectSeg &&
      rejectEvent.frame >= rejectSeg.localFrom && rejectEvent.frame < rejectSeg.localTo;
    push('真实 capture 的正读数', errs.length === 0 && segsOk && inWindow &&
      plan.frames <= MAX_TOTAL_FRAMES && plan.shown.feeds === 3 &&
      plan.shown.recognised === 2 && plan.shown.rejected === 1 &&
      plan.capture.feeds === 5 && plan.capture.recognised === 4 && plan.capture.rejected === 1,
    `frames=${plan.frames} seg=[${plan.segments.map((s) => s.frames).join(',')}] ` +
    `shown=${plan.shown.feeds}/${plan.shown.recognised}/${plan.shown.rejected} ` +
    `capture=${plan.capture.feeds}/${plan.capture.recognised}/${plan.capture.rejected} ` +
    `reject@local=${rejectEvent ? rejectEvent.frame : 'n/a'} errs=${errs.length}`);
  } catch (e) {
    push('真实 capture 的正读数', false, `抛错：${e.message}`);
  }
  let bad = 0;
  for (const c of cases) {
    if (!c.pass) bad += 1;
    log(`[self-test] ${c.pass ? 'PASS' : 'FAIL'} ${c.name} —— ${c.detail}`);
  }
  log(`[self-test] ${cases.length - bad}/${cases.length} 通过`);
  process.exit(bad ? 1 : 0);
}

// ── 计划 + 源探针 ──────────────────────────────────────────────────────────
let plan;
try {
  plan = buildPlan(cap);
  assertPlan(plan);
} catch (e) {
  fail(e instanceof PlanError ? e.code : 1, e.message);
}

let probe;
try {
  probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries',
    'stream=width,height,r_frame_rate,nb_frames,pix_fmt,color_range:format=duration,size', '-of', 'json', SRC], { encoding: 'utf8' }));
} catch (e) {
  fail(2, `跑不了 ffprobe（${ffprobe}）—— 环境缺工具：${String(e.message).split('\n')[0]}`);
}
const v = (probe.streams || []).find((s) => s.width);
if (!v) fail(1, '源文件没有视频流');
if (Number(v.width) !== 1080 || Number(v.height) !== 1920) fail(1, `源不是 1080×1920（是 ${v.width}×${v.height}）`);
const srcFrames = Number(v.nb_frames);
const lastSeg = plan.segments[plan.segments.length - 1];
if (lastSeg.srcTo > srcFrames) fail(1, `最后一段要取到源第 ${lastSeg.srcTo} 帧，源只有 ${srcFrames} 帧`);
const srcFps = /^(\d+)\/(\d+)$/.test(String(v.r_frame_rate))
  ? Number(String(v.r_frame_rate).split('/')[0]) / Number(String(v.r_frame_rate).split('/')[1])
  : Number(v.r_frame_rate);
if (Math.abs(srcFps - FPS) > 1e-6) fail(1, `源帧率 ${srcFps} ≠ ${FPS}`);

const summary = [
  `源：stage-en.mp4 ${srcFrames} 帧 / ${Number(probe.format.duration).toFixed(2)} s / ${v.width}×${v.height} @ ${srcFps} fps`,
  ...plan.segments.map((s) => `段 ${s.id.padEnd(6)} src ${s.srcFrom}–${s.srcTo} (${s.frames} 帧, ${s.srcSecFrom}–${s.srcSecTo} s) ` +
    `local ${s.localFrom}–${s.localTo} · 锚点 ${s.anchorMark} @${s.anchorSrcFrame} (+${s.anchorLocalFrame - s.localFrom})`),
  `frames ${plan.frames}（≤${MAX_TOTAL_FRAMES}）/ ${plan.seconds} s；事件 ${plan.events.length} 条` +
  `（${plan.shown.recognised} 识别 + ${plan.shown.rejected} 拒绝）`,
  `capture 全量：${plan.capture.feeds} 次喂入 = ${plan.capture.recognised} 识别 + ${plan.capture.rejected} 拒绝，通过 ${plan.capture.passed}/${plan.capture.feeds}`,
  `阈值 ${plan.disclaimers.threshold} · 仿真速率 ${plan.disclaimers.emuRate}×` +
  (plan.marksDerivedFromTrim ? '（marks 由 marksVideoTime 缺失时按 trim 偏移换算）' : ''),
];

if (CHECK) {
  for (const line of summary) log(line);
  log(`--check：只打印度量，未写盘`);
  process.exit(0);
}

// ── 三段裁切 → 编码（参数完全一致）→ concat ───────────────────────────────
try {
  execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' });
} catch (e) {
  fail(2, `跑不了 ffmpeg（${ffmpeg}）—— 环境缺工具`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcb-auto-sim-'));
const encodeArgs = (fromFrame, toFrame, outFile) => ['-y', '-hide_banner', '-loglevel', 'error',
  '-ss', (fromFrame / FPS).toFixed(6), '-i', SRC, '-an',
  '-c:v', 'libx264', '-crf', '20', '-preset', 'medium',
  '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  '-r', String(FPS), '-frames:v', String(toFrame - fromFrame), '-movflags', '+faststart', outFile];
const probeFrames = (file) => {
  const p = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries',
    'stream=width,height,r_frame_rate,nb_frames,pix_fmt,color_range', '-of', 'json', file], { encoding: 'utf8' }));
  return (p.streams || []).find((s) => s.width) || null;
};

const segFiles = [];
try {
  for (const s of plan.segments) {
    const f = path.join(tmp, `seg-${s.id}.mp4`);
    execFileSync(ffmpeg, encodeArgs(s.srcFrom, s.srcTo, f), { stdio: 'inherit' });
    const sp = probeFrames(f);
    if (!sp) fail(1, `段 ${s.id} 编出来没有视频流`);
    if (Number(sp.nb_frames) !== s.frames) {
      fail(1, `段 ${s.id} 帧数对不上：期望 ${s.frames}，实际 ${sp.nb_frames}（裁切没落在帧边界上）`);
    }
    s.encodedFrames = Number(sp.nb_frames);
    segFiles.push(f);
    log(`  编码段 ${s.id}: src ${s.srcFrom}–${s.srcTo} → ${sp.nb_frames} 帧`);
  }
  fs.mkdirSync(path.dirname(DST), { recursive: true });
  const listFile = path.join(tmp, 'concat.txt');
  fs.writeFileSync(listFile, segFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
  execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0',
    '-i', listFile, '-c', 'copy', '-movflags', '+faststart', DST], { stdio: 'inherit' });
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 临时目录清理失败不影响产物 */ }
}

const ov = probeFrames(DST);
if (!ov) fail(1, '导数没有视频流');
if (Number(ov.nb_frames) !== plan.frames) {
  fail(1, `导数帧数对不上：期望 ${plan.frames}，实际 ${ov.nb_frames}（拼接丢/补帧了）`);
}
if (Number(ov.width) !== 1080 || Number(ov.height) !== 1920) fail(1, `导数不是 1080×1920（是 ${ov.width}×${ov.height}）`);
if (ov.pix_fmt !== 'yuv420p') fail(1, `导数像素格式 ${ov.pix_fmt} ≠ yuv420p`);
if (String(ov.color_range) !== 'tv') fail(1, `导数 color_range=${ov.color_range} ≠ tv`);

const manifest = {
  schema: 'pcb-auto.sim-chapter/1',
  source: {
    file: 'esp32s3-mic-sim/video-material/stage-en/stage-en.mp4',
    sha256: sha(SRC),
    captureSha256: sha(CAPTURE),
    fps: FPS,
    srcFrames,
    srcSeconds: Number(probe.format.duration),
    marksBasis: 'source-video-seconds (capture marks + 0.25 s trim, machine-written in capture.json.marksVideoTime)',
  },
  fps: FPS,
  frames: plan.frames,
  seconds: plan.seconds,
  capturePolicy: 'three event windows (feed0 recognition, feed1 recognition, feed4 rejection); idle time between feeds is cut',
  segments: plan.segments,
  cuts: plan.segments.slice(1).map((s) => s.localFrom),
  staticBudgetFrames: STATIC_BUDGET_FRAMES,
  events: plan.events,
  capture: plan.capture,
  shown: plan.shown,
  // 喂给固件的语音不是真人录音，是本机 SAPI 合成的 —— 证据在
  // esp32s3-mic-sim/verify-asr.md：「本机 Windows SAPI 中文女声 TTS」、
  // 「SAPI `Microsoft Huihui Desktop`」（firmware/asr/gen_tts.ps1）。
  voice: { engine: 'SAPI TTS', voice: 'Huihui', source: 'esp32s3-mic-sim/verify-asr.md' },
  // 兼容旧组件：recognised/rejected 读的是「片子里实际展示的」数，不是全 take 的数
  recognised: plan.shown.recognised,
  rejected: plan.shown.rejected,
  marks: plan.marks,
  disclaimers: plan.disclaimers,
  derivative: {
    file: 'public/showcase/sim.mp4',
    bytes: fs.statSync(DST).size,
    sha256: sha(DST),
    frames: Number(ov.nb_frames),
    width: Number(ov.width),
    height: Number(ov.height),
    pixFmt: ov.pix_fmt,
    colorRange: ov.color_range,
  },
  generatedAt: new Date().toISOString(),
};
fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);

for (const line of summary) log(line);
log(`写入 ${path.relative(REPO, DST)}（${(fs.statSync(DST).size / 1e6).toFixed(2)} MB / ${ov.nb_frames} 帧 / ${ov.pix_fmt} / ${ov.color_range}）`);
log(`写入 ${path.relative(REPO, MANIFEST)}：${plan.frames} 帧 = ${plan.seconds} s，切点 ${manifest.cuts.join(', ')}，` +
  `展示 ${plan.shown.recognised} 识别 + ${plan.shown.rejected} 拒绝（全 take ${plan.capture.feeds} 次喂入）`);
