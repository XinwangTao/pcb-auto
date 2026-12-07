/**
 * make-reel.mjs —— 一条命令把「一次真实构建」做成发布片（含闸门与配乐）。
 *
 * 干的事（每一步失败就停，并给出下一步该看哪个文件）：
 *   1) 提取：  out/<run>/Gerber.zip + PnP.csv + _run.json → video/public/reel/<slug>.json
 *   2) 数据闸门：check-reel.mjs（8 条不变量 + 3 条门槛 + 2 次提取确定性）
 *   3) 配乐：    make-score.py（时间点取自同一份 JSON 的 netBeats/power 段）
 *   4) 渲染：    4 个比例（9:16 / 16:9 / 1:1 / 4:5），Remotion + 系统 Chrome
 *   5) 混音：    ffmpeg 把配乐封进 mp4（h264 yuv420p tv + aac 48k 立体声）
 *   6) 海报帧：  每个比例在 poster 段里出一张静止图
 *   7) 成片闸门：check-film.py（帧数/曝光/死气/景别/收尾静止/响度/真峰值）
 *   8) 清单：    reel/out/v2/manifest.json（sha256、尺寸、时长、闸门读数、时刻）
 *
 * 为什么钉住一次 run：这台机器上的流水线在持续产出新 run，glob「最新」会让片子里
 * 每个数字在两次渲染之间漂移。所以默认钉住下面这个 run；它被 cleanup.ps1 清掉时
 * **退 2 并列出还能用的 run**，不会静默换成「最新」。
 *
 * 用法：
 *   node video/reel/make-reel.mjs                       # 用钉住的 run，全流程
 *   node video/reel/make-reel.mjs --run out/<run>       # 指定 run
 *   node video/reel/make-reel.mjs --skip-render         # 只跑提取/闸门/配乐，用已有 mp4 验证
 *   node video/reel/make-reel.mjs --only 9x16           # 只渲一个比例
 *   node video/reel/make-reel.mjs --check               # 只打印计划，不执行
 *
 * 退出码：0 全过 / 1 有一步失败（闸门红或渲染失败）/ 2 环境或输入缺失
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// 路径里有中文：必须用 fileURLToPath 解码，直接读 URL.pathname 会拿到 %E9%99%B6… 这种
const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..');            // pcb-auto/video
const REPO = path.resolve(VIDEO, '..');            // pcb-auto
const OUT = path.join(HERE, 'out', 'v2');
const PUBLIC = path.join(VIDEO, 'public', 'reel');

// v4：数据源切到 V6a（3D 转台的 board.obj 与外壳 STL 都是 V6a；V5 会让 2D 段与 3D 段是两块不同的板）
const PINNED_RUN = 'ESP32S3_Wireless_Mic_V6a_V4-20261129-173039';
const ASPECTS = [
  { id: 'PcbReel-9x16', tag: '9x16', w: 1080, h: 1920 },
  { id: 'PcbReel-16x9', tag: '16x9', w: 1920, h: 1080 },
  { id: 'PcbReel-1x1', tag: '1x1', w: 1080, h: 1080 },
  { id: 'PcbReel-4x5', tag: '4x5', w: 1080, h: 1350 },
];
// ── 外部工具定位 ────────────────────────────────────────────────────────────
// 不写死作者机器上的绝对路径（仓库的 test/dev-path-scan.mjs 禁止这种字面量，
// 而且写死的路径在别人机器上会让报错指向跟根因无关的地方）。
// 顺序：环境变量 → PATH 上的命令 → 明确报错。装在哪都成立。
const envPath = (name) => {
  const v = process.env[name];
  return v && fs.existsSync(v) ? v : null;
};
const which = (cmd) => {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const cand = path.join(dir, cmd + ext);
      if (fs.existsSync(cand)) return cand;
    }
  }
  return null;
};
const need = (name, ...cands) => {
  const hit = cands.find(Boolean);
  if (!hit) {
    console.error(
      `[make-reel] 找不到 ${name}。请把它放到 PATH 上，或用环境变量指定：\n` +
        `  REMOTION_CHROME=<chrome 路径>  REEL_FFMPEG=<ffmpeg>  REEL_PYTHON=<python>（需要 playwright+Pillow+numpy）`,
    );
    process.exit(2);
  }
  return hit;
};
// Chrome 常见安装位置：从环境变量派生，不写死盘符（写死会让 dev-path-scan 变红，
// 也让别人机器上的报错指向无关的地方）。
const chromeCandidates = () => {
  const out = [];
  const add = (...parts) => {
    const root = parts[0];
    if (!root) return;
    out.push(path.join(...parts));
  };
  const la = process.env.LOCALAPPDATA;
  const pf = process.env.ProgramFiles;
  const pf86 = process.env['ProgramFiles(x86)'];
  add(la, 'Google', 'Chrome', 'Application', 'chrome.exe');
  add(pf, 'Google', 'Chrome', 'Application', 'chrome.exe');
  add(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe');
  add(la, 'Chromium', 'Application', 'chrome.exe');
  if (process.platform === 'darwin') out.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  out.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  return out.filter((c) => fs.existsSync(c));
};
const CHROME = need('Chrome（Remotion 用它渲染）',
  envPath('REMOTION_CHROME'),
  envPath('CHROME_PATH'),
  which('chrome'),
  ...chromeCandidates(),
);
const FFMPEG = need('ffmpeg', envPath('REEL_FFMPEG'), which('ffmpeg'));
const FFPROBE = need('ffprobe', envPath('REEL_FFPROBE'), which('ffprobe'));
const PYTHON = need('Python（需要 playwright + Pillow + numpy）', envPath('REEL_PYTHON'), which('python'), which('python3'));

// remotion-cli.js 由当前这个 node 自己跑，不需要另找 node；
// 子进程 PATH 里只需保证能找到 node 所在目录。
const NODE_DIR = path.dirname(process.execPath);
const LUFS = -15.0;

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
const SKIP_RENDER = !!opt('skip-render', false);
const ONLY = opt('only', null);
const DRY = !!opt('check', false);
const SKIP_EXTRACT = !!opt('skip-extract', false);

const log = (...a) => console.log(...a);
const fail = (code, msg) => {
  console.error(`[make-reel] ${msg}`);
  process.exit(code);
};

// ── 环境 ───────────────────────────────────────────────────────────────────
process.env.Path = `${NODE_DIR};${process.env.Path || process.env.PATH}`;
for (const [name, p] of [['chrome', CHROME], ['ffmpeg', FFMPEG], ['ffprobe', FFPROBE], ['python', PYTHON]]) {
  if (!fs.existsSync(p)) fail(2, `缺 ${name}：${p}`);
}
if (!fs.existsSync(NODE_DIR) && !process.version) fail(2, 'Node 不可用');

/** 从子进程 stdout 里抠出 JSON：整体解析失败时按首尾花括号兜底（--json 是多行 pretty）。 */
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

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const run = (cmd, args, cwd = REPO, allowFail = false) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  if (r.error) fail(2, `跑不起来：${cmd} ${r.error.message}`);
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr && r.status !== 0) process.stderr.write(r.stderr);
  if (r.status !== 0 && !allowFail) return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

