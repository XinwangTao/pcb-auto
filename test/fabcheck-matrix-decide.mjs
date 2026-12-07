#!/usr/bin/env node
/**
 * fabcheck-matrix 的退出码决策表 · 单测
 *
 * ── 为什么单独钉这张表 ──────────────────────────────────────────────
 * 它回答的是「这道矩阵该退 0 / 1 / 2」，而这三个码的处置方向完全相反：
 *   0 = 没事
 *   1 = **发现了新回归** → 去修板子 / 去查流水线
 *   2 = **没能测**（全新 clone 没产物、fabcheck 自己返回 2、基线坏了）→ 去备环境
 * 把 2 当成 1 是最贵的错：CI 上看到红，没人分得清「代码坏了」和「这台机器没样本」。
 *
 * ── 被测对象 ────────────────────────────────────────────────────────
 * `test/_matrix-decide.mjs` 的纯函数 `decideMatrix`（不读文件、不跑子进程）。
 * 决策逻辑与「跑矩阵」分开，正是为了能这样表驱动地钉住它 ——
 * 早先试过用正则从 fabcheck-matrix.mjs 抽函数体再 new Function，
 * 函数体里有嵌套大括号会被非贪婪匹配截断，第二次就崩了。
 *
 * ── 反向证明 ────────────────────────────────────────────────────────
 * 把 `_matrix-decide.mjs` 里「notMeasured ≥ total ⇒ 2」那一段改成 fallthrough（返回 1），
 * 或把 undeclared 改成包含 declaredFailures，本文件必须红。实测记录见提交说明。
 *
 * 用法: node test/fabcheck-matrix-decide.mjs
 * 退出码: 0 全过 / 1 有断言失败 / 2 环境问题（导不出 decideMatrix）
 */

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', dim: '\x1b[90m' };
let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

let decideMatrix;
try {
  ({ decideMatrix } = await import('./_matrix-decide.mjs'));
  if (typeof decideMatrix !== 'function') throw new Error('decideMatrix 不是函数');
} catch (e) {
  console.error('环境/结构问题：' + String((e && e.message) || e));
  process.exit(2);
}

const CASES = [
  ['全部通过', { total: 15, notMeasured: 0, envErr: 0, failing: [], declaredNames: [] }, 0],

  ['★ 新回归 → 1', { total: 15, notMeasured: 0, envErr: 0, failing: ['esp32-usbc'], declaredNames: [] }, 1],
  ['★ 两个失败、只声明一个 → 仍有未声明 → 1',
    { total: 15, notMeasured: 0, envErr: 0, failing: ['a', 'b'], declaredNames: ['a'] }, 1],
  ['全部失败都被声明 → 0（存量，记账中）',
    { total: 15, notMeasured: 0, envErr: 0, failing: ['a'], declaredNames: ['a'] }, 0],

  ['★ 一个都没有产物 → 2（全新 clone，不是失败）',
    { total: 15, notMeasured: 15, envErr: 0, failing: [], declaredNames: [] }, 2],
  ['★ 部分没量成、但没失败 → 2（不能声称全部通过）',
    { total: 15, notMeasured: 3, envErr: 0, failing: [], declaredNames: [] }, 2],
  ['★ 有未声明失败 + 部分没量成 → 1（找到失败优先，更可操作）',
    { total: 15, notMeasured: 3, envErr: 0, failing: ['x'], declaredNames: [] }, 1],
  ['已声明失败 + 部分没量成 → 2（不红，但也没测全）',
    { total: 15, notMeasured: 3, envErr: 0, failing: ['a'], declaredNames: ['a'] }, 2],

  ['★ fabcheck 自己返回 2（环境）→ 2',
    { total: 15, notMeasured: 0, envErr: 2, failing: [], declaredNames: [] }, 2],
  ['envErr 优先于一切（哪怕同时有失败）',
    { total: 15, notMeasured: 0, envErr: 1, failing: ['x'], declaredNames: [] }, 2],

  ['基线声明过但这次没失败 → 仍 0，但要报 stale',
    { total: 15, notMeasured: 0, envErr: 0, failing: [], declaredNames: ['gone'] }, 0],
];

console.log('fabcheck-matrix 退出码决策表');
console.log('='.repeat(68));

for (const [name, input, want] of CASES) {
  let got;
  try { got = decideMatrix(input); } catch (e) {
    check(name, false, '抛错: ' + String((e && e.message) || e));
    continue;
  }
  check(name, got.code === want,
    `期望 ${want}，实得 ${got.code}` + (got.why ? `（${got.why.slice(0, 56)}）` : ''));
}

console.log('');
console.log('结构性断言（三态互不冒充）');
console.log('='.repeat(68));
{
  const r = decideMatrix({ total: 15, notMeasured: 15, envErr: 0, failing: [], declaredNames: [] });
  check('★ 全无产物时不把「没量成」算成失败',
    r.code === 2 && (r.undeclared || []).length === 0,
    `code=${r.code} undeclared=${JSON.stringify(r.undeclared)}`);

  const r2 = decideMatrix({ total: 15, notMeasured: 0, envErr: 0, failing: ['a'], declaredNames: ['a'] });
  check('★ 声明过的失败进 declaredFailures 而不是 undeclared',
    r2.declaredFailures.length === 1 && r2.undeclared.length === 0,
    `declared=${JSON.stringify(r2.declaredFailures)} undeclared=${JSON.stringify(r2.undeclared)}`);

  const r3 = decideMatrix({ total: 15, notMeasured: 0, envErr: 0, failing: [], declaredNames: ['a'] });
  check('★ 基线过期能被识别（stale）',
    r3.stale.length === 1 && r3.stale[0] === 'a', JSON.stringify(r3.stale));

  // 反向：基线为空时，任何失败都必须进 undeclared（否则基线就是免罪符）
  const r4 = decideMatrix({ total: 15, notMeasured: 0, envErr: 0, failing: ['a'], declaredNames: [] });
  check('★ 基线为空时任何失败都算未声明',
    r4.code === 1 && r4.undeclared.length === 1 && r4.declaredFailures.length === 0,
    `code=${r4.code} undeclared=${JSON.stringify(r4.undeclared)}`);
}

// ── 两种 code 2 必须可区分 ──────────────────────────────────────────
//
// 这条是**反向证明逼出来的**：把「一个都没量成 ⇒ 2」那段改成 false 之后，
// 闸门仍然全绿 —— 因为它落到下面「部分没量成 ⇒ 2」，退出码还是 2。
// 只断言退出码，就分不出「全新 clone 一个样本都没有」和「跑了但漏了 3 个」。
// 这两种情况对使用者的信息完全不同（前者去跑产物，后者去查为什么漏），
// 所以必须断言 why 里说的是哪一种，而不只是 code。
console.log('');
console.log('两种 code 2 必须可区分（空语料 vs 部分缺失）');
console.log('='.repeat(68));
{
  const all = decideMatrix({ total: 15, notMeasured: 15, envErr: 0, failing: [], declaredNames: [] });
  const part = decideMatrix({ total: 15, notMeasured: 3, envErr: 0, failing: [], declaredNames: [] });
  check('★ 空语料的 2 要说「一个都没量成」',
    all.code === 2 && /一个都没量成/.test(all.why), all.why.slice(0, 70));
  check('★ 部分缺失的 2 不许说「一个都没量成」',
    part.code === 2 && !/一个都没量成/.test(part.why) && /3\/15/.test(part.why), part.why.slice(0, 70));
  check('★ 两者的 why 必须不同（否则读者分不出该去做什么）',
    all.why !== part.why);
}

console.log('');
if (fails) {
  console.error(`✗ ${fails} 项不过 —— 退出码语义退化了（2 被当成 1 是这里最贵的错）`);
  process.exit(1);
}
console.log('FABCHECK-MATRIX-DECIDE=PASS  0/1/2 三态互不冒充，声明基线只放行声明过的');
process.exit(0);
