#!/usr/bin/env node
/**
 * test/judgment-recall.mjs —— 「判定层召回」离线回放器
 *
 * 回答一个问题，带分母、带窗口、可复算：
 *
 *   **一次普查里被判「自评失败」的产物目录，今天有多少其实是能下单的？**
 *
 * 每个「自评失败但今天可下单」的目录 = 一份已经合格的产物被判定层丢掉 =
 * 一次 2–20 分钟的构建白跑。这个数字只可能来自判定/择优环节，不来自几何环节。
 *
 * ── 口径（三条都不许省，缺一条就不是测量）───────────────────────────────
 *
 *   · 分母：census 快照里 `_run.json.ok === false` 的目录（`rows[].self_ok === false`）。
 *     注意 `docs/MEASUREMENTS.md` 总表里的 `selfOkFalse` **不是一个输出字段**：
 *     CLI 只打印 `selfOkTrue` / `selfOkTrueOk`，`selfOkFalse` 是推导值
 *     `dirs − selfOkTrue`（237 − 150 = 87）。快照 JSON 侧的真名字段是
 *     `self_ok_false.n` / `self_ok_false.fab_ok`。本脚本两种都读、都打印。
 *   · 窗口：本脚本**回放的时刻**（`asOf`，ISO 8601，带时区）。它是「今天」，
 *     不是快照的 `measured_at` —— 两者必须分开报，否则会把历史读数当现值。
 *   · 权威：今天的权威判据 = `node scripts/fabcheck.js <dir>` 的**退出码**
 *     （`AGENTS.md` §三条不许）。快照里的 `fab_exit` 只是历史读数，不参与判定。
 *
 * ── 三组计数（互斥，读不出不许并进前两组）─────────────────────────────
 *
 *   trueNegative  自评失败 且 今天仍不可下单（fabcheck exit 1）—— 判定层没冤枉它
 *   falseNegative 自评失败 但 今天可下单（fabcheck exit 0）—— **召回损失**
 *   unreadable    读不出：目录不存在 / fabcheck exit 2 / 输出不可解析
 *                 / exit 与 verdict 自相矛盾。单独计数，绝不并入上面任一组。
 *
 * ── 退出码 ────────────────────────────────────────────────────────────
 *
 *   0 = 回放跑通，且假阴性率 ≤ THRESHOLD_RATE
 *   1 = 回放跑通，但假阴性率 > THRESHOLD_RATE（**这是结论，不是错误**，
 *       与 `pcb_*` 工具族「1 = 结论为否」同一语义）
 *   2 = 环境问题（census 找不到且退化扫描也没有样本 / fabcheck 脚本缺失 /
 *       Node 版本不足）
 *
 * 用法：
 *   node test/judgment-recall.mjs                 # 回放 + 人读报告
 *   node test/judgment-recall.mjs --json          # 机器可读（供 REPORT.md 复算）
 *   node test/judgment-recall.mjs --selftest      # 用 3 个合成假目录自证三类归类
 *   node test/judgment-recall.mjs --census <p>    # 指定另一份 census 快照
 *   node test/judgment-recall.mjs --out <p>       # 把机读结果写到文件
 *   node test/judgment-recall.mjs --limit <n>     # 只回放前 n 个（调试用，会在输出里标注）
 *
 * 只读：本脚本不写任何产物目录，只读 `out/**` 与 `_run*.json`
 * （唯一例外是显式给了 `--out` 时写那一个文件）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, '..');

/** fabcheck 是「能不能下单」的唯一权威；本脚本只调用它，不改它。 */
const FABCHECK_REL = 'scripts/fabcheck.js';

/**
 * 快照优先顺序：入库的发布证据 → 一次测量的落盘文件。
 * `node cli/pcb.mjs census` 现在只写后者（`out/fab-census.last.json`），
 * 前者是随仓库发布的锚定快照（`docs/MEASUREMENTS.md` 总表锚的就是它那一版）。
 */
const CENSUS_CANDIDATES = ['out/_probe/fab-census.json', 'out/fab-census.last.json'];

/** 退化扫描（没有快照时）用的沉淀窗口，与普查口径一致：180 s。 */
const SETTLE_S = 180;

/** 单个目录的 fabcheck 超时，与普查 `timeout_s` 一致。 */
const FAB_TIMEOUT_MS = 120_000;

/**
 * ── 第二判据（只用于归因，不参与三组计数）───────────────────────────────
 *
 * `fabcheck` 回答「能不能下单」，它**明确不查连通性**
 * （`docs/FEATURES.md`：「fabcheck 不查电气间距 / 短路 / 连通性；那三件归
 * EDA DRC 与 scripts/verify-drc.js」）。于是「自评失败但 fabcheck 可下单」
 * 有两种完全相反的含义，靠 fabcheck 自己分不开：
 *
 *   (a) 判定层冤枉了它 —— 产物既能造又是对的 ⇒ **真实召回损失**
 *   (b) 两个判据在回答不同问题 —— 能造，但电路是错的 ⇒ 丢掉是**对的**
 *
 * 所以对每个假阴性再问一次 `scripts/verify-artifacts.js`（只读、离线）。
 * 它按 `docs/AGENTS` 的边界检查网络连通性，是现有工具里唯一能分开 (a)/(b) 的尺子。
 *
 * **口径限定**：它是归因工具，不是「能不能下单」的权威 —— 本脚本的三组计数
 * 与退出码**只用 fabcheck 的退出码**。这一点不许混。
 *
 * 设计意图取 `<dir>/_design.snapshot.json`：那是这一轮流水线**实际使用**的设计
 * （自愈会改板框，designs/*.json 里的原值不代表本轮）。没有它就记「第二判据读不出」。
 */
const VERIFY_ARTIFACTS_REL = 'scripts/verify-artifacts.js';
const DESIGN_SNAPSHOT = '_design.snapshot.json';
const SECOND_OPINION_TIMEOUT_MS = 180_000;

/**
 * ── 阈值 ────────────────────────────────────────────────────────────
 *
 * 主判据：**假阴性率 = falseNegative ÷ (trueNegative + falseNegative)**，
 * 分母只取「今天读得出结论」的目录 —— 读不出的不能进分母，否则一个被删掉的
 * 目录会让率凭空变好或变坏。
 *
 * 阈值 = 0.25，理由（写死在这里，不许静默改）：
 *
 *   1. 锚点是一次真实读数的**下界**，不是拍脑袋的美观数：
 *      `out/_probe/fab-census.json`（as-of 2026-12-07T18:50:05+08:00）
 *      里 `self_ok_false` = 87，其中 `fab_ok` = 24 ⇒ 24/87 = 27.6 %。
 *   2. 这条闸门是**棘轮（ratchet）**，不是放行章：它只回答「召回损失相对记录在案的
 *      基线有没有缩小」。所以阈值设在基线之下（25 % ＜ 27.6 %），要求至少
 *      2.6 个百分点（≈10 % 相对改善）的实测改善才转绿。
 *   3. 0 是唯一「干净」的值 —— 任何 > 0 都意味着有合格产物被丢掉。阈值存在的理由
 *      不是「损失可接受」，而是「一条永远红的闸门会被忽略，比没有更糟」。所以本脚本
 *      无论退出码是 0 还是 1，都**必须**在输出里打出实际率与逐条清单。
 *   4. 分母会随语料变（`cleanup.ps1` 会删目录、新构建会加目录），所以任何引用
 *      这个数的文档都必须连 as-of 一起引，不许只引百分比 —— 与
 *      `docs/MEASUREMENTS.md` 的「一个数字要成立必须同时给三样」同一条规则。
 */
const THRESHOLD_RATE = 0.25;
const THRESHOLD_WHY =
  '基线 = 2026-12-07T18:50:05+08:00 快照的 24/87 = 27.6 %；棘轮要求至少 10 % 相对改善（≤25 %）才转绿；' +
  '0 是唯一干净值，阈值只为避免「永远红的闸门被忽略」。见脚本内 THRESHOLD_RATE 注释。';

const EXIT_OK = 0;
const EXIT_NEGATIVE = 1;
const EXIT_ENV = 2;

const BUCKET = {
  TN: 'trueNegative',
  FN: 'falseNegative',
  UR: 'unreadable',
};

