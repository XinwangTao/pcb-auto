/**
 * prepare-modeling.mjs —— 把「逐特征等轴测渲染」准备成总片能直接读的帧序列 + 清单。
 *
 * 数据源（只读，属于 `sw-ai-modeling` 的产物，不在本仓库）：
 *   <SW>/out/shell-video/v2-iso/step-001..036.png   一个 SolidWorks 特征一张（1792×1066）
 *   <SW>/out/shell-video/v2-iso/step-NNN-open.png   内部特征透明视图（13 张）
 *   <SW>/out/shell-video/v2-iso/orbit/orbit-000..023.png   360° 环绕（24 张）
 *   <SW>/out/shell-video/v2-iso/final-{iso,front,side,open}.png
 *   <SW>/out/shell-video/v2-iso/steps.json          每张的 feature 名 + volume_mm3
 *   <SW>/out/runs/<ts>-<name>/manifest.json → steps.verify.report → verify.json
 *       `expected_volume_mm3` = 建模**之前**由 `sw-model.ps1 -ExpectVolume` 定下的规格目标
 *       （不是照着实测事后凑的数）。这个数以前只写在 Remotion 组件里，现在落到数据里。
 *
 * 产出（给 Remotion，必须落在 video/public/ 下才能被 staticFile 读到）：
 *   video/public/showcase/modeling/step-001.png …（**只复制视觉去重后保留的那几张**，1792→1152 宽）
 *   video/public/showcase/modeling/orbit-000.png …
 *   video/public/showcase/modeling/final-*.png
 *   video/public/showcase/modeling.json            帧计划 + 体积目标/实测/偏差 + 去重统计
 *
 * 视觉去重（2026-11-30 新增，这一条是「建模章 3 s 不动」的根因修复）：
 *   那个固定机位下 step-007..035 共 29 张是**同一张图**（相邻差 ≤1.5e-4），只有
 *   001–006 与 036 有真实变化。计划里只保留互不相同的那几张（实测 7 张），
 *   每张停 18 帧；重复的张数进 `duplicateSteps`（=36-distinctSteps），不写死。
 *
 * 编号纪律：plan 里保留**真实特征序号**（1..36）与特征名，不重编号 ——
 *   否则「FEATURE 03/36」会变成「第 3 张保留图」的意思，观众对不上 SolidWorks。
 *
 * 为什么要缩放：public/ 会被整包复制进渲染进程，1792×1066 的 40 张 PNG 约 14 MB；
 * 缩到 1152 宽约 4 MB，而片子里这张卡最宽只占 ~980 px，画质不掉。
 *
 * 用法：node video/modeling/prepare-modeling.mjs [--sw <sw-ai-modeling 目录>] [--check]
 * 退出码：0 成功 / 1 数据不合法（缺图、steps.json 对不上、体积偏差超标） / 2 环境或输入缺失（含找不到目标体积）
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// 帧表的唯一真源：与组件渲染时用的是同一份（含「录屏插在特征之间」的排布）。
// 以前本脚本自己数帧号，于是清单与帧表在 live 段上差 2×45 帧，组件那边表现为
// 「多出来的帧全部冻结」——所以这里直接 import，不复制算式。
import { buildModelingTimeline, STEP_HOLD, ORBIT_PER_IMG } from '../reel/src/lib/modelingTimeline.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..');
const REPO = path.resolve(VIDEO, '..');
const WORKSPACE = path.resolve(REPO, '..');
const SW = (() => {
  const i = process.argv.indexOf('--sw');
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : path.resolve(WORKSPACE, 'sw-ai-modeling');
})();
const SRC = path.join(SW, 'out', 'shell-video', 'v2-iso');
const RUNS = path.join(SW, 'out', 'runs');
const DST = path.join(VIDEO, 'public', 'showcase', 'modeling');
const MANIFEST = path.join(VIDEO, 'public', 'showcase', 'modeling.json');

const FRAMES_PER_STEP = 18;  // 每张**去重后**的特征图停 18 帧 = 0.60 s（0.20 s 读不完任何东西）
const FRAMES_PER_FINAL = 15; // 成品角度 15 帧 = 0.50 s
const ORBIT_EVERY = 2;       // 24 帧环绕 → 每 2 帧取 1 帧（放慢到 1.6 s）
const LIVE_HOLD = 45;        // 两段真实录屏（由 condense-modeling 产出，每段 45 帧）
const LIVE_INSERTS = 2;      // 录屏在特征之间插两次（与建模章帧表一致）
const VOLUME_TOLERANCE_PCT = 0.05; // |(final - target) / target * 100| 必须小于 0.05 %（实测 +0.0053 %）
/**
 * 视觉去重阈值（mean abs diff /255，288×171 灰度，**候选图 vs 所有已保留图**取最大值）。
 *
 * 为什么要去重：SolidWorks 那个固定机位下 step-007..035 这 **29 张几乎是同一张图**
 * （相邻差 0.000000–0.000148，只是逐张累积漂移），只有前后几张真的有变化。
 * 不去重的话「每张停 N 帧」里 29 张等于把同一张图重复播 → 整章数秒画面不动
 * （闸门 F3 判死气的主因：实测最长死气 98 帧，限值 20）。
 *
 * 为什么阈值 5e-4、为什么跟**所有已保留图**比（max-min）而不是只跟上一张比：
 *   · 噪声地板 ≤1.6e-4，最小的真实变化 ≈5.8e-4，5e-4 落在两者之间；
 *   · 只跟「上一张」比会跟着漂移一路滑走（006→021 距 5.7e-4 却离 006 只有 5.7e-4），
 *     结果是保留一堆「相邻看着不同、整体是一张」的图。max-min 保证**保留集合内
 *     任意两张都不像**（实测最小两两距离 5.7e-4 ≥ 阈值）。
 * 实测结果：36 张 → 7 张（001/002/003/005/006/021/036），open 13 → 5。
 */
