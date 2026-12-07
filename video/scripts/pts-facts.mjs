#!/usr/bin/env node
/**
 * pts-facts.mjs — 把 PcbToSim 视频里要出现的**每一个数字**从真实产物里抽出来。
 *
 * 为什么要有这个文件
 * -----------------
 * 这条片子的硬规则是「屏幕上每个数字都必须来自产物，不是来自 brief」。
 * 手打在 JSX 里的数字没有任何东西能拦住它漂移：设计 JSON 改了、_run.json 重跑了、
 * 摆放审计多了一条判据，片子看上去照样"正常"，只是数字变成假的。
 * 所以：**JSX 里一个数字都不写**，全部由本脚本从磁盘读出来，写进 src/pts-facts.json，
 * 合成只负责排版。任何一个取数没取到，这里直接 exit 1，而不是留一个占位值。
 *
 * 【钉版：为什么读 out/_pts/pinned/ 而不是原地读】
 * 本仓此刻正有另一轮 DRC 修复在改 designs/mic-esp32s3-v6a-usb.json（实测 20:48 被改过，
 * 计数没变但文件变了），而且新旧构建目录同时在长。视频里的数字必须钉在**某一组确定的文件**
 * 上，否则「跑一遍 TTS、渲一遍 Remotion」的十几分钟里数字就可能变，成片与注释对不上。
 * 所以：第一次运行把用到的每个输入复制到 video/out/_pts/pinned/（并在 PIN.json 记
 * sha256 / size / mtime / 原始相对路径），之后一律读钉版；`--refresh` 才重新钉。
 * 屏幕上引用的路径仍是原始路径（pin 只是取数时的快照，不是改数据）。
 *
 * 只读：本脚本不改 pcb-auto/designs、pcb-auto/scripts、esp32s3-mic-sim。
 * 唯一需要在跑之前生成的输入是 out/_pts/placement-audit.json —— 由
 * `audit-placement.mjs --json` 产出（审计器本身只读，见 make-pts.ps1 第 1 步）。
 *
 * 用法：node video/scripts/pts-facts.mjs [--refresh]
 * 退出码：0 成功 / 1 有断言没过（缺输入、字数变了、判据数变了…）
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(__dirname, '..');
const PCB = path.resolve(VIDEO, '..');
const WS = path.resolve(PCB, '..');
const SIM = path.join(WS, 'esp32s3-mic-sim');
const PIN = path.join(VIDEO, 'out', '_pts', 'pinned');
const PIN_JSON = path.join(PIN, 'PIN.json');
const REFRESH = process.argv.includes('--refresh');

const errors = [];
const fail = (m) => errors.push(m);
const relWs = (p) => path.relative(WS, p).split(path.sep).join('/');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// ── 0. 钉版 ──────────────────────────────────────────────────────────────
const INPUTS = [
  'pcb-auto/designs/mic-esp32s3-v5.json',
  'pcb-auto/designs/mic-esp32s3-v6a-usb.json',
  'pcb-auto/designs/fixes/README.md',
  'pcb-auto/designs/fixes/power.json',
  'pcb-auto/designs/fixes/power.md',
  'pcb-auto/designs/fixes/i2c.json',
  'pcb-auto/designs/fixes/i2c.md',
  'pcb-auto/designs/fixes/usb.json',
  'pcb-auto/designs/fixes/usb.md',
  'pcb-auto/designs/fixes/minor.json',
  'pcb-auto/designs/fixes/minor.md',
  'pcb-auto/designs/fixes/battery.json',
  'pcb-auto/designs/fixes/battery.md',
  'pcb-auto/out/ESP32S3_Wireless_Mic_V6a-20261127-200547/_run-1-smart-fit.json',
  // 收尾用的是这一轮：DRC 归零、fabcheck 退出码 0。旧的 202201 那轮（还剩 3 组）不再进片，
  // 但 `_gates.independent.json` 必须一起钉住 —— 「可下单」这个词的出处就是它。
  'pcb-auto/out/ESP32S3_Wireless_Mic_V6a_V4-20261127-204837/_run.json',
  'pcb-auto/out/ESP32S3_Wireless_Mic_V6a_V4-20261127-204837/_gates.independent.json',
  'esp32s3-mic-sim/video-material/manifest.json',
  'esp32s3-mic-sim/boards/mic-v5/board.json',
];

// 钉版保留原始相对路径：审计器会用 basename 认对象（"mic-esp32s3-v6a-usb.json"），
// 拍平成 a__b.json 会让那条断言误报「对象不对」。整目录树复制对诊断也更直观。
const pinPath = (relInput) => path.join(PIN, ...relInput.split('/'));

function pinAll() {
  fs.mkdirSync(PIN, { recursive: true });
  const manifest = [];
  for (const relIn of INPUTS) {
    const src = path.join(WS, relIn);
    const dst = pinPath(relIn);
    if (!fs.existsSync(src)) { fail(`缺输入：${relIn}`); continue; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (REFRESH || !fs.existsSync(dst)) fs.copyFileSync(src, dst);
    const st = fs.statSync(dst);
    manifest.push({ input: relIn, pinned: relWs(dst), bytes: st.size, sha256: sha256(dst), srcMtime: fs.statSync(src).mtime.toISOString(), pinnedAt: st.mtime.toISOString() });
  }
  fs.writeFileSync(PIN_JSON, JSON.stringify({ generatedAt: new Date().toISOString(), refresh: REFRESH, files: manifest }, null, 2), 'utf8');
  return manifest;
}

const PIN_MANIFEST = pinAll();
const pinByInput = new Map(PIN_MANIFEST.map((x) => [x.input, x]));

/** 钉版里的输入（一律读钉版，不读原地） */
const inp = (relInput) => pinPath(relInput);

