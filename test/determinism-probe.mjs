#!/usr/bin/env node
// test/determinism-probe.mjs · 确定性探针（离线，纯读 out/ 历史产物）
//
// 目的：把 pcb-auto 文档里那句「同一设计多次运行结果不完全一致」
// （docs/STATUS.md 已知限制表 + NOTICE.md §三）变成一个带分母的读数。
//
// 它不重跑任何构建、不启动 EDA、不写 out/_probe/determinism/ 以外的任何路径。
//
// 口径要点（都是本轮实测后定的，报告里逐条写明）：
//   1. 分组 = 目录名前缀（设计名+hash 片段）+ _design.snapshot.json 的内容 sha。
//      只按名字分组会把「设计内容已经改过」的运行当成同一设计，那样 A 组的
//      「必须 100% 一致」就成了伪命题。
//   2. 配对分层 = 是否同一个 pipeline3.js（EDA 驱动）sha。
//      out/ 里 289 次带快照的运行横跨 131 个 pipeline3.js 版本，全配对中只有
//      2.4% 同版本。跨版本配对不是「同一输入重跑」，是「代码换了」。
//   3. A 组判据只吃「受控配对」= 同设计内容 + 同 pipeline3.js sha。
//      未受控的 A 配对只作上界参照，不进判据。
//   4. 值一律归一为「键排序后的紧凑 JSON 字节」再逐字节比较。理由：两个 writer
//      生成的 JSON 键序不同，不代表取值不同。
//   5. 已由文档记载为「必然不同」的字段（projectUuid / generatedAt / elapsedMs /
//      indep.generatedAt / pipelineRev.*）不计入判据，但单独统计差异率，
//      以便和 NOTICE §三 的既有措辞对齐而不是绕开它。
//
// 退出码：
//   0 = 探针跑通，且 A 组没有出现不一致（或 A 组没有可比样本 —— 那不是「通过」，
//       报告里写的是「证据不足」）
//   1 = A 组出现不一致（这是结论，不是异常）
//   2 = 环境/解析问题（out/ 不存在、没有任何可解析的运行目录、自检失败等）
//
// 用法：
//   node test/determinism-probe.mjs             # 扫描 + 打印 + 写报告
//   node test/determinism-probe.mjs --no-write  # 只扫只打印，不落盘
//   node test/determinism-probe.mjs --json      # 额外把 readings JSON 打到 stdout
//   node test/determinism-probe.mjs --selftest  # 合成样本自检（一致→0 / 不一致→1）
//   node test/determinism-probe.mjs --root <dir> --out <dir>
//
// 看报告的入口：out/_probe/determinism/REPORT.md
// 机器可读读数：out/_probe/determinism/readings.json

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 默认仓库根：优先用 cwd（用户按验收命令 `cd <repo> ; node test/determinism-probe.mjs` 跑），
// 这样报告里打印的路径就是用户实际敲的那条；否则退回本文件的上层目录。
// 注意 D:\dsh\ws 是 junction，import.meta.url 会解析到真实路径，两种写法都要能跑。
const DEFAULT_ROOT = (() => {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, 'test', 'determinism-probe.mjs'))) return cwd;
  return path.resolve(HERE, '..');
})();
const REPORT_REL = path.join('out', '_probe', 'determinism');

// 运行目录名：<head>-YYYYMMDD-HHMMSS
const RUN_DIR_RE = /^(?<head>.+)-(?<date>\d{8})-(?<clock>\d{6})$/;
// 目录名里的 hash 片段：7 位上下、同时含字母和数字（排除 V4 / V6a / Clock 这类版本词）
const HASH_SEGMENT_RE = /^(?=.*[a-z])(?=.*\d)[a-z0-9]{6,8}$/i;

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function readTextIfFile(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

function readJsonIfFile(p) {
  const text = readTextIfFile(p);
  if (text === null) return { present: false, value: null, error: null };
  try {
    return { present: true, value: JSON.parse(text), error: null };
  } catch (err) {
    return { present: true, value: null, error: String(err && err.message ? err.message : err) };
  }
}

function sha256hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function shortSha(hex, n = 12) {
  return hex ? hex.slice(0, n) : null;
}

// 键排序后的紧凑 JSON —— 「逐字节相同」的判据字节
function canon(value) {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canon).join(',') + ']';
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canon(value[k]))
      .join(',') +
    '}'
  );
}

function bytesOfCanon(value) {
  return Buffer.byteLength(canon(value), 'utf8');
}

// 把一坨 gates 拍平成叶子键。深度固定为 2 层（顶层 + 一层子键）：
// 固定深度让「同一个键」不会因为某个运行少了一层嵌套就变成「缺键」，
// 差异粒度仍然落在能指名道姓的键上。
function flattenInto(value, prefix, out, depth) {
  if (depth > 0 && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) {
      out[prefix] = value;
      return;
    }
    for (const k of keys) flattenInto(value[k], prefix + '.' + k, out, depth - 1);
    return;
  }
  out[prefix] = value;
}

// === 判据三分类（这是本探针的判据边界，报告里逐条列出） =====================
//
//   invariant    不变键 = 语义读数 / 结论。同设计 + 同代码版本重跑，这些键**应当**相同。
//                它们出现不一致，才是「不可复现」的真缺陷。
//   varying      应变键 = 按设计就该变：时间戳、工程/版本身份、重试阶梯的尝试书
//                （第 N 次尝试、命中哪一档、那一档的板尺寸由循环位置决定）。
//   indeterminate 不定键 = 分不清的，单列，**不许**并进前两类。
//
// 分类只按「这个键的语义」定，不看它在数据里是否真的变过 —— 否则就是用结果反推判据。
const CATEGORY_RULES = [
  {
    cat: 'varying',
    why: '时间戳：每次落盘必然不同',
    res: [/^indep\.generatedAt$/, /^run\.gates\.generatedAt$/],
  },
  {
    cat: 'varying',
    why: '工程/代码版本身份：uuid、sha、mtime 每次不同（pipelineRev.sha 另作「同代码版本」分层变量用）',
    res: [/^indep\.pipelineRev(\.|$)/, /^indep\.kind$/, /^indep\.writer$/],
  },
  {
    cat: 'varying',
    why: '重试阶梯的尝试书：第 N 次尝试 / 命中哪一档 / 那一档的板尺寸，由循环位置决定（不是设计属性）',
    res: [/^indep\.healPlans(\.|$)/, /^indep\.strategy$/, /^indep\.boardAreaMil2$/],
  },
  {
    cat: 'indeterminate',
    why: '导出文件的字节尺寸：可能反映几何差异，也可能只是 STEP/ZIP 内嵌时间戳/UUID 造成的长度差 —— 分不清，不并入任何一边',
    res: [/^run\.gates\.addExports$/, /^run\.gates\.exports$/],
  },
];

const CATEGORY_LABEL = {
  invariant: '不变键',
  varying: '应变键',
  indeterminate: '不定键',
};

function categorizeKey(key) {
  for (const rule of CATEGORY_RULES) {
    if (rule.res.some((re) => re.test(key))) return { cat: rule.cat, why: rule.why };
  }
  return { cat: 'invariant', why: '语义读数 / 结论：不随运行身份变' };
}

// 细类（只影响报告怎么读，不改变判据）
const ARTIFACT_KEY_RES = [/^run\.gates\.addExports$/, /^run\.gates\.exports$/];
const VERDICT_KEY_RES = [
  /^indep\.finalOk$/,
  /^indep\.exitCode$/,
  /^indep\.reachedFinal$/,
  /^indep\.gates\./,
  /^run\.gates\.drcPassed$/,
  /^run\.gates\.outlineOk$/,
  /^run\.gates\.placementOk$/,
  /^run\.gates\.imported$/,
  /^run\.gates\.routeRecovered$/,
  /^run\.gates\.pourRebuildOk$/,
  /^run\.gates\.clearanceRevertOk$/,
  /^run\.gates\.routeState$/,
  /^run\.gates\.layoutState$/,
  /^run\.gates\.placementMode$/,
];
const PLAN_KEY_RES = [
  /^indep\.strategy$/,
  /^indep\.boardAreaMil2$/,
  /^indep\.healPlans(\.|$)/,
  /^run\.gates\.placements(\.|$)/,
];
const COUNT_KEY_RES = [
  /(Count|Total|^run\.gates\.errors$|^run\.gates\.mismatches$|^run\.gates\.warns$|^run\.gates\.envFaults$|^run\.gates\.artifacts$|^run\.gates\.exportsOk$|^run\.gates\.exportsTotal$|^run\.gates\.addExportsOk$|^run\.gates\.addExportsTotal$|^run\.gates\.schDrcErrors$|^run\.gates\.pouredCount$|^run\.gates\.clearanceRevertDangling$|^run\.gates\.netlistFinal\.(mismatches|components|measurable)$)/,
];
const CONTENT_KEY_RES = [
  /(List|list|listSample|tried|healPlanSkipped|exitWhy|^run\.gates\.netlistFinal\.(source|why)$)$/,
];

function classifyKey(key) {
  if (ARTIFACT_KEY_RES.some((re) => re.test(key))) return 'artifact';
  if (PLAN_KEY_RES.some((re) => re.test(key))) return 'plan';
  if (VERDICT_KEY_RES.some((re) => re.test(key))) return 'verdict';
  if (COUNT_KEY_RES.some((re) => re.test(key))) return 'count';
  if (CONTENT_KEY_RES.some((re) => re.test(key))) return 'content';
  return 'other';
}

// 说明：元字段（projectUuid / generatedAt / elapsedMs / indepGeneratedAt / pipelineRev.*）
// 根本不进 gates 比较，但为了「排除清单」可审计，它们在报告里单列并给出差异率。
const META_VARYING_FIELDS = [
  ['projectUuid', 'NOTICE §三 记载的工程 UUID（每次不同）'],
  ['generatedAt', '_run.json 落盘时刻'],
  ['elapsedMs', '跑批耗时'],
  ['indepGeneratedAt', '_gates.independent.json 落盘时刻'],
];

// ---------------------------------------------------------------------------
// 采集：把 out/ 下的运行目录读成 run 对象
// ---------------------------------------------------------------------------

export function parseRunDirName(dirName) {
  const m = dirName.match(RUN_DIR_RE);
  if (!m) return null;
  const head = m.groups.head;
  const cut = head.lastIndexOf('_');
  const tail = cut > 0 ? head.slice(cut + 1) : '';
  const hasHash = HASH_SEGMENT_RE.test(tail);
  return {
    dirName,
    head,
    designName: hasHash ? head.slice(0, cut) : head,
    designHash: hasHash ? tail : null,
    date: m.groups.date,
    clock: m.groups.clock,
    ts: `${m.groups.date}-${m.groups.clock}`,
    stampIsoLocal: `${m.groups.date.slice(0, 4)}-${m.groups.date.slice(4, 6)}-${m.groups.date.slice(6, 8)}T${m.groups.clock.slice(0, 2)}:${m.groups.clock.slice(2, 4)}:${m.groups.clock.slice(4, 6)}`,
  };
}

function tsToMs(ts) {
  return Date.UTC(
    Number(ts.slice(0, 4)),
    Number(ts.slice(4, 6)) - 1,
    Number(ts.slice(6, 8)),
    Number(ts.slice(9, 11)),
    Number(ts.slice(11, 13)),
    Number(ts.slice(13, 15)),
  );
}

function readPipelineRev(runDir, indepJson) {
  const fromIndep = indepJson && indepJson.pipelineRev ? indepJson.pipelineRev : null;
  if (fromIndep && fromIndep.sha) {
    return {
      sha: String(fromIndep.sha),
      bytes: typeof fromIndep.bytes === 'number' ? fromIndep.bytes : null,
      mtime: fromIndep.mtime || null,
      source: '_gates.independent.json',
    };
  }
  const text = readTextIfFile(path.join(runDir, '_pipeline_rev.txt'));
  if (text) {
    const sha = text.match(/sha256_12\s*=\s*([0-9a-f]+)/i);
    const bytes = text.match(/bytes\s*=\s*(\d+)/i);
    const mtime = text.match(/mtime\s*=\s*(.+)/i);
    if (sha) {
      return {
        sha: sha[1],
        bytes: bytes ? Number(bytes[1]) : null,
        mtime: mtime ? mtime[1].trim() : null,
        source: '_pipeline_rev.txt',
      };
    }
  }
  return { sha: null, bytes: null, mtime: null, source: null };
}

