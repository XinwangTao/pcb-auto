// _probe-3d-preview.js —— 分步探针：3D 预览 / 光追在**当前会话**能不能用。
// 每一步都带超时 race，避免整次 invoke 挂死（上次 300s 无返回就是这么丢的）。
// args.step: preview | init | export | config
const A = __CLI__.args || {};
const step = String(A.step || 'preview');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, label) => Promise.race([
  Promise.resolve(p).then((v) => ({ ok: true, v })),
  sleep(ms).then(() => ({ ok: false, why: label + ' 超过 ' + ms + 'ms 未返回' })),
]);

const notes = [];
const out = { step, notes };

if (step === 'preview') {
  const fn = eda.dmt_EditorControl && eda.dmt_EditorControl.openPcb3DPreview;
  out.hasFn = typeof fn === 'function';
  if (typeof fn === 'function') {
    const r = await withTimeout(fn.call(eda.dmt_EditorControl), 15000, 'openPcb3DPreview()');
    out.preview = r.ok ? { returned: r.v === undefined ? 'undefined' : String(r.v).slice(0, 120) } : { timedOut: true, why: r.why };
  }
  await sleep(3000);
  // 看看当前文档/标签页有没有变化
  try {
    const tabs = await eda.dmt_EditorControl.getAllEditorTabsInfo?.();
    out.tabs = tabs ? (Array.isArray(tabs) ? tabs.map((t) => t.name || t.title) : String(tabs).slice(0, 200)) : null;
  } catch (e) { out.tabsErr = String((e && e.message) || e).slice(0, 120); }
  return out;
}

if (step === 'init') {
  const rt = eda.pcb_RayTracerEngine;
  out.hasEngine = !!rt;
  if (!rt) return out;
  const r = await withTimeout(rt.init(), 20000, 'pcb_RayTracerEngine.init()');
  out.init = r.ok ? { returned: r.v === undefined ? 'undefined（按文档：headless 可能不可用）' : String(r.v).slice(0, 120) } : { timedOut: true, why: r.why };
  return out;
}

if (step === 'config') {
  const rt = eda.pcb_RayTracerEngine;
  if (!rt) return out;
  try { out.config = await withTimeout(rt.getRenderConfigurations(), 10000, 'getRenderConfigurations()'); } catch (e) { out.configErr = String((e && e.message) || e).slice(0, 160); }
  return out;
}

if (step === 'export') {
  const rt = eda.pcb_RayTracerEngine;
  if (!rt) return out;
  let blob = null;
  for (let t = 0; t < 5 && !blob; t++) {
    if (t) await sleep(1500);
    const r = await withTimeout(rt.exportImage(), 15000, 'exportImage()#' + t);
    out['try' + t] = r.ok ? { blob: r.v === null ? 'null' : ('size=' + (r.v && r.v.size)) } : { timedOut: true, why: r.why };
    if (r.ok && r.v) blob = r.v;
  }
  if (!blob) { out.result = 'no-blob'; return out; }
  const fs = eda.sys_FileSystem;
  const dir = String(A.outDir || '').replace(/[\\/]+$/, '');
  const name = A.fileName || '3-pcb-3d.png';
  const full = dir + '\\' + name;
  try {
    const ok = await fs.saveFileToFileSystem(full, blob, name);
    out.saved = { path: full, ok: !!ok, bytes: blob.size };
  } catch (e) { out.saveErr = String((e && e.message) || e).slice(0, 200); }
  return out;
}

out.why = 'unknown step ' + step;
return out;
