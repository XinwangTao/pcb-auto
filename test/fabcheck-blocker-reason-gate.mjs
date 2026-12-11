#!/usr/bin/env node
/**
 * fabcheck-blocker-reason-gate.mjs —— 钉住「fabcheck 的阻断原因不许被读取端丢掉」
 *
 * ## 这条闸门防的是一个真 bug（2026-12-11 修）
 *
 * `boardVerdict` 读 fabcheck 时写的是 `Array.isArray(j.blockers)`。但「fabcheck」这个
 * **op 信封**里的 `blockers` 是**字符串**（`core/ops.mjs:941` 把数组 join 成文本），
 * 数组叫 `blockerIds`。于是读取端永远拿到空数组：
 *
 *   `_reports/artpcb/work/pcbart-out`（缺 5 个文件 + drill.empty，共 6 条真阻断）
 *     → reasons 只剩一句「[fabcheck] 退出码 1 但未给出阻断原因（本身就是一个缺陷）」
 *
 * 这一句是**假指控**：原因就在同一份 JSON 里，是读取端丢的；而它指控的是 fabcheck。
 * 错误方向搞反的 bug 最难查 —— 报告看起来「有结论」，只是结论错在别人头上。
 *
 * ## 断言分三层（每一层都能单独失败）
 *
 *   A. **形状**：信封里 `blockers` 是字符串、`blockerIds` 是数组。这一层钉的是
 *      「读取端凭什么不能只认数组」—— 形状一改，下面所有断言的前提就没了。
 *   B. **纯函数**：`fabcheckBlockerLines()` 对两种形状（信封字符串 / 原始对象数组）
 *      都给出「一条阻断一行、行首是 code」；且**绝不**把 `blockerIds` 当原因。
 *   C. **端到端**：真跑 `cli/pcb.mjs board-verdict --board <已知有阻断的 fixture>`，
 *      `reasons` 里不许出现占位文案，且每条阻断都能对上一个 code。
 *
 * ## 反证（`--selftest-red`）
 *
 * 把读取端换回修复前那一行（`Array.isArray`）再跑 B 层，断言**必须**失败。
 * 一个恒真的判据不是判据 —— 只有「把 bug 放回去它就会红」才算钉住。
 *
 * ## 退出码（与仓库其它闸门一致）
 *
 *   0 = 全部断言通过
 *   1 = 发现失败（这是**结论**，不是环境问题）
 *   2 = 缺输入 / 跑不起 fabcheck 或 cli（没量成，既不算通过也不算失败）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';

// 直接用 fabcheck 自己的 ZIP 读/写实现：伪产物必须与闸门用**同一把尺子**。
import fabModule from '../scripts/fabcheck.js';

const { readZip, writeZipStored } = fabModule;

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FAB = path.join(ROOT, 'scripts', 'fabcheck.js');
const CLI = path.join(ROOT, 'cli', 'pcb.mjs');
const BASE = path.join(ROOT, 'test', 'mutants', 'base');
const OPS = path.join(ROOT, 'core', 'ops.mjs');
const SELFTEST_RED = process.argv.includes('--selftest-red');

let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log(`  [ok] ${name}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
};

/*
 * 占位文案：只有在**真的没有原因**时才允许出现。修复后它出现 = 原因又被丢了。
 * 三句都算：「未给出阻断原因」（修复前那句假指控）与 helper 里两句更诚实的兜底。
 */
const PLACEHOLDER = /未给出阻断原因|一条原因都没带出|没带出原因文本/;

for (const p of [BASE, FAB, CLI, OPS]) {
  if (!fs.existsSync(p)) {
    console.log(`  BLOCKERREASON=ENVSKIP  缺 ${path.relative(ROOT, p)}`);
    process.exit(2);
  }
}

const tmpRoots = [];
const mkTmp = (label) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `fabcheck-blocker-${label}-`));
  tmpRoots.push(d);
  return d;
};

function runFab(dir, flag = '--json') {
  const r = spawnSync(process.execPath, [FAB, dir, flag], {
    encoding: 'utf8', timeout: 180_000, windowsHide: true,
  });
  let j = null;
  try { j = JSON.parse(String(r.stdout || '')); } catch { /* 退出码 2 时不保证 JSON */ }
  return { code: r.status == null ? -1 : r.status, json: j, stderr: String(r.stderr || '').slice(0, 400) };
}

