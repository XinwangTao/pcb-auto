#!/usr/bin/env node
'use strict';
/**
 * fabcheck.js —— **纯离线**打样可行性检查器（DFM gate）
 *
 * 与 verify-artifacts.js 的分工：
 *   verify-artifacts 判「电路/设计意图对不对」（要 designs/*.json，BOM 要 openpyxl）；
 *   本工具判「这堆文件能不能直接拿去嘉立创下单」——只看 out/<run>/ 内的产物本身，
 *   不读 designs/，不要求 python/openpyxl/xlsx/pwsh，全部用 Node 内置模块解析
 *   （ZIP 自己解、xlsx 按 OOXML 手工读、Gerber/NC 自己解）。
 *
 * 用法：
 *   node scripts/fabcheck.js <产物目录>
 *   node scripts/fabcheck.js <产物目录> --quiet          # 只输出一行人类摘要
 *   node scripts/fabcheck.js --selftest <产物目录>       # 自证：构造坏样本并断言 exit 1
 *   node scripts/fabcheck.js --help
 *
 * 退出码：0 = 可打样（无阻断项，警告不影响下单）
 *         1 = 有阻断问题（至少一条 blocker）
 *         2 = 参数 / 环境错误（路径不存在、文件读不了、解析器崩了）
 *
 * 输出：stdout 一个 JSON（--quiet 时改为一行摘要）。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');

const REQUIRED = ['Gerber.zip', 'BOM.xlsx', 'PnP.csv', 'Netlist.json', 'Board.pdf'];
const GERBER_REQUIRED = ['GTL', 'GBL', 'GTS', 'GBS', 'GTO', 'GBO', 'GTP', 'GKO'];
// 铜/阻焊/钢网层超框 = 板子做不出来；丝印超框 = 印刷时裁掉，可接受
const COPPER_LAYERS = ['GTL', 'GBL', 'GTS', 'GBS', 'GTP'];
const SILK_LAYERS = ['GTO', 'GBO'];
const EPS_MM = 0.02;   // 坐标容差（Gerber 4.5 格式 + 线宽中心线取整）

/* ============================ 修复指引 ============================ */
/**
 * 每条阻断项附带「下一步该动哪里」。
 *
 * ## 为什么需要它
 *
 * 原来的输出只说「什么地方不对」，不说「该改什么」。对人是够的，对**自动修复**
 * 不够：无人值守循环里，一个只会说「板框未闭合」的闸门只能让人工介入，
 * 或者让 agent 去猜 —— 猜错的代价是重跑一次 90~300 秒的流水线。
 *
 * 实测来源（2026-12-05，反推 heypcb.ai）：它的 `fabReadiness.text` 是
 * `BLOCKER: <问题> … FIX: <工具 + 参数>` 的形状，agent 因此能自己收敛。
 * 本表把同样的形状补进 `fabcheck` 的 JSON 输出（`blockers[].fix`）。
 *
 * ## 使用方式
 *
 * 只读地附加在**输出**上，不参与任何判定：
 *   - 不改 `verdict` / `exit`（阻断还是阻断，一条都不会因为「有修复指引」而放过）
 *   - 不改 `summary.line` 里「阻断 / 警告」那部分计数（下游有按它解析的消费者）。
 *     板类后缀是**另一条契约**新增的（见下方「板类声明」一节），与本表无关。
 *   - 表里没有的 id 就不加这个字段（向后兼容：旧消费者看不出差别）
 *
 * 约定：`fix` 只有两种形状 ——
 *   1. 改人工/流水线参数（哪个脚本、哪个参数）
 *   2. 改设计（`designs/*.json` 的哪个字段）
 * 刻意不写「再试一次」：重试阶梯在本仓库实测**会让结果变差**（AGENTS.md 记着这条）。
 */
const FIX = {
  'file.missing': '流水线没产出该文件。查 out/<run>/ 与 run-all.ps1 的导出段；TestPoints 允许 csv 或 xlsx，两种都没有才算缺。',
  'file.empty': '文件是 0 字节 —— 通常是导出中途被杀或磁盘满，不是格式问题。重跑该 run，先看 _run.json 的耗时与退出码。',
  'file.magic': '文件头不对。Gerber 应为 %PDF/RS-274X 开头、zip 应为 PK：多半是导出器写错了扩展名，查 scripts/verify-artifacts.js 的产物归一化。',
  'drc.leaves.open': '流水线自述仍有未消的 DRC 叶子。跑 node scripts/verify-drc.js 拿独立复核，再按 items 里的 refs/pads 定位到具体器件。',
  'gerber.zip.invalid': 'Gerber.zip 解不开或为空。查导出段是否在压缩前就已失败（run-all.ps1 的 cam 步骤），别在这里改解析器。',
  'gerber.layer.missing': '缺整层。查 designs/<d>.json 的层设置与导出模板；JLCPCB 2 层板至少要 GTL/GBL/GTS/GBS/GTO/GBO/GTP/GKO。',
  'gerber.outline.empty': 'GKO 层没有任何坐标 —— 板框没画出来。查 designs/<d>.json 的 boardWidth/boardHeight 是否为正，以及流水线的板框步骤。',
  'gerber.outline.d01': '板框段数不足，形状没成形。多半是板框被写成单点或断线；查流水线生成板框的代码路径。',
  'gerber.outline.closed': '板框未闭合，板厂无法铣外形。查 designs/<d>.json 的板框定义是否为完整闭合多边形（矩形四角都要有段）。',
  'gerber.coord.outside': '图元/焊盘落到板框外，会被裁掉。查布局是否在板框内：node scripts/audit-placement.mjs，或缩短板框前先缩布局。',
  'antenna.keepout.box': '_antennaKeepout 盒子倒置或非数。修 designs/<d>.json 的 _antennaKeepout（x0<x1、y0<y1、全为数字）。',
  'antenna.keepout.unmeasured': '铜层无 D01 线段，净空带没法量。这条不是「通过」—— 先解决「铜层为空」，再看净空。',
  'antenna.keepout.copper': '天线净空带里有铜（走线/铺铜/焊盘）。改布局把该区域清空，或用 keepout 禁止铺铜进入。',
  'gerber.copper.empty': '顶层铜 0 图元 = 板上没铜。查布线是否根本没跑，或导出时漏了铜层。',
  'gerber.traces.empty': '只有焊盘没有走线 = 未布线。查 DRC/路由阶段的退出码；未布线的板不该走到导出。',
  'gerber.copper.thin': '总铜图元过少，疑似零铜/近零铜。这条在历史上抓到过「DRC=0 但底层仅 9 图元」的空板，别当误报。',
  'drill.empty': '有钻孔文件但零个孔。查导出模板是否包含钻孔，以及板上有无通孔/过孔。',
  'drill.tool.missing': '孔坐标没有有效刀具定义，孔打不出来。查 NC 文件的 T 定义段是否完整（导出器问题，不是设计问题）。',
  'drill.outside': '孔落到板框外。查布局与过孔位置：node scripts/audit-placement.mjs；槽按两个端点都要在框内判。',
  'drill.parse': 'NC 钻孔解析失败。先确认文件确实是 Excellon；解析器崩了会归到这条，别直接改设计。',
  'bom.parse': 'BOM.xlsx 不是嘉立创模板或缺 Designator 表头。查导出模板，并确认 openpyxl 能读到（scripts/verify-artifacts.js 里也有同类判断）。',
  'bom.empty': 'BOM 没有任何位号。查导出是否在读空的 Netlist，或模板列名不匹配。',
  'bom.duplicate': '同一位号在 BOM 出现多次，装配会重复贴。查 designs/<d>.json 是否给了重复 des。',
  'pnp.header': 'PnP 缺 Designator/Mid X/Mid Y 列。查导出模板的列名映射。',
  'pnp.nan': '坐标不是数字（空值/单位混入）。查导出是否把带单位的字符串写进了坐标列。',
  'pnp.outside': '器件中心在板框外，贴不上。改布局：node scripts/audit-placement.mjs；或先缩布局再缩板框（不能反过来）。',
  'pnp.overlap': '两个器件坐标完全重合。查布局是否把器件叠放；改 designs/<d>.json 或跑 relayout。',
  'pnp.parse': 'PnP 解析失败。先确认是 CSV 不是 xlsx（file.magic 会先拦），再看分隔符/编码。',
  'netlist.parse': 'Netlist.json 解析失败。查导出是否写出了非法 JSON；这条会阻断后续所有网表比对。',
  'bom.pnp.missing': 'BOM 有但 PnP 没有 = 这些器件不会贴片。查两者是否来自同一次导出（一次 run 内必须同源）。',
  'pnp.bom.missing': 'PnP 有但 BOM 没有 = 没料可贴。同上：查是否同源导出。',
  'gerber.mask.top.empty': '顶层阻焊 0 图元 = 焊盘全被盖油，焊不上。查导出是否漏了 GTS。',
  'gerber.silk.top.empty': '顶层丝印 0 图元 = 位号/极性不可辨认。查导出是否漏了 GTO。',
  'gerber.mask.bottom.empty': '有底面器件但底层阻焊为空。查导出是否漏了 GBS。',
  'gerber.silk.bottom.empty': '有底面器件但底层丝印为空。查导出是否漏了 GBO。',
  'pdf.pages': 'Board.pdf 没有页面对象。查 PDF 导出（多半是打印时无内容或直接写坏了文件）。',
  // 板类声明（board-manifest.json）的三条新增阻断。它们全部是「声明本身有问题」，
  // 所以修复动作一律是改声明或补产物 —— 不是改判据。见 docs/BOARD-MANIFEST.md。
  'manifest.invalid': 'board-manifest.json 不合契约（schemaVersion≠1 / boardClass 非法 / 字段类型错）。照 schemas/board-manifest.schema.json 改；**不要**靠改 fabcheck 让它过。',
  'manifest.class.contradiction': '声明与事实矛盾：active 板不许声明缺产物；decorative 板不许有非空 BOM/PnP/Netlist；emptyLayers 只有 structural 能用。要么补产物，要么把 boardClass 改成真正的板类。',
  'manifest.rationale.missing': 'declaredAbsent / emptyLayers 非空时必须写一句非空人话理由（rationale）。没有理由的缺失声明与漏检无法区分。',
};

/* ============================ 板类声明（board-manifest.json） ============================ */
/**
 * ## 为什么需要这一层
 *
 * 实测（2026-12-09，`D:\dsh\ws\pcb-art\out`，一块 0 器件、10 个合法 Gerber、
 * GKO 闭合、68.00×77.88mm 的装饰性 PCB 艺术板）：
 *
 * ```
 * 5× file.missing（BOM.xlsx / PnP.csv / Netlist.json / Board.pdf / TestPoints）
 * 1× drill.empty（1 个 NPTH 文件、0 个孔 —— 装饰板物理上就该是 0 孔）
 * 1× netlist.parse（Bug：文件缺失时把 undefined 喂给 JSON.parse）
 * ⇒ exit 1「不能下单」
 * ```
 *
 * 7 条阻断里 **6 条是「这块板本来就不需要」**，但结论上它们与「漏导出」长得一模一样。
 * 「不存在的东西必须在结论上可见」——这里要让它可见的**不是**「缺了」，而是
 * 「按板类不需要，理由是什么」。board-manifest.json 就是这条可见性。
 *
 * ## 三条设计底线（改这个文件前先读）
 *
 * 1. **没有 manifest ⇒ 行为与引入前逐字节等价**（blocker id 序列 / verdict / 维数不变）。
 *    声明是**纯增量**：它只能描述这块板是什么，不能提高任何判据的宽松度。
 * 2. **声明只能抑制与它一一对应的阻断**，且抑制一律在 `notes` 里留
 *    `declared.absent.<name>`；**绝不许**把声明的缺失算成 `passes`。
 * 3. **声明必须与事实一致（双向）**：声明缺 BOM 但目录里真有非空 BOM ——
 *    那不是「按声明不需要」，是假话 ⇒ `manifest.declaration.stale` 且阻断保留。
 *
 * ## 契约本体
 *
 * `schemas/board-manifest.schema.json` 是形状的真源；这里是语义的实现。
 * 形状：`{ schemaVersion: 1, boardClass: active|decorative|structural,
 *          declaredAbsent: [bom|pnp|netlist|board_pdf|testpoints|drill|steel_paste],
 *          emptyLayers: [GTL|GBL|GTS|GBS|GTO|GBO|GTP|GBP], rationale }`
 */
