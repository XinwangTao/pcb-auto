#!/usr/bin/env node
/**
 * 禁布区「声明 → 建成」一致性闸门 —— 声明了不等于做到了。
 *
 * ── 为什么需要（本轮实测出的一个真修复）──────────────────────────────
 *
 * 第 24 轮在 `ESP32S3_Wireless_Mic_V3` 上验证 smoke：给设计加 3 条
 * `_copperVoids`（2 个 TYPE-C 的 0.6mm NPTH 定位柱 + 1 个 MEMS 封装开口），
 * 重新构建后：
 *
 * | 构建 | 板尺寸 | DRC 叶子 | 其中 Slot Region | copperVoids |
 * |---|---|---|---|---|
 * | 2026-11-26（无任何机制） | 1625×4625 | 33 | **10** | 无 |
 * | 2026-12-08T03:16（只修天线） | 1625×3700 | 18 | **3** | 无 |
 * | 2026-12-08T03:41（加 3 条禁布区） | 1625×3700 | **7** | **0** | **3/3 建成** |
 *
 * `Slot Region to Track` 从 10 → 3 → **0**。这是 `_copperVoids` 机制第一次
 * 在 NPTH 定位柱上被**构建验证**（§9.11 只在 esp32-usbc 上做过，
 * §9.18 的 USBC_Power_ESD 对照实验则证明那次是假阴性）。
 *
 * ── 但「声明了 3 条、遥测说 built 3」还不够 ─────────────────────────
 *
 * 本仓库已经被「声明了就等于做到了」坑过多次。这条闸门要求：
 *
 *   ① 每条声明都必须有对应的建成记录（declared === built + skipped，
 *      且 built 条目的 box 与声明逐字段相符）—— **不许 built 数对了但盒子是错的**
 *   ② 建成的盒子不许压住焊盘（`padsIn === 0`）——
 *      NO_WIRES 会把焊盘出线全部封死，那比原来那条违规严重得多
 *   ③ 声明了 `owner` 的，`ownerCheck` 必须是 `inside`
 *      —— 否则那个盒子保护的是空气
 *   ④ 带 `kind: 'npth-post'` 的盒子必须真的罩住一个钻孔特征
 *      （用 Gerber.zip 的 NPTH/PTH 钻孔文件核对，中心距 ≤ 2.5 mil）
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 通过 / 1 发现不一致 / 2 环境问题或没有样本
 *
 * 用法: node test/coppervoids-built.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_CV_ROOT || join(HERE, '..'));
const OUT = join(ROOT, 'out');
const DESIGNS = join(ROOT, 'designs');
const MIL = 39.3700787;
const CENTER_TOL = 2.5;

function findPython() {
  for (const name of [process.env.PCB_AUTO_PYTHON, 'python', 'python3'].filter(Boolean)) {
    try {
      const r = execFileSync(name, ['-c', 'print(1)'], { encoding: 'utf8', timeout: 30000 });
      if (String(r).trim() === '1') return name;
    } catch { /* 下一个 */ }
  }
  return null;
}
const PY = findPython();
if (!PY) {
  console.error('环境问题：找不到 python —— 解不了 Gerber.zip 核对钻孔，没测成');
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

// ── 设计侧：谁声明了 _copperVoids ──────────────────────────────────
const declared = new Map();   // 设计名 → { voids, file }
for (const f of readdirSync(DESIGNS).filter((x) => x.endsWith('.json') && !x.startsWith('_'))) {
  let j;
  try { j = JSON.parse(readFileSync(join(DESIGNS, f), 'utf8')); } catch { continue; }
  const v = (j._copperVoids || []);
  if (!v.length) continue;
  declared.set(j.name || f.replace(/\.json$/, ''), { voids: v, file: f });
}

console.log('禁布区「声明 → 建成」一致性闸门');
console.log('='.repeat(84));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log(`  designs/ 里声明了 _copperVoids 的设计：${declared.size}`);
console.log('');

if (!declared.size) {
  console.error('✗ 0 个设计声明了 _copperVoids —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}

// ── 产物索引：设计名 → 最新「带 copperVoids 遥测」的目录 ────────────
const latest = new Map();
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  let name = null;
  try {
    const s = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8'));
    name = s.name || null;
  } catch { /* 无快照 */ }
  if (!name) { const m = d.match(/^(.+)-\\d{8}-\\d{6}$/); if (m) name = m[1]; }
  if (!name) continue;

  let cv = null;
  try {
    const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
    const e = (lg.entries || []).find((x) => x && x.s === 'copperVoids');
    if (e && e.v && Number.isFinite(e.v.declared)) cv = e.v;
  } catch { /* 无遥测 */ }
  if (!cv) continue;
  const prev = latest.get(name);
  if (!prev || d > prev.dir) latest.set(name, { dir: d, cv });
}

const rows = [];
let noArtifact = 0;
for (const [name, decl] of declared) {
  const art = latest.get(name);
  if (!art) { noArtifact++; rows.push({ name, decl, art: null }); continue; }
  rows.push({ name, decl, art });
}

const measured = rows.filter((r) => r.art);
console.log(`  有产物且读到 copperVoids 遥测的：${measured.length} / ${declared.size}`
  + `（无带遥测产物的 ${noArtifact} 个，不计入分母）`);
console.log('');
console.log('  设计'.padEnd(30) + '声明'.padEnd(7) + '建成'.padEnd(7) + '跳过'.padEnd(7) + '产物');
console.log('  ' + '-'.repeat(78));
for (const r of rows) {
  if (!r.art) {
    console.log('  ' + String(r.name).slice(0, 28).padEnd(30)
      + String(r.decl.voids.length).padEnd(7) + '—'.padEnd(7) + '—'.padEnd(7) + '（无遥测）');
    continue;
  }
  const cv = r.art.cv;
  const ok = cv.declared === cv.built + cv.skipped;
  console.log('  ' + String(r.name).slice(0, 28).padEnd(30)
    + String(cv.declared).padEnd(7) + String(cv.built).padEnd(7) + String(cv.skipped).padEnd(7)
    + r.art.dir.slice(-15) + (ok ? '' : `  ${C.red}★${C.reset}`));
}
console.log('');

if (!measured.length) {
  console.error('✗ 0 个设计有可核的 copperVoids 遥测 —— 没测成，不是通过');
  process.exit(2);
}

// ── 逐条核对 ───────────────────────────────────────────────────────
let builtOk = 0, builtBad = 0;
const badDetail = [];
let padHits = 0, ownerBad = 0, postChecked = 0, postHit = 0;
const postMiss = [];

for (const r of measured) {
  const cv = r.art.cv;
  const declVoids = r.decl.voids;
  const list = cv.list || [];

  // ① declared === built + skipped
  if (cv.declared !== cv.built + cv.skipped) {
    builtBad++;
    badDetail.push(`${r.name}: declared=${cv.declared} 但 built=${cv.built} + skipped=${cv.skipped}`);
    continue;
  }

  // ①' 每条有 box 的建成记录，必须与某个声明逐字段相符
  for (const it of list) {
    if (!it.box) continue;
    const hit = declVoids.some((v) => Math.abs(v.x0 - it.box[0]) <= 1
      && Math.abs(v.y0 - it.box[1]) <= 1
      && Math.abs(v.x1 - it.box[2]) <= 1
      && Math.abs(v.y1 - it.box[3]) <= 1);
    if (hit) builtOk++;
    else { builtBad++; badDetail.push(`${r.name} #${it.i}: built box ${JSON.stringify(it.box)} 不在任何声明里`); }

    // ② 不许压焊盘
    if (Number(it.padsIn) > 0) {
      padHits++;
      badDetail.push(`${r.name} #${it.i}: 禁布区压住 ${it.padsIn} 个焊盘`);
    }
    // ③a owner 校验（产物自洽）
    if (it.owner && it.ownerCheck && it.ownerCheck !== 'inside') {
      ownerBad++;
      badDetail.push(`${r.name} #${it.i}: owner ${it.owner} ownerCheck=${it.ownerCheck}`);
    }
    // ③b 设计当前声明的 owner 必须与产物遥测记录的一致。
    //
    // 为什么必须单列：`it` 来自**产物遥测**，所以 ③a 只能验证「产物自己说
    // owner 在内部」。如果设计里的 owner 改成 U99 而产物没重建，③a 照样绿
    // —— 用旧证据验证新输入。反向证明的注入② 就是这么暴露这条缺口的。
    const declV = declVoids[it.i];
    const declOwner = declV && declV.owner != null ? String(declV.owner) : null;
    const artOwner = it.owner != null ? String(it.owner) : null;
    if (declOwner !== artOwner) {
      ownerBad++;
      badDetail.push(`${r.name} #${it.i}: 设计声明 owner=${declOwner || '(无)'}`
        + ` 但产物记录 owner=${artOwner || '(无)'} —— 设计改了没重建？`);
    }
  }

  // ④ npth-post 必须罩住真钻孔
  const zip = join(OUT, r.art.dir, 'Gerber.zip');
  if (!existsSync(zip)) continue;
  const posts = declVoids.map((v, i) => ({ v, i })).filter(({ v }) => v.kind === 'npth-post');
  if (!posts.length) continue;
  let holes = [];
  try {
    const body = execFileSync(PY, ['-c', `
import zipfile, sys
z = zipfile.ZipFile(sys.argv[1])
out = []
for nm in ("Drill_NPTH_Through.DRL", "Drill_PTH_Through.DRL"):
    try:
        out.append(z.read(nm).decode("utf-8","replace"))
    except KeyError:
        pass
print("\\n@@@\\n".join(out))
`, zip], { encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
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
  } catch { /* 读不到钻孔 */ }

  for (const { v, i } of posts) {
    postChecked++;
    const cx = (v.x0 + v.x1) / 2, cy = (v.y0 + v.y1) / 2;
    let best = null;
    for (const h of holes) {
      const d = Math.hypot(h.x - cx, h.y - cy);
      if (!best || d < best.d) best = { h, d };
    }
    if (best && best.d <= CENTER_TOL) postHit++;
    else postMiss.push(`${r.name} #${i} [${v.x0},${v.y0},${v.x1},${v.y1}] 最近孔距 ${best ? best.d.toFixed(1) : '?'} mil`);
  }
}

// ── 判据 ───────────────────────────────────────────────────────────
check('① 每个声明都有对应的建成记录，且盒子逐字段相符',
  builtBad === 0 && noArtifact === 0,
  builtBad === 0
    ? `${builtOk} 条全部相符`
    : badDetail.slice(0, 4).join(' | '));

check('② 建成的禁布区不许压住焊盘（否则封死焊盘出线）',
  padHits === 0,
  padHits === 0 ? `${measured.length} 个产物全部 padsIn=0` : `${padHits} 条压住焊盘`);

check('③ 声明了 owner 的，盒子必须在 owner 占位内，且设计声明与产物一致',
  ownerBad === 0,
  ownerBad === 0 ? '全部 inside 且声明一致' : badDetail.filter((x) => /owner/i.test(x)).slice(0, 3).join(' | '));

check('④ kind=npth-post 的盒子必须真的罩住一个钻孔特征（中心距 ≤ 2.5 mil）',
  postMiss.length === 0,
  postMiss.length === 0
    ? (postChecked ? `${postHit} / ${postChecked} 全部命中` : '没有 npth-post 声明，跳过')
    : postMiss.join(' | '));

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    「声明了 3 条、遥测说 built 3」不等于做到了 —— 盒子可能建在错的位置、');
console.log('    可能压住焊盘封死出线、可能罩的是一块空气。');
console.log('    实测收益（Mic_V3）：Slot Region to Track 从 10 → 3 → 0，');
console.log('    DRC 叶子 33 → 18 → 7。这个机制**第一次被构建验证**。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log(`COPPERVOIDS-BUILT=PASS  ${measured.length} 个设计`
  + `（${builtOk} 条盒子逐字段相符、0 压焊盘、0 owner 越界、${postHit}/${postChecked} npth-post 命中钻孔）`);
process.exit(0);