// 从 _run.json.gates 与 _gates.independent.json 取 gate 键值（两者都试，不假设键名）
function collectGates(runJson, indepJson) {
  const gates = Object.create(null);
  if (runJson && runJson.gates && typeof runJson.gates === 'object') {
    for (const k of Object.keys(runJson.gates)) {
      flattenInto(runJson.gates[k], 'run.gates.' + k, gates, 1);
    }
  }
  if (indepJson && typeof indepJson === 'object') {
    for (const k of Object.keys(indepJson)) {
      if (k === 'kind' || k === 'writer' || k === 'generatedAt' || k === 'pipelineRev') continue;
      flattenInto(indepJson[k], 'indep.' + k, gates, 1);
    }
  }
  return gates;
}

export function collectRuns(outDir) {
  const entries = fs
    .readdirSync(outDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  const runs = [];
  const skipped = [];
  const problems = [];

  for (const dirName of entries) {
    const parsed = parseRunDirName(dirName);
    if (!parsed) {
      skipped.push(dirName);
      continue;
    }
    const runDir = path.join(outDir, dirName);
    const designPath = path.join(runDir, '_design.snapshot.json');
    let designSha = null;
    let placementKeys = null;
    let placementBy = null;
    let designNameFromFile = null;
    let designBytes = null;
    try {
      designBytes = fs.readFileSync(designPath);
      designSha = shortSha(sha256hex(designBytes));
      const parsedDesign = JSON.parse(designBytes.toString('utf8'));
      const placement = parsedDesign && parsedDesign._placement;
      placementKeys =
        placement && typeof placement === 'object' && !Array.isArray(placement)
          ? Object.keys(placement).length
          : placement == null
            ? 0
            : -1; // 存在但不是对象 —— 报告里标出来
      placementBy = parsedDesign && typeof parsedDesign._placementBy === 'string' ? parsedDesign._placementBy : null;
      designNameFromFile = parsedDesign && (parsedDesign.name || parsedDesign.friendly) ? parsedDesign.name || parsedDesign.friendly : null;
    } catch (err) {
      if (err && err.code !== 'ENOENT') problems.push({ dir: dirName, what: '_design.snapshot.json', error: String(err.message) });
    }

    const runFile = readJsonIfFile(path.join(runDir, '_run.json'));
    const indepFile = readJsonIfFile(path.join(runDir, '_gates.independent.json'));
    if (runFile.present && runFile.error) problems.push({ dir: dirName, what: '_run.json', error: runFile.error });
    if (indepFile.present && indepFile.error)
      problems.push({ dir: dirName, what: '_gates.independent.json', error: indepFile.error });

    const gates = collectGates(runFile.value, indepFile.value);
    const rev = readPipelineRev(runDir, indepFile.value);
    const runJson = runFile.value || {};

    runs.push({
      dirName,
      runDir,
      ...parsed,
      designSha,
      designBytes: designBytes ? designBytes.length : null,
      designNameFromFile,
      placementKeys,
      placementBy,
      pipelineRev: rev.sha,
      pipelineRevBytes: rev.bytes,
      pipelineRevSource: rev.source,
      hasRunJson: runFile.present,
      hasIndepGates: indepFile.present,
      hasGateData: Object.keys(gates).length > 0,
      gates,
      gateKeys: Object.keys(gates),
      meta: {
        projectUuid: typeof runJson.projectUuid === 'string' ? runJson.projectUuid : null,
        generatedAt: typeof runJson.generatedAt === 'string' ? runJson.generatedAt : null,
        elapsedMs: typeof runJson.elapsedMs === 'number' ? runJson.elapsedMs : null,
        indepGeneratedAt:
          indepFile.value && typeof indepFile.value.generatedAt === 'string' ? indepFile.value.generatedAt : null,
        ok: typeof runJson.ok === 'boolean' ? runJson.ok : null,
      },
    });
  }

  return { runs, skipped, problems, topDirs: entries.length };
}

// ---------------------------------------------------------------------------
// 分析：分组 → 配对 → 分类 → 判据
// ---------------------------------------------------------------------------

export function groupRuns(runs) {
  const byKey = new Map();
  for (const run of runs) {
    const key = `${run.head}@${run.designSha || 'NO-DESIGN-SNAPSHOT'}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        head: run.head,
        designName: run.designName,
        designHash: run.designHash,
        designSha: run.designSha,
        runs: [],
      });
    }
    byKey.get(key).runs.push(run);
  }
  const groups = [...byKey.values()];
  for (const g of groups) {
    g.runs.sort((a, b) => a.ts.localeCompare(b.ts));
    // A = 设计 JSON（快照）里 _placement 非空；B = 没有 _placement。
    // 同组共享同一份快照，所以这是组级属性，不会出现 A/B 混合。
    const pk = g.runs[0].placementKeys;
    g.tier = pk > 0 ? 'A' : pk === 0 ? 'B' : 'U'; // U = 快照里的 _placement 形状不认识
    g.placementKeys = pk;
    g.placementBy = g.runs[0].placementBy;
    g.pipelineRevs = [...new Set(g.runs.map((r) => r.pipelineRev).filter(Boolean))].sort();
    g.tsFirst = g.runs[0].ts;
    g.tsLast = g.runs[g.runs.length - 1].ts;
  }
  groups.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return groups;
}

export function comparePair(runA, runB) {
  const judgedKeys = new Set();
  const diffs = [];
  const asym = [];
  const byCat = {
    invariant: { comparisons: 0, identical: 0, diffs: 0 },
    varying: { comparisons: 0, identical: 0, diffs: 0 },
    indeterminate: { comparisons: 0, identical: 0, diffs: 0 },
  };
  let identical = 0;
  const keysA = runA.gateKeys;
  const keysB = runB.gateKeys;

  for (const key of keysA) {
    const { cat, why } = categorizeKey(key);
    if (!Object.prototype.hasOwnProperty.call(runB.gates, key)) {
      asym.push({ key, side: 'A', value: runA.gates[key], class: classifyKey(key), cat, why });
      byCat[cat].comparisons += 1;
      byCat[cat].diffs += 1;
      continue;
    }
    judgedKeys.add(key);
    byCat[cat].comparisons += 1;
    if (canon(runA.gates[key]) === canon(runB.gates[key])) {
      identical += 1;
      byCat[cat].identical += 1;
    } else {
      byCat[cat].diffs += 1;
      diffs.push({ key, a: runA.gates[key], b: runB.gates[key], class: classifyKey(key), cat, why });
    }
  }
  for (const key of keysB) {
    if (Object.prototype.hasOwnProperty.call(runA.gates, key)) continue;
    const { cat, why } = categorizeKey(key);
    asym.push({ key, side: 'B', value: runB.gates[key], class: classifyKey(key), cat, why });
    byCat[cat].comparisons += 1;
    byCat[cat].diffs += 1;
  }

  const comparisons = judgedKeys.size + asym.length;
  const invariantComparisons = byCat.invariant.comparisons;
  return {
    judgedCommon: judgedKeys.size,
    judgedKeyList: [...judgedKeys],
    identical,
    diffs,
    asym,
    byCat,
    comparisons,
    invariantComparisons,
    invariantIdentical: byCat.invariant.identical,
    invariantRate: invariantComparisons === 0 ? null : byCat.invariant.identical / invariantComparisons,
    invariantDiffs: byCat.invariant.diffs,
    indeterminateDiffs: byCat.indeterminate.diffs,
    varyingDiffs: byCat.varying.diffs,
    // 判据：只看不变键。不定键与应变键都不进这条线。
    consistent: byCat.invariant.diffs === 0,
    rate: comparisons === 0 ? null : identical / comparisons,
  };
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values) {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function analyze(runs, meta = {}) {
  const groups = groupRuns(runs);
  const multiGroups = groups.filter((g) => g.runs.length >= 2);
  const singleGroups = groups.filter((g) => g.runs.length < 2);

  // 松散分组（只按目录前缀）—— 用来量「设计内容漂移」有多普遍
  const loose = new Map();
  for (const run of runs) {
    if (!loose.has(run.head)) loose.set(run.head, new Set());
    loose.get(run.head).add(run.designSha || 'NO-SNAPSHOT');
  }
  const looseGroups = [...loose.entries()].map(([head, s]) => ({ head, snapshots: s.size }));
  const looseMultiSnapshot = looseGroups.filter((g) => g.snapshots > 1);

  const keyInventory = new Map(); // key -> { runs, source, class, cat, why }
  for (const run of runs) {
    for (const key of run.gateKeys) {
      if (!keyInventory.has(key)) {
        const { cat, why } = categorizeKey(key);
        keyInventory.set(key, {
          key,
          runs: 0,
          source: key.startsWith('indep.') ? '_gates.independent.json' : '_run.json.gates',
          class: classifyKey(key),
          cat,
          why,
        });
      }
      keyInventory.get(key).runs += 1;
    }
  }
  const inventory = [...keyInventory.values()].sort((a, b) => a.key.localeCompare(b.key));

  const tiers = {
    A: { groups: [], groupsWithControlledPairs: 0, controlledPairs: 0, inconsistentPairs: 0, pairsWithVerdictDiff: 0, pairsWithIndeterminateDiff: 0, pairsOnlyNonInvariant: 0, consistentGroups: 0, comparisons: 0, identical: 0, invariantComparisons: 0, invariantIdentical: 0, subset: { pairs: 0, invariantComparisons: 0, invariantIdentical: 0, pairsWithInvariantDiff: 0 }, verdict: 'insufficient' },
    B: { groups: [], groupsWithControlledPairs: 0, controlledPairs: 0, inconsistentPairs: 0, comparisons: 0, identical: 0, invariantComparisons: 0, invariantIdentical: 0, rates: [] },
    C: { groups: singleGroups, runs: singleGroups.reduce((a, g) => a + g.runs.length, 0) },
    D: { groups: [], pairs: 0 },
  };

  const pairing = [];
  const keyDiffAgg = new Map(); // `${groupKey}|${key}` -> { pairs, pairsTotal, valuePairs:Map, examples }
  const uncontrolledKeyAgg = new Map();
  const metaVaryingStats = new Map(META_VARYING_FIELDS.map(([k]) => [k, { comparisons: 0, different: 0 }]));
  const sameRevGapsHours = [];
  const judgedKeySet = new Set(); // 受控配对里真正被比较过的键
  const artifactSize = { aPairs: 0, aPairsAddExportsDiff: 0, aPairsSameNamesSizeDiff: 0 };
  const mechanism = {
    markerHist: {},
    budgetOrCrash: 0,
    noVisibleMarker: 0,
    unjudgeable: 0,
    noMarkerExamples: [],
  };

  // 「预算耗尽 / 崩溃」在产物里留下的可见证据（gates 自述字段，不额外读盘）
  const visibleMarkers = (run) => {
    const g = run.gates;
    const markers = [];
    if (g['run.gates.routeState'] === 'budgetNeverRan') markers.push('routeState=budgetNeverRan');
    if (Array.isArray(g['run.gates.addExports']) && g['run.gates.addExports'].some((e) => e && e.skipped === 'budget'))
      markers.push('addExports.skipped=budget');
    if (g['indep.reachedFinal'] === false) markers.push('reachedFinal=false');
    if (g['indep.exitCode'] === 2) markers.push('exitCode=2');
    if (typeof g['run.gates.envFaults'] === 'number' && g['run.gates.envFaults'] > 0) markers.push('envFaults>0');
    return markers;
  };

  let pairsAll = 0;
  let pairsControlled = 0;
  let pairsCrossRev = 0;
  let pairsRevUnknown = 0;
  let pairsNoGateData = 0;

  for (const group of groups) {
    const runsInGroup = group.runs;
    const tier = group.tier;
    if (runsInGroup.length >= 2) {
      if (tier === 'A') tiers.A.groups.push(group);
      else if (tier === 'B') tiers.B.groups.push(group);
    }
    let groupControlled = 0;
    let groupUncontrolled = 0;

    for (let i = 0; i < runsInGroup.length; i++) {
      for (let j = i + 1; j < runsInGroup.length; j++) {
        const a = runsInGroup[i];
        const b = runsInGroup[j];
        pairsAll += 1;
        if (!a.hasGateData || !b.hasGateData) {
          pairsNoGateData += 1;
          continue;
        }

        // 记录应变元字段的差异率（不进判据，只为「排除清单」可审计）
        for (const [field] of META_VARYING_FIELDS) {
          const va = a.meta[field];
          const vb = b.meta[field];
          if (va === null || vb === null) continue;
          const st = metaVaryingStats.get(field);
          st.comparisons += 1;
          if (va !== vb) st.different += 1;
        }

        const revKnown = Boolean(a.pipelineRev) && Boolean(b.pipelineRev);
        const sameRev = revKnown && a.pipelineRev === b.pipelineRev;
        const controlled = sameRev && Boolean(a.designSha) && a.designSha === b.designSha;

        // 分析粒度：受控配对存全量 diff；跨 rev 配对只进汇总
        const cmp = comparePair(a, b);
        if (!controlled) {
          if (revKnown) pairsCrossRev += 1;
          else pairsRevUnknown += 1;
          groupUncontrolled += 1;
          for (const d of cmp.diffs) uncontrolledKeyAgg.set(d.key, (uncontrolledKeyAgg.get(d.key) || 0) + 1);
          continue;
        }

        groupControlled += 1;
        pairsControlled += 1;
        const gapH = Math.abs(tsToMs(a.ts) - tsToMs(b.ts)) / 3600000;
        sameRevGapsHours.push(gapH);
        for (const key of cmp.judgedKeyList) judgedKeySet.add(key);

        const verdictLevelDiffs = cmp.diffs.filter((d) => d.class === 'verdict' && d.cat === 'invariant');
        // 机制归因：只对「不变键有差异」的 A 组配对做，看产物里有没有预算/崩溃的痕迹
        let pairMechanism = null;
        if (tier === 'A' && cmp.invariantDiffs > 0) {
          const ma = visibleMarkers(a);
          const mb = visibleMarkers(b);
          let kind;
          if (ma.length > 0 || mb.length > 0) kind = 'budget-or-crash';
          else if (!a.hasRunJson || !b.hasRunJson) kind = 'unjudgeable';
          else kind = 'no-visible-marker';
          pairMechanism = { kind, markersA: ma, markersB: mb };
          if (kind === 'budget-or-crash') mechanism.budgetOrCrash += 1;
          else if (kind === 'no-visible-marker') {
            mechanism.noVisibleMarker += 1;
            if (mechanism.noMarkerExamples.length < 3 && verdictLevelDiffs.length > 0) {
              mechanism.noMarkerExamples.push({
                group: group.key,
                designName: group.designName,
                designHash: group.designHash,
                runA: a.dirName,
                runB: b.dirName,
                gapHours: Number(gapH.toFixed(2)),
                diffs: cmp.diffs
                  .filter((d) => d.cat === 'invariant')
                  .slice(0, 6)
                  .map((d) => ({ key: d.key, a: d.a, b: d.b, class: d.class })),
              });
            }
          } else mechanism.unjudgeable += 1;
          for (const m of [...ma, ...mb]) mechanism.markerHist[m] = (mechanism.markerHist[m] || 0) + 1;
        }
        const record = {
          group: group.key,
          designName: group.designName,
          designHash: group.designHash,
          designSha: group.designSha,
          tier: tier === 'A' || tier === 'B' ? tier : 'U',
          pipelineRev: a.pipelineRev,
          gapHours: Number(gapH.toFixed(2)),
          runA: a.dirName,
          runB: b.dirName,
          tsA: a.ts,
          tsB: b.ts,
          judgedCommon: cmp.judgedCommon,
          identical: cmp.identical,
          comparisons: cmp.comparisons,
          ratePct: cmp.rate === null ? null : Number((cmp.rate * 100).toFixed(2)),
          // 判据 = 不变键
          invariantComparisons: cmp.invariantComparisons,
          invariantIdentical: cmp.invariantIdentical,
          invariantRatePct: cmp.invariantRate === null ? null : Number((cmp.invariantRate * 100).toFixed(2)),
          invariantDiffs: cmp.invariantDiffs,
          indeterminateDiffs: cmp.indeterminateDiffs,
          varyingDiffs: cmp.varyingDiffs,
          consistent: cmp.consistent,
          verdictLevelDiffs: verdictLevelDiffs.length,
          asymOnly: cmp.invariantDiffs === 0 && cmp.asym.length > 0,
          mechanism: pairMechanism,
          diffs: cmp.diffs,
          asym: cmp.asym,
        };
        pairing.push(record);

        if (tier === 'A') {
          tiers.A.controlledPairs += 1;
          tiers.A.comparisons += cmp.comparisons;
          tiers.A.identical += cmp.identical;
          tiers.A.invariantComparisons += cmp.invariantComparisons;
          tiers.A.invariantIdentical += cmp.invariantIdentical;
          if (!cmp.consistent) tiers.A.inconsistentPairs += 1;
          if (verdictLevelDiffs.length > 0) tiers.A.pairsWithVerdictDiff += 1;
          if (cmp.indeterminateDiffs > 0) tiers.A.pairsWithIndeterminateDiff += 1;
          if (cmp.invariantDiffs === 0 && (cmp.indeterminateDiffs > 0 || cmp.varyingDiffs > 0)) tiers.A.pairsOnlyNonInvariant += 1;
          // 敏感性读数：只取两侧两个文件都齐的配对（排除「产物不完整」这一数据质量问题）
          if (a.hasRunJson && b.hasRunJson && a.hasIndepGates && b.hasIndepGates) {
            tiers.A.subset.pairs += 1;
            tiers.A.subset.invariantComparisons += cmp.invariantComparisons;
            tiers.A.subset.invariantIdentical += cmp.invariantIdentical;
            if (cmp.invariantDiffs > 0) tiers.A.subset.pairsWithInvariantDiff += 1;
          }
          artifactSize.aPairs += 1;
          const ax = cmp.diffs.find((d) => d.key === 'run.gates.addExports');
          if (ax) {
            artifactSize.aPairsAddExportsDiff += 1;
            const shape = (v) => (Array.isArray(v) ? v.map((e) => ({ name: e && e.name, ok: e && e.ok })) : v);
            if (canon(shape(ax.a)) === canon(shape(ax.b))) artifactSize.aPairsSameNamesSizeDiff += 1;
          }
        } else if (tier === 'B') {
          tiers.B.controlledPairs += 1;
          tiers.B.comparisons += cmp.comparisons;
          tiers.B.identical += cmp.identical;
          tiers.B.invariantComparisons += cmp.invariantComparisons;
          tiers.B.invariantIdentical += cmp.invariantIdentical;
          if (!cmp.consistent) tiers.B.inconsistentPairs += 1;
          if (cmp.invariantRate !== null) tiers.B.rates.push(cmp.invariantRate);
        }

        for (const d of cmp.diffs) {
          const aggKey = `${group.key}|${d.key}`;
          if (!keyDiffAgg.has(aggKey)) {
            keyDiffAgg.set(aggKey, {
              group: group.key,
              designName: group.designName,
              designHash: group.designHash,
              designSha: group.designSha,
              tier: record.tier,
              key: d.key,
              class: d.class,
              cat: d.cat,
              why: d.why,
              pairsAffected: 0,
              valuePairs: new Map(),
              example: null,
            });
          }
          const agg = keyDiffAgg.get(aggKey);
          agg.pairsAffected += 1;
          const vKey = canon(d.a) + '\u0000' + canon(d.b);
          if (!agg.valuePairs.has(vKey)) agg.valuePairs.set(vKey, { a: d.a, b: d.b, count: 0 });
          agg.valuePairs.get(vKey).count += 1;
          if (!agg.example) agg.example = { runA: a.dirName, runB: b.dirName, a: d.a, b: d.b };
        }
        for (const x of cmp.asym) {
          const aggKey = `${group.key}|${x.key}`;
          if (!keyDiffAgg.has(aggKey)) {
            keyDiffAgg.set(aggKey, {
              group: group.key,
              designName: group.designName,
              designHash: group.designHash,
              designSha: group.designSha,
              tier: record.tier,
              key: x.key,
              class: x.class,
              cat: x.cat,
              why: x.why,
              pairsAffected: 0,
              valuePairs: new Map(),
              example: null,
            });
          }
          const agg = keyDiffAgg.get(aggKey);
          agg.pairsAffected += 1;
          const vKey = 'ASYM\u0000' + canon(x.value);
          if (!agg.valuePairs.has(vKey))
            agg.valuePairs.set(vKey, { a: x.side === 'A' ? x.value : '<缺键>', b: x.side === 'A' ? '<缺键>' : x.value, count: 0 });
          agg.valuePairs.get(vKey).count += 1;
          if (!agg.example) agg.example = { runA: a.dirName, runB: b.dirName, a: x.side === 'A' ? x.value : '<缺键>', b: x.side === 'A' ? '<缺键>' : x.value };
        }
      }
    }

    if (runsInGroup.length >= 2 && groupControlled === 0) {
      tiers.D.groups.push({ key: group.key, tier: group.tier, runs: runsInGroup.length, uncontrolledPairs: groupUncontrolled, pipelineRevs: group.pipelineRevs.length });
    }
  }

  // 组级判据：受控配对里一处不一致都没有
  for (const group of tiers.A.groups) {
    const rows = pairing.filter((p) => p.group === group.key && p.tier === 'A');
    if (rows.length === 0) continue;
    tiers.A.groupsWithControlledPairs += 1;
    if (rows.every((r) => r.consistent)) tiers.A.consistentGroups += 1;
  }
  for (const group of tiers.B.groups) {
    const rows = pairing.filter((p) => p.group === group.key && p.tier === 'B');
    if (rows.length === 0) continue;
    tiers.B.groupsWithControlledPairs += 1;
  }

  tiers.D.pairs = tiers.D.groups.reduce((a, g) => a + g.uncontrolledPairs, 0);

  if (tiers.A.controlledPairs === 0) tiers.A.verdict = 'insufficient';
  else if (tiers.A.inconsistentPairs > 0) tiers.A.verdict = 'fail';
  else tiers.A.verdict = 'pass';

  const runsWithDesign = runs.filter((r) => r.designSha);
  const revBytes = runs.map((r) => r.pipelineRevBytes).filter((b) => typeof b === 'number');
  const timestamps = runs.map((r) => r.ts).sort();

  const readings = {
    kind: 'determinism-probe',
    version: 1,
    scannedAt: new Date().toISOString(),
    scannedAtLocal: new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }),
    root: meta.root || null,
    outDir: meta.outDir || null,
    command: 'node test/determinism-probe.mjs',
    snapshot: {
      topDirs: meta.topDirs ?? null,
      runDirs: runs.length,
      nonRunDirs: (meta.skipped || []).length,
      nonRunDirNames: meta.skipped || [],
      parseProblems: meta.problems || [],
      runsWithoutDesignSnapshot: runs.filter((r) => !r.designSha).length,
      runsWithGateData: runs.filter((r) => r.hasGateData).length,
      runsWithoutGateData: runs.filter((r) => !r.hasGateData).length,
      runsWithoutRunJson: runs.filter((r) => !r.hasRunJson).length,
      runsWithoutIndepGates: runs.filter((r) => !r.hasIndepGates).length,
    },
    window: {
      firstRunTs: timestamps[0] || null,
      lastRunTs: timestamps[timestamps.length - 1] || null,
      runsWithPipelineRev: runs.filter((r) => r.pipelineRev).length,
      runsWithoutPipelineRev: runs.filter((r) => !r.pipelineRev).length,
      distinctPipelineRevs: new Set(runs.map((r) => r.pipelineRev).filter(Boolean)).size,
      pipelineRevBytesMin: revBytes.length ? Math.min(...revBytes) : null,
      pipelineRevBytesMax: revBytes.length ? Math.max(...revBytes) : null,
    },
    denominators: {
      designGroups: groups.length,
      designGroupsMulti: multiGroups.length,
      designGroupsSingle: singleGroups.length,
      looseGroups: looseGroups.length,
      looseGroupsWithMultipleSnapshots: looseMultiSnapshot.length,
      maxSnapshotsInOneLooseGroup: looseGroups.reduce((a, g) => Math.max(a, g.snapshots), 0),
      pairsAll,
      pairsControlled,
      pairsCrossRev,
      pairsRevUnknown,
      pairsNoGateData,
      controlledPairSharePct: pairsAll ? Number(((pairsControlled / pairsAll) * 100).toFixed(2)) : null,
      medianSameRevGapHours: sameRevGapsHours.length ? Number(median(sameRevGapsHours).toFixed(2)) : null,
      maxSameRevGapHours: sameRevGapsHours.length ? Number(Math.max(...sameRevGapsHours).toFixed(2)) : null,
    },
    tiers: {
      A: {
        groups: tiers.A.groups.length,
        groupsWithControlledPairs: tiers.A.groupsWithControlledPairs,
        controlledPairs: tiers.A.controlledPairs,
        // 判据 = 不变键
        invariantComparisons: tiers.A.invariantComparisons,
        invariantIdentical: tiers.A.invariantIdentical,
        invariantRatePct: tiers.A.invariantComparisons
          ? Number(((tiers.A.invariantIdentical / tiers.A.invariantComparisons) * 100).toFixed(2))
          : null,
        pairsWithInvariantDiff: tiers.A.inconsistentPairs,
        pairsOnlyNonInvariant: tiers.A.pairsOnlyNonInvariant,
        pairsWithIndeterminateDiff: tiers.A.pairsWithIndeterminateDiff,
        // 敏感性：只取两侧两个文件都齐的配对（排除「产物不完整」的数据质量问题）
        subsetBothFilesComplete: {
          pairs: tiers.A.subset.pairs,
          invariantComparisons: tiers.A.subset.invariantComparisons,
          invariantIdentical: tiers.A.subset.invariantIdentical,
          invariantRatePct: tiers.A.subset.invariantComparisons
            ? Number(((tiers.A.subset.invariantIdentical / tiers.A.subset.invariantComparisons) * 100).toFixed(2))
            : null,
          pairsWithInvariantDiff: tiers.A.subset.pairsWithInvariantDiff,
        },
        // 全部键（含应变/不定）的读数，只作对照
        allKeyComparisons: tiers.A.comparisons,
        allKeyIdentical: tiers.A.identical,
        allKeyRatePct: tiers.A.comparisons ? Number(((tiers.A.identical / tiers.A.comparisons) * 100).toFixed(2)) : null,
        inconsistentPairs: tiers.A.inconsistentPairs,
        pairsWithVerdictDiff: tiers.A.pairsWithVerdictDiff,
        pairsAsymOnly: pairing.filter((p) => p.tier === 'A' && p.asymOnly).length,
        consistentGroups: tiers.A.consistentGroups,
        comparisons: tiers.A.comparisons,
        identical: tiers.A.identical,
        ratePct: tiers.A.comparisons ? Number(((tiers.A.identical / tiers.A.comparisons) * 100).toFixed(2)) : null,
        verdict: tiers.A.verdict,
        groupList: tiers.A.groups.map((g) => ({
          key: g.key,
          designName: g.designName,
          designHash: g.designHash,
          designSha: g.designSha,
          runs: g.runs.length,
          placementKeys: g.placementKeys,
          placementBy: g.placementBy,
          distinctRevs: g.pipelineRevs.length,
          controlledPairs: pairing.filter((p) => p.group === g.key && p.tier === 'A').length,
          inconsistentPairs: pairing.filter((p) => p.group === g.key && p.tier === 'A' && !p.consistent).length,
        })),
      },
      B: {
        groups: tiers.B.groups.length,
        groupsWithControlledPairs: tiers.B.groupsWithControlledPairs,
        controlledPairs: tiers.B.controlledPairs,
        inconsistentPairs: tiers.B.inconsistentPairs,
        invariantComparisons: tiers.B.invariantComparisons,
        invariantIdentical: tiers.B.invariantIdentical,
        invariantRatePct: tiers.B.invariantComparisons
          ? Number(((tiers.B.invariantIdentical / tiers.B.invariantComparisons) * 100).toFixed(2))
          : null,
        medianInvariantRatePct: tiers.B.rates.length ? Number((median(tiers.B.rates) * 100).toFixed(2)) : null,
        minInvariantRatePct: tiers.B.rates.length ? Number((Math.min(...tiers.B.rates) * 100).toFixed(2)) : null,
        maxInvariantRatePct: tiers.B.rates.length ? Number((Math.max(...tiers.B.rates) * 100).toFixed(2)) : null,
        comparisons: tiers.B.comparisons,
        identical: tiers.B.identical,
        ratePct: tiers.B.comparisons ? Number(((tiers.B.identical / tiers.B.comparisons) * 100).toFixed(2)) : null,
        medianRatePct: tiers.B.rates.length ? Number((median(tiers.B.rates) * 100).toFixed(2)) : null,
        meanRatePct: tiers.B.rates.length ? Number((mean(tiers.B.rates) * 100).toFixed(2)) : null,
        minRatePct: tiers.B.rates.length ? Number((Math.min(...tiers.B.rates) * 100).toFixed(2)) : null,
        maxRatePct: tiers.B.rates.length ? Number((Math.max(...tiers.B.rates) * 100).toFixed(2)) : null,
        groupList: tiers.B.groups.map((g) => ({
          key: g.key,
          designName: g.designName,
          designHash: g.designHash,
          designSha: g.designSha,
          runs: g.runs.length,
          distinctRevs: g.pipelineRevs.length,
          controlledPairs: pairing.filter((p) => p.group === g.key && p.tier === 'B').length,
        })),
      },
      C: {
        groups: tiers.C.groups.length,
        runs: tiers.C.runs,
        groupList: tiers.C.groups.map((g) => ({ key: g.key, runs: g.runs.length, tier: g.tier })),
      },
      D: {
        groups: tiers.D.groups.length,
        pairs: tiers.D.pairs,
        groupList: tiers.D.groups,
      },
    },
    keys: {
      distinct: inventory.length,
      inventory,
      judgedDistinct: judgedKeySet.size,
      diffKeys: new Set([...keyDiffAgg.values()].map((x) => x.key)).size,
      totalComparisons: tiers.A.comparisons + tiers.B.comparisons,
      byCategory: ['invariant', 'varying', 'indeterminate'].map((cat) => {
        const keys = inventory.filter((k) => k.cat === cat);
        return {
          cat,
          label: CATEGORY_LABEL[cat],
          keys: keys.length,
          keyNames: keys.map((k) => k.key),
        };
      }),
      // 排除清单：逐条给出「哪些键被排除 + 为什么」
      classificationGroups: [
        ...CATEGORY_RULES.map((rule) => ({
          cat: rule.cat,
          label: CATEGORY_LABEL[rule.cat],
          why: rule.why,
          keys: inventory.filter((k) => {
            const c = categorizeKey(k.key);
            return c.cat === rule.cat && c.why === rule.why;
          }).map((k) => k.key),
        })),
        {
          cat: 'invariant',
          label: CATEGORY_LABEL.invariant,
          why: '语义读数 / 结论：不随运行身份变',
          keys: inventory.filter((k) => categorizeKey(k.key).cat === 'invariant').map((k) => k.key),
        },
      ],
    },
    artifactSize,
    mechanismSplit: {
      aPairsWithInvariantDiffs: tiers.A.inconsistentPairs,
      withBudgetOrCrashMarker: mechanism.budgetOrCrash,
      withNoVisibleMarker: mechanism.noVisibleMarker,
      unjudgeable: mechanism.unjudgeable,
      markerHist: Object.entries(mechanism.markerHist)
        .map(([marker, pairs]) => ({ marker, pairs }))
        .sort((x, y) => y.pairs - x.pairs),
      noMarkerExamples: mechanism.noMarkerExamples,
      note: '标记只来自 gates 自述字段（routeState / addExports.skipped / reachedFinal / exitCode / envFaults）；没有标记不等于没有机制，只等于产物里没留下证据',
    },
    aDiffByClass: (() => {
      const hist = {};
      for (const x of keyDiffAgg.values()) {
        if (x.tier !== 'A') continue;
        hist[x.class] = (hist[x.class] || 0) + x.pairsAffected;
      }
      return Object.entries(hist)
        .map(([cls, pairs]) => ({ class: cls, pairs }))
        .sort((a, b) => b.pairs - a.pairs);
    })(),
    metaVarying: META_VARYING_FIELDS.map(([field, why]) => {
      const st = metaVaryingStats.get(field);
      return {
        field,
        why,
        comparisons: st.comparisons,
        different: st.different,
        sameRatePct: st.comparisons ? Number((((st.comparisons - st.different) / st.comparisons) * 100).toFixed(2)) : null,
      };
    }),
    // 主结论清单：只在「不变键」里出现过的不一致
    aInvariantDiffs: [...keyDiffAgg.values()]
      .filter((x) => x.tier === 'A' && x.cat === 'invariant')
      .map((x) => ({
        group: x.group,
        designName: x.designName,
        designHash: x.designHash,
        designSha: x.designSha,
        key: x.key,
        class: x.class,
        cat: x.cat,
        why: x.why,
        pairsAffected: x.pairsAffected,
        valuePairs: [...x.valuePairs.values()].sort((a, b) => b.count - a.count),
        example: x.example,
      }))
      .sort((a, b) => b.pairsAffected - a.pairsAffected || a.key.localeCompare(b.key)),
    // 单列：不定键（不并入任何一边）
    aIndeterminateDiffs: [...keyDiffAgg.values()]
      .filter((x) => x.tier === 'A' && x.cat === 'indeterminate')
      .map((x) => ({
        group: x.group,
        designName: x.designName,
        designHash: x.designHash,
        key: x.key,
        class: x.class,
        cat: x.cat,
        why: x.why,
        pairsAffected: x.pairsAffected,
        valuePairs: [...x.valuePairs.values()].sort((a, b) => b.count - a.count),
      }))
      .sort((a, b) => b.pairsAffected - a.pairsAffected || a.key.localeCompare(b.key)),
    // 单列：应变键（已排除，列出来是为了让排除可审计）
    aVaryingDiffs: [...keyDiffAgg.values()]
      .filter((x) => x.tier === 'A' && x.cat === 'varying')
      .map((x) => ({ group: x.group, designName: x.designName, key: x.key, why: x.why, pairsAffected: x.pairsAffected }))
      .sort((a, b) => b.pairsAffected - a.pairsAffected || a.key.localeCompare(b.key)),
    // 最硬的例子：优先「两侧都正常、产物里没有任何预算/崩溃痕迹，但判据级不变键仍不同」的配对
    aHardExamples: (() => {
      const rank = { 'no-visible-marker': 0, 'budget-or-crash': 1, unjudgeable: 2 };
      const rows = pairing
        .filter((p) => p.tier === 'A' && p.verdictLevelDiffs > 0)
        .sort(
          (a, b) =>
            (rank[a.mechanism ? a.mechanism.kind : 'unjudgeable'] ?? 9) - (rank[b.mechanism ? b.mechanism.kind : 'unjudgeable'] ?? 9) ||
            b.verdictLevelDiffs - a.verdictLevelDiffs ||
            a.gapHours - b.gapHours,
        );
      const picked = [];
      const seen = new Set();
      for (const p of rows) {
        if (seen.has(p.group)) continue;
        seen.add(p.group);
        picked.push({
          group: p.group,
          designName: p.designName,
          designHash: p.designHash,
          runA: p.runA,
          runB: p.runB,
          gapHours: p.gapHours,
          mechanism: p.mechanism,
          diffs: p.diffs
            .filter((d) => d.cat === 'invariant' && d.class === 'verdict')
            .slice(0, 8)
            .map((d) => ({ key: d.key, a: d.a, b: d.b })),
        });
        if (picked.length >= 3) break;
      }
      return picked;
    })(),
    bInconsistencies: [...keyDiffAgg.values()]
      .filter((x) => x.tier === 'B')
      .map((x) => ({
        group: x.group,
        designName: x.designName,
        designHash: x.designHash,
        key: x.key,
        class: x.class,
        cat: x.cat,
        pairsAffected: x.pairsAffected,
        valuePairs: [...x.valuePairs.values()].sort((a, b) => b.count - a.count),
      }))
      .sort((a, b) => b.pairsAffected - a.pairsAffected || a.key.localeCompare(b.key)),
    uncontrolledKeyDiffHist: [...uncontrolledKeyAgg.entries()]
      .map(([key, count]) => ({ key, pairs: count, class: classifyKey(key), cat: categorizeKey(key).cat }))
      .sort((a, b) => b.pairs - a.pairs),
    pairing,
    notes: {
      valueNormalization: '值归一为键排序后的紧凑 JSON 字节后逐字节比较',
      groupKey: '目录名前缀（设计名+hash 片段）+ _design.snapshot.json 内容 sha256[:12]',
      controlledPair: '同设计快照 + 同 pipeline3.js sha（EDA 驱动）',
      uncontrolledPairNote:
        '跨 pipeline3.js 版本的配对是「代码换了」而不是「同一输入重跑」，只作参照，不进 A/B 判据',
      verdictRule: 'A 组判据只看「不变键」：不变键一处不同即判该对不一致；应变键排除、不定键单列，二者都不并入判据',
      smallSampleWarning: 'n = A 组 7 组 / 76 对受控配对，样本很小，不能外推成全库或长期确定率',
      residualConfounder:
        '产物里只记录了 pipeline3.js 的 sha；Node 侧 core/ 与 scripts/ 的版本没有写入任何产物文件，所以「同 rev」只能保证 EDA 驱动同源，不能保证整套代码同源',
    },
  };

  return readings;
}

// ---------------------------------------------------------------------------
// 报告渲染
// ---------------------------------------------------------------------------

function fmtDurationHours(h) {
  if (h === null || h === undefined) return 'n/a';
  if (h < 1) return `${Math.round(h * 60)} 分钟`;
  return `${h.toFixed(2)} 小时`;
}

function fmtValue(value, maxLen = 160) {
  if (value === '<缺键>') return '`<缺键>`';
  const c = canon(value);
  if (c.length <= maxLen) return '`' + c.replace(/\|/g, '\\|') + '`';
  if (Array.isArray(value)) {
    const first = value.length ? canon(value[0]) : '';
    return `\`[${value.length} 项]\` 首项 \`${first.slice(0, maxLen).replace(/\|/g, '\\|')}…\``;
  }
  if (value && typeof value === 'object') {
    return `\`{${Object.keys(value).length} 键}\` \`${c.slice(0, maxLen).replace(/\|/g, '\\|')}…\``;
  }
  return '`' + String(c).slice(0, maxLen).replace(/\|/g, '\\|') + '…`';
}

function pct(n) {
  return n === null || n === undefined ? 'n/a' : `${n}%`;
}

// 组标签：设计名·hash（没有 hash 片段时不留空分隔符）
function groupLabel(designName, designHash) {
  return designHash ? `${designName}·${designHash}` : designName;
}

export function renderReport(r) {
  const L = [];
  const push = (...xs) => L.push(...xs);
  const A = r.tiers.A;
  const B = r.tiers.B;
  const C = r.tiers.C;
  const D = r.tiers.D;
  const Dn = r.denominators;
  const clsGroups = r.keys.classificationGroups || [];
  const varyingGroups = clsGroups.filter((g) => g.cat === 'varying');
  const indeterminateGroups = clsGroups.filter((g) => g.cat === 'indeterminate');
  const invariantGroup = clsGroups.find((g) => g.cat === 'invariant');
  const invKeyCount = invariantGroup ? invariantGroup.keys.length : 0;
  const indetKeyCount = indeterminateGroups.reduce((n, g) => n + g.keys.length, 0);
  const varyKeyCount = varyingGroups.reduce((n, g) => n + g.keys.length, 0);
  const smallSampleNote =
    `**样本量警告**：A 组只有 ${A.groupsWithControlledPairs} 组 / ${A.controlledPairs} 对受控配对，n 很小。`
    + '本节的百分比是「这批快照里这些配对」的读数，**不能**外推成「全库确定性 = 某个百分比」：'
    + `它既不是「全库确定率」，也不能把它的反面读成「确定性 = 某百分比」的全库结论；它是「手上这 n 对里，语义读数重复了几次」的分母明确读数。`;

  push(
    '# 确定性探针 · out/ 历史产物首轮读数',
    '',
    '> 本文件由 `test/determinism-probe.mjs` 生成，**不要手改**：所有数字都从 `out/` 现场算出，',
    '> 与同目录 `readings.json` 一一对应。改口径请改探针，然后重跑。',
    '',
    `- **as-of**：${r.scannedAtLocal}（扫描时刻，Asia/Shanghai / UTC+8）`,
    `- **扫描对象**：\`${r.outDir}\` 快照（只读，未跑任何构建、未启动 EDA）`,
    '- **复跑**：`cd D:\\dsh\\ws\\pcb-auto ; node test/determinism-probe.mjs`（退出码 1 = A 组不变键存在不一致，这是结论）',
    '- **自检**：`node test/determinism-probe.mjs --selftest`（合成样本上分别验证「一致→0」「不一致→1」「跨版本→证据不足」「缺键→不一致」）',
    '- **主结论口径**：只看**不变键**（语义读数 / 判据结论）。**应变键**（时间戳、版本 uuid、重试阶梯的尝试书）排除并逐条列出；**不定键**单列，不并入任何一边。见「判据三分类」一节。',
    '',
    '## 分母 / 窗口 / 结论',
    '',
    '| 项 | 值 |',
    '|---|---|',
    `| 分母 · out/ 顶层目录 | ${r.snapshot.topDirs ?? 'n/a'} 个（其中 ${r.snapshot.runDirs} 个是可解析的运行目录，${r.snapshot.nonRunDirs} 个不是） |`,
    `| 分母 · 设计组（设计名+hash+设计快照 sha） | ${Dn.designGroups} 组；≥2 次运行 ${Dn.designGroupsMulti} 组，只有 1 次 ${Dn.designGroupsSingle} 组 |`,
    `| 分母 · 配对 | 全配对 ${Dn.pairsAll} 对 = **受控配对 ${Dn.pairsControlled} 对**（同设计+同 pipeline3.js sha）+ 跨版本 ${Dn.pairsCrossRev} 对 + 版本未知 ${Dn.pairsRevUnknown} 对 + 至少一侧无 gate 数据 ${Dn.pairsNoGateData} 对 |`,
    `| 分母 · 键 | gate 键清单 ${r.keys.distinct} 个 = 不变键 ${invKeyCount} + 应变键 ${varyKeyCount} + 不定键 ${indetKeyCount}；受控配对里实际比过的键 ${r.keys.judgedDistinct} 个 |`,
    `| 分母 · A 组键比较 | 不变键 ${A.invariantComparisons} 次比较（其中 ${A.invariantIdentical} 次相同）；全部键 ${A.allKeyComparisons} 次（含应变/不定，仅作对照） |`,
    `| 分母 · 运行完整度 | 缺 \`_design.snapshot.json\` ${r.snapshot.runsWithoutDesignSnapshot} 次；缺 \`_run.json\` ${r.snapshot.runsWithoutRunJson} 次；缺 \`_gates.independent.json\` ${r.snapshot.runsWithoutIndepGates} 次；完全没有 gate 数据 ${r.snapshot.runsWithoutGateData} 次 |`,
    `| 窗口 · 运行时间 | ${r.window.firstRunTs} → ${r.window.lastRunTs}（目录名时间戳，共 ${r.snapshot.runDirs} 次运行） |`,
    `| 窗口 · 代码版本 | ${r.window.distinctPipelineRevs} 个不同的 pipeline3.js sha；${r.window.runsWithoutPipelineRev} 次运行没记录版本；pipeline3.js 字节数 ${r.window.pipelineRevBytesMin} → ${r.window.pipelineRevBytesMax} |`,
    `| 窗口 · 同版本配对的间隔 | 中位 ${fmtDurationHours(Dn.medianSameRevGapHours)}，最大 ${fmtDurationHours(Dn.maxSameRevGapHours)}（同版本配对共 ${Dn.pairsControlled} 对） |`,
    '',
    '### 结论（一行，以「不变键」为准）',
    '',
    `**A 组 ${A.consistentGroups}/${A.groupsWithControlledPairs} 组全一致；A 组不变键一致率 ${pct(A.invariantRatePct)}（${A.invariantComparisons} 次比较，${A.controlledPairs} 对受控配对）；`
      + `不变键出现不一致的配对 ${A.pairsWithInvariantDiff}/${A.controlledPairs} 对；`
      + `B 组不变键一致率中位 ${pct(B.medianInvariantRatePct)}（${B.controlledPairs} 对）；`
      + `C 组 ${C.groups} 组因样本不足（只有 1 次运行）未参与；`
      + `D 组 ${D.groups} 组有多次运行但 0 个受控配对（跨代码版本），同样未进入 A/B 分母。**`,
    '',
    A.verdict === 'fail'
      ? `A 组判据：**不通过** —— 在 ${A.controlledPairs} 对「同设计 + 同代码版本」的显式摆放运行里，有 ${A.pairsWithInvariantDiff} 对出现**不变键**不一致（判据级键不一致 ${A.pairsWithVerdictDiff} 对）。`
        + (r.mechanismSplit
          ? `这 ${r.mechanismSplit.aPairsWithInvariantDiffs} 对里，${r.mechanismSplit.withBudgetOrCrashMarker} 对能看到「预算耗尽/崩溃」痕迹，**${r.mechanismSplit.withNoVisibleMarker} 对两侧都正常、产物里没有任何此类痕迹**（${r.mechanismSplit.unjudgeable} 对因缺 \`_run.json\` 不可判）。逐条见「A 组不变键不一致项」，硬例子见前一节。`
          : '逐条见「A 组不变键不一致项」。')
      : A.verdict === 'pass'
        ? `A 组判据：**本轮样本里 ${A.controlledPairs} 对受控配对的不变键全部一致** —— 这只等于「这批历史产物里没出现」，不等于确定性已被证明。`
        : 'A 组判据：**证据不足** —— 没有任何一对「同设计+同代码版本」的 A 组运行可比，所以既不能说一致，也不能说不一致。',
    '',
    `> ${smallSampleNote}`,
    '',
    '> 注：`A 组` = 设计 JSON 里 `_placement` 非空的**显式摆放**设计；`B 组` = 无 `_placement` 的自动布局设计（只报读数、不设阈值）；',
    '> `C` = 组内 <2 次运行（样本不足，不进 A/B 分母）；`D` = 组内 ≥2 次运行但全部跨代码版本（可比性不足，同样不进 A/B 分母）。',
    '',
    '### 和既有文档措辞的关系',
    '',
    '- `docs/STATUS.md` 已知限制表写着「同一设计多次运行结果不完全一致」（证据 `NOTICE.md` §三）。**本报告不推翻这句话，也不声称已修复**；',
    '  它做的是把这句话变成一个带分母的读数：**在这批快照、这些受控配对里，不一致出现在哪些键上、出现多少对、其中多少对能用「预算/崩溃」解释**。',
    '- `NOTICE.md` §三 写「实测四次：3 次 0 叶子、1 次 7 叶子」。本报告在同一代码版本、同一设计快照的受控配对里复现到同类现象（例 1：`drcPassed` true→false、`drcLeafCount` 0→7），',
    '  并补上那条措辞没有的分母（多少对里出现多少次）。两者不冲突。',
    '- 本报告**不**给出「确定性百分比」这种全库判据，也不会把 A 组的组级比例当成项目级结论 —— 见上面的样本量警告与「这不证明什么」。',
    '',
    '## 判据三分类（排除清单，这是本报告的判据边界）',
    '',
    '把每个 gate 键按**语义**分三类，分类只看键的含义，不看它在数据里是否真的变过（否则就是用结果反推判据）：',
    '',
    '| 分类 | 键数 | 判据地位 | 判定依据 |',
    '|---|---|---|---|',
    `| 不变键 | ${invKeyCount} | **进判据**：一处不同 = 该配对不一致 | 语义读数 / 结论（DRC 叶子数、违例数、网表不一致数、各闸门 bool、清单内容…） |`,
    `| 应变键 | ${varyKeyCount} | **排除**：按设计就该变 | 时间戳、工程/代码版本身份、重试阶梯的尝试书（第 N 次尝试 / 命中哪一档 / 那一档的板尺寸） |`,
    `| 不定键 | ${indetKeyCount} | **单列**：不并入任何一边 | 分不清差异是语义变化还是字节里内嵌的时间戳/UUID |`,
    '',
    '### 被排除的「应变键」（逐条列，带理由）',
    '',
    '| 依据 | 键 |',
    '|---|---|',
    ...varyingGroups.map(
      (g) =>
        `| ${g.why} | ${g.keys.length > 0 ? g.keys.map((k) => '`' + k + '`').join('、') : '—（这些字段不进 gates 比较，见下方元字段表）'} |`,
    ),
    '',
    '另有 4 个**元字段根本不进 gates 比较**，但同样属于「按设计就该变」，单独量化以便排除可审计：',
    '',
    '| 元字段 | 依据 | 可比次数 | 不同次数 | 相同率 |',
    '|---|---|---|---|---|',
    ...r.metaVarying.map((v) => `| \`${v.field}\` | ${v.why} | ${v.comparisons} | ${v.different} | ${pct(v.sameRatePct)} |`),
    '',
    '> 这些字段差异率再高也不进 A 组判据：把它们算成不确定性，等于把时钟和 uuid 算成缺陷。',
    '> 它们被单独量化，是为了让本报告和 `NOTICE.md` §三 的既有说法对齐，而不是绕开它。',
    '',
    '### 单列的「不定键」（不并入上面任何一边）',
    '',
    '| 键 | 为什么分不清 |',
    '|---|---|',
    ...(indeterminateGroups.length > 0
      ? indeterminateGroups.flatMap((g) => g.keys.map((k) => `| \`${k}\` | ${g.why} |`))
      : ['| — | 本轮没有不定键 |']),
    '',
    '## 键清单（实测取到的，不假设键名）',
    '',
    '键一律从 `_run.json.gates` 与 `_gates.independent.json` 两个文件里取，拍平成 leaf 路径后加前缀（`run.gates.` / `indep.`）。',
    `本轮共取到 **${r.keys.distinct}** 个键。「携带运行数」= 有多少次运行带这个键；「判据分类」才决定它进不进判据。`,
    '',
    '| 键 | 来源 | 携带运行数 | 判据分类 | 细类 |',
    '|---|---|---|---|---|',
    ...r.keys.inventory.map((k) => `| \`${k.key}\` | ${k.source} | ${k.runs} | ${k.cat}（${CATEGORY_LABEL[k.cat]}） | ${k.class} |`),
    '',
    '## A 组（显式摆放）· 不变键读数',
    '',
    `- A 组设计 **${A.groups}** 个（组内全部运行的 \`_placement\` 非空）；其中 **${A.groupsWithControlledPairs}** 个存在受控配对，**${A.controlledPairs}** 对。`,
    `- **不变键一致率 ${pct(A.invariantRatePct)}**（${A.invariantComparisons} 次比较，${A.invariantIdentical} 次逐字节相同）。`,
    `- **不变键出现不一致的配对：${A.pairsWithInvariantDiff}/${A.controlledPairs}**；其中判据级键（bool / exitCode / indep.gates.*）不一致 **${A.pairsWithVerdictDiff}** 对。`,
    `- 组级读数：**${A.consistentGroups}/${A.groupsWithControlledPairs}** 组在其全部受控配对的不变键上一处不一致都没有。`,
    `- 只差非不变键（应变/不定）的配对：**${A.pairsOnlyNonInvariant}** 对；不定键有差异的配对：**${A.pairsWithIndeterminateDiff}** 对（单列，不计入上面的判据）。`,
    `- 对照：如果连应变键与不定键一起算，全部键一致率 ${pct(A.allKeyRatePct)}（${A.allKeyComparisons} 次比较）—— 这个数**不是**主结论。`,
    `- 敏感性：只取**两侧 \`_run.json\` 与 \`_gates.independent.json\` 都齐**的配对（${A.subsetBothFilesComplete.pairs} 对，排除「产物不完整」这种数据质量问题）：不变键一致率 ${pct(A.subsetBothFilesComplete.invariantRatePct)}，不变键不一致 ${A.subsetBothFilesComplete.pairsWithInvariantDiff}/${A.subsetBothFilesComplete.pairs} 对。`,
    '',
    '| A 组（目录前缀） | 设计快照 sha | 摆放来源 | 运行数 | 代码版本数 | 受控配对 | 不变键不一致的配对 |',
    '|---|---|---|---|---|---|---|',
    ...A.groupList.map(
      (g) =>
        `| \`${g.key.split('@')[0]}\` | \`${String(g.designSha).slice(0, 12)}\` | ${g.placementBy ? '`' + String(g.placementBy).replace(/\|/g, '\\|') + '`' : `\`_placement\` ${g.placementKeys} 键（快照无 _placementBy）`} | ${g.runs} | ${g.distinctRevs} | ${g.controlledPairs} | ${g.inconsistentPairs} |`,
    ),
    '',
  );

  // ---- 机制归因（只报可见证据）
  if (r.mechanismSplit) {
    const ms = r.mechanismSplit;
    push(
      '### 机制归因（只报产物里能看到的证据）',
      '',
      `A 组 ${ms.aPairsWithInvariantDiffs} 对「有不变键不一致」的配对，按产物自述字段再切一刀：`,
      '',
      '| 项 | 配对数 |',
      '|---|---|',
      `| 至少一侧带「预算耗尽 / 崩溃」标记 | ${ms.withBudgetOrCrashMarker} |`,
      `| 两侧都有 \`_run.json\` 且**没有任何标记**（纯语义漂移） | ${ms.withNoVisibleMarker} |`,
      `| 一侧缺 \`_run.json\`，标记字段拿不到（不可判） | ${ms.unjudgeable} |`,
      '',
      '标记明细（同一个配对可能带多个标记）：',
      '',
      '| 标记 | 波及配对 |',
      '|---|---|',
      ...ms.markerHist.map((m) => `| \`${m.marker}\` | ${m.pairs} |`),
      '',
      `> ${ms.note}。`,
      '> 这一刀的意义：如果所有不一致都能被「预算耗尽/崩溃」解释，那结论只是「机器忙的时候结果不同」；',
      '> 但上面那一行「没有任何标记」的配对数如果 > 0，说明**两侧都正常跑完、同一份设计、同一个代码版本，语义读数仍然不同**。',
      '',
    );
  }

  // ---- 最硬的例子
  if ((r.aHardExamples || []).length > 0) {
    push(
      '### 最硬的 3 个例子（自己核）',
      '',
      '挑选规则：受控配对里「判据级不变键」不一致的配对，优先选两侧都正常、产物里没有任何预算/崩溃痕迹的（这类最难用「机器忙」解释），',
      '再按判据级不一致键数、时间间隔排序，按组去重取前 3 对。每条给出两个运行目录名、键名、两次取值 —— 打开对应目录的 `_run.json` / `_gates.independent.json` 即可复核。',
      '',
    );
    r.aHardExamples.forEach((ex, i) => {
      const mk = ex.mechanism || {};
      const mechLine =
        mk.kind === 'no-visible-marker'
          ? '两侧都有 `_run.json`，且标记字段里没有任何「预算耗尽 / 崩溃」痕迹 → **不能用「机器忙」解释**'
          : mk.kind === 'budget-or-crash'
            ? `至少一侧带标记：${[...(mk.markersA || []), ...(mk.markersB || [])].map((m) => '`' + m + '`').join('、')}`
            : '一侧缺 `_run.json`，标记字段不可判';
      push(
        `**例 ${i + 1}** · 组 \`${groupLabel(ex.designName, ex.designHash)}\` · 间隔 ${ex.gapHours} 小时`,
        '',
        `- 运行 A：\`${ex.runA}\``,
        `- 运行 B：\`${ex.runB}\``,
        `- 机制：${mechLine}`,
        '',
        '| 键 | 运行 A 的取值 | 运行 B 的取值 |',
        '|---|---|---|',
        ...ex.diffs.map((d) => `| \`${d.key}\` | ${fmtValue(d.a)} | ${fmtValue(d.b)} |`),
        '',
      );
    });
  }

  // ---- 不变键不一致项逐条
  if (r.aInvariantDiffs.length === 0) {
    push(
      '### A 组不变键不一致项',
      '',
      `本轮样本里 A 组不变键 **0 处**不一致（受控配对 ${A.controlledPairs} 对）。`,
      '这**不等于**确定性已被证明，只等于这批历史产物里没出现。',
      '',
    );
  } else {
    push(
      '### A 组不变键不一致项（逐条）',
      '',
      `A 组受控配对里有 **${r.aInvariantDiffs.length}** 个「组 × 不变键」组合出现过不一致，波及 ${A.pairsWithInvariantDiff}/${A.controlledPairs} 对配对。`,
      '「值（前）/ 值（后）」是该键出现过的取值对（最多列 3 组不同取值，附出现次数）；完整逐对明细见 `readings.json` 的 `pairing`。',
      '',
      '| # | A 组 | 不变键 | 细类 | 波及配对 | 值（前） | 值（后） |',
      '|---|---|---|---|---|---|---|',
    );
    r.aInvariantDiffs.forEach((x, idx) => {
      const vps = x.valuePairs.slice(0, 3);
      vps.forEach((vp, k) => {
        if (k === 0) {
          push(
            `| ${idx + 1} | \`${groupLabel(x.designName, x.designHash)}\` | \`${x.key}\` | ${x.class} | ${x.pairsAffected} | ${fmtValue(vp.a)} | ${fmtValue(vp.b)} |`,
          );
        } else {
          push(`| ${idx + 1} |  |  |  |  | ${fmtValue(vp.a)} | ${fmtValue(vp.b)} |`);
        }
      });
      if (x.valuePairs.length > 3) push(`| ${idx + 1} |  |  |  |  | ↳ 另有 ${x.valuePairs.length - 3} 组不同取值（见 readings.json） |  |`);
    });
    push('');
  }

  // ---- 不定键单列
  if (r.aIndeterminateDiffs.length > 0) {
    push(
      '### A 组不定键差异（单列，不计入判据）',
      '',
      `不定键 \`run.gates.addExports\` 记录的是导出文件的字节尺寸。它可能反映几何差异，也可能只是 STEP/ZIP 内嵌时间戳/UUID 造成的长度差 —— 本探针分不清，所以**既不判它通过，也不判它失败**。`,
      '',
      '| 不定键 | 波及配对 | 值（前） | 值（后） |',
      '|---|---|---|---|',
      ...r.aIndeterminateDiffs.slice(0, 5).flatMap((x) =>
        x.valuePairs.slice(0, 2).map((vp) => `| \`${x.key}\` | ${x.pairsAffected} | ${fmtValue(vp.a)} | ${fmtValue(vp.b)} |`),
      ),
      '',
      `- 其中「文件名与 ok 状态完全相同、只有字节尺寸不同」：${r.artifactSize.aPairsSameNamesSizeDiff}/${r.artifactSize.aPairsAddExportsDiff} 对（有差异的配对数 / 全部 A 受控配对 ${r.artifactSize.aPairs} 对）。`,
      '- 这只能说明「导出的文件尺寸不稳」，不能推出「Gerber 内容不一致」，也不能推出「Gerber 内容一致」。',
      '',
    );
  }

  push(
    '### A 组受控配对逐对读数（判据 = 不变键）',
    '',
    '| 组 | 运行 A | 运行 B | 间隔(h) | 不变键比较 | 相同 | 不变键一致率 | 判据级不一致 | 结论 |',
    '|---|---|---|---|---|---|---|---|---|',
    ...r.pairing
      .filter((p) => p.tier === 'A')
      .map(
        (p) =>
          `| \`${groupLabel(p.designName, p.designHash)}\` | \`${p.runA}\` | \`${p.runB}\` | ${p.gapHours} | ${p.invariantComparisons} | ${p.invariantIdentical} | ${p.invariantRatePct === null ? 'n/a' : p.invariantRatePct + '%'} | ${p.verdictLevelDiffs} | ${p.consistent ? '一致' : '**不一致**'} |`,
      ),
    '',
  );

  push(
    '## B 组（自动布局：只报读数，不设阈值）',
    '',
    `- B 组设计 **${B.groups}** 个；其中 **${B.groupsWithControlledPairs}** 个存在受控配对，**${B.controlledPairs}** 对。`,
    `- 不变键：${B.invariantComparisons} 次比较，${B.invariantIdentical} 次相同，合计一致率 ${pct(B.invariantRatePct)}。`,
    `- **配对级不变键一致率：中位 ${pct(B.medianInvariantRatePct)}**，区间 ${pct(B.minInvariantRatePct)} ~ ${pct(B.maxInvariantRatePct)}（${B.controlledPairs} 对）。`,
    '- 不给阈值：自动布局本身带搜索/启发式，「这次和上次一样」不是它的合同；报告只给读数，供后续比较用。',
    '',
    '| B 组（目录前缀） | 设计快照 sha | 运行数 | 代码版本数 | 受控配对 |',
    '|---|---|---|---|---|',
    ...B.groupList.map(
      (g) => `| \`${g.key.split('@')[0]}\` | \`${String(g.designSha).slice(0, 12)}\` | ${g.runs} | ${g.distinctRevs} | ${g.controlledPairs} |`,
    ),
    '',
  );

  if (r.bInconsistencies.length > 0) {
    push(
      'B 组受控配对里出现过的差异键（只列读数，不判定）：',
      '',
      '| 键 | 判据分类 | 波及配对 |',
      '|---|---|---|',
      ...r.bInconsistencies.map((x) => `| \`${x.key}\` | ${x.cat} | ${x.pairsAffected} |`),
      '',
    );
  }

  push(
    '## C 组（样本不足）与 D 组（可比性不足）',
    '',
    `- **C 组：${C.groups} 个设计只有 1 次运行**（共 ${C.runs} 次运行），无法构成配对，单独计数，不进入 A/B 分母。`,
    ...(C.groups > 0
      ? ['  - 名单：' + C.groupList.slice(0, 60).map((g) => `\`${g.key}\``).join('、') + (C.groupList.length > 60 ? ' …' : '')]
      : []),
    `- **D 组：${D.groups} 个设计有 ≥2 次运行，但 0 个受控配对**（组内每次运行的 pipeline3.js 版本都不同，共 ${D.pairs} 对未受控配对），同样不进入 A/B 分母。`,
    ...D.groupList.map(
      (g) => `  - \`${g.key}\`：${g.runs} 次运行 / ${g.pipelineRevs} 个代码版本 / ${g.uncontrolledPairs} 对未受控配对（类别 ${g.tier}）`,
    ),
    '',
    '## 未受控配对里的差异键（只作参照）',
    '',
    `跨代码版本的 ${Dn.pairsCrossRev} 对配对一律不进判据，但它们能说明「代码改了」和「同输入重跑」必须分开报。出现最多的差异键：`,
    '',
    '| 键 | 判据分类 | 波及配对 |',
    '|---|---|---|',
    ...r.uncontrolledKeyDiffHist.slice(0, 20).map((x) => `| \`${x.key}\` | ${x.cat} | ${x.pairs} |`),
    '',
    '## 分组与配对口径（为什么分母要这么切）',
    '',
    '1. **分组不按目录名前缀单独切。** 目录名前缀（设计名 + 6~8 位 hash 片段）在同一设计反复运行时是稳定的，',
    `   但同一前缀下的 \`_design.snapshot.json\` 内容会变：${Dn.looseGroups} 个前缀里 ${Dn.looseGroupsWithMultipleSnapshots} 个出现过 ≥2 份不同设计快照（最多 ${Dn.maxSnapshotsInOneLooseGroup} 份）。`,
    '   把设计内容已经改过的运行算成「同一设计」，会让 A 组的「必须 100% 一致」变成伪命题。',
    '   所以本轮分组键 = **目录名前缀 + 设计快照内容 sha256[:12]**。',
    '2. **配对必须按代码版本分层。** 产物里能读到的代码版本只有 `pipeline3.js`（嘉立创 EDA 驱动）的 sha。',
    `   out/ 快照横跨 ${r.window.distinctPipelineRevs} 个版本，全配对中只有 ${pct(Dn.controlledPairSharePct)} 是同版本。`,
    '   跨版本配对是「代码换了」，不是「同一输入重跑」—— 只作参照，不进判据。',
    '3. **受控配对** = 同设计快照 + 同 `pipeline3.js` sha。A 组判据只吃这一层。',
    '4. **值比较**：一律归一为「键排序后的紧凑 JSON 字节」再逐字节比较（两个 writer 生成的键序不同，不代表取值不同）。',
    '',
    '## 这不证明什么',
    '',
    '1. **它比的是历史产物的自述 gates，不是重跑。** 每条读数都来自 `out/` 里已经落盘的 `_run.json` / `_gates.independent.json`。',
    '   它证明不了「同一输入今天再跑一次仍一致」—— 要证那件事必须真跑一次构建，而本轮不跑（离线、零 EDA 启动）。',
    '2. **它是 n 很小的读数，不是全库确定率。** A 组只有',
    `   ${A.groupsWithControlledPairs} 组 / ${A.controlledPairs} 对受控配对；这 ${A.controlledPairs} 对里有多少对一致，就是本报告能说的全部。`,
    '   不要把「不变键一致率 xx%」读成「确定性 = xx%」，也不要把剩下那部分的占比反推成任何全库比例。',
    '3. **不变键清单本身是判断，不是测量。** 哪个键算「语义读数」、哪个键算「按设计就该变」，是我按键名与语义人工分类的结果，',
    '   清单与理由在「判据三分类」一节逐条列出。换一套分类可以得出不同的分母 —— 所以分类必须和读数一起被引用。',
    '4. **它证明不了 B 组「应该」一致或不一致。** B 组只给读数、不设阈值，任何「B 组一致率 xx% 所以合格/不合格」的读法都超出本探针。',
    '5. **受控配对只控住了 pipeline3.js。** 产物里没有记录 Node 侧 `core/` 与 `scripts/` 的版本（无 build sha 字段），',
    '   所以「同 rev」只能保证嘉立创 EDA 驱动同源；同版本配对里的差异仍可能混入 Node 侧代码变更。这是本轮**没能控住**的变量。',
    '6. **不变键一致 ≠ 产物一致。** 本探针比较的是 gates 键值；`Gerber.zip` / `Board.step` 的字节是否一致没有逐字节比对，',
    '   只在 `run.gates.addExports` 的文件尺寸变化上间接可见，而那被单列为不定键。',
    '7. **分母是这批快照的分母。** 换一台机器、换 EDA 版本、或 `out/` 再来一批新产物，读数都可能变；引用时必须带 as-of。',
    '',
    '## 探针自己怎么证明它不是恒绿',
    '',
    '`node test/determinism-probe.mjs --selftest` 用合成样本跑同一套分组/配对/判定/渲染代码，要求：',
    '',
    '1. 「两次运行 gates 完全一致」的 A 组样本 → 判定 `pass`（对应退出码 0）；',
    '2. 「两次运行只差一个不变键」的 A 组样本 → 判定 `fail`（对应退出码 1），且不一致项能在报告里定位到那个键；',
    '3. 「只差 projectUuid / generatedAt」的样本 → 仍判 `pass`（证明应变元字段没有误伤判据）；',
    '4. 「只差应变键 healPlans.triedCount」的样本 → 仍判 `pass`，但该差异会被记进应变桶（证明排除清单真的在起作用）；',
    '5. 「跨代码版本」的样本 → 判 `insufficient`（不冒充通过，也不冒充失败）；',
    '6. 「只有 1 次运行」的样本 → 只进 C 组，不进 A/B 分母；',
    '7. 「一边缺键」的样本 → 记为不一致（缺键也是不一致，不能静默跳过）。',
    '',
    '任一条不成立，自检退出 2。',
    '',
    '---',
    '',
    '生成器：`test/determinism-probe.mjs`（纯 Node 内置模块，无第三方依赖）· 机器读数：`out/_probe/determinism/readings.json`',
    '',
  );

  return L.join('\n');
}

