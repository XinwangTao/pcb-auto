#!/usr/bin/env node
/**
 * check-replay.mjs · pcb-auto.agent-replay/1 的闸门（零依赖 Node ESM）。
 *
 * 用法：
 *   node video/replay/check-replay.mjs                    # 检查 video/public/replay/ 下 mtime 最新的 JSON
 *   node video/replay/check-replay.mjs --file <path>      # 指定要检查的 JSON
 *   node video/replay/check-replay.mjs --self-test        # 证明闸门会红：4 份内存坏样本 + 真实样本必须绿
 *
 * 退出码契约（仓库硬规矩，与 test/ 下三个闸门一致）：
 *   0 = 通过
 *   1 = 发现失败（逐条打印 id + 期望 + 实际）
 *   2 = 环境或输入缺失（找不到 JSON / 找不到 run 目录 / builder 跑不起来）
 * 任何失败路径都不许 `catch {}` 吞成 0。
 *
 * 确定性：会用 build-replay.mjs 对同一 run 复跑到 video/replay/.tmp/ 两个临时目录，
 * 比较剔除 source.generatedAt 后的内容 sha256 —— 必须一致（JSON 里已含每张画布帧的
 * sha256，所以这同时钉住了「复制的 PNG 也一致」）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO_DIR = path.resolve(HERE, '..');
const REPO_DIR = path.resolve(VIDEO_DIR, '..');
const PUBLIC_DIR = path.join(VIDEO_DIR, 'public');
const BUILD = path.join(HERE, 'build-replay.mjs');
const TMP_BASE = path.join(HERE, '.tmp');
const SCHEMA = 'pcb-auto.agent-replay/1';
const FPS = 30;
const FLOOR = { frames: 8, phases: 6, artifacts: 6 };

const EXIT = { ok: 0, fail: 1, env: 2 };

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const rel = (p) => path.relative(REPO_DIR, p).split(path.sep).join('/');
const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

const envFail = (msg) => {
  process.stderr.write(`[check-replay] ENV ERROR ${msg}\n`);
  process.exit(EXIT.env);
};

const parseArgs = (argv) => {
  const out = { selfTest: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--self-test') out.selfTest = true;
    else if (a === '--file') out.file = argv[++i];
    else if (a === '--run-root') out.runRoot = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
    else envFail(`unknown argument "${a}"`);
  }
  return out;
};

/** 默认：public/replay 下 mtime 最新的 .json（不猜文件名）。 */
const newestSample = () => {
  const dir = path.join(PUBLIC_DIR, 'replay');
  if (!fs.existsSync(dir)) envFail(`no replay dir: ${rel(dir)} (run build-replay.mjs first)`);
  const files = fs
    .readdirSync(dir)
    .filter((f) => /\.json$/i.test(f))
    .map((f) => path.join(dir, f));
  if (files.length === 0) envFail(`no .json in ${rel(dir)} (run build-replay.mjs first)`);
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs || a.localeCompare(b));
  return files[0];
};

/** 一条断言：cond 为 false 时记录「id + 期望 + 实际」。 */
const makeChecker = () => {
  const problems = [];
  const check = (cond, id, expected, actual) => {
    if (!cond) problems.push(`FAIL ${id} expected ${expected}, actual ${JSON.stringify(actual)}`);
    return cond;
  };
  return { problems, check };
};

const isHex64 = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

/**
 * 逐条断言 SCHEMA.md 里的不变量。
 * opts.skipDisk：自测的坏样本只做结构断言（磁盘校验仍然跑真实样本）；
 * opts.skipDeterminism：自测时跳过复跑（复跑只对真实样本有意义）。
 */
