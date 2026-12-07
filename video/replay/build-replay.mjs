#!/usr/bin/env node
/**
 * build-replay.mjs · 把「一次真实构建」的产物拍平成 pcb-auto.agent-replay/1 数据，
 * 并把 EDA 自己渲染的画布 PNG 复制到 public/replay/frames/（原件不动）。
 *
 * 用法：
 *   node video/replay/build-replay.mjs --run out/<run目录> [--out <dir>] [--check]
 *   node video/replay/build-replay.mjs --run out/<run目录> --frames out/frames/<HHMMSS>/1-smart-fit
 *
 * 退出码契约（与仓库 test/ 下三个闸门一致）：
 *   0 = 成功
 *   1 = 数据不满足下限（frames < 8 / phases < 6 / artifacts < 6）
 *   2 = 环境或输入缺失（run 目录不存在、缺某个文件、PNG 头读不出来）
 * 绝不用 catch {} 把错误吞成 0。
 *
 * 确定性：除 source.generatedAt 外，同一 run 跑两次必须逐字节一致
 * （所以这里没有 Math.random / Date.now / 目录遍历顺序依赖）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO_DIR = path.resolve(HERE, '..');
const REPO_DIR = path.resolve(VIDEO_DIR, '..');
const DEFAULT_OUT = path.join(VIDEO_DIR, 'public', 'replay');

/** 数据契约版本（SCHEMA.md 的 schema 字段）。 */
const SCHEMA = 'pcb-auto.agent-replay/1';
const FPS = 30;

/** 成片分段：30fps × 720 帧 = 24.00 s。叙事分镜写进数据，渲染层不硬编码。 */
const SEGMENTS = [
  { id: 'intro', fromFrame: 0, toFrame: 60 },
  { id: 'phases', fromFrame: 60, toFrame: 180 },
  { id: 'frames', fromFrame: 180, toFrame: 480 },
  { id: 'artifacts', fromFrame: 480, toFrame: 570 },
  { id: 'outro', fromFrame: 570, toFrame: 720 },
];

/** 一次真实 run 的 6 个交付物（名字固定来自导出清单，字节数/哈希一律现读）。 */
const ARTIFACT_NAMES = ['Gerber.zip', 'BOM.xlsx', 'PnP.csv', 'Netlist.json', 'TestPoints.xlsx', 'Board.pdf'];

/** 下限：分母写在消息里，不出没有分母的数字。 */
const FLOOR = { frames: 8, phases: 6, artifacts: 6 };

const EXIT = { ok: 0, fail: 1, env: 2 };

const rel = (p) => path.relative(REPO_DIR, p).split(path.sep).join('/');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

const fail = (code, msg) => {
  process.stderr.write(`[build-replay] ERROR ${msg}\n`);
  process.exit(code);
};

/** 解析 CLI。未知参数直接 2，不要静默忽略（静默忽略会让闸门校验错对象）。 */
const parseArgs = (argv) => {
  const out = { check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--check') out.check = true;
    else if (a === '--run') out.run = argv[++i];
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--frames') out.frames = argv[++i];
    else if (a === '--slug') out.slug = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
    else fail(EXIT.env, `unknown argument "${a}"`);
  }
  return out;
};

const USAGE = [
  'usage: node video/replay/build-replay.mjs --run out/<run-dir> [--out <dir>] [--frames <dir>] [--slug <slug>] [--check]',
  '',
  '  --run     run 目录（相对仓库根或当前目录，也可给绝对路径）',
  '  --out     输出目录（默认 video/public/replay）',
  '  --frames  覆盖画布帧目录（默认由 run 名尾部 HHMMSS 推 out/frames/<HHMMSS>/1-smart-fit）',
  '  --check   只打度量报告，不写盘（但会照样校验下限）',
].join('\n');

/** 读 PNG 头拿宽高（不依赖任何库，也不做解码）。 */
const pngSize = (file) => {
  const buf = fs.readFileSync(file);
  const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(SIG)) {
    fail(EXIT.env, `PNG signature unreadable: ${rel(file)}`);
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!(width > 0 && height > 0)) fail(EXIT.env, `PNG header has no size: ${rel(file)}`);
  return { width, height, bytes: buf.length, sha256: sha256(buf) };
};

/**
 * 按权重把 total 帧分给 n 个条目，每项至少 minEach 帧。
 * 最大余数法 + 索引 tie-break —— 输入相同结果必然相同。
 */
