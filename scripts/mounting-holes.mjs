#!/usr/bin/env node
// mounting-holes.mjs —— 安装孔：规划 + 禁布 + 注入钻孔文件。
//
// ── 为什么不用「安装孔器件」 ───────────────────────────────────────
// 第一反应是去器件库找一个「M3 安装孔」料号，走现有 addPart 通路。
// 实测否掉了这条路：搜到的两个候选
//   C9900010428  名称 "M2*4*2.5"      封装 M2_Hole_SMT_4
//   C9900001974  名称 "SMTSO3280CTJ"  封装 SMT-M3*0.5
// 它们的封装都是 **4 个 SMT 焊盘、没有任何钻孔字段**（我逐个取了
// lib_Footprint.getGeometry 看 pads，`hasHoleField: false`）。
// 也就是贴片螺柱/螺纹垫片 —— 螺丝**穿不过板子**，装上等于没装。
// 而且两者都是社区上传件（无厂商、无 datasheet）、都算扩展库（要收上料费）。
//
// 结论：安装孔必须做成**板级 NPTH 钻孔**（非镀铜通孔），
// 这才是工程上正确、且嘉立创按孔收费（而非按料号收上料费）的表示。
//
// ── 为什么可以直接改钻孔文件 ───────────────────────────────────────
// 实测（2026-12-06）：在真实产物 Gerber.zip 里注入
// `Drill_NPTH_Through.DRL`（4 个 Ø3.2mm M3 孔，INSET 3.5mm）后，
// `fabcheck` 仍 **exit 0 / 0 阻断**。所以这条路不会破坏可下单性。
// 同时验证了坐标系：GKO 板框 `%FSLAX45`（1e-5 mm）与钻孔文件 `METRIC`
// 是同一坐标系 —— 既有钻孔全部落在 GKO 板框内，交叉校验通过。
//
// ── 退出码（与仓库其它闸门一致）───────────────────────────────────
//   0 = 成功（或按设计合理跳过）  1 = 结论为「不能做」  2 = 环境/调用问题
import { existsSync, readFileSync, writeFileSync, copyFileSync, unlinkSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..');

// 螺丝规格 → 通孔直径（mm）。按 ISO 273 中等装配：
//   M2 → 2.2   M2.5 → 2.7   M3 → 3.2   M4 → 4.3
// 键必须加引号：`M2.5` 不加引号会被解析成 `M2` `.` `5`（SyntaxError: Unexpected number）。
export const THREADS = {
  M2: { holeMm: 2.2, headMm: 3.8, tapDrillMm: 1.6 },
  'M2.5': { holeMm: 2.7, headMm: 4.7, tapDrillMm: 2.05 },
  M3: { holeMm: 3.2, headMm: 5.5, tapDrillMm: 2.5 },
  M4: { holeMm: 4.3, headMm: 7.0, tapDrillMm: 3.3 },
};

const MIL = 0.0254;          // mm per mil
const DEFAULT_INSET_MM = 3.5; // 孔心到板边距离
const KEEPOUT_PAD_MM = 1.0;   // 禁布区 = 螺丝头半径 + 1mm
// 默认安装孔直径（M3 通孔）。对账时用它识别「哪些孔是我们加的」——
// 不能从 holes[0] 推，因为「整板不放孔」时 holes 是空的。
const MOUNT_HOLE_MM = 3.2;

/**
 * 规划四角安装孔。
 *
 * 坐标系与 Gerber 导出保持一致：板框左上角为 (0, 0)，
 * X 向右为正、Y **向下为负**（实测 GKO 的 Y 是 -height..0）。
 * 这个方向不是约定俗成，是从真实 GKO 读出来的：Y 范围 -19.050..0.000。
 *
 * @param {{widthMil:number,heightMil:number,thread?:string,insetMm?:number}} opt
 */
export function planHoles({ widthMil, heightMil, thread = 'M3', insetMm = DEFAULT_INSET_MM }) {
  const spec = THREADS[thread];
  if (!spec) return { ok: false, why: `不支持的螺丝规格 ${thread}（可选 ${Object.keys(THREADS).join('/')}）` };

  const wMm = widthMil * MIL;
  const hMm = heightMil * MIL;

  // 板子太小放不下四个孔（例如 8mm 见方）
  const minSpan = 2 * insetMm + spec.holeMm;
  if (wMm < minSpan || hMm < minSpan) {
    return {
      ok: true, skipped: true, holes: [],
      why: `板框 ${wMm.toFixed(2)}×${hMm.toFixed(2)} mm 太小，放不下 ${thread} 四角孔（需 ≥${minSpan.toFixed(1)}mm）`,
    };
  }

  const x0 = insetMm;
  const x1 = wMm - insetMm;
  const y0 = -insetMm;              // 上边（Y 负方向）
  const y1 = -(hMm - insetMm);      // 下边

  const holes = [
    { id: 'MH1', x: x0, y: y0 },
    { id: 'MH2', x: x1, y: y0 },
    { id: 'MH3', x: x0, y: y1 },
    { id: 'MH4', x: x1, y: y1 },
  ].map((h) => ({
    ...h,
    thread,
    holeMm: spec.holeMm,
    keepoutRmm: spec.headMm / 2 + KEEPOUT_PAD_MM,
    // 同时给出 mil 版本，方便与设计 JSON 的板框单位对齐
    xMil: h.x / MIL, yMil: h.y / MIL,
  }));

  return { ok: true, skipped: false, holes, thread, insetMm, boardMm: { w: wMm, h: hMm } };
}

/**
 * 检查孔位是否与元件冲突（禁布区判定）。
 *
 * 用元件的**矩形外框**与孔的**圆**做距离判定：矩形到圆心的最短距离
 * 小于 keepoutR 即冲突。这比"圆心落在矩形内"严格 —— 后者会漏掉
 * 元件边角压到孔边的情况。
 *
 * ── 长宽必须分开用（这里改过一次）─────────────────────────────────
 * 第一版写的是 `half = max(w,h)/2`，把一个矩形当成**边长取最长边的正方形**。
 * 对 0805 之类的近方形件没问题，但对细长件会严重过度保守：
 * 8P 排针实测 20.0×2.54mm，被当成 20×20 的方框 ⇒ 覆盖大半个板，
 * 把本来合法的角孔全部判成冲突、整板不放孔。这是**判据错**，不是容差问题。
 * 现在按 (w, h) 分别计算；有 rotation 时对 90°/270° 交换长宽（保守且正确）。
 *
 * @param {Array} holes  planHoles 的输出
 * @param {Array<{des:string,x:number,y:number,w:number,h:number,rot?:number}>} comps
 *        元件中心与尺寸（mm）。rot 为度，缺省 0。
 */
export function checkKeepout(holes, comps) {
  const conflicts = [];
  for (const h of holes) {
    for (const c of comps) {
      const w = Number(c.w) || 0;
      const hh = Number(c.h) || 0;
      if (!w || !hh) continue;            // 没尺寸的不参与判定（不猜）
      // 旋转 90°/270° 时长宽互换
      const rot = Number(c.rot) || 0;
      const quarter = Math.round(((rot % 360) + 360) % 360 / 90) % 2 === 1;
      const ex = (quarter ? hh : w) / 2;
      const ey = (quarter ? w : hh) / 2;
      const dx = Math.max(Math.abs(h.x - c.x) - ex, 0);
      const dy = Math.max(Math.abs(h.y - c.y) - ey, 0);
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < h.keepoutRmm) {
        conflicts.push({ hole: h.id, des: c.des, distMm: +dist.toFixed(3), needMm: +h.keepoutRmm.toFixed(3) });
      }
    }
  }
  return conflicts;
}

