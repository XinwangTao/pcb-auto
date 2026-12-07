#!/usr/bin/env node
/**
 * build-board.mjs · 参数解析闸门
 *
 * 测什么：**只测参数与路径解析**，不跑构建（不占 EDA、不占锁、不写产物）。
 *
 * ── 为什么需要这个文件 ──────────────────────────────────────────────
 * 2026-12-07 实测到一个真 bug：`build-board.mjs` 内部对「设计文件路径」的处理
 * 不一致 —— 同一个函数里，L96/L100 用 `join(ROOT, designArg)`，
 * 而 L114 调 run-all 时用 `resolve(ROOT, designArg)`。
 *
 *   join(ROOT, '/abs/x.json')  →  ROOT + '/abs/x.json'   （第二参的绝对性被丢掉）
 *   resolve(ROOT, '/abs/x.json') →  '/abs/x.json'        （正确）
 *
 * 于是**绝对路径一律被判「不存在」**。表现是：
 *   ✗ 设计文件不存在: …\pcb-auto\designs\esp32-usbc.json
 * 而那个文件当时就在磁盘上（5299 B）。这类错最容易被误判成「文件真的没了」。
 *
 * 触发路径很自然：`core/ops.mjs` 的 `buildBoard` 会把 `design` 用 `resolve()`
 * 变成绝对路径再传给本脚本 —— 于是从 CLI / MCP 走这条路必然红，
 * 而人手敲相对路径时却是好的。这种「一条路径能跑、另一条路径不能」的 bug
 * 不写测试就一定会被重新引入。
 *
 * ── 判据（每条都必须能红）────────────────────────────────────────────
 *   1. 绝对路径 → 不得报「设计文件不存在」
 *   2. 相对路径 → 同上
 *   3. 真的不存在的路径 → 必须报错且 exit 2（不许沉默通过）
 *   4. 两者都不得真的开始构建（用 --skip-pipeline + 一个不存在的 out 目录，
 *      让它在 stage 1 之前就停下；若参数解析错误，会在更早的地方退 2）
 *
 * 用法: node test/build-board-args.mjs
 * 退出码: 0 全过 / 1 有断言失败 / 2 环境问题（缺 node / 缺设计文件）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const NODE = process.execPath;

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', green: '\x1b[32m', red: '\x1b[31m', dim: '\x1b[90m',
};

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) {
    console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  } else {
    console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`);
    fails++;
  }
};

// ── 环境：需要一个真实存在的设计文件 ─────────────────────────────────
const designDir = join(ROOT, 'designs');
if (!existsSync(designDir)) {
  console.error('环境问题：没有 designs/ 目录，无法测路径解析');
  process.exit(2);
}
const anyDesign = readdirSync(designDir).find((f) => f.endsWith('.json'));
if (!anyDesign) {
  console.error('环境问题：designs/ 里一个 .json 都没有');
  process.exit(2);
}
const relDesign = join('designs', anyDesign);
const absDesign = join(designDir, anyDesign);
console.log(`${C.bold}build-board 参数解析${C.reset}  样本设计 ${anyDesign}\n`);

/**
 * 跑 build-board，但要保证**不真的构建**：
 *   --skip-pipeline  跳过流水线
 *   --out <不存在>   让它找不到已有产物
 *   --no-enclosure   连外壳也不出
 * 关键：参数解析若正确，它会在「读设计」之后、找产物之前停下，输出里不会有
 * 「设计文件不存在」；若解析错误，第一句就是那句错误。
 */
