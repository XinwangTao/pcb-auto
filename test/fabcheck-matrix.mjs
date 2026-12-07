#!/usr/bin/env node
// fabcheck-matrix.mjs —— 15 个板型的可下单性回归矩阵。
//
// ── 为什么要这个 ──────────────────────────────────────────────────
// 本轮加了两个会改产物的能力（安装孔注入钻孔、外壳生成）。
// 必须在**所有**既有板型上重跑一遍，证明没有回归 ——
// 而不是只测我新写的那个板。
//
// ── 判据（全部来自仓库契约）───────────────────────────────────────
//   - fabcheck 退出码 === 0        ← 可下单的唯一权威（不认 _run.json.ok）
//   - _run.json.gates.drcLeafCount === 0
//   - gates.routeState === 'completed'
//   - gates.exportsOk === exportsTotal === 6
//   - gates.addExportsOk === addExportsTotal === 2
//
// ── 目录匹配的坑（踩过）───────────────────────────────────────────
// 12 块板里有 8 块目录名都是 `AI_ESP32_C3_最小系统_*`，
// 按目录名模糊匹配会把它们全指到同一个目录，得出全错的结论。
// 必须用 `_design.snapshot.json` 的 `name` 精确匹配。
//
// 退出码：0 全部通过 / 1 有板型不合格 / 2 环境问题或**没能测全**
//
// ── 退出码为什么要区分「没产物」与「不合格」（踩过）─────────────────
// 原先把「`out/` 里找不到该板型的产物」也记成 `bad++`，于是全新 clone
// （`.gitignore` 里有 `/out/*`，产物不入库）会报「15 个板型不合格」并退 1。
// **「没有样本」被记成了「发现失败」** —— 与「`dirs: 0` 不许读成 100 %」
// 是同一条规矩的两个方向（AGENTS.md）。没有样本时正确处置是 2（没量成）。
//
// ── 为什么要「声明的已知回归」baseline ─────────────────────────────
// 这道矩阵曾经**不在** `npm test` 里，于是 48 道闸门全绿的同时它是红的 ——
// 「一个不被跑的检查不是检查」。但直接接进 `npm test` 又会让套件长期红着，
// 而长期红着的闸门只会教人忽略它。
//
// 所以采用与 `numbers-consistency` 相同的形状：**声明基线 + 只对未声明的红报错**。
//   · 基线里声明的失败 → 打印 ⚠ 并注明追踪位置，不计入失败（这是已知的存量问题）
//   · 不在基线里的失败 → 退 1（**新**回归必须立刻红）
//   · 基线里声明过、其实已经修好 → 打印提示要求缩小基线（防止基线自腐变成免罪符）
//
// 基线文件：`docs/FABCHECK-MATRIX-BASELINE.json`，用 `--baseline <path>` 覆盖。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decideMatrix } from './_matrix-decide.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// ★ root 覆盖只给测试用，见 test/gates-degrade-safely.mjs。默认行为不变。
const ROOT = process.env.PCB_AUTO_GATE_ROOT
  ? resolve(process.env.PCB_AUTO_GATE_ROOT)
  : resolve(HERE, '..');
if (process.env.PCB_AUTO_GATE_ROOT) {
  console.error('⚠ PCB_AUTO_GATE_ROOT 生效（仅测试用）: ' + ROOT);
}

// 15 个设计（与 docs/RECIPES.md 的矩阵一致）
const DESIGNS = [
  'xtal-12m', 'button-led', 'imu-mpu6050', 'i2s-mic', 'i2s-amp',
  'esp32-speaker', 'esp32-imu', 'esp32-button', 'esp32-mic',
  'usbc-port', 'esp32-usbc', 'esp32-usbc-esd',
  'osc-60m', 'osc-ldo', 'osc-20m',
];

const outRoot = join(ROOT, 'out');
if (!existsSync(outRoot)) { console.error('没有 out/ 目录'); process.exit(2); }