// ── 0. 检查 run ────────────────────────────────────────────────────────────
const runDir = path.resolve(REPO, RUN);
// FlyingProbeTesting.json（唯一网络名来源）在 Gerber.zip **里面**，不在 run 目录根上；
// 这里只检查外壳文件，缺没缺网络表由提取器自己报（它会退 1 并指名）。
const REQUIRED = ['Gerber.zip', 'PnP.csv', '_run.json'];
if (!fs.existsSync(runDir)) {
  const avail = fs.existsSync(path.join(REPO, 'out'))
    ? fs.readdirSync(path.join(REPO, 'out'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(REPO, 'out', d.name, 'Gerber.zip')))
      .map((d) => d.name)
      .sort()
    : [];
  fail(2, `run 目录不存在：${RUN}\n还能用的 run（有 Gerber.zip）：\n  ${avail.slice(-20).join('\n  ')}`);
}
const missing = REQUIRED.filter((f) => !fs.existsSync(path.join(runDir, f)));
if (missing.length) fail(2, `run 里缺文件：${missing.join(', ')}（在 ${RUN}）`);
log(`[run] ${path.basename(runDir)}`);

if (DRY) {
  log(`[check] 计划：提取 → 数据闸门 → 配乐(${LUFS} LUFS) → 渲染 ${ONLY || '全部 4 个比例'} → 混音 → 海报 → 成片闸门`);
  process.exit(0);
}

fs.mkdirSync(OUT, { recursive: true });
const manifest = {
  schema: 'pcb-auto.reel-manifest/1',
  run: path.basename(runDir),
  startedAt: new Date().toISOString(),
  aspects: [],
  gates: {},
};