const allocate = (weights, total, minEach = 1) => {
  const n = weights.length;
  if (n === 0) return [];
  if (minEach * n > total) fail(EXIT.fail, `cannot allocate ${total} frames over ${n} items (min ${minEach} each)`);
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const exact = weights.map((w) => (w / sum) * total);
  const base = exact.map((v) => Math.max(minEach, Math.floor(v)));
  let used = base.reduce((a, b) => a + b, 0);
  // 先处理「minEach 把总数顶爆」：从余量最大的项减
  while (used > total) {
    let idx = -1;
    let best = 0;
    for (let i = 0; i < n; i += 1) {
      const slack = base[i] - minEach;
      if (slack > best) {
        best = slack;
        idx = i;
      }
    }
    if (idx < 0) fail(EXIT.fail, `cannot allocate ${total} frames over ${n} items`);
    base[idx] -= 1;
    used -= 1;
  }
  // 再用最大余数补齐
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  let k = 0;
  while (used < total) {
    base[order[k % n].i] += 1;
    used += 1;
    k += 1;
  }
  return base;
};

/** 把每项的帧数拍成 [fromFrame, toFrame) 区间。 */
const beatRanges = (counts, fromFrame) => {
  const beats = [];
  let cursor = fromFrame;
  for (let i = 0; i < counts.length; i += 1) {
    beats.push({ index: i, fromFrame: cursor, toFrame: cursor + counts[i] });
    cursor += counts[i];
  }
  return beats;
};

const readJson = (file, label) => {
  if (!isFile(file)) fail(EXIT.env, `missing file: ${label} (${rel(file)})`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fail(EXIT.env, `invalid JSON in ${label}: ${e.message}`);
  }
};

/** 交接时刻：run 名尾部 20261129-173039 → 173039 */
const hhmmssFromRun = (runName) => {
  const m = /-(\d{8})-(\d{6})$/.exec(runName);
  return m ? m[2] : null;
};