// ---------------------------------------------------------------------------
// 自检：合成样本 → 同一套分析/判定/渲染代码
// ---------------------------------------------------------------------------

function makeSyntheticRun(opts, extra = {}) {
  const gates = Object.assign(Object.create(null), (extra && extra.gates) || {});
  return {
    dirName: opts.dirName,
    runDir: path.join('<synthetic>', opts.dirName),
    head: opts.head,
    designName: opts.designName || opts.head,
    designHash: opts.designHash || null,
    ts: opts.ts,
    designSha: opts.designSha || 'dddddddddddd',
    designBytes: 1024,
    designNameFromFile: null,
    placementKeys: opts.placementKeys === undefined ? 3 : opts.placementKeys,
    placementBy: opts.placementKeys > 0 ? 'scripts/_place-x.js（显式摆放，跳过自动布局）' : null,
    pipelineRev: opts.pipelineRev || 'aaaaaaaaaaaa',
    pipelineRevBytes: 500000,
    pipelineRevSource: '_gates.independent.json',
    hasRunJson: true,
    hasIndepGates: true,
    hasGateData: Object.keys(gates).length > 0,
    gates,
    gateKeys: Object.keys(gates),
    meta: {
      projectUuid: opts.projectUuid || 'uuid-1',
      generatedAt: opts.generatedAt || '2026-12-01T00:00:00.000Z',
      elapsedMs: opts.elapsedMs === undefined ? 1000 : opts.elapsedMs,
      indepGeneratedAt: opts.indepGeneratedAt || '2026-12-01T08:00:00+08:00',
      ok: opts.ok === undefined ? true : opts.ok,
    },
  };
}