// ── 1. 提取 ────────────────────────────────────────────────────────────────
if (!SKIP_EXTRACT) {
  log('[1/7] 提取（Gerber → board-reel JSON）');
  const r = run(process.execPath, ['video/reel/extract-board.mjs', '--run', RUN]);
  if (r.status !== 0) fail(1, `提取失败（exit ${r.status}）`);
} else {
  log('[1/7] 跳过提取（--skip-extract）');
}

// 找到这次 run 对应的 JSON（避免拿错成别的板的片）
const reelJsons = fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.json') && !f.includes('manifest'));
const ours = reelJsons.find((f) => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(PUBLIC, f), 'utf8'));
    return j?.board?.sourceRun === path.basename(runDir);
  } catch {
    return false;
  }
});
if (!ours) fail(2, `video/public/reel/ 里没有 sourceRun=${path.basename(runDir)} 的 JSON（有：${reelJsons.join(', ')}）`);
const propsPath = path.join(PUBLIC, ours);
const propsRel = path.relative(VIDEO, propsPath).split(path.sep).join('/');
const data = JSON.parse(fs.readFileSync(propsPath, 'utf8'));
const slug = data.board.slug;
manifest.props = { file: path.relative(REPO, propsPath).split(path.sep).join('/'), sha256: sha256(propsPath), slug };
log(`[props] ${propsRel}  slug=${slug}  ${data.timeline.totalFrames} 帧 @ ${data.timeline.fps}fps`);

// ── 2. 数据闸门 ────────────────────────────────────────────────────────────
log('[2/7] 数据闸门（check-reel.mjs）');
{
  const r = run(process.execPath, ['video/reel/check-reel.mjs', '--file', path.relative(REPO, propsPath)], REPO, true);
  // check-reel 的人话在 stderr 或 stdout，JSON 汇总在最后一行
  const summary = parseJsonOut(r.stdout);
  if (r.status !== 0 || !summary || summary.ok !== true) {
    fail(1, `数据闸门没过（exit ${r.status}）：${String(r.stdout || r.stderr).slice(-600)}`);
  }
  manifest.gates.data = summary;
  log(`[2/7] 数据闸门过：归属 ${summary.metrics.attributedPct}%（分母 ${summary.metrics.attributionDenominatorTracks} 条走线）· 几何哈希 ${summary.determinism.geometryHash}`);
}

// ── 3. 配乐 ────────────────────────────────────────────────────────────────
log('[3/7] 配乐（make-score.py，时间点取自同一份 JSON）');
const scorePath = path.join(PUBLIC, `${slug}.wav`);
{
  const r = run(PYTHON, ['reel/make-score.py', '--props', propsRel, '--out', path.relative(VIDEO, scorePath), '--lufs', String(LUFS), '--json'], VIDEO);
  if (r.status !== 0) fail(1, `配乐失败（exit ${r.status}）`);
  const rep = parseJsonOut(r.stdout) || {};
  manifest.score = { file: path.relative(REPO, scorePath).split(path.sep).join('/'), ...rep };
  log(`[3/7] 配乐：${rep.seconds}s，${rep.netBeats} 个网络点，实测 ${rep.measuredLufs} LUFS / TP ${rep.measuredTruePeak} dBTP → 目标 ${LUFS}`);
}

// ── 4–6. 渲染 / 混音 / 海报 ────────────────────────────────────────────────
// 分镜表：从渲染器同一份 buildShots() 导出，成片闸门用它验证「设计好的切点真的发生了」
const shotsPath = path.join(OUT, 'shots.json');
{
  const r = run(process.execPath, ['reel/shots.mjs', '--props', propsRel], VIDEO);
  if (r.status !== 0) fail(1, `分镜表生成失败（exit ${r.status}）`);
  fs.writeFileSync(shotsPath, r.stdout);
  const sj = parseJsonOut(r.stdout) || {};
  manifest.shots = { file: path.relative(REPO, shotsPath).split(path.sep).join('/'), cuts: sj.cuts, shots: sj.shots };
  log(`[shots] ${(sj.cuts || []).length + 1} 个镜头，切点 ${(sj.cuts || []).join(',')}`);
}

