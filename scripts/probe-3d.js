// 探测 3D 导出 API：get3DFile 要什么参数、返回什么。
//
// 为什么先探测而不是直接写进流水线：这个方法是标注 `beta` 的（见 api/methods.csv），
// 签名未知。盲猜参数会在 EDA 里抛错，而 invoke 的报错只说"输出不是 JSON"，
// 看不出是参数问题还是 API 不存在。所以先用最小调用把签名问出来。
const out = { steps: [] };
const log = (k, v) => out.steps.push({ k, v: typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v });

try {
  // 1. 这个类到底有没有这个方法
  log('hasNamespace', typeof eda.pcb_ManufactureData);
  log('hasGet3DFile', typeof eda.pcb_ManufactureData?.get3DFile);
  log('hasGet3DShellFile', typeof eda.pcb_ManufactureData?.get3DShellFile);
  // 2. 方法签名（EDA 的 API 对象通常带 length / toString）
  if (eda.pcb_ManufactureData?.get3DFile) {
    log('fnLength', eda.pcb_ManufactureData.get3DFile.length);
    log('fnText', String(eda.pcb_ManufactureData.get3DFile).slice(0, 400));
  }
  // 3. 当前板子的信息，看有没有可用的 id
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  log('boards', boards.map((b) => ({ name: b.name, uuid: b.uuid ?? b.id ?? null })));
  // 4. 猜：无参调用
  try {
    const r = await eda.pcb_ManufactureData.get3DFile();
    log('callNoArg', { type: typeof r, sample: typeof r === 'string' ? r.slice(0, 300) : r });
  } catch (e) {
    log('callNoArgError', String(e && e.message));
  }
} catch (e) {
  log('fatal', String(e && e.message));
}
return out;
