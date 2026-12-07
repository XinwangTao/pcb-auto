#!/usr/bin/env node
/**
 * sch-pin-repair-gate.mjs · 净空引脚修复的**决策**必须可回归
 *
 * 为什么需要它
 * ------------
 * 2026-12-07 查出「网表随机变红」的真因：标志建成功、引出线没建成 ⇒ 标志悬空 ⇒
 * 该脚净空 `got:""`，而 `wireOk` 只记日志、从不处置（docs/FAILURES.md #33）。
 * 修法是在 `netlistCheck` 相位（**在 pcbImport 之前**）检测并重画。
 *
 * 但那次修复只用真跑构建验证过 —— 一次构建十几分钟，等于**没有回归保护**：
 * 以后任何人改坏这段决策，都不会有红灯。这道闸门把决策部分钉死。
 *
 * 测什么（全部是「错了会做出废板」的性质）
 * ----------------------------------------
 *   1. 只治净空（`got === ''`/null/undefined）；`got` 是**别的网**时一律不碰
 *      —— 短路是「接错了」，自动改写会掩盖问题。
 *   2. 找不到建标志时记下的规格 ⇒ 跳过并说明原因，绝不瞎画。
 *   3. 规格里的网与设计要求不一致 ⇒ 跳过（记错了脚比不修更危险）。
 *   4. **只有原标志也没建成（flagOk === false）时才补标志**；
 *      flagOk 为 true 或未知时只重画引出线。
 *      —— 无条件补会在同一锚点留重复标签（自检轮 201657 实测 +1 span / +1 压字对）。
 *   5. 同一脚重复出现只出现一次动作（否则会重复画线）。
 *   6. 空输入不产生动作、不崩。
 *
 * 退出码：0 通过 / 1 发现了失败 / 2 环境问题
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'scripts', 'pipeline3.js');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log(`  [ok] ${name}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
}

if (!fs.existsSync(SRC)) { console.log('  PINREPAIR=ENVSKIP  缺 scripts/pipeline3.js'); process.exit(2); }
const src = fs.readFileSync(SRC, 'utf8');

// 与 sch-wire-route-gate.mjs 同一个抽取方式：按花括号配对切出函数源码。
function extractFunc(source, name) {
  const m = new RegExp('function\\s+' + name + '\\s*\\(', 'm').exec(source);
  if (!m) return null;
  const open = source.indexOf('{', m.index + m[0].length - 1);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return source.slice(m.index, i + 1); }
  }
  return null;
}

const fnSrc = extractFunc(src, 'planPinRepair');
if (!fnSrc) { console.log('  PINREPAIR=ENVSKIP  pipeline3.js 里找不到 planPinRepair'); process.exit(2); }

let planPinRepair;
try {
  // eslint-disable-next-line no-new-func
  planPinRepair = new Function(fnSrc + '\nreturn planPinRepair;')();
} catch (e) {
  console.log('  PINREPAIR=FAIL  planPinRepair 解析失败: ' + e.message);
  process.exit(1);
}
ok(typeof planPinRepair === 'function', 'planPinRepair 能解析成函数');

const mk = (des, pin, want, got) => ({ des, pinKey: pin, want, got });
const spec = (net, flagOk) => ({ des: 'X', pin: '1', net, ex: 100, ey: 200,
  pinX: 90, pinY: 200, rotation: 90, isPower: false, type: 'Power', side: 'left', flagOk });

// ── 1. 只治净空 ────────────────────────────────────────────────────────
{
  const specs = new Map([
    ['U4#8', spec('TMCUART', true)],
    ['U4#7', spec('TMC_TX', true)],
    ['R3#2', spec('ENC_A', true)],
  ]);
  const r = planPinRepair([
    mk('U4', '8', 'TMCUART', ''),           // 净空 → 修
    mk('U4', '7', 'TMC_TX', 'TMCUART'),     // 短路（并网）→ 不碰
    mk('R3', '2', 'ENC_A', null),           // 净空（null 也算）→ 修
  ], specs);
  ok(r.actions.length === 2, '只修净空脚：2 个动作（get 到 2）', `got=${r.actions.length}`);
  ok(r.stats.shortIgnored === 1, '短路脚被计入 shortIgnored 且不修', `got=${r.stats.shortIgnored}`);
  ok(!r.actions.some((a) => a.net === 'TMC_TX'), '被短路的那根网没有产生修复动作');
  ok(r.actions.every((a) => a.rewire === true), '每个动作都包含「重画引出线」');
}

// ── 2. 找不到规格 ⇒ 跳过并说明原因 ──────────────────────────────────────
{
  const r = planPinRepair([mk('U9', '1', 'FOO', '')], new Map());
  ok(r.actions.length === 0, '没有规格时不瞎画（0 动作）');
  ok(r.skipped.length === 1 && r.skipped[0].why === 'no-spec', '跳过原因标为 no-spec',
    JSON.stringify(r.skipped));
  ok(r.stats.noSpec === 1, 'noSpec 计数为 1');
}

// ── 3. 规格里的网与设计要求不一致 ⇒ 跳过 ────────────────────────────────
{
  const specs = new Map([['U4#8', spec('TMCUART', true)]]);
  const r = planPinRepair([mk('U4', '8', 'ENC_A', '')], specs);
  ok(r.actions.length === 0, '网名不一致时不动手（0 动作）');
  ok(r.skipped.length === 1 && r.skipped[0].why === 'net-mismatch', '跳过原因标为 net-mismatch');
}

// ── 4. 只有原标志失败时才补标志（防重复标签）────────────────────────────
{
  const specs = new Map([
    ['A#1', spec('N1', true)],     // 标志原本成功 ⇒ 只补线
    ['B#1', spec('N2', false)],    // 标志原本失败 ⇒ 线 + 标志都补
    ['C#1', spec('N3', undefined)],// 未知 ⇒ 保守：只补线
  ]);
  const r = planPinRepair([
    mk('A', '1', 'N1', ''), mk('B', '1', 'N2', ''), mk('C', '1', 'N3', ''),
  ], specs);
  const by = new Map(r.actions.map((a) => [a.des, a]));
  ok(by.get('A').reflag === false, 'flagOk=true  ⇒ 不补标志（避免重复标签）');
  ok(by.get('B').reflag === true, 'flagOk=false ⇒ 补标志');
  ok(by.get('C').reflag === false, 'flagOk 未知   ⇒ 保守不补标志');
  ok(r.actions.length === 3, '三个脚都产生动作');
}

// ── 5. 同一脚重复出现只修一次 ───────────────────────────────────────────
{
  const specs = new Map([['U4#8', spec('TMCUART', true)]]);
  const r = planPinRepair([
    mk('U4', '8', 'TMCUART', ''), mk('U4', '8', 'TMCUART', ''),
  ], specs);
  ok(r.actions.length === 1, '重复的同一脚只产生 1 个动作', `got=${r.actions.length}`);
  ok(r.stats.deduped === 1, '去重计数为 1');
}

// ── 6. 退化输入不崩 ────────────────────────────────────────────────────
{
  for (const bad of [[], null, undefined]) {
    const r = planPinRepair(bad, new Map());
    ok(r && Array.isArray(r.actions) && r.actions.length === 0,
      `空/非法输入不崩且 0 动作（${JSON.stringify(bad)}）`);
  }
  const r = planPinRepair([null, undefined, mk('U4', '8', 'X', '')], new Map());
  ok(r.actions.length === 0 && r.skipped.length === 1,
    '数组里混入 null/undefined 时跳过它们、不崩');
}

// ── 7. 确定性：同输入同输出 ────────────────────────────────────────────
{
  const specs = new Map([['U4#8', spec('TMCUART', true)], ['U4#19', spec('ENC_OUT', true)]]);
  const bad = [mk('U4', '8', 'TMCUART', ''), mk('U4', '19', 'ENC_OUT', '')];
  const a = JSON.stringify(planPinRepair(bad, specs));
  const b = JSON.stringify(planPinRepair(bad, specs));
  ok(a === b, '同输入产生逐字节相同的计划（确定性）');
}

// ── 8. 相位顺序：修复必须发生在 pcbImport 之前 ──────────────────────────
// 这是「修了但修晚了」的防呆：修复只在 netlistCheck 相位内调用才有意义。
{
  const iRepair = src.indexOf('repairEmptyPins(mismatches)');
  const iPhaseCheck = src.indexOf("phase('netlistCheck')");
  const iPhaseImport = src.indexOf("phase('pcbImport')");
  const okOrder = iRepair > 0 && iPhaseCheck > 0 && iPhaseImport > 0
    && iPhaseCheck < iRepair && iRepair < iPhaseImport;
  ok(okOrder, '修复调用落在 netlistCheck 与 pcbImport 之间',
    `repair@${iRepair} check@${iPhaseCheck} import@${iPhaseImport}`);
}

console.log('');
console.log(`  PINREPAIR=${fail ? 'FAIL' : 'PASS'}  ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