/**
 * 一组孔是否构成「能装住板子」的紧固。
 *
 * 判据：至少 2 个孔，且**不共线**（不能全在同一 X 或同一 Y 上）。
 *
 * 为什么必须查共线：实测按键板在 M3 下只剩 MH2+MH4，两个都在右侧
 * （x 相同、y 不同）。两个同侧孔只能限制两个平移自由度，
 * 板子会绕这条边转 —— 装上等于没装。
 * 「剩 ≥2 个」这个门槛不够，得再加一条「不共线」。
 */
export function isStableMount(holes) {
  if (!Array.isArray(holes) || holes.length < 2) return false;
  const xs = new Set(holes.map((h) => h.x.toFixed(3)));
  const ys = new Set(holes.map((h) => h.y.toFixed(3)));
  return xs.size >= 2 && ys.size >= 2;
}

/** 从设计 JSON 与 _run.json 推出「哪些孔能放」。冲突的角位丢弃，剩 <2 个或不共线则整板跳过。 */
export function planWithKeepout({ design, run, comps }) {
  const wMil = design?.boardWidthMil ?? run?.boardWidthMil;
  const hMil = design?.boardHeightMil ?? run?.boardHeightMil;
  if (!wMil || !hMil) return { ok: false, why: '拿不到板框尺寸（boardWidthMil/boardHeightMil）' };

  const mode = design?.mountingHoles?.mode || 'auto';
  if (mode === 'off') return { ok: true, skipped: true, holes: [], why: '设计里明确关闭（mountingHoles.mode=off）' };

  const thread = design?.mountingHoles?.thread || 'M3';
  const plan = planHoles({ widthMil: wMil, heightMil: hMil, thread });
  if (!plan.ok || plan.skipped) return plan;

  const conflicts = checkKeepout(plan.holes, comps || []);
  const bad = new Set(conflicts.map((c) => c.hole));
  const kept = plan.holes.filter((h) => !bad.has(h.id));

  // 不做自动降级（试过 M3→M2.5→M2）：用户说 M3 就装 M3，
  // 悄悄换成 M2 会让人拿到一块「孔位对不上自己螺丝」的板。
  // 放不下就明确说不放，并说清为什么 —— 让人自己决定换规格还是挪元件。
  if (!isStableMount(kept)) {
    const why = kept.length < 2
      ? `${thread} 孔位与元件冲突过多（只剩 ${kept.length} 个可用），整板不放安装孔`
      : `剩余 ${kept.length} 个孔共线（${kept.map((h) => h.id).join(',')}），装不住板子，整板不放`;
    return { ok: true, skipped: true, holes: [], conflicts, thread, why };
  }
  return { ...plan, holes: kept, dropped: [...bad], conflicts, thread };
}

/**
 * 对账：删掉「以前注入过、但现在的规划里已经没有」的安装孔。
 *
 * ── 为什么必须有这一步 ───────────────────────────────────────────────
 * 注入是**只增不减**的（幂等靠"同坐标同直径就跳过"）。于是当规划发生变化时，
 * 旧孔会永久留在钻孔文件里。实测就发生了：加入禁布判定后 USB-C 板的 MH2
 * 被正确判为冲突（落在连接器体内、距离 0），但磁盘上那个 Ø3.2 孔还在 ——
 * 也就是说板子照样会在 USB 连接器下面钻一个 3.2mm 的洞。
 * 「判定对了但文件没改」比判定错更危险，因为报表是绿的。
 *
 * ── 只删「确定是我们自己加的」那些 ─────────────────────────────────
 * 判据严格：只在**直径等于安装孔直径**的那把刀下面删坐标。
 * EDA 导出的既有定位孔是 Ø0.6/Ø0.8 之类，直径对不上，绝不会被碰。
 * 同时保留其它刀具与坐标完全不动。
 *
 * @returns {{text: string, removed: Array<{x:number,y:number}>}}
 */
/**
 * 数 Excellon 文本里指定直径的孔坐标个数（按刀号分组）。
 * EDA 既有定位孔直径不同，不会计入。
 */
function countMountDiaHoles(text, dia) {
  if (!text) return 0;
  const toolDia = new Map();
  let cur = null;
  let n = 0;
  for (const raw of text.split(/\r?\n/)) {
    const s = raw.trim();
    const md = s.match(/^T(\d+)C([\d.]+)$/i);
    if (md) { toolDia.set(Number(md[1]), Number(md[2])); continue; }
    const mt = s.match(/^T(\d+)$/i);
    if (mt) { cur = Number(mt[1]); continue; }
    if (/^X-?[\d.]+Y-?[\d.]+$/i.test(s) && cur !== null) {
      const d = toolDia.get(cur);
      if (d !== undefined && Math.abs(d - dia) < 1e-6) n++;
    }
  }
  return n;
}

