// _probe-rename-sch.js —— 探测 `dmt_Schematic.modifySchematicName` 的参数形状。
// 目的：原理图标题栏里那个 14.4pt 的大字是**文档名**（`AI_<想法>_<随机后缀>`，20 字），
// 它会压住「审阅」字段并铺出标题栏右边界。把它改成短名就能消掉。
// 该接口仓库里从未用过，文档也没写参数，所以先探一次再决定要不要改流水线。
//
// 只读 + 一次改名尝试（改的还是 AI 生成的工程，不动用户工程）。每步都留痕。

const A = __CLI__.args || {};
const PROJECT = A.projectUuid;
const TARGET = String(A.newName || '原理图');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tries = [];

try {
  if (!PROJECT) return { ok: false, why: '缺 projectUuid' };
  await eda.dmt_Project.openProject(PROJECT);
  await sleep(2500);
  try { await eda.dmt_Project.waitForReady(PROJECT, 90000); } catch (e) { /* 尽力 */ }

  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  const board = boards.find((b) => b.schematic);
  if (!board) return { ok: false, why: '找不到带原理图的板', boards: boards.map((b) => b.name) };

  const info = await eda.dmt_Schematic.getSchematicInfo();
  const all = await eda.dmt_Schematic.getAllSchematicsInfo().catch(() => null);
  const before = { info: info ? { uuid: info.uuid, name: info.name } : null,
    all: Array.isArray(all) ? all.map((x) => ({ uuid: x.uuid, name: x.name })) : all };

  const schUuid = (info && info.uuid) || (before.all && before.all[0] && before.all[0].uuid);
  const schName = (info && info.name) || (before.all && before.all[0] && before.all[0].name);

  // 常见调用形状，逐个试，第一个返回非 undefined 且读回改名成功的算命中
  const shapes = [
    ['(projectUuid, schematicUuid, newName)', () => eda.dmt_Schematic.modifySchematicName(PROJECT, schUuid, TARGET)],
    ['({projectId, schematicUuid, name})', () => eda.dmt_Schematic.modifySchematicName({ projectId: PROJECT, schematicUuid: schUuid, name: TARGET })],
    ['({projectUuid, schematicName, newName})', () => eda.dmt_Schematic.modifySchematicName({ projectUuid: PROJECT, schematicName: schName, newName: TARGET })],
    ['(schematicUuid, newName)', () => eda.dmt_Schematic.modifySchematicName(schUuid, TARGET)],
    ['({uuid, name})', () => eda.dmt_Schematic.modifySchematicName({ uuid: schUuid, name: TARGET })],
  ];
  let applied = null;
  for (const [label, fn] of shapes) {
    let r, err = null;
    try { r = await fn(); } catch (e) { err = String((e && e.message) || e).slice(0, 160); }
    await sleep(1200);
    const now = await eda.dmt_Schematic.getSchematicInfo().catch(() => null);
    const nowName = now && now.name;
    tries.push({ label, returned: r === undefined ? 'undefined' : String(r).slice(0, 80), err,
      nameNow: nowName, changed: !!nowName && nowName === TARGET });
    if (nowName === TARGET) { applied = label; break; }
  }

  return { ok: !!applied, applied, before: { schUuid, schName }, target: TARGET, tries };
} catch (e) {
  return { ok: false, fatal: String((e && e.message) || e).slice(0, 400), tries };
}