// ── 声明的已知回归 baseline ──────────────────────────────────────────
//
// 为什么要有它，见文件头注释。一句话：不让套件长期红着，也不让新回归溜过去。
const baselineArg = process.argv.includes('--baseline')
  ? process.argv[process.argv.indexOf('--baseline') + 1]
  : null;
const baselinePath = baselineArg ? resolve(ROOT, baselineArg)
  : join(ROOT, 'docs', 'FABCHECK-MATRIX-BASELINE.json');

let baseline = { knownFailures: [] };
let baselineWhy = '';
if (existsSync(baselinePath)) {
  try {
    const j = JSON.parse(readFileSync(baselinePath, 'utf8'));
    // 形状校验：错了就说，不要静默当成空基线（空基线会让所有存量失败变成「新回归」）
    if (!j || !Array.isArray(j.knownFailures)) throw new Error('缺 knownFailures 数组');
    baseline = j;
  } catch (e) {
    baselineWhy = `基线文件读不了（${String((e && e.message) || e).slice(0, 100)}）`;
  }
} else if (baselineArg) {
  // 显式给了路径却不存在 → 这是调用错误，不是「没有基线」
  console.error(`✗ 指定的基线文件不存在: ${baselinePath}`);
  process.exit(2);
}
const declared = new Map((baseline.knownFailures || []).map((x) => [String(x.design), x]));



/** 用 _design.snapshot.json 的 name 精确找最新产物目录。 */
function findRunDir(designName) {
  const designPath = join(ROOT, 'designs', designName + '.json');
  if (!existsSync(designPath)) return null;
  const want = JSON.parse(readFileSync(designPath, 'utf8'));
  const names = new Set([want.name, want.friendly].filter(Boolean));

  let best = null, bestM = 0;
  for (const d of readdirSync(outRoot)) {
    if (d.startsWith('_')) continue;
    const sub = join(outRoot, d);
    const snap = join(sub, '_design.snapshot.json');
    const rj = join(sub, '_run.json');
    if (!existsSync(snap) || !existsSync(rj)) continue;
    let s;
    try { s = JSON.parse(readFileSync(snap, 'utf8')); } catch { continue; }
    if (!names.has(s.name)) continue;
    const m = Date.parse(JSON.parse(readFileSync(rj, 'utf8')).generatedAt || 0) || 0;
    if (m >= bestM) { bestM = m; best = sub; }
  }
  return best;
}

const rows = [];
let bad = 0;
let envErr = 0;
let notMeasured = 0;

console.log('板型可下单性回归矩阵');
console.log('='.repeat(78));