const runChecks = (data, opts = {}) => {
  const { problems, check } = makeChecker();
  const runRoot = opts.runRoot || path.join(REPO_DIR, 'out');
  const { skipDisk = false, skipDeterminism = false } = opts;

  // ── R1-schema ───────────────────────────────────────────────────────────
  check(data && data.schema === SCHEMA, 'R1-schema', `schema === "${SCHEMA}"`, data && data.schema);
  if (!data || data.schema !== SCHEMA) return problems; // 结构不对，后面没法查

  // ── R2-source ───────────────────────────────────────────────────────────
  const src = data.source || {};
  check(typeof src.run === 'string' && src.run.length > 0, 'R2-source', 'source.run is a non-empty string', src.run);
  check(Array.isArray(src.inputs) && src.inputs.length >= 4, 'R2-source', 'source.inputs.length >= 4', src.inputs && src.inputs.length);
  for (const inp of Array.isArray(src.inputs) ? src.inputs : []) {
    check(typeof inp.name === 'string' && inp.name.length > 0, 'R2-source', `input has name (got ${JSON.stringify(inp)})`, inp && inp.name);
    check(isHex64(inp.sha256), 'R2-source', `input "${inp && inp.name}" sha256 is 64 lowercase hex`, inp && inp.sha256);
  }
  check(data.idea && typeof data.idea.text === 'string' && data.idea.text.length > 0, 'R2-source', 'idea.text is a non-empty string', data.idea && data.idea.text);

  // ── R3-phases ───────────────────────────────────────────────────────────
  const phases = Array.isArray(data.phases) ? data.phases : [];
  const elapsedMs = Number((data.facts || {}).elapsedMs);
  check(phases.length >= FLOOR.phases, 'R3-phases', `phases.length >= ${FLOOR.phases} (denominator: PHASE entries in _log.json)`, phases.length);
  let cursor = 0;
  let sum = 0;
  phases.forEach((p, i) => {
    check(typeof p.name === 'string' && p.name.length > 0, `R3-phases[${i}]`, 'phase.name is a non-empty string', p && p.name);
    check(Number.isFinite(Number(p.durationMs)) && Number(p.durationMs) > 0, `R3-phases[${i}]`, 'phase.durationMs is a positive number', p && p.durationMs);
    check(Number.isFinite(Number(p.startMs)) && Number(p.startMs) >= 0, `R3-phases[${i}]`, 'phase.startMs is a finite number >= 0', p && p.startMs);
    check(Number(p.startMs) === cursor, `R3-phases[${i}]`, `phase.startMs === previous atMs (${cursor})`, p.startMs);
    check(Number(p.atMs) === Number(p.startMs) + Number(p.durationMs), `R3-phases[${i}]`, 'phase.atMs === startMs + durationMs', `${p.startMs}+${p.durationMs} != ${p.atMs}`);
    cursor = Number(p.atMs);
    sum += Number(p.durationMs);
  });
  check(sum === elapsedMs, 'R3-phases', `Σ phase.durationMs === facts.elapsedMs (${elapsedMs})`, sum);

  // ── R4-frames ───────────────────────────────────────────────────────────
  const frames = Array.isArray(data.frames) ? data.frames : [];
  check(frames.length >= FLOOR.frames, 'R4-frames', `frames.length >= ${FLOOR.frames} (denominator: PNG files in the run's canvas frame dir)`, frames.length);
  frames.forEach((f, i) => {
    check(Number(f.index) === i, `R4-frames[${i}]`, `frames[${i}].index === ${i}`, f && f.index);
    check(typeof f.path === 'string' && f.path.startsWith('replay/frames/'), `R4-frames[${i}]`, 'frames[i].path starts with "replay/frames/"', f && f.path);
    check(typeof f.caption === 'string' && f.caption.length > 0, `R4-frames[${i}]`, 'frames[i].caption is a non-empty string', f && f.caption);
    check(Number(f.width) > 0 && Number(f.height) > 0, `R4-frames[${i}]`, 'frames[i].width/height are positive', `${f && f.width}x${f && f.height}`);
    check(Number(f.bytes) > 0, `R4-frames[${i}]`, 'frames[i].bytes > 0', f && f.bytes);
    check(isHex64(f.sha256), `R4-frames[${i}]`, 'frames[i].sha256 is 64 lowercase hex', f && f.sha256);
    if (skipDisk) return;
    const disk = path.join(PUBLIC_DIR, String(f.path || ''));
    if (!check(isFile(disk), `R4-frames[${i}]`, `frame file exists at public/${f.path}`, rel(disk))) return;
    const buf = fs.readFileSync(disk);
    check(buf.length === Number(f.bytes), `R4-frames[${i}]`, `frame bytes on disk === ${f.bytes}`, buf.length);
    check(sha256(buf) === f.sha256, `R4-frames[${i}]`, `frame sha256 on disk === ${f.sha256}`, sha256(buf));
  });

  // ── R5-artifacts ────────────────────────────────────────────────────────
  const artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
  check(artifacts.length >= FLOOR.artifacts, 'R5-artifacts', `artifacts.length >= ${FLOOR.artifacts} (denominator: export list)`, artifacts.length);
  artifacts.forEach((a, i) => {
    check(typeof a.name === 'string' && a.name.length > 0, `R5-artifacts[${i}]`, 'artifact.name is a non-empty string', a && a.name);
    check(Number.isFinite(Number(a.bytes)) && Number(a.bytes) > 0, `R5-artifacts[${i}]`, 'artifact.bytes > 0', a && a.bytes);
    check(isHex64(a.sha256), `R5-artifacts[${i}]`, 'artifact.sha256 is 64 lowercase hex', a && a.sha256);
    if (skipDisk) return;
    const disk = path.join(runRoot, String(src.run || ''), String(a.name || ''));
    if (!check(isFile(disk), `R5-artifacts[${i}]`, `artifact file exists at out/${src.run}/${a.name}`, rel(disk))) return;
    const buf = fs.readFileSync(disk);
    check(buf.length === Number(a.bytes), `R5-artifacts[${i}]`, `artifact bytes on disk === ${a.bytes}`, buf.length);
    check(sha256(buf) === a.sha256, `R5-artifacts[${i}]`, `artifact sha256 on disk === ${a.sha256}`, sha256(buf));
  });

  // ── R6-timeline ─────────────────────────────────────────────────────────
  const tl = data.timeline || {};
  check(Number(tl.fps) === FPS, 'R6-timeline', `timeline.fps === ${FPS}`, tl.fps);
  const total = Number(tl.totalFrames);
  check(Number.isFinite(total) && total > 0 && Number.isInteger(total), 'R6-timeline', 'timeline.totalFrames is a positive integer', tl.totalFrames);
  check(total / FPS >= 20 && total / FPS <= 24, 'R6-timeline', 'totalFrames/fps in [20,24] s', `${(total / FPS).toFixed(2)} s`);
  const segs = Array.isArray(tl.segments) ? tl.segments : [];
  check(segs.length >= 5, 'R6-timeline', 'timeline.segments.length >= 5', segs.length);
  let segCursor = 0;
  segs.forEach((s, i) => {
    check(Number(s.fromFrame) === segCursor, `R6-timeline[${i}]`, `segments[${i}].fromFrame === ${segCursor}`, s && s.fromFrame);
    check(Number(s.toFrame) > Number(s.fromFrame), `R6-timeline[${i}]`, 'segment.toFrame > segment.fromFrame', `${s && s.fromFrame}-${s && s.toFrame}`);
    segCursor = Number(s.toFrame);
  });
  check(segCursor === total, 'R6-timeline', `last segment.toFrame === totalFrames (${total})`, segCursor);

  const beatsOf = (key, len, id, segmentId) => {
    const beats = Array.isArray(tl[key]) ? tl[key] : [];
    check(beats.length === len, id, `${key}.length === ${len}`, beats.length);
    // 每个 beats 数组必须正好铺满它所属的分段（from = 分段起点，末 to = 分段终点）
    const segOf = segs.find((s) => s && s.id === segmentId);
    const wantFrom = segOf ? Number(segOf.fromFrame) : 0;
    const wantTo = segOf ? Number(segOf.toFrame) : total;
    let c = wantFrom;
    beats.forEach((b, i) => {
      check(Number(b.index) === i, id, `${key}[${i}].index === ${i}`, b && b.index);
      check(Number(b.fromFrame) === c, id, `${key}[${i}].fromFrame === previous toFrame (${c})`, b && b.fromFrame);
      check(Number(b.toFrame) > Number(b.fromFrame), id, `${key}[${i}].toFrame > fromFrame`, `${b && b.fromFrame}-${b && b.toFrame}`);
      c = Number(b.toFrame);
    });
    check(c === wantTo, id, `${key} covers segment "${segmentId}" exactly ([${wantFrom},${wantTo}])`, c);
    return beats;
  };
  beatsOf('phaseBeats', phases.length, 'R6-timeline', 'phases');
  beatsOf('frameBeats', frames.length, 'R6-timeline', 'frames');
  beatsOf('artifactBeats', artifacts.length, 'R6-timeline', 'artifacts');

  // ── R8-facts（先查，R7 复跑要用 source.run）────────────────────────────
  const facts = data.facts || {};
  for (const key of ['components', 'connections', 'elapsedMs']) {
    check(Number.isFinite(Number(facts[key])) && Number(facts[key]) > 0, 'R8-facts', `facts.${key} is a positive number`, facts[key]);
  }
  check(Number(facts.exportsOk) <= Number(facts.exportsTotal), 'R8-facts', 'facts.exportsOk <= facts.exportsTotal', `${facts.exportsOk}/${facts.exportsTotal}`);
  check(Number(facts.drcLeafCount) <= Number(facts.drcTotalCount), 'R8-facts', 'facts.drcLeafCount <= facts.drcTotalCount', `${facts.drcLeafCount}/${facts.drcTotalCount}`);
  check(typeof facts.elapsedHuman === 'string' && facts.elapsedHuman.length > 0, 'R8-facts', 'facts.elapsedHuman is a non-empty string', facts.elapsedHuman);

  // ── R7-determinism（真实样本；坏样本跳过）──────────────────────────────
  if (!skipDeterminism && !skipDisk) {
    const det = determinismCheck(data, runRoot);
    for (const p of det) problems.push(p);
  }

  return problems;
};

