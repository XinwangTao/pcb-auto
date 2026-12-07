// 探测：pcb_PrimitiveLine.modify 支持哪些字段？
//
// 若支持 startX/startY/endX/endY，就能实现「结点平移」：
//   当端点距异网障碍物 < NEED 且该端点**不是焊盘**（是走线-走线共享结点）时，
//   把该结点连同所有连到它的走线端点一起平移到安全位置。
//
// 这会真正降低叶子（对那 4 条 5V 短路），而净距参数怎么调都做不到。
//
// 注意：本探针只**读**，不修改任何对象。用 getState 看字段名。
const A = __CLI__.args || {};
const uuid = A.projectUuid || null;
const id = A.objId || null;
if (!uuid) return { error: 'no projectUuid' };

try {
  await eda.dmt_Project.openProject(String(uuid));
} catch (e) {
  return { error: 'openProject failed: ' + String(e && e.message).slice(0, 100) };
}

const out = {};

// 1) 看 Line 原型上所有可枚举属性（含方法名）
try {
  const protoNames = [];
  let p = eda.pcb_PrimitiveLine;
  if (p) {
    for (const k in p) protoNames.push(k);
    // 也试 Object.getOwnPropertyNames
    try {
      for (const k of Object.getOwnPropertyNames(p)) {
        if (!protoNames.includes(k)) protoNames.push(k);
      }
    } catch (e) { /* */ }
  }
  out.lineStaticKeys = protoNames.slice(0, 80);
} catch (e) {
  out.lineStaticKeysError = String(e && e.message).slice(0, 80);
}

// 2) 取一个实例，列出它的方法（含原型链）
if (id) {
  try {
    const l = await eda.pcb_PrimitiveLine.get(String(id));
    if (l) {
      const names = new Set();
      let cur = l;
      let depth = 0;
      while (cur && depth < 4) {
        try {
          for (const k of Object.getOwnPropertyNames(cur)) names.add(k);
        } catch (e) { /* */ }
        cur = Object.getPrototypeOf(cur);
        depth++;
      }
      out.instanceKeys = [...names].filter((n) => n !== 'constructor').slice(0, 120);
      // 现有几何
      const g = {};
      for (const fn of ['getState_StartX', 'getState_StartY', 'getState_EndX', 'getState_EndY',
        'getState_LineWidth', 'getState_Net', 'getState_Layer', 'getState_X', 'getState_Y']) {
        try { g[fn] = typeof l[fn] === 'function' ? l[fn]() : 'no-fn'; } catch (e) { g[fn] = 'ERR'; }
      }
      out.instanceState = g;
    }
  } catch (e) {
    out.instanceError = String(e && e.message).slice(0, 100);
  }
}

// 3) 看 EDA 是否提供「按 net 取所有走线」这类批量接口
try {
  const apiNames = [];
  for (const k in eda) {
    if (/^pcb_/.test(k)) apiNames.push(k);
  }
  out.pcbApiNames = apiNames.slice(0, 120);
} catch (e) { /* */ }

return out;
