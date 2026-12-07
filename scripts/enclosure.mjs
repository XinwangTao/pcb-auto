#!/usr/bin/env node
// enclosure.mjs —— 用 forma 按板框 + 器件高度生成可打印外壳。
//
// ── 为什么外壳要用 forma，而不是 SolidWorks ─────────────────────────
// 工作区 AGENTS.md 定的规矩：**轻量级三维建模默认用 forma**（单件/两件外壳、
// 快速参数化迭代、要几何自证、输出给 3D 打印）。外壳正是这个场景。
// 只有多零件装配约束、正式工程图、复杂曲面、要 .sldprt 时才转 SW。
//
// ── forma 的两个语法坑（本轮实测，别踩）────────────────────────────
//   1. 注释符是 `#`。写 `//` 会报 `unexpected character '/'`；
//      更坑的是中文注释里带 `//` 也报 `unexpected character '外'`（报错位置误导）。
//   2. 操作用**管道** `|` 串联：`box(...) | align_z0(0) | bevel(...)`。
//      写成方法链 `box(...).align_z0(0)` 会报 `unexpected character '.'`。
//      仓库里 forma-dist/work/mic-enclosure-v6.forma 是可用的真实范例。
//   3. `_` 前缀变量是临时量，不列入 parts；但**不要**对已被消费的变量写 `del()`
//      （会报 unknown part）。本模板因此完全不写 del()。
//   4. 先倒角后掏腔。掏腔后再 bevel("top_rim") 会自交。
//
// ── 退出码（与仓库其它闸门一致）───────────────────────────────────
//   0 = 成功   1 = 生成几何失败（结论为否）   2 = 环境问题（forma 不在）
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..');

// forma：环境变量优先，其次按「本仓库的兄弟目录」相对定位。
//
// ⚠ 这里**不许写死绝对路径**：`test/dev-path-scan.mjs` 会按字符串扫全库的
// 功能级开发者路径（连注释里出现也算），写死一个带用户名的绝对路径会让 smoke 直接红。
// 相对定位（ROOT/../forma-dist）在任何机器上都成立，前提是 forma 与 pcb-auto 平级；
// 不等时用环境变量 PCB_AUTO_FORMA 指过去。
export function findForma() {
  const cands = [
    process.env.PCB_AUTO_FORMA,
    join(ROOT, '..', 'forma-dist', 'bin', 'forma.exe'),
  ].filter(Boolean);
  for (const c of cands) if (existsSync(c)) return c;
  return null;
}

const MIL = 0.0254;

// ── 几何参数（集中在这里，方便按需调）──────────────────────────────
export const ENC = {
  gap: 0.4,        // 板边到内壁单边间隙
  wall: 2.0,       // 壁厚
  baseT: 2.0,      // 底板厚
  standoff: 3.0,   // 支撑柱高（板底面离内底）
  pcbT: 1.6,       // 板厚
  clearTop: 1.5,   // 器件顶到内顶间隙
  lidH: 2.5,       // 上盖高
  lipH: 1.5,       // 上盖定位唇高（插入下壳的深度）
  lipT: 1.2,       // 定位唇壁厚
  postR: 1.8,      // 支撑柱半径
  screwR: 1.4,     // M3 自攻预孔半径（Ø2.8）
  bevelW: 0.6,     // 竖边倒角（forma 无 fillet，只能倒角）
  defaultCompH: 8.0, // 未知封装的高度回退值
};

/**
 * 从产物目录推外壳尺寸。
 *
 * 器件高度来源优先级：
 *   1. designs/_package-metrics.json 里该封装的 hMm
 *   2. ENC.defaultCompH（8.0mm，保守）
 * 取所有器件的**最大**高度 —— 外壳内腔要容得下最高的那个。
 */
/**
 * 从产物目录推外壳尺寸。
 *
 * 器件高度来源优先级（这就是「不自建素材库」在外壳上的体现）：
 *   1. 用 lcsc 去 out/_edacache/<lcsc>.json 取 EDA 实测的 footprintName，
 *      再查 designs/_package-metrics.json 拿高度 —— 目录里**没有**手抄的封装名，
 *      因为 _design.snapshot.json 的 components 只有 {des, lcsc, value}。
 *   2. 快照里若恰好带了 footprint/package 就直接用
 *   3. 都没有 → ENC.defaultCompH（并在输出里标 usedFallback）
 * 取所有器件的**最大**高度 —— 内腔要容得下最高的那个。
 */
