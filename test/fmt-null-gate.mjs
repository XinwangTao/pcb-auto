#!/usr/bin/env node
/**
 * 成功分支的闸门读数不许为 null —— 「产物格式」假阴性回归闸门。
 *
 * ── 缺陷（实测，2026-12-08T09:05）────────────────────────────────
 *
 * 重跑 `Crystal_RTC_Clock`（`designs/d11-crystal-rtc.json`），产物是**完美的**：
 *
 * ```
 * _run.json        ok=true   drcLeafCount=0
 * fabcheck         exit=0   blockers=0
 * Gerber.zip       39197 B，14 个文件 / 8 个必需层齐全
 * BOM.xlsx / PnP.csv / Netlist.json / TestPoints.xlsx / Board.pdf / Board.step 全在
 * ```
 *
 * 但 `run-all` 报：
 *
 * ```
 * 终判不通过：产物格式有硬伤或未检查
 * 退出码 2 = 没能测量（这些闸门没有读数：产物格式）
 * ```
 *
 * `_gates.independent.json` 六个闸门五个 `true`，只有：
 * ```json
 * "artifactsFormat": null
 * ```
 *
 * ── 根因（代码级）────────────────────────────────────────────────
 *
 * ```
 * L1247  if ($envList.Count -gt 0) {              ← 失败分支
 * L1347    $script:LastFmtBad = $false            ← 唯一初始化点
 * L1349    fix-artifacts.js（失败分支内的调用）
 *        }
 * L1367  Log '流水线自述通过，开始独立校验'          ← 成功分支起点
 * L1370  $fmtBad = $script:LastFmtBad             ← 读到 $null
 * ```
 *
 * ⇒ 成功分支从未初始化 `$script:LastFmtBad` ⇒ `$fmtBad = $null`
 *   ⇒ `$bestFmtBad = $null` ⇒ `$gFmt = $null` ⇒ 三态判成「没能测量」⇒ **exit 2**。
 *
 * 这是「读不到输入却报通过」的**镜像缺陷**：读得到输入（产物完好）却报「没读到」，
 * 后果是一个通过的构建被判成「没能测量」。
 *
 * ── 判据 ─────────────────────────────────────────────────────────
 *
 *   ① 成功分支（「流水线自述通过，开始独立校验」之后）**必须先初始化**
 *      `$script:LastFmtBad`，且初始化在读取点 `$fmtBad = $script:LastFmtBad` 之前
 *   ② 初始化与读取点之间**必须真的调用** `fix-artifacts.js`
 *      —— 只写 `= $false` 而不调用，就是**永真判据**（仓库硬规矩：永真的判据不是判据）
 *   ③ 扫描必须**剔掉注释行**：注释里的示例代码会冒充代码
 *      （`test/drill-semantics.mjs` 判据① 踩过同一个坑）
 *   ④ 真语料核对：`_gates.independent.json` 里 `artifactsFormat` 不许是 `null`
 *      （历史产物豁免，只报不判红）
 *
 * ── 退出码 ───────────────────────────────────────────────────────
 *   0 通过 / 1 发现违反 / 2 环境问题（缺 run-all.ps1）
 *
 * 用法: node test/fmt-null-gate.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_FNG_ROOT || join(HERE, '..'));
const SCRIPT = join(ROOT, 'run-all.ps1');

if (!existsSync(SCRIPT)) {
  console.error('环境问题：缺 run-all.ps1 —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

const text = readFileSync(SCRIPT, 'utf8');
const rawLines = text.split('\n');

// ── ③ 剔注释 ────────────────────────────────────────────────────────
// 注释里的示例代码会冒充代码。run-all.ps1 的注释里有
//   `#   成功分支直接读 L1370 \`$fmtBad = $script:LastFmtBad\` ⇒ 拿到 $null`
// 不剔就会把 readLine 钉在示例那一行上。
const live = [];
{
  let inBlock = false;
  for (const l of rawLines) {
    const t = l.trim();
    if (inBlock) { if (t.includes('#>')) inBlock = false; live.push(''); continue; }
    if (t.startsWith('<#')) { inBlock = true; live.push(''); continue; }
    if (t.startsWith('#')) { live.push(''); continue; }
    live.push(l.replace(/#.*$/, ''));
  }
}

console.log('成功分支的闸门读数不许为 null —— 「产物格式」假阴性回归闸门');
console.log('='.repeat(90));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log('');

// ── 定位成功分支起点 ────────────────────────────────────────────────
const OK_MARK = '流水线自述通过，开始独立校验';
let okIdx = -1;
for (let i = 0; i < live.length; i++) {
  if (live[i].includes(OK_MARK)) { okIdx = i; break; }
}
check('① 能定位成功分支起点（「流水线自述通过，开始独立校验」）',
  okIdx >= 0,
  okIdx >= 0 ? `L${okIdx + 1}` : '找不到这个标记 —— 脚本结构变了，本闸门失效');

if (okIdx < 0) {
  console.error('✗ 定位不到成功分支 —— 没测成，不是通过');
  process.exit(2);
}

// ── 定位读取点（剔注释后）──────────────────────────────────────────
let readIdx = -1;
for (let i = okIdx; i < live.length; i++) {
  if (/^\s*\$fmtBad\s*=\s*\$script:LastFmtBad/.test(live[i])) { readIdx = i; break; }
}
check('①b 能定位读取点 `$fmtBad = $script:LastFmtBad`（剔注释后）',
  readIdx >= 0,
  readIdx >= 0 ? `L${readIdx + 1}` : '剔注释后仍找不到 —— 要么删了赋值，要么挪了位置');

if (readIdx < 0) {
  console.error('✗ 定位不到读取点 —— 没测成，不是通过');
  process.exit(2);
}

// ── ① 读取点之前必须初始化 ─────────────────────────────────────────
let initIdx = -1;
for (let i = okIdx; i < readIdx; i++) {
  if (/LastFmtBad\s*=\s*\$false/.test(live[i])) { initIdx = i; break; }
}
check('① 成功分支在读取点之前初始化 `$script:LastFmtBad = $false`',
  initIdx >= 0,
  initIdx >= 0
    ? `初始化 L${initIdx + 1} < 读取点 L${readIdx + 1}`
    : `读取点 L${readIdx + 1} 之前没有初始化 —— 会读到 $null ⇒ artifactsFormat=null ⇒ exit 2`);

// ── ② 初始化与读取点之间必须真的调用 fix-artifacts ─────────────────
let callIdx = -1;
for (let i = okIdx; i < readIdx; i++) {
  if (live[i].includes('fix-artifacts.js') && live[i].includes('nodeVerify')) { callIdx = i; break; }
}
check('② 初始化与读取点之间必须真的调用 fix-artifacts.js（防永真判据）',
  callIdx >= 0,
  callIdx >= 0
    ? `调用 L${callIdx + 1}`
    : '只初始化不调用 ⇒ artifactsFormat 恒为 true，那是永真判据，不是判据');

// ── ③ 注释剔除确实改变了结果（否则说明这段扫描是空的）─────────────
// 如果剔注释前后定位到同一个 readIdx，说明注释里没有冒充的代码 —— 无害。
// 但如果**不剔注释**会定位到更早的位置，说明剔除是必要的，要把它写进报告。
let readIdxNoStrip = -1;
for (let i = okIdx; i < rawLines.length; i++) {
  if (/\$fmtBad\s*=\s*\$script:LastFmtBad/.test(rawLines[i])) { readIdxNoStrip = i; break; }
}
const stripMattered = readIdxNoStrip >= 0 && readIdxNoStrip < readIdx;
console.log(`  ${stripMattered ? C.yellow + '⚠' + C.reset : C.green + 'ok' + C.reset}   `
  + `③ 注释剔除${stripMattered ? '必要' : '无影响'}`
  + `（不剔注释会定位到 L${readIdxNoStrip + 1}，剔后 L${readIdx + 1}）`
  + C.dim + `  ← 注释里的示例代码会冒充代码` + C.reset);
// ③ 的自检目标不是「剔除前后一致」，而是「剔除后的位置确实落在真代码上」。
// `stripMattered = true` 说明注释里**确实有**冒充代码 —— 那是剔除必要的证明，
// 是这条闸门正确性的证据，**不该判红**。
// 真正该红的是：剔完注释仍定位到注释行（说明剔除逻辑坏了）。
const readLineText = live[readIdx] || '';
check('③ 剔注释后定位到的读取点必须落在真代码上（不是注释行）',
  !readLineText.trim().startsWith('#') && readLineText.trim() !== '',
  stripMattered
    ? `不剔注释会误定位到 L${readIdxNoStrip + 1}，剔后 L${readIdx + 1}（注释里有示例代码，剔除必要）`
    : `剔与不剔都定位到 L${readIdx + 1}（该处注释无冒充代码）`);

// ── ④ 真语料核对：artifactsFormat 不许是 null（历史豁免）───────────
const OUTD = join(ROOT, 'out');
let evCount = 0;
let evNull = 0;
const evNullDirs = [];
// ★ 分界必须锚在**缺陷所在的文件**上 —— 本缺陷在 run-all.ps1，不在 pipeline3.js。
//   我最初用 pipeline3.js 的 mtime，于是把「修复前构建的产物」判成了「修复后的违反」，
//   闸门永久红。分界锚错文件，比没有分界更糟。
let PIPEM = null;
try { PIPEM = statSync(SCRIPT).mtimeMs; } catch { /* */ }

