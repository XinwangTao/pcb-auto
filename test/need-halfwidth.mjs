#!/usr/bin/env node
/**
 * 净距规划的线宽闸门 —— 走廊/平移的 `NEED` 必须用**实际线宽**的半宽。
 *
 * ── 缺陷（实测确证 315/315 = 100%）────────────────────────────────
 *
 * `pipeline3.js` 里走廊与 dogleg 都按 `NEED` 规划位置：
 *
 * ```js
 * const HALF = 3.25;                      // 旧：写死「已缩到 6.5mil」
 * const NEED = NEED_CLEAR + HALF + 1.0;
 * ```
 *
 * 但「缩窄」分支是：
 *
 * ```js
 * if (curW > 6.5 && thinHopeless) { log(...) }              // 只记录，不缩窄
 * else if (curW > 6.5) { modify(...6.5); fixed++; continue; } // 成功才 continue
 * ```
 *
 * ⇒ 走到 NEED 计算处时，`curW` 可能是 **10**（thinHopeless 跳过缩窄），
 *   真实半宽 5，而 `HALF` 仍是 3.25。
 *
 * **算术签名**（`needDist = 5.98`）：
 *
 * | | 公式 | 值 |
 * |---|---|---|
 * | 错误（HALF=3.25） | `5.98 + 3.25 + 1` | **10.23** |
 * | 正确（HALF=5） | `5.98 + 5 + 1` | **11.98** |
 * | 差 | `(10 − 6.5) / 2` | **1.75** |
 *
 * 遥测里 `clearanceCorridorNone.need` 实测：`10.23` 275 条 / `16.06` 108 条 /
 * `8.27` 91 条 —— 反推 `needDist` 分别是 5.98 / 11.81 / 4.02，全是合理净距。
 * **315/315 条 `curW=10` 的记录全部按 HALF=3.25 算过。**
 *
 * ── 后果是「假安全」──────────────────────────────────────────────
 *
 * `NEED` 偏小 ⇒ `dMid >= NEED` 更易通过 ⇒ 走廊被误判安全。
 * 按 10.23 建走廊，10 mil 线的边缘距障碍物只有 `10.23 − 5 = 5.23 < 5.98` ⇒ 仍违规。
 *
 * ── 判据 ─────────────────────────────────────────────────────────
 *
 *   ① 静态：`HALF` 必须由 `curW` 派生，不许是字面量
 *   ② 静态：`curW` 不可读时必须**单独记账**（`clearanceHalfUnknown`），
 *      不许静默按乐观值兜底
 *   ③ 语料：对每条同时有 `clearanceThinHopeless`（给 `curW`）与
 *      `clearanceCorridorNone`（给 `NEED`）的 track，
 *      校验 `NEED − needDist == HALF + 1` 且 `HALF == curW/2`。
 *      **`NEED − needDist` 落在 4.25 附近（= 3.25+1）而 curW=10 ⇒ 正是这个 bug。**
 *   ④ 报出分母与比例
 *
 * ── 退出码 ───────────────────────────────────────────────────────
 *   0 通过 / 1 发现违反 / 2 环境问题或没有样本
 *
 * 用法: node test/need-halfwidth.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_NHW_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');
const PIPE = join(ROOT, 'scripts', 'pipeline3.js');

// 旧 bug 的 HALF 值。判据③用它识别「按 3.25 算过」的旧记录。
const OLD_HALF = 3.25;
// 容差：need 在遥测里四舍五入到 2 位，needDist 也是。
const EPS = 0.02;

if (!existsSync(PIPE)) {
  console.error('环境问题：缺 scripts/pipeline3.js —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

const src = readFileSync(PIPE, 'utf8');
// 去掉注释行，避免把文档里的代码当成实现
const code = src.split('\n').filter((ln) => {
  const t = ln.trim();
  return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
}).join('\n');

console.log('净距规划的线宽闸门 —— NEED 必须用实际线宽的半宽');
console.log('='.repeat(88));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log('');

// ── ① HALF 由 curW 派生 ─────────────────────────────────────────────
const literalHalf = /const HALF = 3\.25;/.test(code);
const derivedHalf = /const HALF = halfKnowable \? curW \/ 2 : 3\.25;/.test(code);
check('① HALF 由 curW 派生（不是字面量 3.25）',
  derivedHalf && !literalHalf,
  derivedHalf && !literalHalf
    ? 'HALF = curW / 2，curW 不可读时退回 3.25'
    : `派生写法=${derivedHalf} 字面量写法=${literalHalf}`);

// ── ② 不可读时必须记账 ──────────────────────────────────────────────
const hasUnknownLog = /log\('clearanceHalfUnknown'/.test(code);
check('② curW 不可读时单独记账（不许静默按乐观值兜底）',
  hasUnknownLog,
  hasUnknownLog ? 'clearanceHalfUnknown 事件在' : '缺少 clearanceHalfUnknown —— 「不知道」被伪装成「知道」');

// ── ③ 语料核对 ──────────────────────────────────────────────────────
if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 读不到语料');
  process.exit(2);
}

const samples = [];
let pairN = 0;

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ents = lg.entries || [];

  // 每个 track 的「缩窄被判定无望时的线宽」与「needDist」
  const hopeless = new Map();
  for (const e of ents) {
    if (e && e.s === 'clearanceThinHopeless' && e.v && e.v.line) {
      hopeless.set(String(e.v.line), {
        curW: Number(e.v.curW),
        needDist: Number(e.v.need),
        gain: Number(e.v.gain),
      });
    }
  }
  // 「缩窄成功」的 track：之后线宽就是 6.5，HALF=3.25 合法
  const thinned = new Set();
  for (const e of ents) {
    if (e && e.s === 'trackThinned' && e.v && e.v.line) thinned.add(String(e.v.line));
  }

  for (const e of ents) {
    if (!e || e.s !== 'clearanceCorridorNone' || !e.v) continue;
    const line = String(e.v.line || '');
    const NEED = Number(e.v.need);
    if (!Number.isFinite(NEED)) continue;
    const h = hopeless.get(line);
    if (!h || !Number.isFinite(h.curW) || !Number.isFinite(h.needDist)) continue;
    // 已缩窄的 track 之后 curW=6.5，HALF=3.25 正确 —— 不在本判据范围
    if (thinned.has(line) && h.curW > 6.5) continue;

    const impliedHalf = NEED - h.needDist - 1.0;
    pairN++;
    // 旧 bug 的特征：HALF 落在 OLD_HALF 附近而实际 curW/2 明显更大
    const usedOld = Math.abs(impliedHalf - OLD_HALF) <= EPS;
    const shouldBe = h.curW / 2;
    const isBug = usedOld && Math.abs(shouldBe - OLD_HALF) > 0.5;
    if (isBug) {
      samples.push({
        dir: d, line: line.slice(-8), curW: h.curW, needDist: h.needDist,
        NEED, impliedHalf, shouldBe,
        deficit: Math.round((shouldBe - impliedHalf) * 100) / 100,
      });
    }
  }
}

console.log('');
console.log(`  ③ 语料核对（分母 = ${pairN} 条 track 同时有 thinHopeless + corridorNone）`);

if (!pairN) {
  console.log(`  ${C.yellow}⚠${C.reset}   没有可配对的样本 —— 这条判据当前不构成证据（无样本 ≠ 0 违规）`);
} else {
  console.log(`       按旧 HALF=${OLD_HALF} 算过且实际半宽更大：${samples.length} / ${pairN}`
    + ` = ${((100 * samples.length) / pairN).toFixed(1)}%`);
  if (samples.length) {
    console.log('       样本（前 6 条）：');
    for (const s of samples.slice(0, 6)) {
      console.log(`         ${s.dir.slice(-22)} ${s.line}  curW=${s.curW}`
        + `  NEED=${s.NEED}（用了 HALF=${s.impliedHalf.toFixed(2)}，应为 ${s.shouldBe}）`
        + `  少算 ${s.deficit} mil`);
    }
  }
  // ★ 判据：语料里不许再有「按旧 HALF 算」的记录。
  //   历史产物是旧代码跑的，无法回溯 —— 所以这条只看**修复后**构建的产物。
  //   分界用 pipeline3.js 的 mtime（本次改的正是这个文件）。
  let fixAtMs = null;
  try { fixAtMs = statSync(PIPE).mtimeMs; } catch { /* */ }
  let postN = 0;
  let postBad = 0;
  for (const d of readdirSync(OUT)) {
    if (d.startsWith('_') || d === 'latest') continue;
    const full = join(OUT, d);
    let st;
    try { st = statSync(full); if (!st.isDirectory()) continue; } catch { continue; }
    if (fixAtMs !== null && st.mtimeMs < fixAtMs) continue;
    const lp = join(full, '_log.json');
    if (!existsSync(lp)) continue;
    let lg;
    try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
    const ents = lg.entries || [];
    const hz = new Map();
    for (const e of ents) {
      if (e && e.s === 'clearanceThinHopeless' && e.v && e.v.line) {
        hz.set(String(e.v.line), { curW: Number(e.v.curW), needDist: Number(e.v.need) });
      }
    }
    const th = new Set();
    for (const e of ents) if (e && e.s === 'trackThinned' && e.v && e.v.line) th.add(String(e.v.line));
    for (const e of ents) {
      if (!e || e.s !== 'clearanceCorridorNone' || !e.v) continue;
      const line = String(e.v.line || '');
      const NEED = Number(e.v.need);
      const h = hz.get(line);
      if (!h || !Number.isFinite(NEED) || !Number.isFinite(h.needDist)) continue;
      if (th.has(line) && h.curW > 6.5) continue;
      postN++;
      const implied = NEED - h.needDist - 1.0;
      if (Math.abs(implied - OLD_HALF) <= EPS && Math.abs(h.curW / 2 - OLD_HALF) > 0.5) postBad++;
    }
  }
  console.log('');
  console.log(`       修复后构建的产物（分母 = ${postN} 条配对）：按旧 HALF 算的 ${postBad} 条`);
  if (!postN) {
    console.log(`  ${C.yellow}⚠${C.reset}   修复后还没有构建样本 —— 判据③ 当前不构成证据`);
  } else {
    check('③b 修复后构建的产物里没有「按旧 HALF 算」的走廊',
      postBad === 0,
      postBad === 0 ? `修复后 ${postN} 条配对，0 条按旧值算` : `${postBad}/${postN} 条仍按旧值`);
  }
  // 历史旧账如实报出（是缺陷规模的证据，不是当前状态）
  if (samples.length) {
    console.log(`       ${C.dim}（历史 ${samples.length} 条是旧代码留下的，无法回溯修复；`
      + `分母 ${pairN} 是本判据可见的配对数）${C.reset}`);
  }
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    HALF 是物理量（走线半宽）。把它写死 3.25 就是把 10 mil 的线');
console.log('    当成 6.5 mil 做净距规划 —— 不是阈值松紧，是**算错了**。');
console.log('    偏小的 NEED 让走廊「通过检查」但实际仍违规，这就是假安全的来源。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log('NEED-HALFWIDTH=PASS  NEED 用实际线宽半宽；不可读时单独记账');
process.exit(0);
