/**
 * 分镜（shot list）与相机解算。
 *
 * 为什么要它：上一版是一镜到底（384 帧只有一个缓慢 push-in），抽帧度量出来
 * **0 个景别变化、最长连续 12.8 秒同一主体同一角度**——这正是「像数据卡、不像片子」的
 * 根因。silkreel 的 trace.md 里那条硬规则是「同一主体同一角度不许超过约两秒」，
 * 本文件就是把这条规则翻成可算的东西：9 个 take、在段边界硬切、每个 take 有自己的
 * 取景目标与角度。
 *
 * 关键约束：
 *   - **切点不新增语义**：点亮进度、翻面、铺铜、丝印、贴片、上电仍然由
 *     `timeline.segments` 决定（数据说了算）；take 只改**看哪儿**，不改「发生什么」。
 *   - 全部纯函数（输入 frame + data），没有 Math.random / Date.now，
 *     同一 props 每帧结果一致（Remotion 会并发重复求值同一帧）。
 *   - 目标点用**板面归一化坐标**（0..1），所以四种画幅共用同一套分镜。
 */

import { clamp, easeInOut, prog, smooth } from './theme.js';

/** 一个 take 的声明。from/to 由段边界算出来（见 buildShots），这里只给意图。 */
const PLAN = [
  { id: 'edge', zoom: [1.72, 3.3], tiltX: 15, roll: -6.5, kind: 'edge' },
  { id: 'wide-in', zoom: [1.38, 1.0], tiltX: 9, roll: 2.4, kind: 'whole' },
  { id: 'follow-a', zoom: [1.75, 2.1], tiltX: 16, roll: 1.3, kind: 'follow' },
  { id: 'follow-b', zoom: [2.45, 2.7], tiltX: 21, roll: -1.6, kind: 'follow' },
  { id: 'wide-3q', zoom: [1.1, 1.03], tiltX: 23, roll: 3.0, kind: 'whole' },
  { id: 'low-angle', zoom: [1.26, 1.3], tiltX: 30, roll: -3.4, kind: 'whole' },
  { id: 'flip', zoom: [1.24, 1.32], tiltX: 12, roll: 0, kind: 'whole' },
  { id: 'finish-mid', zoom: [1.5, 1.72], tiltX: 19, roll: 1.8, kind: 'mid' },
  // kind 必须是 'turntable'：成片闸门用 HOLD_EXEMPT_KINDS 放行「连续运动的镜头」，
  // 按 id 还是 kind 匹配是两回事 —— 写成 'whole' 会被判成 143 帧不换镜头。
  { id: 'turntable', zoom: [1.0, 1.0], tiltX: 0, roll: 0, kind: 'turntable' },
  { id: 'hero-low', zoom: [2.1, 2.32], tiltX: 38, roll: -7, kind: 'hero' },
];

/** 段边界（frame），数据没有某一段时退回合理默认。 */
const segRange = (index, id, fbFrom, fbTo) => {
  const s = index.segById.get(id);
  if (!s) return [fbFrom, fbTo];
  const a = Number(s.fromFrame);
  const b = Number(s.toFrame);
  return [Number.isFinite(a) ? a : fbFrom, Number.isFinite(b) ? b : fbTo];
};

/**
 * 由时间轴段边界切出 take 区间。返回 `[{ id, kind, from, to }]`，首尾相接、覆盖全片。
 */