function runCli(argv, timeout = 300_000) {
  const r = spawnSync(process.execPath, [CLI, ...argv], {
    cwd: ROOT, encoding: 'utf8', timeout, windowsHide: true,
  });
  let j = null;
  try { j = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop() || ''); } catch { /* 下面判 */ }
  return { code: r.status == null ? -1 : r.status, json: j, stderr: String(r.stderr || '').slice(0, 600) };
}

/** 改 Gerber.zip 里的条目：fn(name, data) 返回新 Buffer 替换 / null 删除 / undefined 保留。 */
function mutateZip(dir, fn) {
  const p = path.join(dir, 'Gerber.zip');
  const z = readZip(fs.readFileSync(p));
  const out = [];
  for (const [name, data] of z) {
    const next = fn(name, data);
    if (next === null) continue;
    out.push({ name, data: next === undefined ? data : next });
  }
  fs.writeFileSync(p, writeZipStored(out));
}

/**
 * 已知有阻断的 fixture：**两个不同的 code**（`file.missing` + `drill.empty`）。
 * 只要一个 code，断言「每条都能对上一个 code」就退化成「每行都长得像同一句」。
 */
function mkBlockedFixture() {
  const d = mkTmp('blocked');
  for (const f of fs.readdirSync(BASE)) fs.copyFileSync(path.join(BASE, f), path.join(d, f));
  fs.rmSync(path.join(d, 'BOM.xlsx'), { force: true });
  // 钻带换成「1 个 NPTH 文件、0 个孔」—— 装饰板/艺术板的真实形态，这里只为了第二条 code
  mutateZip(d, (n) => (/\.(DRL|NC|DRR)$/i.test(n) ? null : undefined));
  const z = readZip(fs.readFileSync(path.join(d, 'Gerber.zip')));
  const out = [...z].map(([name, data]) => ({ name, data }));
  out.push({ name: 'Gerber_NPTH.DRL', data: Buffer.from('M48\nMETRIC,LZ,000.000\nM30\n', 'utf8') });
  fs.writeFileSync(path.join(d, 'Gerber.zip'), writeZipStored(out));
  return d;
}

/** 修复前的读取方式，一字不改地保留在这里 —— 它既是反证的输入，也是「修了什么」的物证。 */
const legacyLines = (j) => (Array.isArray(j && j.blockers) ? j.blockers : []).map((b) => (
  typeof b === 'string' ? b : JSON.stringify(b)
));

/** 取「行首的 code」。`boardVerdict` 的 reasons 带 `[fabcheck] ` 前缀，先剥掉再取。 */
const codeOf = (line) => {
  const s = String(line).trim().replace(/^\[[A-Za-z][A-Za-z0-9_.-]*\]\s*/, '');
  const m = /^([a-z][a-z0-9_.-]*?)\s*:\s/.exec(s);
  return m ? m[1] : null;
};

let fabcheckBlockerLines = null;
try {
  const mod = await import(url.pathToFileURL(OPS).href);
  fabcheckBlockerLines = mod.fabcheckBlockerLines;
} catch (e) {
  console.log(`  BLOCKERREASON=ENVSKIP  core/ops.mjs 导入失败：${(e && e.message) || e}`);
  process.exit(2);
}

