// EDA 探针：直接 dump POLYGON 焊盘的 raw 顶点数组，判定解析格式。
//
// 目的：修复后仍有 3/8 条 obsBox 满足「x0==y0 && x1==y1」指纹。
//   要区分两种可能：
//     (a) 仍在误解析（格式判定错了）
//     (b) 真的是正方形/等腰焊盘，天然满足指纹
//
// 环境事实：scripts/*.js 是 CommonJS invoke **函数体**，参数入口是 `__CLI__.args`
//   （不是 buildArgs —— 我第一次写成 buildArgs 所以拿不到 projectUuid）。
// 不能有 import/export。

const A = __CLI__.args || {};
const uuid = A.projectUuid || A.project || null;
if (!uuid) return { error: 'no projectUuid in args', gotKeys: Object.keys(A) };

try {
  await eda.dmt_Project.openProject(String(uuid));
} catch (e) {
  return { error: 'openProject failed: ' + String(e && e.message).slice(0, 100) };
}

const out = [];
let total = 0;
try {
  const ids = await eda.pcb_PrimitivePad.getAllPrimitiveId();
  const list = Array.isArray(ids) ? ids : (ids && ids.data) || [];
  for (const id of list) {
    let pad = null;
    try { pad = await eda.pcb_PrimitivePad.get(id); } catch (e) { continue; }
    if (!pad) continue;
    let raw = null;
    try { raw = pad.getState_Pad?.(); } catch (e) { raw = null; }
    if (!Array.isArray(raw)) continue;
    const kind = String(raw[0] || '').toUpperCase();
    if (kind !== 'POLYGON' && kind !== 'POLY') continue;
    total++;

    const vidx = raw[1];
    if (!Array.isArray(vidx)) {
      out.push({ id: String(id), kind, note: 'raw[1] 不是数组', raw1Type: typeof raw[1] });
      continue;
    }
    const types = {};
    for (const v of vidx) {
      const t = typeof v;
      types[t] = (types[t] || 0) + 1;
    }
    const hasCmd = vidx.some((x) => typeof x === 'string');

    const parse = (step) => {
      const vx = [], vy = [];
      for (let i = 0; i + 1 < vidx.length; i += step) {
        const px = vidx[i], py = vidx[i + 1];
        if (typeof px === 'number' && typeof py === 'number'
          && Number.isFinite(px) && Number.isFinite(py)) {
          vx.push(px); vy.push(py);
        }
      }
      if (vx.length < 3) return null;
      return [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)];
    };
    const countPts = (step) => {
      let n = 0;
      for (let i = 0; i + 1 < vidx.length; i += step) {
        if (typeof vidx[i] === 'number' && typeof vidx[i + 1] === 'number') n++;
      }
      return n;
    };

    // pad 中心，用于人类可读
    let cx = null, cy = null;
    try {
      cx = Number(pad.getState_X?.());
      cy = Number(pad.getState_Y?.());
    } catch (e) { /* 忽略 */ }

    out.push({
      id: String(id),
      kind,
      center: [cx, cy],
      arrLen: vidx.length,
      types,
      hasCmd,
      first12: vidx.slice(0, 12),
      boxStep2: parse(2),
      boxStep3: parse(3),
      nPts2: countPts(2),
      nPts3: countPts(3),
    });
  }
} catch (e) {
  return { error: 'scan failed: ' + String(e && e.message).slice(0, 120) };
}

return { totalPolygon: total, pads: out };