export const buildShots = (index) => {
  const total = index.totalFrames;
  const [outF, outT] = segRange(index, 'outline', 0, Math.round(total * 0.0625));
  const [cuF] = segRange(index, 'copper', outT, outT);
  const [netF, netT] = segRange(index, 'nets', cuF, Math.round(total * 0.672));
  const [flF, flT] = segRange(index, 'flip', netT, Math.round(total * 0.75));
  const [poF] = segRange(index, 'pour', flT, flT);
  const [silkF] = segRange(index, 'silk', poF, poF);
  const [paF] = segRange(index, 'parts', silkF, silkF);
  const [pwF] = segRange(index, 'power', paF, paF);
  const [psF] = segRange(index, 'poster', pwF, total);

  const ratio = total / 384; // 数据换片长时按比例缩放，不写死帧号
  const at = (f) => Math.round(f * ratio);
  const netSpan = Math.max(1, netT - netF);
  const cut = (p) => Math.round(netF + netSpan * p);

  // 真 3D 转台段（数据里有 id='turntable' 才有）：这一段由渲染器逐帧贴 EDA 真 3D 帧，
  // 2D 机位在这里没有意义，所以单独给一个「居中、不倾斜」的 take —— 切点也算在这里，
  // 成片闸门才能验证「2D → 3D 的那一刀」真的发生了。
  const ttSeg = index.segById.get('turntable');
  const ttF = ttSeg ? Number(ttSeg.fromFrame) : null;
  const ttT = ttSeg ? Number(ttSeg.toFrame) : null;

  const bounds = [
    [outF, outT, 'edge'],
    [outT, Math.max(outT + 1, cut(0.19)), 'wide-in'],
    [cut(0.19), cut(0.47), 'follow-a'],
    [cut(0.47), cut(0.68), 'follow-b'],
    [cut(0.68), cut(0.85), 'wide-3q'],
    [cut(0.85), netT, 'low-angle'],
    [netT, flT, 'flip'],
    [flT, Math.max(flT + 1, ttF != null ? ttF : at(330)), 'finish-mid'],
    ...(ttF != null ? [[ttF, ttT, 'turntable']] : []),
    [ttT != null ? ttT : at(330), total, 'hero-low', ttT != null ? 'fade' : 'cut'],
  ];

  const shots = [];
  for (const [from, to, id, entry] of bounds) {
    const plan = PLAN.find((p) => p.id === id || p.kind === id) || PLAN[PLAN.length - 1];
    if (to <= from) continue;
    shots.push({ id, kind: plan.kind, from, to, zoom: plan.zoom, tiltX: plan.tiltX, roll: plan.roll, entry: entry || 'cut' });
  }
  // 兜底：有任何空隙就用 hero-low 铺满（数据异常时不至于黑屏）
  if (!shots.length || shots[0].from > 0) {
    shots.unshift({ id: 'edge', kind: 'edge', from: 0, to: Math.max(1, outT), zoom: PLAN[0].zoom, tiltX: 15, roll: -6 });
  }
  return shots;
};

/** 找到当前帧所属 take（含 take 内进度）。 */
export const takeAt = (shots, frame) => {
  for (let i = 0; i < shots.length; i += 1) {
    const s = shots[i];
    if (frame < s.to || i === shots.length - 1) {
      const len = Math.max(1, s.to - s.from);
      return { take: s, index: i, local: clamp((frame - s.from) / len), len };
    }
  }
  return { take: shots[shots.length - 1], index: shots.length - 1, local: 1, len: 1 };
};

/**
 * 跟随镜头的取景中心：按「过去点亮过的网络」做指数衰减加权。
 *
 * 为什么不是「当前网络中心」：每约 8 帧换一个网络，直接跟随会变成抖动的甩镜；
 * 衰减加权等于给机位加了 ~半秒的惯性，画面是「慢慢跟过去」，且**逐帧独立可算**
 * （不用保存上一帧状态，并发渲染也不会漂）。
 *
 * @returns {{ fx:number, fy:number, boxW:number, boxH:number }} 板面归一化坐标
 */
export const followTarget = (index, frame, decay = 15) => {
  let wx = 0;
  let wy = 0;
  let w = 0;
  let bw = 0;
  let bh = 0;
  for (const net of index.nets) {
    const beat = index.netBeats.get(net.name);
    if (!beat || !net.center) continue;
    const bf = Number(beat.fromFrame);
    if (!Number.isFinite(bf) || bf > frame) continue;
    const wt = Math.exp(-(frame - bf) / decay);
    wx += net.center[0] * wt;
    wy += net.center[1] * wt;
    w += wt;
    if (net.box) {
      bw += (net.box[2] - net.box[0]) * wt;
      bh += (net.box[3] - net.box[1]) * wt;
    }
  }
  if (w <= 0) {
    const hero = index.heroBox;
    if (hero) {
      return {
        fx: (hero[0] + hero[2]) / 2 / index.W,
        fy: (hero[1] + hero[3]) / 2 / index.H,
        boxW: hero[2] - hero[0],
        boxH: hero[3] - hero[1],
      };
    }
    return { fx: 0.5, fy: 0.5, boxW: index.W, boxH: index.H };
  }
  return { fx: wx / w / index.W, fy: wy / w / index.H, boxW: bw / w, boxH: bh / w };
};