export function planEnclosure({ widthMil, heightMil, comps = [], metrics = {}, edaCache = {}, holes = null }) {
  // 健壮性：调用方可能传错（例如把 _run.json 的 components 数量当成列表）。
  // 实测 `_run.json.components` 是**整数**（器件数），不是清单 —— 静默迭代它会抛
  // TypeError: comps is not iterable。这里明确降级到默认高度，而不是崩。
  const list = Array.isArray(comps) ? comps : [];
  const wMm = widthMil * MIL;
  const hMm = heightMil * MIL;

  let maxH = 0;
  let tallest = null;
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    // 封装名按可靠性降序：快照自带 → EDA 缓存里实测的 footprintName → 空
    const cached = c.lcsc ? edaCache[c.lcsc] : null;
    const fp = c.footprint || c.package || (cached && cached.footprintName) || '';
    const m = (fp && metrics[fp]) || (c.lcsc && metrics[c.lcsc]);
    const h = (m && m.hMm) || ENC.defaultCompH;
    if (h > maxH) {
      maxH = h;
      tallest = { des: c.des, footprint: fp, hMm: h, known: !!m };
    }
  }
  // 拿不到器件清单时用回退值 —— 但要让人看见这是回退，不是测量
  const usedFallback = !tallest;
  if (!maxH) maxH = ENC.defaultCompH;

  const innerW = wMm + 2 * ENC.gap;
  const innerH = hMm + 2 * ENC.gap;
  const outerW = innerW + 2 * ENC.wall;
  const outerH = innerH + 2 * ENC.wall;
  const innerZ = ENC.standoff + ENC.pcbT + maxH + ENC.clearTop;

  // 支撑柱位置：**跟实际安装孔同轴**（不是固定四角）。
  //
  // 为什么改成由孔位驱动：安装孔现在过禁布判定，与元件冲突的角位会被丢掉
  // （实测 USB-C 板 MH2 落在连接器体内，距离 0 ⇒ 丢弃，只剩 3 个孔）。
  // 若外壳仍固定做 4 个螺柱，第 4 个就会顶在 USB 连接器上 ——
  // 「四角螺柱与安装孔同轴」这句话对 1/4 的柱子是假的。
  // 现在螺柱数 = 实际孔数，模板按坐标列表逐个放。
  //
  // 坐标换算：孔位是 PCB 系（X 0..boardW，Y -boardH..0），
  // forma 以原点为中心 ⇒ modelX = pcbX - boardW/2，modelY = pcbY + boardH/2。
  let posts;
  let postSource;
  if (Array.isArray(holes) && holes.length) {
    posts = holes.map((h) => ({
      x: +(h.x - wMm / 2).toFixed(3),
      y: +(h.y + hMm / 2).toFixed(3),
    }));
    postSource = 'holes';
  } else {
    // 没给孔位时退回四角。
    // ⚠ 这不等于「PCB 上有孔」：板上可能因为元件太挤而没有安装孔
    //   （实测 15 块板里 4 块是这种情况）。此时这 4 个柱是**支撑柱**，
    //   只托住板子，没有对应螺丝可上。用 postSource 标出来，
    //   免得后来人以为「外壳有 4 个螺柱 ⇒ 板上有 4 个孔」。
    const inset = 3.5;
    const postX = outerW / 2 - (ENC.wall + ENC.gap + inset);
    const postY = outerH / 2 - (ENC.wall + ENC.gap + inset);
    posts = [
      { x: +postX.toFixed(3), y: +postY.toFixed(3) },
      { x: +(-postX).toFixed(3), y: +postY.toFixed(3) },
      { x: +postX.toFixed(3), y: +(-postY).toFixed(3) },
      { x: +(-postX).toFixed(3), y: +(-postY).toFixed(3) },
    ];
    postSource = 'fallback';
  }
  const postX = posts[0].x;
  const postY = posts[0].y;

  return {
    ok: true,
    boardMm: { w: +wMm.toFixed(3), h: +hMm.toFixed(3) },
    outerMm: { w: +outerW.toFixed(3), h: +outerH.toFixed(3) },
    baseH: +(ENC.baseT + innerZ).toFixed(3),
    lidH: +(ENC.lidH + ENC.lipH).toFixed(3),
    innerZMm: +innerZ.toFixed(3),
    maxCompH: +maxH.toFixed(2),
    tallest,
    usedFallback,
    // posts 是真实螺柱坐标；post 保留成「对称值」供旧代码/闸门读取
    posts,
    postCount: posts.length,
    postSource,
    post: { x: +postX.toFixed(3), y: +postY.toFixed(3) },
  };
}