if (existsSync(OUTD)) {
  for (const d of readdirSync(OUTD)) {
    if (d.startsWith('_') || d === 'latest') continue;
    const full = join(OUTD, d);
    let st;
    try { st = statSync(full); if (!st.isDirectory()) continue; } catch { continue; }
    const ep = join(full, '_gates.independent.json');
    if (!existsSync(ep)) continue;
    let ev;
    try { ev = JSON.parse(readFileSync(ep, 'utf8')); } catch { continue; }
    const g = ev && ev.gates;
    if (!g || !('artifactsFormat' in g)) continue;
    evCount++;
    if (g.artifactsFormat === null) {
      evNull++;
      const isOld = PIPEM !== null && st.mtimeMs < PIPEM;
      evNullDirs.push({ dir: d, isOld });
    }
  }
}

if (evCount === 0) {
  console.log(`  ${C.yellow}⚠${C.reset}   ④ 没有任何产物带 _gates.independent.json —— 这条判据没有样本`);
} else {
  const nullNew = evNullDirs.filter((x) => !x.isOld);
  const nullOld = evNullDirs.filter((x) => x.isOld);
  console.log('');
  console.log(`  ④ 真语料核对（分母 ${evCount} 个带 _gates.independent.json 的产物）`);
  console.log(`       artifactsFormat = null: ${evNull} = ${((100 * evNull) / evCount).toFixed(1)}%`
    + `（当前代码构建的 ${nullNew.length} 个 / 历史 ${nullOld.length} 个）`);
  for (const x of nullNew.slice(0, 6)) {
    console.log(`       ${C.red}✗${C.reset} [run-all.ps1 修改后构建] ${x.dir}`);
  }
  if (nullOld.length) {
    console.log(`       ${C.dim}${nullOld.length} 个是 run-all.ps1 修改前构建的 —— 缺陷的历史证据，已豁免${C.reset}`);
  }
  check('④ run-all.ps1 修改后构建的产物里 artifactsFormat 不许是 null',
    nullNew.length === 0,
    nullNew.length === 0
      ? `修改后构建的 ${evCount - evNull} 个全部有读数；修改前的 ${nullOld.length} 个已豁免`
      : `${nullNew.length} 个修改后构建的产物 artifactsFormat 仍是 null`);
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    exit 2 的语义是「没能测量」，人会去查环境；');
console.log('    而真相可能是产物好得很、只是成功分支没初始化那个变量。');
console.log('    「读不到输入却报通过」和「读得到输入却报没读到」是同一类错误的两个方向：');
console.log('    都让读数与事实脱钩。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`FMT-NULL-GATE=PASS  成功分支在读取点前初始化并真调用 fix-artifacts`
  + `（L${initIdx + 1} 初始化 / L${callIdx + 1} 调用 / L${readIdx + 1} 读取）；`
  + `真语料 ${evCount} 个产物里 artifactsFormat=null 共 ${evNull} 个`
  + (evCount ? '' : '（无样本）'));
process.exit(0);