/**
 * 确定性：同一 run 复跑到两个临时目录，剔除 source.generatedAt 后内容 sha256 必须一致。
 * 任何「跑不起来」都归 2（环境），不归 1（发现失败）。
 */
const determinismCheck = (data, runRoot) => {
  const runName = String((data.source || {}).run || '');
  const runDir = path.join(runRoot, runName);
  if (!runName || !fs.existsSync(runDir)) {
    envFail(`determinism: run directory not found for source.run="${runName}" (looked at ${rel(runDir)})`);
  }
  fs.mkdirSync(TMP_BASE, { recursive: true });
  const dirs = [];
  const jsonOf = (dir) => path.join(dir, `${data.slug}.json`);
  try {
    for (let i = 0; i < 2; i += 1) {
      const dir = fs.mkdtempSync(path.join(TMP_BASE, 'det-'));
      dirs.push(dir);
      const res = spawnSync(process.execPath, [BUILD, '--run', runDir, '--out', dir], {
        cwd: REPO_DIR,
        encoding: 'utf8',
      });
      if (res.error) envFail(`determinism: cannot spawn build-replay.mjs: ${res.error.message}`);
      if (res.status !== 0) {
        envFail(`determinism: build-replay.mjs exited ${res.status}\n${res.stderr || ''}${res.stdout || ''}`);
      }
      if (!isFile(jsonOf(dir))) envFail(`determinism: builder produced no JSON at ${rel(jsonOf(dir))}`);
    }
    const strip = (p) => {
      const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (obj.source && typeof obj.source === 'object') delete obj.source.generatedAt;
      return JSON.stringify(obj);
    };
    const a = strip(jsonOf(dirs[0]));
    const b = strip(jsonOf(dirs[1]));
    const ha = sha256(Buffer.from(a, 'utf8'));
    const hb = sha256(Buffer.from(b, 'utf8'));
    if (ha !== hb) {
      return [`FAIL R7-determinism expected identical content sha256 after removing source.generatedAt, actual ${ha.slice(0, 12)} != ${hb.slice(0, 12)}`];
    }
    return [];
  } finally {
    for (const d of dirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        /* 清理失败不影响判定，但下面会显式保留 .tmp 目录 */
      }
    }
    try {
      if (fs.existsSync(TMP_BASE) && fs.readdirSync(TMP_BASE).length === 0) fs.rmdirSync(TMP_BASE);
    } catch {
      /* 目录非空说明还有别的复跑在跑 */
    }
  }
};

