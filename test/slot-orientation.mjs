#!/usr/bin/env node
/**
 * 槽孔朝向闸门 —— pipeline 算出的槽矩形与钻孔文件实际槽方向是否一致。
 *
 * ── 这是目标第 2 条头号阻断的机制性根因（2026-12-08 实测）──────────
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
 *   | 可对照（中心距 ≤ 15 mil） | 24 |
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
import { execFileSync } from 'node:child_process';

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
  rootCause: 'pipeline3.js L6564 `horiz = Math.abs(((rot % 180) + 180) % 180) < 45`'
    + ' 把 rot=180 判成长轴沿 X，而钻孔 G85 在同一槽上是 Δx=0（长轴沿 Y）',
  consequence: 'clearance 按旋转 90° 的矩形推走线 ⇒ 修 4 条变 9 条 ⇒ 整轮撤回 ⇒ '
    + 'esp32-usbc 的 4 个 Slot Region 叶子永远消不掉（fabcheck 唯一阻断）',
  fixLocation: 'scripts/pipeline3.js L6564（另一条会话持有，本闸门不改）',
  shrinkWhen: '不一致条数降到 0（或出现「一致」样本说明部分修复）时，重写本节并收紧判据',
};

const PY = process.env.PCB_AUTO_PYTHON
  || 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';
if (!existsSync(PY)) {
  console.error(`环境问题：找不到 python（${PY}）—— 无法解析 Gerber.zip，没测成`);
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
check('② 与已声明状态一致（声明时 100% 不一致）', matchesDeclared || nowPct === 0,
  `现状 ${nowPct.toFixed(1)}% vs 声明 ${declPct.toFixed(1)}%`);

if (nowPct === 0) {
  console.log('');
  console.log(`  ${C.yellow}★ 朝向已全部一致 —— 说明 L6564 被修好了。${C.reset}`);
  console.log('  请：① 重跑 test/slot-keepout-structural 与 esp32-usbc 构建；');
  console.log('      ② 把 DECLARED 改成 agree=全部，或直接删掉本闸门的声明段并收紧判据。');
}

console.log('');
console.log('  已查明的根因（记录，不在本闸门修）：');
console.log(`    ${DECLARED.rootCause}`);
console.log(`    后果：${DECLARED.consequence}`);
console.log(`    修点：${DECLARED.fixLocation}`);
console.log(`    收紧条件：${DECLARED.shrinkWhen}`);
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过 —— 上面那份「朝向整体反了」的结论站不住`);
  process.exit(1);
}
console.log(`SLOT-ORIENTATION=PASS  ${comparable} 条可对照槽：`
  + `${mismatched} 条朝向相反（${nowPct.toFixed(1)}%）、${agree} 条一致；`
  + `根因已查明在 pipeline3.js L6564`);
process.exit(0);