for (const name of DESIGNS) {
  const dir = findRunDir(name);
  if (!dir) {
    // 「没样本」不是「发现失败」：单独计数，最后归到退出码 2。
    rows.push({ name, verdict: '无产物', ok: null, notMeasured: true });
    notMeasured++;
    console.log(`  ${name.padEnd(16)} 无产物（没量成，不计入失败）`);
    continue;
  }

  // fabcheck：可下单唯一权威
  let fc = -1;
  try {
    execFileSync(process.execPath, [join(ROOT, 'scripts', 'fabcheck.js'), dir, '--quiet'],
      { encoding: 'utf8', timeout: 180000, stdio: 'pipe' });
    fc = 0;
  } catch (e) {
    const code = e.status;
    // fabcheck 契约：0 可下单 / 1 有阻断 / 2 调用错误
    if (code === 2) { envErr++; fc = 2; } else fc = code === undefined ? -1 : code;
  }

  // gates
  let g = {};
  try { g = JSON.parse(readFileSync(join(dir, '_run.json'), 'utf8')).gates || {}; } catch { g = {}; }

  const leaves = g.drcLeafCount;
  const route = g.routeState;
  const expOk = g.exportsOk, expTot = g.exportsTotal;
  const addOk = g.addExportsOk, addTot = g.addExportsTotal;
  // ── 安装孔：不是「文件在不在」，是「孔数对不对」──────────────────
  // ⚠ 这里原来只检查 zip 里有没有 `Drill_NPTH_Through.DRL` 这个成员。
  //   那是**假绿**：EDA 导出器自己就会写这个文件（TYPE-C 的 Ø0.6 定位脚就在里面），
  //   所以一块一个安装孔都没注入的板，照样报 NPTH=Y。
  //   更糟的是这个 `npth` 当时**没进入 `ok` 判定**（下面那行 ok 里没有它），
  //   于是「有没有安装孔」对矩阵结论毫无影响，纯粹是个装饰性输出。
  //
  // 现在改成**交叉核对**：用当前规划器算出这块板应该有几个 Ø3.2 孔，
  // 再数钻孔文件里真有幾個 Ø3.2 孔，两者必须相等。
  // 这条断言能抓两类真问题：
  //   ① 规划变了但钻孔文件没重新注入（陈旧产物）
  //   ② 注入器写坏了（少写/多写/刀号错档）
  // 允许 holes=0 —— 那是「板角被元件占满，整板不放孔」的合法结论，
  // 但必须是**规划说 0 且文件里也 0**，而不是「规划有 4 个、文件里 0 个」。
  let npthMount = null;   // 钻孔文件里真实的 Ø3.2 孔数；null = 读不到
  let expectMount = null; // 规划说的孔数
  let npth = false;
  let npthWhy = '';
  try {
    const p = join(dir, 'Gerber.zip');
    if (existsSync(p)) {
      const r = execFileSync('python', ['-c', `
import zipfile,sys,re,json
z=zipfile.ZipFile(sys.argv[1])
name='Drill_NPTH_Through.DRL'
if name not in z.namelist():
    print(json.dumps({'member':False,'mount':0})); sys.exit(0)
t=z.read(name).decode('utf-8','replace')
dia={}; cur=None; n=0
for line in t.split(chr(10)):
    s=line.strip()
    m=re.match(r'^T(\\d+)C([\\d.]+)$',s)
    if m: dia[int(m.group(1))]=float(m.group(2)); continue
    m=re.match(r'^T(\\d+)$',s)
    if m: cur=int(m.group(1)); continue
    m=re.match(r'^X-?[\\d.]+Y-?[\\d.]+$',s)
    if m and cur is not None and abs(dia.get(cur,-1)-3.2)<1e-6: n+=1
print(json.dumps({'member':True,'mount':n}))
`, p], { encoding: 'utf8', timeout: 30000 });
      const info = JSON.parse(r.trim().split('\n').pop());
      npth = info.member;
      npthMount = info.mount;
    } else {
      npthWhy = '没有 Gerber.zip';
    }
  } catch (e) {
    // 读不到 ≠ 没有孔。按环境问题记，不能悄悄当成「0 个孔」。
    npthWhy = '读 Gerber.zip 失败: ' + String((e && e.message) || e).slice(0, 120);
    envErr = (envErr || 0) + 1;
  }

  // 规划值：用与注入器同一个规划器算
  try {
    const { planWithKeepout, compsFromRunDir } = await import('../scripts/mounting-holes.mjs');
    const run = JSON.parse(readFileSync(join(dir, '_run.json'), 'utf8'));
    const plan = planWithKeepout({ design: run, run, comps: compsFromRunDir(dir) });
    expectMount = plan.ok ? (plan.holes ? plan.holes.length : 0) : null;
    if (expectMount === null) npthWhy = npthWhy || ('规划失败: ' + plan.why);
  } catch (e) {
    expectMount = null;
    npthWhy = npthWhy || ('规划器不可用: ' + String((e && e.message) || e).slice(0, 120));
  }

  const npthOk = npthMount !== null && expectMount !== null && npthMount === expectMount;

  const ok = fc === 0 && leaves === 0 && route === 'completed'
    && expOk === expTot && expTot === 6
    && addOk === addTot && addTot === 2
    && npthOk;                       // ← 安装孔现在是真判据，不再是装饰
  if (!ok) bad++;

  const npthCell = npthOk
    ? `Y(${npthMount}/${expectMount})`
    : (npthMount === null ? '?读不到' : `✗(${npthMount}/${expectMount})`);
  rows.push({
    name, dir: dir.replace(ROOT + '\\', ''), fc, leaves, route, expOk, expTot,
    addOk, addTot, npth, npthMount, expectMount, npthOk, ok,
  });
  console.log(`  ${name.padEnd(16)} fabcheck=${fc}  leaves=${leaves}  route=${route}  `
    + `exp=${expOk}/${expTot}  add=${addOk}/${addTot}  NPTH=${npthCell}  ${ok ? '✓' : '✗'}`);
  if (!npthOk && npthWhy) console.log(`      ⚠ ${npthWhy}`);
}