const DUP_DIFF = 5e-4;
const DUP_SAMPLE = [288, 171]; // 去重采样尺寸（够稳，又比原图便宜两个数量级）
// 本脚本的 hold 必须与组件帧表的缺省值一致，否则「清单里写的帧数」和「组件排的帧数」
// 会各说各话（历史事故就是这么发生的）。两条都必须相等。
if (FRAMES_PER_STEP !== STEP_HOLD || ORBIT_EVERY !== ORBIT_PER_IMG) {
  console.error(`[modeling] hold 与帧表不一致：FRAMES_PER_STEP=${FRAMES_PER_STEP} vs STEP_HOLD=${STEP_HOLD}、` +
    `ORBIT_EVERY=${ORBIT_EVERY} vs ORBIT_PER_IMG=${ORBIT_PER_IMG}`);
  process.exit(1);
}

const argv = process.argv.slice(2);
const CHECK = argv.includes('--check');
const log = (...a) => console.log('[modeling]', ...a);
const warn = (...a) => console.warn('[modeling]', ...a);
const fail = (code, msg) => {
  console.error(`[modeling] ${msg}`);
  process.exit(code);
};
const ffmpeg = process.env.REEL_FFMPEG || 'ffmpeg';
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const norm = (p) => path.resolve(String(p)).replace(/\\/g, '/').toLowerCase();

/**
 * 视觉指纹：用 ffmpeg 缩到 DUP_SAMPLE 的灰度原始帧（不引第三方图像库）。
 * 返回 Uint8Array(len = w*h)。
 */
