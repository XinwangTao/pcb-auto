// 用 EDA 现场解析任意 LCSC 料号的**引脚表**，写进 designs/_catalog.auto.json 叠加层。
//
// ============================================================
// 为什么这个文件必须存在（我自己的错误指引逼出来的）
// ============================================================
//
// 我在 `design-lint.js` 与 `audit-design.js` 的「未验证」提示里，让人去跑
// `node cli/pcb.mjs resolve-parts <LCSC...>` —— **而这个命令当时根本不存在**。
// 实测：
//     $ node cli/pcb.mjs resolve-parts C14663
//     {"ok":false,"exitCode":2,"error":{"code":"UNKNOWN_OP", ...}}
//
// 这比不提示更糟：读者照着做，拿到一个「未知操作」。本仓库记过同类问题
// （「指向错的东西」是最难查的错误），所以现在补上真实现，
// 并加闸门 `test/remediation-command-gate.mjs` 保证以后印出来的命令都真的存在。
//
// ============================================================
// 为什么必须走 EDA（而不是像 pin-derive.js 那样推导）
// ============================================================
//
// `pin-derive.js` 只对**两脚无源件与排针**有确定性答案（脚数由物理决定）。
// IC 的引脚映射**不能猜** —— 猜错会让一块真正接错引脚的板子通过检查，
// 那比「未验证」危险得多。IC 必须问 EDA：
//
//     eda.lib_Device.getByLcscIds(ids)   →   d.pins[]  {pinNumber, pinName}
//
// 这是本文件唯一要做的事。它跑在 EDA 渲染进程里（`__CLI__` 机制），
// 由 `scripts/run.ps1` 送进来，**锁由 run.ps1 持有**（默认行为，无需自己抢）。
//
// ============================================================
// 输出契约
// ============================================================
//
// 返回一个数组（EDA 侧只负责取数，归档由 Node 侧做 —— 渲染进程不该碰文件系统）：
//   [{ lcsc, name, klass, footprint, pins: {引脚名: 引脚号|[...]}, netHints }]
//
// 取不到的料号**不出现**在结果里，由调用方按「输入 - 输出」算出缺哪些并明确报告。
// 绝不能静默少给几颗（那正是这次要修的毛病）。

const A = __CLI__.args;
const ids = Array.isArray(A.ids) ? A.ids.map((x) => String(x).trim()).filter(Boolean) : [];
if (!ids.length) return { error: '没有给 ids' };

const devs = (await eda.lib_Device.getByLcscIds(ids)) || [];

/*
 * ★ 引脚从**符号几何**取，不是从 lib_Device 取。
 *
 * 我第一版假设 `d.pins` 存在（照抄 pipeline3.js 里
 * `sch_SourcePrimitiveComponent.get(...).value.pins` 的形态）。实测 C14663：
 * 料号解析成功、`klass: "Basic Part"`，但 `pins` 是空的 —— 因为
 * **`lib_Device` 返回的对象根本没有 pins 字段**（只有 uuid/symbolUuid/
 * footprintUuid/description/otherProperty…）。那两个 API 形状不同。
 *
 * 正确取法（仓库里 `scripts/_geo.js`、`_add-stepper-catalog.js` 早就在用，
 * 注释写着「所有引脚号都来自 LCEDA 实测，不是按数据手册顺序猜的」）：
 *
 *     eda.lib_Symbol.getGeometry(symbolUuid, libraryUuid).pins[]
 *       → { pinNumber, pinName, x, y, side }
 *
 * 教训：**不要照抄另一处的字段名去猜 API 形状**。猜错的后果是「解析成功但引脚表为空」，
 * 而空表会被上游当成「这颗器件没有引脚」，不是「我没拿到」。
 */
async function pinsOfDevice(d) {
  const g = await eda.lib_Symbol.getGeometry(d.symbolUuid, d.libraryUuid);
  return (g && g.pins) || [];
}

/** 把几何引脚折成 {引脚名: 引脚号}；同名的多脚（GND/EP）合成数组。 */
function foldPins(geoms) {
  const out = {};
  for (const p of (geoms || [])) {
    const num = String(p.pinNumber == null ? '' : p.pinNumber).trim();
    if (!num) continue;
    // 引脚名为空（纯机械脚/未命名）时用脚号当名字，否则这个脚会消失
    const name = String(p.pinName == null ? '' : p.pinName).trim() || num;
    if (out[name] === undefined) out[name] = num;
    else if (Array.isArray(out[name])) { if (!out[name].includes(num)) out[name].push(num); }
    else if (out[name] !== num) out[name] = [out[name], num];
  }
  return out;
}

const out = [];
for (const d of devs) {
  const p = d.otherProperty || {};
  const lcsc = String(p['Supplier Part'] || '').trim();
  if (!lcsc) continue;   // 拿不到料号的条目无法归档；调用方会看到它「缺」

  let geoms = [];
  let pinError = '';
  try {
    geoms = await pinsOfDevice(d);
  } catch (e) {
    pinError = String((e && e.message) || e);
  }

  out.push({
    lcsc,
    name: String(d.name || ''),
    // Basic Part / Extended Part：影响能不能免费贴片，记下来给人看
    klass: String(p['JLCPCB Part Class'] || ''),
    footprint: String(p['Supplier Footprint'] || ''),
    desc: String(d.description || '').slice(0, 200),
    mfrPart: String(p['Manufacturer Part'] || ''),
    pins: foldPins(geoms),
    // 取引脚本身失败时把原因带回去 —— 不能让「取不到」看起来像「没有引脚」
    pinError,
  });
}

return out;