/**
 * 注入记录：我们到底往这个 zip 里写过哪些坐标。
 *
 * ── 为什么必须有它（不是多余的簿记）─────────────────────────────────
 * 对账要删「上一轮我们写的、这一轮不要的」孔。问题是：**怎么认出哪些孔是我们写的？**
 *
 * 第一版按「直径 == 3.2」认。这很危险 —— EDA 自己也可能画 Ø3.2 的 NPTH 孔
 * （基准孔、定位孔、客户自己放的孔）。那样对账会把**别人的孔**当自己的删掉。
 * 审计已经构造出这个情形：existing 里一个 Ø3.2 @(20,-10)，
 * `strip(existing, 四角4孔)` 直接把它删了，而 fabcheck 不会红。
 *
 * 所以判据换成「**我们记录过这个坐标**」：
 *   - 记录随产物走（`_mounting-holes.json` 放在产物目录里，不进 zip，
 *     因为 zip 是交付给工厂的，不该混入我们自己的一致性元数据）
 *   - 只有「记录里有、本次规划里没有」的坐标才删
 *   - 没有记录（旧产物 / 首次注入）⇒ 什么都不删，只追加
 *
 * 这条取舍的方向是明确的：**漏删一个旧孔**只是多一个孔，
 * **误删一个别人的孔**是板子做坏。宁可多一个孔。
 */
const INJECT_RECORD = '_mounting-holes.json';

/** 读注入记录。没有 / 坏了都返回空数组（语义 = 没记录过任何坐标 ⇒ 不删）。 */
function readInjectRecord(zipPath) {
  const f = join(dirname(zipPath), INJECT_RECORD);
  if (!existsSync(f)) return [];
  try {
    const j = JSON.parse(readFileSync(f, 'utf8'));
    const arr = Array.isArray(j.injected) ? j.injected : [];
    return arr.filter((h) => h && Number.isFinite(Number(h.x)) && Number.isFinite(Number(h.y)))
      .map((h) => ({ x: Number(h.x), y: Number(h.y), dia: Number(h.dia) || MOUNT_HOLE_MM }));
  } catch {
    // 记录坏了 ⇒ 当作「没记录」⇒ 不删任何东西。仍然是安全方向。
    return [];
  }
}

/** 写注入记录（原子写：先写 .tmp 再 rename，避免半截文件）。 */
function writeInjectRecord(zipPath, holes) {
  const f = join(dirname(zipPath), INJECT_RECORD);
  const tmp = f + '.tmp';
  // ★ 记录必须**累加**，不能覆盖。
  //
  // 踩到的真漏洞：第一版每次注入都把记录整体覆盖成本次规划。
  // 于是「A 轮注入 4 孔 → B 轮规划 3 孔」时：
  //   B 轮开始时读到的记录是 A 轮的 4 个（对，能删掉第 4 个），
  //   但 B 轮写回时把它覆盖成 3 个 ⇒ 那个已删孔的坐标**从记录里消失了**。
  // 若之后又有 C 轮把孔加回来、D 轮再删，历史就断链。
  // 更糟的是：任何一轮只写「本次规划」，都无法表达「我们曾经写过但现在不要了」。
  //
  // 现在的语义：记录 = 「我们写过的坐标的**并集**」 ∪ 「本次规划」。
  // 对账只删「并集里有、本次规划没有」的，删完那些坐标可以留在并集里
  // （下次对账再遇到会再删一次，幂等且安全）—— 而漏记一个坐标就会永久删不掉。
  const prev = readInjectRecord(zipPath);
  const seen = new Map();
  for (const h of [...prev, ...holes]) {
    seen.set(`${h.x.toFixed(3)}|${h.y.toFixed(3)}`, {
      x: +Number(h.x).toFixed(5), y: +Number(h.y).toFixed(5),
      dia: Number(h.dia ?? h.holeMm) || MOUNT_HOLE_MM,
    });
  }
  const payload = {
    note: '我们写进 Drill_NPTH_Through.DRL 过的全部安装孔坐标（PCB 系 mm，Y 为负方向），'
      + '是并集不是本快照。对账靠它精确识别「哪些孔是我们写的」，避免误删 EDA 既有孔。'
      + '不要手工裁剪这个列表 —— 删掉条目会让对应的孔再也无法被自动清理。',
    updatedAt: new Date().toISOString(),
    injected: [...seen.values()],
  };
  try {
    writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    renameSync(tmp, f);
    return true;
  } catch {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* 忽略 */ }
    return false;                    // 记录写失败不影响本次注入，只是下次不能精确对账
  }
}

/**
 * 对账：删掉「以前注入过、但现在的规划里已经没有」的安装孔。
 *
 * ── 为什么必须有这一步 ───────────────────────────────────────────────
 * 注入是**只增不减**的（幂等靠"同坐标同直径就跳过"）。于是当规划发生变化时，
 * 旧孔会永久留在钻孔文件里。实测就发生了：加入禁布判定后 USB-C 板的 MH2
 * 被正确判为冲突（落在连接器体内、距离 0），但磁盘上那个 Ø3.2 孔还在 ——
 * 也就是说板子照样会在 USB 连接器下面钻一个 3.2mm 的洞。
 * 「判定对了但文件没改」比判定错更危险，因为报表是绿的。
 *
 * ── 认领判据（改过一次，方向很重要）───────────────────────────────
 * 只删**注入记录里有**的坐标。不看直径 —— 直径认领会误删 EDA 自画的同径孔。
 * 这条取舍：漏删 = 多一个孔（可接受）；误删 = 板子做坏（不可接受）。
 *
 * @param {string} existingText  当前 NPTH 文本
 * @param {Array}  holes         **本次**规划的孔
 * @param {Array}  prevInjected  **上次**我们写过的坐标（readInjectRecord 的输出）
 * @returns {{text: string, removed: Array<{x:number,y:number}>}}
 */