/* ============================ 小工具 ============================ */

const isoNow = () => {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0');
  const mm = String(Math.abs(off) % 60).padStart(2, '0');
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${hh}:${mm}`;
};

const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/**
 * 判据版本的 sha12（前 12 位十六进制，大写）。
 *
 * 为什么必须记：「今天可下单」是一个**判据版本相关**的读数。census 快照自己就带
 * `fabcheck_sha256_12`（这批是 `FA5D001397BD`）；回放时若本脚本不记当前版本，
 * 读者无法判断「数字变了」是产物变了还是尺子变了。
 * 仓库里 `scripts/fabcheck.js` 可能正被另一个人改 —— 记下来，比事后猜便宜。
 */
function sha12(fileAbs) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(fileAbs)).digest('hex').slice(0, 12).toUpperCase();
  } catch {
    return null;
  }
}

/** 目录下最新的顶层文件 mtime（毫秒）。用来算沉淀窗口，不用递归。 */
function newestMtimeMs(dirAbs) {
  let newest = 0;
  let names = [];
  try {
    names = fs.readdirSync(dirAbs);
  } catch {
    return 0;
  }
  for (const n of names) {
    try {
      const st = fs.statSync(path.join(dirAbs, n));
      if (st.mtimeMs > newest) newest = st.mtimeMs;
    } catch {
      /* 单个文件 stat 失败不影响整体：这条读数本来就要能容忍坏条目 */
    }
  }
  return newest;
}

/* ============================ 归类（纯函数，可自证） ============================ */

/**
 * 把一个「今天 fabcheck 的观测」归进三组之一。
 *
 * 判据只用两样东西：目录在不在、fabcheck 的退出码。**退出码是权威**。
 * 另外两条防御性规则（宁可归「读不出」也不许猜）：
 *   · exit 0 但 blockers 非空 ⇒ 自相矛盾 ⇒ unreadable
 *   · exit 1 但 verdict 不是 FAIL ⇒ 自相矛盾 ⇒ unreadable
 * 这两条存在的理由：把它们并进任何一组都会静默改变真实率。
 */
export function classifyOutcome({ dirExists, exitCode, parsed, spawnError }) {
  if (!dirExists) return BUCKET.UR;
  if (spawnError) return BUCKET.UR;
  if (exitCode === EXIT_ENV) return BUCKET.UR;
  if (exitCode === 0) {
    if (!parsed) return BUCKET.UR;
    if (parsed.verdict !== 'PASS') return BUCKET.UR;
    if (Array.isArray(parsed.blockers) && parsed.blockers.length > 0) return BUCKET.UR;
    return BUCKET.FN;
  }
  if (exitCode === 1) {
    if (!parsed) return BUCKET.UR;
    if (parsed.verdict !== 'FAIL') return BUCKET.UR;
    return BUCKET.TN;
  }
  return BUCKET.UR;
}

/**
 * 闸门判定（纯函数）。返回 {rate, over, exitCode}。
 * 分母 = 读得出的两个桶之和；一个都读不出 ⇒ 环境问题，不是「通过」。
 */
export function gate(totals, threshold = THRESHOLD_RATE) {
  const readable = totals[BUCKET.TN] + totals[BUCKET.FN];
  if (readable === 0) return { rate: null, over: null, exitCode: EXIT_ENV, readable };
  const rate = totals[BUCKET.FN] / readable;
  const over = rate > threshold;
  return { rate, over, exitCode: over ? EXIT_NEGATIVE : EXIT_OK, readable };
}

/* ============================ 「当时为什么被判失败」 ============================ */

/**
 * 复述「这条流水线当时自己认为哪里不过」。
 *
 * 真源是 `_run.json` 的 `ok` 与 `gates`，以及 `_gates.independent.json`
 * （复核者写的，不是生产者写的）。`_run.json.ok` 是 `scripts/pipeline3.js:9245`
 * 那个 12 项合取的输出；本函数把**哪一项挂了**重新算一遍并落到字符串里，
 * 这样「当时自评失败的原因」不是猜的，而是从那 12 项里读出来的。
 *
 * 取不到就返回 `未知` —— 按契约不许编。
 */
function explainSelfFailure(dirAbs) {
  const runPath = path.join(dirAbs, '_run.json');
  const indepPath = path.join(dirAbs, '_gates.independent.json');
  const run = readJson(runPath);
  const indep = readJson(indepPath);

  const indepWhy = indep && indep.exitWhy ? String(indep.exitWhy) : null;
  const indepGates = (indep && indep.gates) || null;

  if (!run || typeof run.ok !== 'boolean') {
    return {
      kind: 'unknown',
      reason: '未知（缺 _run.json 或其中没有布尔 ok）',
      failingTerms: [],
      indepWhy,
      indepGates,
      runOk: null,
    };
  }

  const g = run.gates || {};
  const failing = [];
  const num = (v) => (typeof v === 'number' ? v : null);

  if ((num(g.errors) || 0) > 0) failing.push(`errors=${g.errors}`);
  if ((num(g.mismatches) || 0) > 0) failing.push(`netlist.mismatches=${g.mismatches}`);
  if (g.outlineOk === false) failing.push('outlineOk=false');
  if (!(g.routeState === 'completed' || g.routeRecovered === true)) failing.push(`routeState=${g.routeState}${g.routeRecovered ? '(recovered)' : ''}`);
  if (g.drcPassed !== true) failing.push(`drcPassed=${g.drcPassed}`);
  if ((num(g.schDrcErrors) || 0) > 0) failing.push(`schDrcErrors=${g.schDrcErrors}`);
  if (g.placementOk === false) failing.push('placementOk=false');
  if (g.imported === false) failing.push('imported=false');
  if (num(g.exportsOk) !== null && (g.exportsOk !== 6 || g.exportsOk !== g.exportsTotal)) {
    failing.push(`exportsOk=${g.exportsOk}/${g.exportsTotal}`);
  }
  if (num(g.artifacts) !== null && g.artifacts < 6) failing.push(`artifacts=${g.artifacts}`);

  if (run.ok === true) {
    // 快照里把它记成「自评失败」但文件说 true：这是数据不一致，必须显式暴露。
    return { kind: 'inconsistent', reason: '_run.json.ok=true（与「自评失败」的取用口径矛盾）', failingTerms: [], indepWhy, indepGates, runOk: true };
  }

  const reason = failing.length
    ? failing.join(', ')
    : `未知（_run.json.ok=false 但 12 项合取里没有一项显式为假${g.drcPassed === null ? '，drcPassed=null（未测量）' : ''}）`;

  return { kind: 'ok-false', reason, failingTerms: failing, indepWhy, indepGates, runOk: false };
}

/**
 * 从证据里长出来的分类。**顺序即优先级**，每一类的判定条件都只用该目录里
 * 可读到的字段，不引入外部假设。归不进去就老实写 `unknown`。
 *
 * 类名是英文 id（机读稳定），`label` 是给人看的一句中文。
 */
function classifyFalseNegative(dirAbs, explained) {
  const run = readJson(path.join(dirAbs, '_run.json'));
  const g = (run && run.gates) || {};

  // 类 A：`_run.json` 描述的不是落盘的那一轮。
  //   证据形状：最后一轮 exportsOk=0 且 artifacts=0（导出前就中止），
  //   但目录里留着更早一轮的产物；且同目录存在 exportsOk>0 的 `_run-N-*.json`。
  //   判据只用三个可读字段 + 同目录兄弟文件，不猜时间先后。
  const lastExportEmpty = g.exportsOk === 0 && (g.artifacts === 0 || g.artifacts === undefined);
  if (lastExportEmpty) {
    let bestSibling = null;
    try {
      for (const n of fs.readdirSync(dirAbs)) {
        if (!/^_run-.+\.json$/.test(n)) continue;
        const j = readJson(path.join(dirAbs, n));
        const sg = (j && j.gates) || {};
        if (typeof sg.exportsOk === 'number' && sg.exportsOk > 0) {
          bestSibling = { file: n, exportsOk: sg.exportsOk, exportsTotal: sg.exportsTotal, artifacts: sg.artifacts };
        }
      }
    } catch {
      /* 读不到兄弟文件就归不进去，落到后面的类 */
    }
    if (bestSibling) {
      return {
        id: 'evidence-misaligned',
        label: '产物来自更早一轮：最后一轮在导出前中止，_run.json 被覆盖成 ok=false',
        detail: `最后一轮 exportsOk=0/artifacts=0，但 ${bestSibling.file} 是 ${bestSibling.exportsOk}/${bestSibling.exportsTotal} 导出、${bestSibling.artifacts} 产物；落盘的产物属于那一轮`,
      };
    }
  }

  // 类 B：自述网表不一致。fabcheck **不查**这个维度
  //   （`docs/FEATURES.md`：「fabcheck 不查电气间距/短路/连通性；那三件归 EDA DRC
  //   与 scripts/verify-drc.js」）。所以这一类的「假阴性」是两个判据在回答不同问题，
  //   不是同一把尺子前后矛盾。
  if (typeof g.mismatches === 'number' && g.mismatches > 0) {
    const nf = g.netlistFinal || null;
    const list = (nf && Array.isArray(nf.listSample) && nf.listSample) ||
      (nf && Array.isArray(nf.list) && nf.list) || [];
    let sub = 'unattributed';
    let subLabel = '网表不一致（缺 netlistFinal 明细，无法再细分）';
    if (list.length) {
      const noComp = list.filter((x) => x && x.got === 'NO_COMP');
      const emptyGot = list.filter((x) => x && x.got === '');
      const drift = list.filter((x) => x && x.got && x.got !== 'NO_COMP' && x.got !== x.want);
      if (noComp.length) {
        sub = 'missing-component';
        subLabel = `板上找不到器件（NO_COMP）：${[...new Set(noComp.map((x) => x.des))].join(',')}`;
      } else if (drift.length) {
        sub = 'net-name-drift';
        subLabel = `引脚有网但网名不符：${drift.slice(0, 3).map((x) => `${x.des}.${x.pinKey} ${x.want}→${x.got}`).join('; ')}`;
      } else if (emptyGot.length) {
        sub = 'pin-unconnected';
        subLabel = `引脚在 PCB 网表里没有网：${emptyGot.slice(0, 3).map((x) => `${x.des}.${x.pinKey}(想接 ${x.want || '?'})`).join('; ')}`;
      }
    }
    return {
      id: `netlist-mismatch/${sub}`,
      label: `自述网表不一致 ${g.mismatches} 处（fabcheck 不查连通性，故它仍判可下单）`,
      detail: subLabel,
    };
  }

  // 类 C：流水线跑出了错误（EDA RPC / 代码异常），不是「板子不行」。
  if (typeof g.errors === 'number' && g.errors > 0) {
    const first = Array.isArray(g.errorList) && g.errorList.length ? String(g.errorList[0]) : '(errorList 为空)';
    return {
      id: 'runtime-error',
      label: `流水线自述运行错误 ${g.errors} 条（不是产物缺陷）`,
      detail: first,
    };
  }

  // 类 D：DRC 自述没过。
  if (g.drcPassed === false) {
    return { id: 'drc-failed', label: '流水线自述 DRC 未通过', detail: `drcLeafCount=${g.drcLeafCount}` };
  }

  // 类 E：摆放/布线没完成。
  if (g.placementOk === false || !(g.routeState === 'completed' || g.routeRecovered === true)) {
    return {
      id: 'layout-route-incomplete',
      label: '摆放或布线自述未完成',
      detail: `placementOk=${g.placementOk} routeState=${g.routeState} routeRecovered=${g.routeRecovered}`,
    };
  }

  return { id: 'unknown', label: '未知（证据里没有可归因的字段）', detail: explained ? explained.reason : '未知' };
}

/* ============================ 第二判据（归因用） ============================ */

/**
 * 对单个假阴性目录跑一次 `scripts/verify-artifacts.js`，只看退出码。
 * 返回 {kind, exit, summary, fails[]}；kind ∈ pass / fail / unreadable。
 *
 * 为什么不把它也算成一个「桶」：它的语义是「电路对不对」，与「能不能下单」
 * 正交。把它并进三组计数会让「读不出」与「不该下单」混在一起 —— 那正是
 * BOARD-VERDICT.md 第 4 条不变式（四通道不合并）要防的事。
 */
function runSecondOpinion({ root, dirAbs, verifyCmd }) {
  const design = path.join(dirAbs, DESIGN_SNAPSHOT);
  if (!fs.existsSync(design)) {
    return { kind: 'unreadable', exit: null, summary: `缺 ${DESIGN_SNAPSHOT}（没有本轮实际使用的设计可比）`, fails: [] };
  }
  const r = spawnSync(verifyCmd[0], [...verifyCmd.slice(1), dirAbs, design], {
    cwd: root,
    encoding: 'utf8',
    timeout: SECOND_OPINION_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const txt = String(r.stdout || '');
  const fails = txt
    .split(/\r?\n/)
    .filter((l) => l.includes('[FAIL]'))
    .map((l) => l.trim().replace(/^\[FAIL\]\s*/, ''));
  const summary = (txt.match(/结果:\s*.*$/m) || [''])[0].trim()
    || (r.error ? `校验器起不来：${r.error.message || r.error}` : `无结果行（exit ${r.status}）`);
  if (r.status === 0) return { kind: 'pass', exit: 0, summary, fails: [] };
  if (r.status === 1) return { kind: 'fail', exit: 1, summary, fails };
  return { kind: 'unreadable', exit: typeof r.status === 'number' ? r.status : null, summary, fails };
}

/* ============================ 同设计构建史（归因用） ============================ */

/**
 * 扫描 `out/` 下所有带 `_run.json` 的目录，按设计名分组。
 *
 * 为什么需要它：「一份可下单的产物被丢掉」不等于「一份可下单的**板**被丢掉」。
 * 同一个设计会反复重建（自愈、调参、实验），只有**该设计最后一次**构建才有交付意义。
 * 若这份假阴性后面还有同设计的成功构建，丢掉它不构成交付损失 —— 那只是账面上的一笔。
 *
 * 判「成功」用 `_run.json.ok === true`：普查实测 `self_ok_true` = 150，其中可下单 150
 * （`docs/MEASUREMENTS.md` 总表「危险方向分歧 0」），所以生产者自评 ok=true 在这批
 * 语料上确实等同于可下单。这一点写在这里是为了让读者能反驳它 —— 若哪天出现
 * 「自评 ok=true 但不可下单」，这个等价就破了。
 *
 * 只读；读不到 `_run.json` 的目录跳过，不猜。
 */
function loadDesignHistory(root) {
  const outRoot = path.join(root, 'out');
  const map = new Map();
  if (!isDir(outRoot)) return { map, scanned: 0 };
  let scanned = 0;
  for (const e of fs.readdirSync(outRoot, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const run = readJson(path.join(outRoot, e.name, '_run.json'));
    if (!run) continue;
    scanned += 1;
    const design = typeof run.designName === 'string' && run.designName ? run.designName : '(无 designName)';
    const gen = typeof run.generatedAt === 'string' ? run.generatedAt : null;
    if (!map.has(design)) map.set(design, []);
    map.get(design).push({ dir: e.name, gen, ok: run.ok === true });
  }
  return { map, scanned };
}

/**
 * 这份假阴性是否被「同设计、更晚、自评 ok=true」的构建取代。
 * 比较用 `generatedAt`（ISO 8601 字符串可直接字典序比较）；缺时间戳的构建不参与比较 ——
 * 读不到先后顺序就不许声称「被取代」。
 */
function supersedeInfo(history, design, thisDir, thisGen) {
  const list = (history.map.get(design) || []).filter((x) => x.dir !== thisDir);
  const later = thisGen ? list.filter((x) => x.gen && x.gen > thisGen) : [];
  const laterOk = later.filter((x) => x.ok);
  return {
    design,
    totalBuilds: list.length + 1,
    laterBuilds: later.length,
    laterOkBuilds: laterOk.length,
    superseded: laterOk.length > 0,
    newestLaterOk: laterOk.length ? laterOk.sort((a, b) => (a.gen < b.gen ? 1 : -1))[0].dir : null,
  };
}

/* ============================ 取分母 ============================ */

/**
 * 优先读 census 快照；没有快照就退化到目录扫描。
 * 返回 { source, path, measuredAt, fabcheckSha12, settleS, rows[], dirs[], notes[] }
 */
function loadSelfFailedDirs({ root, censusPath, settleS }) {
  const notes = [];
  const candidates = censusPath ? [censusPath] : CENSUS_CANDIDATES.map((p) => path.join(root, p));
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    const json = readJson(p);
    if (!json || !Array.isArray(json.rows)) {
      notes.push(`${p} 存在但不是可解析的 census 快照（缺 rows），跳过`);
      continue;
    }
    const rows = json.rows;
    const selfFailed = rows.filter((r) => r && r.self_ok === false);
    const selfTrue = rows.filter((r) => r && r.self_ok === true);
    const others = rows.length - selfFailed.length - selfTrue.length;
    const claimedFalse = json.self_ok_false && typeof json.self_ok_false === 'object' ? json.self_ok_false : null;
    if (claimedFalse && typeof claimedFalse.n === 'number' && claimedFalse.n !== selfFailed.length) {
      notes.push(`快照自报 self_ok_false.n=${claimedFalse.n}，但 rows 里 self_ok===false 有 ${selfFailed.length} 个 —— 以逐行为准`);
    }
    return {
      source: 'census-snapshot',
      path: p,
      measuredAt: json.measured_at || null,
      fabcheckSha12: json.fabcheck_sha256_12 || null,
      settleS: json.settle_s ?? null,
      rowsTotal: rows.length,
      all: json.all || null,
      selfOkTrue: json.self_ok_true || { n: selfTrue.length },
      selfOkFalse: claimedFalse || { n: selfFailed.length },
      selfTrueCount: selfTrue.length,
      selfUnknownCount: others,
      dirs: selfFailed.map((r) => ({ dir: r.dir, censusFabExit: r.fab_exit, censusBlockers: r.blockers || [] })),
      notes,
    };
  }

  // ---- 退化：目录扫描 ----
  const outRoot = path.join(root, 'out');
  if (!isDir(outRoot)) {
    return { source: 'none', path: null, measuredAt: null, dirs: [], notes: [...notes, `没有 census 快照，且 ${outRoot} 不存在`] };
  }
  const now = Date.now();
  const dirs = [];
  for (const e of fs.readdirSync(outRoot, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const abs = path.join(outRoot, e.name);
    if (!fs.existsSync(path.join(abs, '_run.json'))) continue;
    const newest = newestMtimeMs(abs);
    const ageS = newest ? (now - newest) / 1000 : Infinity;
    if (ageS < settleS) {
      notes.push(`skip 在飞/未沉淀 ${e.name}（age ${Math.round(ageS)}s < ${settleS}s）`);
      continue;
    }
    const run = readJson(path.join(abs, '_run.json'));
    if (!run || run.ok !== false) continue;
    dirs.push({ dir: e.name, censusFabExit: null, censusBlockers: [] });
  }
  return {
    source: 'directory-scan',
    path: outRoot,
    measuredAt: null,
    fabcheckSha12: null,
    settleS,
    rowsTotal: dirs.length,
    all: null,
    selfOkTrue: null,
    selfOkFalse: { n: dirs.length },
    selfTrueCount: null,
    selfUnknownCount: null,
    dirs,
    notes: [...notes, `没有 census 快照（${CENSUS_CANDIDATES.join(' 或 ')}），退化为目录扫描：${dirs.length} 个 _run.json.ok=false 且已沉淀 ${settleS}s`],
  };
}

/* ============================ 回放主循环 ============================ */

/**
 * @param {object} opts
 * @param {string} opts.root       仓库根
 * @param {string} [opts.censusPath]
 * @param {string} [opts.dirBase]  census 行里的 dir 解析基底（默认 <root>/out；自证时指到临时目录）
 * @param {number} [opts.limit]
 * @param {string[]} [opts.fabcheckCmd] 覆盖 fabcheck 调用（自证时塞一个假校验器）
 * @param {number} [opts.threshold]
 * @param {number} [opts.settleS]
 * @param {boolean} [opts.secondOpinion=true] 对每个假阴性是否再跑一次独立校验（归因用）
 * @param {string[]} [opts.verifyCmd] 覆盖 verify-artifacts 调用（自证时关掉）
 * @param {boolean} [opts.quiet]
 */
function replay(opts) {
  const root = opts.root || DEFAULT_ROOT;
  const dirBase = opts.dirBase || path.join(root, 'out');
  const threshold = typeof opts.threshold === 'number' ? opts.threshold : THRESHOLD_RATE;
  const settleS = typeof opts.settleS === 'number' ? opts.settleS : SETTLE_S;
  const fabcheckCmd = opts.fabcheckCmd || [process.execPath, path.join(root, FABCHECK_REL)];
  const verifyCmd = opts.verifyCmd || [process.execPath, path.join(root, VERIFY_ARTIFACTS_REL)];
  const wantSecondOpinion = opts.secondOpinion !== false;
  const asOf = isoNow();

  const envProblem = [];
  if (!opts.fabcheckCmd && !fs.existsSync(path.join(root, FABCHECK_REL))) {
    envProblem.push(`缺权威判据：${path.join(root, FABCHECK_REL)} 不存在`);
  }
  if (!fs.existsSync(fabcheckCmd[0])) envProblem.push(`Node 可执行文件不存在：${fabcheckCmd[0]}`);
  if (envProblem.length) {
    return { asOf, envProblem, exitCode: EXIT_ENV };
  }

  const source = loadSelfFailedDirs({ root, censusPath: opts.censusPath, settleS });
  const all = source.dirs;
  const limited = typeof opts.limit === 'number' && opts.limit > 0 ? all.slice(0, opts.limit) : all;
  const truncated = limited.length !== all.length;

  const rows = [];
  const totals = { [BUCKET.TN]: 0, [BUCKET.FN]: 0, [BUCKET.UR]: 0 };
  const urReasons = {};
  const tnBlockerIds = {};
  const fnByClass = {};
  const secondOpinionTotals = { pass: 0, fail: 0, unreadable: 0, skipped: 0 };
  const supersedeTotals = { superseded: 0, notSuperseded: 0 };
  const history = opts.designHistory === false ? { map: new Map(), scanned: 0 } : loadDesignHistory(root);
  const failed = [];
  const secondOpinionAvailable = wantSecondOpinion && fs.existsSync(path.join(root, VERIFY_ARTIFACTS_REL));
  if (wantSecondOpinion && !secondOpinionAvailable) {
    notes.push(`第二判据不可用：${VERIFY_ARTIFACTS_REL} 不存在，假阴性只给 fabcheck 口径，不做归因分解`);
  }

  for (const item of limited) {
    const dirAbs = path.join(dirBase, item.dir);
    const dirExists = isDir(dirAbs);
    let exitCode = null;
    let parsed = null;
    let spawnError = null;
    let stderrHead = '';

    if (dirExists) {
      // fabcheck 的 CLI 只认 --raw / --quiet / --selftest / --help；
      // 其它 `--xxx` 会被 `argv.find(a => !a.startsWith('--'))` 忽略，默认就是完整 JSON
      // （scripts/fabcheck.js 的 main()，1460 行起）。所以这里显式用 --raw 拿紧凑 JSON，
      // 语义与 `node scripts/fabcheck.js <dir> --json` 完全一致（后者只是同一个输出）。
      const r = spawnSync(fabcheckCmd[0], [...fabcheckCmd.slice(1), dirAbs, '--raw'], {
        cwd: root,
        encoding: 'utf8',
        timeout: FAB_TIMEOUT_MS,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
      });
      exitCode = typeof r.status === 'number' ? r.status : null;
      if (r.error) spawnError = r.error.message || String(r.error);
      stderrHead = String(r.stderr || '').trim().split(/\r?\n/)[0] || '';
      const out = String(r.stdout || '').trim();
      if (out) {
        try {
          parsed = JSON.parse(out);
        } catch {
          parsed = null;
        }
      }
    }

    const bucket = classifyOutcome({ dirExists, exitCode, parsed, spawnError });
    totals[bucket] += 1;

    const row = {
      dir: item.dir,
      bucket,
      dirExists,
      fabExit: exitCode,
      fabVerdict: parsed && parsed.verdict ? parsed.verdict : null,
      fabBlockers: parsed && Array.isArray(parsed.blockers) ? parsed.blockers : [],
      fabWarnings: parsed && parsed.summary && typeof parsed.summary.warnings === 'number' ? parsed.summary.warnings : null,
      censusFabExit: item.censusFabExit ?? null,
      spawnError,
      note: null,
    };

    if (bucket === BUCKET.UR) {
      let why = '未知';
      if (!dirExists) why = '目录不存在';
      else if (spawnError) why = `fabcheck 起不来：${spawnError}`;
      else if (exitCode === EXIT_ENV) why = `fabcheck exit 2${stderrHead ? '：' + stderrHead : ''}`;
      else if (!parsed) why = `fabcheck 输出不可解析（exit ${exitCode}）`;
      else why = `退出码与 verdict 自相矛盾（exit ${exitCode}, verdict ${parsed.verdict}, blockers ${(parsed.blockers || []).length}）`;
      row.note = why;
      urReasons[why] = (urReasons[why] || 0) + 1;
    }

    if (bucket === BUCKET.TN) {
      for (const b of row.fabBlockers) {
        const id = b && b.id ? String(b.id) : '(无 id)';
        tnBlockerIds[id] = (tnBlockerIds[id] || 0) + 1;
      }
    }

    if (bucket === BUCKET.FN) {
      const explained = explainSelfFailure(dirAbs);
      const cls = classifyFalseNegative(dirAbs, explained);
      row.selfReason = explained.reason;
      row.indepWhy = explained.indepWhy;
      row.indepGates = explained.indepGates;
      row.failingTerms = explained.failingTerms;
      row.classId = cls.id;
      row.classLabel = cls.label;
      row.classDetail = cls.detail;
      fnByClass[cls.id] = (fnByClass[cls.id] || 0) + 1;
      {
        const runJ = readJson(path.join(dirAbs, '_run.json')) || {};
        row.supersede = supersedeInfo(
          history,
          typeof runJ.designName === 'string' && runJ.designName ? runJ.designName : '(无 designName)',
          item.dir,
          typeof runJ.generatedAt === 'string' ? runJ.generatedAt : null,
        );
        if (row.supersede.superseded) supersedeTotals.superseded += 1;
        else supersedeTotals.notSuperseded += 1;
      }
      if (secondOpinionAvailable) {
        const so = runSecondOpinion({ root, dirAbs, verifyCmd });
        row.secondOpinion = so;
        secondOpinionTotals[so.kind] += 1;
      } else {
        row.secondOpinion = null;
        secondOpinionTotals.skipped += 1;
      }
      failed.push(row);
    }

    rows.push(row);
  }

  const g = gate(totals, threshold);

  return {
    tool: 'judgment-recall',
    version: 1,
    asOf,
    threshold,
    thresholdWhy: THRESHOLD_WHY,
    corpus: {
      source: source.source,
      path: source.path,
      measuredAt: source.measuredAt,
      settleS: source.settleS,
      fabcheckSha12InSnapshot: source.fabcheckSha12,
      rowsTotal: source.rowsTotal ?? null,
      all: source.all,
      selfOkTrue: source.selfOkTrue,
      selfOkFalse: source.selfOkFalse,
      selfTrueCount: source.selfTrueCount,
      selfUnknownCount: source.selfUnknownCount,
      denominatorNote:
        '分母 = 快照里 rows[].self_ok===false 的目录数。'
        + '注意 selfOkFalse 不是 CLI 输出字段，而是 dirs − selfOkTrue 的推导值'
        + '（MEASUREMENTS.md 总表：237 − 150 = 87）；快照 JSON 里的真名字段是 self_ok_false.n / .fab_ok。',
    },
    fabcheck: {
      cmd: opts.fabcheckCmd ? fabcheckCmd.join(' ') : `node ${FABCHECK_REL}`,
      args: '--raw（与 --json 同一份输出；fabcheck 不认 --json，未知 -- 标志被忽略）',
      authority: 'fabcheck 退出码（AGENTS.md §三条不许）',
      sha256_12: opts.fabcheckCmd ? null : sha12(path.join(root, FABCHECK_REL)),
      sha256_12_in_snapshot: source.fabcheckSha12 || null,
    },
    totals,
    rate: g.rate,
    overThreshold: g.over,
    /**
     * 第二判据分解（**归因用，不参与上面的三组计数与退出码**）：
     *   pass       = 独立校验也过 ⇒ 既能下单又是对的 ⇒ 真实可回收的召回损失
     *   fail       = 独立校验挂   ⇒ 能下单但电路错 ⇒ 丢掉是对的（fabcheck 口径差异）
     *   unreadable = 第二判据没读成 / 缺设计快照
     */
    secondOpinion: secondOpinionAvailable
      ? {
        criterion: `node ${VERIFY_ARTIFACTS_REL} <dir> <dir>/${DESIGN_SNAPSHOT}`,
        note: '只用于归因，不参与三组计数与退出码；权威仍是 fabcheck 退出码。',
        sha256_12: opts.verifyCmd ? null : sha12(path.join(root, VERIFY_ARTIFACTS_REL)),
        ...secondOpinionTotals,
      }
      : { criterion: null, note: '未运行（脚本缺失或 --no-second-opinion）', ...secondOpinionTotals },
    unreadableReasons: urReasons,
    /**
     * 同设计构建史（**归因用，不参与三组计数与退出码**）：
     *   superseded    = 该设计后面还有自评 ok=true 的构建 ⇒ 丢掉这份不构成交付损失
     *   notSuperseded = 该设计没有更晚的成功构建 ⇒ 这份就是它最后一次成功产物
     */
    designHistory: {
      scannedDirs: history.scanned,
      ...supersedeTotals,
      note: '「更晚」按 _run.json.generatedAt 的字典序比较；缺时间戳的构建不参与比较（读不到先后就不声称被取代）。',
    },
    trueNegativeBlockerIds: tnBlockerIds,
    falseNegativeByClass: fnByClass,
    falseNegatives: failed,
    rows,
    limited: truncated ? limited.length : null,
    truncated,
    notes: source.notes,
    exitCode: g.exitCode,
  };
}

/* ============================ 人读输出 ============================ */

const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '—');

function printReport(res) {
  const { totals } = res;
  const readable = totals[BUCKET.TN] + totals[BUCKET.FN];
  const denom = res.corpus.selfOkFalse && typeof res.corpus.selfOkFalse.n === 'number'
    ? res.corpus.selfOkFalse.n
    : res.rows.length;

  console.log('===== 判定层召回 · 离线回放 =====');
  console.log(`窗口（回放时刻 asOf）：${res.asOf}`);
  console.log(`语料来源            ：${res.corpus.source}${res.corpus.path ? ' → ' + res.corpus.path : ''}`);
  if (res.corpus.measuredAt) console.log(`快照 measured_at     ：${res.corpus.measuredAt}（历史读数，不是现值）`);
  if (res.corpus.fabcheckSha12InSnapshot) {
    console.log(`快照里的 fabcheck sha ：${res.corpus.fabcheckSha12InSnapshot}（历史判据版本）`);
  }
  if (res.fabcheck && res.fabcheck.sha256_12) {
    const same = res.fabcheck.sha256_12 === res.fabcheck.sha256_12_in_snapshot;
    console.log(`今天判据的 fabcheck sha：${res.fabcheck.sha256_12}（本次回放实测的那个版本）`
      + (res.fabcheck.sha256_12_in_snapshot && !same ? `  ← 与快照的 ${res.fabcheck.sha256_12_in_snapshot} **不是同一版**：数字差异可能来自尺子变了` : ''));
  }
  if (res.corpus.all) {
    console.log(`快照全库分母         ：${res.corpus.all.n} 目录 → 可下单 ${res.corpus.all.fab_ok} / 有阻断 ${res.corpus.all.fab_blocked}`);
  }
  if (res.corpus.selfOkTrue && typeof res.corpus.selfOkTrue.n === 'number') {
    console.log(`快照 自评 ok=true    ：${res.corpus.selfOkTrue.n}（其中可下单 ${res.corpus.selfOkTrue.fab_ok ?? '?'}）`);
  }
  if (res.corpus.selfOkFalse && typeof res.corpus.selfOkFalse.n === 'number') {
    console.log(`快照 自评 ok=false   ：${res.corpus.selfOkFalse.n}（其中可下单 ${res.corpus.selfOkFalse.fab_ok ?? '?'} = 历史假阴性）`);
  }
  console.log(`今天判据             ：${res.fabcheck.cmd} ${res.fabcheck.args}`);
  console.log(`分母（自评失败目录） ：${denom}${res.truncated ? `（本次只回放前 ${res.limited} 个：--limit）` : ''}`);
  console.log('');

  console.log('--- 三组计数（互斥）---');
  console.log(`  真阴性 trueNegative  ：${String(totals[BUCKET.TN]).padStart(4)}  ${pct(totals[BUCKET.TN], denom).padStart(8)} / 自评失败分母`);
  console.log(`  假阴性 falseNegative ：${String(totals[BUCKET.FN]).padStart(4)}  ${pct(totals[BUCKET.FN], denom).padStart(8)} / 自评失败分母   ← 自评失败但 fabcheck 可下单`);
  console.log(`  读不出 unreadable    ：${String(totals[BUCKET.UR]).padStart(4)}  ${pct(totals[BUCKET.UR], denom).padStart(8)} / 自评失败分母（不进上面两组）`);
  console.log(`  合计                 ：${String(totals[BUCKET.TN] + totals[BUCKET.FN] + totals[BUCKET.UR]).padStart(4)}` + (res.truncated ? '（受 --limit 截断）' : ''));
  console.log('');

  console.log('--- 率 ---');
  if (res.rate === null) {
    console.log('  假阴性率 = —（一个都读不出，分母为 0：这不是「通过」，是没能测）');
  } else {
    console.log(`  假阴性率 = ${totals[BUCKET.FN]} ÷ (${totals[BUCKET.TN]} + ${totals[BUCKET.FN]}) = ${(100 * res.rate).toFixed(1)} %`);
    console.log(`  阈值     = ${(100 * res.threshold).toFixed(1)} %  →  ${res.overThreshold ? '超过（结论为否）' : '未超过'}`);
    console.log(`  阈值理由 = ${res.thresholdWhy}`);
  }
  console.log(`  另两种口径（同一分子，换分母，便于和文档对比）：`);
  console.log(`    假阴性 ÷ 自评失败目录 = ${pct(totals[BUCKET.FN], denom)}`);
  if (res.corpus.all && res.corpus.all.n) {
    console.log(`    假阴性 ÷ 快照全库目录 = ${pct(totals[BUCKET.FN], res.corpus.all.n)}（快照全库 ${res.corpus.all.n}）`);
  }
  console.log('');

  if (res.trueNegativeBlockerIds && Object.keys(res.trueNegativeBlockerIds).length) {
    console.log('--- 真阴性侧的阻断类型分布（实例数，一个目录可多条）---');
    Object.entries(res.trueNegativeBlockerIds)
      .sort((a, b) => b[1] - a[1])
      .forEach(([id, n]) => console.log(`  ${String(n).padStart(4)} × ${id}`));
    console.log('');
  }

  if (Object.keys(res.unreadableReasons).length) {
    console.log('--- 读不出的原因 ---');
    Object.entries(res.unreadableReasons)
      .sort((a, b) => b[1] - a[1])
      .forEach(([why, n]) => console.log(`  ${String(n).padStart(4)} × ${why}`));
    console.log('');
  }

  console.log(`--- 假阴性逐条（${res.falseNegatives.length} 个：自评失败，但今天 fabcheck 退出 0）---`);
  if (!res.falseNegatives.length) {
    console.log('  （没有：判定层这一轮没有丢掉可下单的产物）');
  }
  for (const r of res.falseNegatives) {
    const warn = r.fabWarnings === null ? '?' : r.fabWarnings;
    console.log(`  · ${r.dir}`);
    console.log(`      当时自评失败原因：${r.selfReason || '未知'}`);
    if (r.indepWhy) console.log(`      独立闸门 exitWhy：${r.indepWhy}`);
    console.log(`      今天 fabcheck    ：${r.fabVerdict}（exit ${r.fabExit}，0 阻断 / ${warn} 警告）`);
    console.log(`      归因分类         ：${r.classId} —— ${r.classLabel}`);
    if (r.classDetail) console.log(`      明细             ：${r.classDetail}`);
    if (r.secondOpinion) {
      const so = r.secondOpinion;
      const tagMap = { pass: 'PASS（独立校验也过 ⇒ 真实可回收）', fail: 'FAIL（独立校验也判它错 ⇒ 丢掉是对的）', unreadable: '读不出（第二判据没读成）' };
      console.log(`      第二判据         ：${tagMap[so.kind]}${so.exit !== null ? `（exit ${so.exit}）` : ''}`);
      if (so.summary) console.log(`      ${' '.repeat(19)}${so.summary}`);
      if (so.fails && so.fails.length) {
        so.fails.slice(0, 3).forEach((f) => console.log(`      ${' '.repeat(19)}· ${f}`));
        if (so.fails.length > 3) console.log(`      ${' '.repeat(19)}· …另有 ${so.fails.length - 3} 项`);
      }
    }
    if (r.supersede) {
      const s = r.supersede;
      console.log(`      同设计构建史     ：该设计共 ${s.totalBuilds} 个构建；本份之后 ${s.laterBuilds} 个，其中自评 ok=true ${s.laterOkBuilds} 个`);
      if (s.superseded) console.log(`      ${' '.repeat(19)}⇒ 已被 ${s.newestLaterOk} 取代，丢弃它不构成交付损失`);
      else console.log(`      ${' '.repeat(19)}⇒ 没有更晚的成功构建：这是该设计最后一次的成功产物，丢掉就是丢交付`);
    }
    if (r.censusFabExit !== null && r.censusFabExit !== r.fabExit) {
      console.log(`      注意             ：快照当时 fab_exit=${r.censusFabExit}，与今天 ${r.fabExit} 不同（判据版本或产物变化）`);
    }
  }
  console.log('');

  if (res.secondOpinion && res.secondOpinion.criterion) {
    const so = res.secondOpinion;
    console.log('--- 假阴性按第二判据分解（归因；不改变上面的三组计数与退出码）---');
    console.log(`  判据：${so.criterion}`);
    console.log(`  独立校验也过（真实可回收）  ：${so.pass}  ${pct(so.pass, denom)} / 自评失败分母`);
    console.log(`  独立校验也判它错（口径差异）：${so.fail}  ${pct(so.fail, denom)} / 自评失败分母`);
    console.log(`  第二判据读不出              ：${so.unreadable}`);
    if (so.skipped) console.log(`  未运行                      ：${so.skipped}`);
    console.log(`  ${so.note}`);
    console.log('');
  }

  if (res.designHistory && res.designHistory.scannedDirs) {
    const h = res.designHistory;
    console.log('--- 假阴性按「是否被同设计更晚的成功构建取代」分解（归因；不改变三组计数与退出码）---');
    console.log(`  已被取代（丢弃不构成交付损失）：${h.superseded}  ${pct(h.superseded, denom)} / 自评失败分母`);
    console.log(`  未被取代（丢掉就是丢交付）    ：${h.notSuperseded}  ${pct(h.notSuperseded, denom)} / 自评失败分母`);
    console.log(`  扫描了 ${h.scannedDirs} 个构建的 _run.json；${h.note}`);
    const notSup = res.falseNegatives.filter((r) => r.supersede && !r.supersede.superseded);
    if (notSup.length) {
      console.log('  未被取代的清单：');
      notSup.forEach((r) => console.log(`    · ${r.dir}（${r.classId}）`));
    }
    console.log('');
  }

  if (Object.keys(res.falseNegativeByClass).length) {
    console.log('--- 假阴性归因分类计数 ---');
    Object.entries(res.falseNegativeByClass)
      .sort((a, b) => b[1] - a[1])
      .forEach(([id, n]) => console.log(`  ${String(n).padStart(4)} × ${id}`));
    console.log('');
  }

  if (res.notes && res.notes.length) {
    console.log('--- 取值过程中的说明 ---');
    res.notes.forEach((n) => console.log(`  · ${n}`));
    console.log('');
  }

  console.log('===== 结论 =====');
  if (res.exitCode === EXIT_ENV) {
    console.log('未能测量（环境/样本问题）—— 这不是「通过」。');
    console.log('EXIT=2');
    return;
  }
  const so = res.secondOpinion;
  const h = res.designHistory;
  const split = [];
  if (so && so.criterion) {
    split.push(`第二判据（verify-artifacts）也过 ${so.pass} 个 = 真实可回收；也判它错 ${so.fail} 个 = fabcheck 只管能不能造、判定层管对不对。`);
  }
  if (h && h.scannedDirs) {
    split.push(`其中被同设计更晚的成功构建取代 ${h.superseded} 个（不看交付损失）；未被取代 ${h.notSuperseded} 个（丢掉就是丢交付）。`);
  }
  console.log(
    `自评失败 ${denom} 个 → 真阴性 ${totals[BUCKET.TN]} / 假阴性 ${totals[BUCKET.FN]} / 读不出 ${totals[BUCKET.UR]}；` +
    `假阴性率 ${(100 * res.rate).toFixed(1)} %（阈值 ${(100 * res.threshold).toFixed(1)} %）。`,
  );
  split.forEach((s) => console.log(s));
  console.log(res.exitCode === EXIT_NEGATIVE
    ? 'EXIT=1（结论为否，不是错误）：fabcheck 口径的假阴性率超过记录在案的基线阈值；真实可回收量与交付损失见上面的分解。'
    : `EXIT=0：假阴性率 ${(100 * res.rate).toFixed(1)} % ≤ 阈值 ${(100 * res.threshold).toFixed(1)} %。`);
}

/* ============================ 自证：3 个合成假目录 ============================ */

/**
 * `--selftest` 用**合成的 3 个假目录** + **一个假的 fabcheck** 证明三件事：
 *
 *   1. 「真阴性 / 假阴性 / 读不出」三类分别被归对（不是靠肉眼读输出，是断言）；
 *   2. 「读不出」没有被偷偷并进前两组（3 个目录，两个桶加起来必须只有 2）；
 *   3. 阈值闸门的两个方向都对（低于阈值 → exit 0；高于阈值 → exit 1）；
 *      以及「一个都读不出」→ exit 2，不是 exit 0。
 *
 * 为什么用假 fabcheck 而不是真产物：自证必须在**任何机器上**都能跑通，
 * 包括 `out/` 为空的干净 clone（`docs/MEASUREMENTS.md` 明确写过这种机器上
 * 普查得到 0 个目录「是正确答案，不是失败」）。假的校验器只模拟退出码契约，
 * 不模拟 fabcheck 的任何判据。
 */
function selftest() {
  const assert = (cond, msg) => {
    if (!cond) throw new Error('SELFTEST 断言失败: ' + msg);
    log.push({ ok: true, msg });
  };
  const log = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judgment-recall-selftest-'));
  try {
    // ---- 3 个合成目录 ----
    const mk = (name, runJson) => {
      const d = path.join(tmp, name);
      fs.mkdirSync(d, { recursive: true });
      if (runJson) fs.writeFileSync(path.join(d, '_run.json'), JSON.stringify(runJson), 'utf8');
      return d;
    };
    // 假阴性候选：自评失败的唯一原因是网表不一致（12 项合取里只有 mismatches 挂）
    mk('fn-dir', {
      kind: 'pipeline',
      ok: false,
      gates: {
        errors: 0, mismatches: 2, outlineOk: true, routeState: 'completed', routeRecovered: false,
        drcPassed: true, schDrcErrors: 0, placementOk: true, imported: true,
        exportsOk: 6, exportsTotal: 6, artifacts: 8,
        netlistFinal: { measurable: true, source: 'pcb_Net.getNetlist', mismatches: 2, listSample: [{ des: 'R3', pinKey: '2', want: 'ENC_A', got: '' }] },
      },
    });
    // 真阴性候选：自评失败且今天仍被 fabcheck 判不可下单
    mk('tn-dir', { kind: 'pipeline', ok: false, gates: { errors: 1, mismatches: 0, exportsOk: 0, exportsTotal: 6, artifacts: 0 } });
    // 读不出候选：目录在，但（假）校验器退出 2
    mk('ur-dir', { kind: 'pipeline', ok: false, gates: { errors: 0, mismatches: 0, exportsOk: 6, exportsTotal: 6, artifacts: 8 } });

    // ---- 假 census：只有这 3 行，全部 self_ok=false ----
    const censusPath = path.join(tmp, 'census.json');
    fs.writeFileSync(censusPath, JSON.stringify({
      measured_at: '2000-01-01T00:00:00+08:00',
      fabcheck_sha256_12: 'SELFTEST0000',
      settle_s: 180,
      all: { n: 3, fab_ok: 1, fab_blocked: 1, fab_error: 1 },
      self_ok_true: { n: 0, fab_ok: 0, fab_blocked: 0, fab_error: 0 },
      self_ok_false: { n: 3, fab_ok: 1, fab_blocked: 1, fab_error: 1 },
      rows: [
        { dir: 'fn-dir', self_ok: false, fab_exit: 0, blockers: [] },
        { dir: 'tn-dir', self_ok: false, fab_exit: 1, blockers: [{ id: 'file.missing' }] },
        { dir: 'ur-dir', self_ok: false, fab_exit: 2, blockers: [] },
      ],
    }), 'utf8');

    // ---- 假 fabcheck：只实现退出码契约 ----
    const fake = path.join(tmp, 'fake-fabcheck.cjs');
    fs.writeFileSync(fake, `
const path = require('path');
const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const dir = args[args.length - 1] || '';
const name = path.basename(dir);
if (name === 'fn-dir') {
  process.stdout.write(JSON.stringify({ tool: 'fabcheck', verdict: 'PASS', exit: 0, summary: { blockers: 0, warnings: 3 }, blockers: [] }));
  process.exit(0);
}
if (name === 'tn-dir') {
  process.stdout.write(JSON.stringify({ tool: 'fabcheck', verdict: 'FAIL', exit: 1, summary: { blockers: 1, warnings: 0 }, blockers: [{ id: 'file.missing', msg: '缺 Gerber.zip' }] }));
  process.exit(1);
}
process.stderr.write(JSON.stringify({ tool: 'fabcheck', verdict: 'ERROR', exit: 2, error: 'selftest 合成的读不出' }) + '\\n');
process.exit(2);
`, 'utf8');

    const res = replay({
      root: tmp,
      dirBase: tmp,
      censusPath,
      fabcheckCmd: [process.execPath, fake],
      settleS: 0,
      quiet: true,
      secondOpinion: false, // 自证不跑第二判据：它需要 scripts/verify-artifacts.js，干净 clone 里不一定有
    });

    assert(res.corpus.source === 'census-snapshot', `源识别为 census 快照（实际 ${res.corpus.source}）`);
    assert(res.corpus.selfOkFalse.n === 3, `分母取到 3（实际 ${res.corpus.selfOkFalse.n}）`);
    assert(res.totals[BUCKET.TN] === 1, `真阴性 = 1（实际 ${res.totals[BUCKET.TN]}）`);
    assert(res.totals[BUCKET.FN] === 1, `假阴性 = 1（实际 ${res.totals[BUCKET.FN]}）`);
    assert(res.totals[BUCKET.UR] === 1, `读不出 = 1（实际 ${res.totals[BUCKET.UR]}）`);
    assert(
      res.totals[BUCKET.TN] + res.totals[BUCKET.FN] === 2,
      '读不出没有被并进前两组（TN+FN = 2 ≠ 3）',
    );
    assert(res.rate !== null && Math.abs(res.rate - 0.5) < 1e-9, `率 = 1/2 = 50 %（实际 ${res.rate}）`);
    assert(res.exitCode === EXIT_NEGATIVE, `50 % > 25 % ⇒ exit 1（实际 ${res.exitCode}）`);

    const fn = res.falseNegatives[0];
    assert(!!fn && fn.dir === 'fn-dir', '假阴性清单里是 fn-dir');
    assert(fn.classId === 'netlist-mismatch/pin-unconnected', `假阴性归因 = netlist-mismatch/pin-unconnected（实际 ${fn && fn.classId}）`);
    assert(fn.fabVerdict === 'PASS' && fn.fabExit === 0, '假阴性记录了今天的 verdict=PASS / exit 0');
    assert(typeof fn.selfReason === 'string' && fn.selfReason.includes('mismatches'), `自评失败原因取自 _run.json.gates（实际 ${fn && fn.selfReason}）`);

    const ur = res.rows.find((r) => r.dir === 'ur-dir');
    assert(!!ur && ur.bucket === BUCKET.UR && /exit 2/.test(ur.note), `读不出的原因写清了（实际 ${ur && ur.note}）`);

    // 目录不存在也必须落进「读不出」，而不是被当成真阴性（失败闭合）
    const goneRes = replay({
      root: tmp,
      dirBase: path.join(tmp, '不存在的基底'),
      censusPath,
      fabcheckCmd: [process.execPath, fake],
      settleS: 0,
      quiet: true,
      secondOpinion: false,
    });
    assert(goneRes.totals[BUCKET.UR] === 3, `目录全不存在 ⇒ 3 个读不出（实际 ${goneRes.totals[BUCKET.UR]}）`);
    assert(goneRes.exitCode === EXIT_ENV, `全读不出 ⇒ exit 2 而不是 0（实际 ${goneRes.exitCode}）`);

    // 第二判据必须**不影响**三组计数与退出码（它是归因，不是判据）
    assert(res.secondOpinion && res.secondOpinion.criterion === null, '关掉第二判据时 secondOpinion.criterion=null（没冒充成读数）');
    assert(res.secondOpinion.skipped === 1, `关掉时计为 skipped=1（实际 ${res.secondOpinion && res.secondOpinion.skipped}）`);
    assert(res.designHistory && res.designHistory.scannedDirs === 0, '临时语料里没有 out/ ⇒ 构建史扫描 0 个目录（不编数据）');
    assert(res.designHistory.notSuperseded === 1, `没有构建史时就记 notSuperseded=1、不声称被取代（实际 ${res.designHistory.notSuperseded}）`);

    // 阈值闸门的两个方向（纯函数，不跑 fabcheck）
    assert(gate({ [BUCKET.TN]: 100, [BUCKET.FN]: 0, [BUCKET.UR]: 5 }, THRESHOLD_RATE).exitCode === EXIT_OK, '0 % ≤ 阈值 ⇒ exit 0');
    assert(gate({ [BUCKET.TN]: 74, [BUCKET.FN]: 13, [BUCKET.UR]: 0 }, THRESHOLD_RATE).exitCode === EXIT_OK, `13/87 = 14.9 % ≤ 25 % ⇒ exit 0`);
    assert(gate({ [BUCKET.TN]: 63, [BUCKET.FN]: 24, [BUCKET.UR]: 0 }, THRESHOLD_RATE).exitCode === EXIT_NEGATIVE, '24/87 = 27.6 % > 25 % ⇒ exit 1');
    assert(gate({ [BUCKET.TN]: 0, [BUCKET.FN]: 0, [BUCKET.UR]: 9 }, THRESHOLD_RATE).exitCode === EXIT_ENV, '分母为 0 ⇒ exit 2 而不是 0');

    // 分类函数的防御：自相矛盾的观测不许落进任何真实桶
    assert(classifyOutcome({ dirExists: true, exitCode: 0, parsed: { verdict: 'PASS', blockers: [{ id: 'x' }] } }) === BUCKET.UR, 'exit 0 但 blockers 非空 ⇒ 读不出');
    assert(classifyOutcome({ dirExists: true, exitCode: 1, parsed: { verdict: 'PASS', blockers: [] } }) === BUCKET.UR, 'exit 1 但 verdict=PASS ⇒ 读不出');

    console.log(JSON.stringify({ tool: 'judgment-recall', selftest: 'PASS', cases: log }, null, 2));
    return EXIT_OK;
  } catch (e) {
    console.log(JSON.stringify({ tool: 'judgment-recall', selftest: 'FAIL', error: e.message, cases: log }, null, 2));
    return EXIT_NEGATIVE;
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* 临时目录清不掉不影响结论 */
    }
  }
}

/* ============================ CLI ============================ */

function main(argv) {
  const has = (f) => argv.includes(f);
  const val = (f) => {
    const i = argv.indexOf(f);
    return i >= 0 ? argv[i + 1] : undefined;
  };

  if (has('--help') || has('-h')) {
    console.log(
      '用法: node test/judgment-recall.mjs [--json] [--selftest] [--census <path>] [--out <path>] [--limit <n>] [--threshold <0..1>] [--no-second-opinion]\n'
      + '退出码: 0=回放跑通且率≤阈值 1=率>阈值（结论为否） 2=环境问题/未测成\n'
      + '语义: 对每个「自评失败」的产物目录跑一次 scripts/fabcheck.js（只读），\n'
      + '      分成 真阴性 / 假阴性 / 读不出 三组；假阴性 = 被判失败但今天可下单。\n'
      + '      默认再对每个假阴性跑一次 scripts/verify-artifacts.js（只读）做归因分解：\n'
      + '      它区分「判定层冤枉了它」与「fabcheck 只管能不能造、不管电路对不对」。\n'
      + '      第二判据只进报告，**不参与三组计数与退出码**（权威仍是 fabcheck 退出码）。',
    );
    return EXIT_OK;
  }

  if (has('--selftest')) return selftest();

  const root = DEFAULT_ROOT;
  const thresholdRaw = val('--threshold');
  const threshold = thresholdRaw === undefined ? THRESHOLD_RATE : Number(thresholdRaw);
  if (thresholdRaw !== undefined && !(Number.isFinite(threshold) && threshold >= 0 && threshold <= 1)) {
    console.error(`--threshold 需要 0..1 的数，收到 ${JSON.stringify(thresholdRaw)}`);
    return EXIT_ENV;
  }
  const limitRaw = val('--limit');
  const limit = limitRaw === undefined ? undefined : Number(limitRaw);
  if (limitRaw !== undefined && !(Number.isInteger(limit) && limit > 0)) {
    console.error(`--limit 需要正整数，收到 ${JSON.stringify(limitRaw)}`);
    return EXIT_ENV;
  }

  let res;
  try {
    res = replay({
      root,
      censusPath: val('--census'),
      limit,
      threshold,
      secondOpinion: !has('--no-second-opinion'),
    });
  } catch (e) {
    console.error(JSON.stringify({ tool: 'judgment-recall', verdict: 'ERROR', exit: EXIT_ENV, error: e.message }, null, 2));
    return EXIT_ENV;
  }

  if (res.envProblem && res.envProblem.length) {
    console.error(JSON.stringify({ tool: 'judgment-recall', verdict: 'ERROR', exit: EXIT_ENV, problems: res.envProblem }, null, 2));
    return EXIT_ENV;
  }

  if (has('--json')) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    printReport(res);
  }

  const out = val('--out');
  if (out) {
    try {
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      fs.writeFileSync(path.resolve(out), JSON.stringify(res, null, 2), 'utf8');
      if (!has('--json')) console.log(`\n（机读结果已写到 ${path.resolve(out)}）`);
    } catch (e) {
      console.error(`写 --out 失败：${e.message}`);
      return EXIT_ENV;
    }
  }

  return res.exitCode;
}

/**
 * 「是不是被直接运行」的判定。
 *
 * 不能只比 `path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)`：
 * 本仓库的工作树 `D:\dsh\ws\pcb-auto` 是一个 junction，Node 会把**主模块**
 * 解析成真实路径，于是 argv[1] 是 junction 形态、import.meta.url 是真实形态，
 * 字符串永不相等 —— 脚本会静默地什么都不做、退出码 0。
 * （实测踩过：`--selftest` 打印为空、$LASTEXITCODE=0。）
 * 所以两边都 realpath 后、不区分大小写再比一次。
 */
function isMain() {
  const a = process.argv[1];
  if (!a) return false;
  const self = fileURLToPath(import.meta.url);
  const norm = (p) => {
    let r = path.resolve(p);
    try {
      r = fs.realpathSync.native(r);
    } catch {
      /* 路径不存在时保留原样，下面的比较自然会失败 */
    }
    return r.replace(/\\/g, '/').toLowerCase();
  };
  return norm(a) === norm(self);
}

if (isMain()) {
  process.exitCode = main(process.argv.slice(2));
}