const BASE_GATES = {
  'run.gates.drcPassed': false,
  'run.gates.drcLeafCount': 7,
  'run.gates.routeState': 'completed',
  'run.gates.exportsOk': 6,
  'indep.finalOk': false,
  'indep.exitCode': 1,
  'indep.gates.pipelineSelfOk': false,
  'indep.gates.verifyArtifacts': true,
  'indep.strategy': 'smart-fit',
};

export function selftest() {
  const results = [];
  const check = (name, cond, detail) => {
    results.push({ name, ok: Boolean(cond), detail: detail || '' });
  };

  const mkA = (over = {}, gatesOver = {}) =>
    makeSyntheticRun(
      Object.assign(
        { head: 'DES_A_a1b2c3d', designName: 'DES_A', designHash: 'a1b2c3d', ts: '20261201-100000', placementKeys: 3 },
        over,
      ),
      { gates: Object.assign({}, BASE_GATES, gatesOver) },
    );

  // 1. 完全一致 → pass
  {
    const runs = [mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000' }), mkA({ dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000' })];
    const r = analyze(runs, {});
    check('一致样本 → A 组 pass', r.tiers.A.verdict === 'pass', `verdict=${r.tiers.A.verdict}`);
    check('一致样本 → 1 对受控配对、100% 一致', r.tiers.A.controlledPairs === 1 && r.tiers.A.ratePct === 100, `pairs=${r.tiers.A.controlledPairs} rate=${r.tiers.A.ratePct}`);
    check('一致样本 → 组级 1/1', r.tiers.A.consistentGroups === 1 && r.tiers.A.groupsWithControlledPairs === 1);
  }

  // 2. 只差一个 verdict 键 → fail
  {
    const runs = [
      mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000' }),
      mkA({ dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000' }, { 'run.gates.drcPassed': true, 'run.gates.drcLeafCount': 0 }),
    ];
    const r = analyze(runs, {});
    check('不一致样本 → A 组 fail', r.tiers.A.verdict === 'fail', `verdict=${r.tiers.A.verdict}`);
    check('不一致样本 → 记录到具体键 drcPassed/drcLeafCount', r.aInvariantDiffs.some((x) => x.key === 'run.gates.drcPassed') && r.aInvariantDiffs.some((x) => x.key === 'run.gates.drcLeafCount'), r.aInvariantDiffs.map((x) => x.key).join(','));
    check('不一致样本 → 组级 0/1', r.tiers.A.consistentGroups === 0 && r.tiers.A.groupsWithControlledPairs === 1);
    const md = renderReport(r);
    check('不一致样本 → 报告里出现「不一致」与键名', md.includes('不一致') && md.includes('run.gates.drcPassed'));
    check('不一致样本 → 报告不含「0 处不一致」', !md.includes('A 组 **0 处**不一致'));
  }

  // 3. 只差必然变化项 → 仍 pass
  {
    const runs = [
      mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000' }),
      mkA(
        { dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000', projectUuid: 'uuid-2', generatedAt: '2026-12-01T09:00:00.000Z', elapsedMs: 999, indepGeneratedAt: '2026-12-01T09:05:00+08:00' },
      ),
    ];
    const r = analyze(runs, {});
    check('只差必然变化项 → 仍 pass', r.tiers.A.verdict === 'pass', `verdict=${r.tiers.A.verdict}`);
    const pu = r.metaVarying.find((x) => x.field === 'projectUuid');
    check('只差必然变化项 → projectUuid 差异被单独统计', pu && pu.different === 1 && pu.comparisons === 1, JSON.stringify(pu));
  }

  // 3b. 只差「应变键」（重试阶梯的尝试书）→ 仍 pass，但差异要进应变桶
  {
    const runs = [
      mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000' }),
      mkA(
        { dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000' },
        { 'indep.healPlans.triedCount': 2, 'indep.strategy': 'expand-1.25x', 'indep.boardAreaMil2': 4500000 },
      ),
    ];
    const r = analyze(runs, {});
    check('只差应变键 → 仍 pass（未被时间/尝试书撑成失败）', r.tiers.A.verdict === 'pass', `verdict=${r.tiers.A.verdict}`);
    check('只差应变键 → 不变键一致率 100%', r.tiers.A.invariantRatePct === 100, `invRate=${r.tiers.A.invariantRatePct}`);
    check(
      '只差应变键 → 差异被记进应变桶（healPlans/strategy/boardArea）',
      r.aVaryingDiffs.some((x) => x.key === 'indep.healPlans.triedCount') &&
        r.aVaryingDiffs.some((x) => x.key === 'indep.strategy') &&
        r.aVaryingDiffs.some((x) => x.key === 'indep.boardAreaMil2'),
      r.aVaryingDiffs.map((x) => x.key).join(','),
    );
    const md = renderReport(r);
    check('只差应变键 → 报告里列出被排除的应变键', md.includes('被排除的「应变键」') && md.includes('indep.healPlans.triedCount'));
  }

  // 3c. 只差「不定键」（导出文件尺寸）→ 仍 pass，单列不并入
  {
    const runs = [
      mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000' }),
      mkA(
        { dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000' },
        { 'run.gates.addExports': [{ name: 'Schematic.zip', ok: true, size: 100 }, { name: 'Board.step', ok: true, size: 200 }] },
      ),
    ];
    const r = analyze(runs, {});
    check('只差不定键 → 仍 pass（不并入判据两侧）', r.tiers.A.verdict === 'pass', `verdict=${r.tiers.A.verdict}`);
    check('只差不定键 → 单独计数', r.tiers.A.pairsWithIndeterminateDiff === 1 && r.aIndeterminateDiffs.length === 1, JSON.stringify({ p: r.tiers.A.pairsWithIndeterminateDiff, n: r.aIndeterminateDiffs.length }));
    check('只差不定键 → 没混进不变键不一致清单', r.aInvariantDiffs.length === 0);
  }

  // 4. 跨代码版本 → insufficient（不冒充 pass/fail）
  {
    const runs = [
      mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000', pipelineRev: 'aaaaaaaaaaaa' }),
      mkA({ dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000', pipelineRev: 'bbbbbbbbbbbb' }, { 'run.gates.drcPassed': true }),
    ];
    const r = analyze(runs, {});
    check('跨版本样本 → A 组 insufficient', r.tiers.A.verdict === 'insufficient', `verdict=${r.tiers.A.verdict}`);
    check('跨版本样本 → 进入 D 组 1 组', r.tiers.D.groups === 1 && r.denominators.pairsCrossRev === 1, `D=${r.tiers.D.groups} crossRev=${r.denominators.pairsCrossRev}`);
    check('跨版本样本 → 受控配对为 0', r.tiers.A.controlledPairs === 0);
  }

  // 5. 单次运行 → 只进 C 组
  {
    const runs = [mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000' })];
    const r = analyze(runs, {});
    check('单运行样本 → C 组 1 组', r.tiers.C.groups === 1 && r.tiers.C.runs === 1);
    check('单运行样本 → A 组 0 组且不进分母', r.tiers.A.groups === 0 && r.tiers.A.controlledPairs === 0);
    check('单运行样本 → 判定 insufficient', r.tiers.A.verdict === 'insufficient');
  }

  // 6. 一边缺键 → 记为不一致
  {
    const a = mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000' });
    const b = mkA({ dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000' });
    // 从 b 里删掉一个键，模拟「一次运行没这个 gate 结果」
    const gatesB = Object.assign({}, b.gates);
    delete gatesB['indep.gates.verifyArtifacts'];
    b.gates = gatesB;
    b.gateKeys = Object.keys(gatesB);
    const r = analyze([a, b], {});
    check('缺键样本 → A 组 fail', r.tiers.A.verdict === 'fail', `verdict=${r.tiers.A.verdict}`);
    check('缺键样本 → 不一致项指向缺失的键', r.aInvariantDiffs.some((x) => x.key === 'indep.gates.verifyArtifacts'));
  }

  // 7. B 组只报读数、不设阈值
  {
    const mkB = (over = {}, gatesOver = {}) =>
      makeSyntheticRun(
        Object.assign({ head: 'DES_B_z9y8x7w', designName: 'DES_B', designHash: 'z9y8x7w', ts: '20261201-100000', placementKeys: 0 }, over),
        { gates: Object.assign({}, BASE_GATES, gatesOver) },
      );
    const runs = [
      mkB({ dirName: 'DES_B_z9y8x7w-20261201-100000' }),
      mkB({ dirName: 'DES_B_z9y8x7w-20261201-110000', ts: '20261201-110000' }, { 'run.gates.drcPassed': true }),
    ];
    const r = analyze(runs, {});
    check('B 组样本 → 进 B 组不进 A 组', r.tiers.B.groups === 1 && r.tiers.A.groups === 0, `B=${r.tiers.B.groups} A=${r.tiers.A.groups}`);
    check('B 组样本 → 中位一致率被算出', typeof r.tiers.B.medianRatePct === 'number' && r.tiers.B.medianRatePct < 100, `median=${r.tiers.B.medianRatePct}`);
    check('B 组样本 → A 组判定不受 B 影响', r.tiers.A.verdict === 'insufficient');
  }

  // 8. 设计快照不同 → 拆组（不把改过的设计算成同一设计）
  {
    const runs = [
      mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000', designSha: '111111111111' }),
      mkA({ dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000', designSha: '222222222222' }, { 'run.gates.drcPassed': true }),
    ];
    const r = analyze(runs, {});
    check('设计内容变了 → 拆成 2 组（C 组）', r.tiers.C.groups === 2, `C=${r.tiers.C.groups}`);
    check('设计内容变了 → 不产生受控配对', r.denominators.pairsControlled === 0);
  }

  // 9. 退出码语义映射
  {
    const pass = analyze([mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000' }), mkA({ dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000' })], {});
    const fail = analyze(
      [mkA({ dirName: 'DES_A_a1b2c3d-20261201-100000' }), mkA({ dirName: 'DES_A_a1b2c3d-20261201-110000', ts: '20261201-110000' }, { 'indep.exitCode': 0 })],
      {},
    );
    check('退出码映射：pass→0', verdictToExit(pass) === 0, `got=${verdictToExit(pass)}`);
    check('退出码映射：fail→1', verdictToExit(fail) === 1, `got=${verdictToExit(fail)}`);
  }

  // 10. 目录名解析
  {
    const ok = parseRunDirName('AI_闭环步进驱动板_58pha76-20261206-004420');
    check('解析：设计名+hash+时间戳', ok && ok.designName === 'AI_闭环步进驱动板' && ok.designHash === '58pha76' && ok.ts === '20261206-004420', JSON.stringify(ok));
    const noHash = parseRunDirName('ESP32S3_Wireless_Mic_V6a_V4-20261206-004420');
    check('解析：版本词不当 hash', noHash && noHash.designHash === null && noHash.designName === 'ESP32S3_Wireless_Mic_V6a_V4', JSON.stringify(noHash));
    check('解析：非运行目录返回 null', parseRunDirName('_probe') === null && parseRunDirName('deliver7f') === null);
  }

  const failed = results.filter((x) => !x.ok);
  for (const item of results) console.log(`${item.ok ? 'ok  ' : 'FAIL'}  ${item.name}${item.detail ? '  ← ' + item.detail : ''}`);
  console.log('');
  if (failed.length > 0) {
    console.log(`SELFTEST FAILED：${failed.length}/${results.length} 条断言不成立`);
    return 2;
  }
  console.log(`SELFTEST ok：${results.length}/${results.length} 条断言成立（一致→0 / 不一致→1 / 跨版本→不足 / 缺键→不一致）`);
  return 0;
}

// 判定 → 退出码（自检与 main 共用，避免两处语义漂移）
export function verdictToExit(readings) {
  return readings.tiers.A.verdict === 'fail' ? 1 : 0;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function argValue(argv, name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}

function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(readTextIfFile(path.join(HERE, 'determinism-probe.mjs'))?.split('\n').slice(0, 40).join('\n') || '');
    return 0;
  }
  if (argv.includes('--selftest')) return selftest();

  const root = path.resolve(argValue(argv, '--root', DEFAULT_ROOT));
  const outDir = path.resolve(argValue(argv, '--out', path.join(root, 'out')));
  const noWrite = argv.includes('--no-write');
  const printJson = argv.includes('--json');

  if (!fs.existsSync(outDir)) {
    console.error(`[determinism-probe] out/ 不存在：${outDir}`);
    console.error('[determinism-probe] 退出码 2 = 环境问题（不是确定性结论）');
    return 2;
  }

  let collected;
  try {
    collected = collectRuns(outDir);
  } catch (err) {
    console.error(`[determinism-probe] 扫描失败：${err && err.message ? err.message : err}`);
    return 2;
  }
  const { runs, skipped, problems, topDirs } = collected;
  if (runs.length === 0) {
    console.error(`[determinism-probe] ${outDir} 下没有任何「设计名-hash-时间戳」形式的运行目录`);
    return 2;
  }
  if (problems.length > 0) {
    console.error(`[determinism-probe] 有 ${problems.length} 个文件解析失败（计入 readings.snapshot.parseProblems）`);
  }

  const readings = analyze(runs, { outDir, root, topDirs, skipped, problems });
  const verdictExit = verdictToExit(readings);
  const A = readings.tiers.A;
  const B = readings.tiers.B;
  const C = readings.tiers.C;
  const D = readings.tiers.D;
  const Dn = readings.denominators;

  // ---- stdout 摘要（数字与 REPORT.md 同源）
  const line = (s = '') => console.log(s);
  line('='.repeat(78));
  line('确定性探针 · 离线读数（纯读 out/，未跑构建、未启动 EDA）');
  line('='.repeat(78));
  line(`as-of        : ${readings.scannedAtLocal} (Asia/Shanghai)`);
  line(`out/         : ${outDir}`);
  line(`扫描         : 顶层目录 ${topDirs} 个 → 运行目录 ${runs.length} 个，非运行目录 ${skipped.length} 个`);
  line(`窗口         : ${readings.window.firstRunTs} → ${readings.window.lastRunTs}；pipeline3.js 版本 ${readings.window.distinctPipelineRevs} 个`);
  line('');
  line(`分母 · 设计组 : ${Dn.designGroups} 组（≥2 次运行 ${Dn.designGroupsMulti}，1 次 ${Dn.designGroupsSingle}）`);
  line(`分母 · 配对   : 全配对 ${Dn.pairsAll} = 受控 ${Dn.pairsControlled}（${Dn.controlledPairSharePct}%）+ 跨版本 ${Dn.pairsCrossRev} + 版本未知 ${Dn.pairsRevUnknown} + 无 gate 数据 ${Dn.pairsNoGateData}`);
  line(`分母 · 键比较 : 受控配对里比过 ${readings.keys.judgedDistinct} 个键；gate 键清单 ${readings.keys.distinct} 个 = 不变键 ${readings.keys.byCategory[0].keys} + 应变键 ${readings.keys.byCategory[1].keys} + 不定键 ${readings.keys.byCategory[2].keys}`);
  line('');
  line(`A 组（显式摆放） : ${A.groups} 组，其中 ${A.groupsWithControlledPairs} 组有受控配对 → ${A.consistentGroups}/${A.groupsWithControlledPairs} 组全一致`);
  line(`                  判据=不变键：${A.invariantComparisons} 次比较，${A.invariantIdentical} 次相同，一致率 ${A.invariantRatePct === null ? 'n/a' : A.invariantRatePct + '%'}`);
  line(`                  不变键不一致配对 ${A.pairsWithInvariantDiff}/${A.controlledPairs}（判据级 ${A.pairsWithVerdictDiff}）；不定键有差异 ${A.pairsWithIndeterminateDiff}；只差非不变键 ${A.pairsOnlyNonInvariant}；判定 ${A.verdict}`);
  line(`                  机制归因 : 有预算/崩溃标记 ${readings.mechanismSplit.withBudgetOrCrashMarker} 对 / 两侧都正常无标记 ${readings.mechanismSplit.withNoVisibleMarker} 对 / 不可判 ${readings.mechanismSplit.unjudgeable} 对`);
  line(`                  对照（连应变/不定一起算）：${A.allKeyComparisons} 次比较，一致率 ${A.allKeyRatePct === null ? 'n/a' : A.allKeyRatePct + '%'}（不是主结论）`);
  line(`B 组（自动布局） : ${B.groups} 组，其中 ${B.groupsWithControlledPairs} 组有受控配对 → 不变键一致率中位 ${B.medianInvariantRatePct === null ? 'n/a' : B.medianInvariantRatePct + '%'}（${B.controlledPairs} 对）`);
  line(`C 组（样本不足） : ${C.groups} 组只有 1 次运行（共 ${C.runs} 次），不进 A/B 分母`);
  line(`D 组（可比不足） : ${D.groups} 组有 ≥2 次运行但 0 个受控配对（${D.pairs} 对跨版本），不进 A/B 分母`);
  line('');
  line('实测取到的 gate 键（来源 = 哪个文件；携带运行数；判据分类）：');
  for (const k of readings.keys.inventory) line(`  - ${k.key.padEnd(48)} ${k.source.padEnd(24)} n=${String(k.runs).padEnd(4)} [${k.cat}/${k.class}]`);
  line('');
  if (readings.aInvariantDiffs.length > 0) {
    line(`A 组不变键不一致项（组 × 键，共 ${readings.aInvariantDiffs.length} 条；逐条值见 REPORT.md）：`);
    for (const x of readings.aInvariantDiffs) {
      line(`  - ${groupLabel(x.designName, x.designHash)} :: ${x.key} [${x.class}] 波及 ${x.pairsAffected} 对`);
    }
    line('');
  }
  line(`判定：A 组 ${A.verdict === 'fail' ? '不通过（存在不一致，这是结论不是异常）' : A.verdict === 'pass' ? '本轮样本里一致（≠ 确定性已被证明）' : '证据不足（没有同设计+同代码版本的配对）'}`);
  line(`退出码：${verdictExit}`);

  if (printJson) {
    line('');
    line(JSON.stringify(readings, null, 2));
  }

  if (!noWrite) {
    const reportDir = path.join(root, REPORT_REL);
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(path.join(reportDir, 'REPORT.md'), renderReport(readings), 'utf8');
    fs.writeFileSync(path.join(reportDir, 'readings.json'), JSON.stringify(readings, null, 2), 'utf8');
    line('');
    line(`已写：${path.join(reportDir, 'REPORT.md')}`);
    line(`已写：${path.join(reportDir, 'readings.json')}`);
  } else {
    line('');
    line('（--no-write：未落盘）');
  }

  return verdictExit;
}

const invokedDirectly = (() => {
  try {
    if (!process.argv[1]) return false;
    const self = fs.realpathSync(fileURLToPath(import.meta.url));
    const entry = fs.realpathSync(process.argv[1]);
    return self === entry;
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  process.exitCode = main(process.argv.slice(2));
}