export function stripStaleMountingHoles(existingText, holes, prevInjected = []) {
  if (!existingText || !existingText.trim()) {
    return { text: existingText || '', removed: [] };
  }
  // 没记录过 ⇒ 不知道哪些是自己的 ⇒ 一个都不删。
  // 这是安全方向，也是「首次注入」的正常路径。
  if (!Array.isArray(prevInjected) || !prevInjected.length) {
    return { text: existingText, removed: [] };
  }

  const keepCoords = holes.map((h) => `${h.x.toFixed(3)}|${h.y.toFixed(3)}`);
  // 只有「记录里有、本次不要」的坐标才是删除候选
  const staleCoords = prevInjected
    .map((h) => `${h.x.toFixed(3)}|${h.y.toFixed(3)}`)
    .filter((k) => !keepCoords.includes(k));
  if (!staleCoords.length) return { text: existingText, removed: [] };

  const lines = existingText.split(/\r?\n/);
  const holeRe = /^X(-?[\d.]+)Y(-?[\d.]+)\s*$/;

  const out = [];
  const removed = [];
  for (const raw of lines) {
    const t = raw.trim();
    const mh = t.match(holeRe);
    if (mh) {
      const key = `${Number(mh[1]).toFixed(3)}|${Number(mh[2]).toFixed(3)}`;
      if (staleCoords.includes(key)) {
        removed.push({ x: Number(mh[1]), y: Number(mh[2]) });
        continue;                     // 丢掉这个坐标
      }
    }
    out.push(raw);
  }
  return { text: out.join('\n'), removed };
}


/**
 * 从产物目录造出禁布判定需要的元件框表。
 *
 * ── 为什么必须有这个函数 ─────────────────────────────────────────────
 * `checkKeepout` 本身是对的，但**所有调用方都传 `comps: []`**，
 * 于是禁布判定等于死代码：孔永远按四角放，不看那里有没有元件。
 * 这条是实测发现的（CLI 里写着 `planWithKeepout({ design: run, run, comps: [] })`），
 * 计划里「带禁布区」这一条其实没真正生效。
 *
 * ── 数据链路（踩过一个坑才定下来）─────────────────────────────────
 * 直觉写法是「PnP.csv 的 Footprint → _package-metrics」。**实测 0 命中**：
 *   PnP 里是 EDA **库**封装名  `C0805` / `HDR-TH_8P-P2.54-V-M-4` / `OSC-SMD_4P-...`
 *   度量表的键是**目录**封装名  `0805` / `排针插件,P=2.54mm-黑色` / `SMD7050-4P`
 * 两套命名各说各话，47 种 PnP 封装名与 68 个度量键的交集是 0。
 *
 * 正确链路（全部是既有产物，不新增依赖）：
 *   PnP.Designator → _design.snapshot.json 的 des→lcsc
 *   → out/_edacache/<lcsc>.json 的 footprintName
 *   → designs/_package-metrics.json 的 {wMm,dMm}
 * 这条链把「EDA 是权威」贯彻到底：目录里不抄封装，尺寸也由 EDA 封装名查表。
 *
 * 拿不到尺寸的元件**不参与判定**（不猜 0 尺寸，也不给默认值）——
 * 宁可放过一个可能的冲突，也不要凭猜测删掉合法孔位。
 */
export function compsFromRunDir(dir) {
  const pnpPath = join(dir, 'PnP.csv');
  const snapPath = join(dir, '_design.snapshot.json');
  const metPath = join(ROOT, 'designs', '_package-metrics.json');
  if (!existsSync(pnpPath) || !existsSync(snapPath)) return [];

  let metrics = {};
  try { metrics = JSON.parse(readFileSync(metPath, 'utf8')).packages || {}; } catch { return []; }

  // des → lcsc（快照）
  let snap;
  try { snap = JSON.parse(readFileSync(snapPath, 'utf8')); } catch { return []; }
  const lcscByDes = new Map();
  for (const c of snap.components || []) {
    if (c.des && c.lcsc) lcscByDes.set(String(c.des).trim(), String(c.lcsc).trim());
  }

  // lcsc → footprintName（EDA 缓存）
  const fpByLcsc = new Map();
  const cacheOf = (lcsc) => {
    if (fpByLcsc.has(lcsc)) return fpByLcsc.get(lcsc);
    const f = join(ROOT, 'out', '_edacache', lcsc + '.json');
    let fp = null;
    if (existsSync(f)) {
      try { fp = JSON.parse(readFileSync(f, 'utf8')).footprintName || null; } catch { fp = null; }
    }
    fpByLcsc.set(lcsc, fp);
    return fp;
  };

  // PnP：中心坐标 + 旋转（注意 BOM 的 \ufeff 会让表头匹配失败）
  let raw;
  try { raw = readFileSync(pnpPath, 'utf8'); } catch { return []; }
  raw = raw.replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const head = lines[0].replace(/^\uFEFF/, '').split(',').map((h) => h.trim().toLowerCase());
  const idx = (n) => head.indexOf(n.toLowerCase());
  const iDes = idx('Designator'), iX = idx('Mid X'), iY = idx('Mid Y'), iRot = idx('Rotation');
  if (iDes < 0 || iX < 0 || iY < 0) return [];

  const out = [];
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    const des = (c[iDes] || '').trim();
    const x = Number(c[iX]), y = Number(c[iY]);
    if (!des || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    const lcsc = lcscByDes.get(des);
    if (!lcsc) continue;
    const fp = cacheOf(lcsc);
    if (!fp) continue;
    const m = metrics[fp];
    if (!m || !m.wMm || !m.dMm) continue;      // 没尺寸 → 不参与判定
    out.push({
      des, x, y,
      w: Number(m.wMm), h: Number(m.dMm),
      rot: iRot >= 0 ? (Number(c[iRot]) || 0) : 0,
      footprint: fp,
    });
  }
  return out;
}


/**
 * 生成 Excellon NPTH 钻孔文件内容。
 *
 * 格式照抄嘉立创自己的 PTH 文件（实测样本）：
 *   ;TYPE=NON_PLATED  → 关键：告诉工厂这是非镀铜孔
 *   M48 / METRIC,LZ / 刀号定义 / % / G05 / G90 / T01 / 坐标 / M30
 * 单位 METRIC 且直接用 mm（LZ = 省略前导零）。
 */