const MANIFEST_FILE = 'board-manifest.json';
const BOARD_CLASSES = ['active', 'decorative', 'structural'];
const DECLARABLE_ABSENT = ['bom', 'pnp', 'netlist', 'board_pdf', 'testpoints', 'drill', 'steel_paste'];
const EMPTY_LAYER_EXTS = ['GTL', 'GBL', 'GTS', 'GBS', 'GTO', 'GBO', 'GTP', 'GBP'];

/** 每个「声明缺失」对应哪些交付文件（drill / steel_paste 没有独立文件，按事实核）。 */
const ABSENT_ARTIFACT_FILES = {
  bom: ['BOM.xlsx'],
  pnp: ['PnP.csv'],
  netlist: ['Netlist.json'],
  board_pdf: ['Board.pdf'],
  testpoints: ['TestPoints.csv', 'TestPoints.xlsx'],
  drill: [],
  steel_paste: [],
};

/**
 * 「某个声明项能抑制哪些条目」的真源。
 *
 * 只收**缺失/空**这一类，不收 `*.parse` / `*.magic`：文件存在但坏了是
 * 「有但坏了」，声明「我不需要它」不能让坏文件变好。抑制前还会再过一遍
 * 事实核对（见 applyBoardManifest），所以这里的正则只是第一道筛。
 */
const ABSENT_BLOCKER_MATCHERS = {
  bom: (b) => (((b.id === 'file.missing' || b.id === 'file.empty') && /BOM\.xlsx/.test(b.msg)) || /^bom\./.test(b.id)),
  pnp: (b) => (((b.id === 'file.missing' || b.id === 'file.empty') && /PnP\.csv/.test(b.msg)) || /^pnp\./.test(b.id)),
  netlist: (b) => (((b.id === 'file.missing' || b.id === 'file.empty') && /Netlist\.json/.test(b.msg)) || /^netlist\./.test(b.id)),
  board_pdf: (b) => (((b.id === 'file.missing' || b.id === 'file.empty') && /Board\.pdf/.test(b.msg)) || /^pdf\./.test(b.id)),
  testpoints: (b) => ((b.id === 'file.missing' || b.id === 'file.empty') && /TestPoints/.test(b.msg)),
  drill: (b) => b.id === 'drill.empty',
  // 钢网空层目前是 note（不是阻断），声明后把那条 note 换成 declared.absent.steel_paste。
  steel_paste: (b) => b.id === 'gerber.layer.empty' && /^(GTP|GBP)/.test(String(b.msg)),
};

/** structural 板：这些「empty 类」阻断可以由 emptyLayers 声明降为 note（其余阻断一件都不放过）。 */
const EMPTY_CLASS_LAYER = {
  'gerber.copper.empty': 'GTL',
  'gerber.traces.empty': 'GTL',
  'gerber.copper.thin': 'GTL',
  'gerber.mask.top.empty': 'GTS',
  'gerber.silk.top.empty': 'GTO',
  'gerber.mask.bottom.empty': 'GBS',
  'gerber.silk.bottom.empty': 'GBO',
};

function fileNonEmpty(p) {
  try { const st = fs.statSync(p); return st.isFile() && st.size > 0; } catch (_) { return false; }
}

/** 读 + 校验 board-manifest.json。任何一处不合法 ⇒ **整份声明作废**（不是忽略坏字段保留好字段）。 */
function loadBoardManifest(dir) {
  const mf = {
    source: 'default', file: null, boardClass: 'active', declaredAbsent: [], emptyLayers: [],
    rationale: '', sha256_12: null, errors: [],
  };
  const p = path.join(dir, MANIFEST_FILE);
  if (!fs.existsSync(p)) return mf;
  mf.source = MANIFEST_FILE;
  mf.file = p;
  let buf;
  try { buf = fs.readFileSync(p); } catch (e) { mf.errors.push('读不出来: ' + e.message); return mf; }
  mf.sha256_12 = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
  let j;
  try { j = JSON.parse(buf.toString('utf8')); } catch (e) { mf.errors.push('不是合法 JSON: ' + e.message); return mf; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) { mf.errors.push('顶层必须是 JSON 对象'); return mf; }

  // 未知字段不猜语义。拼错的 `declareAbsent` 若被静默忽略，作者会以为声明生效了，
  // 而实际什么都没声明 —— 那是这条契约最不能有的失败形态（假「已声明」）。
  const KNOWN = ['schemaVersion', 'boardClass', 'declaredAbsent', 'emptyLayers', 'rationale'];
  const extra = Object.keys(j).filter((k) => !KNOWN.includes(k));
  if (extra.length) mf.errors.push(`未知字段 ${extra.join(',')}（只认 ${KNOWN.join(' / ')}）`);

  // schemaVersion 必须是**数字 1**：`"1"`/`true` 也算错。fail closed，不猜未来版本语义。
  if (j.schemaVersion !== 1) mf.errors.push(`schemaVersion 必须是数字 1（读到 ${JSON.stringify(j.schemaVersion)}）`);
  if (j.boardClass !== undefined) {
    if (BOARD_CLASSES.includes(j.boardClass)) mf.boardClass = j.boardClass;
    else mf.errors.push(`boardClass=${JSON.stringify(j.boardClass)} 不在 ${BOARD_CLASSES.join(' / ')} 里`);
  }
  const readEnumArray = (field, allowed) => {
    if (j[field] === undefined) return [];
    if (!Array.isArray(j[field])) { mf.errors.push(`${field} 必须是数组`); return []; }
    const bad = [...new Set(j[field].filter((x) => !allowed.includes(x)))];
    if (bad.length) mf.errors.push(`${field} 含契约外取值: ${bad.map((x) => JSON.stringify(x)).join(',')}`);
    const dup = [...new Set(j[field].filter((x, i) => j[field].indexOf(x) !== i))];
    if (dup.length) mf.errors.push(`${field} 有重复项: ${dup.join(',')}`);
    return j[field].filter((x) => allowed.includes(x));
  };
  mf.declaredAbsent = readEnumArray('declaredAbsent', DECLARABLE_ABSENT);
  mf.emptyLayers = readEnumArray('emptyLayers', EMPTY_LAYER_EXTS);
  if (j.rationale !== undefined) {
    if (typeof j.rationale !== 'string') mf.errors.push('rationale 必须是字符串');
    else mf.rationale = j.rationale.trim();
  }

  if (mf.errors.length) {
    // 「声明了」与「没生效」同时成立时，读者无法判断该信哪一句。所以半份声明一律作废，
    // 由 manifest.invalid 阻断兜底 —— 方向是保守的：所有本可抑制的阻断全部回来。
    mf.boardClass = 'active';
    mf.declaredAbsent = [];
    mf.emptyLayers = [];
    mf.rationale = '';
  }
  return mf;
}

/**
 * 把声明落到判决上。**必须在所有判据跑完之后调用**（它要看完整的 blockers/notes/facts）。
 *
 * 顺序是刻意的：
 *   ① 理由 ② 板类矛盾 ③ declaredAbsent 抑制 ④ structural 空层降级 ⑤ 双向核对
 * ①②产生阻断，③④只做「已有的阻断/说明」的可见化改写，⑤只产生 note。
 */
function applyBoardManifest(ctx) {
  const { mf, dir, blockers, notes, facts } = ctx;
  const B = ctx.B;
  const N = ctx.N;
  const stale = (msg, ev) => N('manifest.declaration.stale', msg, ev);
  const dropBlockers = new Set();
  const dropNotes = new Set();
  const suppressed = [];

  // ① 有声明就必须有理由。没有理由的缺失声明与漏检在结论上无法区分。
  //    这一条同时决定**要不要执行声明**：没有理由的声明按「未声明」处理（继续抑制等于
  //    让一份说不清来由的声明降低阻断，方向不保守）。
  const declVoidNoReason = (mf.declaredAbsent.length || mf.emptyLayers.length) && !mf.rationale;
  if (declVoidNoReason) {
    const what = [
      ...mf.declaredAbsent.map((x) => '缺失 ' + x),
      ...mf.emptyLayers.map((x) => '空层 ' + x),
    ].join('、');
    B('manifest.rationale.missing',
      `board-manifest 声明了 ${what}，但没有 rationale（缺失声明必须带非空人话理由，否则与漏检不可区分）`,
      { declaredAbsent: mf.declaredAbsent, emptyLayers: mf.emptyLayers });
  }

  // ② 板类 ↔ 声明 的矛盾。板类断言「这是什么板」，声明断言「它缺什么」；两者打架时不可能都真。
  if (mf.boardClass === 'active') {
    if (mf.declaredAbsent.length) {
      B('manifest.class.contradiction',
        `boardClass=active 却声明缺失 ${mf.declaredAbsent.join(',')} —— active 板必须有完整装配/网表产物；补产物，或把板类改成真的（decorative / structural）`,
        { boardClass: mf.boardClass, declaredAbsent: mf.declaredAbsent });
    }
    if (mf.emptyLayers.length) {
      B('manifest.class.contradiction',
        `boardClass=active 却声明空层 ${mf.emptyLayers.join(',')} —— emptyLayers 只允许 structural 用`,
        { boardClass: mf.boardClass, emptyLayers: mf.emptyLayers });
    }
  }
  if (mf.boardClass === 'decorative') {
    if (mf.emptyLayers.length) {
      B('manifest.class.contradiction',
        `boardClass=decorative 却声明空层 ${mf.emptyLayers.join(',')} —— emptyLayers 只允许 structural 用`,
        { boardClass: mf.boardClass, emptyLayers: mf.emptyLayers });
    }
    // 有器件表的板不是装饰板。这条同时堵死「用 decorative 给有器件的烂板洗白」：
    // 只要 BOM/PnP/Netlist 里真有位号，换板类救不了它。
    const withParts = [];
    if (facts.bom && facts.bom.designators > 0) withParts.push(`BOM.xlsx（${facts.bom.designators} 个位号）`);
    if (facts.pnp && facts.pnp.rows > 0) withParts.push(`PnP.csv（${facts.pnp.rows} 行）`);
    if (facts.netlist && facts.netlist.components > 0) withParts.push(`Netlist.json（${facts.netlist.components} 个器件）`);
    if (withParts.length) {
      B('manifest.class.contradiction',
        `boardClass=decorative 但目录里有非空器件表：${withParts.join('、')} —— 带器件表就不是装饰板`,
        { boardClass: mf.boardClass, artifacts: withParts });
    }
  }

  // ③ declaredAbsent：只抑制一一对应的阻断/说明，且必须与事实一致。
  //    declVoidNoReason 时整段跳过 —— 没有理由的声明不是声明。
  for (const name of (declVoidNoReason ? [] : mf.declaredAbsent)) {
    const files = ABSENT_ARTIFACT_FILES[name] || [];
    let conflict = null;
    if (files.length) {
      const hit = files.filter((n) => fileNonEmpty(path.join(dir, n)));
      if (hit.length) conflict = `目录里确有非空 ${hit.join(' / ')}`;
    } else if (name === 'drill') {
      // 「declaredAbsent 里有 drill」只表示 0 孔是板类固有属性；钻孔文件本身仍须存在并被解析
      // （否则 drill.none 是 note，没有 drill.empty 可抑制）。确有孔 ⇒ 声明与事实不符。
      const holes = facts.drill ? facts.drill.declared : 0;
      if (holes > 0) conflict = `钻孔文件里确有 ${holes} 个孔`;
    } else if (name === 'steel_paste') {
      const nz = ['GTP', 'GBP'].filter((e) => facts.layers && facts.layers[e] && facts.layers[e].elems > 0);
      if (nz.length) conflict = `${nz.join(' / ')} 层确有图元`;
    }
    if (conflict) {
      stale(`board-manifest 声明缺失 ${name}，但${conflict} —— 声明与事实不一致，按「未声明」处理，对应阻断保留`,
        { declaredAbsent: name, conflict });
      continue;
    }
    const match = ABSENT_BLOCKER_MATCHERS[name];
    const hitB = [];
    const hitN = [];
    if (match) {
      blockers.forEach((b, i) => { if (match(b)) hitB.push(i); });
      // 钢网空层这类「空」在 fabcheck 里是 note 而不是阻断：声明后把原 note 换成
      // declared.absent.<name>，让「按声明不需要」在结论里仍然可读（不是删掉不见）。
      notes.forEach((n, i) => { if (match(n)) hitN.push(i); });
    }
    const hitBIds = hitB.map((i) => blockers[i].id);
    const hitNIds = hitN.map((i) => notes[i].id);
    hitB.forEach((i) => dropBlockers.add(i));
    hitN.forEach((i) => dropNotes.add(i));
    suppressed.push({ name, blockers: hitBIds, notes: hitNIds });
    N(`declared.absent.${name}`,
      `按 board-manifest 声明缺失：${name}${files.length ? `（${files.join(' / ')}）` : ''} 按板类不需要 —— `
      + '**这是声明的缺失，不是漏检**'
      + (hitB.length ? `；已抑制 ${hitB.length} 条对应阻断（${[...new Set(hitBIds)].join(',')}）` : '；本就没有对应的阻断项'),
      { declaredAbsent: name, suppressedBlockers: hitBIds, suppressedNotes: hitNIds });
  }

  // ④ structural：emptyLayers 把对应层的 empty 类阻断降为 note。
  //    注意这只降「空层」这一族；GKO 闭合 / 尺寸可测 / 超框 / 钻孔 全部照旧 ——
  //    「结构件只要求外形」不等于「结构件可以没有外形」。
  if (!declVoidNoReason && mf.boardClass === 'structural' && mf.emptyLayers.length) {
    const declaredLayers = new Set(mf.emptyLayers);
    const emitted = new Set();
    // 同一层可能同时有「阻断」（silk.top.empty）与「说明」（gerber.layer.empty）两处来源，
    // 都降到同一条 declared.empty.<layer>；用 set 去重，免得同一个结论印两遍。
    const emitEmpty = (layer, msg, ev) => {
      if (emitted.has(layer)) return;
      emitted.add(layer);
      N(`declared.empty.${layer}`, msg, ev);
    };
    blockers.forEach((b, i) => {
      if (dropBlockers.has(i)) return;
      const layer = EMPTY_CLASS_LAYER[b.id];
      if (!layer || !declaredLayers.has(layer)) return;
      dropBlockers.add(i);
      emitEmpty(layer,
        `按 board-manifest 的 structural 声明：${layer} 层为空是板类固有属性（结构件没有铜/阻焊/丝印），不是漏检；`
        + `原阻断 ${b.id} 已降为说明`,
        { layer, from: b.id, downgraded: true });
    });
    notes.forEach((n, i) => {
      if (dropNotes.has(i) || n.id !== 'gerber.layer.empty') return;
      const ext = String(n.msg).slice(0, 3).toUpperCase();
      if (!declaredLayers.has(ext)) return;
      dropNotes.add(i);
      emitEmpty(ext, `按 board-manifest 的 structural 声明：${ext} 层为空属板类固有属性，不是漏检`, { layer: ext, from: 'gerber.layer.empty' });
    });
  }

  // ⑤ 双向核对：声明为空的东西，实测必须真的为空。
  //    只查这一个方向：「发现但没声明」不构成假话（漏声明的后果是阻断保留，方向保守）。
  if (mf.emptyLayers.length && facts.layers) {
    for (const ext of mf.emptyLayers) {
      const L = facts.layers[ext];
      if (L && L.elems > 0) {
        stale(`emptyLayers 声明 ${ext} 为空，但实测 ${L.elems} 个图元（d01=${L.d01} / d03=${L.d03} / regions=${L.regions}）—— 声明与事实不一致`,
          { layer: ext, elems: L.elems });
      }
    }
  }

  // 显式重排数组：调用方持有的是这些数组本身（const 绑定，只能原地改）。
  const keepB = blockers.filter((_, i) => !dropBlockers.has(i));
  const keepN = notes.filter((_, i) => !dropNotes.has(i));
  blockers.length = 0;
  for (const b of keepB) blockers.push(b);
  notes.length = 0;
  for (const n of keepN) notes.push(n);
  return { suppressed };
}