/** 自测：读真实样本，在内存里造 4 份坏样本，要求 4 份全被抓到 + 真实样本绿。 */
const selfTest = (sampleFile) => {
  const real = JSON.parse(fs.readFileSync(sampleFile, 'utf8'));
  const clone = () => JSON.parse(JSON.stringify(real));

  const cases = [
    {
      name: 'frames emptied',
      id: 'R4-frames',
      mutate: (d) => {
        d.frames = [];
      },
    },
    {
      name: 'phase.name removed',
      id: 'R3-phases',
      mutate: (d) => {
        delete d.phases[0].name;
      },
    },
    {
      name: 'artifact bytes zeroed',
      id: 'R5-artifacts',
      mutate: (d) => {
        d.artifacts[0].bytes = 0;
      },
    },
    {
      name: 'timeline.totalFrames zeroed',
      id: 'R6-timeline',
      mutate: (d) => {
        d.timeline.totalFrames = 0;
      },
    },
  ];

  process.stdout.write(`[check-replay] self-test sample: ${rel(sampleFile)}\n`);

  // 1) 真实样本必须绿（跳过复跑，自测不重复承担两次构建成本）
  const realProblems = runChecks(real, { skipDeterminism: true });
  if (realProblems.length > 0) {
    process.stdout.write('[check-replay] SELF-TEST FAIL real sample is not green:\n');
    for (const p of realProblems) process.stdout.write(`  ${p}\n`);
    process.exit(EXIT.fail);
  }
  process.stdout.write('[check-replay] self-test real sample: PASS (0 problems)\n');

  // 2) 4 份坏样本必须各自被抓到，且抓到的是预期 id
  let caught = 0;
  for (const c of cases) {
    const bad = clone();
    c.mutate(bad);
    const problems = runChecks(bad, { skipDisk: true, skipDeterminism: true });
    // 断言 id 允许带条目下标（R3-phases[0] 也算命中 R3-phases）
    const re = new RegExp(`FAIL ${c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\[|\\s)`);
    const hit = problems.some((p) => re.test(p));
    if (!hit) {
      process.stdout.write(`[check-replay] SELF-TEST FAIL "${c.name}" was NOT caught as ${c.id}\n`);
      for (const p of problems) process.stdout.write(`  got: ${p}\n`);
      process.exit(EXIT.fail);
    }
    caught += 1;
    process.stdout.write(`[check-replay] self-test bad sample ${caught}/${cases.length}: ${c.name} -> caught by ${c.id}\n`);
  }

  process.stdout.write(`[check-replay] SELF-TEST PASS: ${caught}/${cases.length} bad samples caught, real sample green\n`);
  process.exit(EXIT.ok);
};