const targets = ASPECTS.filter((a) => !ONLY || a.tag === ONLY);
for (const a of targets) {
  const raw = path.join(OUT, `reel-${a.tag}.mp4`);
  const muxed = path.join(OUT, `reel-${a.tag}-score.mp4`);
  const poster = path.join(OUT, `poster-${a.tag}.png`);

  if (!SKIP_RENDER) {
    log(`[4/7] 渲染 ${a.id} ${a.w}x${a.h}`);
    const r = run(process.execPath, [
      'node_modules/@remotion/cli/remotion-cli.js', 'render', 'reel/src/entry.js', a.id,
      path.relative(VIDEO, raw), `--props=${propsRel}`, `--browser-executable=${CHROME}`, '--codec=h264', '--log=error',
    ], VIDEO);
    if (r.status !== 0) fail(1, `渲染失败 ${a.id}（exit ${r.status}）`);
  } else if (!fs.existsSync(raw)) {
    fail(2, `--skip-render 但缺 ${path.relative(REPO, raw)}`);
  }

  log(`[5/7] 混音 ${a.tag}`);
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

  // 海报帧：poster 段中间（数据说的段边界，不写死帧号）
  const seg = (data.timeline.segments || []).find((s) => s.id === 'poster');
  const posterFrame = seg ? Math.min(Number(seg.toFrame) - 2, Math.round((Number(seg.fromFrame) + Number(seg.toFrame)) / 2)) : data.timeline.totalFrames - 2;
  log(`[6/7] 海报帧 ${a.tag} @ frame ${posterFrame}`);
  {
    const r = run(process.execPath, [
      'node_modules/@remotion/cli/remotion-cli.js', 'still', 'reel/src/entry.js', a.id,
      path.relative(VIDEO, poster), `--frame=${posterFrame}`, `--props=${propsRel}`,
      `--browser-executable=${CHROME}`, '--log=error',
    ], VIDEO);
    if (r.status !== 0) fail(1, `海报帧失败 ${a.id}（exit ${r.status}）`);
  }

  manifest.aspects.push({
    composition: a.id, tag: a.tag, width: a.w, height: a.h,
    video: { file: path.relative(REPO, muxed).split(path.sep).join('/'), bytes: fs.statSync(muxed).size, sha256: sha256(muxed) },
    poster: { file: path.relative(REPO, poster).split(path.sep).join('/'), bytes: fs.statSync(poster).size, sha256: sha256(poster), frame: posterFrame },
  });
  fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

// ── 7. 成片闸门 ────────────────────────────────────────────────────────────
log('[7/7] 成片闸门（check-film.py）');
let filmFailed = 0;
for (const a of manifest.aspects) {
  // 收尾海报段是故意停住的：把它按 timeline 里的真实边界申报给闸门（--static-ok），
  // 而不是放松全局阈值 —— 别处出现静止仍然会红。
  const _seg = (id) => (data.timeline.segments || []).find((s) => s.id === id);
  const _ps = _seg('poster');
  const staticOk = _ps ? `${Number(_ps.fromFrame)}-${Number(_ps.toFrame)}` : null;
  const gateArgs = ['video/reel/check-film.py', '--video', a.video.file, '--props', manifest.props.file,
    '--shots', 'video/reel/out/v2/shots.json', '--lufs', String(LUFS), '--json'];
  if (staticOk) gateArgs.push('--static-ok', staticOk);
  const r = run(PYTHON, gateArgs, REPO, true);
  const res = parseJsonOut(r.stdout);
  a.filmGate = res || { ok: false, exit: r.status, raw: String(r.stderr || '').slice(-800) };
  if (!res || res.ok !== true) {
    filmFailed += 1;
    const reds = (res?.checks || []).filter((c) => !c.ok).map((c) => `${c.id}: ${c.actual} (expect ${c.expect})`);
    console.error(`[fail] 成片闸门 ${a.tag}：${reds.join(' | ') || String(r.stderr || '').slice(-400)}`);
  } else {
    log(`[7/7] ${a.tag} 过：${res.shotCount} 个镜头 / 最长 ${res.maxShotFrames} 帧 / 死气 ${res.worstStillRun} 帧 / 响度 ${res.audio?.lufs} LUFS / TP ${res.audio?.truePeak}`);
  }
}

manifest.finishedAt = new Date().toISOString();
manifest.ok = filmFailed === 0;
fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
log(`\n[make-reel] ${manifest.ok ? 'OK' : 'FAIL'}  ${manifest.aspects.length} 个比例 → ${path.relative(REPO, OUT)}`);
log(`[make-reel] manifest: ${path.relative(REPO, path.join(OUT, 'manifest.json'))}`);
process.exit(manifest.ok ? 0 : 1);