/** summary.line 的板类后缀。PASS 也点 —— 「这块板是什么类」是结论的一部分，不是附件。 */
function manifestSummarySuffix(mf) {
  if (mf.source === 'default') return `（${mf.boardClass}：无 board-manifest.json，按默认板类）`;
  const parts = [];
  if (mf.declaredAbsent.length) parts.push(`按声明缺失 ${mf.declaredAbsent.join(',')}`);
  if (mf.emptyLayers.length) parts.push(`按声明空层 ${mf.emptyLayers.join(',')}`);
  return parts.length ? `（${mf.boardClass}：${parts.join('；')}）` : `（${mf.boardClass}）`;
}

/* ============================ ZIP（只读 + 只存写） ============================ */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/** 读 ZIP → Map<name, Buffer>。CRITICAL：csize/crc 一律取中央目录，不信本地头。 */
function readZip(buf) {
  let eocd = -1;
  const min = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是合法 ZIP（找不到 EOCD）');
  let count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff) throw new Error('ZIP64 中心目录不支持');
  const out = new Map();
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('ZIP 中央目录损坏');
    const method = buf.readUInt16LE(off + 10);
    const crc = buf.readUInt32LE(off + 16);
    const csize = buf.readUInt32LE(off + 20);
    const nlen = buf.readUInt16LE(off + 28);
    const elen = buf.readUInt16LE(off + 30);
    const clen = buf.readUInt16LE(off + 32);
    const lho = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nlen);
    off += 46 + nlen + elen + clen;
    if (name.endsWith('/')) continue;
    if (lho + 30 > buf.length) throw new Error('ZIP 本地头越界: ' + name);
    const dstart = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    if (dstart + csize > buf.length) throw new Error('ZIP 数据越界: ' + name);
    const raw = buf.subarray(dstart, dstart + csize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`ZIP 压缩方式 ${method} 不支持: ${name}`);
    if (crc32(data) !== crc) throw new Error('ZIP CRC 校验失败: ' + name);
    out.set(name, data);
  }
  return out;
}

/** 只写 STORED 的 ZIP（仅 --selftest 构造坏样本用） */
function writeZipStored(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, data);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(dosTime, 12); cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28); cd.writeUInt32LE(offset, 42);
    centrals.push(cd, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

/* ============================ xlsx（OOXML 手工解析） ============================ */

function unesc(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&amp;/g, '&');
}
function colIndex(ref) {
  const m = /^([A-Z]+)/.exec(ref || '');
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * 读第一个 worksheet，返回二维单元格数组（字符串/数字）。
 * 只支持嘉立创 BOM 总会用到的子集：sharedStrings、inlineStr、数值。
 */
function readXlsxFirstSheet(buf) {
  const z = readZip(buf);
  const pick = (re) => [...z.keys()].filter((k) => re.test(k)).sort((a, b) => {
    const na = +(a.match(/(\d+)\.xml$/) || [, 0])[1];
    const nb = +(b.match(/(\d+)\.xml$/) || [, 0])[1];
    return na - nb;
  })[0];
  const ssRaw = z.get('xl/sharedStrings.xml');
  const shared = [];
  if (ssRaw) {
    const xml = ssRaw.toString('utf8');
    for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const parts = [...si[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1]));
      shared.push(parts.join(''));
    }
  }
  const sheetName = z.has('xl/worksheets/sheet1.xml') ? 'xl/worksheets/sheet1.xml' : pick(/^xl\/worksheets\/sheet\d+\.xml$/);
  if (!sheetName) throw new Error('xlsx 里找不到 worksheet');
  const xml = z.get(sheetName).toString('utf8');
  const rows = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1];
      const t = (attrs.match(/\bt="([^"]+)"/) || [])[1] || '';
      let v;
      if (t === 'inlineStr') {
        v = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join('');
      } else {
        const vm = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        if (!vm) { v = ''; } else if (t === 's') { v = shared[+vm[1]] ?? ''; } else if (t === 'str') { v = unesc(vm[1]); } else { v = vm[1]; }
      }
      const ci = colIndex(ref);
      if (ci >= 0) cells[ci] = v;
    }
    rows.push(cells);
  }
  return rows;
}

/* ============================ 分隔文本（PnP.csv） ============================ */

function decodeText(buf) {
  let enc = 'utf8';
  let text;
  if (buf.length > 1 && buf[0] === 0xff && buf[1] === 0xfe) { enc = 'utf16le'; text = buf.toString('utf16le'); }
  else if (buf.length > 2 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) { enc = 'utf8-bom'; text = buf.toString('utf8'); }
  else if (buf.length > 1 && buf[0] === 0xfe && buf[1] === 0xff) { enc = 'utf16be'; text = buf.subarray(2).swap16().toString('utf16le'); }
  else text = buf.toString('utf8');
  return { enc, text: text.replace(/^\uFEFF/, '') };
}
function splitLine(line, sep) {
  // 支持带引号字段（EasyEDA 会整行加引号）
  if (!line.includes('"')) return line.split(sep).map((s) => s.trim());
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q;
    } else if (ch === sep && !q) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}
function parseTable(buf) {
  const { enc, text } = decodeText(buf);
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) throw new Error('文件为空');
  const first = lines[0];
  const tabs = (first.match(/\t/g) || []).length;
  const commas = (first.match(/,/g) || []).length;
  const sep = tabs > commas ? '\t' : ',';
  const head = splitLine(first, sep);
  const rows = lines.slice(1).map((l) => {
    const cells = splitLine(l, sep);
    const o = {};
    head.forEach((h, i) => { o[h] = cells[i] === undefined ? '' : cells[i]; });
    return o;
  });
  return { enc, sep, head, rows };
}
/** 表头名归一化：去空格/大小写/非字母数字，便于 'Mid X' vs 'MidX' */
const normHead = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
function pickCol(head, cands) {
  const map = new Map(head.map((h, i) => [normHead(h), i]));
  for (const c of cands) {
    const k = normHead(c);
    if (map.has(k)) return head[map.get(k)];
  }
  for (const h of head) { const n = normHead(h); if (cands.some((c) => n.includes(normHead(c)))) return h; }
  return null;
}

/* ============================ Gerber / NC 钻孔 ============================ */

function parseGerber(text) {
  const fsm = text.match(/%FSLAX(\d)(\d)Y(\d)(\d)\*%/) || text.match(/%FSLAX(\d)(\d)Y(\d)(\d)\*%/);
  const dec = fsm ? +fsm[2] : 5;
  const inch = /%MOIN\*%/.test(text);
  const scale = inch ? 25.4 : 1;
  // 先剥掉扩展命令（%FSLAX45Y45*%、%MOMM*%、%ADD..*%）和注释（G04 ...*）。
  // 不剥的话，格式说明符 `%FSLAX45Y45*%` 里的 `X45Y45` 会被当成坐标 (0.00045, 0.00045)，
  // 于是板框 bbox 被钉在原点附近：w/h 变成"绝对坐标"而不是"尺寸"，
  // 任何不包含原点的板子还会被误报"图元越框"。
  // 实测 AI_OLED_底板_5p5g6m 的板框被报成 59.97×67.10mm，真实是 51.84×38.89mm。
  const body = text
    .replace(/%[^*]*\*%/g, ' ')
    .replace(/G04[^*]*\*/g, ' ');
  const coords = [];
  for (const m of body.matchAll(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)/g)) {
    const px = m[1].includes('.') ? parseFloat(m[1]) : parseInt(m[1], 10) / 10 ** dec;
    const py = m[2].includes('.') ? parseFloat(m[2]) : parseInt(m[2], 10) / 10 ** dec;
    coords.push({ x: px * scale, y: py * scale });
  }
  const count = (re) => (text.match(re) || []).length;
  // 供板框闭合判定复用：把 Gerber 原始整数按 FS 声明的隐含小数位换成 mm
  const toMm = (sx, sy) => ({
    x: (sx.includes('.') ? parseFloat(sx) : parseInt(sx, 10) / 10 ** dec) * scale,
    y: (sy.includes('.') ? parseFloat(sy) : parseInt(sy, 10) / 10 ** dec) * scale,
  });
  return {
    d01: count(/D0*1\*/g),
    d02: count(/D0*2\*/g),
    d03: count(/D0*3\*/g),
    regions: count(/G36\*/g),
    coords,
    bytes: text.length,
    fsFound: !!fsm,
    inch,
    dec,
    toMm,
  };
}

