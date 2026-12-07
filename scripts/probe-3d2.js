// 挖 get3DFile 的完整实现 + 试各种导出类型。
//
// 无参调用返回 `{}`，说明它可能是"发起导出任务"而不是同步返回文件内容。
// 必须把完整源码拿到，才知道它把文件写到哪里、怎么等它完成。
const out = {};
const src = String(eda.pcb_ManufactureData.get3DFile);
out.fnFull = src;
out.fnLen = src.length;

// 也看看同类里其它导出方法怎么做的（导出 Gerber 是已知能用的参照）
try {
  out.gerberFn = String(eda.pcb_ManufactureData.getGerberFile ?? '').slice(0, 1200);
} catch (e) { out.gerberFn = 'n/a'; }
try {
  out.allMethods = Object.keys(eda.pcb_ManufactureData).filter((k) => typeof eda.pcb_ManufactureData[k] === 'function');
} catch (e) { out.allMethods = []; }
return out;
