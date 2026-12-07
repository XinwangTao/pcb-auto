#!/usr/bin/env node
/**
 * make-replay.mjs —— 一条命令把「一次真实构建」做成 Agent 回放成片（含配乐与两道闸门）。
 *
 * 步骤（任一失败即停，并指名下一步该看哪个文件）：
 *   1) 提取：  build-replay.mjs           out/<run>/* → video/public/replay/<slug>.json + frames/
 *   2) 数据闸门 check-replay.mjs          R1–R8 不变量 + 确定性复跑
 *   3) 自检：  check-replay.mjs --self-test   4 份内存坏样本必须全被抓到（证明闸门会红）
 *   4) 分镜表：shots.mjs                  → replay/out/shots.json（渲染层同一份 buildShotPlan）
 *   5) 配乐：  make-score.py              → video/public/replay/<slug>.wav（48 kHz 立体声）
 *   6) 渲染：  3 个比例（9:16 / 16:9 / 1:1），Remotion + 系统 Chrome
 *   7) 混音：  ffmpeg 重编码封装（h264 yuv420p **tv** + bt709 + aac 192k 48k 立体声 + faststart）
 *              注意：源是 yuvj420p + pc，**不能 -c:v copy**，copy 会把错误的色彩范围带进成片。
 *   8) 成片闸门 check-film.py             --props --shots --lufs -15（F1–F6）
 *   9) 清单：  replay/out/manifest.json
 *
 * 为什么钉住一次 run：这台机器的流水线在持续产出新 run，glob「最新」会让片子里的每个数字
 * 在两次渲染之间漂移。默认钉住下面这个 run；它被 cleanup.ps1 清掉时**退 2 并列出还能用的 run**，
 * 不会静默换成「最新」。
 *
 * 用法：
 *   node video/replay/make-replay.mjs                 # 全流程（提取→渲染→混音→两道闸门）
 *   node video/replay/make-replay.mjs --only 9x16     # 只做一个比例
 *   node video/replay/make-replay.mjs --skip-render   # 用已有原始 mp4，只跑混音+成片闸门
 *   node video/replay/make-replay.mjs --skip-build    # 跳过 1–5 步，用现有 JSON/配乐
 *   node video/replay/make-replay.mjs --check         # 只打印计划，不执行
 *
 * 退出码（仓库契约，一码一义）：0 全过 / 1 有步骤失败（闸门红或渲染失败）/ 2 环境或输入缺失。
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// 路径里有中文：必须用 fileURLToPath 解码，直接读 URL.pathname 会拿到 %E9%99%B6… 这种
const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..'); // pcb-auto/video
const REPO = path.resolve(VIDEO, '..'); // pcb-auto
const OUT = path.join(HERE, 'out');
const RAW = path.join(OUT, 'raw');
const PUBLIC = path.join(VIDEO, 'public', 'replay');

const PINNED_RUN = 'ESP32S3_Wireless_Mic_V6a_V4-20261129-173039';
const ASPECTS = [
  { id: 'AgentReplay-9x16', tag: '9x16', w: 1080, h: 1920 },
  { id: 'AgentReplay-16x9', tag: '16x9', w: 1920, h: 1080 },
  { id: 'AgentReplay-1x1', tag: '1x1', w: 1080, h: 1080 },
];
const CHROME = process.env.REMOTION_CHROME || 'C:\\Users\\UserX\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe';
const LUFS = -15.0;

// ── 工具路径：一律从环境变量 / PATH 解析，**不写本机绝对路径** ──────────────
// （`test/dev-path-scan.mjs` 把写死的 node/ffmpeg 安装目录判成功能级问题；
//  写死了换台机器也跑不了。这里 node 用自身可执行文件所在目录，其余走 which。）
const which = (name) => {
  const dirs = String(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32'
    ? String(process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean)
    : [''];
  for (const d of dirs) {
    for (const e of exts) {
      for (const cand of [path.join(d, `${name}${e}`), path.join(d, `${name}${e.toLowerCase()}`)]) {
        if (fs.existsSync(cand)) return cand;
      }
    }
  }
  return null;
};
const NODE_DIR = process.env.REPLAY_NODE_DIR || path.dirname(process.execPath);
const FFMPEG = process.env.REEL_FFMPEG || which('ffmpeg');
const FFPROBE = process.env.REEL_FFPROBE || which('ffprobe');
const PYTHON = process.env.REPLAY_PYTHON || which('python') || which('python3');

// ── CLI ────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const opt = (name, def = null) => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0) {
    const v = argv[i + 1];
    return v && !v.startsWith('--') ? v : true;
  }
  return def;
};
const RUN = (() => {
  const r = opt('run');
  if (typeof r === 'string') return r;
  return `out/${PINNED_RUN}`;
})();
const ONLY = opt('only', null);
const SKIP_RENDER = !!opt('skip-render', false);
const SKIP_BUILD = !!opt('skip-build', false);
const DRY = !!opt('check', false);

const log = (...a) => console.log(...a);
const fail = (code, msg) => {
  console.error(`[make-replay] ${msg}`);
  process.exit(code);
};

// ── 环境 ───────────────────────────────────────────────────────────────────
process.env.Path = `${NODE_DIR};${process.env.Path || process.env.PATH || ''}`;
for (const [name, p, hint] of [
  ['chrome', CHROME, 'REMOTION_CHROME=<浏览器可执行文件>'],
  ['ffmpeg', FFMPEG, 'REEL_FFMPEG=<ffmpeg 路径> 或把它放进 PATH'],
  ['ffprobe', FFPROBE, 'REEL_FFPROBE=<ffprobe 路径> 或把它放进 PATH'],
  ['python', PYTHON, 'REPLAY_PYTHON=<python 路径> 或把它放进 PATH'],
]) {
  if (!p || !fs.existsSync(p)) fail(2, `缺 ${name}：${p || '(未找到)'}（可设 ${hint}）`);
}

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const rel = (p) => path.relative(REPO, p).split(path.sep).join('/');

/** 子进程：stdout 透传；非 0 退出码按调用方决定是「失败(1)」还是「环境(2)」。 */
const run = (cmd, args, cwd = REPO) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  if (r.error) fail(2, `跑不起来：${cmd} ${r.error.message}`);
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr && r.status !== 0) process.stderr.write(r.stderr);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