function parseDrill(text) {
  const fm = text.match(/METRIC,LZ,(\d+)\.(\d+)/) || text.match(/METRIC,(?:TZ|LZ),(\d+)\.(\d+)/);
  const dec = fm ? +fm[2] : null;
  const inch = /^INCH/m.test(text) || /,INCH/.test(text);
  const scale = inch ? 25.4 : 1;
  // Excellon 坐标换算：带小数点的直接 parseFloat，不带小数点的按 LZ 的 dec 位小数处理。
  // 提到循环外只定义一次：槽（G85）与圆孔走同一条换算，两份实现必然漂移。
  const conv = (s) => (s.includes('.') ? parseFloat(s) : (dec !== null ? parseInt(s, 10) / 10 ** dec : parseFloat(s))) * scale;
  const tools = new Map();
  const marks = [];
  const slots = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    let m = /^T0*(\d+)C([\d.]+)/.exec(line);
    if (m) { tools.set(+m[1], parseFloat(m[2]) * scale); continue; }
    m = /^T0*(\d+)$/.exec(line);
    if (m) { cur = +m[1]; continue; }
    // G85 槽：`XaYbG85XcYd` 是一条从 (a,b) 到 (c,d) 的胶囊槽，直径由当前刀具给。
    // 必须排在圆孔正则**之前**，否则 `^X..Y..` 会把槽的起点吞成「一个圆孔」，终点蒸发。
    //
    // 这里有一条**假设**，写出来是因为它是假设而不是事实：
    //   一条槽 = 一个电镀孔 = 一次钻孔指令 = 一个阻焊开窗。
    // 实测敏感度（2026-11-26T19:41，out/ESP32S3_Wireless_Mic_V4-20261126-185013）：
    //   tht 在「槽算 1 孔」下是 6、「剔掉槽」下是 2、「展开成两端」下是 10。
    //   6 与物理一致：2 个 H1 喇叭插件孔 + 4 条 Type-C 壳体槽 = 6 个电镀开口。
    //   所以不能为了「更精确的形状」去动这个计数口径 —— 那会把 6 变成 2，
    //   凭空造出一个 `drill.tht.mismatch` 假缺陷。
    m = /^X(-?[\d.]+)Y(-?[\d.]+)G85X(-?[\d.]+)Y(-?[\d.]+)/.exec(line);
    if (m) {
      const a = { x: conv(m[1]), y: conv(m[2]) };
      const b = { x: conv(m[3]), y: conv(m[4]) };
      const tool = cur !== null && tools.has(cur) ? tools.get(cur) : null;
      slots.push({ x: a.x, y: a.y, x2: b.x, y2: b.y, len: Math.hypot(b.x - a.x, b.y - a.y), tool: cur, dia: tool });
      // 孔位仍记在起点，且打上 slot/x2/y2 标记：这样 drill.outside 能查远端，
      // 而 drill.duplicate / drill.tht 的读数与改动前逐位相同。
      marks.push({ x: a.x, y: a.y, tool: cur, dia: tool, slot: true, x2: b.x, y2: b.y });
      continue;
    }
    m = /^X(-?[\d.]+)Y(-?[\d.]+)/.exec(line);
    if (m) {
      marks.push({ x: conv(m[1]), y: conv(m[2]), tool: cur, dia: cur !== null && tools.has(cur) ? tools.get(cur) : null });
    }
  }
  return { tools, marks, slots, dec, inch };
}

