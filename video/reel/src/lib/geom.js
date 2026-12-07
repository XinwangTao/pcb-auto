/**
 * 几何构建：把 board-reel JSON 变成**可直接渲染的 SVG path 字符串**。
 *
 * 全部是纯函数 + 一次性 useMemo 的输入，绝不逐帧重算大数组：
 *   - 2216 条丝印线段按线宽合并成少量 <path>
 *   - 186 条走线各自算好 pathLength 与「在网络内的累计起始长度」，逐帧只改
 *     strokeDashoffset（不重建路径）
 *   - 铺铜多边形（单条最多 1580 点）只建一次 path
 *
 * 坐标系：PCB 原始毫米坐标（Y 向下为负）。屏幕坐标 = (x - x0, -y)，
 * y=0 落在板顶、y=-93.98 落在板底，所以 viewBox 是 "0 0 33.02 93.98"。
 */
import { hash01 } from './theme.js';

/** 数据契约版本（SCHEMA.md 的 `schema` 字段）。 */
export const BOARD_SCHEMA = 'pcb-auto.board-reel/1';

/**
 * 取出板子数据。两种形态都接受，因为 Remotion 的 `--props=<file>` 是**浅合并**
 * 到 `defaultProps` 上的：
 *   - `{ "data": <board-reel> }`  → 正常形态（组件按约定的 `props.data` 读）
 *   - `<board-reel>` 本体          → `--props=public/reel/xxx.json` 直接指提取器的
 *                                     产物时，板数据落在顶层、`data` 仍是 null
 *
 * 我们不复制一份 JSON 到 src/（那样「渲染用的数据」会和提取器产物悄悄分叉），
 * 所以两种形态必须都认。
 */
export const pickBoard = (props) => {
  if (!props || typeof props !== 'object') return null;
  const d = props.data;
  if (d && typeof d === 'object' && d.timeline) return d;
  if (props.schema === BOARD_SCHEMA && props.timeline) return props;
  if (d && typeof d === 'object' && Array.isArray(d.traces)) return d;
  return null;
};

const f2 = (v) => {
  const n = Math.round(Number(v) * 1000) / 1000;
  return Number.isFinite(n) ? String(n) : '0';
};

/** 折线 → SVG path d（屏幕坐标） */
export const polyD = (pts, x0, close = false) => {
  if (!Array.isArray(pts) || pts.length < 2) return '';
  let d = `M${f2(pts[0][0] - x0)} ${f2(-pts[0][1])}`;
  for (let i = 1; i < pts.length; i += 1) {
    d += `L${f2(pts[i][0] - x0)} ${f2(-pts[i][1])}`;
  }
  return close ? `${d}Z` : d;
};

/** 线段集合 → 少量 path（按线宽分组，再按段数切块） */
const mergeSilk = (segments, x0, chunk = 300) => {
  const groups = new Map();
  for (const seg of segments) {
    if (!Array.isArray(seg) || seg.length < 3) continue;
    const w = Math.round(Number(seg[2]) * 1000) / 1000 || 0.152;
    const key = String(w);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(seg);
  }
  const out = [];
  for (const [ws, segs] of groups) {
    for (let i = 0; i < segs.length; i += chunk) {
      const part = segs.slice(i, i + chunk);
      let d = '';
      for (const s of part) {
        d += `M${f2(s[0][0] - x0)} ${f2(-s[0][1])}L${f2(s[1][0] - x0)} ${f2(-s[1][1])}`;
      }
      if (d) out.push({ d, w: Number(ws) });
    }
  }
  // 宽的先画，细的压上（丝印重叠处不会出现细线被吞）
  out.sort((a, b) => b.w - a.w);
  return out;
};