/** 从子进程 stdout 里抠出 JSON（--json 是多行 pretty，可能混着人话）。 */
const parseJsonOut = (stdout) => {
  const t = String(stdout || '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch { /* fallthrough */ }
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
  }
  return null;
};

// ── 0. 检查 run ────────────────────────────────────────────────────────────
const runDir = path.resolve(REPO, RUN);
if (!SKIP_BUILD) {
  const REQUIRED = ['_run.json', '_log.json', '_design.snapshot.json', 'Gerber.zip', 'BOM.xlsx', 'PnP.csv', 'Netlist.json', 'TestPoints.xlsx', 'Board.pdf'];
  if (!fs.existsSync(runDir)) {
    const avail = fs.existsSync(path.join(REPO, 'out'))
      ? fs.readdirSync(path.join(REPO, 'out'), { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(REPO, 'out', d.name, '_run.json')))
        .map((d) => d.name)
        .sort()
      : [];
    fail(2, `run 目录不存在：${RUN}\n还能用的 run（有 _run.json）：\n  ${avail.slice(-20).join('\n  ')}`);
  }
  const missing = REQUIRED.filter((f) => !fs.existsSync(path.join(runDir, f)));
  if (missing.length) fail(2, `run 里缺文件：${missing.join(', ')}（在 ${RUN}）`);
  log(`[run] ${path.basename(runDir)}`);
}

if (DRY) {
  log(`[check] 计划：提取 → 数据闸门(+self-test) → 分镜表 → 配乐(${LUFS} LUFS) → 渲染 ${ONLY || '3 个比例'} → 混音 → 成片闸门 → manifest`);
  process.exit(0);
}

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(RAW, { recursive: true });
const manifest = {
  schema: 'pcb-auto.agent-replay-manifest/1',
  run: path.basename(runDir),
  startedAt: new Date().toISOString(),
  aspects: [],
  gates: {},
};

// ── 1. 提取 ────────────────────────────────────────────────────────────────
if (!SKIP_BUILD) {
  log('[1/8] 提取（run 产物 → public/replay/<slug>.json + frames/）');
  const r = run(process.execPath, ['video/replay/build-replay.mjs', '--run', RUN]);
  if (r.status !== 0) fail(r.status === 2 ? 2 : 1, `提取失败（exit ${r.status}）`);
} else {
  log('[1/8] 跳过提取（--skip-build）');
}

