// 一次性侦察（非交付物）：核对 REPORT.md 里出现的每个关键数字都能从 replay.json 复算出来。
// 只读。任何一项不过就打印 MISMATCH。
import fs from 'node:fs';

const ROOT = 'D:/dsh/ws/pcb-auto';
const R = JSON.parse(fs.readFileSync(`${ROOT}/out/_probe/judgment-recall/replay.json`, 'utf8'));
const md = fs.readFileSync(`${ROOT}/out/_probe/judgment-recall/REPORT.md`, 'utf8');

const denom = R.corpus.selfOkFalse.n;
const readable = R.totals.trueNegative + R.totals.falseNegative;
const checks = [];
const ck = (name, cond, extra = '') => checks.push({ name, ok: !!cond, extra });

ck('分母 87', denom === 87, `denom=${denom}`);
ck('TN 62', R.totals.trueNegative === 62, `tn=${R.totals.trueNegative}`);
ck('FN 24', R.totals.falseNegative === 24, `fn=${R.totals.falseNegative}`);
ck('UR 1', R.totals.unreadable === 1, `ur=${R.totals.unreadable}`);
ck('TN+FN+UR = 分母', R.totals.trueNegative + R.totals.falseNegative + R.totals.unreadable === denom);
ck('假阴性率 27.9 %', Math.abs(R.rate - 24 / 86) < 1e-12 && (100 * R.rate).toFixed(1) === '27.9', `rate=${R.rate}`);
ck('阈值 0.25', R.threshold === 0.25);
ck('超过阈值', R.overThreshold === true);
ck('退出码 1', R.exitCode === 1);
ck('24/87 = 27.6 %', (100 * 24 / 87).toFixed(1) === '27.6');
ck('24/237 = 10.1 %', (100 * 24 / R.corpus.all.n).toFixed(1) === '10.1', `all.n=${R.corpus.all.n}`);
ck('第二判据 3/21/0', R.secondOpinion.pass === 3 && R.secondOpinion.fail === 21 && R.secondOpinion.unreadable === 0);
ck('第二判据 加总 = FN', R.secondOpinion.pass + R.secondOpinion.fail + R.secondOpinion.unreadable === R.totals.falseNegative);
ck('构建史 18/6', R.designHistory.superseded === 18 && R.designHistory.notSuperseded === 6);
ck('构建史 加总 = FN', R.designHistory.superseded + R.designHistory.notSuperseded === R.totals.falseNegative);
ck('构建史扫描 279', R.designHistory.scannedDirs === 279, `scanned=${R.designHistory.scannedDirs}`);
ck('fabcheck sha 已记', R.fabcheck.sha256_12 === 'D872461238A4', `sha=${R.fabcheck.sha256_12}`);
ck('快照 sha 已记', R.fabcheck.sha256_12_in_snapshot === 'FA5D001397BD');
ck('快照 measured_at', R.corpus.measuredAt === '2026-12-07T18:50:05+08:00');
ck('源码里真在检查阈值', /THRESHOLD_RATE = 0\.25/.test(fs.readFileSync(`${ROOT}/test/judgment-recall.mjs`, 'utf8')));
ck('源码里真在防（三态）', /classifyOutcome/.test(fs.readFileSync(`${ROOT}/test/judgment-recall.mjs`, 'utf8')));

// 归因分类
const cls = {};
for (const f of R.falseNegatives) cls[f.classId] = (cls[f.classId] || 0) + 1;
ck('pin-unconnected 11', cls['netlist-mismatch/pin-unconnected'] === 11, JSON.stringify(cls));
ck('unattributed 8', cls['netlist-mismatch/unattributed'] === 8);
ck('evidence-misaligned 3', cls['evidence-misaligned'] === 3);
ck('missing-component 1', cls['netlist-mismatch/missing-component'] === 1);
ck('net-name-drift 1', cls['netlist-mismatch/net-name-drift'] === 1);
ck('unknown 0', !cls.unknown);

// 真阴性 blocker 实例
ck('TN blocker 实例 135', Object.values(R.trueNegativeBlockerIds).reduce((a, b) => a + b, 0) === 135,
  JSON.stringify(R.trueNegativeBlockerIds));
ck('drc.leaves.open 61', R.trueNegativeBlockerIds['drc.leaves.open'] === 61);

