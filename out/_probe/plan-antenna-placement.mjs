// 为带天线的模组算出「天线贴板边」的摆放，并检查与其它器件的碰撞。
//
// 为什么单写一个脚本：摆放不能靠眼睛挪。每个候选方案都要能回答
//   · 天线端落在哪条边、悬出多少
//   · 模组本体占多大矩形、压到谁没有
// 决定碰撞用**实测几何**（EDA 导出的 OBJ 里每个连通组件的真实包围盒），
// 不是用名字猜封装尺寸。
//
// 用法: node out/_probe/plan-antenna-placement.mjs <design.json> <runDir>
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { moduleGeom, planAntenna } from '../../scripts/enclosure.mjs';

const MM_PER_MIL = 0.0254;
const toMil = (mm) => Math.round(mm / MM_PER_MIL);
const toMm = (mil) => mil * MM_PER_MIL;

function readPnp(dir) {
  const p = join(dir, 'PnP.csv');
  if (!existsSync(p)) return [];
  const raw = readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const idx = (n) => head.indexOf(n);
  const iDes = idx('designator'), iDev = idx('device'), iFp = idx('footprint');
  const iX = idx('mid x'), iY = idx('mid y'), iRot = idx('rotation');
  return lines.slice(1).map((l) => {
    const c = l.split(',');
    const rot = iRot >= 0 ? Number(c[iRot]) : NaN;
    return {
      des: (c[iDes] || '').trim(), device: (c[iDev] || '').trim(),
      footprint: (c[iFp] || '').trim(),
      x: Number(c[iX]), y: Number(c[iY]),
      rot: Number.isFinite(rot) ? ((rot % 360) + 360) % 360 : null,
    };
  });
}

// 各封装的保守外形尺寸（mm）。只用在这一处碰撞预检；命中不到就说「不知道」，
// 不用默认值冒充 —— 默认值会让「没压到」变成假的。
// 注意：EDA 导出的封装名是 `C0603` / `R0402` / `C0805`（带字母前缀），
// 第一版只写 `\b0603\b` 结果一个都没匹配上，8 个器件全被当成「尺寸未知」。
const SIZE = [
  [/C0[46]03|R0[46]03|\b0603\b/i, 1.8, 1.0],
  [/C0805|R0805|\b0805\b/i, 2.2, 1.4],
  [/C0402|R0402|\b0402\b/i, 1.2, 0.7],
  [/SOT-223/i, 7.0, 3.6],
  [/SW-SMD_L4\.0/i, 5.2, 3.4],
  [/HDR-TH_10P/i, 25.4, 2.6],
  [/TYPE-C/i, 9.0, 7.9],
];
function sizeOf(fp) {
  for (const [re, w, h] of SIZE) if (re.test(fp)) return { w, h };
  return null;
}

function rectOf(p) {
  // rot 90/270 交换宽高
  const s = sizeOf(p.footprint);
  if (!s) return null;
  const swap = p.rot === 90 || p.rot === 270;
  const w = swap ? s.h : s.w, h = swap ? s.w : s.h;
  return { x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - h / 2, y1: p.y + h / 2 };
}

const overlap = (a, b, pad = 0.3) =>
  !(a.x1 + pad <= b.x0 || b.x1 + pad <= a.x0 || a.y1 + pad <= b.y0 || b.y1 + pad <= a.y0);

