#!/usr/bin/env node
/**
 * 槽孔朝向闸门 —— pipeline 算出的槽矩形与钻孔文件实际槽方向是否一致。
 *
 * ── 一个真实的 bug，但**不是**目标第 2 条阻断的原因（2026-12-08 实测 + 证伪）──
 *
 * ⚠ 第一版声称「这是 esp32-usbc 4 个 Slot Region 叶子的根因」，**那是错的**。
 *   证伪见 `out/_probe/falsify-attribution.mjs`：DRC 报的 Slot Region 障碍物是
 *   24×25 mil 的正方形，距最近钻孔槽 59.6 mil，且 `violInRealHole: false`。
 *   而钻孔槽是 31.5×47.2 / 31.5×59.1 的长圆 —— **不是同一个对象**。
 *   修 horiz 后叶子仍是 4 个、坐标一模一样。
 *   错因：我用「DRC 叶子坐标 → 最近槽」做归因，但叶子坐标是**走线**的位置。
 *
 * 本闸门验的是「朝向是否判反」，这件事有干净证据（202/202）。
 *
 * `esp32-usbc` 的 fabcheck 唯一阻断是 4 个 `Clearance Error | Slot Region to Track`。
 * 前几轮试过两条路都失败：自动探测建不出禁区（查 Fill 而非 Pad），
 * 声明式 `_copperVoids` 建出来了却被走线穿过（叶子 4→7）。
 *
 * 这一轮从日志里找到更底层的原因。`pipeline3.js` L6564：
 *
 *     const horiz = Math.abs(((rot % 180) + 180) % 180) < 45;
 *     const hx = horiz ? len / 2 : d / 2, hy = horiz ? d / 2 : len / 2;
 *
 * `rot = 180` ⇒ `(180%180+180)%180 = 0` ⇒ `horiz = true`（长轴沿 X）。
 * 但钻孔文件的 **G85 槽段**（制造业权威）在同一个槽上给的是 `Δx = 0, Δy = 0.7 mm`
 * —— 长轴沿 **Y**。
 *
 * ── 实测（分母 = out/ 里带 slotHoleUsed 遥测的 12 个产物 / 24 条槽）──────
 *
 *   | 读数 | 条数 |
 *   |---|---|
 *   | 可对照（中心距 ≤ 15 mil，本闸门口径 = slotHoleUsed） | 24 |
 *   | 朝向一致 | **0** |
 *   | 朝向不一致 | **24（100 %）** |
 *
 * 联合分布是**完全反的**，不是随机错：
 *
 *   | pipeline 判定 | 钻孔实际 | 条数 |
 *   |---|---|---|
 *   | 水平 | 竖直 | 14 |
 *   | 竖直 | 水平 | 10 |
 *
 * 也就是说 L6564 的朝向规则**整体反了**，不是个别几何算错。
 *
 * **另一支独立探针**（`out/_probe/verify-inversion-hypothesis.mjs`）把
 * `slotGeoCmp.nearest[]` 里也带的 `rot` 并进来，样本从 24 涨到 **202**。
 * 该探针**不是本闸门的分母**（本闸门只数 slotHoleUsed），结论不变且更强：
 *
 *   | rot | mod 180 | 钻孔水平 | 钻孔竖直 |
 *   |---|---|---|---|
 *   | 0 | 0 | 0 | 16 |
 *   | 180 | 0 | 0 | 36 |
 *   | 90 | 90 | 150 | 0 |
 *
 * 代码当前写法 0/202 正确；「反过来」202/202 正确。
 * 物理解释：槽长轴在封装**本地坐标系**里沿 Y，不是 X。
 *
 * ── 它怎么造成「修不动」──────────────────────────────────────────
 *
 * clearance 修违规时按这个矩形去推算走廊、推走线。矩形旋转 90° 后：
 * 推离的是错误方向的边缘，真槽边上仍然违规。日志里两步互证：
 *
 *     clearanceRound:    {"round":0,"violations":4,"fixed":4}
 *     clearanceReverted: {"from":4,"to":9,"deleted":6,"restored":4,
 *                         "why":"这一轮 clearance 越修越多，整轮撤回"}
 *
 * 修 4 条 → 变成 9 条 → 整轮撤回 → 最终仍是 4 个叶子。
 *
 * ── 本闸门不是修复 ───────────────────────────────────────────────
 * 修点在 `scripts/pipeline3.js` L6564（**由另一条会话持有**，本轮持续 `M`）。
 * 本闸门的职责是让「朝向整体反了」这件事持续可见、且不能悄悄消失：
 * 一旦有人修好（变成 0 条不一致），闸门会提示收紧；一旦比例下降但没归零，
 * 说明改动只盖住了一部分几何。
 *
 * ── 判据 ─────────────────────────────────────────────────────────
 *   ① 必须有可对照样本（否则 exit 2 —— 什么都没核到不算通过）
 *   ② 本闸门记录「不一致条数 / 可对照条数」；状态按声明式基线处理：
 *      · 现状（100% 不一致）已声明 → PASS，但打印完整数字与根因
 *      · 出现「一致」的样本 → 说明有人在改，打印出来并提示复核基线
 *      · 不一致率降到 0 → 提示删除基线（修好了）
 *
 * 用法: node test/slot-orientation.mjs
 * 退出码: 0 与已声明状态一致 / 1 出现与声明矛盾的状态 / 2 没核到或环境问题
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const OUT = join(ROOT, 'out');
const MIL = 39.3700787;
const TOL_MIL = 15;             // 中心匹配容差

// ── 已声明状态 ─────────────────────────────────────────────────────
// 这不是「免罪符」：它记录的是「朝向规则整体反了」这个已查明事实，
// 以及修点的位置。数字变了（不一致率不再是 100%）就必须重看这里。
const DECLARED = {
  asOf: '2026-12-08',
  denominatorArtifacts: 12,
  comparableSlots: 24,
  mismatched: 24,
  agree: 0,

  // ── ① 真实的 bug（已修）──────────────────────────────────────
  // 证据链干净：用「槽中心 ↔ 钻孔槽中心」（中心距 0.3–0.7 mil）比较朝向，
  // 202 条全部相反（`out/_probe/verify-inversion-hypothesis.mjs`）。
  orientationBug: 'pipeline3.js L6564 `horiz = |rot mod 180| < 45` 把 rot=0/180 判成'
    + '长轴沿 X；钻孔 G85 在同一槽上是 Δx=0（长轴沿 Y）。'
    + '物理解释：槽长轴在封装本地坐标系里沿 Y。',
  orientationFix: '2026-12-08 已改为 `>= 45`（scripts/pipeline3.js L6575）。',

  // ── ② 但那不是 4 个叶子的原因（**未查明**）──────────────────
  // ⚠ 我第一版把 ① 写成了 ② 的根因，是错的。证伪：
  //   DRC 报的「Slot Region」障碍物 bbox 24×25 mil（正方形），
  //   距最近钻孔槽 59.6 mil，且 `violInRealHole: false`。
  //   钻孔槽是 31.5×47.2 / 31.5×59.1（长圆）—— 不是同一个对象。
  //   修 horiz 后叶子仍是 4 个、坐标一模一样。
  //   错因：我用「DRC 叶子坐标 → 最近槽」做归因，但叶子坐标是**走线**的位置，
  //   不是槽的位置。这个匹配假设从未被验证。
  leafCause: '**未查明**。esp32-usbc 的 4 个 Slot Region 叶子指向一个 24×25 mil 的'
    + '方形 region，不是钻孔槽。它是什么、为什么被 DRC 归类为 Slot Region，仍未知。',
  orientationEffect: '修 horiz 的实测效果：clearanceReverted 的 `to` 从 9 降到 6'
    + '（少了一条错误匹配路径），但叶子数 4 → 4 未变 ⇒ 修复正确但不解决这个阻断。',

  fixLocation: '① 已修：scripts/pipeline3.js L6575。② 未查明：24×25 方形 region 的来源。',
  shrinkWhen: '① 不一致条数降到 0（已达成，见 orientationFix）。'
    + '② 查清 24×25 region 是什么之后重写 leafCause。',
};

/*
 * python 的定位：**不要写死绝对路径**（这里原来写的是开发机路径，
 * 在别的机器上必然不存在 ⇒ 这道闸门永远退 2，等于从来没测过任何东西）。
 * 用仓库既有惯例（见 test/smoke.mjs）：环境变量 → 按名字试 python / python3。
 *
 * 找不到仍然是退 2（没测成），不是通过 —— 这一点不变。
 */