console.log('='.repeat(78));
const pass = rows.filter((r) => r.ok).length;
console.log(`可下单: ${pass} / ${DESIGNS.length}`);
const withHoles = rows.filter((r) => (r.npthMount || 0) > 0).length;
const zeroHoles = rows.filter((r) => r.expectMount === 0 && r.npthMount === 0).length;
const totalHoles = rows.reduce((a, r) => a + (r.npthMount || 0), 0);
console.log(`安装孔：${withHoles} 块有孔 / ${zeroHoles} 块规划为不放孔 / 共 ${totalHoles} 个 Ø3.2 孔`
  + `（分母 ${DESIGNS.length}，交叉核对「规划孔数 === 钻孔文件孔数」）`);
console.log('  不放孔不是缺陷：板角被元件占用或只剩共线孔时，planWithKeepout 会判定不放。'
  + '见 docs/MOUNTING-HOLES.md §6。');

const failingNames = rows.filter((x) => x.ok === false).map((x) => x.name);
const verdict = decideMatrix({
  total: DESIGNS.length,
  notMeasured,
  envErr,
  failing: failingNames,
  declaredNames: [...declared.keys()],
});

console.log('');
if (baselineWhy) console.error(`⚠ ${baselineWhy} —— 按「没有基线」处理，所有失败都算未声明`);
if (verdict.declaredFailures.length) {
  console.log(`⚠ ${verdict.declaredFailures.length} 个已知回归（已在基线里声明，不计入失败）：`);
  for (const n of verdict.declaredFailures) {
    const d = declared.get(n) || {};
    console.log(`    ${n.padEnd(16)} ${d.why || '(未写原因)'}`);
    if (d.trackedIn) console.log(`    ${''.padEnd(16)} 追踪: ${d.trackedIn}`);
  }
}
if (verdict.stale.length) {
  console.log(`⚠ 基线里有 ${verdict.stale.length} 条已经不再失败，请把它从 ${baselinePath.replace(ROOT + '\\', '')} 删掉：`
    + ' ' + verdict.stale.join(', '));
  console.log('  （基线只是「已知存量」的记账，不是免罪符；它必须随修复一起缩小）');
}

if (verdict.code !== 0) {
  console.error(`\n✗ ${verdict.why}`);
  if (verdict.undeclared.length) {
    for (const n of verdict.undeclared) {
      const r = rows.find((x) => x.name === n) || {};
      console.error(`    ${n.padEnd(16)} fabcheck=${r.fc} leaves=${r.leaves} route=${r.route} `
        + `exp=${r.expOk}/${r.expTot} add=${r.addOk}/${r.addTot} NPTH=${r.npthMount}/${r.expectMount}`);
    }
    console.error('  这是**新**回归：要么修它，要么在基线里显式声明并写清原因与追踪位置。');
  }
  process.exit(verdict.code);
}
console.log('\nFABCHECK-MATRIX=PASS');
process.exit(0);