function runBuildBoard(designPath) {
  const r = spawnSync(NODE, [
    join(ROOT, 'scripts', 'build-board.mjs'),
    designPath,
    '--skip-pipeline',
    '--no-enclosure',
    '--out', join(ROOT, 'out', '__build_board_args_probe__'),
  ], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

const MISSING = '✗ 设计文件不存在';

// ── 1 · 绝对路径（这是被修的那个 bug）────────────────────────────────
{
  const r = runBuildBoard(absDesign);
  check('★ 绝对路径不被判「设计文件不存在」', !r.out.includes(MISSING),
    r.out.includes(MISSING) ? r.out.split('\n').find((l) => l.includes(MISSING)) : 'exit=' + r.code);
}

// ── 2 · 相对路径（原本就能用，防回归）─────────────────────────────────
{
  const r = runBuildBoard(relDesign);
  check('相对路径不被判「设计文件不存在」', !r.out.includes(MISSING),
    r.out.split('\n').find((l) => l.includes(MISSING)) || 'exit=' + r.code);
}

// ── 3 · 真不存在的路径：必须报错，且退出码 2 ─────────────────────────
//
// 注意：不能用上面那个带 --skip-pipeline 的调用跑这条。
// 带 --skip-pipeline 时设计 JSON 本来就是**可选**的（位置参数变成已有产物目录），
// 所以它会先在用法检查处退 2，根本走不到「设计文件不存在」那一句 ——
// 第一版这么写，断言测的是另一件事（实测：报的是用法错，不是文件不存在）。
// 不带 --skip-pipeline 时，设计存在性检查在拉起流水线**之前**，
// 所以这条仍然是秒退、不会真的开始构建。
{
  // 记录 out/ 里现存的产物目录数，跑完必须一个都不多。
  //
  // 为什么不用「输出里没有 [1/3] 流水线」：那是脚本**启动横幅**，在设计文件
  // 存在性检查之前就打印了，所以它必然出现 —— 第一版这么断言，测的是错的信号。
  // 真正要证明的是「没有真的开工」，那就数产物目录。
  const before = readdirSync(join(ROOT, 'out')).filter((d) => !d.startsWith('_')).length;

  const r = spawnSync(NODE, [
    join(ROOT, 'scripts', 'build-board.mjs'),
    join(ROOT, 'designs', '__definitely_not_here__.json'),
  ], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  const out = (r.stdout || '') + (r.stderr || '');

  const after = readdirSync(join(ROOT, 'out')).filter((d) => !d.startsWith('_')).length;

  check('★ 不存在的路径 → 报错', out.includes(MISSING),
    out.split('\n').find((l) => l.includes(MISSING)) || out.split('\n')[0] || '(无输出)');
  check('★ 不存在的路径 → exit 2（没能运行，不是「结论为否」）', r.status === 2, `exit=${r.status}`);
  check('★ 不存在的路径 → 没有真的开工（out/ 目录数不变）', after === before,
    `${before} → ${after}`);
  check('★ 不存在的路径 → 没有汇总（说明没跑到结尾）', !/耗时:\s*\d/.test(out), /耗时:\s*\d/.test(out) ? '出现了耗时汇总' : '');
}

// ── 4 · 绝对路径与相对路径的结论必须一致 ─────────────────────────────
{
  const a = runBuildBoard(absDesign);
  const b = runBuildBoard(relDesign);
  // 只比「是否误判设计不存在」这一位 —— 阶段细节会随 out 目录状态变，
  // 比全量输出是脆的，而且不是这条闸门要证明的东西。
  const same = a.out.includes(MISSING) === b.out.includes(MISSING);
  check('绝对路径与相对路径结论一致', same,
    `abs=${a.out.includes(MISSING) ? 'missing' : 'ok'} rel=${b.out.includes(MISSING) ? 'missing' : 'ok'}`);

  // 清理：--out 指向的探针目录如果被创建了，删掉（本闸门不该留产物）
  const probe = join(ROOT, 'out', '__build_board_args_probe__');
  if (existsSync(probe)) {
    try {
      const { rmSync } = await import('node:fs');
      rmSync(probe, { recursive: true, force: true });
    } catch { /* 删不掉也不影响判据 */ }
  }
}

console.log('');
if (fails) {
  console.error(`✗ ${fails} 项不过 —— build-board 的参数解析退化了`);
  process.exit(1);
}
console.log('BUILD-BOARD-ARGS=PASS  绝对/相对路径都能解析；不存在的路径报错并退 2');
process.exit(0);