// 找到这次 run 对应的 JSON（避免拿错成别的片的 props）
const jsons = fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.json'));
const ours = jsons.find((f) => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(PUBLIC, f), 'utf8'));
    return j?.source?.run === path.basename(runDir);
  } catch {
    return false;
  }
});
if (!ours) fail(2, `video/public/replay/ 里没有 source.run=${path.basename(runDir)} 的 JSON（有：${jsons.join(', ')}）`);
const propsPath = path.join(PUBLIC, ours);
const propsRel = rel(propsPath);
const propsFromVideo = path.relative(VIDEO, propsPath).split(path.sep).join('/');
const data = JSON.parse(fs.readFileSync(propsPath, 'utf8'));
const slug = data.slug;
manifest.props = { file: propsRel, sha256: sha256(propsPath), slug };
log(`[props] ${propsRel}  slug=${slug}  ${data.timeline.totalFrames} 帧 @ ${data.timeline.fps}fps`);

// ── 2. 数据闸门（+ 它自己的自检）──────────────────────────────────────────
// check-replay.mjs 的输出契约是「人话 + 退出码」，没有 JSON 汇总，所以这里按
// **稳定子串** 判（AGENTS.md：闸门只锚稳定子串，不锚整句散文）。
log('[2/8] 数据闸门（check-replay.mjs）');
{
  const r = run(process.execPath, ['--no-warnings', 'video/replay/check-replay.mjs', '--file', propsRel], REPO);
  const out = String(r.stdout || '');
  if (r.status !== 0 || !out.includes('[check-replay] PASS')) {
    fail(1, `数据闸门没过（exit ${r.status}）：${(out || String(r.stderr || '')).slice(-700)}`);
  }
  const m = /timeline\s+(\d+) frames @ ([\d.]+)fps = ([\d.]+) s/.exec(out);
  manifest.gates.data = {
    ok: true,
    totalFrames: m ? Number(m[1]) : null,
    fps: m ? Number(m[2]) : null,
    seconds: m ? Number(m[3]) : null,
    raw: out.trim().split('\n').slice(0, 9),
  };
  log(`[2/8] 数据闸门过：${m ? `${m[1]} 帧 @ ${m[2]}fps = ${m[3]}s` : 'PASS'}`);
}
log('[2/8] 数据闸门自检（4 份坏样本必须被抓到）');
{
  const r = run(process.execPath, ['--no-warnings', 'video/replay/check-replay.mjs', '--self-test'], REPO);
  const out = String(r.stdout || '');
  if (r.status !== 0 || !out.includes('SELF-TEST PASS')) {
    fail(1, `数据闸门自检没过（exit ${r.status}）：${(out || String(r.stderr || '')).slice(-700)}`);
  }
  manifest.gates.dataSelfTest = { ok: true, line: out.trim().split('\n').pop() };
}

// ── 3. 分镜表 ──────────────────────────────────────────────────────────────
log('[3/8] 分镜表（shots.mjs，与渲染层同一份 buildShotPlan）');
const shotsPath = path.join(OUT, 'shots.json');
{
  const r = run(process.execPath, ['--no-warnings', 'video/replay/shots.mjs', '--props', propsFromVideo, '--out', rel(shotsPath)], REPO);
  if (r.status !== 0) fail(r.status === 2 ? 2 : 1, `分镜表生成失败（exit ${r.status}）`);
  const sj = parseJsonOut(r.stdout);
  if (!sj) fail(1, '分镜表输出不是 JSON');
  manifest.shots = { file: rel(shotsPath), cuts: sj.cuts, shots: (sj.shots || []).length };
  log(`[3/8] ${(sj.shots || []).length} 个镜头 / ${(sj.cuts || []).length} 个切点：${(sj.cuts || []).join(',')}`);
}