/**
 * 从 PnP 找贴边的接插件，算出外壳侧壁要开的口。
 *
 * ── 为什么这个必须来自实测坐标 ─────────────────────────────────────
 * 「外壳装上后 USB-C 插不进去」是这类任务的典型失败：外壳做得再漂亮，
 * 洞开在错的位置等于没有。所以开口位置**只从 PnP 的 Mid X/Y 推**，
 * 不按"USB 一般在右边"之类的假设猜。
 *
 * ── 坐标换算（两套坐标系，必须对齐）──────────────────────────────
 * PnP：X 0..boardW（mm），Y **-boardH..0**（与 GKO 一致，Y 向下为负）
 * forma：box 以原点为中心 → X -W_OUT/2..+W_OUT/2，Y -L_OUT/2..+L_OUT/2
 * 换算：modelX = pcbX - boardW/2 ；modelY = pcbY + boardH/2
 *
 * 判据：元件中心距某条板边 < EDGE_TOL_MM 才算"贴边接插件"。
 */
const EDGE_TOL_MM = 6.0;        // 中心离板边多近算贴边

// ── 只给「朝侧面」的接插件开侧壁口 ─────────────────────────────────
// 这里踩过一个错误：第一版只要封装名含 `HDR|排针` 就在侧壁开口，
// 结果立式排针（封装名 `HDR-TH_8P-P2.54-V-M-4`，**-V- = vertical**）
// 也被开了 27.4mm 的侧壁大洞 —— 而它的针是**朝上**的，
// 从侧面开口不但没用，还把外壳挖掉一大块（渲染图上能看到）。
//
// 判据改为：
//   侧向接插件（USB/TYPE-C/XH/PH/端子/DC 座/音频座/卡座）→ 开侧壁口
//   立式排针（封装含 -V- 或 -V-M，或名称含"立式/直插排针"）→ **不开**，
//     它的针朝上，靠开盖或去掉上盖使用
const SIDE_CONNECTOR_RE = /TYPE-?C|USB-?C|USB_?A|MICRO-?USB|XH2\.54|PH-?2P|KF301|KF2EDGV|接线端子|DC-?005|耳机座|卡座|RJ45|SMA-?K/i;
const VERTICAL_RE = /-V-|-V-M|-V\b|立式|直插排针|-V-M-4/i;
const HEADER_RE = /HDR|排针|HDR-TH/i;

