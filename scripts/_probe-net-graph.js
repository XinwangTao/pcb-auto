// 取 5V 网络的全部走线 + 端点，构建连通图，标出「焊盘锚点」与「自由结点」。
//
// 为什么必须取完整图：只改 4 条线而不知道它们连到哪里，
// 一移动就会断网（Connection Error），把 6 条违规变成更多。
//
// 判据：
//   · 每条 5V 走线的两端坐标
//   · 每个端点距最近的 5V 焊盘有多远（近 = 锚点，不可动）
//   · 端点之间的重合（重合 = 共享结点，可动但须成组）
const A = __CLI__.args || {};
const uuid = A.projectUuid || null;
const netName = A.net || '5V';
// 已知 5V 焊盘中心（上一轮探针）
const vPads = A.pads || [
  { id: 'b8ec768da4ec08b1e37', x: 136.6, y: -2465.5 },
  { id: 'b8ec768da4ec08b1e38', x: 136.6, y: -2654.5 },
];
if (!uuid) return { error: 'no projectUuid' };

try {
  await eda.dmt_Project.openProject(String(uuid));
} catch (e) {
  return { error: 'openProject failed: ' + String(e && e.message).slice(0, 100) };
}

const ids = await eda.pcb_PrimitiveLine.getAllPrimitiveId();
const list = Array.isArray(ids) ? ids : (ids && ids.data) || [];
const tracks = [];
for (const id of list) {
  let l = null;
  try { l = await eda.pcb_PrimitiveLine.get(id); } catch (e) { continue; }
  if (!l) continue;
  let net = null;
  try { net = l.getState_Net?.() ?? null; } catch (e) { continue; }
  if (String(net) !== String(netName)) continue;
  const g = (fn) => { try { return typeof l[fn] === 'function' ? l[fn]() : undefined; } catch (e) { return undefined; } };
  const x1 = g('getState_StartX'); const y1 = g('getState_StartY');
  const x2 = g('getState_EndX'); const y2 = g('getState_EndY');
  if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) continue;
  tracks.push({
    id: String(id), x1, y1, x2, y2,
    w: Number(g('getState_LineWidth') ?? g('getState_Width') ?? 0),
    layer: g('getState_Layer'),
  });
}

// 端点 → 距最近焊盘的距离
const ANCHOR_MM = 4.0;   // 端点距焊盘 < 4 mil 视为焊盘锚点（不可动）
const endpoints = [];
for (const t of tracks) {
  for (const [tag, x, y] of [['start', t.x1, t.y1], ['end', t.x2, t.y2]]) {
    let best = null;
    for (const p of vPads) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (!best || d < best.d) best = { padId: String(p.id), d };
    }
    endpoints.push({
      track: t.id, tag, x, y,
      nearestPad: best ? best.padId : null,
      dist: best ? Math.round(best.d * 100) / 100 : null,
      isAnchor: best ? best.d < ANCHOR_MM : false,
    });
  }
}

// 共享结点：不同走线的端点重合（<0.01 mil）
const shared = [];
for (let i = 0; i < endpoints.length; i++) {
  for (let j = i + 1; j < endpoints.length; j++) {
    const a = endpoints[i], b = endpoints[j];
    if (a.track === b.track) continue;
    if (Math.hypot(a.x - b.x, a.y - b.y) < 0.01) {
      shared.push({ a: a.track, b: b.track, at: [a.x, a.y] });
    }
  }
}

// 悬空端：既不靠焊盘，也不与任何其他线共享
const dangling = endpoints.filter((e) => {
  if (e.isAnchor) return false;
  return !shared.some((s) => (s.a === e.track || s.b === e.track)
    && Math.hypot(s.at[0] - e.x, s.at[1] - e.y) < 0.02);
});

return {
  net: netName,
  trackCount: tracks.length,
  tracks,
  endpoints,
  shared,
  dangling,
  anchorCount: endpoints.filter((e) => e.isAnchor).length,
  freeCount: endpoints.filter((e) => !e.isAnchor).length,
  summary: {
    tracks: tracks.length,
    anchors: endpoints.filter((e) => e.isAnchor).length,
    free: endpoints.filter((e) => !e.isAnchor).length,
    sharedNodes: shared.length,
    danglingEnds: dangling.length,
  },
};