// ── 4. 配乐 ────────────────────────────────────────────────────────────────
log('[4/8] 配乐（make-score.py，事件点取自同一份 timeline）');
const scorePath = path.join(PUBLIC, `${slug}.wav`);
{
  const r = run(PYTHON, ['replay/make-score.py', '--props', propsFromVideo, '--out',
    path.relative(VIDEO, scorePath).split(path.sep).join('/'), '--lufs', String(LUFS), '--json'], VIDEO);
  if (r.status !== 0) fail(r.status === 2 ? 2 : 1, `配乐失败（exit ${r.status}）`);
  const rep = parseJsonOut(r.stdout) || {};
  manifest.score = { file: rel(scorePath), ...rep };
  log(`[4/8] 配乐 ${rep.seconds}s，实测 ${rep.measuredLufs} LUFS / TP ${rep.measuredTruePeak} dBTP（目标 ${LUFS}）`);
}

// ── 5–7. 渲染 / 混音 ───────────────────────────────────────────────────────
const targets = ASPECTS.filter((a) => !ONLY || a.tag === ONLY);
if (!targets.length) fail(2, `--only ${ONLY} 不是 9x16 / 16x9 / 1x1`);

for (const a of targets) {
  const raw = path.join(RAW, `agent-replay-${a.tag}.mp4`);
  const muxed = path.join(OUT, `agent-replay-${a.tag}-score.mp4`);

  if (!SKIP_RENDER) {
    log(`[5/8] 渲染 ${a.id} ${a.w}x${a.h}`);
    const r = run(process.execPath, [
      'node_modules/@remotion/cli/remotion-cli.js', 'render', 'replay/src/entry.js', a.id,
      path.relative(VIDEO, raw).split(path.sep).join('/'), `--props=${propsFromVideo}`,
      `--browser-executable=${CHROME}`, '--codec=h264', '--log=error',
    ], VIDEO);
    if (r.status !== 0) fail(1, `渲染失败 ${a.id}（exit ${r.status}）`);
  } else if (!fs.existsSync(raw)) {
    fail(2, `--skip-render 但缺 ${rel(raw)}`);
  }

  log(`[6/8] 混音 ${a.tag}（重编码：yuv420p + tv + bt709 + aac 192k）`);
  {
    const r = run(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', raw, '-i', scorePath,
      '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'libx264', '-crf', '18', '-preset', 'medium',
      '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-shortest', '-movflags', '+faststart', muxed,
    ]);
    if (r.status !== 0) fail(1, `混音失败 ${a.tag}（exit ${r.status}）`);
  }

  manifest.aspects.push({
    composition: a.id, tag: a.tag, width: a.w, height: a.h,
    raw: { file: rel(raw), bytes: fs.statSync(raw).size },
    video: { file: rel(muxed), bytes: fs.statSync(muxed).size, sha256: sha256(muxed) },
  });
}

// ── 8. 成片闸门 ────────────────────────────────────────────────────────────
log('[8/8] 成片闸门（check-film.py --props --shots）');
let filmFailed = 0;
for (const a of manifest.aspects) {
  const r = run(PYTHON, ['video/reel/check-film.py', '--video', a.video.file,
    '--props', manifest.props.file, '--shots', rel(shotsPath), '--lufs', String(LUFS), '--json'], REPO);
  const res = parseJsonOut(r.stdout);
  a.filmGate = res || { ok: false, exit: r.status, raw: String(r.stderr || '').slice(-800) };
  if (!res || res.ok !== true) {
    filmFailed += 1;
    const reds = (res?.checks || []).filter((c) => !c.ok).map((c) => `${c.id}: ${c.actual} (expect ${c.expect})`);
    console.error(`[fail] 成片闸门 ${a.tag}：${reds.join(' | ') || String(r.stderr || '').slice(-500)}`);
  } else {
    log(`[8/8] ${a.tag} 过：shots=${res.shotCount} cuts=${res.cuts.length} longest=${res.maxShotFrames}f `
      + `worstStill=${res.worstStillRun}f lufs=${res.audio?.lufs} tp=${res.audio?.truePeak} tail=${res.tailMotion}`);
  }
}

manifest.finishedAt = new Date().toISOString();
manifest.ok = filmFailed === 0;
fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
log(`\n[make-replay] ${manifest.ok ? 'OK' : 'FAIL'}  ${manifest.aspects.length} 个比例 → ${rel(OUT)}`);
log(`[make-replay] manifest: ${rel(path.join(OUT, 'manifest.json'))}`);
process.exit(manifest.ok ? 0 : 1);
