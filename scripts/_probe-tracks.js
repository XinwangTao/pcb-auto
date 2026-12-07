// 查 4 条违规 5V 走线的真实几何（用 pipeline3.js 已验证的方法名）。
//
// 方法名来自 pipeline3.js 的既有用法：
//   getState_StartX / getState_StartY / getState_EndX / getState_EndY
//   getState_LineWidth / getState_Width / getState_Net / getState_Layer
//
// 目的：判断 cur=0 是「真重叠（短路）」还是「间距算出 0 的误报」。
const A = __CLI__.args || {};
const uuid = A.projectUuid || null;
const ids = A.trackIds || [];
if (!uuid) return { error: 'no projectUuid' };
if (!ids.length) return { error: 'no trackIds' };

try {
  await eda.dmt_Project.openProject(String(uuid));
} catch (e) {
  return { error: 'openProject failed: ' + String(e && e.message).slice(0, 100) };
}

// USB-C GND pad 的 bbox（上一探针实测）
const BOX = [111.001, -2445.827, 162.181, -2422.204];

function segHitsRect(x1, y1, x2, y2, r) {
  let t0 = 0, t1 = 1;
  const dx = x2 - x1, dy = y2 - y1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - r[0], r[2] - x1, y1 - r[1], r[3] - y1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
function dPtRect(px, py, r) {
  const dx = Math.max(r[0] - px, 0, px - r[2]);
  const dy = Math.max(r[1] - py, 0, py - r[3]);
  return Math.round(Math.hypot(dx, dy) * 100) / 100;
}

const out = { box: BOX, tracks: [] };
for (const id of ids) {
  let l = null;
  try { l = await eda.pcb_PrimitiveLine.get(String(id)); } catch (e) { /* */ }
  if (!l) { out.tracks.push({ id, error: 'get 返回 null' }); continue; }
  const g = (fn) => { try { return typeof l[fn] === 'function' ? l[fn]() : undefined; } catch (e) { return 'ERR'; } };
  const rec = {
    id: String(id),
    x1: g('getState_StartX'), y1: g('getState_StartY'),
    x2: g('getState_EndX'), y2: g('getState_EndY'),
    w: g('getState_LineWidth') ?? g('getState_Width'),
    net: g('getState_Net'),
    layer: g('getState_Layer'),
  };
  if (Number.isFinite(rec.x1) && Number.isFinite(rec.y1)
    && Number.isFinite(rec.x2) && Number.isFinite(rec.y2)) {
    rec.len = Math.round(Math.hypot(rec.x2 - rec.x1, rec.y2 - rec.y1) * 100) / 100;
    rec.hitsBox = segHitsRect(rec.x1, rec.y1, rec.x2, rec.y2, BOX);
    rec.d1 = dPtRect(rec.x1, rec.y1, BOX);
    rec.d2 = dPtRect(rec.x2, rec.y2, BOX);
    // 线宽的一半也参与间隙
    rec.halfW = Number.isFinite(rec.w) ? Math.round(rec.w * 50) / 100 : null;
  }
  out.tracks.push(rec);
}

// 端点相连性（判断是否同一段被切碎）
const pts = [];
for (const t of out.tracks) {
  if (Number.isFinite(t.x1)) pts.push([t.x1, t.y1, t.id, 'start']);
  if (Number.isFinite(t.x2)) pts.push([t.x2, t.y2, t.id, 'end']);
}
out.shared = [];
for (let i = 0; i < pts.length; i++) {
  for (let j = i + 1; j < pts.length; j++) {
    if (pts[i][2] === pts[j][2]) continue;
    if (Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) < 1) {
      out.shared.push({
        a: pts[i][2].slice(-6), b: pts[j][2].slice(-6),
        at: [Math.round(pts[i][0] * 100) / 100, Math.round(pts[i][1] * 100) / 100],
      });
    }
  }
}
return out;