export function buildNpthDrill(holes) {
  if (!holes.length) return null;
  const dia = holes[0].holeMm;
  const lines = [
    ';TYPE=NON_PLATED',
    ';Layer: NPTH_Through',
    ';Generated by pcb-auto scripts/mounting-holes.mjs',
    'M48',
    'METRIC,LZ,0000.00000',
    `;Hole size 1 = ${dia.toFixed(5)} METRIC`,
    `T01C${dia.toFixed(5)}`,
    '%',
    'G05',
    'G90',
    'T01',
    ...holes.map((h) => `X${h.x.toFixed(5)}Y${h.y.toFixed(5)}`),
    'M30',
    '',
  ];
  return lines.join('\n');
}

/**
 * 把安装孔**合并**进 NPTH 钻孔文件（保留既有孔）。
 *
 * ── 这里踩过一个会毁板的坑 ─────────────────────────────────────────
 * 第一版是「往 zip 里写一个 Drill_NPTH_Through.DRL」，即**覆盖**。
 * 但实测发现 EDA 导出器**本来就会生成**这个文件：通孔元件封装上的
 * 非镀铜孔（TYPE-C 外壳定位脚 Ø0.6、OLED 排针定位孔等）都记在里面。
 * 例：`AI_USB_C_入口板` 的 NPTH 文件里已有 2 个 Ø0.6 孔。
 * 覆盖的后果是**原有孔从制造文件里消失** —— 板子做出来连接器插不进去，
 * 而 fabcheck 不会报（它只检查孔是否越界/重复，不检查"少没少"）。
 *
 * 所以必须合并：
 *   1. 解析既有文件里的刀具定义（`T01C0.60000`）
 *   2. 我的 M3 孔用**下一个空闲刀号**（如 T02）
 *   3. 保留既有孔坐标，追加我的
 * 若既有文件不存在，则新建一个完整的。
 *
 * 用 .tmp + replace 保证失败时原文件不坏。
 */
export function mergeNpthDrill(existingText, holes) {
  const newContent = buildNpthDrill(holes);
  if (!newContent) return { ok: true, skipped: true, why: '没有孔要注入' };

  // 没有既有文件 → 直接新建
  if (!existingText || !existingText.trim()) {
    return { ok: true, content: newContent, mode: 'create', keptHoles: 0, addedHoles: holes.length, skippedExisting: 0 };
  }

  const lines = existingText.split(/\r?\n/);
  const toolRe = /^T(\d+)C([\d.]+)\s*$/i;
  const holeRe = /^X(-?[\d.]+)Y(-?[\d.]+)\s*$/;

  // ── 解析既有内容：刀具表 + 每个孔（带当时生效的直径）──────────────
  // 为什么要记直径：同一坐标上若已有**不同直径**的孔，那不是重复，
  // 而是一个需要人判断的冲突；只有"同坐标 + 同直径"才是重复。
  const existingTools = new Map();
  const currentToolHoleRe = /^T(\d+)\s*$/i;
  const existingHoles = [];              // {x, y, dia}
  let curTool = null;
  for (const raw of lines) {
    const t = raw.trim();
    const mTool = t.match(toolRe);
    if (mTool) { existingTools.set(Number(mTool[1]), Number(mTool[2])); continue; }
    const mCur = t.match(currentToolHoleRe);
    if (mCur) { curTool = Number(mCur[1]); continue; }
    const mHole = t.match(holeRe);
    if (mHole) {
      existingHoles.push({ x: Number(mHole[1]), y: Number(mHole[2]), dia: existingTools.get(curTool) ?? null });
    }
  }

  const keptHoles = existingHoles.length;
  if (!existingTools.size) {
    return { ok: true, content: newContent, mode: 'create', keptHoles, addedHoles: holes.length, skippedExisting: 0 };
  }

  // ── 幂等：跳过已经存在的同坐标同直径孔 ────────────────────────────
  // 实测踩到的 bug：对同一个产物目录跑两次注入，孔数从 4 变 8 ——
  // 同一坐标钻孔两次。fabcheck 不会为此变红，但工厂可能判重孔，
  // 而且"跑两次结果不同"本身就违反幂等。
  const myDia = holes[0].holeMm;
  const EPS = 0.01;   // mm
  const toAdd = holes.filter((h) => !existingHoles.some(
    (e) => Math.abs(e.x - h.x) <= EPS && Math.abs(e.y - h.y) <= EPS
      && (e.dia === null || Math.abs(e.dia - myDia) <= 1e-6),
  ));
  if (!toAdd.length) {
    return {
      ok: true, content: existingText, mode: 'noop', keptHoles,
      addedHoles: 0, skippedExisting: holes.length,
      why: '这 4 个安装孔已经在文件里了（幂等跳过）',
    };
  }

  // 下一个空闲刀号
  let nextNo = 1;
  while (existingTools.has(nextNo)) nextNo++;
  let reuseNo = null;
  for (const [no, dia] of existingTools) {
    if (Math.abs(dia - myDia) < 1e-6) { reuseNo = no; break; }
  }
  const toolNo = reuseNo ?? nextNo;
  const toolId = 'T' + String(toolNo).padStart(2, '0');

  // ── 重组：插刀具、在最后一个既有孔后追加新孔 ──────────────────────
  const out = [];
  const firstToolIdx = lines.findIndex((l) => toolRe.test(l.trim()) || currentToolHoleRe.test(l.trim()));
  let lastHoleIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (holeRe.test(lines[i].trim())) lastHoleIdx = i;
  }

  for (let i = 0; i < lines.length; i++) {
    if (i === firstToolIdx && reuseNo === null) {
      out.push(`;Hole size (mounting) = ${myDia.toFixed(5)} METRIC`);
      out.push(`${toolId}C${myDia.toFixed(5)}`);
    }
    out.push(lines[i]);
    if (lastHoleIdx >= 0 && i === lastHoleIdx) {
      // ★ 追加孔前必须确认「当前生效的刀号就是我的刀」。
      //   踩过的 bug：早版只在 `reuseNo !== null` 时才切刀，于是新孔坐标
      //   落在**上一把刀**（可能是既有 Ø0.6 定位孔）下面 —— 同一坐标出现
      //   Ø0.6 和 Ø3.2 两个孔，钻孔文件冲突，而 fabcheck 不报。
      //   现在的判据不靠 reuseNo，而是**回溯实际的当前刀号**：
      //   若已经是我的刀就什么都不写（否则会插入多余的 `T0x` 行，
      //   让"读出来再写回去"不逐字节相等，幂等判定永远失败）。
      let cur = null;
      for (const l of out) {
        const mt = l.trim().match(/^T(\d+)$/i);
        if (mt) cur = Number(mt[1]);
      }
      if (cur !== toolNo) out.push(toolId);
      for (const h of toAdd) out.push(`X${h.x.toFixed(5)}Y${h.y.toFixed(5)}`);
    }
  }
  // 既有文件有刀定义但零孔：插到 M30 前
  if (lastHoleIdx < 0) {
    const m30 = out.findIndex((l) => /^M30\s*$/i.test(l.trim()));
    const ins = m30 >= 0 ? m30 : out.length;
    out.splice(ins, 0, toolId, ...toAdd.map((h) => `X${h.x.toFixed(5)}Y${h.y.toFixed(5)}`));
  }

  // ── 规范化：把「最后一个孔之后、M30 之前」收成至多一行刀号 ──────────
  // 为什么需要：增量合并会留下 `T02` `T02` 这种重复切刀行。
  // 虽然解析器一般容忍，但它让文件看起来像有 bug，也说明合并逻辑不够收敛。
  // 做法：找最后一个孔行与 M30 之间的所有「纯刀号行」全删掉，只在最后孔后
  // 保留一行（若最后孔用的就是 toolId，则连那一行也不需要）。
  const holeIdx = out.map((l, i) => ({ i, t: l.trim() }))
    .filter((x) => holeRe.test(x.t));
  const m30Idx = out.findIndex((l) => /^M30\s*$/i.test(l.trim()));
  if (holeIdx.length) {
    const lastHole = holeIdx[holeIdx.length - 1].i;
    const end = m30Idx > lastHole ? m30Idx : out.length;
    // 删掉区间内的纯刀号行
    const kept = [];
    for (let i = 0; i < out.length; i++) {
      if (i > lastHole && i < end && /^T\d+\s*$/i.test(out[i].trim())) continue;
      kept.push(out[i]);
    }
    out.length = 0;
    out.push(...kept);
  }

  return {
    ok: true, content: out.join('\n'), mode: 'merge',
    keptHoles, addedHoles: toAdd.length,
    skippedExisting: holes.length - toAdd.length,
    toolId, reusedTool: reuseNo !== null,
  };
}

