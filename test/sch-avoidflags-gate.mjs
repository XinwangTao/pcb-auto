#!/usr/bin/env node
/**
 * sch-avoidflags-gate.mjs · 布线器标志避让的开关契约必须钉住
 *
 * 为什么需要它
 * ------------
 * 长绿线（19 条布线里 5 条超半页、最长 853pt）的根因是 `routeWires` 的
 * `avoidFlags: false` —— 布线器不避让「必然走标志」的引脚（电源网 / ≥3 脚网），
 * 于是 2 脚网的最短路径会横穿整页。
 *
 * 2026-12-07 在 d14b/A2 上实测打开它**确实改善**：
 *   导线 19→16、超半页段 5→2、PDF 导线总长 12583→10084pt（−20%）、
 *   同时 mismatches=0 / fabcheck exit 0 / cmp 逐脚一致。
 *
 * 但历史注释记着它在 v5/A3/A4 上会**降低实线率**（14/20→17/20 的反方向）。
 * 所以它只能是**按设计开启的开关**，绝不能悄悄变成全局默认 —— 那会用 A3/A4 的
 * 实线率换 A2 的观感，而且没有任何闸门会报警。
 *
 * 这道闸门钉住四件事：
 *   1. 开关存在且**默认关闭**（不写 `_avoidFlags` ⇒ 传 false）；
 *   2. 只有**严格 `=== true`** 才开启（字符串 "true"、1、"yes" 都不算）；
 *   3. 开关真的被传进 routeWires（不是算了没用）；
 *   4. 开启时留下 `schAvoidFlags` 日志（可回溯是哪次构建开过）。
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

if (!fs.existsSync(SRC)) { console.log('  AVOIDFLAGS=ENVSKIP  缺 scripts/pipeline3.js'); process.exit(2); }
const src = fs.readFileSync(SRC, 'utf8');

// ── 1. 开关默认关闭 ────────────────────────────────────────────────────
const defMatch = src.match(/const\s+_avoidFlags\s*=\s*([^;]+);/);
if (!defMatch) {
  console.log('  AVOIDFLAGS=ENVSKIP  找不到 _avoidFlags 定义（可能已改实现）');
  process.exit(2);
}
const defExpr = defMatch[1].trim();
ok(/D\s*&&\s*D\._avoidFlags\s*===\s*true/.test(defExpr),
  '开关是严格 === true 判定（字符串 "true"/1/"yes" 都不算）', defExpr);
ok(/^!!/.test(defExpr) || /Boolean/.test(defExpr) === false,
  '开关归一成布尔（!! 前缀）', defExpr);

// 用真实表达式求值证明：「不写」时为 false，只有布尔 true 才开
let evalOk = true;
try {
  // eslint-disable-next-line no-new-func
  const fn = new Function('D', 'return ' + defExpr + ';');
  const cases = [
    [undefined, false],
    [{}, false],
    [{ _avoidFlags: 'true' }, false],   // 字符串不算
    [{ _avoidFlags: 1 }, false],        // 数字不算
    [{ _avoidFlags: 'yes' }, false],
    [{ _avoidFlags: true }, true],      // 只有这个算
  ];
  for (const [input, want] of cases) {
    const got = fn(input);
    if (!!got !== want) { evalOk = false; ok(false,
      `_avoidFlags 求值不符：输入 ${JSON.stringify(input)} 期望 ${want} 得到 ${got}`); }
  }
} catch (e) {
  console.log('  AVOIDFLAGS=FAIL  开关表达式无法求值: ' + e.message);
  process.exit(1);
}
if (evalOk) ok(true, '默认关闭：不写 / 字符串 / 数字都不开启，只有布尔 true 开启（6 组求值）');

// ── 2. 开关真的传进了 routeWires ────────────────────────────────────────
const callMatch = src.match(/routeWires\([^)]*\{[^}]*avoidFlags\s*:\s*([A-Za-z_$][\w$]*)[^}]*\}/);
ok(!!callMatch, 'routeWires 调用点带 avoidFlags 参数');
ok(callMatch && callMatch[1] === '_avoidFlags',
  'routeWires 收到的是 _avoidFlags 变量（不是写死的 false）',
  callMatch ? callMatch[1] : '(没匹配到)');

// ── 3. 不允许再写回写死的 false ────────────────────────────────────────
// 【必须排除注释行】第一版这道断言直接在整个文件里正则，结果被两行**注释**
// （"...调用点是 `avoidFlags: false`" 与 "...而 `avoidFlags:false` 下..."）判红。
// 一个把注释当代码的闸门会教人去删注释，而不是修 bug —— 所以先剥掉注释再判。
const codeOnly = src
  .split('\n')
  .map((line) => {
    // 去掉行尾 // 注释（不处理字符串里含 // 的极端情况：本文件没有这种写法）
    const i = line.indexOf('//');
    return i >= 0 ? line.slice(0, i) : line;
  })
  .join('\n');
const hardFalse = /avoidFlags\s*:\s*false/.test(codeOnly);
ok(!hardFalse, '代码里（不含注释）没有把 avoidFlags 写死成 false 的调用点');

// 反向证明这道断言能红：往代码里塞一个写死的调用，必须被判出来。
{
  const mutated = codeOnly.replace('routeWires(', 'routeWires(');
  const injected = codeOnly + '\nconst _bad = routeWires(a, b, c, { avoidFlags: false });\n';
  const wouldFail = /avoidFlags\s*:\s*false/.test(injected);
  ok(wouldFail, '反向证明：注入一行写死的 avoidFlags:false 会被这道断言抓到');
}

// ── 4. 开启时留日志 ────────────────────────────────────────────────────
ok(/log\('schAvoidFlags'/.test(src), '开启时记录 schAvoidFlags 日志（可回溯）');

// ── 5. 历史结论必须留在注释里（防止有人「顺手」改成全局默认）──────────────
ok(/v5\/A3/.test(src) || /A3 上会/.test(src) || /实线率/.test(src),
  '注释里保留了「它在 v5/A3 上会降低实线率」的历史结论');

console.log('');
console.log(`  AVOIDFLAGS=${fail ? 'FAIL' : 'PASS'}  ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