const visualSample = (file) => {
  const out = execFileSync(ffmpeg, ['-v', 'error', '-i', file,
    '-vf', `scale=${DUP_SAMPLE[0]}:${DUP_SAMPLE[1]},format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-'],
  { maxBuffer: DUP_SAMPLE[0] * DUP_SAMPLE[1] * 4 });
  if (out.length < DUP_SAMPLE[0] * DUP_SAMPLE[1]) {
    fail(1, `视觉指纹解码不完整：${path.basename(file)} 得到 ${out.length} 字节`);
  }
  return out;
};

/** 平均绝对差 /255（与全片闸门的 d1 同一个量纲，便于交叉对比）。 */
const meanAbsDiff = (a, b) => {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i += 1) s += Math.abs(a[i] - b[i]);
  return s / n / 255;
};

/**
 * 视觉去重：候选图与**每一张已保留图**比，最大相似度 < DUP_DIFF 才算「新的一眼」
 * （max-min 判据，见上面 DUP_DIFF 的注释）。重复图记到它最像的那张代表图上。
 */
const dedupe = (files, label) => {
  if (!files.length) return { kept: [], dropped: [], dupOf: [], samples: [] };
  const samples = files.map((f) => visualSample(f));
  const kept = [0];
  const dropped = [];
  const dupOf = [];
  const dropDiff = [];
  for (let i = 1; i < files.length; i += 1) {
    let bestD = Infinity;
    let bestK = -1;
    for (const k of kept) {
      const d = meanAbsDiff(samples[i], samples[k]);
      if (d < bestD) { bestD = d; bestK = k; }
    }
    if (bestD < DUP_DIFF) {
      dropped.push(files[i]);
      dupOf.push({ file: path.basename(files[i]), duplicateOf: path.basename(files[bestK]), diff: Number(bestD.toFixed(6)) });
      dropDiff.push(Number(bestD.toFixed(6)));
    } else {
      kept.push(i);
    }
  }
  // 保留集合内最小两两距离（「去重到底有多严」的可复算证据）
  let minPair = Infinity;
  for (let a = 0; a < kept.length; a += 1) {
    for (let b = a + 1; b < kept.length; b += 1) {
      minPair = Math.min(minPair, meanAbsDiff(samples[kept[a]], samples[kept[b]]));
    }
  }
  log(`${label}：源 ${files.length} 张 → 互不相同 ${kept.length} 张（重复 ${dropped.length}，阈值 ${DUP_DIFF}，` +
    `保留集合最小两两差 ${Number.isFinite(minPair) ? minPair.toFixed(6) : 'n/a'}）`);
  log(`${label}：保留 ${kept.map((i) => path.basename(files[i])).join(', ')}`);
  return { kept: kept.map((i) => files[i]), dropped, dupOf, dropDiff, minPair, samples };
};

if (!fs.existsSync(SRC)) fail(2, `缺 v2-iso 目录：${SRC}`);
const stepsJson = path.join(SRC, 'steps.json');
if (!fs.existsSync(stepsJson)) fail(2, `缺 steps.json：${stepsJson}`);
const steps = JSON.parse(fs.readFileSync(stepsJson, 'utf8'));

const stepFiles = Object.keys(steps).filter((k) => /^step-\d{3}\.png$/.test(k)).sort();
if (stepFiles.length !== 36) fail(1, `期望 36 张 step-NNN.png，实际 ${stepFiles.length}`);
for (const f of stepFiles) {
  if (!fs.existsSync(path.join(SRC, f))) fail(1, `steps.json 里有 ${f}，但磁盘上没有`);
}
const openFiles = fs.readdirSync(SRC).filter((f) => /^step-\d{3}-open\.png$/.test(f)).sort();
const orbitDir = path.join(SRC, 'orbit');
const orbitFiles = fs.existsSync(orbitDir) ? fs.readdirSync(orbitDir).filter((f) => /^orbit-\d{3}\.png$/.test(f)).sort() : [];
const finalFiles = ['final-iso.png', 'final-front.png', 'final-side.png', 'final-open.png'].filter((f) => fs.existsSync(path.join(SRC, f)));
if (orbitFiles.length < 2) fail(1, `期望 ≥2 张 orbit 图，实际 ${orbitFiles.length}`);
if (!finalFiles.length) fail(1, '缺 final-*.png');
log(`源：${stepFiles.length} 张特征图 / ${openFiles.length} 张内部视图 / ${orbitFiles.length} 帧环绕 / ${finalFiles.length} 张成品角度`);

// ── 体积目标：从生成这批图的 run manifest 的 verify 报告里读（先找真实字段名，不猜）──
// 链条：runs/<ts>-<name>/manifest.json 的 render_series.dir === 本 SRC → steps.verify.report
//       → verify.json 的 expected_volume_mm3（sw-model.ps1 -ExpectVolume 传进去的那个数）。
const resolveVolumeTarget = () => {
  if (!fs.existsSync(RUNS)) return { error: `缺 runs 目录：${RUNS}` };
  const wanted = norm(SRC);
  const matches = [];
  for (const name of fs.readdirSync(RUNS)) {
    const mf = path.join(RUNS, name, 'manifest.json');
    if (!fs.existsSync(mf)) continue;
    let m;
    try { m = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch { continue; }
    const rs = m.render_series || {};
    const dirs = [rs.dir, path.dirname(String(rs.steps_json || ''))].filter(Boolean).map(norm);
    if (!dirs.includes(wanted)) continue;
    matches.push({ name, dir: path.join(RUNS, name), manifest: m, manifestPath: mf });
  }
  if (!matches.length) return { error: `没有哪个 run 的 render_series.dir 指向 ${path.relative(SW, SRC)}` };
  matches.sort((a, b) => String(b.name).localeCompare(String(a.name)));
  const pick = matches[0];
  const verifyReport = pick.manifest.steps && pick.manifest.steps.verify && pick.manifest.steps.verify.report;
  if (!verifyReport) return { error: `run ${pick.name} 的 manifest 里没有 steps.verify.report` };
  if (!fs.existsSync(verifyReport)) return { error: `run ${pick.name} 的 verify 报告不在了：${verifyReport}` };
  let verify;
  try { verify = JSON.parse(fs.readFileSync(verifyReport, 'utf8')); } catch (e) {
    return { error: `verify 报告不是 JSON：${verifyReport}（${e.message}）` };
  }
  // 真实字段名：expected_volume_mm3（备选写法逐个试，找不到就承认没找到，不编数）
  const target = [verify.expected_volume_mm3, verify.expectedVolumeMm3, verify.expectVolumeMm3, verify.expected_volume]
    .map(Number).find((x) => Number.isFinite(x) && x > 0);
  if (!target) return { error: `run ${pick.name} 的 verify 报告里没有 expected_volume_mm3：${verifyReport}` };
  return {
    target,
    run: pick.name,
    verifyPath: path.relative(SW, verifyReport).replace(/\\/g, '/'),
    field: 'expected_volume_mm3',
    sldprtVolume: Number(verify.sldprt && verify.sldprt.volume_mm3),
  };
};

const vol = resolveVolumeTarget();
if (vol.error) {
  fail(2, `找不到 -ExpectVolume 目标（不许编一个数）：${vol.error}`);
}

// ── 视觉去重（先做，plan 只排互不相同的图）────────────────────────────────
const stepDedup = dedupe(stepFiles.map((f) => path.join(SRC, f)), 'step');
const openDedup = dedupe(openFiles.map((f) => path.join(SRC, f)), 'step-open');
const distinctSteps = stepDedup.kept.length;
const duplicateSteps = stepFiles.length - distinctSteps;
if (distinctSteps < 2) fail(1, `视觉去重后 step 只剩 ${distinctSteps} 张 —— 不足以构成一章（阈值 ${DUP_DIFF}）`);
// 去重结果要能被复算：每张被并掉的图 → 它最像的那张代表图 + 实际距离
const stepGroups = stepDedup.dupOf;

// ── 帧计划 ────────────────────────────────────────────────────────────────
// 帧号**不由本脚本自己数**：plan 的 fromFrame/toFrame 与 chapterFrames 都从
// `reel/src/lib/modelingTimeline.js` 的 buildModelingTimeline() 取 —— 那是组件渲染时
// 用的同一份帧表。自己数一遍就会在「录屏插在特征之间」这种地方和组件差 90 帧
// （历史事故：清单 462 / 帧表 372，差的帧全冻结）。
const stepItems = stepDedup.kept.map((keptPath) => {
  const f = path.basename(keptPath);
  const meta = steps[f];
  if (!meta) fail(1, `steps.json 里没有 ${f}（去重保留项对不上源清单）`);
  return {
    kind: 'step',
    file: `showcase/modeling/${f}`,
    hold: FRAMES_PER_STEP,
    index: Number(meta.index),
    feature: String(meta.feature),
    volumeMm3: Number(meta.volume_mm3),
  };
});
const orbitItems = orbitFiles.map((f, i) => ({ kind: 'orbit', file: `showcase/modeling/${f}`, hold: ORBIT_EVERY, index: i }));
const finalItems = finalFiles.map((f) => ({
  kind: 'final',
  file: `showcase/modeling/${f}`,
  hold: FRAMES_PER_FINAL,
  name: f.replace(/^final-|\.png$/g, ''),
}));
// 录屏段不在 iso 清单里，但它们在帧表里占 2×45 帧 —— 用占位对象让帧表把它们排进去，
// 这样 plan 的帧号与组件逐帧对齐（占位对象只用于占位，不写进 plan）。
const liveSlots = Array.from({ length: LIVE_INSERTS }, (_, i) => ({ placeholder: i }));
const tl = buildModelingTimeline(stepItems, liveSlots, orbitItems, finalItems);
const plan = tl.items
  .filter((it) => it.kind !== 'live')
  .map((it) => {
    const base = it.kind === 'step' ? it.step : it.kind === 'orbit' ? it.orbit : it.final;
    return { ...base, fromFrame: it.from, toFrame: it.to };
  });
const isoFrames = plan.reduce((n, it) => n + Number(it.hold || 0), 0);
const chapterFrames = tl.totalFrames;
// `totalFrames` = **章总帧数**（含 2 段录屏）—— 它与 `reel/src/Showcase.jsx` 的缺省回退
// （`modeling.totalFrames`，当 modeling-video.json 缺失时用）语义一致；旧版这里是
// 「plan 帧数」（408）而章实际 462，两个数长期对不上。plan 帧数另存 `planFrames`。
const totalFrames = chapterFrames;
// 一致性断言：帧表总长必须等于「plan 帧 + 录屏帧」，且录屏真的排进去了（防复发点）
const liveCount = tl.items.filter((it) => it.kind === 'live').length;
if (liveCount !== LIVE_INSERTS) {
  fail(1, `帧表只排进 ${liveCount} 段录屏（期望 ${LIVE_INSERTS}）—— 检查 LIVE_AFTER_STEP 与 step 项数（${stepItems.length}）是否对得上`);
}
if (chapterFrames !== isoFrames + liveCount * LIVE_HOLD) {
  fail(1, `章帧数对不上：帧表 ${chapterFrames} ≠ plan ${isoFrames} + 录屏 ${liveCount}×${LIVE_HOLD}`);
}
const finalVolume = Number(steps[stepFiles[stepFiles.length - 1]].volume_mm3);
if (!Number.isFinite(finalVolume) || finalVolume <= 0) {
  fail(1, `steps.json 最后一个特征的 volume_mm3 不是正数（${steps[stepFiles[stepFiles.length - 1]].volume_mm3}）`);
}
const targetVolume = Number(vol.target);
const deltaMm3 = Number((finalVolume - targetVolume).toFixed(4));
const deltaPct = Number(((deltaMm3 / targetVolume) * 100).toFixed(4));
log(`体积：目标 ${targetVolume} mm³（${vol.verifyPath} 的 ${vol.field}，run ${vol.run}）`);
log(`体积：实测 ${finalVolume} mm³ · Δ ${deltaMm3} mm³ = ${deltaPct > 0 ? '+' : ''}${deltaPct}%（容差 ±${VOLUME_TOLERANCE_PCT}%）`);
if (Number.isFinite(vol.sldprtVolume) && vol.sldprtVolume > 0) {
  const drift = Math.abs(finalVolume - vol.sldprtVolume);
  if (drift > 0.01) fail(1, `steps.json 末体积 ${finalVolume} 与 verify 里 sldprt 实测 ${vol.sldprtVolume} 漂了 ${drift} mm³（>0.01）`);
  log(`体积：verify 里 sldprt 实测 ${vol.sldprtVolume} mm³（与 steps.json 末值差 ${drift.toFixed(6)} mm³）`);
}
if (!(Math.abs(deltaPct) < VOLUME_TOLERANCE_PCT)) {
  fail(1, `体积偏差超标：target ${targetVolume} mm³ / final ${finalVolume} mm³ / Δ ${deltaPct}%（|Δ| 必须 < ${VOLUME_TOLERANCE_PCT}%）`);
}

const manifest = {
  schema: 'pcb-auto.modeling-chapter/1',
  source: {
    dir: 'sw-ai-modeling/out/shell-video/v2-iso',
    stepsJsonSha256: sha(stepsJson),
    generatedAt: new Date().toISOString(),
  },
  steps: stepFiles.length,
  // 去重口径（分子/分母都在这里，画面上的「N DISTINCT RENDERS」直接读它）
  distinctSteps,
  duplicateSteps,
  dedupe: {
    sampleSize: DUP_SAMPLE,
    threshold: DUP_DIFF,
    stepsSource: stepFiles.length,
    stepsDistinct: distinctSteps,
    stepsDuplicate: duplicateSteps,
    openSource: openFiles.length,
    openDistinct: openDedup.kept.length,
    minPairDiffSteps: Number.isFinite(stepDedup.minPair) ? Number(stepDedup.minPair.toFixed(6)) : null,
    // 被并掉的图 → 它最像的那张代表图 + 距离（可复算，不是只报个数）
    stepGroups,
    droppedStepDiffs: stepDedup.dropDiff,
  },
  openViews: openFiles.length,
  openViewsDistinct: openDedup.kept.length,
  orbitFrames: orbitFiles.length,
  finalViews: finalFiles.length,
  framesPerStep: FRAMES_PER_STEP,
  framesPerFinal: FRAMES_PER_FINAL,
  liveHold: LIVE_HOLD,
  liveInserts: LIVE_INSERTS,
  totalFrames,
  // plan 帧数（不含录屏）；章总帧数见 totalFrames/chapterFrames
  planFrames: isoFrames,
  // 章总帧数 = plan 帧 + 2 段真实录屏；必须等于 buildModelingTimeline().totalFrames
  chapterFrames,
  seconds: Number((chapterFrames / 30).toFixed(2)),
  // 体积：目标/实测/偏差三个数都进数据 —— 组件不许再写死字面量
  targetMm3: targetVolume,
  finalVolumeMm3: finalVolume,
  deltaMm3,
  deltaPct,
  volume: {
    targetMm3: targetVolume,
    finalMm3: finalVolume,
    deltaMm3,
    deltaPct,
    tolerancePct: VOLUME_TOLERANCE_PCT,
    targetSource: {
      run: vol.run,
      report: vol.verifyPath,
      field: vol.field,
      note: '-ExpectVolume 是建模之前定下的规格目标；verify 报告由 sw-model.ps1 在导出后回读实测',
    },
  },
  plan,
};

if (CHECK) {
  log(`--check：plan ${isoFrames} 帧 + 录屏 ${LIVE_INSERTS}×${LIVE_HOLD} = 章 ${chapterFrames} 帧 / ${(chapterFrames / 30).toFixed(2)} s；` +
    `step 去重 ${stepFiles.length}→${distinctSteps}（重复 ${duplicateSteps}）、open ${openFiles.length}→${openDedup.kept.length}；` +
    `target ${targetVolume} / final ${finalVolume} mm³ / Δ ${deltaPct > 0 ? '+' : ''}${deltaPct}%（容差 ±${VOLUME_TOLERANCE_PCT}%，未写盘）`);
  process.exit(0);
}

// ── 复制 + 缩放（ffmpeg，-1 保比例；不裁不拉伸）──────────────────────────
// 只复制**去重后保留**的 step 图：没进 plan 的图不该占 public/ 的体积，也不该出现在
// 渲染进程的静态资源里（否则「素材里有什么」和「片子里放了什么」又会分叉）。
fs.mkdirSync(DST, { recursive: true });
const copyResized = (srcFile, dstName) => {
  execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', srcFile,
    '-vf', 'scale=1152:-1:flags=lanczos', '-frames:v', '1', path.join(DST, dstName)], { stdio: 'inherit' });
  return { file: dstName, bytes: fs.statSync(path.join(DST, dstName)).size };
};
const copies = [];
for (const keptPath of stepDedup.kept) copies.push(copyResized(keptPath, path.basename(keptPath)));
for (const f of orbitFiles) copies.push(copyResized(path.join(orbitDir, f), f));
for (const f of finalFiles) copies.push(copyResized(path.join(SRC, f), f));

fs.writeFileSync(MANIFEST, `${JSON.stringify({
  ...manifest,
  assets: copies,
  totalBytes: copies.reduce((n, c) => n + c.bytes, 0),
}, null, 2)}\n`);
log(`写入 ${path.relative(REPO, MANIFEST)}；图片 ${copies.length} 张 ${(copies.reduce((n, c) => n + c.bytes, 0) / 1e6).toFixed(2)} MB`);
log(`章节总长 ${chapterFrames} 帧 = ${(chapterFrames / 30).toFixed(2)} s（plan ${isoFrames} + 录屏 ${LIVE_INSERTS}×${LIVE_HOLD}）；` +
  `step ${stepFiles.length}→${distinctSteps} 张互不相同（重复 ${duplicateSteps}）；体积 target ${targetVolume} / final ${finalVolume} / Δ ${deltaPct}%`);