const slugify = (name) =>
  String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const humanDuration = (ms) => {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m${s}s` : `${s}s`;
};

const main = () => {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(EXIT.ok);
  }
  if (!args.run) fail(EXIT.env, `--run is required\n${USAGE}`);

  // ── 1. 定位 run 目录 ─────────────────────────────────────────────────────
  const runCandidates = path.isAbsolute(args.run)
    ? [args.run]
    : [path.resolve(REPO_DIR, args.run), path.resolve(process.cwd(), args.run)];
  const runDir = runCandidates.find((p) => fs.existsSync(p) && fs.statSync(p).isDirectory());
  if (!runDir) fail(EXIT.env, `run directory not found: ${args.run}`);
  const runName = path.basename(runDir);

  // ── 2. 读输入（缺哪个文件就点名哪个）───────────────────────────────────
  const runJsonPath = path.join(runDir, '_run.json');
  const logJsonPath = path.join(runDir, '_log.json');
  const snapshotPath = path.join(runDir, '_design.snapshot.json');
  const runJson = readJson(runJsonPath, '_run.json');
  const logJson = readJson(logJsonPath, '_log.json');
  const snapshot = readJson(snapshotPath, '_design.snapshot.json');

  const entries = Array.isArray(logJson.entries) ? logJson.entries : [];
  if (entries.length === 0) fail(EXIT.env, `_log.json has no entries[] (${rel(logJsonPath)})`);

  // ── 3. 阶段：PHASE 条目的 v.ms 实测 = entries[].ms = 该阶段**起点**的累计时刻
  //      （证据：PHASE drc 240459 之后的 pour/DRC 事件到 258767 才出现 PHASE export）。
  //      所以 durationMs = 下一阶段起点 - 本阶段起点；最后一段补到 elapsedMs。
  //      首个阶段把开工前的 5ms（bounds[0]）算进去，使 ΣdurationMs == elapsedMs。
  const phasesRaw = entries.filter((e) => e && e.s === 'PHASE' && e.v && typeof e.v.n === 'string');
  if (phasesRaw.length === 0) fail(EXIT.fail, `no PHASE entries in _log.json (0 phases, floor ${FLOOR.phases})`);
  const elapsedMs = Number(runJson.elapsedMs);
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) fail(EXIT.env, '_run.json has no positive elapsedMs');
  const starts = phasesRaw.map((e) => {
    const ms = Number(e.ms);
    if (!Number.isFinite(ms) || ms < 0) fail(EXIT.env, `PHASE "${e.v.n}" has no finite entries[].ms`);
    return ms;
  });
  for (let i = 1; i < starts.length; i += 1) {
    if (starts[i] < starts[i - 1]) fail(EXIT.env, `_log.json PHASE entries are not monotonic at index ${i}`);
  }
  const phases = phasesRaw.map((e, i) => {
    const startMs = i === 0 ? 0 : starts[i];
    const nextBoundary = i + 1 < starts.length ? starts[i + 1] : elapsedMs;
    const durationMs = nextBoundary - startMs;
    if (!(durationMs > 0)) fail(EXIT.fail, `phase "${e.v.n}" has non-positive duration (${durationMs} ms)`);
    return {
      index: i,
      name: String(e.v.n),
      startMs,
      durationMs,
      atMs: nextBoundary, // 累计到该阶段结束
      rawPhaseMs: Number(e.ms), // 原始 v.ms/entries[].ms，便于溯源
    };
  });
  const sumPhases = phases.reduce((a, p) => a + p.durationMs, 0);
  if (sumPhases !== elapsedMs) {
    fail(EXIT.env, `phase durations sum to ${sumPhases} ms but elapsedMs is ${elapsedMs} ms`);
  }

  // ── 4. 画布帧：默认 out/frames/<HHMMSS>/1-smart-fit ─────────────────────
  const hhmmss = hhmmssFromRun(runName);
  let framesDir = null;
  if (args.frames) {
    framesDir = path.isAbsolute(args.frames) ? args.frames : path.resolve(process.cwd(), args.frames);
    if (!fs.existsSync(framesDir)) fail(EXIT.env, `frames directory not found: ${args.frames}`);
  } else if (hhmmss) {
    const cand = path.join(REPO_DIR, 'out', 'frames', hhmmss, '1-smart-fit');
    if (fs.existsSync(cand)) framesDir = cand;
  }
  if (!framesDir) {
    fail(
      EXIT.env,
      `frames directory not found: out/frames/${hhmmss || '<HHMMSS>'}/1-smart-fit ` +
        `(run "${runName}" has no matching canvas frames; pass --frames <dir>)`,
    );
  }

  const frameFiles = fs
    .readdirSync(framesDir)
    .filter((f) => /\.png$/i.test(f))
    .sort();
  if (frameFiles.length === 0) fail(EXIT.env, `no PNG files in frames directory: ${rel(framesDir)}`);

  const frames = frameFiles.map((file, i) => {
    const abs = path.join(framesDir, file);
    const meta = pngSize(abs);
    const caption = file
      .replace(/\.png$/i, '')
      .replace(/^\d{4}-/, '')
      .replace(/-/g, ' ')
      .toUpperCase();
    return {
      index: i,
      file,
      path: `replay/frames/${file}`, // 相对 public/，staticFile() 直接用
      caption,
      width: meta.width,
      height: meta.height,
      bytes: meta.bytes,
      sha256: meta.sha256,
    };
  });

  // ── 5. 交付物：字节数与哈希一律现读 ─────────────────────────────────────
  const artifacts = ARTIFACT_NAMES.map((name, i) => {
    const abs = path.join(runDir, name);
    if (!isFile(abs)) fail(EXIT.env, `missing file: ${name} (${rel(abs)})`);
    const buf = fs.readFileSync(abs);
    return { index: i, name, bytes: buf.length, sha256: sha256(buf) };
  });

  // ── 6. 时间轴：帧配额（阶段按真实耗时比例，画布帧均分）─────────────────
  const seg = (id) => SEGMENTS.find((s) => s.id === id);
  const phaseBeats = beatRanges(
    allocate(phases.map((p) => p.durationMs), seg('phases').toFrame - seg('phases').fromFrame, 2),
    seg('phases').fromFrame,
  );
  const frameBeats = beatRanges(
    allocate(frames.map(() => 1), seg('frames').toFrame - seg('frames').fromFrame, 1),
    seg('frames').fromFrame,
  );
  const artifactBeats = beatRanges(
    allocate(artifacts.map(() => 1), seg('artifacts').toFrame - seg('artifacts').fromFrame, 1),
    seg('artifacts').fromFrame,
  );
  const totalFrames = SEGMENTS[SEGMENTS.length - 1].toFrame;

  const facts = {
    components: Number(runJson.components),
    connections: Number(runJson.connections),
    elapsedMs,
    elapsedHuman: humanDuration(elapsedMs),
    drcPassed: runJson.gates ? runJson.gates.drcPassed === true : null,
    drcLeafCount: runJson.gates ? Number(runJson.gates.drcLeafCount) : null,
    drcTotalCount: runJson.gates ? Number(runJson.gates.drcTotalCount) : null,
    exportsOk: runJson.gates ? Number(runJson.gates.exportsOk) : null,
    exportsTotal: runJson.gates ? Number(runJson.gates.exportsTotal) : null,
    warnCount: runJson.gates ? Number(runJson.gates.warns) : null,
    boardWidthMil: Number(runJson.boardWidthMil),
    boardHeightMil: Number(runJson.boardHeightMil),
    projectUuid: String(runJson.projectUuid || ''),
  };

  const data = {
    schema: SCHEMA,
    slug: args.slug || slugify(runJson.designName || runName),
    source: {
      run: runName,
      generatedAt: new Date().toISOString(), // ★ 唯一的非确定字段（闸门比较时剔除）
      runGeneratedAt: String(runJson.generatedAt || ''),
      framesDir: rel(framesDir),
      inputs: [
        { name: '_run.json', sha256: sha256(fs.readFileSync(runJsonPath)) },
        { name: '_log.json', sha256: sha256(fs.readFileSync(logJsonPath)) },
        { name: '_design.snapshot.json', sha256: sha256(fs.readFileSync(snapshotPath)) },
        ...artifacts.map((a) => ({ name: a.name, sha256: a.sha256 })),
      ],
    },
    idea: { text: String(runJson.idea || '') },
    design: {
      name: String(runJson.designName || ''),
      friendly: String(snapshot.friendly || ''),
    },
    phases,
    frames,
    artifacts,
    facts,
    timeline: {
      fps: FPS,
      totalFrames,
      segments: SEGMENTS.map((s) => ({ ...s })),
      phaseBeats,
      frameBeats,
      artifactBeats,
    },
  };

  // ── 7. 下限（分母写在消息里）────────────────────────────────────────────
  const problems = [];
  if (frames.length < FLOOR.frames) {
    problems.push(`frames.length = ${frames.length} < ${FLOOR.frames} (denominator: PNG files in ${rel(framesDir)})`);
  }
  if (phases.length < FLOOR.phases) {
    problems.push(`phases.length = ${phases.length} < ${FLOOR.phases} (denominator: PHASE entries in _log.json)`);
  }
  if (artifacts.length < FLOOR.artifacts) {
    problems.push(`artifacts.length = ${artifacts.length} < ${FLOOR.artifacts} (denominator: export list)`);
  }
  if (!data.idea.text) problems.push('idea.text is empty');
  if (!Number.isFinite(facts.components) || facts.components <= 0) problems.push('facts.components is not positive');
  if (!Number.isFinite(facts.connections) || facts.connections <= 0) problems.push('facts.connections is not positive');

  const report = [
    `[build-replay] schema   ${SCHEMA}`,
    `[build-replay] run      ${runName}`,
    `[build-replay] phases   ${phases.length} (floor ${FLOOR.phases})  total ${elapsedMs} ms  first=${phases[0].name} last=${phases[phases.length - 1].name}`,
    `[build-replay] frames   ${frames.length} (floor ${FLOOR.frames})  ${frames[0].width}x${frames[0].height} .. ${frames[frames.length - 1].width}x${frames[frames.length - 1].height}`,
    `[build-replay] artifacts ${artifacts.length} (floor ${FLOOR.artifacts})  bytes=${artifacts.reduce((a, x) => a + x.bytes, 0)}`,
    `[build-replay] timeline ${totalFrames} frames @ ${FPS}fps = ${(totalFrames / FPS).toFixed(2)} s  segments=${SEGMENTS.length}`,
    `[build-replay] facts    components=${facts.components} connections=${facts.connections} drcLeaves=${facts.drcLeafCount} exports=${facts.exportsOk}/${facts.exportsTotal} elapsed=${facts.elapsedHuman}`,
  ];

  if (problems.length > 0) {
    report.push(`[build-replay] FAIL ${problems.length} floor check(s):`);
    for (const p of problems) report.push(`[build-replay]   - ${p}`);
    process.stderr.write(`${report.join('\n')}\n`);
    process.exit(EXIT.fail);
  }

  if (args.check) {
    report.push('[build-replay] --check: no files written');
    process.stdout.write(`${report.join('\n')}\n`);
    process.exit(EXIT.ok);
  }

  // ── 8. 落盘：JSON + 复制画布帧（不动 out/frames 原件）──────────────────
  const outDir = args.out
    ? path.isAbsolute(args.out)
      ? args.out
      : path.resolve(process.cwd(), args.out)
    : DEFAULT_OUT;
  const framesOut = path.join(outDir, 'frames');
  fs.mkdirSync(framesOut, { recursive: true });
  let copied = 0;
  for (const f of frames) {
    const src = path.join(framesDir, f.file);
    const dst = path.join(framesOut, f.file);
    fs.copyFileSync(src, dst);
    // 复制后立刻回读校验，避免「目录里躺着一份半截文件」还报成功
    const back = fs.readFileSync(dst);
    if (sha256(back) !== f.sha256) fail(EXIT.env, `frame copy mismatch: ${rel(dst)}`);
    copied += 1;
  }

  const jsonPath = path.join(outDir, `${data.slug}.json`);
  fs.writeFileSync(jsonPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');

  report.push(`[build-replay] copied   ${copied}/${frames.length} canvas frames -> ${rel(framesOut)}`);
  report.push(`[build-replay] wrote    ${rel(jsonPath)}`);
  process.stdout.write(`${report.join('\n')}\n`);
  process.exit(EXIT.ok);
};

main();