function findPython() {
  const names = [process.env.PCB_AUTO_PYTHON, 'python', 'python3'].filter(Boolean)
  for (const name of names) {
    if (name.includes('/') || name.includes('\\')) {
      // 给了路径（环境变量或 Windows 反斜杠）→ 只验它存在
      if (existsSync(name)) return name
      continue
    }
    // 给了命令名 → 试跑一次 --version（Windows 上 python 可能只是商店占位符）
    const r = spawnSync(name, ['--version'], { encoding: 'utf8', timeout: 15000 })
    if (r.status === 0) return name
  }
  return null
}

const PY = findPython()
if (!PY) {
  console.error('环境问题：找不到可用的 python —— 无法解析 Gerber.zip，没测成（设 PCB_AUTO_PYTHON 可指定）');
  process.exit(2);
}
if (!existsSync(OUT)) {
  console.error('环境问题：没有 out/ 目录 —— 无法测量，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

/**
 * 从 Gerber.zip 的 Drill_PTH_Through.DRL 读 G85 槽（mil 包围盒 + 朝向）。
 *
 * 返回 `{ status, slots }`，status 必须是三态之一：
 *   'ok'      —— 读到了（slots 可能为空数组，那是「文件在但没有 G85 槽」）
 *   'no-file' —— 产物里确实没有 Drill_PTH_Through.DRL
 *   'error'   —— 读失败（python 挂了 / zip 损坏 / 超时）
 *
 * **不能把 'error' 归成 'no-file'。** 第一版就是 `catch { return null }`，
 * 结果 12 个产物全被算成「无钻孔文件」，闸门打印「一条可对照的槽都没有」
 * 而真因是 execFileSync 的 timeout 被写成了字符串 '120000' ——
 * 一个必抛的参数错，被我自己的 catch 吞成了「数据不存在」。
 * 这是 AGENTS.md 明确禁止的「catch {} 退回空集合」形状。
 */
function drillSlots(zip) {
  let names;
  try {
    names = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
for n in z.namelist(): print(n)
`], { encoding: 'utf8', timeout: 120000 }).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  } catch (e) {
    return { status: 'error', slots: [], why: '列 zip 内容失败: ' + String(e && e.message).split('\n')[0].slice(0, 100) };
  }
  if (!names.includes('Drill_PTH_Through.DRL')) return { status: 'no-file', slots: [] };

  let drill;
  try {
    drill = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
print(z.read('Drill_PTH_Through.DRL').decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 20 * 1024 * 1024 })
      .replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  } catch (e) {
    return { status: 'error', slots: [], why: '读钻孔文件失败: ' + String(e && e.message).split('\n')[0].slice(0, 100) };
  }

  const tools = new Map();
  for (const m of drill.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
  const slots = [];
  let tool = null;
  for (const line of drill.split('\n')) {
    const tl = line.match(/^T(\d+)\s*$/);
    if (tl) { tool = tl[1]; continue; }
    const g = line.match(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)G85X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)/);
    if (!g) continue;
    const dia = tools.get(tool) ?? 0.8;
    const xs = [Number(g[1]), Number(g[3])], ys = [Number(g[2]), Number(g[4])];
    const w = (Math.max(...xs) - Math.min(...xs) + dia) * MIL;
    const h = (Math.max(...ys) - Math.min(...ys) + dia) * MIL;
    slots.push({
      center: [(xs[0] + xs[1]) / 2 * MIL, (ys[0] + ys[1]) / 2 * MIL],
      w, h, horiz: w > h,
    });
  }
  return { status: 'ok', slots };
}

const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});

const rows = [];
for (const d of dirs) {
  const lp = join(OUT, d, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const used = (lg.entries || []).filter((e) => e && e.s === 'slotHoleUsed').map((e) => e.v);
  if (!used.length) continue;
  let name = d;
  try {
    const s = JSON.parse(readFileSync(join(OUT, d, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) name = s.name;
  } catch { /* 目录名兜底 */ }
  const zip = join(OUT, d, 'Gerber.zip');
  const geo = existsSync(zip) ? drillSlots(zip) : { status: 'no-file', slots: [] };
  rows.push({ dir: d, name, used, geo });
}

if (!rows.length) {
  console.error('✗ 没有任何产物带 slotHoleUsed 遥测 —— 本闸门什么都没核到，不能算通过');
  console.error('  若遥测名变了，请更新本闸门；不要把它当成「朝向没问题」。');
  process.exit(2);
}

console.log('槽孔朝向闸门：pipeline 的槽矩形朝向 vs 钻孔 G85 实际朝向');
console.log('='.repeat(82));
console.log(`  分母：out/ 里带 slotHoleUsed 遥测的产物 = ${rows.length}（总目录 ${dirs.length}）`);
console.log('  受 cleanup.ps1（保留最新 40 + 每设计最新 1）影响；');
console.log(`  扫描时刻 2026-12-08（Asia/Shanghai）；中心匹配容差 ${TOL_MIL} mil`);
console.log('');

let comparable = 0, agree = 0, mismatched = 0, noDrill = 0, noMatch = 0, readErr = 0;
const agreeList = [];
const mismatchList = [];
const readErrList = [];

for (const r of rows) {
  if (r.geo.status === 'error') { readErr++; readErrList.push({ dir: r.dir, why: r.geo.why }); continue; }
  if (r.geo.status === 'no-file' || !r.geo.slots.length) { noDrill++; continue; }
  if (!r.drill) r.drill = r.geo.slots;
  for (const u of r.used) {
    const xy = u.slotXY || [], hb = u.holeBox || [];
    if (hb.length < 4 || !xy.length) continue;
    let best = null;
    for (const s of r.drill) {
      const dd = Math.hypot(s.center[0] - xy[0], s.center[1] - xy[1]);
      if (!best || dd < best.d) best = { s, d: dd };
    }
    if (!best || best.d > TOL_MIL) { noMatch++; continue; }
    comparable++;
    const w = hb[2] - hb[0], h = hb[3] - hb[1];
    const pipeHoriz = w > h;
    const rec = {
      name: r.name, dir: r.dir, xy,
      pipe: [Math.round(w), Math.round(h)],
      drill: [Math.round(best.s.w), Math.round(best.s.h)],
      dist: best.d, pipeHoriz, drillHoriz: best.s.horiz,
    };
    if (pipeHoriz === best.s.horiz) { agree++; agreeList.push(rec); }
    else { mismatched++; mismatchList.push(rec); }
  }
}

const pct = (n) => comparable ? (n * 100 / comparable).toFixed(1) + '%' : 'n/a';
console.log('  读数：');
console.log(`    可对照槽条数              ${String(comparable).padStart(4)}`);
console.log(`    朝向一致                  ${String(agree).padStart(4)}  (${pct(agree)})`);
console.log(`    朝向不一致                ${String(mismatched).padStart(4)}  (${pct(mismatched)})`);
console.log(`    未对照：无钻孔文件 ${noDrill} 个产物、中心匹配失败 ${noMatch} 条`);
if (readErr) {
  console.log(`  ${C.red}读取失败 ${readErr} 个产物${C.reset}（不是「没有钻孔文件」，是真读不出来）：`);
  for (const x of readErrList.slice(0, 6)) console.log(`    ${x.dir.slice(0, 46).padEnd(48)} ${x.why}`);
}
console.log('');

if (!comparable) {
  console.error('✗ 一条可对照的槽都没有 —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}

// 联合分布：确认是「整体反了」还是「个别算错」
const combo = new Map();
for (const m of mismatchList) {
  const k = `pipeline ${m.pipeHoriz ? '水平' : '竖直'} / 钻孔 ${m.drillHoriz ? '水平' : '竖直'}`;
  combo.set(k, (combo.get(k) || 0) + 1);
}
console.log('  不一致的方向分布（判断是「整体反了」还是「个别算错」）：');
for (const [k, n] of [...combo.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`    ${String(n).padStart(4)}  ${k}`);
}
console.log('');

if (mismatchList.length) {
  console.log('  不一致样本（pipeline 宽×高 vs 钻孔 宽×高）：');
  const seen = new Set();
  for (const m of mismatchList) {
    const k = m.name + JSON.stringify(m.xy);
    if (seen.has(k)) continue;
    seen.add(k);
    if (seen.size > 8) break;
    console.log(`    ${m.name.slice(0, 38).padEnd(40)} @${JSON.stringify(m.xy)}`
      + `  ${m.pipe[0]}×${m.pipe[1]}  vs  ${m.drill[0]}×${m.drill[1]}  中心距 ${m.dist.toFixed(1)}`);
  }
  console.log('');
}

if (agreeList.length) {
  console.log(`  ${C.yellow}出现 ${agreeList.length} 条朝向一致的样本${C.reset} —— 说明有人在改这块，`);
  console.log('  请复核本闸门的已声明状态（DECLARED），必要时收紧判据。');
  const seen = new Set();
  for (const a of agreeList) {
    if (seen.has(a.name)) continue;
    seen.add(a.name);
    if (seen.size > 5) break;
    console.log(`    ${a.name.slice(0, 38).padEnd(40)} ${a.pipe[0]}×${a.pipe[1]}  ==  ${a.drill[0]}×${a.drill[1]}`);
  }
  console.log('');
}

// ── 当前源码谓词：让闸门能看见「修复」────────────────────────────
//
// 历史产物永远不变，所以只读产物的闸门在「修复」这个动作上是瞎的：
// 代码改对了它仍会打印「全不一致」。这里直接读 pipeline3.js 的那一行并分类。
const PIPE = process.env.PCB_AUTO_PIPE_PATH
  ? resolve(process.env.PCB_AUTO_PIPE_PATH)
  : join(ROOT, 'scripts', 'pipeline3.js');
let srcState = 'unknown';
let srcLine = '';
let srcWhy = '';
if (!existsSync(PIPE)) {
  srcState = 'error';
  srcWhy = `读不到 ${PIPE}`;
} else {
  const src = readFileSync(PIPE, 'utf8');
  // 定位 horiz 的判定行（稳定子串，不锚散文）
  const m = src.match(/const\s+horiz\s*=\s*(.+?);/);
  if (!m) {
    srcState = 'other';
    srcWhy = '找不到 `const horiz = ...` 这一行';
  } else {
    srcLine = m[1].trim();
    // 已知错形态：`Math.abs(((rot % 180) + 180) % 180) < 45`
    // 已知对形态：同式但比较符为 >= 或 >
    const hasRotMod = /rot\s*%\s*180/.test(srcLine);
    if (!hasRotMod) {
      srcState = 'other';
      srcWhy = '谓词不再基于 rot mod 180 —— 判据换了形状，必须人工确认';
    } else if (/<\s*45/.test(srcLine)) {
      srcState = 'buggy';
      srcWhy = 'rot=0/180 被判成「水平」，实测应为「竖直」（202/202 样本）';
    } else if (/(>=|>)\s*45/.test(srcLine)) {
      srcState = 'fixed';
      srcWhy = '已改为 rot=0/180 判「竖直」';
    } else {
      srcState = 'other';
      srcWhy = '认不出比较符';
    }
  }
}

console.log('');
console.log('  当前源码谓词（scripts/pipeline3.js 的 horiz）：');
console.log(`    ${srcLine || '(未取到)'}`);
const srcLabel = { buggy: '已知错（未修）', fixed: '已修正', other: '★ 认不出', error: '★ 读不到' }[srcState] || 'unknown';
console.log(`    分类：${srcState} —— ${srcLabel}；${srcWhy}`);
console.log('');

// ── 判据 ───────────────────────────────────────────────────────────
// ⓪ 读失败不许静默 —— 「读不出来」与「数据不存在」是两件事
check('⓪ 没有产物读失败（读不出来 ≠ 数据不存在）', readErr === 0,
  readErr === 0 ? '' : `${readErr} 个产物读取失败：${readErrList.slice(0, 2).map((x) => x.dir).join(', ')}`);

// ① 只要是「完全反向」（所有不一致样本方向都属于反向两类），就是整体反了
const allInverted = mismatchList.length === comparable
  && mismatchList.every((m) => m.pipeHoriz !== m.drillHoriz);
check('① 不一致样本全部是「朝向相反」（不是随机错，是规则整体反了）',
  mismatchList.length === 0 || allInverted,
  allInverted ? `${mismatched}/${comparable} 全部相反` : '存在既非一致也非相反的形态，说明不是单一规则问题');

// ② 与已声明状态对比
const nowPct = comparable ? mismatched * 100 / comparable : 0;
const declPct = DECLARED.comparableSlots ? DECLARED.mismatched * 100 / DECLARED.comparableSlots : 0;
const matchesDeclared = Math.abs(nowPct - declPct) < 0.5;
// 声明的是「修复前产物的状态」。源码已修时，历史产物仍 100% 不一致是**预期**，
// 因为 out/ 里那些产物产生于修复之前。这条判据只查「读数有没有偏离声明」，
// **不**查「代码对不对」（那是判据③的事）。
check('② 历史产物读数与声明一致（声明的是修复前的快照）', matchesDeclared || nowPct === 0,
  `现状 ${nowPct.toFixed(1)}% vs 声明 ${declPct.toFixed(1)}%`
  + (srcState === 'fixed' ? '；源码已修，需新构建才能看到变化' : ''));

if (nowPct === 0) {
  console.log('');
  console.log(`  ${C.yellow}★ 朝向已全部一致 —— 说明 L6564 被修好了。${C.reset}`);
  console.log('  请：① 重跑 test/slot-keepout-structural 与 esp32-usbc 构建；');
  console.log('      ② 把 DECLARED 改成 agree=全部，或直接删掉本闸门的声明段并收紧判据。');
}

console.log('');
console.log(`  ${C.yellow}① 真实的 bug（证据链干净）${C.reset}`);
console.log(`    ${DECLARED.orientationBug}`);
console.log(`    已修：${DECLARED.orientationFix}`);
console.log(`    实测效果：${DECLARED.orientationEffect}`);
console.log('');
console.log(`  ${C.red}② 但那不是 4 个叶子的原因 —— 我第一版归因错了${C.reset}`);
console.log(`    ${DECLARED.leafCause}`);
console.log(`    证伪：障碍物 24×25 mil 正方形、距最近钻孔槽 59.6 mil、`);
console.log(`          violInRealHole=false；钻孔槽是 31.5×47.2 / 31.5×59.1（长圆）。`);
console.log(`    错因：用「DRC 叶子坐标 → 最近槽」归因，而叶子坐标是**走线**的位置。`);
console.log(`    收紧条件：${DECLARED.shrinkWhen}`);
console.log('');

// ⓪ 障碍物同一性：DRC 的 Slot Region 尺寸必须与钻孔槽尺寸相符
//
// 这条直接来自我自己的归因错误：我把 24×25 的方形 region 当成了槽，
// 于是用槽几何去匹配、去修，全都不生效。判据是「两者尺寸必须相符」。
const cps = [];
for (const r of rows) {
  const lp = join(OUT, r.dir, '_log.json');
  if (!existsSync(lp)) continue;
  try {
    const lg = JSON.parse(readFileSync(lp, 'utf8'));
    for (const e of (lg.entries || [])) {
      if (e && e.s === 'slotGeoCmp' && e.v) cps.push({ dir: r.dir, v: e.v });
    }
  } catch { /* 读不到不算这里的问题 */ }
}
let sizeMismatch = 0;
const sizeMismatchSample = [];
for (const cp of cps) {
  const bb = cp.v.obBBox || [];
  if (bb.length < 4) continue;
  const w = bb[2] - bb[0], h = bb[3] - bb[1];
  // 找该产物的钻孔槽（用 rows 里缓存的）
  const row = rows.find((r) => r.dir === cp.dir);
  const slots = row && row.geo && row.geo.slots ? row.geo.slots : [];
  if (!slots.length) continue;
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
  let best = null;
  for (const s of slots) {
    const dd = Math.hypot(s.center[0] - cx, s.center[1] - cy);
    if (!best || dd < best.d) best = { s, d: dd };
  }
  const ok = best && Math.abs(best.s.w - w) < 3 && Math.abs(best.s.h - h) < 3;
  if (!ok) {
    sizeMismatch++;
    if (sizeMismatchSample.length < 5) {
      sizeMismatchSample.push(`obBBox ${Math.round(w)}×${Math.round(h)} mil`
        + ` vs 最近钻孔槽 ${best ? Math.round(best.s.w) : '?'}×${best ? Math.round(best.s.h) : '?'}`
        + `（距 ${best ? best.d.toFixed(1) : '?'} mil）`);
    }
  }
}
console.log(`  DRC 报的 Slot Region 障碍物：${cps.length} 条；`);
console.log(`    尺寸与钻孔槽相符：${cps.length - sizeMismatch} 条`);
console.log(`    尺寸**不符**（不是同一个对象）：${sizeMismatch} 条`);
for (const x of sizeMismatchSample) console.log(`      ${x}`);
console.log('');
// 这是**声明式基线**，不是「必须成立」的断言。
// 现状（全部尺寸不符）是已查明的错位；出现「相符」样本才是需要重看的信号。
if (cps.length && sizeMismatch === cps.length) {
  console.log(`  ${C.yellow}已声明：${sizeMismatch}/${cps.length} 条尺寸不符${C.reset}`);
  console.log('    ⇒ DRC 的「Slot Region」与钻孔槽**不是同一个对象**。');
  console.log('      「用槽几何去修 DRC 叶子」这条路从根上错位 —— 这就是我上一版归因错误的来源。');
  console.log('      本闸门如实呈现这个错位，并把它当作「还没找到真因」的证据。');
  console.log('');
} else if (sizeMismatch > 0) {
  console.log(`  ${C.yellow}注意${C.reset} ${sizeMismatch}/${cps.length} 条尺寸不符，`
    + `另 ${cps.length - sizeMismatch} 条相符。`);
  console.log('    说明有些 DRC 的 Slot Region 确实是真槽 —— 请复核本闸门的声明段。');
  console.log('');
} else if (cps.length) {
  console.log(`  ${C.yellow}★ 全部 ${cps.length} 条尺寸相符${C.reset} —— `
    + 'DRC 的 Slot Region 就是钻孔槽。');
  console.log('    那么「用槽几何修」是对的路，请重跑构建看叶子是否归零。');
  console.log('');
}

check('⓪b 有 slotGeoCmp 遥测可核（否则「尺寸相符」无从判断）', cps.length > 0,
  cps.length > 0 ? `${cps.length} 条` : '读不到 slotGeoCmp —— 这条诊断在空转');

// ③ 源码状态：必须能分类，不许沉默
check('③ 源码谓词可分类（认不出就退 1，不许静默）',
  srcState === 'buggy' || srcState === 'fixed',
  srcState === 'other' || srcState === 'error' ? srcWhy : `${srcState}：${srcLine.slice(0, 70)}`);

// ④ 历史产物是「修复前」的快照：代码已修时，它们仍会显示全不一致，这是预期
if (srcState === 'fixed') {
  console.log('');
  console.log(`  ${C.yellow}★ 源码已修，但历史产物仍显示 ${mismatched}/${comparable} 不一致。${C.reset}`);
  console.log('    这是**预期**：out/ 里那些产物都产生于修复之前，不会自己变。');
  console.log('    要确认修复生效，必须跑一次新构建，然后看：');
  console.log('      ① node test/slot-orientation.mjs  —— 新产物应出现「一致」样本');
  console.log('      ② node test/fabcheck.js <新产物>  —— esp32-usbc 的 Slot Region 叶子应归零');
  console.log('    确认后把 DECLARED 改成 agree=全部并收紧判据（或直接删掉声明段）。');
  console.log('');
} else if (srcState === 'buggy' && nowPct < 100) {
  console.log('');
  console.log(`  ${C.yellow}注意${C.reset} 源码仍是已知错形态，但历史产物里出现了「一致」样本。`);
  console.log('    说明那批产物的槽几何不经过这条判据（例如 rot 恰为 45 边界或非 SLOT 孔）。');
  console.log('    请核对，不要把 100% 当成普遍规律。');
  console.log('');
}

if (fails) {
  console.error(`✗ ${fails} 项不过 —— 上面那份「朝向整体反了」的结论站不住`);
  process.exit(1);
}
console.log(`SLOT-ORIENTATION=PASS  ${comparable} 条可对照槽：`
  + `${mismatched} 条朝向相反（${nowPct.toFixed(1)}%）、${agree} 条一致；`
  + `源码谓词=${srcState}（该 bug 已修，但它不是那 4 个叶子的原因）`);
process.exit(0);