export function planCutouts({ comps = [], pnp = [], boardMm, outerMm }) {
  const out = [];
  const skipped = [];
  const W = boardMm.w, H = boardMm.h;
  // 用 PnP 拿坐标（快照里没有坐标）；没有 PnP 就返回空 —— 不猜
  if (!Array.isArray(pnp) || !pnp.length) return { cutouts: [], why: '没有 PnP 坐标，无法判定开口位置（不猜）' };

  for (const row of pnp) {
    const des = String(row.des || '');
    const fp = String(row.footprint || '');
    const dev = String(row.device || '');
    const hay = fp + ' ' + dev;

    // 判据：必须是侧向接插件，且不是立式排针
    const isSide = SIDE_CONNECTOR_RE.test(hay);
    const isVertHeader = HEADER_RE.test(hay) && VERTICAL_RE.test(fp);
    if (!isSide || isVertHeader) continue;

    const x = Number(row.x), y = Number(row.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    // 到四条边的距离（PCB 系：X 0..W 向右，Y -H..0 向下为负）
    const dL = x, dR = W - x, dT = -y, dB = H + y;
    // ── ★ 墙名映射（这里曾经接反，是会给错墙开洞的真 bug）──────────
    // 换算关系是 `modelY = pcbY + H/2`，所以：
    //   PCB 上边 y=0    → modelY = +H/2  → 模型的 **+Y** 墙
    //   PCB 下边 y=-H   → modelY = -H/2  → 模型的 **-Y** 墙
    // 而 dT 是「到 PCB 上边」的距离、dB 是「到 PCB 下边」的距离。
    // 于是：+Y 墙 ↔ dT，-Y 墙 ↔ dB。
    //
    // 原来写的是 `{side:'+Y', d:dB}, {side:'-Y', d:dT}` —— 正好对调。
    // 后果：开口开在**对面那面墙**上，线插不进去，外壳直接作废；
    // 而自证闸门全绿，因为它拿 plan 自己的 cx/cy 去比 outerMm/2，
    // 永远自洽（从不读 PnP，也就发现不了镜像）。
    // 实测命中 17/213 个产物目录（14 个闭环步进、2 个 ESP32-C3、1 个 USB-C）。
    // 例：USB1 Mid Y=-5.38, H=34.925 ⇒ dT=5.38 最近 ⇒ 应开在 +Y，
    //     原来开在 -Y（cy=-19.863），STL 顶点证实洞在 y≈-19.86 一侧。
    const candidates = [
      { side: '+X', d: dR }, { side: '-X', d: dL },
      { side: '+Y', d: dT }, { side: '-Y', d: dB },
    ].sort((a, b) => a.d - b.d);
    const nearest = candidates[0];

    // ── ★ 选墙判据：腔口朝向 > 最近边 ─────────────────────────────
    //
    // 为什么不能只按「离哪条边最近」：接插件的腔口是**有方向的**。器件放在
    // 板角时，它的中心可能离 A 边更近，而腔口其实朝 B 边。按最近边开洞，
    // 洞就开在没有口的那面墙上 —— 打出来插不进线，外壳直接作废。
    //
    // 实测反例（usbc-port，2026-12-07 用 EDA 导出 OBJ 逐端渲染确认）：
    //   USB1 PnP (41.952, -5.380) rot=90，板 47.625×34.925
    //   中心距 +Y 边 5.38、距 +X 边 5.67 → 旧逻辑选 +Y
    //   但三维腔口朝 +X（从 +X 端看是圆角矩形开口，从 -X 端看是后端引脚）
    //   ⇒ 旧逻辑把洞开在了 +Y，错墙。
    //
    // 朝向怎么来：同一封装 `USB-C_SMD-TYPE-C-31-M-12_1` 的三块板实测
    //   rot=0   → 腔口朝 -Y
    //   rot=90  → 腔口朝 +X
    //   rot=180 → 腔口朝 +Y
    // 即「局部腔口方向 = -Y，绕 Z 逆时针旋转 rot 度」。这里只对**已验证过**
    // 的 USB-C 封装套用该约定；其他接插件仍走最近边，并标注 wallSource。
    const MATING_BASE_DEG = -90;                 // 局部腔口 = -Y
    const rotOk = Number.isFinite(row.rot);
    const isUsbC = /TYPE-?C|USB-?C/i.test(fp);
    let side = nearest.side;
    let sideD = nearest.d;
    let wallSource = 'nearest';

    if (isUsbC && rotOk) {
      const ang = ((row.rot + MATING_BASE_DEG) % 360 + 360) % 360;
      const dir = [
        { side: '+X', a: 0 }, { side: '+Y', a: 90 },
        { side: '-X', a: 180 }, { side: '-Y', a: 270 },
      ].reduce((bestS, cur) => {
        const diff = Math.abs(((cur.a - ang + 540) % 360) - 180);
        return diff < bestS.diff ? { side: cur.side, diff } : bestS;
      }, { side: nearest.side, diff: 999 });
      if (dir.diff < 45) {
        // 腔口方向上必须真的贴边，否则不该开洞（器件在板中间朝向某边也没用）
        const d = candidates.find((c) => c.side === dir.side).d;
        if (d <= EDGE_TOL_MM) {
          side = dir.side;
          sideD = d;
          wallSource = 'rotation';
        } else {
          // 朝向明确但离该边太远 ⇒ 不开口，并把它记下来（这是布局问题，不是开洞问题）
          skipped.push({
            des, why: '腔口朝向的边不贴边', side: dir.side, d: +d.toFixed(2),
          });
          continue;
        }
      }
    }

    const best = { side, d: sideD };
    if (!(best.d <= EDGE_TOL_MM)) continue;          // 不贴边，不开

    // 自证：选中的墙必须与 modelY 的符号一致。写反了立刻抛，不要静默出图。
    if (best.side === '+Y' || best.side === '-Y') {
      const expectPos = (y + H / 2) > 0;
      const gotPos = best.side === '+Y';
      if (expectPos !== gotPos) {
        throw new Error(`开口墙名与 modelY 符号不一致：y=${y} H=${H} ⇒ modelY=${y + H / 2} `
          + `应为 ${expectPos ? '+Y' : '-Y'}，实得 ${best.side}`);
      }
    }

    // 开口尺寸：取该元件的 PnP 封装名不可靠，用保守常量。
    // 宽度按接插件类型：TYPE-C 约 9.0mm，排针按脚数×2.54。
    let width = 10.0;
    const m = fp.match(/(\d+)\s*P/i);
    if (/TYPE-?C|USB-?C/i.test(fp)) width = 9.5;
    else if (m) width = Math.max(6.0, Number(m[1]) * 2.54 + 2.0);

    // 开口高度：必须覆盖整块板厚 + 上方 2mm（接插件的口在板面附近）
    const zBottom = ENC.baseT + ENC.standoff - 0.5;
    const zTop = ENC.baseT + ENC.standoff + ENC.pcbT + 2.0;
    const height = +(zTop - zBottom).toFixed(2);

    // 元件中心 → forma 模型坐标
    const mx = x - W / 2;
    const my = y + H / 2;
    const zc = (zBottom + zTop) / 2;

    // 沿墙方向的坐标：+X/-X 墙用 my，+Y/-Y 墙用 mx
    const along = (best.side === '+X' || best.side === '-X') ? my : mx;
    const wallX = outerMm.w / 2;
    const wallY = outerMm.h / 2;

    let cx, cy, sx, sy;
    if (best.side === '+X') { cx = wallX; cy = along; sx = 2 * ENC.wall + 4; sy = width; }
    else if (best.side === '-X') { cx = -wallX; cy = along; sx = 2 * ENC.wall + 4; sy = width; }
    else if (best.side === '+Y') { cx = along; cy = wallY; sx = width; sy = 2 * ENC.wall + 4; }
    else { cx = along; cy = -wallY; sx = width; sy = 2 * ENC.wall + 4; }

    out.push({
      des, footprint: fp, side: best.side, distToEdge: +best.d.toFixed(2),
      wallSource,
      cx: +cx.toFixed(3), cy: +cy.toFixed(3), cz: +zc.toFixed(3),
      sx: +sx.toFixed(3), sy: +sy.toFixed(3), sz: +height.toFixed(3),
      width: +width.toFixed(2), height,
    });
  }
  return {
    cutouts: out,
    skipped,
    why: out.length ? '' : '没有贴边接插件',
  };
}

// ── 天线朝外 ───────────────────────────────────────────────────────
//
// 硬规则（用户 2026-12-07 明确要求）：**天线永远要朝着外面**。
//
// 为什么是硬规则：模组的 PCB 天线是印刷在模组基板上的，前方若压着铜层、
// 器件或外壳实心壁，2.4GHz 直接被吃掉 —— 板子能手，但一进外壳就断连。
//
// ── 模组几何：必须按封装查表，不能用一个「通用半长轴」 ────────────────
// 第一版用 halfLong=10mm 把所有模组当成居中对称，于是把 ESP32-C3-WROOM-02
// 的「焊盘中心→天线端」算成 10mm，实际是 13.10mm，**高估了 3.1mm**：
// 实测埋深 13.60mm 被它报成 16.70mm。埋深量错，阈值就跟着错。
//
// 表里的数是**从 EDA 导出的三维 OBJ 量出来的**，不是抄数据手册：
//   C3-WROOM-02：包围盒 18.02 × 20.00，焊盘中心到天线端 13.10、到后端 6.90
//                （13.10 + 6.90 = 20.00 ✓ 与包围盒闭合）
//   S3-WROOM-1 ：包围盒 748 × 1030 mil，焊盘区 748 居中(半 374)，
//                天线段 282 向一端延伸 ⇒ 天线端 656 mil、后端 374 mil
//
// 局部天线端 = +Y（rot=0 时朝 +Y），绕 Z 逆时针旋转 rot 度。
// 这个约定有两条独立来源互相印证：
//   1) C3-WROOM-02 在 rot=0 时 bbox 向 +Y 多伸出 3.1mm（18.02×20.00 不对称）
//   2) 本仓库既有设计 mic-esp32s3-v6a-usb 的 _antennaKeepout 记载
//      「U1 以 rot=180 放置使天线朝 -Y」，与「rot=0 → +Y」一致
const MODULE_GEOM = [
  { re: /ESP32-C3-WROOM-02/i, antTip: 13.10, back: 6.90, halfW: 9.00,
    src: 'EDA OBJ 实测 18.02×20.00，焊盘中心→天线端 13.10' },
  { re: /ESP32-S3-WROOM-1/i, antTip: 16.66, back: 9.50, halfW: 9.50,
    src: '封装 748×1030mil，天线段 282mil ⇒ 天线端 656mil=16.66mm' },
];
const MODULE_RE = /ESP32|ESP8266|WROOM|WROVER/i;
const ANT_BASE_DEG = 90;          // 局部天线端 = +Y
const ANT_FLUSH_MM = 3.0;         // 天线端距板边 ≤3mm 算「朝外」（含悬出）
const ANT_BAD_MM = 8.0;           // >8mm 算「埋在板内」，必须报红

/** 查模组几何；找不到就返回 null —— 不能拿一个通用值冒充。 */
export function moduleGeom(fpOrDev) {
  const hay = String(fpOrDev || '');
  return MODULE_GEOM.find((g) => g.re.test(hay)) || null;
}

/**
 * 检查模组天线是否朝外。
 * 返回 { modules:[...], ok, bad }；ok=false 表示存在埋在板内的天线。
 */
export function planAntenna({ pnp = [], boardMm }) {
  const W = boardMm.w, H = boardMm.h;
  const modules = [];
  for (const row of pnp) {
    const hay = String(row.footprint || '') + ' ' + String(row.device || '');
    if (!MODULE_RE.test(hay)) continue;
    const geom = moduleGeom(hay);
    const x = Number(row.x), y = Number(row.y);
    if (!geom) {
      modules.push({ des: row.des, verdict: 'unknown',
        why: `封装不在模组几何表里（${row.footprint || row.device}），天线位置无法判定` });
      continue;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (!Number.isFinite(row.rot)) {
      modules.push({ des: row.des, verdict: 'unknown',
        why: 'PnP 没有 Rotation，无法判定天线朝向（不猜）' });
      continue;
    }

    const ang = ((row.rot + ANT_BASE_DEG) % 360 + 360) % 360;
    const dir = [
      { side: '+X', a: 0 }, { side: '+Y', a: 90 },
      { side: '-X', a: 180 }, { side: '-Y', a: 270 },
    ].reduce((b, c) => {
      const diff = Math.abs(((c.a - ang + 540) % 360) - 180);
      return diff < b.diff ? { side: c.side, diff } : b;
    }, { side: '+Y', diff: 999 }).side;

    // 焊盘中心到该方向板边的距离（PCB 系：X 0..W，Y -H..0，上边 y=0）
    const dPad = { '+X': W - x, '-X': x, '+Y': -y, '-Y': H + y }[dir];
    // 天线端到板边的距离：负数表示天线**悬出**板外（Espressif 推荐做法）
    const tipToEdge = +(dPad - geom.antTip).toFixed(2);
    const verdict = tipToEdge > ANT_BAD_MM ? 'buried'
      : (tipToEdge > ANT_FLUSH_MM ? 'tight' : 'outward');

    modules.push({
      des: row.des, rot: row.rot, antennaSide: dir,
      footprint: row.footprint || row.device,
      padToEdge: +dPad.toFixed(2),
      antennaTip: geom.antTip,
      // tipToEdge：>0 埋在板内；≈0 齐边；<0 悬出
      tipToEdge,
      verdict,
      geomSrc: geom.src,
    });
  }
  const bad = modules.filter((m) => m.verdict === 'buried' || m.verdict === 'unknown');
  return { modules, ok: bad.length === 0, bad };
}

/** 把 cutout 列表渲染成 forma 语句（base 与 lid 各切一刀）。 */
export function renderCutoutCode(cutouts) {
  if (!cutouts.length) return { base: '', lid: '' };
  const line = (target, c) =>
    `${target} = ${target} | cut(box(${c.sx}, ${c.sy}, ${c.sz}), at=(${c.cx}, ${c.cy}, ${c.cz}))`;
  return {
    base: cutouts.map((c) => line('base', c)).join('\n'),
    // 上盖同位置也切，否则盖上后上半段被挡住
    lid: cutouts.map((c) => line('lid', c)).join('\n'),
  };
}

/** 渲染 forma 脚本。占位符替换 —— 每个已知占位符都必须在模板里出现。 */
export function renderScript(template, vals) {
  // 校验方向：**从 vals 的键反向查模板**，而不是扫描模板里的 __X__。
  // 为什么：模板文档注释里会写「__XXX__ 占位符」这种说明，正向扫描会把它
  // 当成一个缺值的占位符，报「无值: __XXX__」（本轮踩到）。
  // 反过来查没有假阳性：真正该替换的键都来自 buildVals()，是封闭集合。
  const absent = Object.keys(vals).filter((k) => !template.includes(k));
  if (absent.length) return { ok: false, why: '模板缺少这些占位符: ' + absent.join(', ') };

  let s = template;
  for (const [k, v] of Object.entries(vals)) s = s.split(k).join(String(v));
  return { ok: true, script: s };
}

export function buildVals(plan, cutoutCode = { base: '', lid: '' }) {
  // 螺柱坐标列表 → forma 的 at=[(x,y,0), ...] 字面量。
  // 每个螺柱都要落在 z=0 处由 align_z0 抬升，所以第三位固定 0。
  const postAt = '[' + (plan.posts || []).map((p) => `(${p.x}, ${p.y}, 0)`).join(', ') + ']';
  return {
    __W_OUT__: plan.outerMm.w.toFixed(3),
    __L_OUT__: plan.outerMm.h.toFixed(3),
    __H_BASE__: plan.baseH.toFixed(3),
    // __H_LID__ 是**顶板厚度**，不是含唇总高。
    // plan.lidH 已改为"顶板+唇"的总高（供自证闸门比对），所以这里必须传 ENC.lidH。
    // 第一版传了 plan.lidH，结果模板把总高当顶板 ⇒ lid 实测 5.5mm vs 规划 4.0mm。
    __H_LID__: ENC.lidH.toFixed(3),
    __WALL__: ENC.wall.toFixed(1),
    __BASE_T__: ENC.baseT.toFixed(3),
    __INNER_Z__: plan.innerZMm.toFixed(3),
    // 螺柱：坐标列表（由实际安装孔决定）＋ 几何参数
    __POST_AT__: postAt,
    __POST_R__: ENC.postR.toFixed(2),
    __POST_H__: ENC.standoff.toFixed(2),
    __SCREW_R__: ENC.screwR.toFixed(2),
    __LIP_H__: ENC.lipH.toFixed(2),
    __LIP_T__: ENC.lipT.toFixed(2),
    // 接插件开口：base 与 lid 都切，否则盖上后上半段被挡住
    __CUTOUTS__: [cutoutCode.base, cutoutCode.lid].filter(Boolean).join('\n'),
  };
}

/** 跑 forma，返回几何自证数据。另出 .step（平面片体，无解析 NURBS）。 */
export function runForma(forma, scriptPath, outDir) {
  mkdirSync(outDir, { recursive: true });
  const threeMf = join(outDir, 'enclosure.3mf');
  const step = join(outDir, 'enclosure.step');
  const png = join(outDir, 'enclosure.png');
  const r = spawnSync(forma, [
    'eval', '--strict', '--scene', '--json',
    '--out', threeMf,
    '--render', png, '--view', 'iso', '--size', '1200',
    scriptPath,
  ], { encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024 });

  const text = r.stdout || '';
  const i = text.indexOf('{');
  let proof = null;
  try { proof = i >= 0 ? JSON.parse(text.slice(i, text.lastIndexOf('}') + 1)) : null; } catch { proof = null; }

  // .step 单独再跑一次（forma 一次 eval 只出一个 --out）
  let stepOk = false;
  if (proof && proof.ok) {
    const r2 = spawnSync(forma, [
      'eval', '--strict', '--scene', '--out', step, scriptPath,
    ], { encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024 });
    stepOk = r2.status === 0 && existsSync(step);
  }

  return { code: r.status, proof, threeMf, step, stepOk, png, stderr: r.stderr || '', raw: text };
}

// ── CLI 入口 ────────────────────────────────────────────────────────
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dir = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!dir) { console.error('用法: node scripts/enclosure.mjs <out-dir>'); process.exit(2); }

  const forma = findForma();
  if (!forma) { console.error('找不到 forma.exe（设 PCB_AUTO_FORMA）'); process.exit(2); }

  const runPath = join(dir, '_run.json');
  if (!existsSync(runPath)) { console.error('缺 _run.json：' + dir); process.exit(2); }
  const run = JSON.parse(readFileSync(runPath, 'utf8'));

  // 器件清单从 _design.snapshot.json 取，**不要**从 _run.json 的 components：
  // 后者实测是整数（器件数），不是列表。
  let comps = [];
  const snapPath = join(dir, '_design.snapshot.json');
  if (existsSync(snapPath)) {
    try {
      const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
      comps = Array.isArray(snap.components) ? snap.components : [];
    } catch { comps = []; }
  }
  if (!comps.length) console.warn('⚠ 拿不到器件清单（_design.snapshot.json 缺失或无 components），器件高度用回退值 ' + ENC.defaultCompH + 'mm');

  // 器件高度表（可选）
  const metricsPath = join(ROOT, 'designs', '_package-metrics.json');
  const metrics = existsSync(metricsPath) ? JSON.parse(readFileSync(metricsPath, 'utf8')).packages || {} : {};

  // EDA 缓存：用 lcsc 反查封装名（快照里没有封装名）
  const edaCache = {};
  const cacheDir = join(ROOT, 'out', '_edacache');
  for (const c of comps) {
    if (!c || !c.lcsc) continue;
    const f = join(cacheDir, c.lcsc + '.json');
    if (existsSync(f)) {
      try { edaCache[c.lcsc] = JSON.parse(readFileSync(f, 'utf8')); } catch { /* 坏缓存按缺失处理 */ }
    }
  }

  // 安装孔：外壳螺柱必须与**实际**孔位同轴，而不是固定四角。
  // 孔位来自 mounting-holes 的同一个规划器（含禁布判定）——
  // 这条链保证「PCB 上有几个孔、外壳就有几个螺柱、位置一一对应」。
  let holes = null;
  try {
    const mh = await import('./mounting-holes.mjs');
    const compsForKeepout = mh.compsFromRunDir(dir);
    const hp = mh.planWithKeepout({ design: run, run, comps: compsForKeepout });
    if (hp && hp.ok && Array.isArray(hp.holes) && hp.holes.length) {
      holes = hp.holes;
      console.log(`安装孔 ${holes.length} 个（禁布判定基于 ${compsForKeepout.length} 个元件）`
        + (hp.dropped && hp.dropped.length ? `，丢弃 ${hp.dropped.join(',')}` : ''));
    } else if (hp && hp.skipped) {
      console.log(`安装孔：本板不放（${hp.why}），外壳螺柱退回四角`);
    }
  } catch (e) {
    console.warn('⚠ 读安装孔失败，外壳螺柱退回四角：' + (e && e.message));
  }

  const plan = planEnclosure({
    widthMil: run.boardWidthMil, heightMil: run.boardHeightMil,
    comps, metrics, edaCache, holes,
  });
  console.log(`板 ${plan.boardMm.w}×${plan.boardMm.h} mm → 外壳 ${plan.outerMm.w}×${plan.outerMm.h} mm`);
  console.log(`最高器件 ${plan.maxCompH} mm${plan.tallest ? ` (${plan.tallest.des} ${plan.tallest.footprint})` : ' [回退值]'}`);
  console.log(`下壳高 ${plan.baseH} mm，上盖 ${plan.lidH} mm`);

  // 接插件开口：位置只从 PnP 实测坐标推，不猜
  let pnp = [];
  const pnpPath = join(dir, 'PnP.csv');
  if (existsSync(pnpPath)) {
    const lines = readFileSync(pnpPath, 'utf8').split(/\r?\n/).filter(Boolean);
    const head = lines[0].split(',');
    const idx = (name) => head.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());
    const iDes = idx('Designator'), iDev = idx('Device'), iFp = idx('Footprint');
    const iX = idx('Mid X'), iY = idx('Mid Y');
    // Rotation 决定接插件的**腔口朝向**。少了它就只能按「离哪条边最近」猜，
    // 而那个启发式在角上的器件上会选错墙（实测 usbc-port：中心离 +Y 边 5.38，
    // 离 +X 边 5.67，于是选了 +Y，但腔口实际朝 +X —— 外壳开错墙，插不进线）。
    const iRot = idx('Rotation');
    if (iX >= 0 && iY >= 0) {
      for (const l of lines.slice(1)) {
        const c = l.split(',');
        const rot = iRot >= 0 ? Number(c[iRot]) : NaN;
        pnp.push({
          des: c[iDes] || '', device: c[iDev] || '', footprint: c[iFp] || '',
          x: Number(c[iX]), y: Number(c[iY]),
          rot: Number.isFinite(rot) ? ((rot % 360) + 360) % 360 : null,
        });
      }
    }
  }
  const cut = planCutouts({ pnp, boardMm: plan.boardMm, outerMm: plan.outerMm });
  if (cut.cutouts.length) {
    console.log(`接插件开口 ${cut.cutouts.length} 处：`);
    for (const c of cut.cutouts) {
      console.log(`  ${c.des.padEnd(5)} ${c.side} 边，距边 ${c.distToEdge}mm，口 ${c.width}×${c.height}mm`);
    }
  } else {
    console.log(`接插件开口：无（${cut.why}）`);
  }
  plan.cutouts = cut.cutouts;

  const tpl = readFileSync(join(ROOT, 'scripts', 'forma', 'enclosure.template.forma'), 'utf8');
  const rs = renderScript(tpl, buildVals(plan, renderCutoutCode(cut.cutouts)));
  if (!rs.ok) { console.error('模板渲染失败: ' + rs.why); process.exit(1); }

  const outDir = join(dir, 'enclosure');
  mkdirSync(outDir, { recursive: true });
  const scriptPath = join(outDir, 'enclosure.forma');
  writeFileSync(scriptPath, rs.script, 'utf8');

  const res = runForma(forma, scriptPath, outDir);
  if (!res.proof) { console.error('forma 无 JSON 输出:\n' + (res.raw || res.stderr).slice(0, 600)); process.exit(1); }
  if (!res.proof.ok) { console.error('forma 失败: ' + JSON.stringify(res.proof).slice(0, 500)); process.exit(1); }

  writeFileSync(join(outDir, 'proof.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    plan, formaProof: res.proof,
    // 接插件开口也记进 proof，供自证闸门复算「口是不是真的开在板面高度」
    cutouts: plan.cutouts || [],
    stepOk: res.stepOk,
  }, null, 2) + '\n', 'utf8');

  for (const [name, p] of Object.entries(res.proof.parts || {})) {
    console.log(`  ${name.padEnd(5)} WT=${p.watertight} NM=${p.non_manifold_edges} B=${p.boundary_edges} vol=${p.volume.toFixed(1)} size=${p.size.map((x) => x.toFixed(2)).join('×')}`);
    if (!p.watertight) { console.error(`  ✗ ${name} 不水密`); process.exit(1); }
  }
  console.log(`\n产物: ${outDir}`);
  process.exit(0);
}