/**
 * 清掉**我们注入过**的安装孔（保留 EDA 既有孔，包括同直径的）。
 *
 * 用途：规划结论是「整板不放孔」时把历史注入的孔撤掉。
 * 只删注入记录里有的坐标 —— 不按直径认领（会误删 EDA 自画的 Ø3.2）。
 */
export function clearMountingHoles(zipPath) {
  const NPTH_NAME = 'Drill_NPTH_Through.DRL';
  let existing = null;
  try {
    existing = execFileSync('python', ['-c', `
import sys, zipfile, json
z = zipfile.ZipFile(sys.argv[1])
name = sys.argv[2]
if name not in z.namelist():
    print(json.dumps({'state': 'absent'})); sys.exit(0)
print(json.dumps({'state': 'ok', 'text': z.read(name).decode('utf-8', 'replace')}))
`, zipPath, NPTH_NAME], { encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  } catch (e) {
    // 读不出就不能动 —— 与 injectDrill 同一条理由
    return { ok: false, removed: [], why: '读不出 NPTH，为免误删而中止：' + String((e && e.message) || e).slice(0, 160) };
  }
  let state;
  try { state = JSON.parse(String(existing).trim().split('\n').pop()); } catch {
    return { ok: false, removed: [], why: '读 NPTH 的探针返回无法解析的内容，中止' };
  }
  if (state.state === 'absent') return { ok: true, removed: [] };
  if (typeof state.text !== 'string') {
    return { ok: false, removed: [], why: `NPTH 状态异常（${state.state}），中止` };
  }

  const prev = readInjectRecord(zipPath);
  if (!prev.length) return { ok: true, removed: [] };   // 没记录过 ⇒ 什么都不删

  const stripped = stripStaleMountingHoles(state.text, [], prev);
  if (!stripped.removed.length) return { ok: true, removed: [] };

  const stamp = `${process.pid}-${Date.now()}`;
  const tmpContent = join(tmpdir(), `pcbauto-npth-clear-${stamp}.txt`);
  const tmpPy = join(tmpdir(), `pcbauto-clear-${stamp}.py`);
  const py = `
import sys, zipfile, os
zp, name, contentPath = sys.argv[1], sys.argv[2], sys.argv[3]
content = open(contentPath, 'r', encoding='utf-8').read()
tmp = zp + '.tmp'
with zipfile.ZipFile(zp) as zin, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        if item.filename == name:
            continue
        zout.writestr(item, zin.read(item.filename))
    zout.writestr(name, content)
os.replace(tmp, zp)
print('OK')
`;
  try {
    writeFileSync(tmpPy, py, 'utf8');
    writeFileSync(tmpContent, stripped.text, 'utf8');
    const out = execFileSync('python', [tmpPy, zipPath, NPTH_NAME, tmpContent],
      { encoding: 'utf8', timeout: 120000 });
    const ok = out.includes('OK');
    // ⚠ 清完**不能**把记录清空。
    //   记录是「我们写过的坐标并集」，不是「当前状态快照」。
    //   清空会让这些坐标再也无法被认领 —— 万一它们又出现在文件里（比如
    //   上游重新导出了含旧孔的 Gerber.zip），就永远删不掉了。
    //   保留记录的代价只是下次对账多一次空操作（幂等），方向是安全的。
    return { ok, removed: stripped.removed };
  } catch (e) {
    return { ok: false, removed: [], why: String((e && e.message) || e).slice(0, 300) };
  } finally {
    for (const f of [tmpContent, tmpPy]) {
      try { if (existsSync(f)) unlinkSync(f); } catch { /* 忽略 */ }
    }
  }
}

/**
 * 把 NPTH 钻孔**合并**进 Gerber.zip（原地重写，保留其它成员）。
 *
 * zip 不支持原地追加成员到已存在的中央目录，必须先建新文件再 replace。
 * 用 .tmp 保证失败时原文件不坏。
 */
export function injectDrill(zipPath, holes) {
  if (!holes.length) return { ok: true, skipped: true, why: '没有孔要注入' };

  const py = `
import sys, zipfile, os
zp, name, contentPath = sys.argv[1], sys.argv[2], sys.argv[3]
content = open(contentPath, 'r', encoding='utf-8').read()
tmp = zp + '.tmp'
with zipfile.ZipFile(zp) as zin, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        # ★ 必须跳过同名条目，否则 zip 里会出现**两个** Drill_NPTH_Through.DRL。
        # 实测警告：UserWarning: Duplicate name: 'Drill_NPTH_Through.DRL'
        # 后果：zip 规范不禁止重名，但读端行为不确定 ——
        # 有的制造软件取**第一个**（旧的，不含安装孔），有的取最后一个。
        # 那种板子做出来少 4 个孔，而 fabcheck 照样 exit 0。
        if item.filename == name:
            continue
        zout.writestr(item, zin.read(item.filename))
    zout.writestr(name, content)
os.replace(tmp, zp)

# 自证：重名必须为 0
with zipfile.ZipFile(zp) as z:
    names = z.namelist()
    dup = [n for n in set(names) if names.count(n) > 1]
    assert not dup, 'ZIP_DUPLICATE:' + ','.join(dup)
print('OK')
`.trim();

  const NPTH_NAME = 'Drill_NPTH_Through.DRL';

  // ── 临时文件放系统 temp，不要放产物目录 ────────────────────────────
  // 踩过的坑：第一版把 `_inject-drill.py` 和 `Gerber.zip.npth.tmp` 写在
  // `out/<board>/` 里且从不删除 —— 清点时发现 46 个产物目录各留了一个。
  // 产物目录是**交付物**，里面不该出现实现细节；而且这两个名字看起来像
  // 流水线组件，会让下游（以及之后读目录的人）误以为是必要文件。
  // 改到 os.tmpdir() 并在 finally 里删掉。
  const stamp = `${process.pid}-${Date.now()}`;
  const tmpContent = join(tmpdir(), `pcbauto-npth-${stamp}.txt`);
  const tmpPy = join(tmpdir(), `pcbauto-inject-drill-${stamp}.py`);

  // ── 读出既有 NPTH 内容 ────────────────────────────────────────────
  // ★ 读失败**必须中止**，绝不当成「没有既有内容」。
  //
  // 为什么这条是硬要求（审计实测出来的真洞）：
  // 原来写成 `catch { existing = '' }`。于是只要 zip 成员读不出来
  // （成员加密码位、zip 局部损坏、python 版本差异……任何原因），
  // 就会走 `mode:'create'` 把整个 NPTH 成员**覆盖**成只有我们的孔 ——
  // EDA 自己写的连接器定位孔（Ø0.6）当场消失。
  // 而 `fabcheck` 前后都是 exit 0（它不检查「少没少孔」），
  // 于是板子做出来连接器插不进去，所有闸门却是绿的。
  //
  // 「读不到输入时保持沉默的检查，不是检查」——这里是它的破坏性版本：
  // 不是沉默，是**基于沉默做了写操作**。
  let existing = null;
  try {
    existing = execFileSync('python', ['-c', `
import sys, zipfile, json
z = zipfile.ZipFile(sys.argv[1])
name = sys.argv[2]
# 显式报告三种状态，让调用方区分「没有成员」和「成员读不出」
if name not in z.namelist():
    print(json.dumps({'state': 'absent'})); sys.exit(0)
data = z.read(name)                      # 这里抛错就是「读不出」，不是「没有」
print(json.dumps({'state': 'ok', 'text': data.decode('utf-8', 'replace')}))
`, zipPath, NPTH_NAME], { encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  } catch (e) {
    return {
      ok: false,
      why: '读不出 zip 里的 NPTH 成员，为了不误删 EDA 既有孔而中止：'
        + String((e && e.message) || e).slice(0, 200),
    };
  }
  let state;
  try { state = JSON.parse(String(existing).trim().split('\n').pop()); } catch {
    return { ok: false, why: '读 NPTH 的探针返回了无法解析的内容，中止（不敢覆盖写）' };
  }
  // state === 'absent' 才是真的「这个成员不存在」（全新板，可以 create）。
  // 其它任何情况都必须拿到文本。
  if (state.state !== 'absent' && (state.state !== 'ok' || typeof state.text !== 'string')) {
    return { ok: false, why: `NPTH 成员状态异常（${state.state}），中止以免误删既有孔` };
  }
  const existingText = state.state === 'absent' ? '' : state.text;

  // 先对账：删掉「以前注入过、但现在规划里没有」的安装孔，
  // 再合并当前规划。少了这一步，规划变了以后旧孔会永久留在文件里
  // （实测：USB-C 板的 MH2 被判为冲突并丢弃，但 Ø3.2 孔还在磁盘上）。
  //
  // ⚠ 对账**只删我们自己写过的坐标**（读注入记录），不按直径猜。
  //   按直径猜会误删 EDA 自己画在同直径上的孔（审计已构造出该情形）。
  const reconciled = stripStaleMountingHoles(existingText, holes, readInjectRecord(zipPath));
  const base = reconciled.text;

  const merged = mergeNpthDrill(base, holes);
  if (!merged.ok) return merged;

  // ── 遗留孔自查：钻孔里的 Ø3.2 孔数必须等于本次规划数 ──────────────
  //
  // 为什么需要这条（说出来才知道它防的是什么）：
  // 对账靠「注入记录」认领坐标。如果某个孔**从来没被记录过**
  // （例如注入记录曾被旧版本覆盖过、或 Gerber.zip 被上游重新导出），
  // 它就不会被认领、也就删不掉，于是永久留在钻孔文件里。
  // 这种孔不是「多一个孔」那么轻：它可能正打在连接器下面。
  //
  // 判据是**独立来源**：数合并结果里 Ø3.2 的坐标个数，与规划数比。
  // 多了就说明有我们管不住的孔 —— 这时必须说出来，让人决定：
  // 要么确认它本来就该有（EDA 自己画的），要么手工清掉。
  // 不静默通过，也不自作主张删（删错比留着更糟）。
  const stray = countMountDiaHoles(merged.content, MOUNT_HOLE_MM);

  try {
    writeFileSync(tmpPy, py, 'utf8');
    writeFileSync(tmpContent, merged.content, 'utf8');
    const out = execFileSync('python', [tmpPy, zipPath, NPTH_NAME, tmpContent],
      { encoding: 'utf8', timeout: 120000 });
    const ok = out.includes('OK');
    if (ok) writeInjectRecord(zipPath, holes);
    return {
      ok, file: NPTH_NAME, holes: holes.length,
      bytes: merged.content.length, mode: merged.mode,
      keptHoles: merged.keptHoles, addedHoles: merged.addedHoles,
      skippedExisting: merged.skippedExisting,
      staleRemoved: reconciled.removed,
      toolId: merged.toolId,
      // 钻孔文件里 Ø3.2 孔的总数 vs 本次规划数。相等才说明没有遗留孔。
      mountingInDrill: stray,
      strayMountingHoles: Math.max(0, stray - holes.length),
    };
  } catch (e) {
    return { ok: false, why: String((e && e.message) || e).slice(0, 300) };
  } finally {
    // 无论成败都清掉临时文件（失败时更要清，否则会积一堆）
    for (const f of [tmpContent, tmpPy]) {
      try { if (existsSync(f)) unlinkSync(f); } catch { /* 清不掉就算了，不影响结果 */ }
    }
  }
}

// ── CLI 入口 ────────────────────────────────────────────────────────
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dir = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!dir || !existsSync(dir)) {
    console.error('用法: node scripts/mounting-holes.mjs <out-dir> [--dry]');
    process.exit(2);
  }
  const runPath = join(dir, '_run.json');
  const zipPath = join(dir, 'Gerber.zip');
  if (!existsSync(runPath) || !existsSync(zipPath)) {
    console.error(`缺 _run.json 或 Gerber.zip：${dir}`);
    process.exit(2);
  }
  const run = JSON.parse(readFileSync(runPath, 'utf8'));
  const plan = planWithKeepout({ design: run, run, comps: compsFromRunDir(dir) });
  if (!plan.ok) { console.error('规划失败: ' + plan.why); process.exit(1); }

  // ★ --dry 必须在**任何写盘之前**判断。
  //   踩过的 bug：这行原来放在 skip 分支之后，于是「整板跳过」那条路径
  //   会先 clearMountingHoles() 真的改掉 Gerber.zip，然后才打印「[dry] 未写盘」——
  //   文档写着「只看规划，不写盘」，实际改了 sha256 并 exit 0。
  //   这类「文档承诺只读、代码却写」的偏差，比功能缺失更难发现：
  //   因为 --dry 本来就是为了「先看一眼别动手」。
  const dryRun = process.argv.includes('--dry');

  if (plan.skipped) {
    // 跳过时**必须清掉历史注入的孔**，不能只打印一句就走。
    //   踩过的 bug：规划从 4 孔降级成 skipped 后直接 exit 0，
    //   上一轮写进 Gerber.zip 的 Ø3.2 孔留在原地 ——
    //   于是「判定说这块板不能打孔」和「文件里还有孔」同时成立，
    //   而且报表是绿的。清理是幂等的：没孔可删时逐字节不变。
    console.log('跳过: ' + plan.why);
    if (dryRun) {
      // 只报告「如果真跑会删几个」，不落盘
      const prev = readInjectRecord(zipPath);
      console.log(prev.length
        ? `  [dry] 若真跑：会清掉历史注入的 ${prev.length} 个 Ø${MOUNT_HOLE_MM} 安装孔`
        : '  [dry] 若真跑：注入记录为空，无历史孔可清');
      console.log('\n[dry] 未写盘');
      process.exit(0);
    }
    const cleaned = clearMountingHoles(zipPath);
    if (!cleaned.ok) { console.error('清理失败: ' + cleaned.why); process.exit(1); }
    if (cleaned.removed.length) {
      console.log(`  已清掉历史注入的 ${cleaned.removed.length} 个 Ø${MOUNT_HOLE_MM} 安装孔`
        + `（${cleaned.removed.map((h) => `(${h.x.toFixed(2)},${h.y.toFixed(2)})`).join(' ')}）`);
    } else {
      console.log('  钻孔文件里没有历史安装孔（无需清理）');
    }
    process.exit(0);
  }

  console.log(`规划 ${plan.holes.length} 个 ${plan.thread} 安装孔（板 ${plan.boardMm.w.toFixed(2)}×${plan.boardMm.h.toFixed(2)} mm）:`);
  for (const h of plan.holes) console.log(`  ${h.id}  Ø${h.holeMm}mm  @ (${h.x.toFixed(2)}, ${h.y.toFixed(2)}) mm`);
  if (plan.dropped?.length) console.log(`  因冲突丢弃: ${plan.dropped.join(', ')}`);

  if (dryRun) { console.log('\n[dry] 未写盘'); process.exit(0); }
  const r = injectDrill(zipPath, plan.holes);
  if (!r.ok) { console.error('\n注入失败: ' + r.why); process.exit(1); }
  console.log(`\n已注入 ${r.file}（${r.holes} 孔，${r.bytes} B）`);
  if (r.strayMountingHoles > 0) {
    // 有我们管不住的 Ø3.2 孔（没在注入记录里，所以对账认领不到）。
    // 不自动删 —— 它可能是 EDA 自己画的。但必须说出来：
    // 它也可能正打在连接器下面，而 fabcheck 查不出来。
    console.warn(`\n⚠ 钻孔文件里还有 ${r.strayMountingHoles} 个 Ø${MOUNT_HOLE_MM} 孔不在本次规划中，`
      + `且不在注入记录里（共 ${r.mountingInDrill} 个 Ø${MOUNT_HOLE_MM} 孔 / 规划 ${r.holes} 个）。`);
    console.warn('  这些孔无法被自动对账认领（可能是 EDA 自己画的基准孔/定位孔，'
      + '也可能是旧版本注入留下的）。请人工确认：它们是否该存在？');
    console.warn('  若确认是遗留孔，删掉它的坐标后重跑；若是 EDA 既有孔，忽略本提示。');
    // 退出码仍是 0：这个板子本身可下单，只是有一个需要人看一眼的疑点。
    // 用红退出会让「15 板矩阵」把一份需要人工判断的清单变成阻塞 —— 
    // 那是把「需要看一眼」误报成「坏了」。
  }
  process.exit(0);
}
