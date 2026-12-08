#!/usr/bin/env node
/**
 * 产物规范化顺序闸门 —— 「规范化」必须发生在「失败就 continue」之前。
 *
 * ── 缺陷（实测证实，不是推断）──────────────────────────────────────
 *
 * `run-all.ps1` 原来把 `fix-artifacts.js`（产物格式规范化）的调用放在
 * 「流水线自述通过，开始独立校验」之后，而**失败分支在它之前就 `continue` 了**。
 *
 * 于是：**任何 ok=false 的尝试，其产物从未被规范化** ——
 * 交付出去的 `PnP.csv` 还是 EDA 原版：UTF-16LE + TAB 分隔 + 坐标带 `mm` 后缀。
 * 贴片机按逗号解析只读到 1 列；ERP 普遍只吃 UTF-8。
 *
 * 实测（分母 = 有 `_run.json` + `PnP.csv` 的 269 个产物，2026-12-08T06:4x）：
 *
 * | 流水线自述 | 样本 | 原始格式（UTF-16 / TAB / 带 mm） | 比例 |
 * |---|---|---|---|
 * | **ok=false** | 99 | **97** | **98.0%** |
 * | ok=true | 170 | 13 | 7.6% |
 *
 * **98.0% vs 7.6%** —— 差异不是抽样噪声，是控制流决定的。
 *
 * ── 为什么这不是「反正失败了不该下单，无所谓」──────────────────────
 *
 * 1. **fabcheck 的警告被污染**：失败轮次的 `pnp.sep` / `pnp.encoding` 其实是
 *    「规范化没跑」，不是「产物真有缺陷」。混在一起会让人去修错的地方。
 * 2. **失败轮次的产物是唯一可得的诊断证据**：Mic_V3 至今每轮 ok=false，
 *    要诊断它就必须看得懂它的产物。
 * 3. **「能不能下单」的判定必须基于最终交付格式**。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *
 *   ① 静态：`fix-artifacts.js` 的调用必须出现在「自述失败 ⇒ continue」**之前**
 *      （用行号比较：规范化行号 < 失败分支 continue 行号）
 *   ② 静态：那段代码必须能被失败分支到达（不在任何「自述通过」的 Log 之后）
 *   ③ 历史：按 `_run.json.ok` 分组统计原始格式率；若 `ok=false` 组显著高于
 *      `ok=true` 组 ⇒ exit 1（说明顺序仍然是错的，或修复没生效）
 *   ④ 报出两组的比例与分母（这是本仓库的数字纪律）
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 通过 / 1 发现违反 / 2 环境问题或没有样本
 *
 * 用法: node test/artifact-normalize-order.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_ANO_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');
const RUNALL = join(ROOT, 'run-all.ps1');

// 修复落地时刻：用 `run-all.ps1` 的 mtime 作为分界。
// 改文件必然更新 mtime，所以「产物目录 mtime 晚于它」= 用修复后代码构建的。
//
// 为什么不能靠产物里的版本记录：`_pipeline_rev.txt` 只记 pipeline3.js，
// 不记 run-all.ps1。而本次修的正是 run-all.ps1 的控制流。
const FIX_AT_MS = (() => {
  try { return statSync(RUNALL).mtimeMs; } catch { return null; }
})();

if (!existsSync(RUNALL)) {
  console.error('环境问题：缺 run-all.ps1 —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

const lines = readFileSync(RUNALL, 'utf8').split(/\r?\n/);

console.log('产物规范化顺序闸门 —— 规范化必须在「失败就 continue」之前');
console.log('='.repeat(88));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  run-all.ps1：${lines.length} 行`);
console.log('');

// ── ① 定位三个关键行号 ─────────────────────────────────────────────
// a) 对 $OutDir 调 fix-artifacts 的行
// b) 「流水线自述通过，开始独立校验」那行（成功分支入口）
// c) 失败分支的 continue
let fixLine = null, successEntry = null, failContinue = null;

for (let i = 0; i < lines.length; i++) {
  const ln = lines[i];
  if (fixLine === null && /fix-artifacts\.js/.test(ln)
    && /\$OutDir/.test(ln) && !ln.trim().startsWith('#')) {
    fixLine = i + 1;
  }
  if (successEntry === null && /流水线自述通过，开始独立校验/.test(ln)) {
    successEntry = i + 1;
  }
}

// 失败分支的 continue：在「下单资格（诊断用）」块之后、successEntry 之前的第一个裸 continue
if (successEntry) {
  for (let i = successEntry - 2; i >= 0; i--) {
    if (/^\s*continue\s*$/.test(lines[i])) { failContinue = i + 1; break; }
  }
}

check('① 能定位到 fix-artifacts 调用、成功分支入口、失败分支 continue 三处',
  fixLine !== null && successEntry !== null && failContinue !== null,
  `fix-artifacts@${fixLine ?? '?'}  successEntry@${successEntry ?? '?'}  failContinue@${failContinue ?? '?'}`);

if (fixLine === null || successEntry === null || failContinue === null) {
  console.error('✗ 无法定位关键位置 —— 解析器失效，不是通过');
  process.exit(2);
}

// ── ② 规范化必须早于失败分支的 continue ────────────────────────────
check('② 产物规范化发生在「自述失败 ⇒ continue」之前',
  fixLine < failContinue,
  fixLine < failContinue
    ? `规范化 L${fixLine} < continue L${failContinue}`
    : `规范化 L${fixLine} 在 continue L${failContinue} **之后** —— 失败轮次永远到不了`);

// ── ③ 成功分支必须有自己的规范化读数 ────────────────────────────────
//
// 【口径变更 2026-12-08】原判据是「成功分支不重复调用，改读上一次结果」，
// 理由写着「跑两遍无害（幂等），但会掩盖逻辑」。
// **这个前提被实测证伪了**：
//   `$script:LastFmtBad` 的唯一初始化点在**失败分支内**（run-all.ps1 L1347），
//   成功分支（L1367 起）走到 L1370 读它时，若首次尝试即成功，它从未被初始化
//   ⇒ $fmtBad = $null ⇒ $bestFmtBad = $null ⇒ artifactsFormat = null
//   ⇒ 三态判成「没能测量」⇒ **exit 2**。
// 实测（09:05，Crystal_RTC_Clock）：产物完美（ok=true / leaf=0 / fabcheck exit=0 /
// 14 个 Gerber 文件 8 层齐全），却报「产物格式有硬伤或未检查」+「退出码 2」。
// 修复后（09:18 重跑）：exitCode=0、六道闸门全 true、fabcheck exit=0、0 阻断 0 警告。
//
// ⇒ 「跑两遍无害」这句话错了：不跑那一遍，成功分支就没有自己的读数。
//   新判据比原来**更严**：原来无法区分「不调用」与「调用了但不看结果」，
//   现在两者都要红。
let dupAfter = null;
for (let i = successEntry; i < Math.min(lines.length, successEntry + 160); i++) {
  if (/fix-artifacts\.js/.test(lines[i]) && /\$OutDir/.test(lines[i])
    && !lines[i].trim().startsWith('#')) { dupAfter = i + 1; break; }
}

// ③b：那次调用之后必须有一条读退出码并写 $script:LastFmtBad 的分支
let readsExit = false;
if (dupAfter !== null) {
  for (let i = dupAfter; i < Math.min(lines.length, dupAfter + 40); i++) {
    const t = lines[i];
    if (t.trim().startsWith('#')) continue;
    if (/LastFmtBad\s*=\s*\$true/.test(t) && /fxCode/.test(lines.slice(dupAfter - 1, i + 1).join('\n'))) {
      readsExit = true;
      break;
    }
  }
}

check('③a 成功分支必须**自己**调用一次 fix-artifacts（不许靠继承失败分支的 null）',
  dupAfter !== null,
  dupAfter !== null
    ? `成功分支 L${dupAfter} 调用了（这才是它自己的读数）`
    : '成功分支没有调用 ⇒ 读到失败分支残留的 $null ⇒ artifactsFormat=null ⇒ exit 2');

check('③b 那次调用必须读退出码并影响 $fmtBad（不许假调用）',
  readsExit,
  readsExit ? '读退出码并置 $script:LastFmtBad' : '调用了但不看退出码 —— 假调用，等于没测');

// ── ④ 历史语料的实测落差 ───────────────────────────────────────────
if (!existsSync(OUT)) {
  console.error('环境问题：缺 out/ —— 读不到历史产物');
  process.exit(2);
}

let okN = 0, okRaw = 0, failN = 0, failRaw = 0;
// 新语料（修复后构建）单独统计 —— 这是判据该管的那部分
let newN = 0, newRaw = 0;
const newSamples = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  let dirStat;
  try { dirStat = statSync(full); if (!dirStat.isDirectory()) continue; } catch { continue; }
  const isPostFix = FIX_AT_MS !== null && dirStat.mtimeMs >= FIX_AT_MS;
  const rp = join(full, '_run.json');
  const pp = join(full, 'PnP.csv');
  if (!existsSync(rp) || !existsSync(pp)) continue;
  let run, buf;
  try {
    run = JSON.parse(readFileSync(rp, 'utf8'));
    buf = readFileSync(pp);
  } catch { continue; }
  if (buf.length < 4) continue;

  const utf16 = buf[0] === 0xFF && buf[1] === 0xFE;
  const txt = utf16 ? buf.slice(2).toString('utf16le') : buf.toString('utf8');
  const line1 = txt.split(/\r?\n/)[1] || '';
  const tabs = line1.split('\t').length - 1;
  const commas = line1.split(',').length - 1;
  const hasUnit = /\d+\.\d+mm/.test(line1);
  const isRaw = utf16 || tabs > commas || hasUnit;

  if (run.ok === true) { okN++; if (isRaw) okRaw++; } else { failN++; if (isRaw) failRaw++; }
  if (isPostFix) {
    newN++;
    if (isRaw) { newRaw++; if (newSamples.length < 8) newSamples.push(d); }
  }
}

const total = okN + failN;
if (!total) {
  console.error('✗ 0 个带 PnP.csv 的产物 —— 没测成，不是通过');
  process.exit(2);
}

const okPct = okN ? (100 * okRaw) / okN : 0;
const failPct = failN ? (100 * failRaw) / failN : 0;
const gap = failPct - okPct;

console.log('');
console.log(`  ④ 全量语料（分母 = ${total} 个有 _run.json + PnP.csv 的产物）`);
console.log(`       ok=true : ${okN} 个，原始格式 ${okRaw} = ${okPct.toFixed(1)}%`);
console.log(`       ok=false: ${failN} 个，原始格式 ${failRaw} = ${failPct.toFixed(1)}%`);
console.log(`       落差 ${gap.toFixed(1)} 个百分点 —— **这是缺陷规模的证据，不是当前状态**`);
console.log('');
console.log(`  ④b 修复后构建的产物（分母 = ${newN} 个，分界 = run-all.ps1 的 mtime）`);
console.log(`       原始格式 ${newRaw} 个 = ${(newN ? (100 * newRaw) / newN : 0).toFixed(1)}%`);
if (newSamples.length) {
  console.log(`       违规样本：${newSamples.map((d) => d.slice(-24)).join(', ')}`);
}
console.log('');

// ★ 判据只店在「修复后构建的产物」上。
//   历史 97 个原始格式产物是缺陷的证据（且 out/ 被 git 追踪，不能改写），
//   让它们把闸门永久判红，等于制造一个「永远红」的闸门 —— 那只会教人忽略它。
if (!newN) {
  console.log(`  ${C.yellow}⚠${C.reset}   ④b 修复后还没有构建样本`
    + `  ${C.yellow}—— 这条判据当前不构成证据（无样本 ≠ 0 违规）${C.reset}`);
} else {
  check('④b 修复后构建的产物必须全部规范化',
    newRaw === 0,
    newRaw === 0
      ? `修复后 ${newN} 个产物，0 个原始格式`
      : `${newRaw}/${newN} 个仍是原始格式`);
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    一个 ok=false 的轮次也会把产物交出去。若它的 PnP/BOM 是 EDA 原版');
console.log('    （UTF-16LE + TAB + "21.935mm"），贴片机按逗号解析只读到 1 列，');
console.log('    ERP 只吃 UTF-8 —— 那不是「设计不对」，是「拿去生产会直接失败」。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`ARTIFACT-NORMALIZE-ORDER=PASS  规范化在失败分支之前；`
  + `修复后 ${newN} 个产物 0 个原始格式；`
  + `历史落差 ${gap.toFixed(1)} 个百分点是已记录的证据`);
process.exit(0);