// 线段 ab 是否触及轴对齐矩形 [x0,x1]×[y0,y1]（含端点在内、含擦边）。
// 用 Liang–Barsky 裁剪，不用「端点在内」近似：一条横穿净空带的长走线，
// 两个端点都在带外，只看端点会判成「带内为空」—— 那是最典型的假通过。
function segHitsRect(a, b, x0, y0, x1, y1) {
  const inA = a.x >= x0 && a.x <= x1 && a.y >= y0 && a.y <= y1;
  if (inA) return true;
  const dx = b.x - a.x, dy = b.y - a.y;
  let t0 = 0, t1 = 1;
  const clip = (p, q) => {         // 约束 p*t <= q
    if (p === 0) return q >= 0;    // 平行于该边界：只要在正侧就整段可行
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  return clip(-dx, a.x - x0) && clip(dx, x1 - a.x) && clip(-dy, a.y - y0) && clip(dy, y1 - a.y) && t0 <= t1;
}

/* ============================ 检查主体 ============================ */

function check(dir, opts) {
  opts = opts || {};
  const blockers = [];
  const warns = [];
  const notes = [];
  const passes = [];
  const B = (id, msg, ev) => blockers.push({ id, level: 'blocker', msg, evidence: ev });
  const W = (id, msg, ev) => warns.push({ id, level: 'warn', msg, evidence: ev });
  const N = (id, msg, ev) => notes.push({ id, level: 'note', msg, evidence: ev });
  const P = (id, msg, ev) => passes.push({ id, level: 'pass', msg, evidence: ev });
  const facts = { dir, files: {}, board: null };

  // ---------- 0. 目录 ----------
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('目录不存在: ' + dir);

  // ---------- 0b. 板类声明（可选文件 board-manifest.json） ----------
  // 先读：后面的判据不看它（判据的严格度不因声明而变），它只在最后对**已有结论**做
  // 「抑制 / 降级 / 矛盾」三种可见化改写。没有这个文件时 source=default、语义与引入前等价。
  const mf = loadBoardManifest(dir);
  if (mf.errors.length) {
    B('manifest.invalid', `board-manifest.json 不合契约（整份声明作废，一切按默认 active 板判）：${mf.errors[0]}`,
      { errors: mf.errors, sha256_12: mf.sha256_12, schema: 'schemas/board-manifest.schema.json' });
  }

  // ---------- 1. 必需文件齐全 + 非空 + magic ----------
  const present = new Map();
  for (const n of REQUIRED) {
    const p = path.join(dir, n);
    if (!fs.existsSync(p)) { B('file.missing', `缺必需文件 ${n}`); continue; }
    const st = fs.statSync(p);
    if (!st.isFile()) { B('file.missing', `${n} 不是文件`); continue; }
    if (st.size === 0) { B('file.empty', `${n} 是 0 字节`); continue; }
    present.set(n, { p, size: st.size, buf: fs.readFileSync(p) });
    facts.files[n] = st.size;
  }
  // TestPoints：流水线实测导出的是 xlsx，fix-artifacts 会改名 → 两种名字都接受
  const tpCsv = path.join(dir, 'TestPoints.csv');
  const tpXlsx = path.join(dir, 'TestPoints.xlsx');
  let tpPath = null;
  let tpIsZip = false;
  if (fs.existsSync(tpXlsx) && fs.statSync(tpXlsx).size > 0) { tpPath = tpXlsx; tpIsZip = true; }
  else if (fs.existsSync(tpCsv) && fs.statSync(tpCsv).size > 0) {
    tpPath = tpCsv;
    const b = fs.readFileSync(tpCsv);
    tpIsZip = b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;
    if (tpIsZip) W('testpoints.format', 'TestPoints.csv 实际是 xlsx（PK 头）：任何 CSV 解析器都会崩，应改名 .xlsx', { magic: '504b' });
  } else B('file.missing', '缺 TestPoints.csv / TestPoints.xlsx（测试点报告）');
  if (tpPath) facts.files[path.basename(tpPath)] = fs.statSync(tpPath).size;

  const magic = (name, want) => {
    const e = present.get(name);
    if (!e) return;
    const b = e.buf;
    let ok;
    if (want === 'zip') ok = b.length > 3 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
    else if (want === 'json') ok = b.length > 1 && (b[0] === 0x7b || (b[0] === 0xef && b[1] === 0xbb));
    else if (want === 'pdf') ok = b.subarray(0, 5).toString('latin1') === '%PDF-';
    if (!ok) B('file.magic', `${name} 文件头不是 ${want}`, { head: hexHead(b) });
  };
  magic('Gerber.zip', 'zip');
  magic('BOM.xlsx', 'zip');
  magic('Netlist.json', 'json');
  magic('Board.pdf', 'pdf');
  {
    const e = present.get('PnP.csv');
    if (e) {
      const isZip = e.buf.length > 3 && e.buf[0] === 0x50 && e.buf[1] === 0x4b;
      if (isZip) B('file.magic', 'PnP.csv 是 xlsx/zip（不是 CSV）', { head: hexHead(e.buf) });
    }
  }
  if (blockers.length === 0) P('files.present', `${REQUIRED.length + 1} 个交付文件齐全且非空`);

  // ---------- 2. _run.json（板框真值） ----------
  let runMeta = null;
  try {
    const p = path.join(dir, '_run.json');
    if (fs.existsSync(p)) {
      runMeta = JSON.parse(fs.readFileSync(p, 'utf8'));
      facts.run = {
        designName: runMeta.designName || null,
        boardWidthMil: runMeta.boardWidthMil || null,
        boardHeightMil: runMeta.boardHeightMil || null,
        generatedAt: runMeta.generatedAt || null,
        ok: runMeta.ok,
      };
    } else W('run.missing', '_run.json 缺失：无法核对"本次实际生效"的板框（自愈会放大板框，设计文件里的原值不可信）');
  } catch (e) { W('run.parse', '_run.json 解析失败: ' + e.message); }

  // ---------- 2b. 把「流水线自述的 DRC」纳入判决（单向）----------
  // 对抗性审查实测（2026-11-27）：三块已被作废的板（含 `drcLeafCount:2` 的
  // ESP32S3_Wireless_Mic_V5-20261126-214236）跑 fabcheck **全是 exit 0 / 0 阻断**。
  // 根因不是判据写错，是它根本没读 DRC。
  //
  // 【方向必须是单向的】这里只用「有叶子」去**加严**：
  //   DRC 报了 N>0 ⇒ 不可下单（它是电气层面的硬事实）；
  //   DRC 报 0 / 缺失 ⇒ **不**据此说通过（不让自述变成保证）。
  // 否则就把独立性破掉了：生产者说什么就是什么。
  {
    const g = (runMeta && runMeta.gates) || null;
    const leaves = g && Number.isFinite(Number(g.drcLeafCount)) ? Number(g.drcLeafCount) : null;
    facts.drcSelfReport = { leaves, passed: g ? g.drcPassed : null };
    // 【读不到也不许沉默】旧产物的 _run.json 里没有 gates 字段。
    // 那时这一维根本没有读数，不能默默当成「没问题」。
    if (runMeta && leaves === null) {
      W('run.drc.missing', '_run.json 里没有 gates.drcLeafCount \u2014\u2014 DRC 这一维没有读数\uff08\u65e7\u4ea7\u7269\u6216\u81ea\u8ff0\u7f3a\u5b57\u6bb5\uff09', { gatesPresent: !!g });
    }
    if (leaves !== null && leaves > 0) {
      B('drc.leaves.open', `流水线自述的 DRC 还有 ${leaves} 条叶子未消 `
        + `—— 产物即使格式完好也不能下单（电气层面的硬事实）`,
        { drcLeafCount: leaves, drcPassed: g.drcPassed });
    }
  }

  // 【常驻声明：本闸门不查什么】——「PASS」不能被读成「没有短路」。
  // 实测：审查者拿三块已作废的板跑 fabcheck，全部 exit 0 / 0 阻断；
  // 而那些板的短路/间距问题是 **EDA 自己的 DRC** 查出来的。
  // 所以这里把分工写死，不让读者对这份文件的结论做超出它范围的推断。
  N('scope.electrical', '本闸门**不查**电气间距 / 短路 / 网表连通性 —— '
    + '那三件由 EDA 的 DRC 与独立复核 scripts/verify-drc.js 负责。'
    + '本文件的 PASS 只表示「产物本身可制造」；'
    + '若需下单，请同时看 DRC 与独立复核的结论');

  // ---------- 3. Gerber：层、铜、阻焊、丝印、板框、超框 ----------
  const layers = new Map();   // ext -> parsed
  let board = null;           // GKO bbox (mm)
  if (present.has('Gerber.zip')) {
    let z = null;
    try { z = readZip(present.get('Gerber.zip').buf); }
    catch (e) { B('gerber.zip.invalid', 'Gerber.zip 解不开: ' + e.message); }
    if (z) {
      if (!z.size) B('gerber.zip.invalid', 'Gerber.zip 里没有任何文件');
      const byExt = new Map();
      for (const [name, data] of z) {
        const ext = (name.match(/\.([A-Za-z0-9]{3})$/) || [, ''])[1].toUpperCase();
        if (GERBER_REQUIRED.includes(ext)) byExt.set(ext, { name, data });
      }
      facts.gerberFiles = [...z.keys()].sort();
      for (const ext of GERBER_REQUIRED) {
        if (!byExt.has(ext)) { B('gerber.layer.missing', `Gerber 缺 ${ext} 层`); continue; }
        layers.set(ext, parseGerber(byExt.get(ext).data.toString('utf8')));
      }
      // 板框先解析：其它所有层的超框判定都依赖它
      if (layers.has('GKO')) {
        const g = layers.get('GKO');
        const xs = g.coords.map((c) => c.x);
        const ys = g.coords.map((c) => c.y);
        if (!xs.length) B('gerber.outline.empty', 'GKO 板框层没有任何坐标');
        else {
          board = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
          board.w = board.maxX - board.minX;
          board.h = board.maxY - board.minY;
          facts.board = { minX: r3(board.minX), maxX: r3(board.maxX), minY: r3(board.minY), maxY: r3(board.maxY), w: r3(board.w), h: r3(board.h), src: 'GKO' };
        }
        if (g.d01 + g.d03 < 3) B('gerber.outline.d01', `板框 GKO 只有 ${g.d01} 段 D01，板框未成形`, { d01: g.d01 });
        else {
          // 闭合：**逐轮廓**判定。旧实现（取全文件第一个 D02 起点比全文件最后一个 D01
          // 终点）只在 GKO 恰好只有一个轮廓时成立，而这个前提是错的：GKO 是
          // BoardOutlineLayer，同一个文件里同时承载 BoardOutline 与 BoardCutout
          // （见 Gerber 文件头 `G04 Object Configs:` 一行自己列了 BoardCutout）。
          // 带槽孔的板子必然有 >=2 个轮廓，于是旧实现拿**外框的起点**去比**槽的终点**。
          // 实测 ESP32S3_Wireless_Mic_V3-20261126-175901 报「差 89.6047mm」，而它 GKO 里
          // 两个轮廓各自闭合、缺口都是 0.000000mm —— 那唯一的阻断项是量具自己的缺陷。
          // 全语料复核（2026-11-26，70 个 Gerber.zip / 78 个轮廓）：旧实现判未闭合 8 个，
          // 逐轮廓判 0 个，真阳性 0 个。这 8 个全是「矩形 + 一个 stadium 槽」。
          // 注意不是把容差放宽：是旧实现**原理上没有**正确能力。
          const line = byExt.get('GKO').data.toString('utf8')
            // 先剥掉参数块与注释，否则 `%FSLAX45Y45*%` 里的 `X45Y45` 会被当成坐标。
            .replace(/%[^*]*\*%/g, ' ')
            .replace(/G04[^*]*\*/g, ' ');
          // `[^XD]*?` 负责吸收圆弧（G02/G03）夹带的 I/J 参数：一次带圆弧的画线长成
          // `G02X..Y..I..J..D01*`，只写 `X..Y..D01` 会把槽轮廓的封闭段整段漏掉，
          // 那样算出来的「闭合」是假的。排除 X 和 D 是为了不跨越到下一条命令。
          const contours = [];
          let cur = null;
          for (const m of line.matchAll(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)[^XD]*?D0?([123])\*/g)) {
            const pt = g.toMm(m[1], m[2]);
            const d = m[3];
            if (d === '2') {
              if (cur) contours.push(cur);
              cur = { start: pt, last: pt, draws: 0 };
            } else if (d === '3') {
              // 区域填充的闪光点不是轮廓线：它只定位，不画线
              if (!cur) cur = { start: pt, last: pt, draws: 0 };
            } else if (cur) {
              cur.last = pt;
              cur.draws += 1;
            }
          }
          if (cur) contours.push(cur);
          // **必须滤掉 0 画线的空轮廓**。文件末尾那条 `X..Y..D02*` 会留下一个
          // start===last 的空轮廓，缺口恒为 0；若把它算进分母，「末段 D01 改成 D02」
          // 这类真断口会被这个空轮廓静默放行 —— 那正是 test/mutants 里
          // gerber.outline.closed 的突变形状，等于把闸门自己弄瞎。
          const drawn = contours.filter((c) => c.draws > 0);
          if (!drawn.length) B('gerber.outline.closed', '板框找不到任何画线段（D02 起点 + D01 终点），无法确认闭合');
          else {
            const measured = drawn.map((c) => ({ c, gap: Math.hypot(c.start.x - c.last.x, c.start.y - c.last.y) }));
            const unclosed = measured.filter((x) => x.gap > EPS_MM);
            const worst = measured.reduce((a, b) => (b.gap > a.gap ? b : a));
            if (unclosed.length) {
              B('gerber.outline.closed', `板框有轮廓未闭合：${unclosed.length}/${drawn.length} 个轮廓，最大缺口 ${worst.gap.toFixed(4)}mm`, {
                contours: drawn.length,
                unclosed: unclosed.length,
                gap: r3(worst.gap),
                from: [r3(worst.c.start.x), r3(worst.c.start.y)],
                to: [r3(worst.c.last.x), r3(worst.c.last.y)],
              });
            } else {
              P('gerber.outline', `GKO 闭合，${drawn.length} 个轮廓（${g.d01} 段 D01），尺寸 ${board ? board.w.toFixed(2) : '?'}×${board ? board.h.toFixed(2) : '?'}mm`);
            }
          }
        }
        // 与 _run.json 实际板框对齐（±0.1mm）
        if (board && runMeta && runMeta.boardWidthMil && runMeta.boardHeightMil) {
          const bw = runMeta.boardWidthMil * 0.0254;
          const bh = runMeta.boardHeightMil * 0.0254;
          const dw = Math.abs(board.w - bw);
          const dh = Math.abs(board.h - bh);
          // 不一致只报 WARN，不报 blocker。
          // 理由：PCB 厂按 **Gerber** 生产，不按 `_run.json`。板框比声明大或小都仍然能做；
          // 真正致命的是"图元落在板框外会被裁掉"，那是 gerber.coord.outside，另一处独立检查。
          // 实测（106 个目录）：`outlineFit.fits=false`（器件装不下、板框被强行撑大）的目录里
          // Gerber 总比 `_run.json` 大 —— 那是声明没有回写，属记录缺陷。
          // 把它判成"不能下单"会让每一块被撑过板框的板子都被误判，而它们其实是能做的。
          if (dw > 0.1 || dh > 0.1) {
            W('gerber.outline.size', `板框 ${board.w.toFixed(2)}×${board.h.toFixed(2)}mm ≠ _run.json ${bw.toFixed(2)}×${bh.toFixed(2)}mm（声明与 Gerber 不一致；按 Gerber 生产，可能是 _run.json 陈旧）`, { dw: r3(dw), dh: r3(dh) });
          } else P('gerber.outline.size', `板框尺寸与 _run.json 一致（${bw.toFixed(2)}×${bh.toFixed(2)}mm）`);
        }
      }
      // 铜/阻焊/钢网：非空 + 超框
      for (const ext of COPPER_LAYERS.concat(SILK_LAYERS)) {
        const g = layers.get(ext);
        if (!g) continue;
        const n = g.d01 + g.d03 + g.regions;
        facts.layers = facts.layers || {};
        facts.layers[ext] = { d01: g.d01, d02: g.d02, d03: g.d03, regions: g.regions, elems: n, bytes: g.bytes };
        if (n === 0) {
          const silk = SILK_LAYERS.includes(ext);
          N('gerber.layer.empty', `${ext} 是 0 图元层（只有文件头，${g.bytes} 字节）`, { d01: 0, d03: 0 });
        }
        if (board && g.coords.length) {
          const out = g.coords.filter((c) => c.x < board.minX - EPS_MM || c.x > board.maxX + EPS_MM || c.y < board.minY - EPS_MM || c.y > board.maxY + EPS_MM);
          if (out.length) {
            const ev = { count: out.length, example: out.slice(0, 3).map((c) => [r3(c.x), r3(c.y)]) };
            if (COPPER_LAYERS.includes(ext)) B('gerber.coord.outside', `${ext} 有 ${out.length} 个图元落在板框外（板子做不出来/会被裁掉）`, ev);
            else W('gerber.coord.outside.silk', `${ext} 有 ${out.length} 个图元超出板框（丝印会被裁，可接受）`, ev);
          }
        }
      }
      // ---------- 3b. 天线净空带：在**最终铜层**上实测，不信设计意图 ----------
      // 设计 JSON 的 `_antennaKeepout` 只说明「打算让哪里干净」。真正决定能不能下单的
      // 是成品 Gerber 里带内有没有铜 —— 这两件事在别处真的分过家：自动布线器/铺铜
      // 都没有 keepout 概念，建了禁布区而铜照穿是完全可能的。
      // 所以这里量的是成品，不是意图。
      let kd = null;
      try {
        const sp = path.join(dir, '_design.snapshot.json');
        if (fs.existsSync(sp)) {
          const snap = JSON.parse(fs.readFileSync(sp, 'utf8'));
          if (snap && snap._antennaKeepout) kd = snap._antennaKeepout;
        }
      } catch (e) { N('antenna.snapshot.parse', '_design.snapshot.json 解析失败，无法核对天线净空: ' + e.message); }

      if (kd) {
        const MIL = 0.0254;
        const kx0 = Number(kd.x0) * MIL, kx1 = Number(kd.x1) * MIL;
        const ky0 = Number(kd.y0) * MIL, ky1 = Number(kd.y1) * MIL;
        // 倒置/非数的盒子会让「带内 0 个」恒真 —— 那是假通过，必须判红。
        const boxOk = [kx0, kx1, ky0, ky1].every(Number.isFinite) && kx1 > kx0 && ky1 > ky0;
        if (!boxOk) {
          B('antenna.keepout.box', `_antennaKeepout 盒子无效（x0=${kd.x0} x1=${kd.x1} y0=${kd.y0} y1=${kd.y1}）：倒置或非数的盒子会让任何「带内为空」的结论恒真`, { box: kd });
        } else if (!byExt.has('GTL')) {
          N('antenna.keepout.unmeasured', '没有 GTL 层，天线净空无法在天线所在层上验证 —— 未检查，不算通过');
        } else {
          // 取线段（D01）与闪点（D03）。区域填充 G36/G37 的轮廓同样是 D01，
          // 落进带内也照样算侵入 —— 对禁布区而言这是正确的保守方向。
          const segsOf = (ext) => {
            const raw = byExt.get(ext), g = layers.get(ext);
            if (!raw || !g) return null;
            const body = raw.data.toString('utf8').replace(/%[^*]*\*%/g, ' ').replace(/G04[^*]*\*/g, ' ');
            const segs = [], flash = [];
            let last = null;
            for (const m of body.matchAll(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)[^XD]*?D0?([123])\*/g)) {
              const pt = g.toMm(m[1], m[2]);
              const d = m[3];
              if (d === '1') { if (last) segs.push([last, pt]); last = pt; }
              else { if (d === '3') flash.push(pt); last = pt; }
            }
            return { segs, flash };
          };
          const report = [];
          let totalSegs = 0, totalFlash = 0, copperBad = 0, silkBad = 0;
          const examples = [];
          for (const ext of [...layers.keys()]) {
            const isCopper = ext === 'GTL' || ext === 'GBL' || /^G\d+$/.test(ext);
            const isSilk = SILK_LAYERS.includes(ext);
            if (!isCopper && !isSilk) continue;
            const r = segsOf(ext);
            if (!r) continue;
            const hitSegs = r.segs.filter(([a, b]) => segHitsRect(a, b, kx0, ky0, kx1, ky1));
            const hitFlash = r.flash.filter((p) => p.x >= kx0 && p.x <= kx1 && p.y >= ky0 && p.y <= ky1);
            if (isCopper) { totalSegs += r.segs.length; totalFlash += r.flash.length; }
            const buts = [];
            if (isCopper) { buts.push(`走线/轮廓 ${hitSegs.length}/${r.segs.length}`, `焊盘闪 ${hitFlash.length}/${r.flash.length}`); }
            else buts.push(`线段 ${hitSegs.length}/${r.segs.length}`);
            report.push({ layer: ext, copper: isCopper, segHits: hitSegs.length, segs: r.segs.length, flashHits: hitFlash.length, flash: r.flash.length });
            const nHit = (isCopper ? hitSegs.length + hitFlash.length : hitSegs.length);
            if (nHit) {
              if (isCopper) copperBad += nHit; else silkBad += nHit;
              for (const [a, b] of hitSegs.slice(0, 3)) examples.push({ layer: ext, from: [r3(a.x), r3(a.y)], to: [r3(b.x), r3(b.y)] });
              for (const p of hitFlash.slice(0, 3)) examples.push({ layer: ext, flash: [r3(p.x), r3(p.y)] });
            }
          }
          const boxMm = { x0: r3(kx0), x1: r3(kx1), y0: r3(ky0), y1: r3(ky1) };
          facts.antennaKeepout = { boxMm, layers: report, copperHits: copperBad, silkHits: silkBad };
          if (!totalSegs) B('antenna.keepout.unmeasured', '铜层里找不到任何 D01 线段，无法测量净空带 —— 未检查，不算通过', { layers: report.length });
          else if (copperBad) {
            B('antenna.keepout.copper', `天线净空带内有 ${copperBad} 个铜图元（走线/铺铜/焊盘）：天线被铜遮挡，实测效率会掉`, {
              boxMm, hits: copperBad, examples: examples.slice(0, 6), layers: report,
            });
          } else {
            P('antenna.keepout', `天线净空带（${boxMm.x0}..${boxMm.x1} × ${boxMm.y0}..${boxMm.y1} mm）在 ${report.filter((x) => x.copper).length} 个铜层上均无走线/铺铜/焊盘：${totalSegs} 段 D01 + ${totalFlash} 个闪点全部在带外`, { boxMm, layers: report });
          }
          if (silkBad) N('antenna.keepout.silk', `天线净空带内有 ${silkBad} 个丝印图元（油墨，非铜，不构成电气遮挡；禁布区规则类型里没有丝印档位）`, { silkHits: silkBad, layers: report.filter((x) => !x.copper) });
        }
      }

      // 铜层必须有内容
      const gtl = layers.get('GTL');
      const gbl = layers.get('GBL');
      if (gtl && gtl.d01 + gtl.d03 === 0) B('gerber.copper.empty', 'GTL 顶层铜 0 图元：板上没有铜');
      else if (gtl && gtl.d01 === 0) B('gerber.traces.empty', `GTL 有 ${gtl.d03} 个焊盘闪但没有一条 D01 走线：未布线`, { d01: 0, d03: gtl.d03 });
      if (gbl && gbl.d01 + gbl.d03 === 0) N('gerber.bottom.empty', 'GBL 底层无铜（单面板布局，属正常）');
      if (gtl && gbl && (gtl.d01 + gtl.d03 + gbl.d01 + gbl.d03) < 40) {
        B('gerber.copper.thin', `总铜图元 ${gtl.d01 + gtl.d03 + gbl.d01 + gbl.d03} < 40，疑似零铜`);
      } else if (gtl) P('gerber.copper', `GTL ${gtl.d01} 线/${gtl.d03} 焊盘, GBL ${gbl ? gbl.d01 : '-'} 线/${gbl ? gbl.d03 : '-'} 焊盘`);
    }
  }

  // ---------- 4. NC 钻孔：孔径种类 / 每类孔数 / 重复孔位 ----------
  let drillInfo = null;
  if (present.has('Gerber.zip')) {
    try {
      const z = readZip(present.get('Gerber.zip').buf);
      // 钻孔文件识别：`.TXT` 这一支曾经把厂商说明 `PCB下单必读.txt` 当成钻带，
      // 它当然解析出 0 个孔 → 触发 drill.empty 阻断。
      // 结果把「这块板没有钻孔文件」（本该是 note，无过孔/无插件孔属正常）
      // 误报成「有 1 个钻孔文件但里面一个孔都没有」—— 消息本身就是错的。
      // 实测 5 个目录因此被判不能下单，其中 3 个自述 ok=true。
      const isDrillName = (n) => /\.(DRL|NC|DRR)$/i.test(n)
        || (/\.TXT$/i.test(n) && !/必读|readme|说明/i.test(n) && /drill|pth|npth|via|hole/i.test(n));
      const drillFiles = [...z.keys()].filter(isDrillName);
      const nonDrill = [...z.keys()].filter((n) => !isDrillName(n));
      if (nonDrill.some((n) => /必读|readme/i.test(n))) notes.push({ id: 'gerber.extra', level: 'note', msg: `Gerber.zip 里附带厂商说明文件: ${nonDrill.filter((n) => /必读|readme/i.test(n)).join(',')}` });
      if (!drillFiles.length) {
        N('drill.none', 'Gerber.zip 里没有 NC 钻孔文件（无过孔/无插件孔的单面板属正常）');
      } else {
        const files = [];
        const all = [];
        for (const n of drillFiles) {
          const d = parseDrill(z.get(n).toString('utf8'));
          const kind = /NPTH/i.test(n) ? 'NPTH' : /Via/i.test(n) ? 'VIA' : /PTH/i.test(n) ? 'PTH' : 'UNKNOWN';
          files.push({ name: n, kind, tools: [...d.tools.entries()], marks: d.marks, slots: d.slots || [] });
          for (const m of d.marks) all.push({ ...m, file: n, kind });
        }
        const byDia = new Map();
        for (const m of all) {
          const k = m.dia === null ? 'null' : m.dia.toFixed(5);
          byDia.set(k, (byDia.get(k) || 0) + 1);
        }
        const uniq = new Map();
        const dups = [];
        for (const m of all) {
          const k = `${m.x.toFixed(5)},${m.y.toFixed(5)},${m.dia === null ? 'null' : m.dia.toFixed(5)}`;
          if (uniq.has(k)) dups.push({ at: [r3(m.x), r3(m.y)], dia: m.dia, firstFile: uniq.get(k).file, dupFile: m.file });
          else uniq.set(k, m);
        }
        const noTool = all.filter((m) => m.dia === null);
        drillInfo = {
          files: files.map((f) => ({ name: f.name, kind: f.kind, holes: f.marks.length, tools: f.tools })),
          declared: all.length,
          unique: uniq.size,
          byDia: [...byDia.entries()].sort((a, b) => +a[0] - +b[0]).map(([dia, n]) => ({ dia: dia === 'null' ? null : +dia, holes: n })),
          duplicateHoles: dups.length,
          // 槽单独记账：以前这些信息在 parse 阶段就被吞掉了，输出里完全看不出来
          slots: files.flatMap((f) => (f.slots || []).map((s) => ({ ...s, file: f.name }))),
          slotCount: files.reduce((a, f) => a + (f.slots || []).length, 0),
        };
        facts.drill = drillInfo;
        if (!all.length) B('drill.empty', `有 ${drillFiles.length} 个钻孔文件但里面一个孔都没有`);
        if (noTool.length) B('drill.tool.missing', `${noTool.length} 个孔坐标没有有效刀具（T 定义缺失/未选择刀具），孔会打不出来`, { example: noTool.slice(0, 3).map((m) => [r3(m.x), r3(m.y)]) });
        if (board) {
          // 槽有两个端点：以前只看起点，一条远端伸出板外的槽会被判成「在板内」。
          const off = (m) => m.x < board.minX - EPS_MM || m.x > board.maxX + EPS_MM || m.y < board.minY - EPS_MM || m.y > board.maxY + EPS_MM;
          const out = all.filter((m) => off(m) || (m.slot && off({ x: m.x2, y: m.y2 })));
          if (out.length) B('drill.outside', `${out.length} 个孔落在板框外（槽按两个端点判）`, { example: out.slice(0, 3).map((m) => (m.slot ? [[r3(m.x), r3(m.y)], [r3(m.x2), r3(m.y2)]] : [r3(m.x), r3(m.y)])) });
        }
        if (dups.length) {
          W('drill.duplicate', `同一孔位被登记了 ${dups.length} 次（声明 ${all.length} 孔 / 唯一 ${uniq.size} 孔）：嘉立创 CAM 通常自动去重，但孔数计费翻倍，且不去重的厂会二次钻孔`,
            { pairs: dups.slice(0, 5).map((d) => ({ at: d.at, dia: d.dia, files: [d.firstFile, d.dupFile] })) });
        } else {
          P('drill.unique', `钻孔无重复：${uniq.size} 孔 / ${byDia.size} 种孔径`);
        }
        // 「一条槽 = 一个电镀孔」是**假设**，不是事实。它是隐形的，就会有人
        // 为了「形状更准」把它改成 2 或 10 —— 实测那样做会让 tht 从 6 变 2，
        // 凭空造出假缺陷。所以每次跑到这里都要把它和槽长一起打出来。
        if (drillInfo.slotCount) {
          const lens = drillInfo.slots.map((s) => s.len.toFixed(2) + 'mm').join(',');
          N('drill.slots', `${drillInfo.slotCount} 条 G85 胶囊槽按 1 个电镀孔计（口径见 parseDrill 注释）；槽长 ${lens}`);
        }
        // 插件孔数（PTH 去 Via）应等于 GBS 底层开窗闪数
        const gbs = layers.get('GBS');
        const pth = files.filter((f) => f.kind === 'PTH');
        const via = files.filter((f) => f.kind === 'VIA');
        if (pth.length && gbs) {
          const key = (m) => `${m.x.toFixed(5)},${m.y.toFixed(5)}`;
          const pset = new Set(pth.flatMap((f) => f.marks.map(key)));
          for (const f of via) for (const m of f.marks) pset.delete(key(m));
          const tht = pset.size;
          if (tht !== gbs.d03) {
            W('drill.tht.mismatch', `插件焊盘孔 ${tht} 个，但 GBS 底层阻焊开窗闪只有 ${gbs.d03} 个（不一致：可能少开窗或孔被并档）`, { thtHoles: tht, gbsFlashes: gbs.d03 });
          } else if (tht) P('drill.tht', `插件孔 ${tht} = GBS 开窗 ${gbs.d03}，两层自洽`);
        }
      }
    } catch (e) { B('drill.parse', '钻孔解析失败: ' + e.message); }
  }

  // ---------- 5. 阻焊 / 丝印 语义化判定 ----------
  const pnpLater = { rows: [] };
  // 先记下 GTS/GBS/GTO/GBO 图元数，等 PnP 读完再判"底层该不该有内容"
  const layerCount = (ext) => {
    const g = layers.get(ext);
    return g ? g.d01 + g.d03 + g.regions : null;
  };

  // ---------- 6. BOM.xlsx（手工 OOXML） ----------
  let bom = null;
  if (present.has('BOM.xlsx')) {
    try {
      const rows = readXlsxFirstSheet(present.get('BOM.xlsx').buf);
      let hi = -1;
      let hdr = null;
      for (let i = 0; i < rows.length; i++) {
        const idx = (rows[i] || []).findIndex((c) => String(c == null ? '' : c).trim().toLowerCase() === 'designator');
        if (idx >= 0) { hi = i; hdr = rows[i].map((c) => String(c == null ? '' : c).trim()); break; }
      }
      if (hi < 0) B('bom.parse', 'BOM.xlsx 找不到 Designator 表头（不是嘉立创 BOM 模板）');
      else {
        const ix = (name) => hdr.findIndex((h) => h.toLowerCase() === name.toLowerCase());
        const di = ix('Designator');
        const qi = ix('Quantity');
        const si = ix('Supplier Part');
        const vi = ix('Value');
        const ci = ix('Comment');
        const mi = ix('Manufacturer Part');
        const items = [];
        for (const r of rows.slice(hi + 1)) {
          const desRaw = r && r[di] !== undefined ? String(r[di]).trim() : '';
          if (!desRaw) continue;
          const designators = desRaw.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
          const q = qi >= 0 && r[qi] !== undefined ? Number(String(r[qi]).trim()) : null;
          items.push({
            designators,
            qty: Number.isFinite(q) ? q : null,
            lcsc: si >= 0 && r[si] !== undefined ? String(r[si]).trim() : '',
            value: vi >= 0 && r[vi] !== undefined ? String(r[vi]).trim() : '',
            comment: ci >= 0 && r[ci] !== undefined ? String(r[ci]).trim() : '',
            mpn: mi >= 0 && r[mi] !== undefined ? String(r[mi]).trim() : '',
          });
        }
        const allDes = items.flatMap((it) => it.designators);
        const set = new Set(allDes);
        const qtySum = items.reduce((s, it) => s + (it.qty || 0), 0);
        bom = { items, designators: set, designatorList: allDes, qtySum, rows: items.length };
        facts.bom = { rows: items.length, designators: allDes.length, qtySum, lcscMissing: items.filter((it) => !it.lcsc).length };
        if (!allDes.length) B('bom.empty', 'BOM 没有任何位号');
        if (new Set(allDes).size !== allDes.length) {
          const dup = allDes.filter((d, i) => allDes.indexOf(d) !== i);
          B('bom.duplicate', `BOM 位号重复: ${[...new Set(dup)].join(',')}`);
        }
        if (qtySum && qtySum !== allDes.length) W('bom.qty', `BOM Quantity 求和 ${qtySum} ≠ 位号个数 ${allDes.length}（数量与位号自相矛盾）`);
        const noLcsc = items.filter((it) => !it.lcsc);
        if (noLcsc.length) W('bom.lcsc', `${noLcsc.length} 行没有 LCSC 编号，无法备料: ${noLcsc.map((it) => it.designators.join(',')).join(' / ')}`);
        else P('bom.lcsc', `BOM ${items.length} 行全部带 LCSC 编号`);
        // 值 ↔ 物料型号（FAB-AUDIT §3 P1：标 4.7k 却发 1k 的 0402WGF1001TCE = 会错件）
        const mism = [];
        for (const it of items) {
          const v = parsePassiveValue(it.value || it.comment);
          const m = parseMpnCode(it.mpn);
          if (!v || !m || v.kind !== m.kind) continue;
          if (Math.abs(v.v - m.v) / Math.max(m.v, 1e-12) > 0.02) {
            mism.push({ des: it.designators.join(','), value: it.value || it.comment, mpn: it.mpn, lcsc: it.lcsc, parsedValue: v.v, parsedMpn: m.v, unit: v.kind });
          }
        }
        facts.bomValueCheck = { checked: items.length, mismatches: mism.length };
        if (mism.length) {
          W('bom.value.mismatch', `${mism.length} 行"标注值"与"物料型号"不符：实发件会让电路参数偏离（例：${mism[0].des} 标 ${mism[0].value}，${mism[0].mpn} 实为 ${fmtSI(mism[0].parsedMpn, mism[0].unit)}）`, { rows: mism.slice(0, 6) });
        } else {
          const n = items.filter((it) => parsePassiveValue(it.value || it.comment) && parseMpnCode(it.mpn)).length;
          P('bom.value', n ? `阻容标注值与物料编码一致（核对 ${n} 行）` : '无可核对的阻容标注值');
        }
      }
    } catch (e) { B('bom.parse', 'BOM.xlsx 解析失败: ' + e.message); }
  }

  // ---------- 7. PnP.csv ----------
  let pnp = null;
  if (present.has('PnP.csv')) {
    try {
      const t = parseTable(present.get('PnP.csv').buf);
      const cDes = pickCol(t.head, ['Designator', 'RefDes', 'Ref']);
      const cX = pickCol(t.head, ['Mid X', 'Ref X', 'CenterX', 'PosX', 'X']);
      const cY = pickCol(t.head, ['Mid Y', 'Ref Y', 'CenterY', 'PosY', 'Y']);
      const cLayer = pickCol(t.head, ['Layer', 'Side']);
      if (!cDes || !cX || !cY) {
        B('pnp.header', `PnP 表头缺列（Designator/Mid X/Mid Y），实际表头: ${t.head.join(' | ')}`);
      } else {
        const numUnit = (s) => {
          const v = String(s == null ? '' : s).trim().replace(/"/g, '');
          const m = /^(-?[\d.]+)\s*(mm|mil|in)?$/i.exec(v);
          if (!m) return { v: NaN, unit: null };
          return { v: parseFloat(m[1]), unit: (m[2] || '').toLowerCase() || null };
        };
        const rows = t.rows.map((r) => {
          const x = numUnit(r[cX]);
          const y = numUnit(r[cY]);
          return { des: String(r[cDes] || '').trim(), x: x.v, y: y.v, xUnit: x.unit, yUnit: y.unit, layer: cLayer ? String(r[cLayer] || '').trim() : '', raw: r };
        }).filter((r) => r.des);
        // 单位判定：显式后缀最权威；否则默认 mm（导出头写死 Dimensions in millimeters）。
        // 只有当 mm 完全落不进板框、而 mil 能落进、且数值全是整数（mil 导出习惯）时才改判 mil。
        const units = [...new Set(rows.flatMap((r) => [r.xUnit, r.yUnit]).filter(Boolean))];
        let unit = units.length === 1 ? units[0] : null;
        let unitSrc = units.length === 1 ? 'suffix' : null;
        if (!unit) {
          const allInt = rows.every((r) => Number.isInteger(r.x) && Number.isInteger(r.y));
          const fitsAt = (mult) => board && rows.every((r) => {
            const x = r.x * mult;
            const y = r.y * mult;
            return x >= board.minX - 0.5 && x <= board.maxX + 0.5 && y >= board.minY - 0.5 && y <= board.maxY + 0.5;
          });
          if (fitsAt(1)) { unit = 'mm'; unitSrc = 'fit-mm'; }
          else if (allInt && fitsAt(0.0254)) { unit = 'mil'; unitSrc = 'fit-mil'; }
          else { unit = 'mm'; unitSrc = 'default'; }
        }
        const mult = unit === 'mil' ? 0.0254 : unit === 'in' ? 25.4 : 1;
        const pts = rows.map((r) => ({ des: r.des, x: r.x * mult, y: r.y * mult, layer: r.layer }));
        pnp = { rows: pts, sep: t.sep, enc: t.enc, head: t.head, unit, unitSrc };
        facts.pnp = { rows: pts.length, unit, unitSrc, sep: t.sep === '\t' ? 'tab' : 'comma', encoding: t.enc, designators: pts.map((p) => p.des) };
        if (t.sep === '\t') W('pnp.sep', 'PnP.csv 是 TAB 分隔（贴片机按逗号解析会只读到 1 列）');
        if (t.enc === 'utf16le' || t.enc === 'utf16be') W('pnp.encoding', `PnP.csv 是 ${t.enc} 编码（ERP/贴片机普遍只吃 UTF-8）`);
        if (unitSrc !== 'suffix') N('pnp.unit', `PnP 坐标没写单位，按板框拟合判定为 ${unit}（${unitSrc}）`);
        const nan = pts.filter((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y));
        if (nan.length) B('pnp.nan', `${nan.length} 行坐标不是数字: ${nan.slice(0, 3).map((p) => p.des).join(',')}`);
        if (board) {
          const out = pts.filter((p) => Number.isFinite(p.x) && (p.x < board.minX - 0.5 || p.x > board.maxX + 0.5 || p.y < board.minY - 0.5 || p.y > board.maxY + 0.5));
          if (out.length) B('pnp.outside', `${out.length} 个器件中心在板框外（贴不上/板子装不下）`, { parts: out.slice(0, 5).map((p) => ({ des: p.des, at: [r3(p.x), r3(p.y)] })), board: facts.board });
          else P('pnp.inside', `${pts.length} 个器件中心全部落在板框内`);
        }
        const seen = new Map();
        const overlap = [];
        for (const p of pts) {
          const k = p.x.toFixed(3) + ',' + p.y.toFixed(3);
          if (seen.has(k) && seen.get(k) !== p.des) overlap.push([seen.get(k), p.des]);
          else seen.set(k, p.des);
        }
        if (overlap.length) B('pnp.overlap', `${overlap.length} 对器件坐标完全重合（必然贴不了）`, { pairs: overlap.slice(0, 5) });
      }
    } catch (e) { B('pnp.parse', 'PnP.csv 解析失败: ' + e.message); }
  }

  // ---------- 8. BOM 位号集合 ⇄ PnP 位号集合（互等） ----------
  const nlDes = (() => {
    // 【已修的 bug】这里原先是 `JSON.parse(present.get('Netlist.json') && …toString())`：
    // 文件缺失时 `&&` 短路成 `undefined`，于是「缺文件」被报成
    // `netlist.parse「Netlist.json 解析失败: "undefined" is not valid JSON」`。
    // 缺文件已经由 file.missing 报过一次；再把它说成「有但坏了」，
    // 会把人的注意力引去查导出流程，而不是查这块板到底缺什么（实测踩在 pcb-art 的装饰板上）。
    const entry = present.get('Netlist.json');
    if (!entry) {
      facts.netlist = { components: null, designators: null, present: false };
      return null;
    }
    try {
      const j = JSON.parse(entry.buf.toString('utf8'));
      const comps = j.components || {};
      const list = Object.values(comps).map((c) => String((c.props || {}).Designator || '').trim()).filter(Boolean);
      facts.netlist = { components: Object.keys(comps).length, designators: list.length, present: true };
      return new Set(list);
    } catch (e) { B('netlist.parse', 'Netlist.json 解析失败: ' + e.message); return null; }
  })();
  if (bom && pnp) {
    const pset = new Set(pnp.rows.map((r) => r.des));
    const missingInPnp = [...bom.designators].filter((d) => !pset.has(d));
    const missingInBom = [...pset].filter((d) => !bom.designators.has(d));
    facts.bomVsPnp = { bom: bom.designators.size, pnp: pset.size, missingInPnp, missingInBom };
    if (missingInPnp.length) B('bom.pnp.missing', `BOM 有但 PnP 没有 ${missingInPnp.length} 个位号（这些器件不会贴片）: ${missingInPnp.slice(0, 8).join(',')}`);
    if (missingInBom.length) B('pnp.bom.missing', `PnP 有但 BOM 没有 ${missingInBom.length} 个位号（没料可贴/无法备料）: ${missingInBom.slice(0, 8).join(',')}`);
    if (!missingInPnp.length && !missingInBom.length) P('bom.pnp', `BOM 与 PnP 位号集合互等（各 ${pset.size} 个）`);
  }
  if (bom && nlDes) {
    const onlyBom = [...bom.designators].filter((d) => !nlDes.has(d));
    const onlyNl = [...nlDes].filter((d) => !bom.designators.has(d));
    if (onlyBom.length || onlyNl.length) {
      W('bom.netlist', `BOM 与 Netlist 位号不一致（BOM独有 ${onlyBom.length}，Netlist独有 ${onlyNl.length}）`, { onlyBom: onlyBom.slice(0, 8), onlyNl: onlyNl.slice(0, 8) });
    }
  }

  // ---------- 9. 阻焊/丝印"空层"语义判定（依赖 PnP 的层面信息） ----------
  {
    const bottomParts = pnp ? pnp.rows.filter((r) => /^b|bottom|^2$/i.test(String(r.layer || '').trim())) : [];
    const gts = layerCount('GTS');
    const gbs = layerCount('GBS');
    const gto = layerCount('GTO');
    const gbo = layerCount('GBO');
    facts.maskSilk = { GTS: gts, GBS: gbs, GTO: gto, GBO: gbo, bottomParts: bottomParts.length };
    if (gts === 0) B('gerber.mask.top.empty', 'GTS 顶层阻焊 0 图元：所有焊盘都会被盖油，焊不上');
    else P('gerber.mask.top', `GTS 顶层阻焊 ${gts} 图元`);
    if (gto === 0) B('gerber.silk.top.empty', 'GTO 顶层丝印 0 图元：位号/极性无法辨认');
    else P('gerber.silk.top', `GTO 顶层丝印 ${gto} 图元`);
    if (gbs === 0) {
      if (bottomParts.length) B('gerber.mask.bottom.empty', `GBS 底层阻焊 0 图元，但有 ${bottomParts.length} 个底面器件：底面焊盘全被盖油`);
      else N('gerber.mask.bottom.empty', 'GBS 底层阻焊 0 图元（全贴装顶面且无插件孔，属正常）');
    } else P('gerber.mask.bottom', `GBS 底层阻焊 ${gbs} 图元`);
    if (gbo === 0) {
      if (bottomParts.length) B('gerber.silk.bottom.empty', `GBO 底层丝印 0 图元，但有 ${bottomParts.length} 个底面器件：背面位号缺失`);
      else N('gerber.silk.bottom.empty', 'GBO 底层丝印 0 图元（全是顶面器件，属正常）');
    }
  }

  // ---------- 10. Board.pdf ----------
  if (present.has('Board.pdf')) {
    const b = present.get('Board.pdf').buf;
    const lat = b.toString('latin1');
    const pages = (lat.match(/\/Type\s*\/Page[^s]/g) || []).length;
    facts.pdf = { bytes: b.length, pages, eof: /%%EOF/.test(lat.slice(-2048)) };
    if (!pages) B('pdf.pages', 'Board.pdf 没有页面对象（/Type /Page 0 个）');
    else if (!/%%EOF/.test(lat.slice(-2048))) W('pdf.eof', 'Board.pdf 结尾缺 %%EOF（可能被截断）');
    else P('pdf.ok', `Board.pdf ${b.length} 字节 / ${pages} 页`);
  }

  // ---------- 11. 板类声明：抑制 / 降级 / 矛盾（必须在所有判据跑完之后） ----------
  // 只在最后改「已有结论的可见性」，不参与任何判据的判定 —— 所以不存在
  // 「声明让某条检查变宽松」这条路径，只有「声明的缺失不再被读成漏检」这一条。
  applyBoardManifest({ mf, dir, blockers, notes, facts, B, N });
  // 纯增量字段：让「这块板被当成什么类、声明从哪来、声明文件的 sha」在机器可读输出里可查。
  // sha256_12 是**声明文件**的哈希（不是产物哈希）；source=default 时没有文件，故为 null。
  facts.boardManifest = {
    boardClass: mf.boardClass,
    declaredAbsent: mf.declaredAbsent.slice(),
    source: mf.source,
    sha256_12: mf.sha256_12,
  };
  const classSuffix = manifestSummarySuffix(mf);

  // ---------- 结果 ----------
  const verdict = blockers.length ? 'FAIL' : 'PASS';
  return {
    tool: 'fabcheck',
    version: 1,
    dir: path.resolve(dir),
    run: facts.run || null,
    verdict,
    exit: blockers.length ? 1 : 0,
    summary: {
      blockers: blockers.length,
      warnings: warns.length,
      notes: notes.length,
      passes: passes.length,
      // 板类后缀是本次契约新增的（PASS 也点）：一个「0 器件装饰板可下单」的结论，
      // 如果不写板类，读者会以为它能贴片 —— 那正是「不存在的东西没在结论上可见」。
      line: blockers.length
        ? `不能下单${classSuffix}：${blockers.length} 项阻断 / ${warns.length} 项警告`
        : `可打样${classSuffix}：0 阻断 / ${warns.length} 项警告 / ${notes.length} 项说明`,
    },
    // 只附加 `fix`，不新增/删除条目，不改 verdict/exit。
    // 表里没有的 id 原样输出（旧消费者看不出差别）。
    blockers: blockers.map((b) => (FIX[b.id] ? { ...b, fix: FIX[b.id] } : b)),
    warnings: warns,
    notes,
    passes,
    facts,
  };
}

