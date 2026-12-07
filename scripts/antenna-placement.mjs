// 给带天线模组的板生成 _placement（显式摆放），使天线端贴到板边。
//
// ── 为什么走 _placement 而不是改 pipeline3.js ────────────────────────
//   ① pipeline3.js 正被另一个会话重写，动它会撞车（一文件一写者）；
//   ② 显式模式会**整段跳过 autoLayout**，所以表里要把所有器件坐标都写全；
//   ③ 表里的坐标**取自当前已交付产物的 PnP**，逐位照抄，只覆盖必须动的
//      —— 其余器件一个微米都没动，diff 只落在模组与挡路件上。
//
// 坐标口径（用 mic-esp32s3-v6a-usb 的 36/36 条对照钉死）：
//   _placement 用 mil、y 与 PnP 同号（向下为负）；1 mil = 0.0254 mm。
//   板内区域：x ∈ [0, W]，y ∈ [−H, 0]（PCB 系，y=0 是板的上边）。
//
// ── 模组几何 ────────────────────────────────────────────────────────
// PnP 的 Mid X/Y 是**焊盘中心**，不是模组几何中心。模组沿长轴不对称：
//   焊盘中心 → 天线端 = antTip      焊盘中心 → 后端 = back
//   两者之和 = 模组长轴（C3-WROOM-02：13.10 + 6.90 = 20.00 ✓ 与 EDA OBJ 包围盒闭合）
//
// ⚠ 第一版这里错过两次，都是符号：
//   （a）把「天线端」与「后端」写反 ⇒ 本体矩形整体偏 6.2mm，碰撞判定全错；
//   （b）±Y 的悬出符号写反 ⇒ 天线端没贴到板边，反而埋进板内 1mm。
//   所以这一版用**外向单位向量**算落位与矩形，不再手写 ±。
//
// 用法:
//   node scripts/antenna-placement.mjs <design.json> <runDir> [--apply]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { moduleGeom } from './enclosure.mjs';
import { readPnp } from './pnp-io.mjs';
import { netsFromConnections, mstByNet, compareMst } from './place-mst.mjs';

const MM_PER_MIL = 0.0254;
const toMil = (mm) => Math.round(mm / MM_PER_MIL);
const toMm = (mil) => mil * MM_PER_MIL;
const OVERHANG_MM = 0.5;        // 天线端悬出板边 0.5mm（Espressif 推荐悬出）

// 封装外形尺寸（mm），只用于碰撞预检。命中不到就报「未知」，不用默认值冒充
// —— 默认值会把「没压到」变成假的。EDA 封装名带字母前缀（C0603/R0402）。
const SIZE = [
  [/C0[46]03|R0[46]03|\b0603\b/i, 1.8, 1.0],
  [/C0805|R0805|\b0805\b/i, 2.2, 1.4],
  [/C0402|R0402|\b0402\b/i, 1.2, 0.7],
  [/SOT-223/i, 7.0, 3.6],
  [/SOT-23-6/i, 3.0, 1.8],
  [/SOT-353/i, 2.1, 1.4],
  [/SW-SMD_L4\.0/i, 5.2, 3.4],
  [/HDR-TH_10P/i, 25.4, 2.6],
  [/TYPE-C/i, 9.0, 7.9],
];
const sizeOf = (fp) => { for (const [re, w, h] of SIZE) if (re.test(fp)) return { w, h }; return null; };
function rectOf(p) {
  const s = sizeOf(p.footprint);
  if (!s) return null;
  const swap = p.rot === 90 || p.rot === 270;
  const w = swap ? s.h : s.w, h = swap ? s.w : s.h;
  return { x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - h / 2, y1: p.y + h / 2 };
}
const overlap = (a, b, pad = 0.3) =>
  !(a.x1 + pad <= b.x0 || b.x1 + pad <= a.x0 || a.y1 + pad <= b.y0 || b.y1 + pad <= a.y0);

// 四个墙：外向单位向量 + 该墙在板内的坐标
const SIDES = [
  { side: '+X', ax: 'x', ux: +1, uy: 0, wall: (B) => B.w },
  { side: '-X', ax: 'x', ux: -1, uy: 0, wall: () => 0 },
  { side: '+Y', ax: 'y', ux: 0, uy: +1, wall: () => 0 },
  { side: '-Y', ax: 'y', ux: 0, uy: -1, wall: (B) => -B.h },
];

/**
 * 让模组朝某个墙贴边：返回焊盘中心 (nx, ny) 与本体矩形。
 * 天线端落在 wall + u*OVERHANG，所以中心 = 目标点 − u*antTip。
 */
