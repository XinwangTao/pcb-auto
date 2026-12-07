#!/usr/bin/env node
/**
 * NPTH 定位柱禁布区「推广性」闸门 —— 那条修复不是只在一个设计上成立。
 *
 * ── 为什么需要 ─────────────────────────────────────────────────────
 *
 * 第 14 轮在 `esp32-usbc` 上查明：DRC 的 `Clearance Error | Slot Region to Track`
 * 其实是 **TYPE-C 的 0.6 mm NPTH 定位柱**（不镀铜圆孔），不是槽。
 * 给它罩 `_copperVoids` 后叶子 4 → 0、`pcb_fabcheck` 首次 exit 0。
 *
 * 但那只证明了 **n=1 个设计、n=2 次构建**。一个在单样本上成立的解释，
 * 很可能只是那次样本的巧合 —— 本 session 已经因为这类推断错了六次
 * （见 docs/ENCLOSURE.md §9.12 的错误总表）。
 *
 * 所以这条闸门要求：**每个声明了 NPTH 定位柱禁布区的设计，都必须有构建产物，
 * 且该产物里不再出现「Slot Region to Track」叶子。**
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *   ① 找出 designs/ 里所有 `_copperVoids` 含 `kind:'slot'` 的设计（分母）
 *   ② 每个设计必须有对应产物（设计名 → out/<name>-<ts>/）
 *   ③ 该产物里 `slotLeaves === 0`（不许再有 Slot Region 叶子）
 *   ④ 禁布盒必须真的包住一个钻孔特征（中心距 ≤ 2.5 mil）——
 *      这条防「盒子加了但加错地方，叶子恰好因别的原因消失」
 *
 * 没产物 → 跳过并计数；全部跳过 → exit 2（没测成，不是通过）。
 *
 * 用法: node test/npth-void-generalization.mjs
 * 退出码: 0 每个声明这条机制的设计都验证过 / 1 有设计仍有 Slot 叶子 / 2 没测成
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
// PCB_AUTO_GEN_ROOT 只给反向证明用：指向仓库的临时副本。
const ROOT = process.env.PCB_AUTO_GEN_ROOT
  ? resolve(process.env.PCB_AUTO_GEN_ROOT)
  : resolve(join(HERE, '..'));
const OUT = join(ROOT, 'out');
const DESIGNS = join(ROOT, 'designs');
const MIL = 39.3700787;
const CENTER_TOL = 2.5;

function findPython() {
  const names = [process.env.PCB_AUTO_PYTHON, 'python', 'python3'].filter(Boolean);
  for (const name of names) {
    try {
      const r = execFileSync(name, ['-c', 'print(1)'], { encoding: 'utf8', timeout: 30000 });
      if (String(r).trim() === '1') return name;
    } catch { /* 试下一个 */ }
  }
  return null;
}
const PY = findPython();
if (!PY) {
  console.error('环境问题：找不到 python —— 解不了 Gerber.zip，没测成');
  process.exit(2);
}
if (!existsSync(OUT) || !existsSync(DESIGNS)) {
  console.error('环境问题：缺 out/ 或 designs/ —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

// ── ① 找出声明了 slot 类禁布区的设计 ──────────────────────────────
const declared = [];
for (const f of readdirSync(DESIGNS).filter((x) => x.endsWith('.json') && !x.startsWith('_'))) {
  let j;
  try { j = JSON.parse(readFileSync(join(DESIGNS, f), 'utf8')); } catch { continue; }
  const voids = (j._copperVoids || []).filter((v) => v && v.kind === 'slot');
  if (!voids.length) continue;
  declared.push({ file: f, name: j.name || f.replace(/\.json$/, ''), voids });
}

console.log('NPTH 定位柱禁布区推广性闸门');
console.log('='.repeat(84));
console.log(`  分母：designs/ 里 _copperVoids 含 kind='slot' 的设计 = ${declared.length}`);
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log('');

if (!declared.length) {
  console.error('✗ 0 个设计声明了 slot 类禁布区 —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}

// ── 产物索引：设计名 → 最新目录 ────────────────────────────────────
const latest = new Map();
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  let name = null;
  try {
    const s = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) name = s.name;
  } catch { /* 无快照 */ }
  if (!name) {
    // 兜底：目录名去掉 -YYYYMMDD-HHMMSS 后缀
    const m = d.match(/^(.+)-\d{8}-\d{6}$/);
    if (m) name = m[1];
  }
  if (!name) continue;

  // 候选条件：**有没有可判定的 DRC 结论**，而不是「有没有 drcLeaves 事件」。
  //
  // 实测踩过两个相反方向的坑：
  //   · 一次被静态审计拒绝的构建留下 `…-020644/`（无 _log.json）——
  //     按目录名取最新就会取到它，分母变 0。失败的构建不能顶替证据。
  //   · 修好后取到 `…-020725/`，它有 _log.json 但**没有 drcLeaves 事件**，
  //     因为流水线只在「有叶子」时才发这条遥测。结果又退回旧产物
  //     ⇒ 差点用旧证据否定新结果。
  //
  // 所以判据改为：`_run.json` 里有 `gates.drcLeafCount` 数字（0 也有效），
  // 或有 `drcLeaves` 事件。两者任一即可判定。
  let drcLeafCount = null;
  try {
    const rj = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    const n = rj && rj.gates ? rj.gates.drcLeafCount : undefined;
    if (Number.isFinite(n)) drcLeafCount = n;
  } catch { /* 无 _run.json */ }
  if (drcLeafCount === null) {
    // 退回事件（老产物可能没有 _run.json.gates.drcLeafCount）
    try {
      const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
      const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves' && e.v);
      if (dl && dl.v) {
        drcLeafCount = Object.values(dl.v.byType || {}).reduce((a, c) => a + Number(c), 0);
      }
    } catch { /* 仍然没有 */ }
  }
  if (drcLeafCount === null) continue;

  const prev = latest.get(name);
  if (!prev || d > prev) latest.set(name, d);
}

// 设计声明板尺寸（用于判据④：产物板尺寸必须与之一致）
const declaredBoard = new Map();
for (const f of readdirSync(DESIGNS).filter((x) => x.endsWith('.json') && !x.startsWith('_'))) {
  try {
    const j = JSON.parse(readFileSync(join(DESIGNS, f), 'utf8'));
    if (!j.name) continue;
    if (Number.isFinite(j.boardWidthMil) && Number.isFinite(j.boardHeightMil)) {
      declaredBoard.set(j.name, { w: j.boardWidthMil, h: j.boardHeightMil });
    }
  } catch { /* 跳过 */ }
}

const rows = [];
let noArtifact = 0;
for (const decl of declared) {
  const dir = latest.get(decl.name);
  if (!dir) { noArtifact++; rows.push({ ...decl, dir: null }); continue; }

  // ③ Slot Region 叶子。
  //
  // 关键：`drcLeaves` 事件只在**有叶子**时发出。所以「没有该事件」必须读成
  // 「叶子为 0」，不能读成「读不到」—— 后者会让闸门退回旧产物，
  // 用旧证据否定新结果（实测踩过）。
  // 依据：`_run.json.gates.drcLeafCount === 0` 是流水线自己的结论。
  let slotLeaves = 0;
  let otherLeaves = 0;
  let hasLog = false;
  try {
    const rj = JSON.parse(readFileSync(join(OUT, dir, '_run.json'), 'utf8'));
    const n = rj && rj.gates ? rj.gates.drcLeafCount : undefined;
    if (Number.isFinite(n)) hasLog = true;
  } catch { /* 无 _run.json */ }
  try {
    const lg = JSON.parse(readFileSync(join(OUT, dir, '_log.json'), 'utf8'));
    const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
    if (dl && dl.v && dl.v.byType) {
      hasLog = true;
      for (const [k, v] of Object.entries(dl.v.byType)) {
        if (/Slot Region/.test(k)) slotLeaves += Number(v);
        else otherLeaves += Number(v);
      }
    }
  } catch { /* 无 _log.json；若 _run.json 已给出结论则仍可判定 */ }

  // ④ 每个声明的盒子必须包住一个钻孔特征
  let boxHits = 0;
  const boxDetail = [];
  const zip = join(OUT, dir, 'Gerber.zip');
  if (existsSync(zip)) {
    try {
      const body = execFileSync(PY, ['-c', `
import zipfile, re, sys
z = zipfile.ZipFile(sys.argv[1])
out = []
for nm in ('Drill_NPTH_Through.DRL', 'Drill_PTH_Through.DRL'):
    try:
        out.append(z.read(nm).decode('utf-8','replace'))
    except KeyError:
        pass
print('\\n@@@\\n'.join(out))
`, zip], { encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
      // 解析所有孔中心
      const holes = [];
      for (const part of String(body).split('\n@@@\n')) {
        const tools = new Map();
        for (const m of part.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
        let tool = null;
        for (const line of part.replace(/\r\n/g, '\n').split('\n')) {
          const tl = line.match(/^T(\d+)\s*$/);
          if (tl) { tool = tl[1]; continue; }
          if (/G85/.test(line)) continue;
          const p = line.match(/^X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)\s*$/);
          if (!p) continue;
          const dia = tools.get(tool);
          if (!dia) continue;
          holes.push({ x: Number(p[1]) * MIL, y: Number(p[2]) * MIL, dia: dia * MIL });
        }
      }
      for (const v of decl.voids) {
        const vcx = (v.x0 + v.x1) / 2, vcy = (v.y0 + v.y1) / 2;
        let best = null;
        for (const h of holes) {
          const d = Math.hypot(h.x - vcx, h.y - vcy);
          if (!best || d < best.d) best = { h, d };
        }
        if (best && best.d <= CENTER_TOL) boxHits++;
        else boxDetail.push(`[${v.x0},${v.y0},${v.x1},${v.y1}] 最近孔距 ${best ? best.d.toFixed(1) : '?'} mil`);
      }
    } catch { /* 读不到钻孔 */ }
  }

  // 产物实际板尺寸（判据④用）
  let boardW = null, boardH = null;
  try {
    const rj = JSON.parse(readFileSync(join(OUT, dir, '_run.json'), 'utf8'));
    if (Number.isFinite(rj.boardWidthMil)) boardW = rj.boardWidthMil;
    if (Number.isFinite(rj.boardHeightMil)) boardH = rj.boardHeightMil;
  } catch { /* 无 _run.json */ }

  rows.push({ ...decl, dir, slotLeaves, otherLeaves, hasLog, boxHits, boxDetail, boardW, boardH });
}

const measured = rows.filter((r) => r.dir && r.hasLog);
const withSlot = measured.filter((r) => r.slotLeaves > 0);

console.log(`  有产物且读到 DRC 叶子遥测的：${measured.length} / ${declared.length}`
  + `（无带 DRC 遥测产物的 ${noArtifact} 个，不计入分母）`);
console.log('');
console.log('  设计'.padEnd(30) + '声明盒'.padEnd(7) + '盒命中'.padEnd(7)
  + 'Slot叶子'.padEnd(9) + '其它'.padEnd(6) + '产物板尺寸');
console.log('  ' + '-'.repeat(76));
for (const r of rows) {
  if (!r.dir) {
    console.log('  ' + String(r.name).slice(0, 30).padEnd(32)
      + String(r.voids.length).padEnd(8) + '—'.padEnd(8) + '（无带 DRC 遥测的产物）');
    continue;
  }
  if (!r.hasLog) {
    console.log('  ' + String(r.name).slice(0, 30).padEnd(32)
      + String(r.voids.length).padEnd(7) + String(r.boxHits).padEnd(7) + '（无 DRC 遥测）');
    continue;
  }
  const flag = r.slotLeaves > 0 ? `  ${C.red}★${C.reset}` : '';
  const bs = r.boardW === null ? '?' : `${r.boardW}×${r.boardH}`;
  console.log('  ' + String(r.name).slice(0, 28).padEnd(30)
    + String(r.voids.length).padEnd(7) + String(r.boxHits).padEnd(7)
    + String(r.slotLeaves).padEnd(9) + String(r.otherLeaves).padEnd(6) + bs + flag);
}
console.log('');

if (!measured.length) {
  console.error('✗ 0 个设计有可核对的产物 —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}

// ── 判据 ───────────────────────────────────────────────────────────
check('① 每个声明了 slot 禁布区的设计都有「带 DRC 遥测」的产物可核',
  noArtifact === 0,
  noArtifact === 0
    ? `${declared.length} 个全部有`
    : `${noArtifact} 个没有任何带 drcLeaves 遥测的产物（见上表）—— 失败的构建不能顶替证据`);

check('② 这些产物里不再有「Slot Region to Track」叶子',
  withSlot.length === 0,
  withSlot.length === 0
    ? `${measured.length} 个产物全部为 0`
    : withSlot.map((r) => `${r.name}=${r.slotLeaves}`).join(', '));

const boxOk = measured.every((r) => r.boxHits === r.voids.length);
const boxBad = measured.filter((r) => r.boxHits !== r.voids.length);
check('③ 每个声明的禁布盒都真的包住一个钻孔特征（中心距 ≤ 2.5 mil）',
  boxOk,
  boxOk ? '全部命中'
    : boxBad.map((r) => `${r.name}: ${r.boxHits}/${r.voids.length} ${r.boxDetail.join('; ')}`).join(' | '));

// ④ 产物板尺寸必须等于设计声明的板尺寸。
//
// 为什么必须单列一条：实测踩过 —— USBC_Power_ESD 的旧产物走了 `expand-1.25x`
// 重试阶梯（1875×1500），而设计声明的是 1500×1200。从那种产物读出的 PCB 坐标
// 平移了 (-97, +300) mil，直接写进设计就是错位的禁布盒（实测差 238 mil）。
//
// 这条把「同名设计 ≠ 同块板」固化成断言：坐标系对不上时，
// 判据③的「命中」也可能只是偶然。
const boardMismatch = measured.filter((r) => {
  const decl2 = declaredBoard.get(r.name);
  if (!decl2) return false;                       // 设计没声明尺寸，不判
  if (r.boardW === null || r.boardH === null) return true;   // 读不到产物尺寸 = 判不了 → 算不符
  return r.boardW !== decl2.w || r.boardH !== decl2.h;
});
check('④ 产物板尺寸 = 设计声明板尺寸（否则坐标不可直接搬）',
  boardMismatch.length === 0,
  boardMismatch.length === 0
    ? `${measured.length} 个产物全部一致`
    : boardMismatch.map((r) => {
      const decl2 = declaredBoard.get(r.name);
      return `${r.name}: 产物 ${r.boardW}×${r.boardH} vs 声明 ${decl2 ? `${decl2.w}×${decl2.h}` : '?'}`;
    }).join(' | '));

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    「一个设计上修好了」不等于「这个机制成立」——本 session 已经因为');
console.log('    单样本推断错了六次（docs/ENCLOSURE.md §9.12 有错误总表）。');
console.log('    这条闸门要求**每个**声明了这条机制的设计都拿出产物证据。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`NPTH-VOID-GENERALIZATION=PASS  ${measured.length} 个声明了 NPTH 定位柱禁布区的设计`
  + `全部验证：0 个 Slot Region 叶子，${measured.reduce((a, r) => a + r.boxHits, 0)} 个盒子全部命中钻孔特征`);
process.exit(0);
