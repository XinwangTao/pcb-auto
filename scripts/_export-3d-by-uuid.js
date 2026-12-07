// 导出一块板的真 3D 文件（OBJ + STEP），含元件模型。
//
// 依据实测：get3DFile(name, type, include) 默认**只导元件模型**，
// 铜/丝印/过孔要显式加进 include。返回浏览器 File，落盘走 saveFileToFileSystem。
//
// 参数：--args '{"outDir":"...","projectUuid":"..."}'
const A = __CLI__.args || {};
const OUT = String(A.outDir || '');
const WANT_UUID = String(A.projectUuid || '');
const BASE = String(A.baseName || 'Board');
const INCLUDE = ['Component Model', 'Via', 'Silkscreen', 'Track'];

const out = { steps: [], tries: [], saved: [], boards: [] };
const log = (k, v) => out.steps.push({ k, v });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!OUT) return { ok: false, why: 'args.outDir 缺失' };

const fs = eda.sys_FileSystem;
if (!fs || typeof fs.saveFileToFileSystem !== 'function') {
  return { ok: false, why: 'eda.sys_FileSystem 不可用' };
}

// ── 1. 找到目标的板并打开它的 PCB ────────────────────────────────
let target = null;
try {
  const boards = await eda.dmt_Board.getAllBoardsInfo();
  for (const b of boards || []) {
    out.boards.push({
      name: b.name || b.title || '',
      proj: b.projectUuid || b.project || '',
      pcb: (b.pcb && b.pcb.uuid) || '',
    });
  }
  target = (boards || []).find((b) => {
    const pu = b.projectUuid || b.project || '';
    return WANT_UUID && String(pu) === WANT_UUID && b.pcb && b.pcb.uuid;
  }) || null;
  // 退路：只要有任何一块板的 PCB 也试（便于诊断 uuid 不匹配的情况）
  if (!target) target = (boards || []).find((b) => b.pcb && b.pcb.uuid) || null;
  log('boardCount', (boards || []).length);
  log('picked', target ? (target.name || target.title || '(no name)') : null);
} catch (e) {
  log('boardListErr', String(e && e.message));
}

if (!target) return { ok: false, why: '没找到带 PCB 的板', out };

try {
  await eda.dmt_EditorControl.openDocument(target.pcb.uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(target.pcb.uuid, 60000);
} catch (e) {
  log('openErr', String(e && e.message));
}
await sleep(1500);

// 确认前台确实是 PCB（get3DFile 在非 PCB 前台会返回 null）
try {
  const tree = await eda.dmt_EditorControl.getSplitScreenTree();
  const tabs = (tree && tree.tabs) || [];
  log('tabs', tabs.map((t) => t.title));
  const pcbTab = tabs.find((t) => t.data && t.data.doctype === 3);
  if (pcbTab) {
    try { await eda.dmt_EditorControl.activateDocument(pcbTab.tabId); } catch (e) { log('actErr', String(e && e.message)); }
    await sleep(1200);
  }
} catch (e) {
  log('treeErr', String(e && e.message));
}

// ── 2. 逐个格式导出 ─────────────────────────────────────────────
for (const type of ['obj', 'step']) {
  const name = `${BASE}.${type}`;
  try {
    const f = await eda.pcb_ManufactureData.get3DFile(BASE, type, INCLUDE);
    if (!f) { out.tries.push({ type, got: 'null' }); continue; }
    const size = f.size ?? (f.blobData ? f.blobData.size : null);
    out.tries.push({ type, name: f.name, size, mime: f.type });
    if (!size) continue;
    const ok = !!(await fs.saveFileToFileSystem(OUT + '\\' + name, f, name));
    if (ok) out.saved.push({ name, size });
    else out.tries.push({ type, saveErr: 'saveFileToFileSystem returned false' });
  } catch (e) {
    out.tries.push({ type, err: String(e && e.message).slice(0, 200) });
  }
}

out.ok = out.saved.length > 0;
return out;