function placeOn({ def, B, g, rot, perpCenter }) {
  const wall = def.wall(B);
  const tipTarget = wall + (def.ax === 'x' ? def.ux : def.uy) * OVERHANG_MM;
  // 沿法向的焊盘中心
  const n = tipTarget - (def.ax === 'x' ? def.ux : def.uy) * g.antTip;
  // 另一轴：用给定值（会被钳进板内）
  let cx = def.ax === 'x' ? n : perpCenter;
  let cy = def.ax === 'x' ? perpCenter : n;
  if (def.ax === 'y') cx = Math.min(Math.max(cx, g.halfW), B.w - g.halfW);
  else cy = Math.min(Math.max(cy, -B.h + g.halfW), -g.halfW);

  // 本体矩形：沿法向从「天线端」到「后端」，横向 ±halfW
  const tip = (def.ax === 'x' ? cx : cy) + (def.ax === 'x' ? def.ux : def.uy) * g.antTip;
  const backEnd = (def.ax === 'x' ? cx : cy) - (def.ax === 'x' ? def.ux : def.uy) * g.back;
  const lo = Math.min(tip, backEnd), hi = Math.max(tip, backEnd);
  const r = def.ax === 'x'
    ? { x0: lo, x1: hi, y0: cy - g.halfW, y1: cy + g.halfW }
    : { x0: cx - g.halfW, x1: cx + g.halfW, y0: lo, y1: hi };
  return { rot, side: def.side, nx: cx, ny: cy, r, tip };
}

/** 天线朝哪个墙 ⇒ 模组该用哪个 rot（局部天线端 = +Y，绕 Z 逆时针 rot）。 */
const ROT_FOR_SIDE = { '+X': 270, '+Y': 0, '-X': 90, '-Y': 180 };

function readPnpRows(dir) {
  // 统一走 pnp-io.mjs：PnP.csv 可能是归一化后的 UTF-8+逗号，也可能是 EDA 原生
  // 导出的 UTF-16LE+制表符+引号+带 "mm" 单位（构建失败时归一化那步不会跑）。
  const r = readPnp(dir);
  if (!r.ok) return null;
  return r.rows;
}

function boardMmOf(runDir, D) {
  const rj = join(runDir, '_run.json');
  if (existsSync(rj)) {
    const r = JSON.parse(readFileSync(rj, 'utf8'));
    if (r.boardWidthMil && r.boardHeightMil) {
      return { w: toMm(r.boardWidthMil), h: toMm(r.boardHeightMil), src: '_run.json（产物实测）' };
    }
  }
  return { w: toMm(D.boardWidthMil), h: toMm(D.boardHeightMil), src: '设计文件声明值（⚠ 可能已扩板）' };
}