const r3 = (v) => Math.round(v * 1000) / 1000;
/** '1kΩ' / '4.7k' / '0R' → {kind:'R', v:ohms}；'100nF' / '4.7uF' → {kind:'C', v:farads} */
function parsePassiveValue(s) {
  const t = String(s == null ? '' : s).replace(/\s+/g, '');
  let m = /^([\d.]+)\s*([pnuµmkKM]?)(?:Ω|ohm|ohms|R|欧)?$/.exec(t);
  if (m && m[1]) {
    const mult = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6 }[m[2]] || 1;
    const v = parseFloat(m[1]) * mult;
    // 带 F 的当电容，否则必须是 R/Ω 结尾或纯数字才算电阻
    if (/F$/i.test(t)) return { kind: 'C', v };
    if (/[ΩR]$/i.test(t) || /^[\d.]+$/.test(t)) return { kind: 'R', v };
    if (/^[\d.]+[pnuµmkKM]$/.test(t)) return { kind: 'R', v }; // '1k' '4.7k'
  }
  return null;
}
/** '0402WGF1001TCE' → 1000Ω；'CL05B104KO5NNNC' → 100nF（EIA 三位码最后一位是指数） */
function parseMpnCode(mpn) {
  const s = String(mpn || '').toUpperCase().trim();
  if (!s) return null;
  const m = /(\d{3})(\d)(?=[A-Z]*$)/.exec(s);
  if (!m) return null;
  const base = parseInt(m[1], 10);
  const exp = parseInt(m[2], 10);
  if (base < 10 || exp > 6) return null;
  const raw = base * 10 ** exp;
  if (/^(CL|CC|GRM|C0|CC0|TMK|JMK|EMK)/.test(s)) return { kind: 'C', v: raw * 1e-12 }; // pF 码
  return { kind: 'R', v: raw }; // 电阻码：Ω
}
function fmtSI(v, kind) {
  const unit = kind === 'C' ? 'F' : 'Ω';
  for (const [p, n] of [[1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']]) {
    if (v >= p) return `${+(v / p).toFixed(4)}${n}${unit}`;
  }
  return `${v}${unit}`;
}
function hexHead(buf, n) {
  return [...buf.subarray(0, n || 12)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
}

/* ============================ 自证：构造坏样本 ============================ */

function selftest(goodDir) {
  const log = [];
  const ok = (c, m) => { log.push({ ok: !!c, msg: m }); if (!c) throw new Error('SELFTEST 断言失败: ' + m); };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fabcheck-bad-'));
  const bad = path.join(tmp, 'bad-sample');
  fs.cpSync(goodDir, bad, { recursive: true });
  log.push({ ok: true, msg: `坏样本: ${bad}（从 ${path.basename(goodDir)} 复制并注入故障）` });

  // 故障 1：删掉 TestPoints → 缺文件
  for (const n of ['TestPoints.xlsx', 'TestPoints.csv']) {
    const p = path.join(bad, n);
    if (fs.existsSync(p)) { fs.rmSync(p); log.push({ ok: true, msg: `删掉 ${n}` }); break; }
  }
  // 故障 2：PnP 丢掉最后一行 → BOM/PnP 位号集合不互等
  // 故障 3：PnP 第一行 X 推到 999mm → 器件在板外
  {
    const p = path.join(bad, 'PnP.csv');
    const t = decodeText(fs.readFileSync(p));
    const lines = t.text.split(/\r?\n/).filter((l) => l.trim());
    const sep = lines[0].includes('\t') ? '\t' : ',';
    const head = splitLine(lines[0], sep);
    const xi = head.findIndex((h) => normHead(h) === 'midx');
    const dropped = lines.pop();
    const cells = splitLine(lines[1], sep);
    if (xi >= 0) cells[xi] = '999.0';
    lines[1] = cells.join(sep);
    fs.writeFileSync(p, lines.join('\r\n') + '\r\n', 'utf8');
    log.push({ ok: true, msg: `PnP 删掉一行(${dropped.split(sep)[0]}) + 首行 X=999mm` });
  }
  // 故障 4：Gerber.zip 里 GTS 抽空 + GTL 加一个超框图元 + 钻孔加重复孔
  {
    const zp = path.join(bad, 'Gerber.zip');
    const z = readZip(fs.readFileSync(zp));
    const out = [];
    for (const [name, data] of z) {
      let d = data;
      if (/\.GTS$/i.test(name)) {
        // 只抽掉 D03 闪光**不够**。本 EDA 的顶层阻焊大量用 D01 画开窗
        // （实测 Gerber_TopSolderMaskLayer.GTS：153 条 D03 + 606 条 D01 + 6 个 G36 区域），
        // 剥掉 153 条 D03 之后 layerCount 仍是 606+0+6=612，而 `gerber.mask.top.empty`
        // 判的是「0 图元」，于是照旧沉默 —— 自检必然红，而且红的原因跟被测对象无关。
        // 这条判据要的故障是「整个图元集空了」，所以把 D01/D02/D03/G36/G37 全抽掉。
        const before = data.toString('utf8');
        const after = before.replace(/^.*(?:D0?[123]|G3[67])\*.*$/gm, '');
        d = Buffer.from(after, 'utf8');
        log.push({ ok: true, msg: `${name} 抽空全部图元（D01/D02/D03/G36/G37）→ 阻焊 0 图元（${before.length}→${after.length} B）` });
      } else if (/\.GTL$/i.test(name)) {
        d = Buffer.from(data.toString('utf8').replace('M02*', 'G01X9990000Y-9990000D01*\nM02*'), 'utf8');
        log.push({ ok: true, msg: `${name} 插入 999mm 超框图元` });
      } else if (/Via\.DRL$/i.test(name)) {
        const txt = data.toString('utf8');
        const first = (txt.match(/^X-?[\d.]+Y-?[\d.]+/m) || [])[0];
        d = Buffer.from(txt.replace('M30', (first || 'X0Y0') + '\nM30'), 'utf8');
        log.push({ ok: true, msg: `${name} 重复登记一个已有孔` });
      }
      out.push({ name, data: d });
    }
    fs.writeFileSync(zp, writeZipStored(out));

    // 注入必须**真的**把图元集抽空。否则后面那条「坏样本命中 gerber.mask.top.empty」
    // 会红在一个跟被测对象无关的地方（曾经就这样红了很久没人管）。
    // 而且这条断言不依赖样本长什么样：不管阻焊是纯 D03 闪光还是用 D01 画开窗，
    // 「注入后图元数必须为 0」都成立 —— 只有「真的注入了」才成立。
    {
      const zg = readZip(fs.readFileSync(zp));
      let checked = 0, left = 0;
      for (const [name, data] of zg) {
        if (!/\.GTS$/i.test(name)) continue;
        checked++;
        const g = parseGerber(data.toString('utf8'));
        left = g ? (g.d01 || 0) + (g.d03 || 0) + (g.regions || 0) : 0;
      }
      ok(checked === 1, `坏样本里正好 1 个 GTS（实际 ${checked} 个）`);
      // 用与 layerCount 完全相同的公式（d01 + d03 + regions）——
      // 判据用的是这把尺子，自检就必须用同一把，否则会出现「自检说没抽空、
      // 判据说空」或者相反的两把尺子问题。d02 是移动指令，不产生图元，不计。
      ok(left === 0, `注入后 GTS 仍有 ${left} 个图元（d01+d03+regions）—— 故障没有被注入（只剥 D03 不够：本 EDA 的阻焊开窗大量用 D01 画，实测 GTS=153 D03 + 606 D01 + 6 区域）`);
      log.push({ ok: true, msg: `注入自洽：GTS 图元数已归零（checked=${checked}）` });
    }
  }

  // 真跑一遍（子进程，验证真实 exit code）
  const r = require('child_process').spawnSync(process.execPath, [__filename, bad, '--raw'], { encoding: 'utf8' });
  let got = null;
  try { got = JSON.parse(r.stdout); } catch (_) {}
  ok(r.status === 1, `坏样本 exit=${r.status}（期望 1）`);
  ok(got && got.verdict === 'FAIL', `坏样本 verdict=${got && got.verdict}（期望 FAIL）`);
  const ids = new Set((got && got.blockers || []).map((b) => b.id));
  for (const want of ['file.missing', 'bom.pnp.missing', 'pnp.outside', 'gerber.mask.top.empty', 'gerber.coord.outside']) {
    ok(ids.has(want), `坏样本命中 ${want}`);
  }
  const wids = new Set((got && got.warnings || []).map((b) => b.id));
  ok(wids.has('drill.duplicate'), '坏样本命中警告 drill.duplicate');

  // 再跑一次好样本，必须 exit 0
  const r2 = require('child_process').spawnSync(process.execPath, [__filename, goodDir, '--raw'], { encoding: 'utf8' });
  ok(r2.status === 0, `好样本 exit=${r2.status}（期望 0）`);

  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  return { tool: 'fabcheck', selftest: 'PASS', good: path.resolve(goodDir), exitGood: r2.status, exitBad: r.status, cases: log };
}

/* ============================ CLI ============================ */

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('用法: node scripts/fabcheck.js <产物目录> [--raw|--quiet]\n'
      + '      node scripts/fabcheck.js --selftest <产物目录>\n'
      + '退出码: 0=可打样 1=有阻断问题 2=参数/环境错误');
    return 0;
  }
  if (!argv.length) {
    console.error('用法: node scripts/fabcheck.js <产物目录> [--raw|--quiet] | --selftest <产物目录>');
    return 2;
  }
  const raw = argv.includes('--raw');
  const quiet = argv.includes('--quiet');
  if (argv.includes('--selftest')) {
    const i = argv.indexOf('--selftest');
    const goodDir = argv[i + 1];
    if (!goodDir) { console.error('--selftest 需要一个好样本目录'); return 2; }
    try {
      const res = selftest(path.resolve(goodDir));
      console.log(JSON.stringify(res, null, 2));
      return 0;
    } catch (e) {
      console.error(JSON.stringify({ tool: 'fabcheck', selftest: 'FAIL', error: e.message }, null, 2));
      return 1;
    }
  }
  const dir = argv.find((a) => !a.startsWith('--'));
  if (!dir) { console.error('缺少产物目录参数'); return 2; }
  let res;
  try {
    res = check(dir, { raw });
  } catch (e) {
    console.error(JSON.stringify({ tool: 'fabcheck', verdict: 'ERROR', exit: 2, dir: path.resolve(dir), error: e.message }, null, 2));
    return 2;
  }
  if (quiet) {
    console.log(`${res.verdict} ${path.basename(res.dir)} — ${res.summary.line}`);
  } else {
    // --raw 只用于自证时子进程解析；正常情况都是完整 JSON
    console.log(JSON.stringify(res, null, raw ? 0 : 2));
  }
  return res.exit;
}

/**
 * 导出内部件，只为让 `test/board-class-gate.mjs` 能**直接**构造伪产物并断言判决。
 *
 * 为什么不让测试去 spawn 一个 CLI：drill.empty / structural 空层这几条语义需要一个
 * 「8 层 Gerber 齐全但某层为空」的伪产物，测试要能改 ZIP 条目；共用同一份 ZIP 读/写
 * 实现（而不是在测试里复制一份）才能保证「测的是这条闸门真正用的那把尺子」。
 *
 * **CLI 行为不变**：只有直接运行时才跑 main()。被 require 时不读 argv、不设 exitCode。
 */
module.exports = {
  check, selftest, loadBoardManifest, applyBoardManifest, manifestSummarySuffix,
  readZip, writeZipStored, parseGerber, parseDrill,
  BOARD_CLASSES, DECLARABLE_ABSENT, EMPTY_LAYER_EXTS, MANIFEST_FILE,
  EMPTY_CLASS_LAYER, ABSENT_BLOCKER_MATCHERS,
  FIX,
};

if (require.main === module) process.exitCode = main();