// 「真实可回收」= 第二判据 PASS 且未被取代
const real = R.falseNegatives.filter((f) => f.secondOpinion && f.secondOpinion.kind === 'pass' && f.supersede && !f.supersede.superseded);
ck('真实可回收 = 3', real.length === 3, real.map((x) => x.dir).join(','));
ck('3/87 = 3.4 %', (100 * 3 / 87).toFixed(1) === '3.4');
ck('21/87 = 24.1 %', (100 * 21 / 87).toFixed(1) === '24.1');

// 无 _gates.independent.json 的数量（报告 §2 写 4）
const noIndep = R.falseNegatives.filter((f) => f.indepGates == null);
ck('无 indep 的 FN = 4', noIndep.length === 4, noIndep.map((x) => x.dir).join(','));
ck('有 indep 的 FN = 20', R.falseNegatives.length - noIndep.length === 20);

// indep gates 取值分布（报告 §3.5）
const dist = {};
for (const f of R.falseNegatives) {
  if (!f.indepGates) continue;
  for (const [k, v] of Object.entries(f.indepGates)) {
    dist[k] = dist[k] || {};
    const kk = JSON.stringify(v);
    dist[k][kk] = (dist[k][kk] || 0) + 1;
  }
}
ck('verifyArtifacts false×19/null×1', dist.verifyArtifacts.false === 19 && dist.verifyArtifacts.null === 1, JSON.stringify(dist.verifyArtifacts));
for (const k of ['drcIndependent', 'fabcheck', 'artifactsFormat', 'deliverableDocs']) {
  ck(`${k} 全 null×20`, dist[k].null === 20, JSON.stringify(dist[k]));
}

// 报告里写了的 as-of 与 json 一致
ck('REPORT 的 asOf 与 replay.json 一致', md.includes(R.asOf), R.asOf);

// §1 括号里的阻断对账：146 = 135 + 8（被删目录）+ 3（netlist.parse 不再报）
const C = JSON.parse(fs.readFileSync(`${ROOT}/out/_probe/fab-census.json`, 'utf8'));
const del = C.rows.find((x) => x.dir === 'AI_闭环步进驱动板_58pha76-20261206-112953');
ck('被删目录 n_blockers=8', del && del.n_blockers === 8, String(del && del.n_blockers));
ck('快照 blocker 实例合计 146', Object.values(C.blocker_ids).reduce((a, b) => a + b, 0) === 146);
ck('146 = 135 + 8 + 3', 135 + 8 + 3 === 146);
const byDirC = new Map(C.rows.map((r) => [r.dir, r]));
let same = 0, diff = 0;
const symDiff = new Set();
const multiset = (arr) => arr.join(',');
for (const row of R.rows.filter((r) => r.bucket === 'trueNegative')) {
  const c = byDirC.get(row.dir);
  const a = ((c && c.blockers) || []).map((b) => b.id).sort();
  const b = row.fabBlockers.map((x) => x.id).sort();
  if (multiset(a) === multiset(b)) same += 1;
  else {
    diff += 1;
    // 只收集「这一侧有、另一侧没有」的 id
    const ca = new Map();
    a.forEach((x) => ca.set(x, (ca.get(x) || 0) + 1));
    const cb = new Map();
    b.forEach((x) => cb.set(x, (cb.get(x) || 0) + 1));
    for (const [k, v] of ca) if ((cb.get(k) || 0) !== v) symDiff.add(k);
    for (const [k, v] of cb) if ((ca.get(k) || 0) !== v) symDiff.add(k);
  }
}
ck('TN 阻断集合相同 59 / 不同 3', same === 59 && diff === 3, `same=${same} diff=${diff}`);
ck('差异只在 netlist.parse', symDiff.size === 1 && symDiff.has('netlist.parse'), [...symDiff].join(','));

const bad = checks.filter((x) => !x.ok);
checks.forEach((c) => console.log(`${c.ok ? 'OK  ' : 'FAIL'} ${c.name}${c.extra ? ' — ' + c.extra : ''}`));
console.log(`\n${checks.length - bad.length}/${checks.length} 通过${bad.length ? '，MISMATCH ' + bad.length : ''}`);
process.exitCode = bad.length ? 1 : 0;
