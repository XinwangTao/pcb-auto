#!/usr/bin/env node
/**
 * 锁可重入性闸门 —— 防止「用 eda-lock run 包裹一个会自我等待锁的脚本，白等 900 秒」。
 *
 * ── 血换的现场（2026-12-07T22:57–23:12+08:00）──────────────────────
 * 锁释放后我按 AGENTS.md 的推荐形态跑构建：
 *
 *     node cli/pcb.mjs eda-lock run --label lead-r7-build -- \
 *       node scripts/build-board.mjs --design designs/esp32-usbc.json
 *
 * `eda-lock run` 抢到锁并写下 `PCB_AUTO_EDA_LOCK_TOKEN`，然后启动子进程。
 * 但 `build-board.mjs` 当时**不认识那个令牌** —— 它只有 `waitLock(900)`，
 * 无条件等 `.pipeline.lock` 消失。于是：
 *
 *     父进程持锁 → 子进程等锁 → 自己等自己 → 900 秒后放弃 → 整轮白跑
 *
 * 实测：`✗ .pipeline.lock 等待超过 900 秒，放弃（别的会话在跑同一仓库）`，exit=2，15 分钟。
 *
 * 这类缺陷的险恶之处：它报的是「别的会话在跑」—— 一句看起来完全合理、
 * 而且确实经常成立的话。于是 15 分钟被归因成「并发冲突」而不是「用法错误」。
 *
 * ── 这道闸门的判据（第二版，前五版作废）──────────────────────────────
 * 前五版都在用文本正则**猜**「哪些脚本在等锁」，五次都被误判逼着改：
 *   ① 注释提到锁 → 假阳性；② 字符串里有 Start-Sleep → 假阳性；
 *   ③ 剥字符串 → run-all.ps1 的唯一字面量被剥掉 → 假阴性；
 *   ④ 放宽到 `$lockFile` 泛名 → 命中另一把锁（record-final.ps1 的 rec-board.json）；
 *   ⑤ 再收紧 → run-all.ps1 又假阴性（字面量 L104、Start-Sleep L365，不在同窗口）。
 *
 * 每修一个方向就破另一个方向 —— 说明「会不会等锁」不是文本能可靠判定的。
 * 所以改判**能精确判定**的事：推荐入口必须要么认识令牌、要么被误包时立刻报错。
 *
 *   ① `build-board.mjs` 引用 `PCB_AUTO_EDA_LOCK_TOKEN`（防御在位）
 *   ② 常量名与 `core/eda-lock.mjs` 的 `TOKEN_ENV` 一致（改名后防御不能悄悄失效）
 *   ③ `run-all.ps1` 认识令牌（AGENTS.md 推荐的 `eda-lock run` 形态要靠它）
 *
 * 用法: node test/lock-reentrancy.mjs
 * 退出码: 0 全部在位 / 1 防御缺失或名字漂移 / 2 环境问题（读不到文件）
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));

let fails = 0;
const ok = (n, cond, d) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${n}${d ? C.dim + '  ' + d + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${n}${d ? '  — ' + d : ''}`); fails++; }
};
const read = (rel) => {
  const p = join(ROOT, rel);
  if (!existsSync(p)) return null;
  try { return readFileSync(p, 'utf8'); } catch { return null; }
};

// 剥掉注释再判 —— 否则「注释里提到令牌名」会让判据假绿。
// 这是本轮反复踩的坑：run-all.ps1 的 L394-395 是**注释**，却提到令牌名，
// 于是「去掉真正赋值行」的注入没能让判据变红。
const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '')
  .replace(/^\s*#.*$/gm, '')
  .replace(/\s#[^\n]*$/gm, '');

console.log('锁可重入性闸门（第二版：判防御在位，不猜谁在等锁）');
console.log('='.repeat(74));

// ── 从 core/eda-lock.mjs 取权威常量名，别在闸门里写死 ────────────────
const lockMod = read('core/eda-lock.mjs');
if (!lockMod) {
  console.error('环境问题：读不到 core/eda-lock.mjs —— 无法确定令牌名，没测成');
  process.exit(2);
}
const tokenExport = lockMod.match(/export\s+const\s+TOKEN_ENV\s*=\s*['"]([^'"]+)['"]/);
if (!tokenExport) {
  console.error('环境问题：core/eda-lock.mjs 里找不到 `TOKEN_ENV` 导出 —— 结构变了，没测成');
  process.exit(2);
}
const TOKEN = tokenExport[1];
console.log(`  权威令牌名（取自 core/eda-lock.mjs 的 TOKEN_ENV）：${TOKEN}`);
console.log('');

// ── ① + ② build-board.mjs 的防御在位且名字一致 ───────────────────────
{
  const bb = read('scripts/build-board.mjs');
  if (!bb) {
    console.error('环境问题：读不到 scripts/build-board.mjs');
    process.exit(2);
  }
  ok('① build-board.mjs 引用了令牌名（防御在位）', bb.includes(TOKEN),
    bb.includes(TOKEN) ? '' : `文件里没有 ${TOKEN}`);
  // 常量声明处必须就是 TOKEN 的字面值
  const decl = bb.match(/const\s+EDA_LOCK_TOKEN_ENV\s*=\s*['"]([^'"]+)['"]/);
  ok('② 常量值与 core 的 TOKEN_ENV 一致', Boolean(decl) && decl[1] === TOKEN,
    decl ? `本地='${decl[1]}' vs 权威='${TOKEN}'` : '找不到 EDA_LOCK_TOKEN_ENV 声明');
  // 关键：误包时必须 exit 2，不能继续等。
  //
  // ⚠ 判据必须看**真实代码结构**，不能只看「文件里有没有这些词」。
  //   第一版判据是 `/sameProcess|自己等自己/ && /process\.exit\(2\)/`，
  //   而注入「把 `const tok = process.env[...]` 改成 undefined」之后，
  //   这两个词在文件别处仍然存在（sameProcess 变量声明、其它 exit(2)），判据照旧绿。
  //   所以这里剥注释 + 要求三块结构同时在场。
  const bbCode = stripComments(bb);
  const readsToken = /process\.env\[EDA_LOCK_TOKEN_ENV\]/.test(bbCode);
  const checksLock = /existsSync\(lock\)/.test(bbCode);
  // 「读令牌 + 查锁 + exit(2)」必须在同一个 if 块里（粗略但足够：看这段代码里三者共存）
  // 不用跨括号正则 —— 正则解析不了括号嵌套，上一版
  //   /if\s*\([^)]*tok[^)]*\)[\s\S]{0,600}?process\.exit\(2\)/
  // 在 `if (tok && existsSync(lock)) {` 上就断了（`[^)]*` 碰到 existsSync(lock) 的
  // 第一个 `)` 就停）。改成按块边界取片段再查。
  let hasVeto = false;
  {
    const anchor = bbCode.indexOf('const tok = process.env');
    if (anchor >= 0) {
      // 从令牌读取处往后取 2000 字符（覆盖整个防御分支），要求 exit(2) 在其中
      const seg = bbCode.slice(anchor, anchor + 2000);
      hasVeto = /process\.exit\(2\)/.test(seg) && /existsSync\(lock\)/.test(seg);
    }
  }
  ok('② 有「自等自己 ⇒ exit 2」的完整分支',
    readsToken && checksLock && hasVeto,
    `读令牌=${readsToken} 查锁=${checksLock} 退出分支=${hasVeto}`
      + (readsToken && checksLock && hasVeto ? '' : ' —— 缺任一块则误包仍会白等 900 秒'));
}

// ── ③ run-all.ps1 认识令牌（AGENTS.md 推荐形态依赖它）───────────────
{
  const ra = read('run-all.ps1');
  if (!ra) {
    console.error('环境问题：读不到 run-all.ps1');
    process.exit(2);
  }
  // ⚠ 剥注释！第一版用 `ra.includes(TOKEN)`，而 run-all.ps1 的 L394-395 是**注释**，
  //   里面提到这个变量名。于是「把真正的赋值行换成注释」的注入没能让判据变红。
  //   现在要求剥注释后仍存在**赋值语句**。
  const raCode = stripComments(ra);
  const assigns = new RegExp(`\\$env:${TOKEN}\\s*=`).test(raCode);
  const reads = new RegExp(`\\$env:${TOKEN}`).test(raCode);
  ok('③ run-all.ps1 真的读写令牌（可被 eda-lock run 包裹）', reads && assigns,
    `剥注释后 读取=${reads} 赋值=${assigns}`
      + (reads && assigns ? '' : ` —— 缺 ${TOKEN} 的真实赋值：AGENTS.md 推荐的形态会自我死锁`));
}

// ── ④ 命名漂移检查：其他地方别自己写一遍令牌字符串 ───────────────────
{
  const fs = read('scripts/build-board.mjs') || '';
  // build-board 里除常量声明处外不应再出现裸字面量（避免两份定义漂移）
  const bare = (fs.match(new RegExp(`['"]${TOKEN}['"]`, 'g')) || []).length;
  ok('④ 令牌名只有一处定义（无重复字面量）', bare <= 1,
    `出现 ${bare} 次裸字面量（应只在常量声明处 1 次）`);
}

console.log('');
if (fails) {
  console.error(`✗ ${fails} 项不过 —— 「用 eda-lock run 包裹 build-board」这类误用仍会白等 900 秒`);
  console.error('  而报错信息是「别的会话在跑同一仓库」，会把人引向错误的归因。');
  process.exit(1);
}
console.log(`LOCK-REENTRANCY=PASS  build-board 的误包防御在位、令牌名与 core 一致、run-all 可重入`);
process.exit(0);