function main() {
  const designPath = process.argv[2];
  const runDir = process.argv[3];
  const apply = process.argv.includes('--apply');
  const D = JSON.parse(readFileSync(designPath, 'utf8'));
  const pnp = readPnpRows(runDir);
  if (!pnp || !pnp.length) { console.error('读不到 PnP'); process.exit(2); }
  const B = boardMmOf(runDir, D);

  const mod = pnp.find((p) => moduleGeom(p.footprint + ' ' + p.device));
  if (!mod) { console.log('  本板无带天线模组，不需要摆放表'); process.exit(0); }
  const g = moduleGeom(mod.footprint + ' ' + mod.device);

  console.log(`  ${designPath}`);
  console.log(`  板 ${B.w.toFixed(3)} × ${B.h.toFixed(3)} mm（${B.src}）`);
  console.log(`  模组 ${mod.des} 现 @(${mod.x.toFixed(3)}, ${mod.y.toFixed(3)}) rot=${mod.rot}`);
  console.log(`  几何 天线端 ${g.antTip} / 后端 ${g.back} / 半宽 ${g.halfW}`);

  const others = pnp.filter((p) => p.des !== mod.des)
    .map((p) => ({ ...p, r: rectOf(p) }))
    .filter((p) => p.r);
  const unknown = pnp.filter((p) => p.des !== mod.des && !sizeOf(p.footprint));
  if (unknown.length) {
    console.log(`  ⚠ ${unknown.length} 个封装不在尺寸表，碰撞预检对它们无效： `
      + unknown.map((u) => `${u.des}(${u.footprint})`).join(' '));
  }

  // ── 布线代价的基线 ────────────────────────────────────────────────
  //
  // 挪模组会改变布线难度，而本工具此前只报「位移了多少 mm」，完全不报布线代价 ——
  // 「天线修好了」这句话里藏着一个没被量过的副作用。
  //
  // 口径与 core/place-audit.mjs 一致（每网器件中心 MST、排除电源/地网），
  // 并且已被证明**精确复现** place-audit 的读数：三个真实产物
  // （238.686 / 202.599 / 205.255 mm）逐个差 0.0000 mm。
  // 见 out/_probe/verify-mst-reproduce.mjs。
  //
  // ⚠ 这是代理，不是布线长度，也**不能预测 DRC 成败**。
  //   实测反例：交叉数 2 的那块板 DRC 0 违规（可下单），交叉数 2 的另一块 DRC 4 违规。
  const nets = netsFromConnections(D.connections || []);
  const posBefore = new Map(pnp.map((p) => [p.des, { x: p.x, y: p.y }]));
  const fanout = Math.max(8, Math.ceil(0.3 * pnp.length));
  const mstBefore = mstByNet({ nets, pos: posBefore, fanoutAtLeast: fanout });
  console.log(`  MST 基线 ${mstBefore.total.toFixed(2)}mm（${mstBefore.netsAnalyzed} 个可分析信号网，`
    + `排除 ${mstBefore.excluded.join(',')}；口径同 place-audit）`);

  // 四个墙各算一次，选「挡路件最少、位移最小」的
  const cands = SIDES.map((def) => {
    const rot = ROT_FOR_SIDE[def.side];
    const perpCenter = def.ax === 'x' ? mod.y : mod.x;
    const p = placeOn({ def, B, g, rot, perpCenter });
    // 板内判定：**天线那一侧允许悬出**（本来就是故意的），另外三边必须真的在板内。
    // 第一版对四边都用 ±0.1 容差，于是每个候选都被判成「出界」—— 悬出 0.5mm
    // 正是我们要的形态，不能当违规。
    const ov = OVERHANG_MM + 0.15;
    const lim = {
      x0: def.side === '-X' ? -ov : 0.1,
      x1: def.side === '+X' ? B.w + ov : B.w - 0.1,
      y0: def.side === '-Y' ? -B.h - ov : -B.h + 0.1,
      y1: def.side === '+Y' ? ov : -0.1,
    };
    const inBoard = p.r.x0 >= lim.x0 && p.r.x1 <= lim.x1 && p.r.y0 >= lim.y0 && p.r.y1 <= lim.y1;
    const hits = others.filter((o) => overlap(p.r, o.r));
    const shift = Math.hypot(p.nx - mod.x, p.ny - mod.y);

    // 只挪模组、其余不动时的 MST（挡路件先不计，用于候选之间横向比较）
    const posCand = new Map(posBefore);
    posCand.set(mod.des, { x: p.nx, y: p.ny });
    const mstCand = mstByNet({ nets, pos: posCand, fanoutAtLeast: fanout });
    const cost = compareMst(mstBefore.total, mstCand.total);

    return { ...p, inBoard, hits, shift, mstCand: mstCand.total, cost };
  });
  for (const c of cands) {
    console.log(`    rot=${String(c.rot).padEnd(3)} 天线朝 ${c.side.padEnd(2)} → (${c.nx.toFixed(3)}, ${c.ny.toFixed(3)}) `
      + `本体 x[${c.r.x0.toFixed(1)},${c.r.x1.toFixed(1)}] y[${c.r.y0.toFixed(1)},${c.r.y1.toFixed(1)}] `
      + `板内=${c.inBoard ? 'Y' : 'N'} 位移 ${c.shift.toFixed(2)}mm `
      + `MST ${c.mstCand.toFixed(2)}(${c.cost.deltaPct >= 0 ? '+' : ''}${c.cost.deltaPct}%) `
      + (c.hits.length ? `撞 ${c.hits.map((h) => h.des).join(',')}` : '无碰撞'));
  }
  cands.sort((a, b) => (a.hits.length - b.hits.length) || (a.shift - b.shift));
  const base = cands.find((c) => c.inBoard);
  if (!base) { console.log('  ✗ 没有任何「在板内」的贴边朝向'); process.exit(1); }
  console.log(`  ★ 选 rot=${base.rot} 天线朝 ${base.side} @ (${base.nx.toFixed(3)}, ${base.ny.toFixed(3)}) mm`
    + `（位移 ${base.shift.toFixed(2)}mm，需挪 ${base.hits.length} 个挡路件）`);
  console.log(`    布线代价 ${base.cost.why}`);

  // ── 布线代价的否决线 ───────────────────────────────────────────────
  //
  // 此前这个数字只是**打印出来**，不参与任何判断。于是一个会让布线难度
  // 暴涨的朝向照样会被采用 —— 「天线修好了」成立，但代价没人管。
  //
  // 现在：选中的朝向若让 MST 涨过阈值（默认 25%），**默认不写盘**。
  // 这不是说「天线不该修」（贴边是硬规则），而是说「这个朝向的代价需要人看一眼」：
  // 多半意味着模组被塞到了与信号网相反的一侧，换一堵墙可能两者兼得。
  //
  // 阈值可调：--max-mst-increase 40。确知代价可接受时：--accept-route-cost。
  //
  // ⚠ 代理指标的边界（别拿它当布线结论）：MST 是器件中心点对点距离，
  //   不含层/过孔成本，也**不能预测 DRC 成败**。实测反例：交叉数 2 的一块板
  //   DRC 0 违规（可下单），交叉数 2 的另一块 DRC 4 违规。
  const maxArg = process.argv.indexOf('--max-mst-increase');
  const maxPct = maxArg >= 0 ? Number(process.argv[maxArg + 1]) : 25;
  const acceptCost = process.argv.includes('--accept-route-cost');
  const pct = base.cost.deltaPct;                 // null 表示基线为 0，无百分比可言
  const tooMuch = pct !== null && Number.isFinite(maxPct) && pct > maxPct;

  if (tooMuch && !acceptCost) {
    console.log('');
    console.log(`  ✗ 这个朝向让布线难度涨了 ${pct}%（阈值 ${maxPct}%）—— 默认不写盘`);
    // 把「有没有更便宜的在板内候选」直接算出来，否则这条否决只说了「不行」，
    // 没说「那该选哪个」，人还得自己回去翻上面的表格。
    //
    // ⚠ 两个条件缺一不可，这里连错两次：
    //   ① 必须 `c.hits.length <= base.hits.length`。第一版没这个，于是在
    //      esp32-usbc 上建议了 rot=0 —— 那个朝向**撞 C1,C5,H1 三个件**，
    //      代价是 -34% 的 MST。拿「少绕线」换「多挪三个器件」不是等价交换。
    //   ② 必须 `c.cost.deltaPct < pct`（**真的比当前便宜**）。第二版只做了①，
    //      于是在阈值 -1% 时建议了 rot=270（+20.6%）—— 比当前的 +0% 更贵，
    //      却仍被叫作「更省布」。排序取最小 ≠ 比当前小。
    //   递进比较必须在同层级、且必须在正确方向。
    const alt = cands
      .filter((c) => c.inBoard && c !== base && c.cost.deltaPct !== null
        && c.hits.length <= base.hits.length
        && c.cost.deltaPct < pct)
      .sort((a, b) => a.cost.deltaPct - b.cost.deltaPct)[0];
    if (alt) {
      console.log(`    更省布的板内候选：rot=${alt.rot} 天线朝 ${alt.side}`
        + `（${alt.cost.deltaPct >= 0 ? '+' : ''}${alt.cost.deltaPct}%，`
        + `位移 ${alt.shift.toFixed(2)}mm，挪 ${alt.hits.length} 件）`);
    } else {
      const cheaperButCostlier = cands.filter((c) => c.inBoard && c !== base
        && c.cost.deltaPct !== null && c.hits.length > base.hits.length).length;
      console.log('    没有「同样不撞或少撞、且比这个更省布」的板内候选 —— 这堵墙是当前最优。');
      if (cheaperButCostlier) {
        console.log(`    （有 ${cheaperButCostlier} 个更省布但要多挪器件的朝向 —— `
          + '拿绕线换挪件不是等价交换，不作为建议）');
      }
    }
    console.log('    处置：① 换朝向重跑  ② --max-mst-increase 放宽  ③ --accept-route-cost 明确接受');
    process.exit(1);
  }
  if (tooMuch && acceptCost) {
    console.log(`  ⚠ 已接受 ${pct}% 的布线代价上涨（--accept-route-cost，阈值本为 ${maxPct}%）`);
  }


  // ── 把挡路件就近挪到空位 ────────────────────────────────────────
  // 模组是 18×20mm 的实心块（含屏蔽罩），下面物理上放不了器件，所以只能把
  // 挡路的被动件挪开。规则是**就近**：去耦/上下拉位置不敏感，真正敏感的
  // 走线长度由重新布线负责。
  const moved = [];
  const occ = [...others];
  for (const h of base.hits) {
    const w = h.r.x1 - h.r.x0, hh = h.r.y1 - h.r.y0;
    let best = null;
    for (let ring = 1; ring <= 40 && !best; ring++) {
      const rad = ring * 0.5;
      const n = ring;
      for (let ix = -n; ix <= n && !best; ix++) {
        for (let iy = -n; iy <= n && !best; iy++) {
          if (Math.max(Math.abs(ix), Math.abs(iy)) !== n) continue;   // 只走这一圈
          const cx = h.x + ix * 0.5, cy = h.y + iy * 0.5;
          const nr = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - hh / 2, y1: cy + hh / 2 };
          if (nr.x0 < 0.2 || nr.x1 > B.w - 0.2 || nr.y0 < -B.h + 0.2 || nr.y1 > -0.2) continue;
          if (overlap(nr, base.r, 0.3)) continue;                     // 不能压模组
          if (occ.some((o) => overlap(nr, o.r))) continue;            // 不能压别的件
          best = { cx, cy, nr };
        }
      }
    }
    if (!best) { console.log(`  ✗ ${h.des} 20mm 半径内找不到空位 —— 需要人工重排`); process.exit(1); }
    moved.push({ des: h.des, from: [h.x, h.y], to: [best.cx, best.cy],
      d: Math.hypot(best.cx - h.x, best.cy - h.y) });
    occ.push({ ...h, x: best.cx, y: best.cy, r: best.nr });
  }
  for (const m of moved) {
    console.log(`    挪 ${m.des}: (${m.from[0].toFixed(2)}, ${m.from[1].toFixed(2)})`
      + ` → (${m.to[0].toFixed(2)}, ${m.to[1].toFixed(2)})  ${m.d.toFixed(2)}mm`);
  }
  console.log(`  位移合计 ${moved.reduce((s, m) => s + m.d, 0).toFixed(2)}mm（${moved.length} 件）`);

  // 生成完整摆放表：全部器件照抄当前 PnP，覆盖模组与被挪的件
  const movedByDes = new Map(moved.map((m) => [m.des, m]));
  const table = {};
  for (const p of pnp) {
    if (p.des === mod.des) continue;
    const mv = movedByDes.get(p.des);
    if (mv) { table[p.des] = { x: toMil(mv.to[0]), y: toMil(mv.to[1]), rot: p.rot }; continue; }
    table[p.des] = { x: toMil(p.x), y: toMil(p.y), rot: p.rot };
  }
  table[mod.des] = { x: toMil(base.nx), y: toMil(base.ny), rot: base.rot };
  console.log(`  摆放表 ${Object.keys(table).length} 条（照抄 PnP ${pnp.length - 1} 条 + 覆盖 ${mod.des} 与 ${moved.length} 个被挪件）`);

  const sorted = Object.fromEntries(Object.keys(table).sort().map((k) => [k, table[k]]));
  if (!apply) {
    console.log('  （未写盘，加 --apply 才写入）');
    console.log('  预览: ' + JSON.stringify(Object.fromEntries(Object.entries(sorted).slice(0, 3))));
    return;
  }
  // 写盘：保留原键序，_placement 紧跟 components（便于人读对照）
  //
  // ⚠ 板框必须与摆放表同口径。实测这两块板：设计声明 1400×1100 mil，而产物
  //   实际是 1750×1375 mil —— 重试阶梯 expand-1.25x 在运行时扩了板却没回写
  //   设计文件（1400×1.25=1750 ✓）。如果只写 _placement 不改板框，重建时
  //   EDA 会按 1400×1100 建板，摆放表里 x=1348 mil 的模组就贴到板边外。
  //   所以这里把板框**钉到产物实测值**，让重建可复现、不再依赖重试阶梯。
  const out = {};
  for (const k of Object.keys(D)) {
    if (k === '_placement') continue;
    if (k === 'boardWidthMil') { out[k] = toMil(B.w); continue; }
    if (k === 'boardHeightMil') { out[k] = toMil(B.h); continue; }
    out[k] = D[k];
    if (k === 'components') out._placement = sorted;
  }
  if (!out._placement) out._placement = sorted;
  const pinned = D.boardWidthMil !== toMil(B.w) || D.boardHeightMil !== toMil(B.h);
  if (pinned) {
    console.log(`  钉板框: ${D.boardWidthMil}×${D.boardHeightMil} → ${toMil(B.w)}×${toMil(B.h)} mil`
      + '（原值与产物不符，见上）');
  }
  writeFileSync(designPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`  ✓ 已写入 ${designPath}`);
}

main();
