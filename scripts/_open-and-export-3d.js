// 试 openProject 的各种入参形状，成功后列出板并导出 OBJ。
const A = __CLI__.args || {};
const UUID = String(A.projectUuid || '');
const OUT = String(A.outDir || '');
const BASE = String(A.baseName || 'Board');
const out = { tries: [], boards: [], saved: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const shapes = [
  ['string', () => UUID],
  ['obj-uuid', () => ({ uuid: UUID })],
  ['obj-id', () => ({ id: UUID })],
  ['obj-projectUuid', () => ({ projectUuid: UUID })],
];

for (const [label, mk] of shapes) {
  try {
    const r = await eda.dmt_Project.openProject(mk());
    out.tries.push({ label, ok: true, ret: String(r === undefined ? 'undefined' : JSON.stringify(r)).slice(0, 160) });
    await sleep(1500);
    const b = await eda.dmt_Board.getAllBoardsInfo();
    if (Array.isArray(b) && b.length) {
      out.boards = b.map((x) => ({ name: x.name || x.title || '', pcb: (x.pcb && x.pcb.uuid) || '' }));
      out.openedVia = label;
      break;
    }
    out.tries[out.tries.length - 1].boardCount = Array.isArray(b) ? b.length : String(b);
  } catch (e) {
    out.tries.push({ label, ok: false, err: String(e && e.message).slice(0, 160) });
  }
}

if (!out.openedVia) return out;

// 打开 PCB 后导出
const t = (await eda.dmt_Board.getAllBoardsInfo()).find((x) => x.pcb && x.pcb.uuid);
if (!t) return out;
try {
  await eda.dmt_EditorControl.openDocument(t.pcb.uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(t.pcb.uuid, 60000);
} catch (e) { out.openDocErr = String(e && e.message); }
await sleep(1500);

const INCLUDE = ['Component Model', 'Via', 'Silkscreen', 'Track'];
for (const type of ['obj', 'step']) {
  const name = `${BASE}.${type}`;
  try {
    const f = await eda.pcb_ManufactureData.get3DFile(BASE, type, INCLUDE);
    if (!f) { out.tries.push({ type, got: 'null' }); continue; }
    const size = f.size ?? (f.blobData ? f.blobData.size : null);
    if (!size) { out.tries.push({ type, size }); continue; }
    const ok = !!(await eda.sys_FileSystem.saveFileToFileSystem(OUT + '\\' + name, f, name));
    out.saved.push({ name, size, ok });
  } catch (e) {
    out.tries.push({ type, err: String(e && e.message).slice(0, 160) });
  }
}
return out;