/**
 * 解算某一帧的相机。
 *
 * `boxPx` 是板子在屏幕上的基准尺寸（zoom = 1 时正好放满），
 * 返回的 `tx/ty` 是「让 (fx,fy) 这个板面点落到画面中心」所需的像素平移。
 *
 * @returns {{ takeId, takeIndex, takeLocal, fx, fy, zoom, tiltX, roll, look }}
 */
export const cameraAt = (index, shots, frame, box, freezeLocal) => {
  const at = takeAt(shots, frame);
  const take = at.take;
  const ti = at.index;
  // 海报段开始后机位冻结（收尾是「停住的一帧」，不是还在缓慢推动）
  const local = Number.isFinite(freezeLocal) ? Math.min(at.local, freezeLocal) : at.local;
  const e = easeInOut(local);

  let fx = 0.5;
  let fy = 0.5;
  let zoom = take.zoom[0] + (take.zoom[1] - take.zoom[0]) * e;
  let look = 'board';

  if (take.kind === 'edge') {
    // 板框描线的起笔点：让眼睛从「这一笔」开始
    const p = index.outerPts[0] || [index.W * 0.5, index.H * 0.5];
    fx = p[0] / index.W;
    fy = p[1] / index.H;
    look = 'edge';
  } else if (take.kind === 'follow') {
    const t = followTarget(index, frame);
    fx = t.fx;
    fy = t.fy;
    // 自适应：让正在点亮的那个网络占画面不超过约 55%，避免甩到板外空处
    const pxPerMm = box.h / index.H;
    const fitX = (0.55 * box.w) / Math.max(0.001, t.boxW * pxPerMm);
    const fitY = (0.55 * box.h) / Math.max(0.001, t.boxH * pxPerMm);
    const cap = clamp(Math.min(fitX, fitY), take.zoom[0], take.zoom[1] * 1.15);
    zoom = Math.min(zoom, cap);
    look = 'follow';
  } else if (take.kind === 'hero' || take.kind === 'mid') {
    const hb = index.heroBox;
    if (hb) {
      // 从板面中心过渡到 hero：镜头「压低并推近」
      const hx = (hb[0] + hb[2]) / 2 / index.W;
      const hy = (hb[1] + hb[3]) / 2 / index.H;
      const w = take.kind === 'hero' ? smooth(prog(local, 0.05, 0.55)) : 0.42 * smooth(local);
      fx = 0.5 + (hx - 0.5) * w;
      fy = 0.5 + (hy - 0.5) * w;
      look = take.kind;
    }
  } else if (take.id === 'turntable') {
    // 转台段：2D 已淡出，机位固定居中，避免与 3D 帧的旋转打架
    fx = 0.5;
    fy = 0.5;
    zoom = 1;
    look = 'turntable';
  } else {
    // whole：全程轻微平移（0.5 → 0.47/0.53 一类），让静止画面也有微动
    const drift = 0.028;
    fx = 0.5 - drift * Math.cos(Math.PI * local * 0.9);
    fy = 0.5 - drift * 0.55 * Math.sin(Math.PI * local * 0.9);
  }

  // 每个 take 内再叠一点「稳定器」：极缓的 roll 漂移，切点处归零
  const roll = take.roll + 0.9 * Math.sin(Math.PI * local) * (take.kind === 'whole' ? 1 : 0.5);
  const tiltX = take.tiltX + 2.2 * Math.sin(Math.PI * local) * (take.kind === 'hero' ? 1.4 : 1);

  return {
    takeId: take.id,
    takeIndex: ti,
    takeLocal: local,
    takeKind: take.kind,
    fx: clamp(fx, -0.15, 1.15),
    fy: clamp(fy, -0.15, 1.15),
    zoom,
    tiltX,
    roll,
    look,
  };
};

/** 让板面点 (fx,fy) 落到画面中心的平移量（像素）。 */
export const centerShift = (cam, box) => ({
  tx: box.w / 2 - cam.zoom * cam.fx * box.w,
  ty: box.h / 2 - cam.zoom * cam.fy * box.h,
});