function main() {
  const designPath = process.argv[2];
  const runDir = process.argv[3];
  const D = JSON.parse(readFileSync(designPath, 'utf8'));
  // ⚠ 板框必须取**产物**的实测值，不能取设计文件的声明值。
  // 实测：designs/esp32-usbc.json 声明 35.560×27.940，而产物实际是
  // 44.450×34.925 —— 重试阶梯 expand-1.25x 扩了板却没回写设计文件
  // （35.56×1.25=44.45 ✓，27.94×1.25=34.925 ✓）。用声明值算，所有
  // 「距板边」都会偏小 1/5，候选方案全被判成「不在板内」。
  let W = null, H = null, boardSrc = '';
  const runJson = join(runDir, '_run.json');
  if (existsSync(runJson)) {
    const r = JSON.parse(readFileSync(runJson, 'utf8'));
    if (r.boardWidthMil && r.boardHeightMil) {
      W = toMm(r.boardWidthMil); H = toMm(r.boardHeightMil);
      boardSrc = `产物实测 _run.json（设计文件声明 ${D.boardWidthMil}×${D.boardHeightMil} mil）`;
    }
  }
  if (!W) {
    const pf = join(runDir, 'enclosure', 'proof.json');
    if (existsSync(pf)) {
      const p = JSON.parse(readFileSync(pf, 'utf8'));
      W = p.plan.boardMm.w; H = p.plan.boardMm.h;
      boardSrc = 'enclosure/proof.json';
    }
  }
  if (!W) {
    if (!D.boardWidthMil) { console.error('拿不到板框'); process.exit(2); }
    W = toMm(D.boardWidthMil); H = toMm(D.boardHeightMil);
    boardSrc = '设计文件声明值（⚠ 可能与实际产物不符）';
  }
  const pnp = readPnp(runDir);

  console.log(`  ${designPath}`);
  console.log(`  板 ${W.toFixed(3)} × ${H.toFixed(3)} mm   来源: ${boardSrc}`);
  console.log(`  PnP ${pnp.length} 行`);

  const mods = pnp.filter((p) => moduleGeom(p.footprint + ' ' + p.device));
  if (!mods.length) { console.log('  没有带天线模组'); return; }
  const mod = mods[0];
  const g = moduleGeom(mod.footprint + ' ' + mod.device);
  console.log(`  模组 ${mod.des} @ (${mod.x.toFixed(3)}, ${mod.y.toFixed(3)}) rot=${mod.rot}`);
  console.log(`  几何 ${g.src}`);

  const before = planAntenna({ pnp, boardMm: { w: W, h: H } });
  for (const m of before.modules) {
    console.log(`  当前 天线朝 ${m.antennaSide}，埋深 ${m.tipToEdge} mm（${m.verdict}）`);
  }

  // 其它器件矩形（排除模组本身）
  const others = pnp.filter((p) => p.des !== mod.des)
    .map((p) => ({ ...p, r: rectOf(p) }))
    .filter((p) => p.r);
  const unknown = pnp.filter((p) => p.des !== mod.des && !sizeOf(p.footprint));
  if (unknown.length) {
    console.log(`  ⚠ ${unknown.length} 个器件封装不在尺寸表里，碰撞预检对它们无效：`
      + unknown.map((u) => `${u.des}(${u.footprint})`).join(' '));
  }

  // 候选：绕 Z 旋转 0/90/180/270，沿天线方向平移使天线端落位
  const OVERHANG_MM = 0.5;         // 允许天线端悬出 0.5mm（Espressif 推荐悬出）
  const cands = [];
  for (const rot of [0, 90, 180, 270]) {
    // 天线方向：局部 +Y，逆时针转 rot
    const ang = ((rot + 90) % 360 + 360) % 360;
    const side = [{ s: '+X', a: 0 }, { s: '+Y', a: 90 }, { s: '-X', a: 180 }, { s: '-Y', a: 270 }]
      .reduce((b, c) => {
        const d = Math.abs(((c.a - ang + 540) % 360) - 180);
        return d < b.d ? { s: c.s, d } : b;
      }, { s: '+Y', d: 999 }).s;

    // 模组本体矩形（未平移）：半宽/半长取决于 rot
    const alongY = (side === '+Y' || side === '-Y');
    const halfW = alongY ? g.halfW : (g.antTip + g.back) / 2;
    const halfL = alongY ? (g.antTip + g.back) / 2 : g.halfW;

    // 沿天线方向：把天线端放到「板边 − OVERHANG」
    let dPad;
    let nx = mod.x, ny = mod.y;
    if (side === '+X') { dPad = W - mod.x; nx = W + OVERHANG_MM - g.antTip; }
    if (side === '-X') { dPad = mod.x; nx = -OVERHANG_MM + g.antTip; }
    if (side === '+Y') { dPad = -mod.y; ny = -OVERHANG_MM - g.antTip; }
    if (side === '-Y') { dPad = H + mod.y; ny = -H + OVERHANG_MM + g.antTip; }

    // 垂直方向：旋转会交换宽高，原坐标可能让本体探出板外（实测板B rot=90
    // 时 y 上沿到 +1.55 > 0）。必须把垂直坐标钳进板内，否则会把一个
    // 本来可行的方案误判成「不在板内」。
    // 坐标系：x ∈ [0, W]，y ∈ [−H, 0]（PCB 系，Y 向下为负）。
    if (alongY) {
      // 长轴沿 Y ⇒ 垂直方向是 X
      nx = Math.min(Math.max(nx, halfW), W - halfW);
    } else {
      // 长轴沿 X ⇒ 垂直方向是 Y
      ny = Math.min(Math.max(ny, -H + halfW), -halfW);
    }

    // 平移后的本体矩形（真实不对称跨度：天线侧 antTip、后端 back）
    const r = {
      x0: nx - (alongY ? g.halfW : g.antTip),
      x1: nx + (alongY ? g.halfW : g.back),
      y0: ny - (alongY ? g.antTip : g.halfW),
      y1: ny + (alongY ? g.back : g.halfW),
    };
    // rot 180/270 时 antTip 朝负方向，跨度要换过来
    if (side === '-X') { r.x0 = nx - g.antTip; r.x1 = nx + g.back; }
    if (side === '-Y') { r.y0 = ny - g.antTip; r.y1 = ny + g.back; }

    const inBoard = r.x0 >= -0.6 && r.x1 <= W + 0.6 && r.y0 >= -H - 0.6 && r.y1 <= 0.6;
    const hits = others.filter((o) => overlap(r, o.r));
    const shift = Math.hypot(nx - mod.x, ny - mod.y);
    cands.push({ rot, side, nx, ny, r, inBoard, hits, shift, dPad });
  }

  cands.sort((a, b) => (a.hits.length - b.hits.length) || (a.shift - b.shift));
  console.log('\n  候选方案（按碰撞数、位移排序）：');
  for (const c of cands) {
    const tag = c.hits.length ? `撞 ${c.hits.map((h) => h.des).join(',')}` : '无碰撞';
    console.log(`    rot=${String(c.rot).padEnd(3)} 天线朝 ${c.side.padEnd(2)} `
      + `中心→(${c.nx.toFixed(2)}, ${c.ny.toFixed(2)}) 位移 ${c.shift.toFixed(2)}mm `
      + `板内=${c.inBoard ? 'Y' : 'N'} ${tag}`);
  }

  const best = cands.find((c) => !c.hits.length && c.inBoard);
  if (!best) { console.log('\n  ✗ 没有既无碰撞又在板内的方案 —— 需要人工重新布局'); return; }
  console.log(`\n  ★ 建议：${mod.des} rot=${best.rot} @ (${best.nx.toFixed(3)}, ${best.ny.toFixed(3)}) mm`);
  console.log(`    = mil (${toMil(best.nx)}, ${toMil(best.ny)})   天线朝 ${best.side}`);
}

main();