try {
  /* ────────────────── A. 形状：信封 vs 原始输出 ────────────────── */
  console.log('\n=== A. blockers 字段的真实形状（这一层是 bug 的前提）===\n');
  const dirA = mkTmp('empty');
  const rawA = runFab(dirA);
  const envA = runCli(['fabcheck', dirA]);
  ok(rawA.code === 1 && rawA.json && rawA.json.blockers.length > 0,
    'A.1 scripts/fabcheck.js 原始输出：exit 1 且 blockers 非空', `exit=${rawA.code}`);
  ok(!!rawA.json && Array.isArray(rawA.json.blockers) && typeof rawA.json.blockers[0] === 'object'
    && typeof rawA.json.blockers[0].id === 'string' && typeof rawA.json.blockers[0].msg === 'string',
    'A.2 原始输出里 blockers 是对象数组 [{id,msg,fix}]（这条路径认数组是对的）');
  ok(envA.code === 1 && envA.json && envA.json.blockerCount > 0,
    'A.3 op 信封：exit 1 且 blockerCount > 0', `exit=${envA.code} ${envA.stderr}`);
  ok(!!envA.json && typeof envA.json.blockers === 'string',
    'A.4 op 信封里 blockers 是**字符串** —— 只认 Array.isArray 的读取端必然丢光',
    `实际类型 ${typeof (envA.json && envA.json.blockers)}`);
  ok(!!envA.json && Array.isArray(envA.json.blockerIds),
    'A.5 op 信封里数组叫 blockerIds（只有类型，没有原因）');
  ok(!!envA.json && legacyLines(envA.json).length === 0,
    'A.6 [反证基线] 修复前那行 Array.isArray(j.blockers) 读到 0 条（bug 可确定复现）',
    `legacy=${legacyLines(envA.json).length}`);

  /* ────────────────── B. 纯函数：两种形状都收 ────────────────── */
  console.log('\n=== B. fabcheckBlockerLines()：两种形状都收，且不拿 blockerIds 冒充原因 ===\n');
  const dirB = mkBlockedFixture();
  const rawB = runFab(dirB);
  const envB = runCli(['fabcheck', dirB]);
  ok(rawB.code === 1 && envB.code === 1 && envB.json && envB.json.blockerCount >= 2,
    'B.1 两 code 的 fixture 确实有 >=2 条阻断', `raw=${rawB.code} env=${envB.code} n=${envB.json && envB.json.blockerCount}`);
  const envIds = (envB.json && envB.json.blockerIds) || [];
  ok(new Set(envIds).size >= 2, 'B.2 fixture 的阻断类型至少两种（否则「对 code」形同虚设）', JSON.stringify(envIds));

  const linesEnv = fabcheckBlockerLines(envB.json);
  const linesRaw = fabcheckBlockerLines(rawB.json);
  ok(Array.isArray(linesEnv) && linesEnv.length === envB.json.blockerCount,
    'B.3 喂信封字符串 ⇒ 行数 === blockerCount（原因一条不少）',
    `${linesEnv.length} vs ${envB.json.blockerCount}`);
  ok(Array.isArray(linesRaw) && linesRaw.length === rawB.json.blockers.length,
    'B.4 喂原始对象数组 ⇒ 行数 === blockers.length',
    `${linesRaw.length} vs ${rawB.json.blockers.length}`);
  ok(linesEnv.every((l) => !PLACEHOLDER.test(l)) && linesRaw.every((l) => !PLACEHOLDER.test(l)),
    'B.5 有原因时，归一化结果里不出现任何占位文案',
    JSON.stringify(linesEnv.filter((l) => PLACEHOLDER.test(l))));
  const codesEnv = linesEnv.map(codeOf).filter(Boolean);
  const codesRaw = linesRaw.map(codeOf).filter(Boolean);
  ok(codesEnv.length === linesEnv.length && codesEnv.every((c) => envIds.includes(c)),
    'B.6 信封路径：每一行的行首都是 blockerIds 里的一个 code',
    JSON.stringify({ codesEnv, envIds }));
  ok(codesRaw.length === linesRaw.length
    && codesRaw.every((c, i) => c === rawB.json.blockers[i].id),
    'B.7 原始路径：第 i 行的 code === blockers[i].id（不重排、不错位）',
    JSON.stringify(codesRaw));
  ok(new Set(codesEnv).size >= 2, 'B.8 信封路径真的带出两种 code（不是把 6 条压成一句）', JSON.stringify([...new Set(codesEnv)]));

  // 只剩类型、没有原因：不许说「没给原因」，但也不许编一个原因出来
  const idsOnly = fabcheckBlockerLines({ exitCode: 1, blockerCount: 2, blockerIds: ['file.missing', 'drill.empty'], blockers: '' });
  ok(idsOnly.length === 1 && /阻断 2 条/.test(idsOnly[0]) && /file\.missing/.test(idsOnly[0])
    && !/未给出阻断原因/.test(idsOnly[0]),
    'B.9 只有类型没有原因时，如实说「只带出类型」，不说「未给出阻断原因」', JSON.stringify(idsOnly));
  const nothing = fabcheckBlockerLines({ exitCode: 1, blockerCount: 3, blockerIds: [], blockers: '' });
  ok(nothing.length === 1 && /一条原因都没带出/.test(nothing[0]),
    'B.10 连类型都没有时，才允许说「一条原因都没带出」（真缺陷保留可见）', JSON.stringify(nothing));
  ok(fabcheckBlockerLines({ exitCode: 0, blockerCount: 0, blockers: '' }).length === 0,
    'B.11 0 条阻断 ⇒ 归一化结果为空数组（不是一句噪声）');

  /* ────────────────── C. 端到端：board-verdict 的 reasons ────────────────── */
  console.log('\n=== C. 端到端：board-verdict 的 reasons 不许丢原因、不许假指控 ===\n');
  const bv = runCli(['board-verdict', '--board', dirB]);
  ok(bv.code === 1 && bv.json && Array.isArray(bv.json.reasons),
    'C.1 board-verdict 跑通且 reasons 是数组', `exit=${bv.code} ${bv.stderr}`);
  const reasons = (bv.json && bv.json.reasons) || [];
  const fabReasons = reasons.filter((r) => String(r).startsWith('[fabcheck]') && codeOf(r));
  ok(!reasons.some((r) => PLACEHOLDER.test(String(r))),
    'C.2 reasons 里没有任何「未给出阻断原因」类占位文案',
    JSON.stringify(reasons.filter((r) => PLACEHOLDER.test(String(r)))));
  ok(fabReasons.length === envB.json.blockerCount,
    'C.3 reasons 里 fabcheck 造成的阻断行数 === blockerCount（6 条不许变 1 条）',
    `${fabReasons.length} vs ${envB.json.blockerCount}`);
  const reasonCodes = fabReasons.map(codeOf);
  ok(reasonCodes.every((c) => envIds.includes(c)) && new Set(reasonCodes).size === new Set(envIds).size,
    'C.4 每条阻断都能对上一个 code，且 code 集合与 envelope 的 blockerIds 一致',
    JSON.stringify({ reasonCodes, envIds }));
  const rawMsgs = rawB.json.blockers.map((b) => b.msg).filter(Boolean);
  ok(rawMsgs.every((m) => reasons.some((r) => String(r).includes(m))),
    'C.5 每条原始 msg 都真的出现在 reasons 里（不是只剩 code）',
    JSON.stringify(rawMsgs.filter((m) => !reasons.some((r) => String(r).includes(m)))));

  /* ────────────────── D. 反证：把 bug 放回去必须红 ────────────────── */
  console.log('\n=== D. 反证：读取端换回 Array.isArray 后，B/C 的判据必须红 ===\n');
  const buggyRead = (j) => legacyLines(j);
  const oldBehaviourDropsReasons = buggyRead(envB.json).length === 0
    && envB.json.blockerCount > 0;
  ok(oldBehaviourDropsReasons,
    'D.1 复现：用修复前的读取方式，已知有 6 条阻断的信封读到 0 条（且 blockerCount > 0）',
    `legacy=${buggyRead(envB.json).length} count=${envB.json.blockerCount}`);
  const buggyWouldPass = buggyRead(envB.json).length === envB.json.blockerCount;
  ok(!buggyWouldPass,
    'D.2 若 B.3 换用修复前读取方式，它会红（这条判据不是恒真）');
  if (SELFTEST_RED) {
    // 自证模式：不但要求上面的反证成立，还要求「修复真的生效」这一侧也成立
    ok(fabcheckBlockerLines(envB.json).length === envB.json.blockerCount,
      'D.3 [selftest-red] 修复后的读取方式确实拿全了原因（证明差异来自修复，不是样本）');
  }
} finally {
  for (const d of tmpRoots) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 清不掉不改变结论 */ } }
}

console.log(`\n  BLOCKERREASON=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败`);
console.log('  说明：本条闸门只在「信封形状变化」或「读取端又只认数组」时红；');
console.log('       它不评价某块板该不该阻断（那是 fabcheck 的判据）。');
process.exit(fail === 0 ? 0 : 1);