/** 单个焊盘 → 可填充 path */
const padPath = (pad, x0) => {
  const cx = Number(pad.x) - x0;
  const cy = -Number(pad.y);
  const w = Math.max(0.05, Number(pad.w) || 0.2);
  const h = Math.max(0.05, Number(pad.h) || 0.2);
  const shape = String(pad.shape || 'R');
  if (shape === 'C') {
    const r = Math.min(w, h) / 2;
    return `M${f2(cx - r)} ${f2(cy)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(r * 2)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-r * 2)} 0Z`;
  }
  if (shape === 'O') {
    return `M${f2(cx - w / 2)} ${f2(cy)}a${f2(w / 2)} ${f2(h / 2)} 0 1 0 ${f2(w)} 0a${f2(w / 2)} ${f2(h / 2)} 0 1 0 ${f2(-w)} 0Z`;
  }
  return `M${f2(cx - w / 2)} ${f2(cy - h / 2)}h${f2(w)}v${f2(h)}h${f2(-w)}Z`;
};

/**
 * 构建整块板子的渲染索引。纯函数 —— 同一个 data 引用只会被算一次（调用方 useMemo）。
 */
export const buildBoard = (data) => {
  if (!data) return null;
  const bbox = data.board && Array.isArray(data.board.bbox) ? data.board.bbox : [0, -1, 1, 0];
  const x0 = Number(bbox[0]) || 0;
  const y0 = Number(bbox[1]) || 0;
  const x1 = Number(bbox[2]) || 1;
  const y1 = Number(bbox[3]) || 0;
  const W = Math.max(1, x1 - x0);
  const H = Math.max(1, Math.abs(y1 - y0));

  // ── 板框 ───────────────────────────────────────────────────────────────
  const outerPts = (data.outline && data.outline.outer) || [];
  const outerD = polyD(outerPts, x0, true);
  const cutouts = ((data.outline && data.outline.cutouts) || []).map((p) => polyD(p, x0, true)).filter(Boolean);

  // ── 网络 → 走线（含累计长度，逐帧只改 dashoffset）───────────────────────
  const netsInOrder = [...((data.nets) || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
  const tracesByNet = new Map();
  for (const t of data.traces || []) {
    if (!Array.isArray(t.pts) || t.pts.length < 2) continue;
    let len = 0;
    for (let i = 1; i < t.pts.length; i += 1) {
      len += Math.hypot(t.pts[i][0] - t.pts[i - 1][0], t.pts[i][1] - t.pts[i - 1][1]);
    }
    if (!(len > 0)) continue;
    if (!tracesByNet.has(t.net)) tracesByNet.set(t.net, []);
    // 屏幕坐标包围盒（mm）：镜头要「跟到正在点亮的那个网络」上，必须知道它在哪。
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    for (const pt of t.pts) {
      const sx = pt[0] - x0;
      const sy = -pt[1];
      if (sx < bx0) bx0 = sx;
      if (sx > bx1) bx1 = sx;
      if (sy < by0) by0 = sy;
      if (sy > by1) by1 = sy;
    }
    tracesByNet.get(t.net).push({
      d: polyD(t.pts, x0),
      len,
      layer: Number(t.layer) || 0,
      widthMm: Number(t.widthMm) || 0.2,
      box: [bx0, by0, bx1, by1],
    });
  }
  const nets = netsInOrder.map((n) => {
    const list = tracesByNet.get(n.name) || [];
    let acc = 0;
    let nb = [Infinity, Infinity, -Infinity, -Infinity];
    const traces = list.map((t) => {
      const item = { ...t, offset: acc };
      acc += t.len;
      if (t.box) {
        nb = [Math.min(nb[0], t.box[0]), Math.min(nb[1], t.box[1]), Math.max(nb[2], t.box[2]), Math.max(nb[3], t.box[3])];
      }
      return item;
    });
    const total = acc;
    const hasBox = Number.isFinite(nb[0]);
    return {
      name: n.name,
      order: Number(n.order) || 0,
      cls: n.class || 'signal',
      color: n.color || '#7DD3FC',
      lengthMm: Number(n.lengthMm) || 0,
      segments: Number(n.segments) || traces.length,
      padCount: Number(n.pads) || 0,
      layers: Array.isArray(n.layers) ? n.layers : [0],
      traces,
      total,
      /** 屏幕坐标（mm）包围盒 [x0,y0,x1,y1]；没有走线的网络为 null */
      box: hasBox ? nb : null,
      center: hasBox ? [(nb[0] + nb[2]) / 2, (nb[1] + nb[3]) / 2] : null,
      // 逐层拆分（翻面后背面只画 layer 1）
      byLayer: traces.reduce((m, t) => {
        (m[t.layer] = m[t.layer] || []).push(t);
        return m;
      }, {}),
    };
  });
  const netByName = new Map(nets.map((n) => [n.name, n]));

  // ── 铺铜 ───────────────────────────────────────────────────────────────
  const copper = (data.layers || []).map((l) => {
    const polys = (l.copper || []).map((p) => polyD(p, x0, true)).filter(Boolean);
    return { index: Number(l.index) || 0, name: l.name || '', d: polys.join('') };
  });

  // ── 丝印 ───────────────────────────────────────────────────────────────
  const silk = (data.layers || []).map((l) => ({
    index: Number(l.index) || 0,
    paths: mergeSilk(l.silk || [], x0),
    count: (l.silk || []).length,
  }));

  // ── 焊盘 / 过孔 ─────────────────────────────────────────────────────────
  const pads = (data.pads || []).map((p) => ({
    d: padPath(p, x0),
    net: p.net,
    layer: Number(p.layer) || 0,
    designator: p.designator,
    cx: Number(p.x) - x0,
    cy: -Number(p.y),
    w: Number(p.w) || 0,
    h: Number(p.h) || 0,
  }));
  const padsByNet = new Map();
  for (const p of pads) {
    if (!p.net) continue;
    if (!padsByNet.has(p.net)) padsByNet.set(p.net, []);
    padsByNet.get(p.net).push(p);
  }

  const vias = (data.vias || []).map((v) => ({
    cx: Number(v.x) - x0,
    cy: -Number(v.y),
    r: Math.max(0.08, (Number(v.diaMm) || 0.6) / 2),
  }));

  // ── 器件 ───────────────────────────────────────────────────────────────
  const components = (data.components || []).map((c, i) => {
    const w = Math.max(0.4, Number(c.w) || 1);
    const h = Math.max(0.4, Number(c.h) || 1);
    return {
      designator: c.designator || `U${i}`,
      kind: c.kind || 'other',
      pins: Number(c.pins) || 0,
      hero: !!c.hero,
      layer: Number(c.layer) || 0,
      cx: Number(c.x) - x0,
      cy: -Number(c.y),
      w,
      h,
      rotation: Number(c.rotation) || 0,
      // 确定性错峰（不用 Math.random）
      jitter: hash01(i * 7 + 3),
      idx: i,
    };
  });
  const hero = components.find((c) => c.hero) || null;
  /** hero 器件的屏幕包围盒（mm）——低机位收尾镜头的取景目标 */
  const heroBox = hero ? [hero.cx - hero.w / 2, hero.cy - hero.h / 2, hero.cx + hero.w / 2, hero.cy + hero.h / 2] : null;

  // ── 时间轴 ─────────────────────────────────────────────────────────────
  const tl = data.timeline || {};
  const segments = Array.isArray(tl.segments) ? tl.segments : [];
  const segById = new Map(segments.map((s) => [s.id, s]));
  const netBeats = new Map();
  for (const b of (tl.netBeats || [])) netBeats.set(b.net, b);

  return {
    bbox: [x0, y0, x1, y1],
    W,
    H,
    viewBox: `0 0 ${f2(W)} ${f2(H)}`,
    board: data.board || {},
    outerD,
    outerPts: outerPts.map((p) => [p[0] - x0, -p[1]]),
    cutouts,
    nets,
    netByName,
    copper,
    silk,
    pads,
    padsByNet,
    vias,
    components,
    hero,
    heroBox,
    segments,
    segById,
    netBeats,
    totalFrames: Number(tl.totalFrames) || 384,
    fps: Number(tl.fps) || 30,
  };
};

/** 把毫米换算成渲染像素的缩放（board 宽度 → 屏幕宽度） */
export const mmScale = (index, boxW) => (index ? boxW / index.W : 1);