const main = () => {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      'usage: node video/replay/check-replay.mjs [--file <json>] [--run-root <dir>] [--self-test]\n',
    );
    process.exit(EXIT.ok);
  }
  const runRoot = args.runRoot ? path.resolve(process.cwd(), args.runRoot) : path.join(REPO_DIR, 'out');
  const file = args.file ? path.resolve(process.cwd(), args.file) : newestSample();
  if (!isFile(file)) envFail(`JSON not found: ${args.file || rel(file)}`);

  if (args.selfTest) return selfTest(file);

  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return envFail(`invalid JSON in ${rel(file)}: ${e.message}`);
  }

  process.stdout.write(`[check-replay] checking ${rel(file)}\n`);
  const t0 = process.hrtime.bigint();
  const problems = runChecks(data, { runRoot });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;

  if (problems.length > 0) {
    process.stdout.write(`[check-replay] FAIL ${problems.length} problem(s):\n`);
    for (const p of problems) process.stdout.write(`  ${p}\n`);
    process.exit(EXIT.fail);
  }

  const d = data;
  process.stdout.write(
    [
      '[check-replay] PASS',
      `  schema    ${d.schema}`,
      `  phases    ${d.phases.length} (floor ${FLOOR.phases}), Σ duration = ${d.facts.elapsedMs} ms`,
      `  frames    ${d.frames.length} (floor ${FLOOR.frames}), all sha256 match public/ files`,
      `  artifacts ${d.artifacts.length} (floor ${FLOOR.artifacts}), all bytes+sha256 match out/${d.source.run}/`,
      `  timeline  ${d.timeline.totalFrames} frames @ ${d.timeline.fps}fps = ${(d.timeline.totalFrames / d.timeline.fps).toFixed(2)} s`,
      `  determinism 2 rebuilds identical after stripping source.generatedAt`,
      `  elapsed   ${ms.toFixed(0)} ms`,
    ].join('\n') + '\n',
  );
  process.exit(EXIT.ok);
};

main();