const readText = (p) => {
  if (!fs.existsSync(p)) { fail(`缺钉版文件：${relWs(p)}`); return ''; }
  return fs.readFileSync(p, 'utf8');
};
const readJson = (p) => {
  const t = readText(p);
  if (!t) return null;
  try { return JSON.parse(t); } catch (e) { fail(`JSON 解析失败 ${relWs(p)}: ${e.message}`); return null; }
};
const shaOf = (relInput) => (pinByInput.get(relInput) ? pinByInput.get(relInput).sha256.slice(0, 12) : null);

/** 钉住的路径在屏幕上要显示成原始路径（不能写 out/_pts/pinned/… 冒充产物位置） */
const origOf = (relInput) => relInput;

/** 在文本里必须匹配到，否则记一条失败（“量具读不到输入时不许沉默”） */
function must(text, re, what, group = 1) {
  const m = text.match(re);
  if (!m) { fail(`正则没命中（${what}）：${re}`); return null; }
  return m[group];
}
function mustNum(text, re, what, group = 1) {
  const s = must(text, re, what, group);
  if (s === null) return null;
  const v = Number(String(s).replace(/,/g, ''));
  if (!Number.isFinite(v)) { fail(`不是数字（${what}）：${s}`); return null; }
  return v;
}

// ── 1. 设计 JSON：v5 / v6a ────────────────────────────────────────────────
const V5_IN = 'pcb-auto/designs/mic-esp32s3-v5.json';
const V6_IN = 'pcb-auto/designs/mic-esp32s3-v6a-usb.json';
const v5 = readJson(inp(V5_IN));
const v6 = readJson(inp(V6_IN));

const countOf = (arr) => (Array.isArray(arr) ? arr.length : NaN);
function boardFacts(design, relInput) {
  if (!design) return null;
  const c = countOf(design.components);
  const k = countOf(design.connections);
  if (!Number.isFinite(c) || !Number.isFinite(k)) { fail(`${relInput} 的 components/connections 不是数组`); return null; }
  // connections 的形状是 [designator, pin, net]
  const nets = new Set((design.connections || []).map((row) => (Array.isArray(row) ? row[2] : null)).filter(Boolean));
  return {
    file: origOf(relInput),
    sha256_12: shaOf(relInput),
    name: design.name,
    components: c,
    connections: k,
    nets: nets.size,
    boardMil: [design.boardWidthMil, design.boardHeightMil],
  };
}
const boardV5 = boardFacts(v5, V5_IN);
const boardV6 = boardFacts(v6, V6_IN);

// ── 2. 合并日志（哪些件被加进来 / 改值 / 改网）──────────────────────────
let mergeActions = [];
if (v6 && Array.isArray(v6._mergeLog)) {
  mergeActions = v6._mergeLog.map(String);
} else {
  fail('v6a 缺 _mergeLog');
}
const addedRefs = mergeActions.filter((s) => s.includes('] + '));
const removedRefs = mergeActions.filter((s) => s.includes('] - '));
const changedRefs = mergeActions.filter((s) => s.includes('] ~ '));
if (addedRefs.length + removedRefs.length + changedRefs.length !== mergeActions.length) {
  fail(`_mergeLog 有 ${mergeActions.length - addedRefs.length - removedRefs.length - changedRefs.length} 行认不出是 + / - / ~`);
}

