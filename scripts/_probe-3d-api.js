// 探查 dmt_Project / dmt_Board 的真实方法名。
// Object.keys() 对它们返回空（Proxy/类实例），所以改用「打印函数源码首行」。
const out = { fns: {}, calls: [] };
const pick = (obj, label) => {
  const names = [];
  for (const k of ['getAllProjectsInfo', 'openProject', 'getProjectInfo', 'getAllBoardsInfo',
    'getBoardsInfo', 'openBoard', 'getProjectList', 'loadProject', 'getRecentProjects']) {
    try {
      const v = obj ? obj[k] : undefined;
      if (typeof v === 'function') names.push(k + ':' + String(v).split('{')[0].trim().slice(0, 90));
    } catch (e) { /* ignore */ }
  }
  out.fns[label] = names;
};
pick(eda.dmt_Project, 'dmt_Project');
pick(eda.dmt_Board, 'dmt_Board');
pick(eda.dmt_EditorControl, 'dmt_EditorControl');

// 逐个试调用
const tryCall = async (label, obj, fn, args) => {
  if (!obj || typeof obj[fn] !== 'function') { out.calls.push({ label, fn, skipped: 'not a function' }); return; }
  try {
    const r = await obj[fn](...args);
    out.calls.push({
      label, fn,
      type: Array.isArray(r) ? 'array' : typeof r,
      len: Array.isArray(r) ? r.length : null,
      sample: Array.isArray(r) ? r.slice(0, 5).map((x) => (x && (x.name || x.title)) || String(x).slice(0, 40)) : String(r).slice(0, 100),
    });
  } catch (e) {
    out.calls.push({ label, fn, err: String(e && e.message).slice(0, 120) });
  }
};

await tryCall('proj', eda.dmt_Project, 'getAllProjectsInfo', []);
await tryCall('proj', eda.dmt_Project, 'getRecentProjects', []);
await tryCall('board', eda.dmt_Board, 'getAllBoardsInfo', []);

// 文档信息
try {
  const docs = await eda.dmt_EditorControl.getAllDocumentInfo();
  out.calls.push({ label: 'docs', n: Array.isArray(docs) ? docs.length : typeof docs,
    sample: (docs || []).slice(0, 6).map((d) => ({ t: d.title || d.name, dt: d.doctype })) });
} catch (e) { out.calls.push({ label: 'docs', err: String(e && e.message).slice(0, 120) }); }

return out;
