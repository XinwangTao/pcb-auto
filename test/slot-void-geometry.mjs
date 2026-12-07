#!/usr/bin/env node
/**
 * 槽孔禁布区几何闸门 —— 声明的 `_copperVoids` 必须与钻孔文件里的槽对得上。
 *
 * ── 为什么需要（一条真实弯路）────────────────────────────────────────
 * `esp32-usbc` 的 fabcheck 唯一剩余阻断是 4 个 `Clearance Error | Slot Region to Track`。
 * 想消掉它就得给槽建禁布区，而自动探测永远建不出来
 * （`pipeline3.js` L4684：槽是**焊盘孔**不是填充，按 `pcb_PrimitiveFill(12)` 找必然 found:0）。
 * 所以只能声明式地写进 `_copperVoids`。
 *
 * 但「槽在哪、多大、什么朝向」必须精确。我先用遥测里的 `at`/`rot=180`/`d`/`len` 去猜
 * 「len 沿 X 还是沿 Y」：
 *
 *   | 假设 | 与 DRC 叶子 `cur` 的平均偏差 |
 *   |---|---|
 *   | len 沿 X | 26.3 mil |
 *   | len 沿 Y | 37.5 mil |
 *
 * 两种都不吻合 —— 于是**没有写**（猜错的盒子会堵死 GND 通道，正是代码 L4693 的风险）。
 *
 * 后来找到权威来源：`Gerber.zip` → `Drill_PTH_Through.DRL` 的 **G85 槽段**，
 * 它直接给中心线两端坐标。两条交叉验证都过：
 *
 *   ① 长度：G85 段长 = 遥测 `len` − 直径
 *        47.244 − 31.496 = 15.748 ↔ 实测 15.75
 *        59.055 − 31.496 = 27.559 ↔ 实测 27.56
 *      （遥测 `len` 是胶囊**总长**，G85 是**中心线**，属 Excellon 惯例）
 *   ② 变换：`pcb_mil = drill_mm × 39.3700787`，不翻转
 *        drill x 6.26684 → 246.72 ↔ 遥测 247；drill y −3.18994 → −125.59 ↔ −126
 *        drill x 14.91676 → 587.28 ↔ 587；drill y −7.36985 → −290.15 ↔ −290
 *
 * 我上一轮「两种朝向都不吻合」的真因不是朝向不确定，是**拿 mm 和 mil 直接比**
 * 且误以为 Y 要翻转。
 *
 * ── 只核 kind='slot'（一条自我纠错）────────────────────────────────
 * 第一版假设「每条 _copperVoids 都必须匹配钻孔槽」，实测立刻暴露它错了：
 * _copperVoids 是通用机制，也被用于**没有钻孔槽**的场景（MEMS 硅麦封装内开口）。
 * 于是 mic-esp32s3-v5 / v6a-usb 的 1 / 3 条禁区全被判 FAIL（偏差 368 / 60 mil）——
 * 它们本来就不该匹配。把「不适用」判成「失败」会让好闸门因误报被忽略。
 * 现在用显式 kind:'slot' 区分；非槽禁区跳过**并计数**（跳过 ≠ 通过）。
 *
 * ── 判据 ────────────────────────────────────────────────────────────
 * 对每个同时有 `_copperVoids` 与已构建产物的设计：
 *   ① 每条声明的盒子，必须在钻孔文件的槽包围盒集合里找到匹配（容差 2 mil）
 *   ② 反过来：钻孔文件里的每条槽，都必须有一条声明的盒子覆盖
 *   ③ 声明的盒子内不许有焊盘闪点（GTS/GTL 的 D03）—— 否则会封死焊盘出线
 *
 * 没有产物的设计（未构建过）→ 跳过并计数，不算通过也不算失败。
 * 整个仓库没有槽禁区 → 必须读 docs/SLOT-VOID-ABSENCE.json 声明：
 *   有声明且字段齐全 ⇒ PASS 并打印原因（标注 SKIP，不是「通过几何核对」）；
 *   无声明或字段缺失 ⇒ exit 2（不许把「什么都没核到」说成通过）。
 * 全部跳过 → exit 2（什么都没核到，不能算通过）。
 *
 * 用法: node test/slot-void-geometry.mjs
 * 退出码: 0 全部吻合 / 1 有盒子对不上钻孔 / 2 没核到任何东西或环境问题
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const OUT = join(ROOT, 'out');
// PCB_AUTO_DESIGN_ROOT 只给反向证明用：指向 designs/ 的临时副本，
// 于是注入不必去碰真实的设计文件。
const DESIGNS = process.env.PCB_AUTO_DESIGN_ROOT
  ? resolve(process.env.PCB_AUTO_DESIGN_ROOT)
  : join(ROOT, 'designs');
const MIL = 39.3700787;
const TOL = 2.5;                    // mil

// 解压 Gerber.zip 需要 python（本机有）；读不到就退 2，不许当通过
const PY = process.env.PCB_AUTO_PYTHON
  || 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';
if (!existsSync(PY)) {
  console.error(`环境问题：找不到 python（${PY}）—— 无法解析 Gerber.zip，没测成`);
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

/** 从产物目录的 Gerber.zip 里取槽包围盒（mil）与焊盘闪点（mil）。 */
function readArtifactGeometry(dir) {
  const zip = join(dir, 'Gerber.zip');
  if (!existsSync(zip)) return null;
  const pyRead = (name) => execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
print(z.read(${JSON.stringify(name)}).decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 40 * 1024 * 1024 })
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const names = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
for n in z.namelist(): print(n)
`], { encoding: 'utf8', timeout: 60000 })
    .split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

  const drillName = names.find((n) => n === 'Drill_PTH_Through.DRL');
  if (!drillName) return { slots: [], flashes: [], names };

  const drill = pyRead(drillName);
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
    const r = dia / 2;
    const xs = [Number(g[1]), Number(g[3])], ys = [Number(g[2]), Number(g[4])];
    slots.push({
      tool, dia,
      x0: (Math.min(...xs) - r) * MIL, x1: (Math.max(...xs) + r) * MIL,
      y0: (Math.min(...ys) - r) * MIL, y1: (Math.max(...ys) + r) * MIL,
    });
  }

  // 焊盘闪点：GTS（阻焊开窗）与 GTL 的 D03
  const flashes = [];
  for (const layer of ['Gerber_TopSolderMaskLayer.GTS', 'Gerber_TopLayer.GTL']) {
    if (!names.includes(layer)) continue;
    const body = pyRead(layer);
    const fsM = body.match(/%FSLAX(\d)(\d)Y(\d)(\d)\*%/);
    const scale = Math.pow(10, fsM ? Number(fsM[2]) : 4);
    for (const m of body.matchAll(/X(-?\d+)Y(-?\d+)[^XD]*?D0?3\*/g)) {
      flashes.push({ layer, x: Number(m[1]) / scale, y: Number(m[2]) / scale });
    }
  }
  return { slots, flashes, names };
}

// ── 收集设计 ────────────────────────────────────────────────────────
if (!existsSync(DESIGNS)) {
  console.error('环境问题：没有 designs/ 目录 —— 没测成');
  process.exit(2);
}
const designs = [];
for (const f of readdirSync(DESIGNS)) {
  if (!f.endsWith('.json')) continue;
  let d;
  try { d = JSON.parse(readFileSync(join(DESIGNS, f), 'utf8')); } catch { continue; }
  const V = Array.isArray(d._copperVoids) ? d._copperVoids : [];
  if (!V.length) continue;
  // 只核**槽孔**禁区。_copperVoids 是通用机制，也被用来声明封装内开口
  // （MEMS 硅麦 DMM-4026 的 17x17mil 开口）—— 那些在钻孔文件里根本不存在，
  // 拿它们匹配 G85 槽会得到 368/60 mil 的「偏差」，把「不适用」误判成「失败」。
  const slotVoids = V.filter((v) => v && v.kind === 'slot');
  const otherCount = V.filter((v) => !v || v.kind !== 'slot').length;
  if (!slotVoids.length) continue;
  designs.push({
    file: f, name: d.name || f.replace(/\.json$/, ''),
    voids: slotVoids, otherCount,
  });
}

console.log('槽孔禁布区几何闸门');
console.log('='.repeat(80));
console.log(`  分母：designs/ 下含 kind='slot' 禁区的设计 = ${designs.length}`);

if (!designs.length) {
  // 没有 kind='slot' 禁区有两种完全不同的原因，必须分清：
  //   (a) 意外丢了 —— 应当报红，否则机制静默失效没人知道
  //   (b) 有意回退 —— 应当 PASS 并打印原因
  // 区分方式是要求一份**显式声明**（docs/SLOT-VOID-ABSENCE.json）。
  // 存在声明里说明了「为什么现在没有」+「什么条件下该重新加」；
  // 没有声明就 exit 2 —— 不许把「什么都没核到」说成通过。
  const ABSENCE = join(ROOT, 'docs', 'SLOT-VOID-ABSENCE.json');
  if (!existsSync(ABSENCE)) {
    console.error('✗ 没有任何设计声明 kind=slot 的 _copperVoids —— 本闸门什么都没核到，不能算通过');
    console.error('  若这是有意回退，请写 docs/SLOT-VOID-ABSENCE.json 说明原因与重新评估的条件；');
    console.error('  若是意外丢失，那正是本闸门该报红的场景。');
    process.exit(2);
  }
  let decl;
  try { decl = JSON.parse(readFileSync(ABSENCE, 'utf8')); } catch (e) {
    console.error('✗ docs/SLOT-VOID-ABSENCE.json 解析失败：' + String(e && e.message).slice(0, 120));
    console.error('  读不懂声明 = 没法判断「有意回退」还是「意外丢失」，不能算通过。');
    process.exit(2);
  }
  console.log('');
  console.log(`  ${C.yellow}本仓库当前没有 kind='slot' 禁区${C.reset} —— 已由声明解释：`);
  console.log(`    决定时刻: ${decl.decidedAt || '(缺)'}`);
  console.log(`    决定:     ${decl.decision || '(缺)'}`);
  console.log(`    实测依据: ${decl.measured || '(缺)'}`);
  console.log(`    不推广:   ${decl.notAGeneralClaim || '(缺)'}`);
  console.log('    重新评估条件：');
  for (const w of (decl.revisitWhen || [])) console.log(`      · ${w}`);
  console.log(`    追踪: ${decl.trackedIn || '(缺)'}`);
  console.log('');
  // 声明的必备字段缺任何一个，就说明它不是一份能支撑「有意回退」的声明
  const need = ['decidedAt', 'decision', 'measured', 'notAGeneralClaim', 'revisitWhen', 'trackedIn'];
  const missing = need.filter((k) => decl[k] == null || (Array.isArray(decl[k]) && !decl[k].length));
  if (missing.length) {
    console.error(`✗ 声明缺字段：${missing.join(', ')} —— 不足以区分「有意回退」与「意外丢失」`);
    process.exit(2);
  }
  console.log(`SLOT-VOID-GEOMETRY=SKIP  0 个槽禁区（已由 docs/SLOT-VOID-ABSENCE.json 声明），`
    + '未核任何几何 —— 这不是「通过」');
  process.exit(0);
}

// ── 给每个设计找产物目录 ────────────────────────────────────────────
const outDirs = existsSync(OUT) ? readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
}) : [];

const checked = [];
const skipped = [];
for (const des of designs) {
  // 用 _design.snapshot.json 的 name 匹配（设计文件名 ≠ name 字段）
  let found = null;
  for (const d of outDirs) {
    const snap = join(OUT, d, '_design.snapshot.json');
    if (!existsSync(snap)) continue;
    let snapName;
    try { snapName = JSON.parse(readFileSync(snap, 'utf8')).name; } catch { continue; }
    if (snapName !== des.name) continue;
    if (!existsSync(join(OUT, d, 'Gerber.zip'))) continue;
    found = d;   // 取最后一个（目录名含时间戳，字典序≈时间序）
  }
  if (!found) { skipped.push(des.file); continue; }
  checked.push({ ...des, dir: found });
}

const otherTotal = designs.reduce((a, x) => a + (x.otherCount || 0), 0);
console.log(`  其中能对上已构建产物的：${checked.length} 个（跳过 ${skipped.length} 个：无产物）`);
console.log(`  另有 ${otherTotal} 条非槽禁区（封装内开口）不由本闸门核对 —— 它们本来就不该匹配钻孔槽`);
if (skipped.length) console.log(`  ${C.dim}跳过：${skipped.join(', ')}${C.reset}`);
console.log('');

if (!checked.length) {
  console.error('✗ 没有一个已构建的产物可供核对 —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}

// ── 逐设计核对 ──────────────────────────────────────────────────────
for (const des of checked) {
  const geo = readArtifactGeometry(join(OUT, des.dir));
  if (!geo || !geo.slots.length) {
    check(`${des.name} 有钻孔槽可核`, false,
      geo ? '钻孔文件里没有 G85 槽段 —— 声明了禁区却没有槽可对' : '读不到 Gerber.zip');
    continue;
  }
  console.log(`  ${des.name}  （产物 ${des.dir}）`);
  console.log(`    钻孔槽 ${geo.slots.length} 条，声明槽禁区 ${des.voids.length} 条（另有 ${des.otherCount || 0} 条非槽禁区未核），焊盘闪点 ${geo.flashes.length} 个`);

  // ① 每条声明必须匹配一条槽
  let matchedVoids = 0;
  for (let i = 0; i < des.voids.length; i++) {
    const v = des.voids[i];
    if (![v.x0, v.y0, v.x1, v.y1].every(Number.isFinite)) {
      check(`    _copperVoids[${i}] 坐标是数字`, false, JSON.stringify([v.x0, v.y0, v.x1, v.y1]));
      continue;
    }
    const best = geo.slots.reduce((acc, s) => {
      const d = Math.max(Math.abs(s.x0 - v.x0), Math.abs(s.x1 - v.x1),
        Math.abs(s.y0 - v.y0), Math.abs(s.y1 - v.y1));
      return (!acc || d < acc.d) ? { s, d } : acc;
    }, null);
    const okMatch = best && best.d <= TOL;
    if (okMatch) matchedVoids++;
    check(`    _copperVoids[${i}] 与某条钻孔槽吻合（容差 ${TOL} mil）`, okMatch,
      best ? `最大边偏差 ${best.d.toFixed(2)} mil` : '无槽可比');
  }

  // ② 反过来：每条槽都必须被覆盖
  let coveredSlots = 0;
  for (const s of geo.slots) {
    const hit = des.voids.some((v) => Math.abs(s.x0 - v.x0) <= TOL && Math.abs(s.x1 - v.x1) <= TOL
      && Math.abs(s.y0 - v.y0) <= TOL && Math.abs(s.y1 - v.y1) <= TOL);
    if (hit) coveredSlots++;
  }
  check(`    每条钻孔槽都有禁区覆盖（${coveredSlots}/${geo.slots.length}）`,
    coveredSlots === geo.slots.length,
    coveredSlots === geo.slots.length ? '' : `有 ${geo.slots.length - coveredSlots} 条槽没被罩住`);

  // ③ 盒子内不许有焊盘
  let padsIn = 0;
  const samples = [];
  for (const f of geo.flashes) {
    for (const v of des.voids) {
      if (f.x >= v.x0 && f.x <= v.x1 && f.y >= v.y0 && f.y <= v.y1) {
        padsIn++;
        if (samples.length < 4) samples.push(`${f.layer}(${f.x.toFixed(1)},${f.y.toFixed(1)})`);
        break;
      }
    }
  }
  check('    盒内没有焊盘（不会封死焊盘出线）', padsIn === 0,
    padsIn === 0 ? `0/${geo.flashes.length}` : `${padsIn} 个：${samples.join(' ')}`);
  console.log('');
}

console.log('');
if (fails) {
  console.error(`✗ ${fails} 项不过 —— 声明的禁布区与钻孔实际槽位不符`);
  console.error('  后果：罩偏的禁区堵住铜通道（代码 L4693 记录的风险），或罩不住该罩的槽。');
  process.exit(1);
}
console.log(`SLOT-VOID-GEOMETRY=PASS  ${checked.length} 个设计：槽禁区与钻孔 G85 槽逐条吻合，`
  + `盒内 0 焊盘；跳过 ${skipped.length} 个无产物设计、`
  + `${otherTotal} 条非槽禁区不在本闸门范围`);
process.exit(0);
