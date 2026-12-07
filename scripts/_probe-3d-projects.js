// 探查：当前会话有哪些工程/板，以及 dmt_Project 的可用方法。
const out = { keys: {}, counts: {}, list: [], errs: [] };

const keysOf = (o) => {
  try { return Object.keys(o || {}); } catch (e) { return ['ERR:' + String(e && e.message)]; }
};

out.keys.dmt_Project = keysOf(eda.dmt_Project);
out.keys.dmt_Board = keysOf(eda.dmt_Board);
out.keys.dmt_EditorControl = keysOf(eda.dmt_EditorControl);
out.keys.pcb_ManufactureData = keysOf(eda.pcb_ManufactureData);

// 工程列表
for (const fn of ['getAllProjectsInfo', 'getAllProjectInfo', 'getProjects', 'listProjects']) {
  if (typeof eda.dmt_Project[fn] !== 'function') continue;
  try {
    const r = await eda.dmt_Project[fn]();
    out.counts[fn] = Array.isArray(r) ? r.length : (r && r.total) ?? 'non-array';
    if (Array.isArray(r)) {
      out.list = r.slice(0, 40).map((p) => ({
        name: p.name || p.title || '',
        uuid: p.uuid || p.projectUuid || '',
      }));
    }
    break;
  } catch (e) {
    out.errs.push(fn + ': ' + String(e && e.message).slice(0, 150));
  }
}

// 板列表（不依赖工程是否打开）
try {
  const b = await eda.dmt_Board.getAllBoardsInfo();
  out.counts.boards = Array.isArray(b) ? b.length : 'na';
  out.boardSample = (b || []).slice(0, 10).map((x) => ({
    name: x.name || x.title || '',
    proj: x.projectUuid || x.project || '',
    pcb: (x.pcb && x.pcb.uuid) || '',
  }));
} catch (e) {
  out.errs.push('getAllBoardsInfo: ' + String(e && e.message).slice(0, 150));
}

return out;
