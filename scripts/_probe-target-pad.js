// EDA 探针：查清对象 b8ec768da4ec08b1e36 是什么焊盘。
//
// 已知（070557 产物的 clearDiag）：
//   at=[126,-2449] / [111,-2440] / [111,-2441] / [110,-2446]
//   t1=Track  t2=SMD Pad  cur=0~1.17  need=5.98
//   o2=b8ec768da4ec08b1e36（同一个对象，4 条违规）
//
// 相邻已知事实（§9.25 之前）：Mic_V3 的 NPTH 槽孔在
//   (186.54,-2674.17) 和 (186.54,-2445.83)，0.6mm
// 而违规点 y≈-2440~-2449，与第二个 NPTH 槽的 y 接近。
//
// 要查：
//   · 这个 pad 的类型、层、尺寸、中心
//   · 它是否属于某个器件的某个引脚
//   · 它的真实几何（POLYGON 顶点 / 矩形）
//   · 附近有哪些 Track（o1 的 4 个 id）
//
// 参数入口是 __CLI__.args（不是 buildArgs）。
const A = __CLI__.args || {};
const uuid = A.projectUuid || A.project || null;
const target = String(A.objId || 'b8ec768da4ec08b1e36');
const near = A.near || null;   // [x,y] mil
if (!uuid) return { error: 'no projectUuid in args', gotKeys: Object.keys(A) };

try {
  await eda.dmt_Project.openProject(String(uuid));
} catch (e) {
  return { error: 'openProject failed: ' + String(e && e.message).slice(0, 100) };
}

const out = { target, pad: null, nearby: [], sameComponent: [] };

// ── 1) 目标 pad ──────────────────────────────────────────────────
let pad = null;
try {
  pad = await eda.pcb_PrimitivePad.get(target);
} catch (e) {
  out.padError = String(e && e.message).slice(0, 120);
}
if (pad) {
  const read = (fn) => { try { return typeof pad[fn] === 'function' ? pad[fn]() : undefined; } catch (e) { return 'ERR'; } };
  const raw = read('getState_Pad');
  out.pad = {
    x: read('getState_X'),
    y: read('getState_Y'),
    layer: read('getState_Layer'),
    net: read('getState_Net'),
    rotation: read('getState_Rotation'),
    rawType: Array.isArray(raw) ? String(raw[0]) : typeof raw,
    rawLen: Array.isArray(raw) ? raw.length : null,
    rawHead: Array.isArray(raw) ? raw.slice(0, 10) : null,
  };
  // POLYGON 顶点：真实格式 [x0,y0,'L',x1,y1,x2,y2,...]
  if (Array.isArray(raw) && Array.isArray(raw[1])) {
    const nums = [];
    for (const v of raw[1]) if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
    const vx = [], vy = [];
    for (let i = 0; i + 1 < nums.length; i += 2) { vx.push(nums[i]); vy.push(nums[i + 1]); }
    if (vx.length >= 3) {
      out.pad.box = [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)];
      out.pad.nPts = vx.length;
    }
  }
}

// ── 2) 附近所有 pad（半径 300 mil）────────────────────────────────
if (near) {
  const [nx, ny] = near;
  try {
    const ids = await eda.pcb_PrimitivePad.getAllPrimitiveId();
    const list = Array.isArray(ids) ? ids : (ids && ids.data) || [];
    for (const id of list) {
      let p = null;
      try { p = await eda.pcb_PrimitivePad.get(id); } catch (e) { continue; }
      if (!p) continue;
      let px, py;
      try { px = Number(p.getState_X?.()); py = Number(p.getState_Y?.()); } catch (e) { continue; }
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      const dist = Math.hypot(px - nx, py - ny);
      if (dist > 300) continue;
      const raw = (() => { try { return p.getState_Pad?.(); } catch (e) { return null; } })();
      out.nearby.push({
        id: String(id),
        x: px, y: py, dist: Math.round(dist * 10) / 10,
        type: Array.isArray(raw) ? String(raw[0]) : '?',
        net: (() => { try { return p.getState_Net?.(); } catch (e) { return null; } })(),
        layer: (() => { try { return p.getState_Layer?.(); } catch (e) { return null; } })(),
      });
    }
    out.nearby.sort((a, b) => a.dist - b.dist);
  } catch (e) {
    out.nearbyError = String(e && e.message).slice(0, 120);
  }
}

return out;