// ── 3. 五个补丁：数量、合入状态、电池阻塞原因 ────────────────────────────
const FIXES_DIR = 'pcb-auto/designs/fixes';
const patchNames = ['power', 'i2c', 'usb', 'minor', 'battery'];
for (const n of patchNames) {
  if (!fs.existsSync(inp(`${FIXES_DIR}/${n}.json`))) fail(`缺补丁 ${FIXES_DIR}/${n}.json`);
  if (!fs.existsSync(inp(`${FIXES_DIR}/${n}.md`))) fail(`缺补丁说明 ${FIXES_DIR}/${n}.md`);
}
const fixesReadme = readText(inp(`${FIXES_DIR}/README.md`));
const tableRows = fixesReadme.split(/\r?\n/).filter((l) => l.startsWith('| `'));
const mergedRows = tableRows.filter((l) => l.includes('✅'));
const blockedRows = tableRows.filter((l) => l.includes('❌'));
if (mergedRows.length !== 4 || blockedRows.length !== 1) {
  fail(`fixes/README 表格应是 4 合入 / 1 阻塞，实到 ${mergedRows.length} / ${blockedRows.length}`);
}
const blockedReasonRaw = must(fixesReadme, /(`?TPS63031`?\s*的 SON-10 引脚序号)/, '电池阻塞原因');
const blockedReason = blockedReasonRaw ? blockedReasonRaw.replace(/`/g, '') : null;
if (!blockedReason && fixesReadme.includes('TPS63031')) {
  fail('fixes/README 里提到 TPS63031 但没命中「SON-10 引脚序号」那句，不允许猜原因');
}

// ── 4. 三条缺陷的数字（全部从补丁文档里按正则取，不手打）─────────────────
const i2cMd = readText(inp(`${FIXES_DIR}/i2c.md`));
const powerMd = readText(inp(`${FIXES_DIR}/power.md`));
const minorMd = readText(inp(`${FIXES_DIR}/minor.md`));

const i2c = {
  file: `${FIXES_DIR}/i2c.md`,
  sha256_12: shaOf(`${FIXES_DIR}/i2c.md`),
  rpuKohm: mustNum(i2cMd, /RPU = (\d+) kΩ typ/, '内部上拉 RPU'),
  cbPf: mustNum(i2cMd, /Cb≈([\d.]+) pF/, '总线电容 Cb'),
  riseNs: mustNum(i2cMd, /上升时间 \*\*≈(\d+) ns\*\*/, '内部上拉上升时间'),
  limitNs: mustNum(i2cMd, /限值是 \*\*(\d+) ns/, '400 kHz 上升时间限值'),
  overTimes: mustNum(i2cMd, /超 ([\d.]+) 倍/, '超限倍数'),
  patchKohm: mustNum(i2cMd, /R6\/R7 = (\d+) kΩ/, '补丁上拉阻值'),
  patchRiseNs: mustNum(i2cMd, /tr≈\*\*(\d+) ns\*\*/, '补丁后上升时间'),
  why: must(i2cMd, /(U5 是裸 die，不是模块)/, 'U5 是裸 die'),
};
if (i2c.rpuKohm && i2c.cbPf) {
  const tr = 0.8473 * i2c.rpuKohm * 1e3 * i2c.cbPf * 1e-12 * 1e9;
  i2c.riseNsRecomputed = +tr.toFixed(1);
  if (i2c.riseNs && Math.abs(tr - i2c.riseNs) > 2) {
    fail(`内部上拉上升时间复算 ${tr.toFixed(1)} ns 与文档 ${i2c.riseNs} ns 对不上（容差 2 ns）`);
  }
  if (i2c.limitNs) {
    const ratio = tr / i2c.limitNs;
    i2c.overRatioRecomputed = +ratio.toFixed(2);
    if (i2c.overTimes && Math.abs(ratio - i2c.overTimes) > 0.06) {
      fail(`超限倍数复算 ${ratio.toFixed(2)} 与文档 ${i2c.overTimes} 对不上（容差 0.06）`);
    }
  }
}

const power = {
  file: `${FIXES_DIR}/power.md`,
  sha256_12: shaOf(`${FIXES_DIR}/power.md`),
  requiredUf: mustNum(powerMd, /一颗 0\.1 uF 和 (\d+) uF/, '数据表要求的 VDD 旁路'),
  presentUf: mustNum(powerMd, /本板 ([\d.]+) uF 有/, '板上已有的旁路电容'),
  nearestMil: mustNum(powerMd, /C2 在 (\d+) mil/, '最近那颗 10 uF 的距离'),
  nearestMm: mustNum(powerMd, /(\d+) mm 外/, '最近那颗 10 uF 的距离 mm'),
  sharedIcs: mustNum(powerMd, /还要同时服务另外 (\d+) 个 IC/, '共用那颗电容的 IC 数'),
  presentMil: mustNum(powerMd, /距 U3 边缘 ([\d.]+) mil/, '板上那颗 0.1 uF 距 U3 的边缘距离'),
  patch: must(powerMd, /(C11 = 10 uF)/, '补丁电容'),
};
if (power.nearestMil !== null) {
  const mm = +(power.nearestMil * 0.0254).toFixed(1);
  power.nearestMmRecomputed = mm;
  if (power.nearestMm !== null && Math.abs(mm - power.nearestMm) > 0.3) {
    fail(`${power.nearestMil} mil 换算 ${mm} mm 与文档 ${power.nearestMm} mm 对不上（容差 0.3）`);
  }
}

const minor = {
  file: `${FIXES_DIR}/minor.md`,
  sha256_12: shaOf(`${FIXES_DIR}/minor.md`),
  ledMaTyp: mustNum(minorMd, /VF=2\.85 V→[^\n]*?= ([\d.]+) mA/, 'LED 典型电流'),
  ledMaMin: mustNum(minorMd, /([\d.]+)~[\d.]+ mA/, 'LED 电流下限'),
  ledMaMax: mustNum(minorMd, /[\d.]+~([\d.]+) mA/, 'LED 电流上限'),
  datasheetMa: mustNum(minorMd, /数据表 (\d+) mA 特征点/, '数据表特征点电流'),
  mcdMin: mustNum(minorMd, /只剩约 \*?\*?(\d+)~(\d+) mcd/, '光强下限', 1),
  mcdMax: mustNum(minorMd, /只剩约 \*?\*?(\d+)~(\d+) mcd/, '光强上限', 2),
  patchOhm: mustNum(minorMd, /R1 = (\d+) Ω/, '补丁后 R1'),
};

// ── 5. 摆放审计：对**钉版**的 v6a 现场跑 audit-placement.mjs --json ────────
// 为什么要现场跑而不是读一个旧报告：旧报告可能是对另一版设计跑出来的。
// 审计器只读（不驱动 EDA、不写 designs/），所以这里直接调它、把 stdout 存成带时间戳的产物。
const auditRel = 'pcb-auto/video/out/_pts/placement-audit.json';
const auditPath = path.join(WS, auditRel);
{
  const auditorPath = path.join(PCB, 'scripts', 'audit-placement.mjs');
  const designPinned = inp(V6_IN);
  if (!fs.existsSync(auditorPath)) {
    fail(`缺摆放审计器 ${relWs(auditorPath)}`);
  } else if (fs.existsSync(designPinned)) {
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync(process.execPath, [auditorPath, designPinned, '--json'], {
      cwd: PCB, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    });
    if (r.error) {
      fail(`跑不起来摆放审计器（${r.error.code || r.error.message}）`);
    } else if (r.status !== 0) {
      fail(`摆放审计退出码 ${r.status}（0=全过；1/2 都不许在片子里说全过）`);
    } else if (!r.stdout || !r.stdout.trim().startsWith('{')) {
      fail(`摆放审计 stdout 不是 JSON（前 80 字：${String(r.stdout).slice(0, 80)}）`);
    } else {
      fs.writeFileSync(auditPath, r.stdout, 'utf8');
      console.log(`[pts-facts] 摆放审计已跑：对钉版 ${path.basename(designPinned)} → ${auditRel}`);
    }
  }
}
const audit = readJson(auditPath);
let placement = null;
if (!audit || !audit.summary) {
  fail(`缺摆放审计产物 ${auditRel}（见上一条）`);
} else {
  const s = audit.summary;
  if (s.total !== 14) fail(`摆放审计判据数应为 14，实到 ${s.total}（判据变了，字幕与台词都要改）`);
  if (s.pass !== s.total) fail(`摆放审计没有全过：${s.pass}/${s.total}，不许在片子里说全过`);
  if (audit.design !== 'mic-esp32s3-v6a-usb.json') fail(`摆放审计对象是 ${audit.design}，不是 v6a`);
  placement = {
    source: auditRel,
    sha256_12: audit ? crypto.createHash('sha256').update(fs.readFileSync(auditPath)).digest('hex').slice(0, 12) : null,
    auditor: 'pcb-auto/scripts/audit-placement.mjs --json',
    design: audit.design,
    total: s.total,
    pass: s.pass,
    fail: s.fail,
    failPcb: s.failPcb,
    unknown: s.unknown,
    sizedComps: s.sizedComps,
    board: audit.board,
    pcbRules: audit.rules.filter((r) => r.kind === 'PCB').map((r) => r.id),
    mechRules: audit.rules.filter((r) => r.kind === '机构').map((r) => r.id),
  };
}

// ── 6. DRC：修前 31 组 / 修后 0 组（两次构建的 _run*.json）────────────────
// 【换源记录 2026-11-27 21:0x】原来是 `…V4-20261127-202201`（DRC 还剩 3 组），那一轮之后
// 又跑了一轮：USB1 的两个 0.6 mm NPTH 定位柱对 EDA 的图元索引不可见（npthCount:0，ID 在六个
// 索引里都不解析），路由器把它当空气，5V 从 2–3 mil 的非法缝隙里挤过去。把它们写进
// `_copperVoids` 后 DRC 归零、`fabcheck` 退出码 0。成片的口径因此从「还没到零」改成
// 「到零、可下单、但没打样」，下面那两个断言也随之反向。
const RUN_BEFORE_IN = 'pcb-auto/out/ESP32S3_Wireless_Mic_V6a-20261127-200547/_run-1-smart-fit.json';
const RUN_FINAL_IN = 'pcb-auto/out/ESP32S3_Wireless_Mic_V6a_V4-20261127-204837/_run.json';
const runBefore = readJson(inp(RUN_BEFORE_IN));
const runFinal = readJson(inp(RUN_FINAL_IN));
let drc = null;
if (!runFinal || !runBefore) {
  fail('缺 DRC 的两次 _run*.json');
} else {
  const b = runBefore.gates || {};
  const a = runFinal.gates || {};
  drc = {
    before: b.drcLeafCount,
    beforeTotal: b.drcTotalCount,
    beforeComponents: runBefore.components,
    beforeSource: origOf(RUN_BEFORE_IN),
    beforeSha256_12: shaOf(RUN_BEFORE_IN),
    after: a.drcLeafCount,
    afterTotal: a.drcTotalCount,
    afterSource: origOf(RUN_FINAL_IN),
    afterSha256_12: shaOf(RUN_FINAL_IN),
    passed: a.drcPassed,
    errors: a.errors,
    mismatches: a.mismatches,
    exportsOk: a.exportsOk,
    exportsTotal: a.exportsTotal,
    artifacts: a.artifacts,
    components: runFinal.components,
    connections: runFinal.connections,
  };
  // 【断言反向】成片现在的口径是「DRC 到零、fabcheck 可下单」，所以必须为 0 且 passed。
  // 留着这两条是因为它们是**双向**的：一旦有人把某个修复退回去，成片的话就成了假话。
  if (drc.after !== 0) fail(`DRC 还有 ${drc.after} 组 —— 成片说「降到 0、可下单」，与产物冲突`);
  if (!drc.passed) fail('drcPassed=false —— 成片说「到零」就不成立');
}

  // ── 7. 构建产物清单（Board.pdf / Gerber.zip / …，只记名字与字节）────────
const RUN_FINAL_DIR = 'pcb-auto/out/ESP32S3_Wireless_Mic_V6a_V4-20261127-204837';
let artifacts = null;
{
  const dir = path.join(WS, RUN_FINAL_DIR);
  if (!fs.existsSync(dir)) fail(`缺构建产物目录 ${RUN_FINAL_DIR}`);
  else {
    const files = fs.readdirSync(dir).filter((f) => !f.startsWith('_'));
    artifacts = files
      .map((f) => ({ name: f, bytes: fs.statSync(path.join(dir, f)).size }))
      .sort((x, y) => x.name.localeCompare(y.name));
    const want = ['Board.pdf', 'Gerber.zip', 'BOM.xlsx', 'Netlist.json', 'PnP.csv', 'TestPoints.xlsx'];
    for (const w of want) if (!artifacts.find((x) => x.name === w)) fail(`产物里缺 ${w}`);
    artifacts.count = artifacts.length;
  }
}

// ── 8. 离线仿真器：manifest + board.json + 固件字节数 ────────────────────
const SIM_MAN_IN = 'esp32s3-mic-sim/video-material/manifest.json';
const SIM_BOARD_IN = 'esp32s3-mic-sim/boards/mic-v5/board.json';
const simManifest = readJson(inp(SIM_MAN_IN));
const simBoard = readJson(inp(SIM_BOARD_IN));
const FwPath = path.join(SIM, 'firmware', 'mic-v5.bin');
const fwStat = fs.existsSync(FwPath) ? fs.statSync(FwPath) : null;
let sim = null;
if (!simManifest || !simBoard) {
  fail('缺仿真器 manifest.json / board.json');
} else {
  if (!fwStat) fail('缺固件 esp32s3-mic-sim/firmware/mic-v5.bin');
  const last = simManifest.reports[simManifest.reports.length - 1];
  const pins = simBoard.parts || {};
  const micPin = pins.mic && pins.mic.pins && pins.mic.pins.SD;
  const ampPin = pins.amp && pins.amp.pins && pins.amp.pins.DIN;
  if (!(micPin > 0) || !(ampPin > 0)) fail('board.json 里读不到 mic.SD / amp.DIN 引脚号');
  if (last.hz !== simManifest.amp.hz) fail('最后一行解码频率与功放频率不一致，不许挑一个说');
  sim = {
    source: simManifest.source,
    manifest: origOf(SIM_MAN_IN),
    manifestSha256_12: shaOf(SIM_MAN_IN),
    boardJson: origOf(SIM_BOARD_IN),
    boardSha256_12: shaOf(SIM_BOARD_IN),
    reports: simManifest.reports,
    amp: simManifest.amp,
    rates: simManifest.rates,
    micPin,
    ampPin,
    // 板上其余 I2S 脚也照 board.json 抄下来（画面上那行 UART 自述就由这几个数拼）
    micSck: simBoard.boardPins ? simBoard.boardPins.MIC_SCK : null,
    micWs: simBoard.boardPins ? simBoard.boardPins.MIC_WS : null,
    ampBclk: simBoard.boardPins ? simBoard.boardPins.AMP_BCLK : null,
    ampLrclk: simBoard.boardPins ? simBoard.boardPins.AMP_LRCLK : null,
    micPart: pins.mic.boardPart,
    ampPart: pins.amp.boardPart,
    boardNamed: simBoard.name,
    firmware: fwStat ? { file: 'esp32s3-mic-sim/firmware/mic-v5.bin', bytes: fwStat.size, mtime: fwStat.mtime.toISOString() } : null,
    shots: simManifest.shots.map((s) => ({ file: s.file, note: s.note })),
  };
  if (![sim.micSck, sim.micWs, sim.ampBclk, sim.ampLrclk].every((x) => typeof x === 'number')) {
    fail('board.json 里读不全 MIC_SCK/MIC_WS/AMP_BCLK/AMP_LRCLK，UART 那行就不能拼');
  }
  // 固件启动时自己打的那行（截图里可核对）：用 board.json 的数拼出来，不手写
  sim.uartLine = `I2S_ECHO: mic SD=${sim.micPin} SCK=${sim.micSck} WS=${sim.micWs} | amp DIN=${sim.ampPin} BCLK=${sim.ampBclk} LRCLK=${sim.ampLrclk}`;
}

// ── 9. 还没证明的三件事（每一条都要有产物里的依据）──────────────────────
// 「可下单」这个词不手写：它等于 `_gates.independent.json` 里 fabcheck 那道闸门为 true。
// 本仓 AGENTS.md 的原话是「唯一的权威是 fabcheck 的退出码，不是 _run.json.ok」，
// 而那一轮流水线正是把 fabcheck 的结果写进这个文件的 gates.fabcheck。
const gatesRel = `${RUN_FINAL_DIR}/_gates.independent.json`;
const gates = readJson(inp(gatesRel));
if (!gates) fail(`缺独立闸门证据 ${gatesRel}`);
const orderable = !!(gates && gates.gates && gates.gates.fabcheck === true && gates.finalOk);
if (!orderable) fail('闸门里 fabcheck 不是 true 或 finalOk 不是 true —— 片子里就不能说「可下单」');

const honest = {
  drcRemaining: drc ? drc.after : null,
  drcSource: drc ? drc.afterSource : null,
  orderable,
  orderableSource: `${gatesRel} (gates.fabcheck=${gates.gates.fabcheck}, finalOk=${gates.finalOk}, exitCode=${gates.exitCode})`,
  orderableAt: gates.generatedAt,
  batteryBlocked: blockedReason,
  batterySource: `${FIXES_DIR}/README.md`,
  siliconMeasured: false,
  siliconClaim: '没有样机实测',
  siliconSource: `${FIXES_DIR}/power.md`,
  manufactured: false,
};
if (!powerMd.includes('必须样机实测')) {
  fail('power.md 里找不到「必须样机实测」，收尾卡的「没实测」就失去出处');
}

// ── 10. 屏幕文案（rail / chips）：由上面抽出来的数按固定格式生成 ──────────
const fmtMil = (mil) => `${mil[0]}×${mil[1]} mil`;
const hero = { title: 'PcbToSim', claim: 'AI 画板 → 审计 → 固件 → 离线仿真' };

const rail = {};
const chips = {};
if (boardV5) {
  rail.make = [
    `${boardV5.components} 器件 · ${boardV5.connections} 连接 · ${fmtMil(boardV5.boardMil)}`,
    `源 ${boardV5.file} @${boardV5.sha256_12}`,
  ];
  chips.make = [`${boardV5.components} 器件`, `${boardV5.connections} 连接`];
}
if (boardV5 && boardV6) {
  const dC = boardV6.components - boardV5.components;
  const dK = boardV6.connections - boardV5.connections;
  rail.fixed = [
    `${boardV5.components} → ${boardV6.components} 器件 · ${boardV5.connections} → ${boardV6.connections} 连接`,
    `源 ${boardV6.file} @${boardV6.sha256_12}`,
  ];
  chips.fixed = [`+${dC} 器件`, `+${dK} 连接`];
  if (dC !== 8 || dK !== 20) fail(`28→36 / 115→135 的差值是 +${dC} / +${dK}，与台词里的 8 / 20 不一致`);
}
if (patchNames.length) {
  rail.audit = [
    `${patchNames.length} 个独立审计 · ${mergedRows.length} 合入 · ${blockedRows.length} 阻塞`,
    `源 ${FIXES_DIR}/{${patchNames.join(',')}}`,
  ];
  chips.audit = patchNames;
}
if (mergeActions.length) {
  rail.fix = [
    `合并动作 ${mergeActions.length} 条：+${addedRefs.length} 接线 / -${removedRefs.length} 改网 / ${changedRefs.length} 改值`,
    `源 ${boardV6 ? boardV6.file : '?'} › _mergeLog（断言全过）`,
  ];
}
if (placement) {
  rail.place = [
    `${placement.pass} / ${placement.total} 通过 · [PCB] 不通过 ${placement.failPcb} · 无法判定 ${placement.unknown}`,
    `源 ${placement.source}（${placement.sizedComps} 器件参与几何判定）`,
  ];
  chips.place = [`${placement.pcbRules.length} 条 [PCB]`, `${placement.mechRules.length} 条 [机构]`];
}
if (drc) {
  // 这行的结尾原来写死「还没到 0」。DRC 归零之后那句话就成了假话，所以改成由 `drc.after`
  // 决定的两种口径 —— 数字与措辞不可能再脱节。
  const drcTail = drc.after === 0 ? '已清零' : `剩余 ${drc.after} 组`;
  rail.drc = [
    `违规组 ${drc.before} → ${drc.after}（叶子计数 ${drc.beforeTotal} → ${drc.afterTotal}）· ${drcTail}`,
    `源 ${drc.beforeSource} ／ ${drc.afterSource}`,
  ];
  chips.drc = [`修前 ${drc.before}`, `修后 ${drc.after}`];
}
if (sim) {
  const shotNote = (i) => (sim.shots[i] ? sim.shots[i].note : '');
  rail.sim = [
    `固件 ${(sim.firmware.bytes / 1024).toFixed(0)} KB · 全部资源来自 ${sim.source.replace('http://', '')}`,
    `源 ${sim.firmware.file} · ${sim.boardJson} @${sim.boardSha256_12}`,
  ];
  chips.sim = ['离线', '127.0.0.1'];
  rail.pins = [`麦克风 SD = GPIO${sim.micPin} · 功放 DIN = GPIO${sim.ampPin}`, `源 ${sim.boardJson} @${sim.boardSha256_12}`];
  chips.pins = [`GPIO${sim.micPin}`, `GPIO${sim.ampPin}`];
  const lines = sim.reports.map((r) => r.hz);
  rail.hz = [
    `解出 ${lines.join(' → ')} Hz · peak ${[...new Set(sim.reports.map((r) => r.peak))].join('/')} dBFS · silent 0`,
    `源 ${sim.manifest} › reports`,
  ];
  chips.hz = lines.map((h) => `${h} Hz`);
  chips.hz440 = lines.slice(0, 2).map((h) => `${h} Hz`);
  chips.hz880 = lines.slice(2).map((h) => `${h} Hz`);
  rail.offline = [
    shotNote(3),
    `采样率 ${sim.rates.mic} Hz 双向 · 功放 playing ${sim.amp.hz} Hz ${sim.amp.level} dBFS (${sim.amp.channel})`,
  ];
  chips.offline = [`${sim.rates.mic} Hz`, sim.amp.playing ? 'playing' : 'silent'];
  rail.engine = [shotNote(4), `源 ${sim.manifest} › shots[4]`];
  chips.engine = ['同一引擎'];
  rail.simNote = [shotNote(0), `源 ${sim.manifest} › shots[0]`];
  chips.hook = sim.reports.map((r) => `${r.hz} Hz`);
}
if (i2c.riseNs && i2c.overTimes) {
  rail.i2c = [
    `RPU ${i2c.rpuKohm} kΩ typ（无 Min/Max）· Cb ${i2c.cbPf} pF → tr ${i2c.riseNs} ns`,
    `400 kHz 限值 ${i2c.limitNs} ns → ${i2c.overTimes}×（复算 ${i2c.overRatioRecomputed}×）· 源 ${i2c.file}`,
  ];
  chips.i2c = [`${i2c.overTimes}× 超限`, `补 ${i2c.patchKohm} kΩ → ${i2c.patchRiseNs} ns`];
}
if (power.nearestMm) {
  rail.cap = [
    `数据表：VDD 须就地 0.1 µF + ${power.requiredUf} µF；板上只有 ${power.presentUf} µF`,
    `最近的 ${power.requiredUf} µF 在 ${power.nearestMil} mil ≈ ${power.nearestMm} mm 外 · 源 ${power.file}`,
  ];
  chips.cap = [`缺 ${power.requiredUf} µF`, `${power.nearestMm} mm 外`];
}
if (minor.ledMaTyp) {
  rail.led = [
    `R1 1 kΩ → ${minor.ledMaMin}~${minor.ledMaMax} mA，典型 ${minor.ledMaTyp} mA`,
    `数据表特征点 ${minor.datasheetMa} mA → 约 ${minor.mcdMin}~${minor.mcdMax} mcd · 源 ${minor.file}`,
  ];
  chips.led = [`${minor.ledMaTyp} mA`, `补丁 ${minor.patchOhm} Ω`];
}
if (honest.drcRemaining !== null) {
  // 口径变了（2026-11-27 21:0x）：DRC 已归零、fabcheck 退出码 0 ⇒ 可以说「可下单」，
  // 但绝不能滑到「做出来了」。这一行同时带三个状态：违规 0 / 可下单 / 未打样。
  //
  // 【版式约束，实测两次】Rail 的框是 maxHeight 110 / overflow hidden，第一行 21px、
  // 第二行 19px；写长路径会让第二行折成两行、把正文顶到字幕条上（v3 帧 63.0 s、v4 帧 63.0 s
  // 都能看到 `_gates.independen` + `t.json` 那个断行）。所以第二行只留**目录名 + 文件名**，
  // 完整相对路径在上面的 orderableSource 字段里仍可追溯。
  rail.gaps = [
    `DRC 违规组 ${honest.drcRemaining} · ${honest.orderable ? 'fabcheck 可下单' : '尚不可下单'} · ${honest.manufactured ? '已制造' : '未被制造（未打样）'} · ${honest.siliconClaim}`,
    `源 ${RUN_FINAL_DIR.split('/').pop()} ／ 判据 _gates.independent.json`,
  ];
  chips.gaps = [`DRC ${honest.drcRemaining} 组`, '可下单 · 未打样'];
}
if (honest.batteryBlocked) {
  rail.battery = [`电池版阻塞：${honest.batteryBlocked}`, `源 ${honest.batterySource}`];
  chips.battery = ['电池版阻塞'];
}

// 三条缺陷的「要求 vs 实际」对照表：数字仍全部来自上面抽出来的字段，不另取源
const compare = {
  'def-i2c': [
    ['400 kHz 上升时间限值', `${i2c.limitNs} ns`],
    ['内部 45 kΩ 上拉实测', `${i2c.riseNs} ns`],
    [`补 ${i2c.patchKohm} kΩ 之后`, `${i2c.patchRiseNs} ns`],
  ],
  'def-cap': [
    ['数据表要求 VDD 就地', `0.1 µF + ${power.requiredUf} µF`],
    ['板上实际', `${power.presentUf} µF（C5，距 U3 ${power.presentMil} mil）`],
    [`最近的 ${power.requiredUf} µF`, `${power.nearestMil} mil ≈ ${power.nearestMm} mm`],
  ],
  'def-led': [
    ['数据表特征点', `${minor.datasheetMa} mA`],
    ['1 kΩ 下的典型值', `${minor.ledMaTyp} mA`],
    ['对应光强', `${minor.mcdMin}~${minor.mcdMax} mcd`],
  ],
};

// ── 10.5 文案里出现的每个数字都必须在产物里存在（否则就是手打的假数字）────
// 台词/标题是人工写的，是唯一还可能把数字写错的地方：改了设计 JSON、_run.json 重跑，
// 或者干脆是凭记忆写的「14 条判据」。这里把 beats.json 的文案里所有数字抠出来，
// 逐个对照 pts-facts 里出现过的一切数字（含 SHA、路径、字节数），对不上就 exit 1。
const BEATS_PATH = path.join(VIDEO, 'src', 'pts-beats.json');
let beatsDoc = null;
if (!fs.existsSync(BEATS_PATH)) {
  fail('缺 src/pts-beats.json');
} else {
  try { beatsDoc = JSON.parse(fs.readFileSync(BEATS_PATH, 'utf8')); } catch (e) { fail(`pts-beats.json 解析失败：${e.message}`); }
}
if (beatsDoc) {
  // 把 facts 里出现过的数字全部收进一个集合：数值字段用数字本身，字符串里也抠数字
  const known = new Set();
  const collect = (v) => {
    if (typeof v === 'number') known.add(String(v));
    else if (typeof v === 'string') for (const m of v.match(/\d+(?:\.\d+)?/g) || []) known.add(m);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  collect({ boardV5, boardV6,
    merge: { total: mergeActions.length, added: addedRefs.length, removed: removedRefs.length, changed: changedRefs.length },
    audits: { domains: patchNames, merged: mergedRows.length, blocked: blockedRows.length } });
  collect({ i2c, power, minor, placement, drc, sim, honest, rail, chips });
  const copyStrings = (b) => {
    const v = b.visual || {};
    return [b.title, b.voice, v.bigSub, v.label, ...(Array.isArray(v.barLabels) ? v.barLabels : [])].filter((s) => typeof s === 'string');
  };
  const bad = [];
  for (const b of beatsDoc.beats || []) {
    for (const s of copyStrings(b)) {
      for (const tok of s.match(/\d+(?:\.\d+)?/g) || []) {
        if (!known.has(tok)) bad.push(`${b.id}: 「${s}」里的 ${tok}`);
      }
    }
  }
  if (bad.length) {
    fail(`文案里有 ${bad.length} 个数字在产物里找不到（手打的数字不允许上屏）：\n      ` + bad.join('\n      '));
  }
  const voiced = (beatsDoc.beats || []).filter((b) => b.voice);
  console.log(`[pts-facts] 文案数字闸门：${(beatsDoc.beats || []).length} 个分镜 / ${voiced.length} 句台词，数字全部可回溯`);
}

// ── 11. 落盘 ─────────────────────────────────────────────────────────────
const out = {
  generatedAt: new Date().toISOString(),
  pin: { dir: relWs(PIN), json: relWs(PIN_JSON), refresh: REFRESH, files: PIN_MANIFEST },
  hero,
  boardV5,
  boardV6,
  merge: { total: mergeActions.length, added: addedRefs.length, removed: removedRefs.length, changed: changedRefs.length, actions: mergeActions },
  audits: { patchFiles: patchNames.map((n) => `${FIXES_DIR}/${n}.json`), domains: patchNames, merged: mergedRows.length, blocked: blockedRows.length },
  i2c,
  power,
  minor,
  placement,
  drc,
  artifacts,
  sim,
  honest,
  rail,
  chips,
  compare,
};

const dest = path.join(VIDEO, 'src', 'pts-facts.json');
fs.writeFileSync(dest, JSON.stringify(out, null, 2), 'utf8');

if (errors.length) {
  console.error(`\n[pts-facts] ${errors.length} 条断言没过：`);
  for (const e of errors) console.error('  ✗ ' + e);
  console.error(`[pts-facts] 已写出 ${relWs(dest)}（供排查），但**不要拿去渲染**。`);
  process.exit(1);
}
console.log('[pts-facts] ok（钉版 ' + relWs(PIN) + (REFRESH ? '，本轮重新钉' : '') + '）');
console.log(`  板：v5 ${boardV5.components}/${boardV5.connections}/${boardV5.nets}网 → v6a ${boardV6.components}/${boardV6.connections}/${boardV6.nets}网`);
console.log(`  DRC：${drc.before} → ${drc.after}（passed=${drc.passed}，导出 ${drc.exportsOk}/${drc.exportsTotal}）`);
console.log(`  摆放：${placement.pass}/${placement.total}（[PCB] fail ${placement.failPcb}，${placement.sizedComps} 器件参与）`);
console.log(`  仿真：${sim.reports.map((r) => r.hz).join('→')} Hz，pin ${sim.micPin}/${sim.ampPin}，固件 ${(sim.firmware.bytes / 1024).toFixed(0)} KB`);
console.log(`  缺陷：I2C ${i2c.riseNs} ns / ${i2c.overTimes}× · 旁路电容缺 ${power.requiredUf} µF（${power.nearestMm} mm）· LED ${minor.ledMaTyp} mA`);
console.log(`  → ${relWs(dest)}`);
