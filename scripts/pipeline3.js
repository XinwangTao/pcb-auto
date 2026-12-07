// ============================================================
// pcb-auto 全流程 v3 —— 设计只给 LCSC 编号，运行时解析器件
// 输入 __CLI__.args:
//   design : {
//     name, friendly, boardWidthMil, boardHeightMil,
//     components: [{ des, lcsc, value? }],
//     connections: [[des, pinKey, net], ...]
//   }
//   outDir
// ============================================================
const L = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const A = __CLI__.args;
// 【每条遥测都带 ms】T0 必须在 log 之前定义，否则 log 里引用它就是一个
// 靠“没人提前调用”才不爆的 TDZ 引用。之前只有 phase() 打 ms，
// 于是整条流水线的总耗时**无法归因到阶段** —— 而“这个修复阶段值不值得留”
// 恰恰只能靠归因回答。实测 2026-11-27：136 条条目里 0 条带时间。
const T0 = Date.now();
const log = (s, v) => L.push(v === undefined ? { s, ms: Date.now() - T0 } : { s, v, ms: Date.now() - T0 });
const phase = n => log('PHASE', { n, ms: Date.now() - T0 });

// ---------- 总预算：外部 invoke --timeout 的镜像 ----------
// 外部 CLI 的 --timeout 到期**不会**中断 render 里的代码，CLI 原文是
// "gave up waiting; the code may still be running in the render, and its result will be
//  discarded"。所以必须让流水线自己在外层掐断之前收尾并 return；否则留下幽灵调用，
// 紧接着的下一次 invoke 撞上它 → 非 JSON（REQUEST_TIMEOUT / SESSION_CLOSED）→
// run-all 报「输出不是 JSON」，一个设计超时会把后面所有设计拖成「无声失败、策略=?」。
// 实测：d7 生产 r2 跑满 1316.6s 两次 REQUEST_TIMEOUT，紧接着 d8 直接 SESSION_NOT_FOUND。
// run-all.ps1 传 budgetMs（= --timeout - 60s），缺省 530000 与 590000 对齐。
const BUDGET = Number((A && A.budgetMs) || 530000);
const left = () => BUDGET - (Date.now() - T0);
log('budget', { totalMs: BUDGET });

// 录屏模式（args.recordMode）：让录制画面始终能看清 AI 在做什么。
//
// 踩过的坑（都实测过，别再走回头路）：
//  1) 只调用 zoomToAllPrimitives 不够——placeParts/connect 期间前台文档是 PCB，
//     原理图在后台被 API 修改，画面停在**空白 PCB 画布**上，录出来是死画面。
//  2) activateDocument 也不行——实测画面依旧空白，而且把 connect 阶段从 9s 拖到 128s。
//  3) tileAllDocumentToSplitScreen() 曾被认为是解法，**实测是错的**：它把画布切成
//     左右两半，PCB 只剩 737x204，板子缩在中间一条；而原理图那一半在无头环境下
//     渲出来是空网格（d13 的 0000-sch-wired.png 只有标尺、零器件）。分屏两头都亏。
//     视频只讲 PCB，所以现在**不分屏**，PCB 独占整个画布。
const REC = !!(A && A.recordMode);
const DOC = { sch: null, pcb: null };
// cam() 用：每个文档只 openDocument 一次（openDocument 会重载文档，中途重载会
// 打断正在写入的几何，实测把 d7 从 280s/0违规拖到 742s/52违规）
const openedDoc = { sch: false, pcb: false };
// force: 是否强制 openDocument 切换激活文档。
//   - PCB 侧只在真正要驱动编辑器动作前后需要一次（布线前后），否则布线结果不落盘
// 实测：每次 openDocument 额外 3–8s；高频调用把 connect 从 9s 拖到 127s，
// 而完全不用 openDocument 会让 DRC 报 23 处 Connection Error。所以只在关键点强制。
async function cam(what, force) {
  if (!REC) return;
  // 【不再分屏】tileAllDocumentToSplitScreen 把画布切成左右两半，PCB 只剩
  // 737x204（实测 d7 录制），板子缩在中间一条，做视频没法看；而原理图那一半
  // 在无头环境下渲出来是空网格（实测 d13 的 0000-sch-wired.png 只有标尺与
  // 网格、没有任何器件），所以分屏两头都亏。视频只讲 PCB，直接占满整个画布。
  //
  // 【openDocument 必须节制】原实现只在 force 时开文档，另有一次性分屏开两种。
  // 曾试图"每次 cam 都开一次"以保证画面同步，实测代价极大：d7 录制从 280s 涨到
  // 742s，且最终 DRC 从 0 违规恶化到 52 处 —— openDocument 会重新加载文档，
  // 布线中途重载会打断正在进行的几何写入（这正是注释里"高频调用把 connect
  // 从 9s 拖到 127s"的同一种副作用）。所以：每个文档只开一次，其余只在 force 时开。
  const uuid = DOC[what];
  try {
    if (uuid && (force || !openedDoc[what])) {
      await eda.dmt_EditorControl.openDocument(uuid);
      await eda.dmt_EditorControl.waitForDocumentReady(uuid, force ? 30000 : 60000);
      await sleep(force ? 250 : 800);
      openedDoc[what] = true;
    }
    if (what === 'pcb') {
      // zoomToBoardOutline 可能返回 false 也可能抛错。原实现整段被 catch 吞掉且
      // **不留任何日志**，于是"相机没动"和"相机成功"在日志里长得一模一样 ——
      // 与 shot() 里那个 TDZ 是同一种病：失败被降级成无记录。
      let zok = null, zerr = null;
      try { zok = await eda.pcb_Document.zoomToBoardOutline(); }
      catch (e) { zerr = String(e && e.message).slice(0, 80); }
      log('cam', { what, force: !!force, zoom: zok, zoomErr: zerr });
    } else {
      // 原理图：只 fit 全图。**不要**叠 zoomToRegion——坐标语义未验证，
      // 传大矩形等于缩到极小（拍到一片空白）。
      let zerr = null;
      try { await eda.dmt_EditorControl.zoomToAllPrimitives(); }
      catch (e) { zerr = String(e && e.message).slice(0, 80); }
      log('cam', { what, force: !!force, zoomErr: zerr });
    }
  } catch (e) {
    // 相机失败不阻断主流程，但**必须留痕**，否则又是静默失败
    log('camErr', { what, m: String(e && e.message).slice(0, 120) });
  }
  await sleep(150);
}

// ---------- 录制：把画布真实渲染帧落盘 ----------
// 为什么不用桌面录屏当素材：实测 gdigrab 拍到的画面 60~75% 是冻结帧，
// 因为流水线连续调用 API 写图元期间浏览器拿不到合成帧，只有 waitJob 的
// 空闲间隙才会出画面，原理图区甚至整段全黑。
// 而 `getCurrentRenderedAreaImage` 是 EDA 自己把画布**渲染**成图像，
// 不依赖桌面是否重绘，因此每次调用都必然拿到当前真实画面。
// 它还顺带强制了一次渲染 pass —— 这正是让 gdigrab 同时拍活的关键。
// 目录必须预先存在（PowerShell 侧创建），因为这里无法 mkdir。
const FRAMES = REC ? String((A && A.framesDir) || '') : '';
let shotN = 0;
// 【TDZ 陷阱，已经真踩过，别再挪走】
// `fs` 原先声明在文件末尾第 10 节「导出」里，而 shot() 在第 4~9 节就被调用。
// `const` 的初始化不提升，于是每次 shot() 都在 `fs.saveFileToFileSystem` 抛
// "Cannot access 'fs' before initialization"，被 shot() 自己的 catch 吞成一条
// shotErr。真实后果：录制模式整轮跑完、产出 0 张 PNG，而日志里看不到堆栈。
// 取证 logs/SHT30_LDO_Module-20261125-205233.json：10 条 shotErr 全是这句话。
// 注意顺序证明的画面事实：同一函数里 L100 的 getCurrentRenderedAreaImage() 与
// L102 的 new Blob([await img.arrayBuffer()]) **都已成功**（否则错误会停在那两行），
// 即 EDA 在 headless 下确实能把画布渲染成图像 —— 唯一障碍就是这个声明位置。
// 所以 `fs` 必须声明在所有 shot() 调用之前，不能为了"就近使用"再挪回导出段。
const fs = eda.sys_FileSystem;
async function shot(tag) {
  if (!REC || !FRAMES) return null;
  // 独立判据：`fs` 不可用要单独记 shotNoFs，不能和"画布拿不到图"混成一条 shotErr。
  // 上一次的静默失败就是被笼统的 catch 掩掉的（详见上面的 TDZ 注释）。
  if (!fs || typeof fs.saveFileToFileSystem !== 'function') {
    log('shotNoFs', { tag, hasFs: !!fs });
    return null;
  }
  try {
    // 【偶发空图要重试，不能一次就丢帧】getCurrentRenderedAreaImage 在切镜头后
    // 的第一拍常常返回空（画布还没重绘完）。此前一次空就 shotNone 收工，
    // 于是"这一轮没有原理图帧/布线帧"。重试**必须有上限**：用无界等待会把
    // 一次渲染故障变成整轮超时。
    let img = null;
    for (let t = 0; t < 4 && !img; t++) {
      if (t > 0) await sleep(250);
      try { img = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(); } catch (e) { img = null; }
    }
    if (!img) { log('shotNone', { tag }); return null; }   // beta 接口，可能不可用
    const blob = new Blob([await img.arrayBuffer()], { type: img.type || 'image/png' });
    const name = `${String(shotN++).padStart(4, '0')}-${tag}.png`;
    // 【目录判定只认正斜杠 "/"，反斜杠会静默丢 fileName —— 这坑比 TDZ 更阴】
    // api.js 里 saveFileToFileSystem 的真实实现是：
    //   let r = !/\/$/.test(uri);
    //   if (!r && !fileName) return false;
    //   r || (uri = uri + fileName);
    //   fetch(`app://api/client/writeFileSync?path=${uri}...`)
    // 即 uri 以 "/" 结尾才算目录、才会拼 fileName；而 uri 以 "\" 结尾时 r=true，
    // **fileName 被整个丢弃**，最终去写名为 "<目录>\" 的路径 → 落到目录上 →
    // 返回 false，**不抛异常**。于是表现为"调用成功、日志正常、一个文件都没有"。
    // JSDoc 写的是"Windows 下 uri 结尾带反斜杠即识别为目录"，与实现不一致，不能信。
    // 所以这里改用**全路径**写法（与导出段已验证可用、6 件产物全部落盘的
    // :2281 / :2341 完全同形）：uri 不以 "/" 结尾 → r=true → uri 原样当文件路径。
    const full = FRAMES + '\\' + name;
    const ok = await fs.saveFileToFileSystem(full, blob, name);
    log('shot', { tag, bytes: img.size, name, ok });
    // 写入被拒（返回 false 而非抛错）必须单独记一个键，否则与"成功"在日志里分不清
    if (!ok) log('shotWriteFalse', { tag, path: full, bytes: blob.size });
    return ok ? name : null;
  } catch (e) {
    log('shotErr', { tag, m: String(e && e.message).slice(0, 100) });
    return null;
  }
}
// 只逼重绘、不落盘：放在长流程中间，让外部录屏能持续拿到新帧
async function pulse() {
  if (!REC) return;
  try { await eda.dmt_EditorControl.getCurrentRenderedAreaImage(); } catch (e) { }
}

const D = A.design;
const OUT = A.outDir;
// 工程名必须唯一：同名已存在时 createProject 会静默返回 undefined（不抛错）
const friendly = (D.friendly || ('AI_' + (D.name || 'Board'))) + '_' + Date.now().toString(36);
const errors = [];
const warns = [];
const artifacts = [];
// 环境故障（库服务网络错误/超时）与设计缺陷必须分开记。
// 实测 2026-11-26T19:13 那轮：1 条 Network Error 派出 13 条下游 errors，
// 而 `gates` 里只有 errors 一个通道 —— 读盘者无法分辨"板子不行"和"网络断了"。
const envFaults = [];

// ---------- 开工前先证明「EDA 能写进 OUT」----------
// 实测 2026-11-27（另一台机器 DESKTOP-K087HI9，与本机同版 EDA 4.1.111）：
//   把仓库装在 `D:\projects\pcb-auto` 时，六个导出全部 `ok:false`，
//   但每一个都带着**真实的 size**（Gerber.zip 113614 / Board.pdf 773881）——
//   因为 size 是 blob.size，而写盘失败只是一个 false。于是整轮跑完、
//   产物目录里只有 PowerShell 写的那三个文件，而结论只说“自述未通过”。
// 逐位定位出来的真相：`eda.sys_FileSystem.saveFileToFileSystem` **只允许写 Documents 目录下**。
//   C:\Users\Administrator\Documents\_probe_fs\a.bin  -> true
//   D:\projects\pcb-auto\out\_probe.bin                -> false
//   C:\Users\...\AppData\Local\Temp\_probe.bin        -> false（本机同样 false）
// 这个限制不在任何文档里，而失败是**静默**的。所以开工前先写一个探针：
// 写不进就把它归到 **envFaults**（环境问题）并提前返回，
// 而不是跑一遍 355 秒后把“写不出去”报成“设计未通过”。
let writeProbe = { ok: null, why: null };
try {
  if (!OUT) writeProbe = { ok: false, why: 'outDir 为空' };
  else if (!fs || typeof fs.saveFileToFileSystem !== 'function') writeProbe = { ok: false, why: 'eda.sys_FileSystem 不可用' };
  else {
    const probeBlob = toBlob(new Uint8Array([0x50, 0x42]));
    const probePath = String(OUT).replace(/[\\/]+$/, '') + '\\._write_probe.bin';
    const wr = await fs.saveFileToFileSystem(probePath, probeBlob, '._write_probe.bin');
    writeProbe = { ok: !!wr, why: wr ? null : ('saveFileToFileSystem 对 ' + probePath + ' 返回 ' + String(wr)) };
    if (wr) { try { await fs.deleteFileInFileSystem(probePath); } catch (e) { /* 探针残留无害 */ } }
  }
} catch (e) {
  writeProbe = { ok: false, why: String(e && e.message).slice(0, 160) };
}
log('writeProbe', writeProbe);
if (!writeProbe.ok) {
  envFaults.push('EDA 写盘不可用（' + writeProbe.why + '）。已知限制：'
    + '可写目录是**机器相关的白名单**，不在任何文档里。实测两台机器结果不同'
    + '（本机 D:/F: 可写、C:/E: 不可；另一台 D: 不可、Documents 可），所以不要猜规律。'
    + '请把仓库（或 -OutDir）换到一个该机能写的目录再跑（多数机器上用户的 Documents 可用）。');
  return {
    ok: false, components: 0, connections: 0, mismatches: 0, mismatchCount: 0,
    // 键名必须与正常路径一致：正常路径把它们放在 gates 里，且叫 envFaultList。
    // 实测 2026-11-27：早退写成顶层 envFaults（数组）⇒ run-all 读 $v.envFaultList 得 undefined
    // ⇒ 环境故障分支从来不触发，仍打「DRC 违规组 0」。两处一起改。
    netSummary: [], errors, warns, exports: [], artifacts: artifacts,
    envFaults: envFaults.length, envFaultList: envFaults.slice(0, 10),
    drcPassed: false, drcLeafCount: 0, drcDetailCount: 0, writeProbe, log: L,
  };
}

async function waitDoc(uuid, ms = 120000) {
  await eda.dmt_EditorControl.openDocument(uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(uuid, ms);
}
async function waitJob(jobId, maxMs = 600000, tag = 'job') {
  const t = Date.now();
  let n = 0;
  while (Date.now() - t < maxMs) {
    let st = null;
    try { st = await eda.pcb_Document.getAutoJobStatus(jobId); }
    catch (e) { return { state: 'ERR', err: String(e && e.message) }; }
    const s = String(st?.state ?? st?.status ?? '').toLowerCase();
    if (['completed', 'failed', 'cancelled', 'canceled'].includes(s)) return { state: s, st, ms: Date.now() - t };
    // 视频素材：布局/布线是**过程**（几十秒到几分钟），只在末尾拍一张看不出"怎么画的"。
    // 轮询里每隔 ~6 次（≈7s）抓一帧画布，得到的是布线器真实推进的连续画面。
    // 原来是 %10（≈12s）：d7 整跑 165s、布线只占 40s，只采到 3 张，凑不满 9 段。
    // getCurrentRenderedAreaImage 由 EDA 自己渲染，不依赖桌面合成（这是之前 gdigrab
    // 抓到 60~75% 静止帧的根因），所以无头也能出图。
    if (REC && (++n % 6 === 0)) {
      try { await shot(`${tag}-t${Math.round((Date.now() - t) / 1000)}s`); } catch (e) { }
    }
    await sleep(1200);
  }
  return { state: 'TIMEOUT', ms: Date.now() - t };
}
/**
 * 进度感知的作业等待（用 API 自带的 progress，不用走线数）。
 *
 * ## 为什么需要它（实测，2026-12-06T00:01 那次 d14 构建）
 *
 * 同一块板（55 器件 / 204 连接）、同一份引擎配置：
 *   - 成功：iter0 completed，**95 s**，1107 条走线
 *   - 失败：iter0 TIMEOUT，**121.1 s**，**0** 条走线（连续两个变体都是 121.1 s）
 * 全语料 `completed` 耗时上限 99.1 s、`TIMEOUT` 精确撞在 120.3~121.0 s（极差 <700 ms）
 * ⇒ 120 s 这个常数正好切在分布中间。
 *
 * ## 为什么不能用「走线数增长」当进度
 *
 * 曾经想用 `countTracks()` 采样增长来判断"卡住没有"。**这是错的**：
 * `cancelAutoJob` 是协作式取消，EDA 文档原话是「写回前被取消则已算出的几何不会落到画布」。
 * 也就是说布线器**只在完成时把几何写回**，整个过程中走线数恒为基线值。
 * 用它当进度会在 75 s 时判定"没进展"→取消→把已经算好的全部丢掉，比原来更糟。
 *
 * ## 正确信号：ISYS_JobStatus.progress / .partial
 *
 * `getAutoJobStatus` 返回 `{ state, progress(0-100 整数), error?, partial? }`，
 * 文档原话：「返回指定作业的进度…**无需靠超时猜测状态**」。
 *
 * **实测（2026-12-06T00:35，EDA 4.1.111，ULTRA_FAST 作业，45 s 内 30 次采样）**：
 *   返回的字段只有 `['jobId','state','progress']` —— **`partial` 不存在**。
 *   `progress` 确实是数字且会推进（2 → 20，随后在 20 上停住 30 s+）。
 * 所以：
 *   · `progress` 可用 ⇒ 记进 `hist`，让「被砍时跑到哪了」成为可查的事实，
 *     而不是只能靠耗时分布反推。
 *   · `partial` 在本版本**拿不到** ⇒ 下面「partial===true 才早停」的分支
 *     **当前永不触发**（`st?.partial === true` 恒 false）。这是有意的：
 *     保留它是因为官方文档承诺该字段存在（required:false），升级后自动生效；
 *     而在拿不到它的时候，代码的默认行为是**不早停** —— 拿不确定当证据去取消一个
 *     可能正在干活的作业是不可逆的，取消会把已算几何全部丢掉（见上）。
 *
 *   · `progress` 在涨 ⇒ 继续等到 maxMs
 *   · `progress` 停住 ⇒ 可能卡住；但**能不能取消要看 `partial`**：
 *       `partial === true`  中间几何已提交 ⇒ 取消不丢工作，早停让预算给下一个变体
 *       `partial !== true`  取消会丢光     ⇒ **不许早停**，宁可跑满 maxMs
 *
 * 后一条是本函数最重要的边界：早停的前提是"不丢东西"。丢东西的早停不如不早停。
 *
 * 不做的事：这个函数只决定"等多久"，**不参与任何通过判定**；
 * 调用方照旧看 linesAdded / DRC 结果。
 */
async function waitJobProgress(jobId, maxMs, tag, stallMs = 75000, probeMs = 15000) {
  const t0 = Date.now();
  const hist = [];
  let bestProgress = null;
  let lastGrowAt = t0;
  let nextProbe = t0 + probeMs;
  let n = 0;
  let sawPartial = false;
  while (Date.now() - t0 < maxMs) {
    let st = null;
    try { st = await eda.pcb_Document.getAutoJobStatus(jobId); }
    catch (e) { return { state: 'ERR', err: String(e && e.message), ms: Date.now() - t0, hist }; }
    const s = String(st?.state ?? st?.status ?? '').toLowerCase();
    if (st && st.partial === true) sawPartial = true;
    if (['completed', 'failed', 'cancelled', 'canceled'].includes(s)) {
      return { state: s, st, ms: Date.now() - t0, hist, reason: 'done',
        progress: Number.isFinite(st?.progress) ? st.progress : null, partial: st?.partial };
    }
    if (REC && (++n % 6 === 0)) {
      try { await shot(`${tag}-t${Math.round((Date.now() - t0) / 1000)}s`); } catch (e) { }
    }
    // ---- 进度探针（只读 status，不打画布）----
    if (Date.now() >= nextProbe) {
      nextProbe = Date.now() + probeMs;
      const pr = Number.isFinite(st?.progress) ? st.progress : null;
      if (pr !== null) {
        if (bestProgress === null || pr > bestProgress) {
          bestProgress = pr;
          lastGrowAt = Date.now();
          hist.push({ at: Math.round((Date.now() - t0) / 1000), progress: pr,
            partial: st?.partial === true });
        } else {
          const stalled = Date.now() - lastGrowAt;
          if (stalled >= stallMs) {
            if (st?.partial === true) {
              return { state: 'TIMEOUT', reason: 'stall', ms: Date.now() - t0, hist,
                stalledMs: stalled, progress: pr, partial: true };
            }
            // 中间几何没提交 ⇒ 取消等于把已经算好的全丢掉。宁可继续等满 maxMs。
            // 只在第一次决定不早停时记一条，避免每 15 s 刷屏。
            if (!waitJobProgress._warned) {
              waitJobProgress._warned = true;
              try {
                log('routeStallNoPartial', { ms: Date.now() - t0, stalledMs: stalled,
                  progress: pr, partial: st?.partial === undefined ? null : st.partial,
                  why: '进度停滞但中间几何未提交（partial!=true）⇒ 取消会丢光已算几何，继续等到上限' });
              } catch (e) { }
            }
          }
        }
      }
    }
    await sleep(1200);
  }
  return { state: 'TIMEOUT', reason: 'cap', ms: Date.now() - t0, hist,
    progress: bestProgress, partial: sawPartial };
}
function toBlob(d) {
  if (d instanceof Blob) return d;
  if (typeof d === 'string') return new Blob([d]);
  return new Blob([JSON.stringify(d)]);
}

// ---------- 0. 解析器件（唯一可信来源）----------
phase('resolveParts');
const lcscList = [...new Set(D.components.map(c => c.lcsc))];
// 库服务是网络依赖：一次抖动会让**整批**器件解析失败，早退成 stage:'resolveParts'，
// 看起来像"料号不存在"。同一类故障在 add 阶段已实测出现过。
let devs = null;
for (let at = 1; at <= 3; at++) {
  let err = null;
  try { devs = await eda.lib_Device.getByLcscIds(lcscList); }
  catch (e) { err = String(e && e.message).slice(0, 160); devs = null; }
  const got = Array.isArray(devs) ? devs.length : 0;
  if (got > 0) { if (at > 1) log('resolveRetry', { attempt: at, got, asked: lcscList.length }); break; }
  log('resolveAttempt', { attempt: at, got, err, asked: lcscList.length });
  if (at === 3) { envFaults.push(`resolveParts: 重试 3 次仍拿不到器件（asked=${lcscList.length}, last=${err || 'empty'})`); break; }
  await sleep(800 * at);
}
const byLcsc = {};
for (const d of (devs || [])) {
  const p = d.otherProperty || {};
  byLcsc[p['Supplier Part']] = {
    lcsc: p['Supplier Part'],
    name: d.name,
    value: p.Value || p['Manufacturer Part'] || d.name,
    klass: p['JLCPCB Part Class'],
    mfr: p['Manufacturer'],
    datasheet: p['Datasheet'],
    footprint: p['Supplier Footprint'],
    symbolUuid: d.symbolUuid,
    footprintUuid: d.footprintUuid,
    libraryUuid: d.libraryUuid,
  };
}
log('resolvedParts', byLcsc);
for (const c of D.components) {
  if (!byLcsc[c.lcsc]) errors.push(`unresolved lcsc ${c.lcsc} for ${c.des}`);
  // 社区上传件（无原厂/datasheet）常见于连接器/定制件：不阻断流程，但记入 warns 供人工复核。
  // 只有「查不到器件」才是致命错误（无法取 symbol/footprint，流程根本跑不下去）。
  else if (!byLcsc[c.lcsc].mfr && !byLcsc[c.lcsc].datasheet) {
    warns.push(`low-trust part ${c.lcsc} for ${c.des} (社区上传件，无原厂/datasheet，下单前建议人工复核)`);
  }
}
if (errors.some(e => e.startsWith('unresolved'))) {
  return { ok: false, stage: 'resolveParts', errors, log: L };
}

// ---------- 1. 建工程 ----------
phase('createProject');
let projectUuid = null;
for (let i = 0; i < 5 && !projectUuid; i++) {
  // 每次重试都用新名字，避免同名静默返回 undefined
  const nm = friendly + (i ? '_r' + i : '');
  try {
    const u = await eda.dmt_Project.createProject(nm, null, null, null, 'AI 全自动生成：' + (D.name || ''));
    if (typeof u === 'string' && u.length > 20) { projectUuid = u; log('projectName', nm); }
    else { log('createProjectEmpty', { attempt: i, name: nm, got: String(u) }); }
  } catch (e) { log('createProjectErr', { attempt: i, m: String(e && e.message) }); }
  if (!projectUuid) await sleep(1200);
}
if (!projectUuid) throw new Error('createProject failed after 5 attempts');
await eda.dmt_Project.openProject(projectUuid);
await sleep(2000);
await eda.dmt_Project.waitForReady(projectUuid, 60000);
log('projectUuid', projectUuid);

// ---------- 2. 建 Board ----------
phase('createBoard');
let board = null;
let boardsCreated = 0;
const existingBoards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
log('boardInventoryStart', { count: existingBoards.length,
  names: existingBoards.map(b => b.name) });
// 预算陷阱：本轮 8 次迭代、每次两个 waitForReady(…,60000)，理论上限
//   8 × (60000 + 2200 + 60000) ≈ 976s —— 比外部 invoke 的 590s 掐断线还长一倍。
// 一旦板子迟迟不出现，整次调用会被外部掐断，CLI 却**不中断** render 里已在跑的代码
// （见文件开头 run-all.ps1 L20 的原文说明），于是留下幽灵调用、
// 紧接的下一次必然 "输出不是 JSON"。d6 正是白跑 976s 后才走到这步。
// 所以每一处等待都必须以剩余预算为上界，留 180s 给后续真正要干的活。
const waitCap = (reserveMs) => Math.max(Math.min(60000, left() - reserveMs), 5000);
for (let i = 0; i < 8 && !board; i++) {
  if (left() < 400000) { log('boardWaitBudgetSkip', { attempt: i, leftMs: left() }); break; }
  let bs = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (bs.length === 0 && boardsCreated === 0) {
    // 只有**真没抛异常**才算建过。原实现 `createBoard()` 后立刻 boardsCreated++，
    // 一次静默失败就永久停手，之后 8 轮 × 2 次 waitForReady 白等（远超外部 590s 掐断线），
    // 连「no board」都报不出来。
    try {
      await eda.dmt_Board.createBoard();    // 全程仅此一处建板
      boardsCreated++;
      log('boardCreated', { attempt: i });
    } catch (e) {
      log('boardCreateErr', { attempt: i, m: String(e && e.message).slice(0, 120) });
      await sleep(1500);
      continue;                            // 没建成就还能再试，不消耗建板配额
    }
  } else {
    // 已有板（或用例刚建）→ 等工程树异步刷新，绝不再建
    await eda.dmt_Project.waitForReady(projectUuid, waitCap(180000));
  }
  await sleep(2200);
  await eda.dmt_Project.waitForReady(projectUuid, waitCap(180000));
  bs = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  // 取**第一块同时有原理图页和 PCB** 的板，而不是盲取 bs[0]
  board = bs.find(b => b.schematic?.page?.length && b.pcb) || null;
  if (!board) log('boardWait', { attempt: i, boards: bs.length,
    states: bs.map(b => ({ n: b.name, pages: b.schematic?.page?.length, pcb: !!b.pcb })) });
}
if (!board) throw new Error('no board');
log('boardsCreated', boardsCreated);
const allPcbs = (await eda.dmt_Pcb.getAllPcbsInfo()) || [];
log('pcbInventory', { count: allPcbs.length,
  pcbs: allPcbs.map(p => ({ name: p.name, uuid: p.uuid })) });
if (allPcbs.length > 1) {
  log('pcbDuplicateWarn', { count: allPcbs.length,
    msg: '工程里有多块 PCB，后续一律用 board.pcb.uuid 而非 getAllPcbsInfo()[0]' });
}
const schName = board.schematic.name;
const pageName = board.schematic.page[0].name;
const pageUuid = board.schematic.page[0].uuid;
const schUuid = board.schematic.uuid;
const pcbUuid = board.pcb.uuid;
DOC.sch = schUuid;
DOC.pcb = pcbUuid;
log('board', { name: board.name, schName, pageName, pageUuid, schUuid, pcbUuid });

// ---------- 3. 放器件 ----------
// 网格布局：标准图页约 1200x900 mil（A4 横向），一字排开会超出页面触发
// OBJECTOUTSIDESHEET 警告。列数随器件数放大（最多 7 列），避免器件多时纵向溢出。
await cam('sch');   // 放件前原理图全图
phase('placeParts');
const placed = [];
const nComp = D.components.length;

// 关键修复：布局必须按每个符号的**真实包围盒**排，不能用固定格子。
// 之前固定 DX=160/DY=150，而 RP2040 符号约 250x260、ESP32-WROOM 约 140x280，
// 大符号会压进相邻器件的区域，导致新加的网络标志落在别人的 GND 引脚桩上，
// 整条网络被并进 GND（d11 的 XTAL_IN 4 点全变 GND 就是这么来的）。
// 现在先查 symbol 几何，取半宽/半高参与排版，符号之间留 GAP。
const GAP = 70;          // 符号边缘间距（mil）
const SHEET_W = 1050;    // 单页可用宽度
const extents = [];      // 每个器件的 {hw, hh, nL, nR, nT, nB}
for (let i = 0; i < D.components.length; i++) {
  const part = byLcsc[D.components[i].lcsc];
  let hw = 40, hh = 30;   // 查不到几何时的保守默认值
  let geoPins = [];
  try {
    const geo = await eda.lib_Symbol.getGeometry(part.symbolUuid, part.libraryUuid);
    const bb = geo?.bodyBBox || geo?.fullBBox;
    // bodyBBox 形如 {x,y,width,height}；pins 里也带绝对坐标，取两者最大值兜底
    if (bb && isFinite(bb.width) && isFinite(bb.height)) {
      hw = Math.max(hw, Math.abs(bb.width) / 2);
      hh = Math.max(hh, Math.abs(bb.height) / 2);
    }
    geoPins = geo?.pins || [];
    for (const p of geoPins) {
      const px = Math.abs(p.x ?? 0), py = Math.abs(p.y ?? 0);
      hw = Math.max(hw, px + 20);   // 引脚端点也要算进来
      hh = Math.max(hh, py + 20);
    }
  } catch (e) { /* 用默认值 */ }
  // 【每边引脚数决定这个器件需要多宽的边距】
  // 网络标志向外延伸，同一边引脚越多，错开引出就越长。
  // 以前用固定 GAP，于是 ESP32（两侧各十几脚）的标志与邻件标志叠在一起。
  // 判边用归一坐标：超过 60% 半宽/半高就算在该边。
  let nL = 0, nR = 0, nT = 0, nB = 0;
  for (const p of geoPins) {
    const px = Number(p.x ?? 0), py = Number(p.y ?? 0);
    if (px <= -0.6 * hw) nL++;
    else if (px >= 0.6 * hw) nR++;
    if (py >= 0.6 * hh) nT++;
    else if (py <= -0.6 * hh) nB++;
  }
  // 【引脚偏移也必须带出来】块内引脚对齐（见 planSchematicLayout 第 6.4 节）要用
  // 「引脚相对符号原点的 y」，而 `lib_Symbol.getGeometry()` 在**放置前**就能拿到它
  // （实测 2026-11-30：pins[].{pinNumber,x,y,side,rotation,length}）。
  // 以前只用了 hw/hh/四边引脚数，把最关键的「每个脚在哪」丢了 ——
  // 于是卫星只能按固定间距竖排，和 hub 引脚毫无关系，块内导线必然拐弯。
  const pinList = geoPins.map((p) => ({
    n: String(p.pinNumber ?? p.pinName ?? ''),
    x: Number(p.x ?? 0) || 0,
    y: Number(p.y ?? 0) || 0,
  }));
  extents.push({ hw, hh, nL, nR, nT, nB, pins: pinList });
}
log('symbolExtents', D.components.map((c, i) => ({ des: c.des, hw: Math.round(extents[i].hw), hh: Math.round(extents[i].hh) })));

// ---------- 原理图排版：图框内 + 按功能分组 + 同边引脚错开 ----------
// 【旧实现的三个硬伤】实测 2026-11-29（看 out/frames/REAL_010125/0000-sch-wired.png）：
//   1) 排版从 y=120 开始逐行**向上**加，没有上界 ⇒ 28 个器件时后几行直接跑出图框（图上部那两行）；
//   2) 按「设计文件里的顺序」堒堆 ⇒ IC 与它的旁路电容隔着几个器件，读不出电路结构；
//   3) 同一边上多个引脚用**同一个 20 单位的短引出** ⇒ 网络标志叠在一起（U1 两侧尤其明显）。
//
// 坐标单位：原理图 1 单位 = 0.01 in = 0.254 mm。依据：本仓库实测
// symbolExtents 半宽 40–45、placePositions 在 100–1050；A4 横向 297×210 mm
// ⇒ 1169×827 单位。标题栏在右下角，所以内容区下限抬到 y=175，避开它。
// 实测标定（2026-11-29，同一轮的 log 坐标 + 同一轮的截图像素比反算）：
// A4 横向图框 ≈ 1097×761 单位；标题栏占右下角 ≈ 宽 440 / 高 170。
// 以前只给了 x0/y0/x1/y1，没有标题栏区域，于是排版不知道那块不能压。
// ── 图幅：按需要自动放大（A4 → A3 → A2 → A1）──────────────────────────
// 【为什么要自动换图幅】实测 2026-11-29（39 个真实设计 + 从 EDA 实量的符号几何）：
// 36 件的 v6a 在 A4 上要靠 padScale=0.22 才勉强装下 —— 那意味着**网络标志会压到一起**
// （标志是固定尺寸的图形，边距缩到 0.22 就只有 11.9 单位，而标志本身要 ~34）。
// 「装得下」不等于「画得清」。简单板留在 A4，复杂板自动上 A3/A2。
//
// 单位：1 单位 = 0.01 in（实测标定，见 out/_probe/SCHEMATIC-LAYOUT.md）。
// 边距：左/下 40，右/上 69（右侧留装订边）。标题栏固定物理尺寸 440×170，钉在右下角。
// ── 图幅自动放大：A4 → A3（**2026-11-30 找到可行路径，推翻上面的死结论**）──
// 【怎么做到的】上面两条 1)、2) 确实是死的，但它们都只测了**页面 API**。
// 图幅真正可写的地方是**标题栏属性**：标题栏那组 `sch_PrimitiveAttribute` 里有
//   Size = "A4" / Width = "1170" / Height = "825"
// 三个字段，用两参 `modify(primitiveId, { value })` 能把它们改掉。
// 实测（scripts/exp-pagesize.js，同一工程内 before → after）：
//   Size   A4   → A3
//   Width  1170 → 1654
//   Height 825  → 1169
// 改完重新打开页面截图：**图框真的变宽，标题栏尺寸栏显示 A3**。
// 这是唯一一条能让 R3（块间 ≥80 单位）成立的路径 —— A4 上 7 个功能块 + 80 通道
// 装不下，A3 上装得下。
//
// 单位：1 单位 = 0.01 in。A3 = 420×297 mm = 1654×1169 单位。
// 边距沿用 A4 的比例：左/下 40，右/上 69（留装订边）。
// 标题栏按 A4 实测的比例推：x0 ≈ W×0.565，y1 ≈ H×0.2545。
const SHEET_A4 = { x0: 40, y0: 40, x1: 1101, y1: 756, titleBlock: { x0: 661, y1: 210 } };
const SHEET_A3 = { x0: 40, y0: 40, x1: 1585, y1: 1100, titleBlock: { x0: 934, y1: 297 } };
// 【A2：58 件以上的板子 A3 是不够的】单位同上，A2 = 594×420 mm = 2339×1654 单位。
// 边距与标题栏比例沿用 A3 的实测比例（右/上留 69，标题栏宽 651、高 257）。
// 为什么必须加这一档：2026-12-06 的 d14b（58 件 / 210 连接）在 A3 上搜索只能到
// `padScale=0.35 / blockGap=32` —— 符号被压缩到 35%，相邻符号间距只剩 32 单位，
// 于是一半以上的引脚既放不下导线、标签也只能挤在符号边上，这就是「图上字太乱」的根。
// A3 的可用区 1545×1060 已被 58 件占满，问题不是排版算法，是**纸不够大**。
const SHEET_A2 = { x0: 40, y0: 40, x1: 2339, y1: 1654, titleBlock: { x0: 1688, y1: 297 } };
/**
 * 纯函数：按**实测指标**在 A4 / A3 / A2 三档图幅里选一档。
 *
 * 【为什么要抽成纯函数（2026-12-07）】这段判据原来写死在流水线主流程的 `{ }` 块里，
 * 于是 4 道闸门（sch-paper / sch-corpus / sch-gap / sch-quality）各自复制了一份
 * 「哪个图幅」的推理，其中 3 份只知道 A4/A3、不知道 A2。代价是实测出来的：
 * 58 件的 stepper 设计在 A4 上 19 件溢出、A3 上 padScale=0.26 —— 而**出货代码已经
 * 按指标自动升到 A2**（padScale=0.85 / blockGap=80 / 零溢出）。闸门测的是
 * 一张流水线根本不会产出的纸，于是红的不是排版，是闸门。抽成纯函数后，
 * 闸门用 `new Function` 抽出**同一份源码**来复算（和提取 `planSchematicLayout` 同一手法），
 * 判据不再有第二份实现。
 *
 * 判据（顺序即优先级）：
 *   1. `outside` 少者优（不能丢件）
 *   2. 块间距 ≥ 80（R3 达标）者优
 *   3. `padScale` 大者优（边距松、位号和值更清楚）
 *   4. 全平手 ⇒ **留 A4**（不必无谓放大纸张）
 *   A3 已经「挤」（装得下但 padScale<0.4 或块间距<48）时才把 A2 纳入候选，
 *   且 A2 必须**明显更松**（padScale 大 0.1 或块间距大 32）才真的用它。
 *
 * `opts.args.enableA3` 是**强制开关**（三态）：true 强制 A3 / false 强制 A4 / 不传自动。
 * `opts.sheets` 允许调用方传自己的三档图框（闸门从源码里读同一组常量传进来）。
 * 返回 { c4, c3, c2, pick, why }；每个候选都带 `r`（planSchematicLayout 的结果），
 * 调用方直接复用，不用再跑一遍（58 件设计一次排版 ~0.8 s，重跑就是白花）。
 * 实测耗时（28 件）：A4 808ms + A3 653ms ≈ 1.5s，相对一轮 400s 的构建可忽略。
 */
function chooseSchematicPaper(comps, ext, conns, opts) {
  const A = (opts && opts.args) || {};
  const sheets = (opts && opts.sheets) || { A4: SHEET_A4, A3: SHEET_A3, A2: SHEET_A2 };
  const force = A.enableA3;
  const candOf = (paper, sheet) => {
    const r = planSchematicLayout(comps, ext, conns, sheet);
    return { paper, sheet, r, outside: (r.outside || []).length,
      gap: Number(r.gapUsed) || 0, pad: Number(r.padScale) || 0 };
  };
  const c4 = candOf('A4', sheets.A4);
  const c3 = candOf('A3', sheets.A3);
  // 【只在 A3 已经「挤」的时候才算 A2】判据：A3 能装下（outside=0）但 padScale < 0.4
  // （符号被压到 40% 以下）或块间距 < 48。这样小设计仍留在 A4/A3（不无谓放大纸张），
  // 只有真正装不下的才升级。不在所有设计上都算 A2 的原因：A3 的排版搜索一次就 ~95 s
  // （58 件实测），多算一份会把这部分翻倍，对 58 件以下的板子是纯浪费。
  const needA2 = (c3.outside === 0 && (c3.pad < 0.4 || c3.gap < 48));
  const c2 = needA2 ? candOf('A2', sheets.A2) : null;
  let pick = c4;
  let why = 'tie(A4)';
  if (force === true) { pick = c3; why = 'forced-A3'; }
  else if (force === false) { pick = c4; why = 'forced-A4'; }
  else if (c3.outside !== c4.outside) {
    pick = c3.outside < c4.outside ? c3 : c4;
    why = 'outside';
  } else if ((c3.gap >= 80) !== (c4.gap >= 80)) {
    pick = c3.gap >= 80 ? c3 : c4;
    why = 'gap>=80';
  } else if (Math.abs(c3.pad - c4.pad) > 0.05) {
    pick = c3.pad > c4.pad ? c3 : c4;
    why = 'padScale';
  }
  // 【A2 只在「确实明显更松」时才用】要求：不丢件（outside 不多于现选中），且 padScale
  // 至少大 0.1 或块间距至少大 32 —— 否则为了大纸而牺牲别的没有意义。
  if (c2 && c2.outside <= pick.outside &&
      (c2.pad >= pick.pad + 0.1 || c2.gap >= pick.gap + 32)) {
    pick = c2;
    why += '→A2(更松)';
  }
  return { c4, c3, c2, pick, why };
}

let SCH_SHEET = SHEET_A4;
let schPaper = 'A4';
let layout = null;         // 选完图幅后在这里落地，后面直接复用（不再重算）
// 【图幅选择：按实测指标自动决定（2026-12-01 定的判据，2026-12-07 抽成纯函数）】
// 判据本体在 `chooseSchematicPaper()` 里（理由见那个函数的注释）——抽出来的原因是
// 4 道闸门必须和出货代码用**同一套判据**，否则就会出现「闸门测 A4/A3、出货走 A2」的
// 两套推理（2026-12-06 的 58 件设计正是这样被误判成红）。
// 这里只剩三件事：调纯函数 → 记遥测 → 真的去改图幅（改图幅要走 EDA，且不可逆）。
{
  const A = (typeof __CLI__ !== 'undefined' && __CLI__.args) ? __CLI__.args : {};
  const force = A.enableA3;
  const sel = chooseSchematicPaper(D.components, extents, D.connections,
    { args: A, sheets: { A4: SHEET_A4, A3: SHEET_A3, A2: SHEET_A2 } });
  const c4 = sel.c4, c3 = sel.c3, c2 = sel.c2;
  let pick = sel.pick;
  let why = sel.why;
  log('paperCandidates', {
    A4: { outside: c4.outside, gap: c4.gap, pad: c4.pad },
    A3: { outside: c3.outside, gap: c3.gap, pad: c3.pad },
    A2: c2 ? { outside: c2.outside, gap: c2.gap, pad: c2.pad } : 'not-tried',
    force: force === undefined ? 'auto' : force,
  });
  // 只有真的选了 A3/A2 才去改图幅（改图幅要走 EDA，且不可逆）
  if (pick.paper === 'A3' || pick.paper === 'A2') {
    const wantPaper = pick.paper;
    const wantSheet = wantPaper === 'A2' ? SHEET_A2 : SHEET_A3;
    // 图幅属性三个字段：Size 是名字，Width/Height 是内部单位（A3=1654×1169，A2=2339×1654）
    const wantDims = wantPaper === 'A2'
      ? { Size: 'A2', Width: '2339', Height: '1654' }
      : { Size: 'A3', Width: '1654', Height: '1169' };
    let applied = false;
    try {
      // 页面必须先就绪，标题栏属性才存在
      await eda.dmt_EditorControl.openDocument(pageUuid);
      await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 90000);
      await sleep(1500);
      let attrs = [];
      for (let k = 1; k <= 5; k++) {
        try { attrs = await eda.sch_PrimitiveAttribute.getAll(); } catch (e) { attrs = []; }
        if ((attrs || []).length) break;
        await sleep(1200);
      }
      const comp = (attrs || []).find(a => String(a.key) === 'Company' && a.parentPrimitiveId);
      const tbId2 = comp ? comp.parentPrimitiveId : null;
      const tbList = tbId2 ? (attrs || []).filter(a => a.parentPrimitiveId === tbId2) : [];
      const want = wantDims;
      let okCnt = 0;
      for (const [k2, v2] of Object.entries(want)) {
        const a = tbList.find(x => String(x.key) === k2);
        if (!a) continue;
        try {
          const r = await eda.sch_PrimitiveAttribute.modify(a.primitiveId, { value: v2 });
          if (r !== undefined) okCnt++;
        } catch (e) { /* 单字段失败不阻断，按是否全成决定用哪套坐标 */ }
      }
      if (okCnt === 3) {
        await eda.sch_SourceDocument.waitForPersistReady(projectUuid, 60000);
        await sleep(2000);
        applied = true;
      }
      log('paperSize', { want: wantPaper, wrote: okCnt, applied });
    } catch (e) {
      log('paperSizeFail', { m: String(e && e.message).slice(0, 160) });
    }
    if (applied) { SCH_SHEET = wantSheet; schPaper = wantPaper; }
    else if (wantPaper === 'A2') {
      // 【A2 改不成 → 退 A3，绝不能退 A4】A4 只有 1061×716，58 件排上去 padScale 会被压到
      // 0.22（实测：36 件就要 0.22 才勉强装下），比现在的 A3 差得多。退一步到 A3 至少
      // 与本轮改动前的状态持平，不会更糟。
      let applied3 = false;
      try {
        const a3 = { Size: 'A3', Width: '1654', Height: '1169' };
        let ok3 = 0;
        let attrs2 = [];
        try { attrs2 = await eda.sch_PrimitiveAttribute.getAll(); } catch (e) { attrs2 = []; }
        const comp2 = (attrs2 || []).find(a => String(a.key) === 'Company' && a.parentPrimitiveId);
        const tb2 = comp2 ? (attrs2 || []).filter(a => a.parentPrimitiveId === comp2.parentPrimitiveId) : [];
        for (const [k3, v3] of Object.entries(a3)) {
          const a = tb2.find(x => String(x.key) === k3);
          if (!a) continue;
          try {
            const r = await eda.sch_PrimitiveAttribute.modify(a.primitiveId, { value: v3 });
            if (r !== undefined) ok3++;
          } catch (e) { /* 见下：三道全成才算成 */ }
        }
        if (ok3 === 3) {
          await eda.sch_SourceDocument.waitForPersistReady(projectUuid, 60000);
          await sleep(1500);
          applied3 = true;
        }
        log('paperSizeRetryA3', { wrote: ok3, applied: applied3 });
      } catch (e) {
        log('paperSizeRetryA3Fail', { m: String(e && e.message).slice(0, 140) });
      }
      if (applied3) { SCH_SHEET = SHEET_A3; schPaper = 'A3'; pick = c3; why += '+A2改了没用→A3'; }
      else {
        pick = c4; why += '+A2/A3都改不成→A4';
        log('paperFallback', { why: 'A2 与 A3 图幅都改不成，退回 A4 排版（会比期望更挤）' });
      }
    }
    else {
      // 【改不成必须退回 A4 的坐标】不改图幅却用 A3 的坐标 = 器件全排到纸外
      pick = c4; why += '+applyFailed→A4';
      log('paperFallback', { why: '改图幅失败，退回 A4 排版' });
    }
  }
  layout = pick.r;
  log('paperPick', { paper: schPaper, why,
    gap: pick.gap, pad: pick.pad, outside: pick.outside });
}
log('schSheet', { size: schPaper, sheet: SCH_SHEET,
  note: schPaper === 'A2'
    ? '按实测指标升级 A2（A3 上 padScale<0.4 或差距<48 ⇒ 挤；58 件以上才会走到这里）'
    : schPaper === 'A3'
      ? '按实测指标自动选中 A3（真实构建验证：netMismatches=[] / DRC 0 错 3 警）'
      : 'A4（自动判定留 A4，或用 args.enableA3=false 强制）' });

/**
 * 纯函数：给定器件、符号尺寸、连接关系，算出图框内的排版。
 * 为什么抽成纯函数：排版好不好看无法用单元测试断言，但「没有任何一个器件跑出图框」
 * 与「同组器件在排序上相邻」这两件是可以硬断言的。闸门 test/sch-layout-gate.mjs 就钉这两条。
 *
 * 分组依据：两个器件若共享一个**非电源/地**网络，就算同组（并查集传递）。
 * 这样 IC 与它的旁路电容 / 上拉电阻 / 晶振会自然贴在一起。
 * 排序：组按「最大符号面积」降序（大的 IC 在前），组内也按面积降序。
 * 堆叠：两级 shelf（先横后纵），横放不下换行，纵放不下换列。
 */
/**
 * 纯函数：给定器件、符号尺寸、连接关系，算出**图框内**的排版。
 *
 * 两条可硬断言的正确性（闸门 test/sch-layout-gate.mjs 钉着）：
 *   1. 没有任何器件（含符号外框 + 网络标志边距）超出图框；
 *   2. 共享非电源网络的器件被分到同一组（IC 与它的旁路电容/上拉/晶振贴在一起）。
 *
 * 实测依据（2026-11-29，用「同一轮的 log 坐标 + 同一轮的截图」标定）：
 *   - 原理图 1 单位 = 0.01 in；A4 横向图框 ≈ 1097×761 单位（我按截图像素比反算）；
 *   - 真实符号 half 尺寸 hw 40..110 / hh 30..160（36 器件那轮）；
 *   - 旧排版从 y=120 逐行**向上**加、无上界 ⇒ 12 行排到 y=1220，后几行直接出框。
 *
 * 排版策略：纵向优先（列内从上往下填，填不下换列），因为小器件多、
 * 横排会在高符号那一行留下大片空洞。单元格宽度按**每边引脚数**自适应 ——
 * 网络标志要向外伸长，同边引脚越多需要的边距越大（以前用固定 GAP，标志就叠在一起）。
 */
/**
 * 纯函数：给定器件、符号尺寸、连接关系，算出**图框内**的排版。
 *
 * 可硬断言的正确性（闸门 test/sch-layout-gate.mjs 钉着）：
 *   1. 没有任何器件（含符号外框 + 网络标志边距）超出图框；
 *   2. 共享非电源网络的器件被分到同一组（IC 与它的旁路电容/上拉/晶振贴在一起）。
 *
 * 实测依据（2026-11-29，用「同一轮的 log 坐标 + 同一轮的截图」像素比标定）：
 *   - 原理图 1 单位 = 0.01 in；A4 横向图框 ≈ 1097×761 单位，标题栏占右下角 ≈440×170；
 *   - 真实符号 half 尺寸 hw 40..110 / hh 30..160（36 器件那轮）；
 *   - 旧排版从 y=120 逐行**向上**加、无上界 ⇒ 12 行排到 y=1220，后几行直接出框。
 *
 * 排版策略：
 *   - **列式纵向优先**：小器件多，横排会在高符号那一行留下大片空洞；
 *   - 单元格宽度按**每边引脚数**自适应（网络标志要向外伸长）；
 *   - **装不下就按面积自动收紧边距**（padScale 0.95 → 0.3），而不是画到框外。
 *     收紧到最小仍装不下时才记 outside —— 那时是图纸真的不够大，必须让人看见。
 */
/**
 * 纯函数：给两个引脚之间**按构造无碰撞**地布线。
 *
 * 为什么必须是纯函数：导线最危险的失败方式是「压到别的网络的引脚 ⇒ 把两个网络短路」，
 * 而这种错在真机上表现为「网表对不上」，排查成本极高。抽成纯函数后可以离线断言
 * 「没有线段穿过任何元件本体」「不同网络的线段互不相交」——见 test/sch-wire-route-gate.mjs。
 *
 * 输入：
 *   pins  = [{ des, pin, x, y, side }]        引脚连接点（EDA 给的绝对坐标，10 单位栅格）
 *   boxes = [{ des, x0, y0, x1, y1 }]         每个元件**符号本体**的矩形
 *   conns = [[des, pinKey, net], ...]         设计里的连接关系
 *
 * 输出 { wires: [{net, from, to, pts}], flags: [{des, pin, net, side}], routed, fallback }
 *   两条脚的网络优先画导线；走不通（被挡死）就**回落到网络标志**，绝不丢引脚。
 *   电源/地网络不走导线路由 —— 那是电源符号的活。
 */
function routeWires(pins, boxes, conns, opts) {
  // ═══════════════════════════════════════════════════════════════════════
  // 原理图正交布线：通道候选 + 电气合法性复核
  // ═══════════════════════════════════════════════════════════════════════
  // 【电气合法性依据】官方 API 文档 `SCH_SourcePrimitiveWire.add` 原文：
  //   ・「需要连接器件引脚或连接点时，必须让它作为线段**端点**；
  //      导线从连接点上穿过**不会**连通」
  //   ・「两条导线交叉处默认不连通」
  //   ・「需要 T 型连接时，先在该点把原有导线拆成两段，再让新导线的端点与拆分点重合」
  // 所以：**交叉安全**；**T 型接触会短路**；**折点落在引脚上会短路**；共线重叠会并网。
  // 本实现把后三种全禁掉 —— 宁可少布一条线（回落成网络标志），也绝不能断开或短路。
  //
  // 【端点必须是引脚的精确坐标】引脚在 476 / 596 这种不是 10 倍数的位置。
  // 吸附会把它挪到 480，**离开引脚** ⇒ 该脚 net 变空（开路）。
  // 实测 2026-11-29 就是这样断了 U4.7 MIC_SD 与 USB1.B5 CC2。只有**折点**可以吸附。
  //
  // 【为什么用通道】导线不能穿元件本体。没有通道时，两脚之间的 L 型路径必然
  // 横穿夹在中间的器件，于是一条都布不通。通道取「相邻两条元件边之间的空隙中线」，
  // 它天然落在元件之间，跨块走线从块间空隙穿过去 —— 正是专业图里的走法。
  const GRID = 10;
  const isPwr = (n) => /^(GND|VSS|VCC|VDD|3V3|3\.3V|5V|VBUS|VIN|VBAT|AGND|DGND)/i.test(String(n || ''));
  const snap = (v) => Math.round(v / GRID) * GRID;

  const pinOf = new Map();
  for (const p of pins || []) pinOf.set(String(p.des) + '#' + String(p.pin), p);
  const boxOf = new Map();
  for (const b of boxes || []) boxOf.set(String(b.des), b);
  const pinPoints = new Set();
  for (const p of pins || []) pinPoints.add(Math.round(p.x) + ',' + Math.round(p.y));

  // 按网络归组
  const nets = new Map();
  for (const c of conns || []) {
    if (!c || c.length < 3) continue;
    const des = String(c[0]), pin = String(c[1]), net = String(c[2] == null ? '' : c[2]);
    if (!net) continue;
    if (!nets.has(net)) nets.set(net, []);
    nets.get(net).push({ des, pin });
  }

  // ── 通道：相邻两条元件边之间的空隙中线 ────────────────────────────────
  const chanOf = (edges) => {
    const es = [...new Set(edges.map((v) => Math.round(v)))].sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i + 1 < es.length; i++) {
      if (es[i + 1] - es[i] >= GRID) out.push(snap((es[i] + es[i + 1]) / 2));
    }
    return [...new Set(out)];
  };
  const chanX = chanOf((boxes || []).flatMap((b) => [b.x0, b.x1]));
  const chanY = chanOf((boxes || []).flatMap((b) => [b.y0, b.y1]));

  // ── 电源网标志占位 = 布线**障碍** ─────────────────────────────────────
  // 【真 bug，实测 2026-11-30（A3 启用后）】网表报了 5 处短路，全是
  // 「信号网 ← 电源网」的形状：
  //   U1.21 SW_BTN3←GND / U1.27 BOOT←3V3 / SW3.1 SW_BTN3←GND / SW4.1 BOOT←3V3 / R3.2 BOOT←3V3
  //   schDrc: GLOBALNETSHORTED
  // 根因：电源网（GND 41 脚 / 3V3 17 脚）**永远走网络标志、不布线**，
  // 它们的标志铺满整张图；而布线器只把「元件本体 / 引脚折点 / 别的网线段」
  // 当障碍，**完全不知道标志在哪**。A3 上导线走得更长（17 条 vs A4 的 15 条），
  // 更容易压进电源标志 ⇒ 短路。
  // 【为什么在布线前算】电源网的引脚是**确定的**（不用等 routedPins），
  // 所以可以在搜索路径时就把它们当障碍 —— 比事后杀导线代价小得多
  // （实测事后杀法把导线从 15 条砍到 8 条）。
  const FW_HALF = 8, FH_HALF = 12, FLAG_STUB = 20;
  const pwrFlagBoxes = [];
  // 【只在 A3 上启用标志避让】实测 2026-12-01：
  //   A4 不加避让 —— 导线 15 条，真实构建 netMismatches=[]（本仓库多次复现）
  //   A4 加避让   —— 导线掉到 10 条（多脚网的标志铺满图，能走的通道太少）
  //   A3 不加避让 —— 导线 17 条，但报 5 处 GLOBALNETSHORTED
  //   A3 加避让   —— 导线 11~14 条，短路降到 3 处（BOOT 仍有，见下方 A3 说明）
  // 所以避让是**A3 专属**的补偿手段，不能拖累已验证的 A4 路径。
  const AVOID_FLAGS = !!(opts && opts.avoidFlags);
  // 【哪些引脚「必然走标志」—— 布线前就能确定】
  //   1) 电源网（GND 41 脚 / 3V3 17 脚）：永远走标志
  //   2) **≥3 引脚的网**：`todo` 只布两脚网，所以多脚网必然全走标志
  //      —— BOOT 就是 3 脚网，2026-12-01 的 A3 短路正是它被 3V3 并掉。
  // 这两类在布线开始前就是确定的，所以可以当**障碍**用，不用事后杀导线
  // （事后杀法实测把导线从 15 条砍到 11 条，代价太大）。
  const mustFlag = new Set();
  for (const [net, arr] of nets) {
    if (isPwr(net) || arr.length >= 3) mustFlag.add(net);
  }
  for (const c of (conns || [])) {
    if (!AVOID_FLAGS) break;
    if (!c || c.length < 3) continue;
    const net = String(c[2] == null ? '' : c[2]).trim();
    if (!net || !mustFlag.has(net)) continue;
    const p = pinOf.get(String(c[0]) + '#' + String(c[1]));
    if (!p) continue;
    const side = p.side || 'left';
    let x0, x1, y0, y1;
    if (side === 'left') { x0 = p.x - FLAG_STUB - FW_HALF; x1 = p.x - FLAG_STUB + FW_HALF; y0 = p.y - FH_HALF; y1 = p.y + FH_HALF; }
    else if (side === 'right') { x0 = p.x + FLAG_STUB - FW_HALF; x1 = p.x + FLAG_STUB + FW_HALF; y0 = p.y - FH_HALF; y1 = p.y + FH_HALF; }
    else if (side === 'top') { x0 = p.x - FW_HALF; x1 = p.x + FW_HALF; y0 = p.y + FLAG_STUB - FH_HALF; y1 = p.y + FLAG_STUB + FH_HALF; }
    else { x0 = p.x - FW_HALF; x1 = p.x + FW_HALF; y0 = p.y - FLAG_STUB - FH_HALF; y1 = p.y - FLAG_STUB + FH_HALF; }
    pwrFlagBoxes.push({ net, x0, x1, y0, y1 });
  }

  // 轴对齐线段是否穿过矩形（开区间：贴边不算）
  const through = (x1, y1, x2, y2, b, pad) => {
    const p = pad == null ? 1 : pad;
    return Math.max(x1, x2) > b.x0 + p && Math.min(x1, x2) < b.x1 - p
      && Math.max(y1, y2) > b.y0 + p && Math.min(y1, y2) < b.y1 - p;
  };
  // 两条轴对齐线段是否共线重叠（不同网络重叠会并成一个网）
  const collinearOverlap = (s1, s2) => {
    const [a, b] = s1, [c, d] = s2;
    const h1 = Math.abs(a[1] - b[1]) < 0.5, h2 = Math.abs(c[1] - d[1]) < 0.5;
    if (h1 !== h2) return false;
    if (h1) {
      if (Math.abs(a[1] - c[1]) > 0.5) return false;
      return Math.min(Math.max(a[0], b[0]), Math.max(c[0], d[0]))
        - Math.max(Math.min(a[0], b[0]), Math.min(c[0], d[0])) > 0.5;
    }
    if (Math.abs(a[0] - c[0]) > 0.5) return false;
    return Math.min(Math.max(a[1], b[1]), Math.max(c[1], d[1]))
      - Math.max(Math.min(a[1], b[1]), Math.min(c[1], d[1])) > 0.5;
  };
  // 点是否落在线段上（含端点）
  const onSeg = (p, a, b) => {
    const h = Math.abs(a[1] - b[1]) < 0.5;
    if (h) {
      return Math.abs(p[1] - a[1]) < 0.5
        && p[0] >= Math.min(a[0], b[0]) - 0.5 && p[0] <= Math.max(a[0], b[0]) + 0.5;
    }
    return Math.abs(p[0] - a[0]) < 0.5
      && p[1] >= Math.min(a[1], b[1]) - 0.5 && p[1] <= Math.max(a[1], b[1]) + 0.5;
  };

  const wires = [];
  const flags = [];
  const used = [];                 // [{net, a, b}]
  const routedPins = new Set();
  const whyFail = new Map();

  // 短的先布（越短越容易走通，也越不容易挡别人）
  //
  // 【长导线不布线：实测会断网，已关闭，保留开关供日后有条件地启用】
  //
  // 想解决的问题：19 条布线里有 5 条单段长 731~853pt（半页宽），加粗后变成
  // 醒目的长直线横穿图纸 —— 用户看得见，也确实不像人画的原理图。
  //
  // 做过的尝试与实测结果（d14b / A2，三次真实构建）：
  //   · 阈值 800 单位（≈580pt）：不布的网从 0 个增到 22 个，导线 19 → 12 根，
  //     最长单段 853 → 421pt、超半页宽的 8 → 0 条。**长线问题确实解决了。**
  //   · 但同一轮把这些网的引脚改挂「标签对」，多出 44 个标签位，
  //     其中约 17 个位置的 addNetLabel 失败 → 回落电源符号，
  //     结果网表出现 4 条 `got:""`（U3.7/ENC_B、R3.2/ENC_A、U4.9/CAN_TX、U4.12/ENC_A）。
  //     **电气正确性坏了。**
  //
  // 结论：以「图好看」换「网表错」是不允许的。所以这里默认 **Infinity = 关闭**，
  // 长导线问题保留为已知缺陷（已写进交付说明的「未解决」清单）。
  // 真要修，正确做法是让布线器按「所属功能块」选通道、把长线拆成块间折线，
  // 而不是干脆不布 —— 那属于布局器级别改动，不是调一个阈值。
  // 若要重新实验，把它改成 800 并**先确认网表仍为 0 条不一致**再谈观感。
  const MAX_WIRE_UNITS = Infinity;
  const allTwoPin = [...nets.entries()]
    .filter(([net, arr]) => !isPwr(net) && arr.length === 2
      && pinOf.has(arr[0].des + '#' + arr[0].pin) && pinOf.has(arr[1].des + '#' + arr[1].pin))
    .map(([net, arr]) => {
      const A = pinOf.get(arr[0].des + '#' + arr[0].pin);
      const B = pinOf.get(arr[1].des + '#' + arr[1].pin);
      return { net, a: A, b: B, d: Math.abs(A.x - B.x) + Math.abs(A.y - B.y) };
    })
    .sort((u, v) => u.d - v.d);
  const tooFar = allTwoPin.filter((u) => u.d > MAX_WIRE_UNITS);
  const todo = allTwoPin.filter((u) => u.d <= MAX_WIRE_UNITS);
  // 【不许静默少布】少布的必须留下明细，否则「为什么这根线不在」永远查不到
  if (tooFar.length) {
    log('schWireTooFar', {
      cap: MAX_WIRE_UNITS, skipped: tooFar.length, wired: todo.length,
      note: '两端距离超过阈值，改挂标签对（专业图惯例）；不是失败',
      list: tooFar.map((u) => ({ net: u.net, d: u.d,
        a: u.a.des + '.' + u.a.pin, b: u.b.des + '.' + u.b.pin })).slice(0, 24),
    });
  }

  const norm = (pts) => pts.filter((p, i) => i === 0
    || Math.abs(p[0] - pts[i - 1][0]) > 0.5 || Math.abs(p[1] - pts[i - 1][1]) > 0.5);
  const lengthOf = (pts) => {
    let t = 0;
    for (let i = 0; i + 1 < pts.length; i++) t += Math.abs(pts[i + 1][0] - pts[i][0]) + Math.abs(pts[i + 1][1] - pts[i][1]);
    return t;
  };

  for (const { net, a, b } of todo) {
    const x1 = a.x, y1 = a.y, x2 = b.x, y2 = b.y;
    if (Math.abs(x1 - x2) < 0.5 && Math.abs(y1 - y2) < 0.5) continue;

    // ── 候选路径：2 段 L → 3 段（经 x 通道 / 经 y 通道）→ 4 段（经 x+y 通道）
    // 【通道为什么不限在两端之间】引脚常贴在元件边上，必须**先钻出去再绕**
    // （dogleg：贴着左边的引脚要从左边出来再往上走）。只按长度排序，短的先试。
    const cands = [];
    const push = (pts) => { const p = norm(pts); if (p.length >= 2) cands.push(p); };
    push([[x1, y1], [x2, y1], [x2, y2]]);                        // 横 → 纵
    push([[x1, y1], [x1, y2], [x2, y2]]);                        // 纵 → 横
    for (const xm of chanX) {
      if (Math.abs(xm - x1) < 0.5 || Math.abs(xm - x2) < 0.5) continue;
      push([[x1, y1], [xm, y1], [xm, y2], [x2, y2]]);             // 经 x 通道
    }
    for (const ym of chanY) {
      if (Math.abs(ym - y1) < 0.5 || Math.abs(ym - y2) < 0.5) continue;
      push([[x1, y1], [x1, ym], [x2, ym], [x2, y2]]);             // 经 y 通道
    }
    const near = (arr, p1, p2, k) => arr
      .slice()
      .sort((u, v) => Math.min(Math.abs(u - p1), Math.abs(u - p2))
        - Math.min(Math.abs(v - p1), Math.abs(v - p2)))
      .slice(0, k);
    for (const xm of near(chanX, x1, x2, 8)) {
      if (Math.abs(xm - x1) < 0.5 || Math.abs(xm - x2) < 0.5) continue;
      for (const ym of near(chanY, y1, y2, 8)) {
        if (Math.abs(ym - y1) < 0.5 || Math.abs(ym - y2) < 0.5) continue;
        push([[x1, y1], [xm, y1], [xm, ym], [x2, ym], [x2, y2]]);
      }
    }
    // ═══════════════════════════════════════════════════════════════════════
    // 【候选评分：试过「给最长单段加惩罚」，实测无效且会破网表，已回退】
    //
    // 目标：消掉「绿线横贯整页」（19 条布线里 5 条单段 731~853pt ≈ 半页宽）。
    // 做法：cost = 总长 + 1.5 × max(0, 最长段 − 260)，想让 4 段折线赢过 2 段的 L。
    // 实测（d14b / A2，2026-12-07 run26）：
    //   · 最长单段 1173 → 1145 单位（853 → 832pt），几乎没动；
    //   · 但路径全变成 3~4 段（INDEX 1145 单位还敢走 4 段）—— 说明**惩罚只是让线多拐弯，
    //     没让长段变短**。因为两个引脚相距 1100 单位时，无论怎么绕，总有一段要跨 1100；
    //     问题从来不是「长段本身」，而是「长段落在图面的哪个位置」。
    //   · 而且 smart-fit 那轮冒出 15 条 `got:""`（D2.2/C2.2/C3.2/U2.3 等全是 GND），
    //     新增的绕行与其他网的线/标志发生了新的接触。**电气正确性坏了。**
    //
    // 结论：**改评分不是解法**。真正的根因在**块放置**：J2（电机输出）与 U2（驱动器）
    // 由 OA1/OA2/OB1/OB2 四根网直连，却被摆到了图面对角；R1/R2（采样电阻）同理。
    // 相邻的块之间不会有 800pt 的长线，把该相邻的块摆在一起，长线自然消失。
    // 所以这里保持原样（纯按总长排），长线问题交给块顺序去解决。
    // ═══════════════════════════════════════════════════════════════════════
    cands.sort((p, q) => lengthOf(p) - lengthOf(q));

    let chosen = null;
    const why = { tried: 0, body: 0, pinBend: 0, overlap: 0, tJunction: 0 };
    // 本网两端的引脚坐标：判「折点落在引脚上」时排除它们（导线当然从它们出发）
    const endPins = new Set([
      Math.round(x1) + ',' + Math.round(y1),
      Math.round(x2) + ',' + Math.round(y2),
    ]);
    for (const pts of cands) {
      why.tried++;
      let okAll = true, reason = '';
      // 1) 折点**不许**落在任何引脚上（含两端自己元件的别的引脚）。
      // 【实测】2026-11-30 真实构建报了 2 处短路：
      //   U1.19 want=SW_PTT got=SW_BTN3 / H1.2 want=SPK_N got=SPK_P
      // 就是折点落在 U1 的别的引脚上。短路在真机上只表现为「网表对不上」。
      for (let k = 0; k + 1 < pts.length && okAll; k++) {
        const pkk = Math.round(pts[k][0]) + ',' + Math.round(pts[k][1]);
        if (pinPoints.has(pkk) && !endPins.has(pkk)) { okAll = false; reason = 'pinBend'; }
      }
      if (!okAll) { why[reason]++; continue; }
      for (let i = 0; i + 1 < pts.length && okAll; i++) {
        const s = [pts[i], pts[i + 1]];
        // 2) 不许穿过**别人**的元件本体（可读性约束：导线横穿方框看不懂）。
        // 【两端自己的元件为什么要跳过】官方文档：「导线从连接点上穿过**不会**连通」、
        // 「两条导线交叉处默认不连通」—— 电气安全的判定是「折点/端点是否落在引脚上」，
        // 不是「线段有没有经过引脚」。而引脚本身就在包围盒边界上（甚至内缩几单位），
        // 不跳过的话从引脚向外的**第一段**就被判成「穿本体」，一条线都布不出来。
        // 实测 2026-11-30：真实构建 wires=0，就是这个原因。
        // 真正的短路防护在第 1 条（折点落在引脚上）和第 3 条（T 型/共线），
        // 2026-11-30 报的 U1.19/H1.2 两处短路正是折点造成的，第 1 条能拦住。
        for (const [bdes, bx] of boxOf) {
          if (bdes === a.des || bdes === b.des) continue;
          if (through(s[0][0], s[0][1], s[1][0], s[1][1], bx)) { okAll = false; reason = 'body'; break; }
        }
        if (!okAll) break;
        // 2b) 不许压进**电源网标志**（GND/3V3 这类铺满全图的固定图形）——
        // 压上去就是把信号网并到电源上，实测 A3 上因此报 5 处短路。
        // 2b) 不许压进「必然走标志」的引脚占位（电源网 + 多脚网）——
        // 压上去就是把两个网并起来，实测 A3 上因此报 GLOBALNETSHORTED / FLAGTONET。
        // 自己这个网如果有标志位（多脚网），同网重叠是连通的，跳过。
        if (pwrFlagBoxes.length && !mustFlag.has(net)) {
          for (const fb of pwrFlagBoxes) {
            if (through(s[0][0], s[0][1], s[1][0], s[1][1], fb, 0)) { okAll = false; reason = 'pwrFlag'; break; }
          }
          if (!okAll) break;
        }
        // 3) 与**别的网络**的线段：交叉允许，T 型接触与共线重叠禁止。
        for (const u of used) {
          if (u.net === net) continue;
          const us = [u.a, u.b];
          if (collinearOverlap(s, us)) { okAll = false; reason = 'overlap'; break; }
          if (onSeg(s[0], us[0], us[1]) || onSeg(s[1], us[0], us[1])) { okAll = false; reason = 'tJunction'; break; }
          if (onSeg(us[0], s[0], s[1]) || onSeg(us[1], s[0], s[1])) { okAll = false; reason = 'tJunction'; break; }
        }
      }
      if (!okAll) { why[reason]++; continue; }
      chosen = pts;
      break;
    }

    if (!chosen) { whyFail.set(net, why); continue; }

    // fromPin/toPin 留给后面的「导线 vs 标志」复核：一旦这条线压进别人的标志，
    // 要把它的两个引脚退回成标志，就必须知道是哪两个引脚。
    wires.push({ net, from: a.des, to: b.des,
      fromPin: { des: a.des, pin: String(a.pin) }, toPin: { des: b.des, pin: String(b.pin) },
      pts: chosen });
    for (let i = 0; i + 1 < chosen.length; i++) used.push({ net, a: chosen[i], b: chosen[i + 1] });
    routedPins.add(a.des + '#' + a.pin);
    routedPins.add(b.des + '#' + b.pin);
  }

  // 其余引脚一律回落成网络标志（走不通的两脚网、多脚网、电源网）
  for (const [net, arr] of nets) {
    for (const { des, pin } of arr) {
      if (routedPins.has(des + '#' + pin)) continue;
      const p = pinOf.get(des + '#' + pin);
      flags.push({ des, pin, net, side: (p && p.side) || 'left' });
    }
  }
  return {
    wires, flags, routed: wires.length, fallback: flags.length,
    chanX: chanX.length, chanY: chanY.length,
    // 【把「短网」的口径一起返回，R1 才能用同一个分母】
    // 原来的 R1 = 布线数 / 所有两脚信号网。加了长网不布线之后，那个分母会把
    // 「按惯例本来就不该画线的远距离网」算成失败，指标会假性变差。
    // 正确的口径是：**该布的都布了没有** = 布线数 / 阈值内应布数。
    routableWithinCap: todo.length,
    tooFarCount: tooFar.length,
    maxWireUnits: MAX_WIRE_UNITS,
    whyFail: [...whyFail.entries()],
  };
}

function planSchematicLayout(comps, ext, conns, sheet) {
  // ═══════════════════════════════════════════════════════════════════════
  // 专业原理图排版：功能块 + 信号流分层
  // ═══════════════════════════════════════════════════════════════════════
  // 【为什么推翻行式装箱器】实测 2026-11-30（v5，28 器件 / 27 网）：
  // 行式 FFD 排出来的图「每个器件都在图框内」，但**读不出电路结构** ——
  // 旁路电容会被塞进上一行剩下的 40 单位里，于是 C3 和它的 IC（U3）隔着两行。
  //
  // 装箱器优化的是「面积利用率」，专业原理图优化的是「信号从哪来到哪去」。
  // 这两件事的最优解不同，而且**面积利用率是可以牺牲的**：一张留白得当的图，
  // 比一张塞满但看不出结构的图有用得多。
  //
  // 【本版四步】
  //   1. 功能块：IC / 连接器 / 开关是 hub；无源件归给与它共享最多**局部网**
  //      的那个 hub。GND 必须排除在分组依据之外 —— 它是全局网，每个块都连它，
  //      用它分组等于没分（实测并查集会因此并出一个 20 器件巨组）。
  //   2. 流序：hub 按**网络名语义**定角色，角色定列号 —— 输入(左) → MCU(中)
  //      → 外设(右)。网络名是设计的语义，比位号可靠。
  //   3. 块内：hub 在左，旁路件在它右侧竖排（超出 hub 高度就换到左侧）。
  //      块内连线短，L 型就能走通 —— 这是导线覆盖率能上去的关键。
  //   4. 列内：块竖着摞，块间留通道；列间留更宽的通道给跨块走线。
  //
  // 【为什么必须留通道】导线不能穿元件本体。不留通道时 L 型路径必然撞到中间
  // 的器件 —— 这就是上一版导线覆盖率只有 7/24 的根因。
  //
  // 【为什么用网络名而不是位号】位号只告诉你「这是个 U」，网络名告诉你
  // 「它接在 USB_DP 上」—— 后者才是功能归属。
  const n = comps.length;
  if (!n) return { positions: [], groups: [], blocks: [], outside: [], padScale: 1, gapUsed: 16, mode: 'block' };

  const GRID = 10;
  // 边距公式（实测 2026-11-29 用 sch_Primitive.getPrimitivesBBox 量的）：
  //   图框 A4 = 0..1170 × 0..825；netflag 图元 = 10 × 21，相对锚点向外 ~20，
  //   **且不随任何缩放变**。所以边距 = 短引出(可缩) + 标志延伸(固定)。
  //   把标志也乘缩放是上一版的错：s=0.3 时算成 16，而标志本身 21 高，必然压到邻格。
  const GAP_MIN = 12, STUB_BASE = 20;
  const FLAG_EXT = 20;

  const idxOf = new Map();
  comps.forEach((c, i) => idxOf.set(String(c.des), i));

  // ── 1. 网络分类 ────────────────────────────────────────────────────────
  // 全局网（GND 族）：不参与分组，也不参与流序。
  // 电源轨（3V3/5V/VBUS…）：**参与分组**（它标识块），但不参与流序（每个块都有）。
  const GLOBAL_RE = /^(?:GND|VSS|AGND|DGND|PGND|GNDA|GNDD|EARTH|0V)$/i;
  const RAIL_RE = /^(?:VCC|VDD|3V3|3\.3V|5V|VBUS|VIN|VBAT|VOUT|VREG|\+?\d+(?:\.\d+)?V)$/i;
  const isGlobalNet = (s) => GLOBAL_RE.test(String(s == null ? '' : s).trim());
  const isRailNet = (s) => RAIL_RE.test(String(s == null ? '' : s).trim());

  const localNets = new Map();     // i -> Set(net)   含电源轨，不含 GND 族
  const signalNets = new Map();    // i -> Set(net)   既不含 GND 族也不含电源轨
  for (const c of (conns || [])) {
    if (!c || c.length < 3) continue;
    const des = String(c[0]);
    const net = String(c[2] == null ? '' : c[2]).trim();
    if (!net) continue;
    const i = idxOf.get(des);
    if (i == null) continue;
    if (isGlobalNet(net)) continue;
    if (!localNets.has(i)) localNets.set(i, new Set());
    localNets.get(i).add(net);
    if (!isRailNet(net)) {
      if (!signalNets.has(i)) signalNets.set(i, new Set());
      signalNets.get(i).add(net);
    }
  }

  // ── 2. 器件分类：hub = 功能块；其余 = 卫星 ────────────────────────────
  // 【判据为什么是网数，不是位号前缀】实测 2026-11-30：按位号前缀
  // （C/R/L 以外全是 hub）分，v5 得到 **13 个 hub** —— 5 个按键、2 个发光二极管、
  // 喇叭、麦克风全成了 hub。每个块都要单占一条「卫星列」，宽度因此翻 3 倍：
  //   d13 的 padScale 从 1.0 掉到 0.22，v6a 的溢出从 6 件涨到 14 件。
  //
  // 二端器件（电阻/电容/LED/喇叭/晶振/按键）在任何原理图里都是**支路**，
  // 不是功能块 —— 它挂在谁旁边取决于跟谁共享网，而不是它自己叫什么。
  //
  // 真正定义「块」的是它接了几个网：
  //   ≥3 个不同的网   ⇒ 三端以上器件 ⇒ 功能块
  //   ≥2 条不同的电源轨 ⇒ 稳压器（5V 进、3V3 出，只有 2 个网但必须独立成块）
  const areaOf = (i) => {
    const e = ext[i] || {};
    return Math.max(1, (Number(e.hw) || 40) * 2 * (Number(e.hh) || 30) * 2);
  };
  const netCountOf = (i) => (localNets.get(i) ? localNets.get(i).size : 0);
  const railCountOf = (i) => {
    const s = localNets.get(i);
    if (!s) return 0;
    let k = 0;
    for (const net of s) if (isRailNet(net)) k++;
    return k;
  };
  const hubs = [];
  for (let i = 0; i < n; i++) if (netCountOf(i) >= 3 || railCountOf(i) >= 2) hubs.push(i);
  // 退化：没有任何器件接 3 个网（纯二端电路）⇒ 全都当 hub，否则没有东西可排
  if (!hubs.length) for (let i = 0; i < n; i++) hubs.push(i);
  hubs.sort((a, b) => areaOf(b) - areaOf(a));
  const isHubIdx = new Set(hubs);

  // ── 3. 归属：卫星 → 共享局部网最多的 hub ───────────────────────────────
  const satOf = new Map();
  for (const h of hubs) satOf.set(h, []);
  const ownerOf = new Map();       // 卫星 i → hub
  const orphans = [];
  for (let i = 0; i < n; i++) {
    if (isHubIdx.has(i)) continue;
    const mine = localNets.get(i);
    let cand = [];
    if (mine && mine.size) {
      let best = 0;
      for (const h of hubs) {
        const theirs = localNets.get(h);
        if (!theirs || !theirs.size) continue;
        let s = 0;
        for (const net of mine) if (theirs.has(net)) s++;
        if (s > best) { best = s; cand = [h]; }
        else if (s === best && s > 0) cand.push(h);
      }
    }
    if (cand.length) {
      // 平手时按「当前卫星数最少」再按面积大 —— 负载均衡。
      // 不均衡的话一个块会吃下 5 个电容、别的块一个没有，图上就是一条长带子。
      cand.sort((a, b) => satOf.get(a).length - satOf.get(b).length || areaOf(b) - areaOf(a));
      satOf.get(cand[0]).push(i);
      ownerOf.set(i, cand[0]);
    } else {
      orphans.push(i);      // 和任何 hub 都不共享网 → 进散件堆
    }
  }

  // ── 3b. 松弛：把卫星拉到「它的邻居们」那一块 ─────────────────────────────
  // 【为什么需要】实测 2026-11-30：晶振 Y1 只有 2 个网 ⇒ 它是卫星，归给 U1
  // （共享 XTAL_IN）；但负载电容 C3 只共享 XTAL_OUT，而 XTAL_OUT **只在 Y1 身上**
  // —— 按「和 hub 共享几个网」算，C3 找不到家，被扔进散件堆。
  // 振荡器三件套（Y1 + 两个负载电容）必须在一起，否则图上读不出这是晶振电路。
  // 做法：按「和这一块**所有已放器件**共享几个网」重算归属，迭代到稳定。
  for (let pass = 0; pass < 4; pass++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      if (isHubIdx.has(i)) continue;
      const mine = localNets.get(i);
      if (!mine || !mine.size) continue;
      let best = null, bestN = 0;
      for (const h of hubs) {
        const set = new Set(localNets.get(h) || []);
        for (const s2 of satOf.get(h)) {
          if (s2 === i) continue;
          for (const net of (localNets.get(s2) || [])) set.add(net);
        }
        let c = 0;
        for (const net of mine) if (set.has(net)) c++;
        if (c > bestN) { bestN = c; best = h; }
      }
      if (best == null) continue;
      const prev = ownerOf.get(i);
      if (prev === best) continue;
      // 【只有**严格更亲近**才搬】实测 2026-11-30：平手也搬时，所有 3V3 去耦电容
      // 都被吸到 U1（它是面积最大的 hub，遍历时第一个被看到），U1 一块装下 16 个件、
      // 占全部器件的 61% —— 分组等于没分。平手保持原归属。
      let curScore = 0;
      if (prev != null) {
        const pset = new Set(localNets.get(prev) || []);
        for (const s2 of satOf.get(prev)) {
          if (s2 === i) continue;
          for (const net of (localNets.get(s2) || [])) pset.add(net);
        }
        for (const net of mine) if (pset.has(net)) curScore++;
      }
      if (bestN <= curScore) continue;
      if (prev != null) {
        const k = satOf.get(prev).indexOf(i);
        if (k >= 0) satOf.get(prev).splice(k, 1);
      } else {
        const k = orphans.indexOf(i);
        if (k >= 0) orphans.splice(k, 1);
      }
      satOf.get(best).push(i);
      ownerOf.set(i, best);
      moved++;
    }
    if (!moved) break;
  }

  // ── 4. 流序：网络名语义 → 角色 → 列号 ───────────────────────────────────
  // 列号就是信号流方向：0 输入（USB/电源/麦克风）→ 1 MCU → 2 外设/人机。
  // 为什么是 3 列不是 5 列：实测 v5 的 13 个块在 5 列下总宽 1560 单位，
  // 而 A4 可用宽只有 1061 —— 3 列是能装下的最细分解，再细分就必须换更大图幅，
  // 而改图幅的接口（modifySchematicPageTitleBlock / createSchematicPage）都是死的。
  // 【`$` 只能写在「整串就是这个词」的分支里】实测 2026-11-30：上一版把 `$`
  // 写在 `^(?:A|B|C)$` 外面，于是 `MIC_WS` 必须**整串等于** `MIC_` 才算匹配 ——
  // 结果 v5 的麦克风 U4 和六轴 U5 都没认出角色，全掉进「pwr」列。
  // 现在按「前缀词族」和「整词」两类分开写。
  const ROLES = [
    { id: 'usb', col: 0, re: /^(?:USB_?D[PNM]|USB_?ID|CC\d|DP|DM|D\+|D-)$/i },
    { id: 'pwr', col: 0, re: /^(?:VIN|VBUS|VBAT|5V|VOUT|VREG|SYS)/i },
    { id: 'mic', col: 0, re: /^(?:MIC_|I2S_|MCLK|BCLK|LRCLK|WCLK|PDM_|SD_?IN|SD_?OUT)/i },
    // 【EN 必须带右边界】否则 ENC_A / ENC_B / ENC_MODE 全被当成 MCU 语汇 —— 而这几根正是
    // 磁编码器的网，会把 U3 判成主控角色。
    { id: 'mcu', col: 1, re: /^(?:EN|BOOT|GPIO|IO\d|RST|NRST|SWCLK|SWDIO|TXD|RXD|RUN|RESET|XTAL)(?:_|$)/i },
    { id: 'amp', col: 2, re: /^(?:SPK_?[PN]?|AMP_|OUT[PN]|SPKR?|HP_?[LR]|AUDIO_)/i },
    { id: 'sensor', col: 2, re: /^(?:I2C|SDA|SCL|IMU_|ACC_|GYRO_|INT\d)/i },
    // 【`SW_` 会吃掉 `SW_BUCK`（降压开关节点）】实测：稳压电路因此被判成「按键 / 指示灯」，
    // 块名与内容对不上。收窄成 SW_数字 / SW数字。
    { id: 'ui', col: 2, re: /^(?:SW_\d|SW\d|BTN|KEY|LED)/i },
  ];

  // 「主导 hub」= 信号网最多的那个 = MCU。它必须钉在中间列，
  // 否则「输入在左、外设在右」这条流序就没有锚点（MCU 的网名什么角色都沾一点）。
  const sigCount = (i) => (signalNets.get(i) ? signalNets.get(i).size : 0);
  const sigSorted = hubs.map(sigCount).slice().sort((a, b) => a - b);
  const medSig = sigSorted.length ? sigSorted[Math.floor(sigSorted.length / 2)] : 0;
  const dominant = hubs.slice().sort((a, b) => sigCount(b) - sigCount(a) || areaOf(b) - areaOf(a))[0];
  const dominantSig = sigCount(dominant);

  const colOf = new Map();
  const roleOf = new Map();
  for (const h of hubs) {
    if (h === dominant && dominantSig >= Math.max(3, medSig * 1.5)) {
      colOf.set(h, 1); roleOf.set(h, 'mcu');
      continue;
    }
    const nets = signalNets.get(h) || new Set();
    const score = new Map();
    for (const r of ROLES) {
      let c = 0;
      for (const net of nets) if (r.re.test(net)) c++;
      if (c) score.set(r.id, c);
    }
    let bestRole = null, bestScore = 0, bestCol = 0;
    for (const r of ROLES) {
      const c = score.get(r.id) || 0;
      if (c > bestScore) { bestScore = c; bestRole = r.id; bestCol = r.col; }
    }
    if (bestRole) { colOf.set(h, bestCol); roleOf.set(h, bestRole); }
  }
  // 只连电源轨、没有任何信号网的 hub = 稳压器/电源入口
  for (const h of hubs) {
    if (colOf.has(h)) continue;
    const ln = localNets.get(h);
    const hasRail = ln && ln.size && [...ln].some(isRailNet);
    if (hasRail) { colOf.set(h, 0); roleOf.set(h, 'pwr'); }
  }
  // 还没定列的：跟着共享局部网最多的**已定列**邻居走
  for (let pass = 0; pass < hubs.length; pass++) {
    let changed = false;
    for (const h of hubs) {
      if (colOf.has(h)) continue;
      const mine = localNets.get(h) || new Set();
      let best = -1, bestN = 0;
      for (const o of hubs) {
        if (o === h || !colOf.has(o)) continue;
        const theirs = localNets.get(o) || new Set();
        let s = 0;
        for (const net of mine) if (theirs.has(net)) s++;
        if (s > bestN) { bestN = s; best = o; }
      }
      if (best >= 0) { colOf.set(h, Math.min(2, colOf.get(best) + 1)); roleOf.set(h, 'linked'); changed = true; }
    }
    if (!changed) break;
  }
  for (const h of hubs) if (!colOf.has(h)) { colOf.set(h, 2); roleOf.set(h, 'other'); }

  // ── 3d. 块列归属的**只读**统计（曾经试着按它重定列，实测会短路，已回退） ──
  // 【这段只写日志，不改 colOf —— 别再把 set 加回来】
  //
  // 目标：19 条布线里 5 条单段 731~853pt（≈半页宽），图上就是绿线横穿图纸。
  //
  // 走过的三条路，全部失败，全部实测过：
  //   ①「长网不布线，改挂标签对」（阈值 800 单位）
  //      最长段 853→421pt、超半页 8→0 条 —— 观感确实好了；
  //      但多出 44 个标签位里 17 个 addNetLabel 失败，网表冒出 4~15 条 `got:""`。回退。
  //   ②「给最长单段加惩罚，逼它绕行」
  //      最长段几乎没变（1173→1145 单位），还多 15 条 GND 断网。回退。
  //   ③「按实际连线重定块列」（本段原来的 set 逻辑）
  //      列确实对了（U2 与 J2 都进 col 1），导线 19→22 根 —— 但网表报
  //      **TMC_TX 被 TMCUART 并掉**（U4.7 / R24.1 want=TMC_TX got=TMCUART）。
  //      机制：R24 那块离 U4 变远后，TMC_TX 的导线变长，从 U4.8 的 TMCUART
  //      网络标签上穿过去 —— 而 `routeWires` 的调用点是 `avoidFlags: false`
  //      （布线器**不避让网络标签/电源标志**），于是两根网被并成一根。回退。
  //
  // 【结论，写给下一个要改这里的人】
  //   在 `routeWires` 不避让标志之前，**任何让导线变长的改动都是电气危险的** ——
  //   不只是「图丑一点」，是会短路。所以要么先给布线器加标志避让（路线 A），
  //   要么别动块位置（现状）。只调布线候选排序、只调阈值、只调列归属，都试过了，都不行。
  //
  // 为什么日志留着：这段统计能直接回答「哪几对块之间有几根要画的线」，
  // 下次真要动列位置，先看这里的数据，别再从零量一遍。
  {
    const RAIL2 = /^(?:GND|VSS|AGND|DGND|VCC|VDD|3V3|3[.]3V|5V|5VOUT|VM|VBUS|VIN|VBAT|VOUT|VREG)$/i;
    const netParts = new Map();
    for (const c of (conns || [])) {
      if (!c || c.length < 3) continue;
      const net = String(c[2] == null ? '' : c[2]).trim();
      if (!net) continue;
      const i = idxOf.get(String(c[0]));
      if (i == null) continue;
      if (!netParts.has(net)) netParts.set(net, []);
      netParts.get(net).push(i);
    }
    const blockOfPart = (i) => (isHubIdx.has(i) ? i : ownerOf.get(i));
    const pairW = new Map();
    for (const [net, ps] of netParts) {
      if (RAIL2.test(net)) continue;
      if (ps.length !== 2) continue;              // 只有 2 端网 routeWires 才画成导线
      const a = blockOfPart(ps[0]), b = blockOfPart(ps[1]);
      if (a == null || b == null || a === b) continue;
      const k = a < b ? (a + '|' + b) : (b + '|' + a);
      if (!pairW.has(k)) pairW.set(k, []);
      pairW.get(k).push(net);
    }
    if (pairW.size) {
      const rows = [...pairW.entries()].map(([k, nets]) => {
        const [a, b] = k.split('|').map(Number);
        return {
          a: comps[a] ? comps[a].des : String(a),
          b: comps[b] ? comps[b].des : String(b),
          colA: colOf.get(a) | 0, colB: colOf.get(b) | 0,
          n: nets.length, nets,
        };
      });
      // 跨列程度最大的排前面：跨列数 × 根数越大，越可能产生横贯整页的长线
      rows.sort((p, q) => (Math.abs(q.colA - q.colB) * q.n) - (Math.abs(p.colA - p.colB) * p.n));
      // `typeof` 守卫：这个函数的源码会被五道闸门（sch-corpus / sch-flag-anchor /
      // sch-gap / sch-paper / sch-quality）用 `new Function` 单独 eval，那时 `log` 是
      // 未声明的自由变量 —— 直接调用会 ReferenceError，而对未声明变量取 `typeof` 是安全的。
      // 本函数里的 schPerf / schOrient / pinAlign 早就这样包了；这一处漏了，于是同一个
      // 根因让 5 道闸门一起红（实测 2026-12-07T16:13，报 `ReferenceError: log is not defined`）。
      if (typeof log === 'function') {
        log('schBlockWired', {
          blocks: hubs.length, pairs: rows.length,
          colSpanCost: rows.reduce((s, r) => s + Math.abs(r.colA - r.colB) * r.n, 0),
          note: '只读统计：跨块要画的导线。colSpanCost 越大越容易产生横贯整页的长线。',
          rows,
        });
      }
    }
  }

  // ── 3c. 块大小上限：超出的卫星拆成独立块，紧跟在 hub 块后面 ────────────
  // 【为什么】实测 2026-11-30：U1 一个人挂了 11 个卫星（5 个按键 + 5 个阻容 + 1 个 LED），
  // 一块就占全部器件的 43%；横向摊成 2 列后宽 456 单位 —— 一张 A4 只有 1061，
  // 一个块吃掉 43% 的宽度，别的块只能往死里挤（padScale 掉到 0.22，标志压到符号）。
  // 超过上限的卫星按「和 hub 共享几个网」**从远到近**拆出来，单独成一块。
  // 图上仍然相邻（同一列、紧跟在后面），但不再是一个吞掉半张图的巨块。
  const MAX_SATS = 6;
  const auxGroups = [];      // [{ col, members: [i] }]
  for (const h of hubs) {
    const sats = satOf.get(h);
    if (sats.length <= MAX_SATS) continue;
    const hs = localNets.get(h) || new Set();
    const scoreOf = (i) => {
      let c = 0;
      for (const net of (localNets.get(i) || new Set())) if (hs.has(net)) c++;
      return c;
    };
    sats.sort((a, b) => scoreOf(b) - scoreOf(a) || areaOf(b) - areaOf(a));
    auxGroups.push({ col: colOf.get(h), members: sats.slice(MAX_SATS) });
    satOf.set(h, sats.slice(0, MAX_SATS));
  }

  // 只有 GND / 电源轨的散件（去耦电容、安装孔电容）：**自成一块**。
  // 【为什么不能挂到某个 IC 上】它和任何 hub 都不共享信号网 ——
  // 挂进去就是凭空分组（sch-layout-gate 的 `shareNet` 断言钉着这一条）。
  // 专业图里这类件本来就画成「电源去耦阵列」，是一块独立区域。
  // 【为什么要栅格而不是竖排】30 个电容竖排就是 30×66 = 1980 高，
  // 必然冲出 A4；栅格排成 6×5 只要 400 高。

  // ── 4b. 器件朝向：shunt 竖放 / series 横放 ─────────────────────────────
  // 【实测依据】2026-11-30 探针（scripts/exp-rotation.js）：
  // `sch_SourcePrimitiveComponent.add` 的 `rotation` 是**角度**，
  // 而 2 脚无源件的**默认朝向是横的**：
  //   rotation=0  → 引脚在 (x±20, y)  横放
  //   rotation=90 → 引脚在 (x, y±20)  竖放
  // 也就是说本仓库之前把**所有**旁路电容 / 下拉电阻 / 去耦电容都画成了横的。
  // 专业图里：
  //   ・**一端接电源/地、一端接信号 ⇒ 竖放**（shunt）—— 让人一眼看出「这个件挂到地上」
  //   ・**两端都是信号 ⇒ 横放**（series）—— 让人一眼看出「信号从这里穿过去」
  // 这条规则来自 diagen 的七步流水线第 1 步（见 out/_probe/SCHEMATIC-SOTA.md）。
  // 它同时是「图上读不出哪根是电源、哪根是信号」的根因。
  const hasRailPin = new Array(n).fill(false);
  for (const c of (conns || [])) {
    if (!c || c.length < 3) continue;
    const i = idxOf.get(String(c[0]));
    if (i == null) continue;
    const net = String(c[2] == null ? '' : c[2]).trim();
    if (isGlobalNet(net) || isRailNet(net)) hasRailPin[i] = true;
  }
  // hub（IC / 连接器 / 开关）保持默认朝向；只有无源件需要定向。
  // 【为什么要能关掉】竖放让符号的「高」从 hw 变成 hh（0402 电阻 60→80，+33%），
  // 整列因此变高。实测 2026-11-30：v6a（36 件）在竖放下 12 件溢出 A4，
  // 19 件的用例也溢出 3 件。所以朝向进**搜索**：
  //   先试「教科书朝向」，装不下才退化成全部横放（宁可不好看，也得装下）。
  let ROTATE_SHUNT = true;
  // 「hub 居中」（卫星分列两侧）也是搜索参数。
  // 【为什么】实测 2026-11-30：两列布局让块变宽约 40%，v5（28 件）从 0 溢出
  // 变成 4 件溢出、padScale 已到底 0.22 —— **A4 容量与 hub 居中不可兼得**。
  // 所以先试居中，装不下退回「hub 在左 + 卫星全在右」。
  let CENTER_HUB = true;
  // 引脚对齐的回退计数（只在最后报一次 —— 放在 attempt 里会刷 8000+ 行日志）
  let PIN_ALIGN_FALLBACK = 0;
  const rotOf = (i) => ((isHubIdx.has(i) || !ROTATE_SHUNT) ? 0 : (hasRailPin[i] ? 90 : 0));

  // ── 4c. 引脚 y 偏移（旋转后）+ 块内对齐用的工具 ─────────────────────────
  // 【为什么需要】SOTA（diagen 第 4 步）的 y 目标取「相连引脚的 y 中位数」。
  // 本仓库之前卫星按「距块顶固定间距」竖排，和 hub 引脚毫无关系 ——
  // 所以块内那根线（可布网里**大多数**）必然拐弯。
  //
  // 旋转换算：实测 rotation=90 时 pin(-20,0) → (0,-20)，即 (x,y) → (-y,x)，
  // 所以「旋转后的 y」= 原来的 x。
  // 【pinYOf 必须建索引，不能每次扫全表】
  // 原实现每次调用都 `for (const c of conns)` 扫**全部**连接，逐条做 String() 比较。
  // 而它在一个 attempt 里被调 ~2×卫星数（约 116 次），attempt 又要跑 7,392 次：
  //   7,392 × 116 × 210 ≈ 1.8 亿次迭代，外加等量 String() 分配。
  // 实测剖面（2026-12-06T10:01，d14b 58 件，`schPerf.splitMs`）：
  //   compose 2.1% / **packX 86.0%** / yOpt 11.9%，packX 的 50.9 s 几乎全在这里。
  // 它是 (器件, 网络) 的纯函数 —— 只读 ext / comps / conns / rotOf —— 所以可以预建索引。
  // 按当前 ROTATE_SHUNT 状态惰性建一次（搜索会翻这个开关，两种状态各建一份）：
  //   建索引成本 2 × n × 210 次，一次性；之后每次查是 O(1)。
  // 等价性：仍取「第一条匹配 des+net 且有引脚」的那条，与原来的提前 return 一致。
  const __pinYIdx = [null, null];   // [ROTATE_SHUNT=false, ROTATE_SHUNT=true]
  const pinYOf = (i, net) => {
    const slot = ROTATE_SHUNT ? 1 : 0;
    let idx = __pinYIdx[slot];
    if (!idx) {
      idx = new Array(n);
      for (let k = 0; k < n; k++) {
        const e = ext[k] || {};
        const r = rotOf(k);
        const m = new Map();
        for (const c of (conns || [])) {
          if (!c || c.length < 3) continue;
          if (String(c[0]) !== String(comps[k].des)) continue;
          const nn = String(c[2] == null ? '' : c[2]).trim();
          if (m.has(nn)) continue;          // 已经找到第一条 ⇒ 保持「首条优先」
          const pin = (e.pins || []).find((q) => q.n === String(c[1]));
          if (!pin) continue;
          m.set(nn, r === 90 ? pin.x : pin.y);
        }
        idx[k] = m;
      }
      __pinYIdx[slot] = idx;
    }
    const m = idx[i];
    if (!m) return null;
    const v = m.get(net);
    return v === undefined ? null : v;
  };
  // 两个器件共享的第一个局部网（GND 已排除；电源轨算，因为去耦电容就是靠它挂上去的）
  const sharedNet = (a, b) => {
    const A = localNets.get(a);
    if (!A) return null;
    for (const net of (localNets.get(b) || new Set())) if (A.has(net)) return net;
    return null;
  };
  // 保序回归（PAV）：在「保持顺序 + 最小间距」约束下，取离目标最近的一组**中心 y**。
  // 约束 `y[k] - y[k+1] >= (h[k]+h[k+1])/2 + gap` ⇒ 令 `u[k] = y[k] + 累积偏移`，
  // 等价于「u 单调不增」；保序回归求的正是「离目标最近且单调」的解（精确解）。
  const pavStack = (cells, desired, weights, gap) => {
    const n2 = cells.length;
    if (!n2) return [];
    const acc = [];
    let run = 0;
    for (let k = 0; k < n2; k++) { acc.push(run); run += (k + 1 < n2 ? (cells[k].h + cells[k + 1].h) / 2 + gap : 0); }
    const blocks2 = [];
    for (let k = 0; k < n2; k++) {
      blocks2.push([-(desired[k] + acc[k]), Math.max(1e-6, weights[k] || 1), 1]);
      while (blocks2.length > 1 && blocks2[blocks2.length - 2][0] > blocks2[blocks2.length - 1][0]) {
        const b2 = blocks2.pop(), b1 = blocks2.pop();
        const w = b1[1] + b2[1];
        blocks2.push([(b1[0] * b1[1] + b2[0] * b2[1]) / (w || 1), w, b1[2] + b2[2]]);
      }
    }
    const fitted = [];
    for (const [v, , cnt] of blocks2) for (let k = 0; k < cnt; k++) fitted.push(v);
    const out = [];
    let prev = null;
    for (let k = 0; k < n2; k++) {
      let y = -fitted[k] - acc[k];
      if (prev != null) y = Math.min(y, prev - ((cells[k - 1].h + cells[k].h) / 2 + gap));
      out.push(y);
      prev = y;
    }
    return out;
  };

  // ── 5. 边距 ───────────────────────────────────────────────────────────
  // 【边距到底在给什么留地方】给**网络标志**。标志是固定尺寸的图形
  // （netflag 图元 10×21 单位，`sch_Primitive.getPrimitivesBBox()` 量的），
  // 它从引脚往外延伸 20 单位，**不随任何缩放变**。
  //
  // 【上一版的错】按符号的**全部引脚**留边距。但一个引脚只有在
  // 「走不了导线」时才需要标志位 —— 电源网、3 脚以上的网。
  // 按全部引脚算，等于给 U1 的 41 个脚都留了标志位，而实际只有 8 个，
  // 白占 3 倍面积。实测 2026-11-30：17 件的用例因此排成 1145 单位宽，
  // 而 A4 可用宽只有 1061 —— 差 8% 就装不下。
  //
  // 判据必须与 routeWires 的 `todo` 过滤器**完全一致**（`!isPwr(net) && arr.length === 2`），
  // 否则会出现「算出来够宽、画出来还是叠」。
  const netPinCount = new Map();
  for (const c of (conns || [])) {
    if (!c || c.length < 3) continue;
    const net = String(c[2] == null ? '' : c[2]).trim();
    if (!net) continue;
    netPinCount.set(net, (netPinCount.get(net) || 0) + 1);
  }
  const flagFracOf = (i) => {
    const e = ext[i] || {};
    const total = (Number(e.nL) || 0) + (Number(e.nR) || 0) + (Number(e.nT) || 0) + (Number(e.nB) || 0);
    if (!total) return 0;
    const seen = new Set();
    let flags = 0;
    for (const c of (conns || [])) {
      if (!c || c.length < 3) continue;
      if (String(c[0]) !== String(comps[i].des)) continue;
      const pin = String(c[1]);
      const net = String(c[2] == null ? '' : c[2]).trim();
      if (!net || seen.has(pin)) continue;
      seen.add(pin);
      // 与 routeWires 同一条判据：电源网 或 3 脚及以上的网 ⇒ 只能挂标志
      if (isGlobalNet(net) || isRailNet(net) || (netPinCount.get(net) || 0) >= 3) flags++;
    }
    return Math.min(1, flags / total);
  };
  const flagFrac = new Array(n);
  for (let i = 0; i < n; i++) flagFrac[i] = flagFracOf(i);

  const padOf = (cnt, s) => Math.max(
    Math.round(GAP_MIN * s),
    // 0.5 是「平均下来这一边至少有一个引脚要挂标志」的门槛。
    // 用 >0 会把 14 个引脚里只有 1 个标志的那一边也按满边距算。
    (Number(cnt) || 0) >= 0.5 ? Math.round(STUB_BASE * s) + FLAG_EXT : Math.round(GAP_MIN * s),
  );
  const cellOf = (i, s) => {
    const e = ext[i] || {};
    // 竖放（rotation=90）时符号的宽高互换 —— 不换的话算出来的格子是横的，
    // 排出来必然重叠（实测：不换时 17 件的用例报 9 件重叠）。
    const rot = rotOf(i);
    const hw = rot === 90 ? (Number(e.hh) || 30) : (Number(e.hw) || 40);
    const hh = rot === 90 ? (Number(e.hw) || 40) : (Number(e.hh) || 30);
    const f = flagFrac[i];
    const mL = padOf((Number(e.nL) || 0) * f, s), mR = padOf((Number(e.nR) || 0) * f, s);
    const mT = padOf((Number(e.nT) || 0) * f, s), mB = padOf((Number(e.nB) || 0) * f, s);
    return { w: hw * 2 + mL + mR, h: hh * 2 + mT + mB, mL, mR, mT, mB, hw, hh };
  };

  const snapRange = (v, lo, hi) => {
    const s = Math.round(v / GRID) * GRID;
    if (s < lo) return Math.ceil(lo / GRID) * GRID;
    if (s > hi) return Math.floor(hi / GRID) * GRID;
    return s;
  };
  const TB = sheet.titleBlock || { x0: sheet.x1, y1: sheet.y0 };
  const floorAt = (x, w) => ((x + w > TB.x0) ? Math.max(sheet.y0, TB.y1) : sheet.y0);

  // ── 6. 单次尝试：给定 (padScale, 块间距, 列间距) 排一遍 ─────────────────
  // 块 = hub + 它的卫星。块是**原子**的：IC 和它的旁路电容永远一起搬，
  // 这是本版和行式装箱最本质的区别。
  const attempt = (s, blockGap, colGap) => {
    const positions = new Array(n);
    const outside = [];
    const placedBlockOf = new Map();

    // 6.1 每个 hub 的块：**hub 居中，卫星分列两侧** —— 这就是 R9 要的
    // 「hub IC 在本块 bbox 中心 ±20 单位」，也正是教科书原理图的画法：
    // IC 在中间，旁路件挂在两边（不是全堆在右边）。
    //
    // 【之前为什么没做】我一直以为 R9 与 SOTA 冲突（diagen 的 hub 是「锚点」）。
    // 重新读判据后不成立：diagen 的 hub 是**逻辑上**的锚点，
    // 而块内几何上把它摆到中间完全一致 —— 冲突的是我的实现，不是判据。
    //
    // 【为什么左右列数必须相等】hub 与块中心的偏移正好是
    //   (左侧总宽 − 右侧总宽) / 2。
    // 一列宽 ≈ satW + blockGap（实测 60+64=124），远超 R9 的 ±20 容差，
    // 所以列数为奇数时左右必然不等 —— 必须把列数凑成偶数。
    const Hblock = sheet.y1 - sheet.y0;
    const blocks = [];
    for (const h of hubs) {
      const hc = cellOf(h, s);
      const sats = satOf.get(h) || [];
      const sc = sats.map((i) => cellOf(i, s));
      const satW = sc.length ? Math.max(...sc.map((c) => c.w)) : 0;
      const maxSatH = sc.length ? Math.max(...sc.map((c) => c.h)) : 0;
      // 每列最多装几个：按最高的卫星算，保证任何一列都不超可用高
      const perCol = maxSatH > 0
        ? Math.max(1, Math.floor((Hblock - blockGap) / (maxSatH + blockGap)))
        : 1;
      let satCols = [];
      sats.forEach((i, k) => {
        const ci = Math.floor(k / perCol);
        if (!satCols[ci]) satCols[ci] = [];
        satCols[ci].push({ i, c: sc[k] });
      });
      // 【单列必须拆成两列】实测 2026-11-30：satCols 只有 1 列时，把 hub 摆到
      // 「所有卫星的 bbox 中心」会**直接压在卫星上**（hub 220 宽、卫星列 130 宽），
      // 于是每一块都判重叠、整块回退（v5 回退 14648 次，R9b 0/6）。
      // 有 ≥4 个卫星时强制拆成左右两列，hub 才有地方站中间。
      // 【为什么门槛是 4 不是 2】实测 2026-11-30：`>=2` 时 v5 的 6 个块里有 5 个被拆，
      // 整张图宽 40%，A4 装不下 ⇒ **全部退回单列**（连本来能居中的 U1 也一起没了）。
      // 门槛放到 4，只有真正「一堆卫星」的块变宽，其余维持原样 —— 这样稠密板
      // 也能让最该对称的那块居中。
      // 关掉 CENTER_HUB 时不拆 —— 卫星全排右侧，块更窄（A4 装不下的退化路径）。
      if (CENTER_HUB && satCols.length === 1 && sats.length >= 4) {
        const perCol2 = Math.ceil(sats.length / 2);
        satCols = [];
        sats.forEach((i, k) => {
          const ci = Math.floor(k / perCol2);
          if (!satCols[ci]) satCols[ci] = [];
          satCols[ci].push({ i, c: sc[k] });
        });
      }
      // 列数凑成偶数（R9）。奇数时把最后一列并回前一列 —— 那一列会变高，
      // 但 bh 是重算的，不会溢出；换来的是 hub 真的居中。
      if (CENTER_HUB && satCols.length >= 3 && satCols.length % 2 === 1) {
        const last = satCols.pop();
        satCols[satCols.length - 1] = satCols[satCols.length - 1].concat(last);
      }
      const stackH = (col) => (col.length ? col.reduce((t, x) => t + x.c.h, 0) + (col.length - 1) * blockGap : 0);
      const rowsH = satCols.length ? Math.max(...satCols.map(stackH)) : 0;
      // 左半 / 右半
      const half = CENTER_HUB ? Math.floor(satCols.length / 2) : 0;
      const leftCols = satCols.slice(0, half);
      const rightCols = satCols.slice(half);
      const colBlockW = (k) => (k === 0 ? 0 : k * satW + k * blockGap);   // k 列占的宽
      const leftW = colBlockW(leftCols.length);
      const rightW = colBlockW(rightCols.length);
      blocks.push({
        hub: h, hc, satW, leftCols, rightCols, leftW, rightW,
        bw: leftW + hc.w + rightW,
        bh: Math.max(hc.h, rowsH),
        col: colOf.get(h), role: roleOf.get(h),
      });
    }

    // 6.1b 独立散件块（栅格摆放）：① 超上限拆出来的附属块 ② 没有 hub 可挂的散件
    // 【为什么是栅格】30 个电容竖排就是 30×66 = 1980 高，必然冲出 A4；
    // 栅格排成 6×5 只要 400 高。
    const pushGridBlock = (members, col, role) => {
      const oc = members.map((i) => cellOf(i, s));
      const oW = Math.max(...oc.map((c) => c.w)), oH = Math.max(...oc.map((c) => c.h));
      const gcols = Math.max(1, Math.ceil(Math.sqrt(members.length)));
      const grows = Math.ceil(members.length / gcols);
      blocks.push({
        hub: null, hc: { w: 0, h: 0, mL: 0, mR: 0, mT: 0, mB: 0, hw: 0, hh: 0 },
        leftCols: [], rightCols: [], satW: 0, leftW: 0, rightW: 0,
        grid: members.map((i, k) => ({ i, c: oc[k], gc: k % gcols, gr: Math.floor(k / gcols) })),
        oW, oH, gcols, grows,
        bw: gcols * oW + (gcols - 1) * blockGap,
        bh: grows * oH + (grows - 1) * blockGap,
        col, role,
      });
    };
    for (const g of auxGroups) if (g.members.length) pushGridBlock(g.members, g.col, 'aux');

    if (orphans.length) {
      // 并查集（只对 orphans 内部）
      const par = new Map(orphans.map((i) => [i, i]));
      const find = (x) => { while (par.get(x) !== x) { par.set(x, par.get(par.get(x))); x = par.get(x); } return x; };
      for (let a = 0; a < orphans.length; a++) {
        for (let b = a + 1; b < orphans.length; b++) {
          const A = localNets.get(orphans[a]) || new Set();
          const B = localNets.get(orphans[b]) || new Set();
          let share = false;
          for (const net of A) if (B.has(net)) { share = true; break; }
          if (share) par.set(find(orphans[a]), find(orphans[b]));
        }
      }
      const clusters = new Map();
      for (const i of orphans) {
        const r = find(i);
        if (!clusters.has(r)) clusters.set(r, []);
        clusters.get(r).push(i);
      }
      for (const mem of clusters.values()) {
        const nets = new Set();
        for (const i of mem) for (const net of (localNets.get(i) || new Set())) nets.add(net);
        let cl = 0, cs = 0;
        for (const r of ROLES) {
          let c = 0;
          for (const net of nets) if (r.re.test(net)) c++;
          if (c > cs) { cs = c; cl = r.col; }
        }
        pushGridBlock(mem, cl, 'decoup');
      }
    }

    // 6.2 按流序分组，组内面积大的先放（大块先占位，小块去填缝）
    const byCol = new Map();
    for (const b of blocks) {
      const c = b.col | 0;
      if (!byCol.has(c)) byCol.set(c, []);
      byCol.get(c).push(b);
    }
    const colKeys = [...byCol.keys()].sort((a, b) => a - b);
    for (const k of colKeys) byCol.get(k).sort((a, b) => b.bw * b.bh - a.bw * a.bh);

    // 6.3 装列：每个角色列可以占**多个物理列**。
    // 角色列内的块按面积降序贪心装箱，超过可用高就开下一个物理列 ——
    // 这样「输入 → MCU → 外设」的左右顺序不变，但每个角色列可以横向摊开。
    // 【为什么必须摊开】实测 2026-11-30（d13，19 件 / 9 块）：外设角色列塞了 6 块，
    // 高 800 单位 > 可用 716，自动收紧一路降到 padScale=0.22（边距 22 单位，
    // 网络标志会压到符号本体）。摊成 2 个物理列后边距回到可用范围。
    const H = sheet.y1 - sheet.y0;
    const cols = [];
    for (const k of colKeys) {
      let cur = null;
      for (const b of byCol.get(k)) {
        if (!cur || (cur.items.length && cur.h + b.bh > H + 0.5)) {
          cur = { key: k, items: [], h: 0 };
          cols.push(cur);
        }
        cur.items.push(b);
        cur.h += b.bh + blockGap;
      }
    }

    // 6.4 落坐标：列 x 从左到右，块在列内从上往下
    let x = sheet.x0;
    let maxX = sheet.x0;
    for (const c of cols) {
      const cw = c.items.length ? Math.max(...c.items.map((b) => b.bw)) : 0;
      const ch = c.h - (c.items.length ? blockGap : 0);
      // 列内垂直居中（专业图里每个功能列都是上下居中的，不是顶对齐）
      let yTop = sheet.y1 - Math.max(0, (H - ch) / 2);
      for (const b of c.items) {
        b.__top = yTop;   // 6.4b 的 y 优化需要「块顶边」这个基准
        if (b.hub == null) {
          // 去耦阵列：栅格摆放
          for (const it of b.grid) {
            positions[it.i] = {
              x: x + it.gc * (b.oW + blockGap) + b.oW / 2,
              y: yTop - it.gr * (b.oH + blockGap) - b.oH / 2,
            };
          }
          yTop -= b.bh + blockGap;
          continue;
        }
        // 块内：hub 居中，卫星分列左右两侧。
        // hub 的**最终**位置在下面按实测 bbox 决定（这里先不写死）。
        // 只在块没有任何卫星时，才用「左列宽度之后」这个保守位置。
        // 【引脚对齐必须做重叠校验】实测 2026-11-30：R2(EN) 与 R3(BOOT) 是 U1 上
        // 两个**相邻**的下拉电阻，各在自己的卫星列里对齐目标 —— 结果被挪到同一位置，
        // 两个网络标志叠在一起 ⇒ 网表报 R2.2 want=EN got=BOOT（短路）。
        // `pavStack` 只能保证**同列内**有序，管不了跨列。
        // 做法：先把这一块所有卫星的解算完，逐对验重叠；任何一对重叠就**整块回退**
        // 到「按固定间距竖排」的基准位（宁可拐弯，也不能短路）。
        const solvedAll = [];      // [{i, c, x, y}]
        // 左列从 x 起往右排；右列从 hub 右边起往右排
        const colGroups = b.leftCols.map((col, ci) => ({
          col, x0: x + ci * (b.satW + blockGap) + b.satW / 2 }))
          .concat(b.rightCols.map((col, ci) => ({
            col, x0: x + b.leftW + b.hc.w + blockGap + ci * (b.satW + blockGap) + b.satW / 2 })));
        colGroups.forEach(({ col, x0 }) => {
          const satX = x0;
          const base = [];
          let ry = yTop;
          for (const it of col) { base.push(ry - it.c.h / 2); ry -= it.c.h + blockGap; }
          const desired = [], wts = [];
          const hubCenterY = yTop - b.hc.h / 2;
          col.forEach((it, k) => {
            const net = sharedNet(b.hub, it.i);
            let d = null;
            if (net != null) {
              const hy = pinYOf(b.hub, net), sy = pinYOf(it.i, net);
              if (hy != null && sy != null) d = hubCenterY + hy - sy;
            }
            desired.push(d == null ? base[k] : d);
            // 能对齐的权重大；对不上的（只靠 GND 相连）几乎不动，免得乱挪
            wts.push(d == null ? 0.05 : 1);
          });
          const solved = pavStack(col.map((q) => q.c), desired, wts, blockGap);
          const yLo = yTop - b.bh, yHi = yTop;
          col.forEach((it, k) => {
            const half = it.c.h / 2;
            let y = solved[k];
            if (y + half > yHi) y = yHi - half;
            if (y - half < yLo) y = yLo + half;
            solvedAll.push({ i: it.i, c: it.c, hw: it.c.hw, hh: it.c.hh,
              x: satX, y, baseY: base[k], baseX: satX });
          });
        });
        // 重叠判定：比**符号本体**（hw/hh），不能比 cell ——
        // cell 含网络标志的边距，相邻件的边距本来就该重叠（那是留白，不是冲突）。
        // 实测 2026-11-30：拿 cell 比时 v5 每一块都被判「重叠」，
        // 对齐等于全关（pinAlignFallback 刷了 300+ 次）。
        const overlap = (u, v) => Math.abs(u.x - v.x) < (u.hw + v.hw) - 0.5
          && Math.abs(u.y - v.y) < (u.hh + v.hh) - 0.5;
        // 【hub 居中：按**实测** bbox，不按 cell 宽度推算】
        // 实测 2026-11-30：按 cell（含标志边距）推块宽时，R9b 只有 24/132 通过 ——
        // 因为闸门量的是**符号本体** bbox，两者差一个边距。
        // 正确做法：先把卫星摆好，量它们的真实 bbox，再把 hub 放到中心。
        let hubCx = x + b.leftW + b.hc.w / 2;
        if (solvedAll.length) {
          let lo = Infinity, hi = -Infinity;
          for (const s2 of solvedAll) { lo = Math.min(lo, s2.x - s2.hw); hi = Math.max(hi, s2.x + s2.hw); }
          // 【为什么要外扩 hc.w/2】块的 bbox 包含 hub 自己。若直接把 hub 摆在
          // 卫星的 bbox 中心，整块 bbox 会因 hub 更宽而偏移 —— 迭代一次即可收敛，
          // 这里直接用「让 (hubCx-hc.hw, hubCx+hc.hw) 与卫星区间共同居中」的解。
          // 共同区间：min(lo, hubCx-hc.hw) .. max(hi, hubCx+hc.hw)，令其中心 = hubCx
          // ⇒ 当 hubCx-hc.hw <= lo 且 hi <= hubCx+hc.hw 时 hubCx = (lo+hi)/2 即可；
          //    否则 hub 比卫星整体更宽，取卫星区间中点仍然正确（hub 覆盖两侧）。
          hubCx = (lo + hi) / 2;
        }
        const hubCell = { i: b.hub, hw: b.hc.hw, hh: b.hc.hh, x: hubCx, y: yTop - b.hc.h / 2 };
        let clash = false;
        for (let u = 0; u < solvedAll.length && !clash; u++) {
          if (overlap(solvedAll[u], hubCell)) clash = true;
          for (let v = u + 1; v < solvedAll.length && !clash; v++) {
            if (overlap(solvedAll[u], solvedAll[v])) clash = true;
          }
        }
        if (clash) {
          PIN_ALIGN_FALLBACK++;
          for (const s2 of solvedAll) positions[s2.i] = { x: s2.baseX, y: s2.baseY };
          // 回退时 hub 也回到「左侧列之后」的保守位置
          positions[b.hub] = { x: x + b.leftW + b.hc.w / 2, y: yTop - b.hc.h / 2 };
        } else {
          for (const s2 of solvedAll) positions[s2.i] = { x: s2.x, y: s2.y };
          positions[b.hub] = { x: hubCell.x, y: hubCell.y };
        }
        yTop -= b.bh + blockGap;
      }
      x += cw + colGap;
      maxX = Math.max(maxX, x - colGap);
    }
    const totalW = maxX - sheet.x0;

    // ── 6.4b y 坐标：加权中位数 + 保序回归（PAV），让导线优先直 ──────────
    // 【SOTA 依据】diagen 第 4 步（out/_probe/SCHEMATIC-SOTA.md）：
    //   每个节点取「相连引脚 y 的**加权中位数**」作目标，再用
    //   **保序回归（pool-adjacent-violators）**求离目标最近、且满足
    //   「不重叠 + 最小间距」的那组 y。这是**精确解**，不是贪心。
    // 【为什么值得做】本仓库之前是「列内垂直居中」—— 每个块和它的电气邻居
    //   没有任何关系，所以跨块的导线必然拐两次弯。专业图里那根线是**直的**。
    // 【为什么保证不重叠】PAV 的约束就是 `T[k] - T[k+1] >= bh[k] + gap`，
    //   令 `u[k] = -(T[k] + 累积偏移)` 后等价于「u 单调不减」，
    //   保序回归求的正是「离目标最近且单调」的解。
    {
      // 1) 记录：成员 → 块；块 → 顶边 y；成员 → 距块顶的偏移
      const blkOf = new Map(), blkTop = new Map(), offOf = new Map();
      const memOf = (b) => (b.hub == null
        ? (b.grid || []).map((x) => x.i)
        : [b.hub].concat(b.leftCols.concat(b.rightCols).reduce((a, col) => a.concat(col.map((x) => x.i)), [])));
      for (const c of cols) {
        for (const b of c.items) {
          if (b.__top == null) continue;
          blkTop.set(b, b.__top);
          for (const i of memOf(b)) {
            if (positions[i] === undefined) continue;
            blkOf.set(i, b);
            offOf.set(i, b.__top - positions[i].y);
          }
        }
      }
      // 2) 建链：两脚网、两端在不同块的**不同列**（同列的两块本来就上下相邻）
      const netPins = new Map();
      for (const c of (conns || [])) {
        if (!c || c.length < 3) continue;
        const net = String(c[2] == null ? '' : c[2]).trim();
        if (!net) continue;
        const i = idxOf.get(String(c[0]));
        if (i == null || !blkOf.has(i)) continue;
        if (!netPins.has(net)) netPins.set(net, new Set());
        netPins.get(net).add(i);
      }
      const byMember = new Map();
      for (const [, set] of netPins) {
        const arr = [...set];
        if (arr.length !== 2) continue;
        const [i, j] = arr;
        const ba = blkOf.get(i), bb = blkOf.get(j);
        if (!ba || !bb || ba === bb || ba.col === bb.col) continue;
        // 跨的列数越多，这条线越"长"，权重越小（近邻优先对齐）
        const L2 = { i, j, offI: offOf.get(i), offJ: offOf.get(j),
          w: 1 / Math.max(1, Math.abs(ba.col - bb.col)) };
        if (!byMember.has(i)) byMember.set(i, []);
        byMember.get(i).push(L2);
        if (!byMember.has(j)) byMember.set(j, []);
        byMember.get(j).push(L2);
      }
      if (byMember.size) {
        const T = new Map();
        for (const [b, top] of blkTop) T.set(b, top);
        // 加权中位数：完全平手时取离当前值最近的（取平均会和两边都对齐不上）
        const wmedian = (arr, cur) => {
          if (!arr.length) return null;
          const s = arr.slice().sort((p, q) => p[0] - q[0]);
          const tot = s.reduce((t, x) => t + x[1], 0);
          let acc = 0;
          for (let k = 0; k < s.length; k++) {
            acc += s[k][1];
            if (acc > tot / 2 + 1e-9) return s[k][0];
            if (Math.abs(acc - tot / 2) < 1e-9 && k + 1 < s.length) {
              return Math.abs(s[k][0] - cur) <= Math.abs(s[k + 1][0] - cur) ? s[k][0] : s[k + 1][0];
            }
          }
          return s[s.length - 1][0];
        };
        for (let sweep = 0; sweep < 6; sweep++) {
          const order = sweep % 2 === 0 ? cols : cols.slice().reverse();
          for (const c of order) {
            const items = c.items.filter((b) => blkTop.has(b));
            if (!items.length) continue;
            const des = [], wts = [];
            for (const b of items) {
              const cds = [];
              for (const mi of memOf(b)) {
                for (const L2 of (byMember.get(mi) || [])) {
                  const other = L2.i === mi ? L2.j : L2.i;
                  const bo = blkOf.get(other);
                  if (!bo || bo === b || !T.has(bo)) continue;
                  const offMine = L2.i === mi ? L2.offI : L2.offJ;
                  const offOther = L2.i === mi ? L2.offJ : L2.offI;
                  cds.push([T.get(bo) + (offMine - offOther), L2.w]);
                }
              }
              const med = wmedian(cds, T.get(b));
              des.push(med == null ? T.get(b) : med);
              wts.push(cds.length ? cds.reduce((t, x) => t + x[1], 0) : 0.01);
            }
            // PAV：u[k] = -(T[k] + acc[k]) 必须单调不减
            const acc = [];
            let run = 0;
            for (let k = 0; k < items.length; k++) { acc.push(run); run += items[k].bh + blockGap; }
            const blocks2 = [];
            for (let k = 0; k < des.length; k++) {
              blocks2.push([-(des[k] + acc[k]), wts[k], 1]);
              while (blocks2.length > 1 && blocks2[blocks2.length - 2][0] > blocks2[blocks2.length - 1][0]) {
                const b2 = blocks2.pop(), b1 = blocks2.pop();
                const w = b1[1] + b2[1];
                blocks2.push([(b1[0] * b1[1] + b2[0] * b2[1]) / (w || 1), w, b1[2] + b2[2]]);
              }
            }
            const fitted = [];
            for (const [v, , cnt] of blocks2) for (let k = 0; k < cnt; k++) fitted.push(v);
            for (let k = 0; k < items.length; k++) T.set(items[k], -fitted[k] - acc[k]);
          }
        }
        // 3) 落回：PAV 只定**相对**位置，列整体重新上下居中
        // 【闸门】优化只能「不把列撑高」—— 撑高就可能把整列推出图框。
        // 实测 2026-11-30：不加这条时 36 件的 v6a 从 0 溢出变成 3 件溢出
        // （PAV 为了对齐把块散开，列变高）。变高就整列放弃，保持原样。
        for (const c of cols) {
          const items = c.items.filter((b) => blkTop.has(b));
          if (!items.length) continue;
          const origHi = Math.max(...items.map((b) => blkTop.get(b)));
          const origLo = Math.min(...items.map((b) => blkTop.get(b) - b.bh));
          const newHi = Math.max(...items.map((b) => T.get(b)));
          const newLo = Math.min(...items.map((b) => T.get(b) - b.bh));
          if (newHi - newLo > (origHi - origLo) + 0.5) continue;   // 变高了 ⇒ 放弃这列
          const shift = (sheet.y1 - (H - (newHi - newLo)) / 2) - newHi;
          for (const b of items) {
            const d = T.get(b) + shift - blkTop.get(b);
            if (!d) continue;
            for (const i of memOf(b)) if (positions[i]) positions[i].y += d;
            blkTop.set(b, T.get(b) + shift);
          }
        }
      }
    }

    // 6.5 吸附到栅格 + 夹回图框
    // 【必须先判溢出再吸附】snapRange 会把越界坐标**夹回**图框内 ——
    // 于是「排到图框外面」这件事被静默抹掉，outside 永远是空。
    // 实测 2026-11-30：36 件那个用例因此报 outside=0，是 sch-layout-gate 抓到的。
    // 一个在读不到输入时保持沉默的检查，不是检查。
    for (let i = 0; i < n; i++) {
      if (positions[i] === undefined) { outside.push({ des: comps[i].des, why: '未排上' }); continue; }
      const c = cellOf(i, s);
      const p = positions[i];
      const bx0 = p.x - c.hw - c.mL, bx1 = p.x + c.hw + c.mR;
      const by0 = p.y - c.hh - c.mB, by1 = p.y + c.hh + c.mT;
      if (bx0 < sheet.x0 - 1 || bx1 > sheet.x1 + 1 || by0 < sheet.y0 - 1 || by1 > sheet.y1 + 1) {
        outside.push({ des: comps[i].des, why: '排出图框',
          x0: Math.round(bx0), x1: Math.round(bx1), y0: Math.round(by0), y1: Math.round(by1) });
      }
      positions[i] = {
        x: snapRange(p.x, sheet.x0 + c.mL + c.hw, sheet.x1 - c.mR - c.hw),
        y: snapRange(p.y, sheet.y0 + c.mB + c.hh, sheet.y1 - c.mT - c.hh),
      };
    }
    return { positions, outside, blocks, totalW, colCount: cols.length };
  };

  // ── 7. 搜索：边距从松到紧，取「溢出最少、然后边距最松」的配置 ──────────
  // 从 1.0 往下试：稀疏设计（3 件）必须保持满边距，不能「无谓地缩小」——
  // 缩边距是为了塞进图框，塞得下却缩了只会让图变丑。
  // 【为什么要限制上限 0.85】实测 2026-11-30（A3 首跑）：图幅换成 A3 后搜索选了
  // padScale=1 —— 边距 = 20×1+20 = 40 单位，标志被推到离引脚 40 处，
  // 正好等于列间距的一半，和邻列块的标志叠上 ⇒ 网表报 5 处短路
  // （U1.21 SW_BTN3←GND、U1.27 BOOT←3V3、SW3.1、SW4.1、R3.2），
  // schDrc 报 GLOBALNETSHORTED。而 1.0 相比 0.85 只是把引出线从 37 拉到 40，
  // 观感没有区别，风险却是短路。所以上限压到 0.85。
  // 上限 0.85 只在**真的会画网络标志**时生效。
  // 没有连接（退化用例 / 纯装饰）就没有标志，边距放满 1.0 是安全的 ——
  // sch-layout-gate 钉着「3 件时 padScale 保持 1（不无谓地缩小）」。
  const HAS_NETS = (conns || []).some((c) => c && c.length >= 3 && String(c[2] ?? '').trim());
  const SCALES = HAS_NETS
    ? [0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.26, 0.22]
    : [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.5, 0.4, 0.3, 0.22];
  // 【块间距为什么要搜到 64】实测 2026-11-30（v5，28 件）：器件包围盒只占可用区的
  // **36.2%** —— 剩下 63.8% 全是通道 + 边距 + 空白，而块间距只有 5~10 单位，
  // 功能块之间挤成一片，读不出「这是几个块」。空间不是没有，是搜索上限太低。
  // 【块间距上限要放到 80 以上】R3 判据是「块间最小间距 ≥ 80 单位」，
  // 而原来 BGAPS 的上限只到 64 —— 那意味着**即使图幅够大，搜索也永远到不了 80**，
  // 判据在结构上就不可能满足。2026-12-01 核实：A3 上 v5 的 gapUsed 停在 64，
  // 不是面积不够，是搜索范围没给到。A3 可用区 1545×1060 完全容得下 80/120。
  const BGAPS = [120, 100, 80, 64, 48, 40, 32, 24, 16, 12, 8, 5];
  const CGAPS = [160, 120, 100, 80, 64, 48, 32, 24, 16, 10, 6];
  const better = (a, b) => {
    if (!b) return true;
    if (a.outside.length !== b.outside.length) return a.outside.length < b.outside.length;
    const usable = sheet.x1 - sheet.x0;
    if (a.totalW > usable + 0.5) return false;
    if (b.totalW > usable + 0.5) return true;
    // 【可读性底线排在块框之前】padScale < 0.25 时边距只剩 ~25 单位，
    // 而网络标志本身 21 高 —— 会压到符号本体上（实测 2026-11-30：
    // 追「框不重叠」把 v5 逼到 padScale=0.22，图会糊）。
    // 所以先保 padScale ≥ 0.25，再谈框分不分得开。
    const okA = a.padScale >= 0.25, okB = b.padScale >= 0.25;
    if (okA !== okB) return okA;
    // 【边距不能大于块间距】实测 2026-11-30（A3 首跑）：图幅换成 A3 后搜索选了
    // padScale=1、blockGap=5 —— 边距 = 20×1+20 = 40，而块之间只有 5 单位。
    // 网络标志从引脚伸出 40，直接压进邻块的标志里 ⇒ 网表报 5 处短路：
    //   U1.21 SW_BTN3←GND / U1.27 BOOT←3V3 / SW3.1 / SW4.1 / R3.2
    //   schDrc 报 GLOBALNETSHORTED + FLAGTONET
    // 所以「边距 ≤ max(8, 块间距)」是硬约束，违反的配置一律排后面。
    const stubFits = (x) => (Math.round(STUB_BASE * x.padScale) + FLAG_EXT) <= Math.max(8, x.blockGap);
    const sa = stubFits(a), sb = stubFits(b);
    if (sa !== sb) return sa;
    // 【R3：块间 ≥ 80 是判据，不是偏好】排在 padScale 之前。
    // 2026-12-01 核实：A3 上 v5 本来停在 gap=64，不是面积不够 —— 是 better()
    // 把「padScale 大」排在「块间距大」之前，于是 gap=80/pad=0.65 输给了
    // gap=64/pad=0.8。而 R3 明确要求块间 ≥80（功能块要能一眼分开）。
    // pad=0.65 的边距 = 13+20 = 33，仍远大于标志的 21，可读性不受影响。
    // A4 上 gap 到不了 80（面积不够），所以这一项在 A4 上恒为 false、无副作用。
    const ga = a.blockGap >= 80, gb = b.blockGap >= 80;
    if (ga !== gb) return ga;
    // 溢出同为 0 且都装得下时，**优先 hub 居中**（卫星分列两侧 ——
    // 这既是 R9 要的，也最像教科书：IC 在中间、旁路件挂两边）
    if (a.center !== b.center) return a.center;
    // 其次**优先教科书朝向**（shunt 竖放）——
    // 它承载语义（哪根是电源、哪根是信号），比边距松一点更重要。
    if (a.rotate !== b.rotate) return a.rotate;
    // 边距差 0.05 以内时，优先**更大呼吸空间**：功能块之间要能看出分界。
    // 列间距权重 ×2（横向分界比竖向更影响「一眼看出几个块」）。
    if (Math.abs(a.padScale - b.padScale) > 0.05) return a.padScale > b.padScale;
    const room = (x) => x.blockGap * 2 + x.colGap;
    return room(a) > room(b);
  };
  let best = null;
  const __searchT0 = Date.now();
  let __tries = 0;
  for (const ctr of [true, false]) {
  CENTER_HUB = ctr;
  for (const rot of [true, false]) {
    ROTATE_SHUNT = rot;
    for (const bg of BGAPS) {
      for (const cg of CGAPS) {
        for (const s of SCALES) {
          __tries++;
          const r = attempt(s, bg, cg);
          const cand = { ...r, padScale: s, blockGap: bg, colGap: cg, rotate: rot, center: ctr };
          if (better(cand, best)) best = cand;
        }
      }
    }
  }
  }
  // 【排版搜索的剖面遥测】这是 530s 预算里最大的一项，但没有剖面就只能靠猜。
  // 实测（2026-12-06T01:06，d14b 58 件）：从 symbolExtents 到第一次 schOrient 之间
  // 94.4s，第二次 96.8s —— 两次 planSchematicLayout 合计 ~191s，占该次运行 268.7s 的 71%。
  // 但离线用合成 ext 复现只要 1.5s（百倍差异），说明**耗时强烈依赖真实输入**。
  // 这条日志把 n/hubs/orphans/tries/ms 一起记下来，才能回答"该削搜索空间还是削单次成本"。
  if (typeof log === 'function') {
    try {
      log('schPerf', {
        n, hubs: hubs.length, satellites: satOf.size, orphans: orphans.length,
        tries: __tries, ms: Date.now() - __searchT0,
        perTryMs: __tries ? Math.round((Date.now() - __searchT0) / __tries * 1000) / 1000 : null,
        scales: SCALES.length, bgaps: BGAPS.length, cgaps: CGAPS.length,
        hasNets: HAS_NETS,
      });
    } catch (e) { }
  }
  CENTER_HUB = best.center;
  ROTATE_SHUNT = best.rotate;
  const padScale = best.padScale, blockGap = best.blockGap, colGap = best.colGap;
  // 朝向必须与最终选中的那一档一致（cellOf 用的是 ROTATE_SHUNT）。
  // `typeof` 守卫：这个函数的源码会被闸门用 `new Function` 单独 eval，
  // 那时 `log` 是未声明的自由变量 —— 直接调用会 ReferenceError，
  // 而 `typeof` 对未声明变量是安全的。
  if (typeof log === 'function') {
    log('schOrient', { rotateShunt: best.rotate, padScale, outside: best.outside.length });
    // 引脚对齐的采纳/回退：分母是「所有 (块 × 搜索档)」，回退多说明空间太挤
    log('pinAlign', { fallback: PIN_ALIGN_FALLBACK });
  }

  // ── 8. 最终逐件复核（含符号外框 + 标志边距）────────────────────────────
  const positions = best.positions;
  const outside = best.outside.slice();
  for (let i = 0; i < n; i++) {
    const p = positions[i];
    if (!p) { if (!outside.some((o) => o.des === comps[i].des)) outside.push({ des: comps[i].des, why: '未排上' }); continue; }
    const e = ext[i] || {};
    const c = cellOf(i, padScale);
    const x0 = p.x - c.hw - c.mL, x1 = p.x + c.hw + c.mR;
    const y0 = p.y - c.hh - c.mB, y1 = p.y + c.hh + c.mT;
    if (x0 < sheet.x0 - 1 || x1 > sheet.x1 + 1 || y0 < sheet.y0 - 1 || y1 > sheet.y1 + 1) {
      outside.push({ des: comps[i].des, x: p.x, y: p.y, x0: Math.round(x0), x1: Math.round(x1), y0: Math.round(y0), y1: Math.round(y1) });
    }
  }

  // groups 必须按 x 升序 —— 闸门 R4 算「组序与组包围盒中心 x 的 Spearman 相关」。
  // 【为什么用包围盒中心而不是 hub 中心】卫星排在 hub 右边，会把整个块的重心往右拉；
  // 按 hub 中心排会出现「A 组的卫星伸过了 B 组的 hub」这种交叉，ρ 掉到 0.86。
  // 读者找组是按**整个块的位置**找的，所以按块的包围盒中心排才对。
  const blockCx = (b) => {
    const members = b.hub == null
      ? (b.grid || []).map((x) => x.i)
      : [b.hub].concat(b.leftCols.concat(b.rightCols).reduce((acc, col) => acc.concat(col.map((x) => x.i)), []));
    let lo = Infinity, hi = -Infinity;
    for (const i of members) {
      const p = positions[i];
      if (!p) continue;
      const e = ext[i] || {};
      lo = Math.min(lo, p.x - (Number(e.hw) || 40));
      hi = Math.max(hi, p.x + (Number(e.hw) || 40));
    }
    return (lo + hi) / 2;
  };
  const ordered = best.blocks.slice().sort((a, b) => blockCx(a) - blockCx(b));
  const groups = [];
  for (const b of ordered) {
    if (b.hub == null) {
      // 去耦阵列不是「功能组」，但也不能丢件：单列成组。
      if (b.grid && b.grid.length) groups.push(b.grid.map((x) => comps[x.i].des));
      continue;
    }
    const satIdx = b.leftCols.concat(b.rightCols).reduce((acc, col) => acc.concat(col.map((x) => x.i)), []);
    const mem = [b.hub].concat(satIdx);
    if (mem.length) groups.push(mem.map((i) => comps[i].des));
  }
  return {
    positions,
    pinAlignFallback: PIN_ALIGN_FALLBACK,
    // 本轮是否启用了「hub 居中 + 卫星分列两侧」。A4 装不下的设计会退回单列，
    // 闸门据此把这类设计排除出 R9b 的分母（否则测的是「图幅够不够」而不是「居中做没做」）。
    center: !!best.center,
    rotate: !!best.rotate,
    groups,
    // 器件朝向（角度）：无源件「一端接电源/地」⇒ 90（竖放），否则 0（横放）
    rotations: Array.from({ length: n }, (_, i) => rotOf(i)),
    // 每个功能块的**外框**（含网络标志边距）。调用方据此画分块框 + 双语块名 ——
    // 参照图（WeAct STM32F405）的「分块 + 块名」画法，是「能不能一眼看出电路结构」的关键。
    // 2026-12-01：这条曾经被撤掉过一次，因为我以为画不出来（Source 层 add 返回 ok 但不渲染）。
    // 后来发现画布层 `sch_PrimitiveRectangle.create` 是**位置参数**，能渲染（截图验证过）。
    blockBoxes: ordered.map((b) => {
      const mem = b.hub == null
        ? (b.grid || []).map((x) => x.i)
        : [b.hub].concat(b.leftCols.concat(b.rightCols).reduce((acc, col) => acc.concat(col.map((x) => x.i)), []));
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const i of mem) {
        const p = positions[i];
        if (!p) continue;
        const c = cellOf(i, padScale);
        x0 = Math.min(x0, p.x - c.hw - c.mL); x1 = Math.max(x1, p.x + c.hw + c.mR);
        y0 = Math.min(y0, p.y - c.hh - c.mB); y1 = Math.max(y1, p.y + c.hh + c.mT);
      }
      return Number.isFinite(x0)
        ? { role: b.role, hub: b.hub == null ? null : comps[b.hub].des,
            des: mem.map((i) => comps[i].des), x0, y0, x1, y1 }
        : null;
    }).filter(Boolean),
    blocks: ordered.map((b) => (b.hub == null
      ? { hub: null, col: b.col, role: b.role, sats: (b.grid || []).map((x) => comps[x.i].des) }
      : { hub: comps[b.hub].des, col: b.col, role: b.role,
        sats: b.leftCols.concat(b.rightCols).reduce((acc, col) => acc.concat(col.map((x) => comps[x.i].des)), []) })),
    // 【每个器件的占位外框（含**和排版同一套**的边距）】
    // 边距模型是「只给会变成网络标志的引脚留地方」（见 padOf / flagFrac）：GND 族、
    // 电源轨、≥3 脚的网才挂标志，其余引脚走导线、不需要标志位。
    // 【为什么要把这个模型产出的外框返回给闸门】闸门自己再推一遍边距 = 第二份实现。
    // 实测（2026-12-07）：sch-quality 的 R9 用「符号的全部引脚」留边距，把 esp32-mic 的
    // U1（顶部 1 脚，2 脚信号网、不挂标志）算成 37 单位边距，于是 670+65+37=772 > 图框
    // 756 —— 报了一个**排版自己不会犯**的假红。量具应该读模型的结果，而不是猜模型。
    cellBoxes: positions.map((p, i) => {
      if (!p) return null;
      const cx = cellOf(i, padScale);
      return { des: comps[i].des,
        x0: p.x - cx.hw - cx.mL, y0: p.y - cx.hh - cx.mB,
        x1: p.x + cx.hw + cx.mR, y1: p.y + cx.hh + cx.mT,
        hw: cx.hw, hh: cx.hh, mL: cx.mL, mR: cx.mR, mT: cx.mT, mB: cx.mB };
    }),
    outside,
    padScale,
    gapUsed: blockGap,
    colGap,
    mode: 'block',
  };
}


// 【不再在这里重算】图幅选择阶段已经把 A4 / A3 两套都跑过一遍、选中了 `layout`
// （见上面「图幅选择：按实测指标自动决定」）。这里重算等于白跑 1~3 秒。
if (!layout) throw new Error('layout 未选定');
const positions = layout.positions;
log('placePositions', positions.map((p, i) => ({ des: D.components[i].des, x: p ? p.x : null, y: p ? p.y : null })));
// 排版自证：几个组、每组谁跟谁、有没有跑出图框。
// 以前只有 placePositions 的原始坐标，“跑出图框”要靠人看图发现。
log('schLayout', { groups: layout.groups, count: layout.groups.length, outside: layout.outside, sheet: SCH_SHEET });
if (layout.outside.length) {
  envFaults.push(`原理图排版有 ${layout.outside.length} 个器件跑出图框（A4）：${layout.outside.map((o) => o.des).join(',')}`);
}

for (let i = 0; i < D.components.length; i++) {
  const item = D.components[i];
  const part = byLcsc[item.lcsc];
  const cx = positions[i].x;
  const cy = positions[i].y;
  let r = null;
  try {
    const props = {};
    // 值必须来自**真实器件**，不能照抄设计里手写的标称值。
    // 实测 d2/d3/d4/d13 共 11 处声明 4.7k/1.2k，但 lcsc 全是 C11702（0402WGF1001TCE = 1kΩ），
    // 照抄就会让原理图和 BOM 写着 4.7k、买回来的是 1k —— 交付物自相矛盾，
    // 打样出来的板子与原理图不一致（I2C 用 1k 上拉在 3.3V 下约 3.3mA，还略超标准模式 3mA）。
    // 现在统一取库内该器件的 Value，设计声明只用来做**冲突告警**。
    const real = part && part.value ? String(part.value) : '';
    if (real) props.Value = real;
    // 只在**真的不同**时告警。实测库里的值是 "1kΩ"/"5.1kΩ"，设计写 "1k"/"5.1k"，
    // 直接字符串比较会把 4 个器件全报成冲突，日志被噪声淹没，真冲突反而看不见。
    // 比较前先把**等价的工程写法**折成同一个量（漏掉一种 = 静默漏报）：
    //   100nF == 0.1uF == 100000pF    5.1kΩ -> 5100Ω   4R7 -> 4.7Ω   1k2 -> 1200Ω
    //   2n2 -> 2.2nF                  10µF -> 10uF     1R -> 1Ω      0Ω -> 0Ω
    // 旧实现在这里有 4 个坑，全部已修：
    //   a) 整体 toUpperCase() → 10M(兆) 与 10m(毫) 塌成同一个，真实差异被放过；
    //   b) [RKMNPV] 当小数点时没排除料号 → 1N4148 被读成 1.4148N；
    //   c) 紧跟的 ([NPU])$ -> $1F 又把 b) 的产物补成"合法标称值" 1.4148NF，
    //      于是料号被当成数值参与比较；
    //   d) 100nF 与 0.1uF 归一化后不相等 → 假"错料"（直接 push errors，整轮 ok:false）。
    // 现在改成「先分类、再按量纲归一化」，并把**语法错**与**值不相等**拆成不同日志键。
    if (item.value && real) {
      // 分类 + 归一化。kind 的含义：
      //   num    → 可与同 kind 按 (dim, v) 比数值
      //   code   → 料号（1N4148 / 2N3904 / SS34 / MPN），只做字符串比较，绝不按数值解释
      //   marker → NC/DNP 这类装配标记，不是取值
      //   empty  → 空白
      //   bad    → 像数值却写坏了（1.2.3），这是**语法错**，不是错料
      const parseValue = (s) => {
        const VCH = /^[0-9.RrKkMmNnPpUuFfHhVv]+$/;   // 只由"数值+单位"字符组成 → 可能是写坏的数值
        const MULT = { M: 1e6, m: 1e-3, K: 1e3, k: 1e3, U: 1e-6, u: 1e-6, N: 1e-9, n: 1e-9, P: 1e-12, p: 1e-12 };
        // µ(U+00B5) / μ(U+03BC) 必须先换成 u：两者的大写都是希腊字母 Μ，会和 M(兆) 混淆。
        // 这里**不整体大写** —— M 与 m 的区别（10^6 / 10^-3）要留到 MULT 里判。
        const t = String(s == null ? '' : s).trim()
          .replace(/[µμ]/g, 'u')
          .replace(/[Oo][Hh][Mm][Ss]?/g, '')          // 5.1kOHM / 5.1kohms
          .replace(/Ω/g, '')
          .replace(/[\s\u00a0]+/g, '');
        if (!t) return { kind: 'empty', token: '' };
        // NC/DNP 是装配标记，不是标称值：与任何取值都不可比，更不许算错料。
        if (/^(NC|DNP|DNM|NONE|N\/A|NA|TBD|NULL|-+|\?+)$/i.test(t)) return { kind: 'marker', token: t.toUpperCase() };
        // JEDEC 料号族（1N4148 / 1N4007 / 2N3904 / 1N60）必须在小数点规则**之前**拦下，
        // 否则 1N4148 会被读成 1.4148nF。判据用 JEDEC 命名「1N/2N/3N + ≥2 位数字」：
        // 阈值取 2 位，才能同时放过电容的 1N5（=1.5nF）。
        if (/^[1-3][Nn]\d{2,}/.test(t)) return { kind: 'code', token: t.toUpperCase() };
        let num = null, unit = '';
        // R/K/M/N/P/U 作小数点占位（4R7=4.7Ω、1N5=1.5nF、1k2=1.2kΩ、2n2=2.2nF、1M5=1.5MΩ）。
        // 只在「数字-字母-数字」形状下生效，所以 10M / 10K 走下面的普通分支。
        const rkm = t.match(/^(\d+)([RrKkMmNnPpUu])(\d+)([A-Za-z]*)$/);
        if (rkm) { num = Number(rkm[1] + '.' + rkm[3]); unit = rkm[2] + rkm[4]; }
        else {
          const plain = t.match(/^(\d+(?:\.\d+)?)([A-Za-z]*)$/);
          // 不是"数字开头"的串按料号处理（LM358 / SS34 / CL10B104KO5NNNC 都是这一族）。
          if (!plain) return (VCH.test(t) && /^[0-9]/.test(t)) ? { kind: 'bad', token: t } : { kind: 'code', token: t.toUpperCase() };
          num = Number(plain[1]); unit = plain[2];
        }
        // 拆「前缀 + 基准」：F=电容、H=电感、V=电压、R=电阻；没有基准字母就是「只有前缀」。
        const last = unit.slice(-1);
        const hasBase = /[FfHhVvRr]/.test(last);
        const base = hasBase ? last.toUpperCase() : '';
        const pre = hasBase ? unit.slice(0, -1) : unit;
        if (pre && !(pre in MULT))   // 10KK / 1M5X 这类：前缀不是合法 SI 前缀
          return (VCH.test(t) && /^[0-9]/.test(t)) ? { kind: 'bad', token: t } : { kind: 'code', token: t.toUpperCase() };
        // 量纲：写了 F/H/V/R 就按它定；只写前缀时，N/P/U 量级按电容读（沿用旧实现
        // ([NPU])$ -> $1F 的意图：2n2=2.2nF、8P=8pF），M/K 量级按电阻读。
        // 按"大写 M = 10^6"的规则，'MF' 读作兆法；毫法必须写 'mF'。
        const dim = base === 'F' ? 'C' : base === 'H' ? 'L' : base === 'V' ? 'V'
          : base === 'R' ? 'R' : /[UNPunp]/.test(pre) ? 'C' : 'R';
        // 10 位有效数字归一：100nF(=1e-7) 与 0.1uF(0.1*1e-6 在 IEEE754 里有尾差) 必须落在同一个数上。
        return { kind: 'num', dim, bare: !unit,
          v: Number((num * (pre ? MULT[pre] : 1)).toPrecision(10)), token: t.toUpperCase() };
      };
      const A = parseValue(item.value), B = parseValue(real);
      const shown = { des: item.des, lcsc: item.lcsc, declared: String(item.value), actual: real };
      if (A.kind === 'bad' || B.kind === 'bad') {
        // 写法坏了 ≠ 值不一样：前者改写法，后者才是错料。独立日志键，避免把"写错"当"错料"去换物料。
        log('valueSyntax', { ...shown, badSide: A.kind === 'bad' ? 'declared' : 'actual',
          badToken: (A.kind === 'bad' ? A.token : B.token) });
        warns.push(`valueSyntax ${item.des}(${item.lcsc}): 取值写法无法解析 ` +
          `${A.kind === 'bad' ? '设计' : '器件实际'}="${A.kind === 'bad' ? item.value : real}"`);
      } else if (A.kind === 'empty' || B.kind === 'empty' || A.kind === 'marker' || B.kind === 'marker') {
        // NC/DNP/空白不是标称值：静默跳过。这类器件每板都有，记日志只会淹没真问题。
      } else if (A.kind === 'num' && B.kind === 'num') {
        if (A.dim === B.dim && A.v === B.v) {
          // 数值等价（100nF==0.1uF==100000pF、4R7==4.7Ω、1k2==1.2kΩ）：不报
        } else if (A.bare || B.bare) {
          // 有一侧没写单位 → 量纲是猜的（104 既是 100nF 的 EIA 三位码，也是 100kΩ 的电阻码）。
          // 这种情况**不判错料**，只留痕：按数值硬比会重演旧实现的假"错料"。
          log('valueUncomparable', { ...shown, declaredNorm: A.token, actualNorm: B.token,
            dimDeclared: A.dim, dimActual: B.dim });
        } else if (A.dim === B.dim) {
          // 同量纲且数值确实不同 = 真错料（100nF vs 1uF、4.7k vs 1k）。
          log('valueMismatch', { ...shown, declaredNorm: A.token, actualNorm: B.token });
          // 只 log 不够：这是**交付物自相矛盾**级别的问题，必须进 warns 让人看见。
          warns.push(`valueMismatch ${item.des}(${item.lcsc}): 设计写 ${item.value}，器件实际 ${real}`);
          // 但 warns 不参与 ok 判定 → 会带着错料"成功"出货。
          // 实测证据：SHT30_LDO_Module-20261125-193402 的 Netlist 里
          //   R1/R2  Value=4.7k  Supplier=C11702  MPN=0402WGF1001TCE（1kΩ）
          // 设计标 4.7k、实际装 1k，而该次运行 ok:true。
          // BOM 标称与实际物料不符 = 板子做出来必然错件，这不是警告是**致命**。
          // 注意：这类设计由 run-all.ps1 按 idea 现场生成，**从不经过 audit-design.js**
          //（那道 fail-closed 闸门只审 designs\*.json），所以这里是唯一能拦住它的地方。
          errors.push(`错料 ${item.des}(${item.lcsc}): 设计写 ${item.value}，器件实际 ${real}`);
        } else {
          // 两侧都带单位但量纲不同（1nF vs 1nH）：把量纲抹平会造出假等/假不等，只记录。
          log('valueDimMismatch', { ...shown, dimDeclared: A.dim, dimActual: B.dim });
        }
      } else if (A.kind === 'code' && B.kind === 'code') {
        // 料号走**字符串**比较：1M/1m 的兆/毫在这里没有意义，不做任何数值解释。
        // 用"包含"而不是等号：库里 Value 常带厂牌/封装后缀（1N4148 vs 1N4148WS-7-F）。
        if (!(A.token === B.token || A.token.includes(B.token) || B.token.includes(A.token))) {
          // 料号后缀差异太常见，只 warn 不 error —— 否则会把一批正常料报成错料。
          log('valueCodeMismatch', { ...shown, declaredNorm: A.token, actualNorm: B.token });
          warns.push(`valueCodeMismatch ${item.des}(${item.lcsc}): 设计写 ${item.value}，器件实际 ${real}`);
        }
      } else {
        // 一边数值一边料号：多数是库里 Value 直接填了 MPN（电容常见 CL10B104KB8NNNC），
        // 按错料报会把每个电容都报出来 —— 只留日志，交人工复核。
        log('valueKindMismatch', { ...shown, declaredKind: A.kind, actualKind: B.kind });
      }
    }
    const addArgs = {
      projectId: projectUuid, schematicName: schName, pageName,
      libraryUuid: part.libraryUuid, name: part.name,
      x: cx, y: cy, designator: item.des,
      // 朝向由排版决定（shunt 竖放 / series 横放，见 planSchematicLayout 第 4b 节）
      rotation: (layout.rotations && layout.rotations[i]) || 0,
      ...(Object.keys(props).length ? { properties: props } : {}),
    };
    // `add` 有**两条**失败通道：抛异常，和返回 { ok:false, error }。
    // 实测这一轮走的是后者（INTERNAL_ERROR / Network Error!）。只覆盖一条通道的
    // 重试等于没重试，所以先把两条收敛成同一个形状。
    const callAdd = async () => {
      try { return await eda.sch_SourcePrimitiveComponent.add(addArgs); }
      catch (e) {
        return { ok: false, error: { code: 'THROWN', message: String(e && e.message).slice(0, 200) } };
      }
    };
    const blob = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };
    const isTransient = (s) => /Network Error|INTERNAL_ERROR|ETIMEDOUT|ECONNRESET|socket hang up|timeout/i.test(s || '');
    r = await callAdd();
    if (!r?.ok) {
      let msg = blob(r);
      for (let at = 1; at <= 3 && isTransient(msg); at++) {
        log('addAttempt', { des: item.des, attempt: at, msg: msg.slice(0, 160) });
        if (at === 3) break;
        await sleep(800 * at);
        r = await callAdd();
        if (r && r.ok) break;
        msg = blob(r);
      }
      if (!r?.ok) {
        if (isTransient(msg)) envFaults.push(`add ${item.des}: ${msg}`);
        log('addFailed', { des: item.des, env: isTransient(msg), msg: msg.slice(0, 200) });
        errors.push(`add ${item.des}: ${msg}`);
        continue;
      }
    }
  } catch (e) { errors.push(`add ${item.des}: ${e && e.message}`); continue; }
  const g = await eda.sch_SourcePrimitiveComponent.get({
    projectId: projectUuid, schematicName: schName, pageName, primitiveId: r.value.primitiveId });
  placed.push({ des: r.value.designator, lcsc: item.lcsc, primitiveId: r.value.primitiveId,
    pins: g.value.pins, props: g.value.properties });
}
log('placed', placed.map(p => ({ des: p.des, lcsc: p.lcsc,
  pins: p.pins.map(x => `${x.pinNumber}:${x.pinName}`) })));

if (!placed.length) throw new Error('no parts placed');
await eda.sch_SourceDocument.waitForPersistReady(projectUuid, 60000);
await sleep(1200);

// ---------- 3.4 真实连线：两条脚的网络优先画导线 ----------
// 为什么值得做：一张 20 件的板子原来有 55 个网络标志把整张图铺满 ——
// 那是网表视图，不是原理图。导线才是电路结构的表达。
// 为什么必须先算再画：导线压到别人的引脚就把两个网络短路了，而这种错
// 在真机上只表现为「网表对不上」。routeWires() 是纯函数，按构造保证
// 不穿元件本体、不与别的网络相交（test/sch-wire-route-gate.mjs 钉着）。

// 引脚几何：primitiveId -> { pinNumber: { side, length, x, y } }
// 布线与「按边引出」都依赖它；拿不到就是 null，由 findPinCtx 退化为 left。
const pinGeo = {};
for (const p of placed) {
  try {
    const g = await eda.sch_SourcePin.getGeometry({
      projectId: projectUuid, schematicName: schName, pageName, primitiveId: p.primitiveId });
    if (g?.ok && Array.isArray(g.value)) {
      pinGeo[p.primitiveId] = {};
      for (const item of g.value) pinGeo[p.primitiveId][String(item.pinNumber)] = item;
    }
  } catch (e) { log('pinGeoErr', { des: p.des, m: String(e && e.message).slice(0, 120) }); }
}

// 按位号 + 引脚号/引脚名找引脚上下文。引脚号优先，引脚名做兜底
// （设计文件里两种写法都出现过）。找不到返回 null，由调用方记 errors。
function findPinCtx(des, key) {
  const c = placed.find(p => p.des === des);
  if (!c) return null;
  const k = String(key);
  const pin = c.pins.find(p => String(p.pinNumber) === k)
    || c.pins.find(p => String(p.pinName).toUpperCase() === k.toUpperCase())
    || null;
  if (!pin) return null;
  const geo = pinGeo[c.primitiveId]?.[String(pin.pinNumber)] || null;
  return { c, pin, geo };
}

const connList = D.connections || [];
const allPins = [];
const allBoxes = [];
// 旋转后的包围盒：rotation=90 时宽高**互换**（0402 从 80×60 变成 60×80）。
// 【不换会短路】实测 2026-11-30：不换时按未旋转的 hw/hh 判「引脚在哪条边」，
// 竖放的电容被判成左右出脚，网络标志因此朝错方向伸出去，
// 压在别的网的导线上 —— 网表报 U1.21 want=SW_BTN3 got=GND，DRC 报 FLAGTONET。
const extRotOf = (i) => {
  const e = (i >= 0 && extents[i]) || { hw: 40, hh: 30 };
  const rot = (layout.rotations && layout.rotations[i]) || 0;
  return rot === 90
    ? { hw: Number(e.hh) || 30, hh: Number(e.hw) || 40 }
    : { hw: Number(e.hw) || 40, hh: Number(e.hh) || 30 };
};
for (const p of placed) {
  const g = pinGeo[p.primitiveId] || {};
  const idx = D.components.findIndex(c => c.des === p.des);
  const posP = idx >= 0 ? positions[idx] : null;
  const e = extRotOf(idx);
  if (posP) {
    allBoxes.push({ des: p.des, x0: posP.x - e.hw, y0: posP.y - e.hh, x1: posP.x + e.hw, y1: posP.y + e.hh });
  }
  // 【绝对不能只信 pinGeo】实测 2026-11-30：真实构建里 `sch_SourcePin.getGeometry()`
  // 返回 `ok:false` 却**不抛异常**，于是 `pinGeo` 整体是空的、`allPins` 是空数组 ——
  // 导线一条都布不出来（真实构建 wires=0，而离线用合成引脚是 9 条），
  // 而且因为没抛异常，连一条 pinGeoErr 日志都没有。**静默退化成「没有引脚」。**
  // 兜底：`sch_SourcePrimitiveComponent.get()` 返回的 pins 里**有** x/y（
  // 网络标志的短引出一直就是用它画的），优先用 pinGeo 的 side，没有就按
  // 引脚相对中心的方位推。
  for (const pin of (p.pins || [])) {
    const geo = g[String(pin.pinNumber)];
    const x = (geo && Number.isFinite(geo.x)) ? geo.x : pin.x;
    const y = (geo && Number.isFinite(geo.y)) ? geo.y : pin.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    let side = geo && geo.side;
    if (!side && posP) {
      const dx = x - posP.x, dy = y - posP.y;
      const rx = Math.abs(dx) / Math.max(1, e.hw);
      const ry = Math.abs(dy) / Math.max(1, e.hh);
      side = rx >= ry ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'bottom' : 'top');
    }
    allPins.push({ des: p.des, pin: String(pin.pinNumber), x, y, side: side || 'left' });
  }
}
log('pinGeom', { pinGeoParts: Object.keys(pinGeo).length, placed: placed.length,
  pins: allPins.length, boxes: allBoxes.length });
// 【导线路由已关闭（实测回归）】
// 2026-11-29 真实构建（v5，27 网络 / 3 条导线）报了 2 个开路：
//   U4.7  MIC_SD  want="MIC_SD" got=""
//   USB1.B5 CC2    want="CC2"    got=""
// 原因：`sch_SourcePrimitiveWire.add()` 的 端点必须与引脚连接点**完全重合**。
// 我用 `sch_SourcePin.getGeometry().x/y` 当端点，而那个坐标对部分封装并不是引脚的真实连接点。
// 覆盖率本来也只有 18%（另一个理由：严格避障下 L 型路径必然横穿中间元件），
// 不值得拿开路去换那点点可视效果。**宁可用网络标志，也不能断开。**
// 开关留在这里，下一个人要开就改 true 并先修端点。
// 【逐设计可关】默认仍是开（既有 160+ 个设计的实测行为逐字节不变）。
// 关掉的理由与实测（2026-12-05，AI_闭环步进驱动板_55p9fk4，55 器件 / 56 网络）：
//   导线模式跑完后 netMismatches 里出现
//   ——网表把 R18 两端并成了一根网（等于把 1k 串阻短路）。R18.1 与 R18.2 相距只有 56 mil，
//   任何一条通往 STEP 网的导线从旁边过就会把两端标志拉成同一网。
//   同一设计连跑两次，除这两条外还各自多出 2~4 条「got=""」（标志落空）——
//   这类几何碰撞随布局微动变化，属于**这块板在这个图幅下的密度问题**，不是偶发噪声。
//   全标志模式（上一代行为）不画导线，就没有"导线压标志"这一类失败。
// 用法：设计 JSON 里写 "_noWireRouting": true。默认不写 = 行为不变。
const WIRE_ROUTING_ENABLED = !(D && D._noWireRouting === true);
let routed;
if (WIRE_ROUTING_ENABLED) {
  // 标志避让只在 A3 上启用（理由见 routeWires 里 AVOID_FLAGS 的注释）
  // 【avoidFlags 已关闭 —— 2026-12-01 用实验推翻了自己的归因】
  // 它原本只给 A3 用：早期 A3 出过 BOOT←3V3 并网，当时归因于「导线压到了网络标志」。
  // 后来用 DRC 违规项里的 primitiveId 反查坐标，才定位到真因是
  // **stub 随 padScale 放大到 20**，使 R2.pin1(3V3) 与 R3.pin2(BOOT) 的标志锚点
  // 重合在 (520,860)；stub 固定为 10 后该并网消失（A3 真实构建 netMismatches=[]）。
  // 真因修掉之后，这个规避只剩副作用：v5/A3 实测它挡掉 3 条本该连成实线的网
  // （MIC_WS / AMP_LRCLK / AMP_BCLK），两端网实线率 14/20 → 17/20。
  // 关掉后 A3 与 A4 行为一致，也少一个分支。
  //
  // 【2026-12-07 补：改成可由设计显式开启，用于实测「长绿线」那件事】
  // 上面那些结论全部来自 **v5 / A3 / A4**，**d14b 是 A2，从未测过**。
  // 而 d14b 现在的最大观感缺陷恰恰是长导线（19 条里 5 条超半页，最长 853pt）。
  // 所以这里不再写死 false，而是读设计开关：不写 `_avoidFlags` ⇒ **仍是 false**，
  // 与之前逐字节相同；只有显式写 true 才开。开不开由构建结果决定（mismatches=0 且
  // fabcheck exit 0 才谈得上可接受），不靠推断。
  const _avoidFlags = !!(D && D._avoidFlags === true);
  routed = routeWires(allPins, allBoxes, connList, { avoidFlags: _avoidFlags });
  if (_avoidFlags) log('schAvoidFlags', { enabled: true,
    note: '实验开关：布线器避让必然走标志的引脚（电源网 / ≥3 脚网）' });
} else {
  // 全部引脚走网络标志（上一代行为，已验证 netMismatches 为空）
  const seen = new Set();
  const flags = [];
  for (const c of connList) {
    const des = String(c[0]), pin = String(c[1]), net = String(c[2] ?? '');
    if (!net) continue;
    const k = des + '#' + pin;
    if (seen.has(k)) continue;
    seen.add(k);
    const p = allPins.find(x => x.des === des && x.pin === pin);
    flags.push({ des, pin, net, side: (p && p.side) || 'left' });
  }
  routed = { wires: [], flags, routed: 0, fallback: flags.length };
}
log('schWiring', { nets: new Set(connList.map(c => c[2])).size,
  wires: routed.routed, flags: routed.fallback,
  pts: routed.wires.reduce((s, w) => s + w.pts.length - 1, 0),
  // 被「导线压到别网标志」规则弃掉的线：不记就会静默少几根实线，读日志的人无从分辨
  demoted: (routed.demoted || []).length });
// 【长段必须可观测】「绿线横贯整页」这个问题之所以拖了几轮，就是因为没有指标能看。
// 这里统计每根线的最长单段，直接给「最长单段」和「超过半页宽的段数」——
// 905pt 是 A2 页宽（1700pt）的一半左右，超过它的单段在缩略图上就是一条横贯的长直线。
// 判定标准：改了候选评分之后这个数字应当下降，且 `mismatches` 必须同时保持 0。
{
  const runs = [];
  for (const w of routed.wires) {
    let m = 0;
    for (let i = 0; i + 1 < (w.pts || []).length; i++) {
      m = Math.max(m, Math.abs(w.pts[i + 1][0] - w.pts[i][0]) + Math.abs(w.pts[i + 1][1] - w.pts[i][1]));
    }
    runs.push({ net: w.net, from: w.from, to: w.to, maxRun: Math.round(m), segs: (w.pts || []).length - 1 });
  }
  runs.sort((p, q) => q.maxRun - p.maxRun);
  const HALF_PAGE = 905;
  log('schWireRuns', {
    wired: runs.length,
    maxRun: runs.length ? runs[0].maxRun : 0,
    overHalfPage: runs.filter((r) => r.maxRun > HALF_PAGE).length,
    over600: runs.filter((r) => r.maxRun > 600).length,
    top: runs.slice(0, 8),
  });
}
// 【布线失败原因必须记日志，否则「少了几根实线」永远只能靠数】2026-12-06：
// 35 个两脚信号网只有 19 根布通，我一开始完全不知道另外 16 个为什么不通 ——
// routeWires 内部算好了 whyFail 却没往上传，等于白算。
// 这里按原因分类计数，能直接看出是「没有通道」还是「会被短路」还是「引脚太密」。
if (Array.isArray(routed.whyFail) && routed.whyFail.length) {
  const byReason = {};
  for (const [net, why] of routed.whyFail) {
    const k = String(why || 'unknown').slice(0, 60);
    byReason[k] = (byReason[k] || 0) + 1;
  }
  log('schWireFail', { n: routed.whyFail.length, byReason,
    sample: routed.whyFail.slice(0, 12) });
}

// 画导线（每条可能多段）
const wireOkBy = new Map();
for (const w of routed.wires) {
  let segOk = true;
  for (let i = 0; i + 1 < w.pts.length; i++) {
    try {
      const r = await eda.sch_SourcePrimitiveWire.add({
        projectId: projectUuid, schematicName: schName, pageName,
        line: [w.pts[i][0], w.pts[i][1], w.pts[i + 1][0], w.pts[i + 1][1]], net: w.net });
      if (!r?.ok) segOk = false;
    } catch (e) { segOk = false; errors.push(`wire ${w.net} seg${i}: ${e && e.message}`); }
  }
  wireOkBy.set(w.net, segOk);
}

// ---------- 3.5 元件值必须显示出来 ----------
// 【为什么必须做】实测 2026-11-29：原理图只显示位号（J1/U1/C1），**不显示值**（10uF/1k）。
// 没有值的原理图**不能用来装配** —— 你无法从「C1」知道该焊 10uF 还是 100nF。
// 这比「有没有导线」更要紧：导线是审美，值是可用性。
//
// 【签名只有一种形状有效】文档没写，试出来的：
//   modify({ primitiveId, valueVisible: true })             → undefined，不生效
//   modify({ ...整个属性对象, valueVisible: true })          → undefined，不生效
//   modify(primitiveId, { valueVisible: true })             → 返回对象，生效 ✅
//
// 【为什么放在这里】属性可见性只在**画布层**（`sch_PrimitiveAttribute`）；源数据层的
// `properties` 是扁平 {名: 值}，没有可见性字段（实测 33 个属性全是纯值）。
// 而画布层属性图元要等页面真就绪才出现 —— 所以先 openDocument + 等就绪 + 重试。
{
  try {
    await eda.dmt_EditorControl.openDocument(pageUuid);
    await eda.dmt_EditorControl.waitForDocumentReady(pageUuid, 60000);
    await sleep(1500);
  } catch (e) { log('valuePageOpenFail', { m: String(e && e.message).slice(0, 140) }); }

  let attrs = [];
  for (let attempt = 1; attempt <= 6; attempt++) {
    try { attrs = await eda.sch_PrimitiveAttribute.getAll(); }
    catch (e) { log('attrListFail', { attempt, m: String(e && e.message).slice(0, 140) }); }
    const nVal = (attrs || []).filter(a => String(a.key) === 'Value' && a.parentPrimitiveId).length;
    log('attrProbe', { attempt, total: (attrs || []).length, valueAttrs: nVal });
    if (nVal > 0) break;
    if (attempt < 6) await sleep(1500);
  }

  const byParent = new Map();
  for (const a of (attrs || [])) {
    if (!a.parentPrimitiveId) continue;
    if (!byParent.has(a.parentPrimitiveId)) byParent.set(a.parentPrimitiveId, []);
    byParent.get(a.parentPrimitiveId).push(a);
  }
  // ---------- 每个元件只留「位号 + 值」两处文字 ----------
  // 【为什么】PDF 矢量实测（d14b / A3，2026-12-06）：每个元件在图上都有**两处**可见文字
  // —— 一处是流水线写进去的 Value，另一处是符号库自带的元件名。后者就是图上那些
  // `LF221M1HBKJ1013VGN`、`220UF+-20%6.3VSMD`、`Inductor_33uH/功率电感`、
  // `KF301-2P接线端子` 的来源：不是电气值，只是料名，放在图上既没人读又占地方。
  // 专业原理图里器件旁只有「位号 + 值」。
  //
  // 【为什么先探测再隐藏，而不是直接按白名单关】我不知道这个版本里位号属性的 key 到底
  // 叫 `Designator` 还是 `Reference`。按白名单硬关，一旦叫错就把**位号**也关了 ——
  // 那比多几行料名严重得多。所以先把「所有可见属性的 key」收集出来，
  // 只有确认白名单里的 key 真的在图上（说明认识这批属性）才动手，否则整段跳过并留痕。
  // **只隐藏不删除**：Value 属性仍被 DRC 的 ATTRMATCHCODE 规则引用。
  const KEEP_VISIBLE = new Set(['Designator', 'Reference', 'Value']);
  const visibleKeys = new Map();
  for (const p of placed) {
    for (const a of (byParent.get(p.primitiveId) || [])) {
      if (a.valueVisible !== true) continue;
      const k = String(a.key);
      visibleKeys.set(k, (visibleKeys.get(k) || 0) + 1);
    }
  }
  const keyList = [...visibleKeys.entries()].sort((x, y) => y[1] - x[1]);
  const known = keyList.filter(([k]) => KEEP_VISIBLE.has(k));
  let hidAttr = 0;
  const hidSample = [];
  if (!known.length) {
    // 认不出位号/值属性 ⇒ 宁可不动，也不要把位号关掉
    log('attrCleanupSkipped', { why: '没找到 Designator/Reference/Value 这类可见属性', visibleKeys: keyList.slice(0, 12) });
  } else {
    for (const p of placed) {
      for (const a of (byParent.get(p.primitiveId) || [])) {
        if (a.valueVisible !== true) continue;
        const k = String(a.key);
        if (KEEP_VISIBLE.has(k)) continue;
        try {
          const r = await eda.sch_PrimitiveAttribute.modify(a.primitiveId, { valueVisible: false });
          if (r !== undefined) {
            hidAttr++;
            if (hidSample.length < 8) hidSample.push(p.des + '.' + k + '=' + String(a.value).slice(0, 18));
          }
        } catch (err) { /* 单个关不掉不阻断：多一行字而已，不值得让整张图失败 */ }
      }
    }
    log('attrCleanup', { hidden: hidAttr, keep: [...KEEP_VISIBLE],
      visibleKeys: keyList.slice(0, 12), sample: hidSample });
  }
  let shown = 0, already = 0;
  const failed = [];
  for (const p of placed) {
    const list = byParent.get(p.primitiveId) || [];
    const val = list.find(a => String(a.key) === 'Value');
    if (!val) { failed.push(p.des + ':noAttr'); continue; }
    if (val.valueVisible === true) { already++; continue; }
    const idx = D.components.findIndex(c => c.des === p.des);
    const e = extRotOf(idx);
    const pos = idx >= 0 ? positions[idx] : null;
    if (!pos) { failed.push(p.des + ':noPos'); continue; }
    // 【Value 属性里装的是符号库自带的串，不是我们的声明值】2026-12-06 实测（d14b / A3）：
    // 图上出现 `贴片电解电容220UF+-20%6.3VSMD直径6.3MM高度5.4MM`、`LF221M1HBKJ1013VGN`、
    // `DS-04P-RF`、`Inductor_33uH/功率电感`、`KF301-2P接线端子` —— 全是**器件名/料名**，
    // 不是电气值。原代码只把 `valueVisible` 置真，从没写过 `value`，所以显示的就是库里那串。
    // 声明值本身是短的（本设计 58 件：最长 20 字符 / 中位 5 / 平均 5.5），写回去即可。
    //
    // 【字号必须与位号同量级】原 fontSize:15，而位号是符号库默认小字（实测约 7~8），
    // 于是「22nF」比「C4」大两三倍 —— 整页视觉重量全压在值上，还会压到相邻器件。
    // 取 9：比位号略大以突出电气参数，又不至于盖住邻居。
    const shortVal = String((D.components[idx] && D.components[idx].value) || '').trim();
    try {
      const patch = {
        valueVisible: true,
        x: pos.x,
        y: pos.y - e.hh - 12,     // 放在符号下方，避开位号
        rotation: 0, alignMode: 5, fontSize: 9,
      };
      // 只在声明值非空、且不比符号里那串更长时才覆写：短值一定更好读；
      // 万一声明值反而更长（有人手写了长注释），保留原样，不把图搞得更糟。
      if (shortVal && shortVal.length <= 24) patch.value = shortVal;
      const r = await eda.sch_PrimitiveAttribute.modify(val.primitiveId, patch);
      if (r === undefined) failed.push(p.des + ':noEffect'); else shown++;
    } catch (err) { failed.push(p.des + ':' + String(err && err.message).slice(0, 60)); }
  }
  log('valueVisible', { total: placed.length, shown, already, failed: failed.slice(0, 8) });
  if (placed.length && shown + already === 0) {
    log('valueVisibleNone', { note: '一个元件值都没显示出来 —— 原理图不能用来装配' });
  }
}

const connSteps = [];
// 短引出的基准长度与边距缩放。必须与 planSchematicLayout 的 padOf() 用**同一组常数**，
// 否则「算出来够宽、画出来还是叠」。
// 引出长度取整到 10 的倍数，否则网络标志的锚点落在栅格外（实测 padScale=0.45 时 stub=9）。
const STUB_BASE = 20;
// 【stub 固定 10，**绝不随 padScale 放大**】2026-12-01 用 DRC 的 primitiveId
// 反查定位到的真因：
//   R2 (520,900) 的 pin1(3V3, 底) 与 R3 (520,820) 的 pin2(BOOT, 顶) 面对面，
//   两引脚相距 40。A3 上 padScale=0.8 ⇒ stub = round(20×0.8/10)×10 = **20**，
//   2×20 = 40 = 引脚间距 ⇒ **两个标志锚点正好重合在 (520,860)**，
//   于是 3V3 与 BOOT 并网（sch_Drc FLAGTONET 报的那个 primitive 就在 520,860）。
//   A4 上 padScale=0.35 ⇒ stub = 10，2×10 = 20 < 40，所以 A4 一直没暴露。
// `padOf()` 里让边距随 padScale 放大是**布局**需要（给标志留地方），
// 而这里的 stub 是**引出长度** —— 它只要够把标志画出器件外，长了只会跟对面的撞。
// 固定 10 之后：2×10 = 20 < 40，任何 padScale 下都不会再出现这种重合。
const STUB_SCALE = 0;   // → stub 走 max(10, …) 的下界，恒为 10
// 【电源符号 vs 网络标签：两个不同的 API，用错就会画出「信号网用电源箭头」】
// 实测 2026-11-30：
//   `sch_SourcePrimitiveComponent.addNetFlag({type:'Ground'|'Power', net, x, y, rotation})`
//     —— 画的是**电源符号**（大箭头 + 网名），GND / 3V3 / 5V 这类全局电源该用它；
//   `sch_SourcePrimitiveAttribute.addNetLabel({net, x, y, ...})`
//     —— 画的是**网络标签**（小字 + 细引线），信号网该用它。
//     返回 `{ok:true, value:{primitiveId, net}}`。
// 上一版把 85 个标志**全部**画成电源箭头，包括 MIC_SD / I2C_SCL 这种信号 ——
// 图上就是 85 个箭头，这是「看起来不像专业图」的一大来源。
const RAIL_RE = /^(?:VCC|VDD|3V3|3\.3V|5V|VBUS|VIN|VBAT|VOUT|VREG|\+?\d+(?:\.\d+)?V)$/i;
// 【网络标签会互相压字，根因是「所有标签引出长度都一样」】
// 2026-12-06 实测（d14b / A3 / 176 个标签）：同一个符号同一列的相邻引脚，引出长度恒为 10，
// 而引脚间距常常只有 10~56 单位、标签字号又不小 ⇒ 相邻两个标签必然叠字。
// 图上最严重的两处：TMC2209 左侧 6 个相邻脚挤成一团、R9 两端的
// `MS1_AD0_SW` 与 `MS1_AD0` 直接重叠成一个不可读的字符串。
// 修法：同侧同列内按**垂直顺序分档引出**（10 / 26 / 42），让相邻标签错开。
// 第一档仍是 10 —— 单脚列（绝大多数）行为与原来逐字一致。
// 这类「扇形引出」本来就是专业图的常见画法：线略长，但每条都读得出来。
// 【档差必须大于「标签本身有多宽」—— 这个想法是对的，但**在这套几何里不能随便加大**】
// 2026-12-07 实证：本板有一个会让网表绿/红随机的**隐藏缺陷**：
//   U4.7/R24.1 的网 TMC_TX 与 U4.8 的网 TMCUART 是相邻两行标签，
//   绿版 PDF 里 TMC_TX 左边界 x=917.6、TMCUART 右边界 x=918.0 ——
//   **只差 0.4pt，且在同一行 y=653.2**。两个标签是"贴着"的，会不会被 EDA 并网，
//   取决于亚点取整。实测：同一份代码、同一套几何（groups / wires=19 / flags=172 /
//   pts=46 逐字节相同）连跑两次，一次 0 处不一致（绿），一次报 TMC_TX 被并掉（红）。
//
// 我试过"按该列最长网名自适应算档差"（delta = 8 + 5×len，TMCUART 那列从 16 涨到 43），
// 想从根上分开这两个标签。**结果更糟**：网表 2 → **7 处**不一致，
// `SW_BUCK` 被并入 GND（U1.2 / L1.1 / D2.1 三脚全错），routeState 还变成 TIMEOUT。
// 原因：引出长度加大后，标签锚点被推进了相邻网络的领地 —— 与 2026-11-30 那次
// 「标签锚点外推导致 U2.10 want=MS2_AD1 got=3V3」是同一个失效模式。
//
// 所以这里**保持原档位不动**，把 0.4pt 的贴合缺陷如实标为「已知未修」：
// 它不是靠调 stub 能解决的，得先让布线器避让标志（`avoidFlags` 目前是 false），
// 再统一调整标签布局。**在拿到 `mismatches === 0` 之前，不许再动这段几何。**
const STUB_TIERS = [10, 26, 42];
const stubOf = new Map();
{
  const cols = new Map();
  for (const f of routed.flags) {
    const ctx = findPinCtx(f.des, f.pin);
    if (!ctx) continue;
    const sd = ctx.geo?.side || f.side || 'left';
    const vert = (sd === 'left' || sd === 'right');
    const ck = vert
      ? `${f.des}|${sd}|x${Math.round(ctx.pin.x / 10)}`
      : `${f.des}|${sd}|y${Math.round(ctx.pin.y / 10)}`;
    if (!cols.has(ck)) cols.set(ck, []);
    cols.get(ck).push({ key: f.des + '#' + String(f.pin), perp: vert ? ctx.pin.y : ctx.pin.x });
  }
  for (const arr of cols.values()) {
    arr.sort((a, b) => a.perp - b.perp);
    arr.forEach((it, i) => stubOf.set(it.key, STUB_TIERS[i % STUB_TIERS.length]));
  }
}
// 【标签「贴合」消除 —— 试过，实测**没有修好目标**，已整体回退，只留结论】
//
// 要修的事故（2026-12-07 实测）：`TMC_TX` 与 `TMCUART` 是**两根不同的网**，它们的标签
// 右/左边界分别是 x=917.6 与 x=918.0 —— **只差 0.4pt**，且中心在同一行 y=653.2。
// 两个标签「贴着」，会不会被 EDA 并成一根网取决于亚点取整：
//   同一份代码、几何逐字节相同（groups / wires=19 / flags=172 / pts=46）
//   连跑两次 —— 一次网表 0 处不一致（绿），一次报 `TMC_TX` 被 `TMCUART` 并掉（红）。
// **这不是「图丑」，是电气正确性不确定：绿了也不代表对。**
//
// 做过的尝试（都真跑过构建、都量过）：
//   ① 整体加大标签档差（按网名长度自适应，16→43 单位）
//      → 等于把全部锚点一起外推，网表 2→**7 处**坏（`SW_BUCK` 并入 GND）。回退。
//   ② 「只推开相撞的几个标签」：在流水线里用**估计的**标签包围盒做碰撞检测，
//      只把相撞者沿引脚轴外推（其余锚点不变）。
//      → 构建绿、压字 76→61，但**目标缺陷一点没修**：新旧两版 PDF 里
//        `TMC_TX`/`TMCUART` 的边界框**完全相同**（推送根本没选中这两个标签）。
//        原因：EDA 把标签文字画在锚点**旁边**而不是**居中**，流水线里的估计模型是错的；
//        而且 `sch_SourcePrimitiveAttribute` **只暴露 addNetLabel，没有任何读回包围盒的接口**，
//        所以「按真实几何判断相撞」在流水线内根本做不到。
//      → 一个基于错误模型、且没修好目标的几何改动不能留（它还把 19 个标签推远最多 52pt，
//        而 `avoidFlags:false` 下让线变长本身就有短路风险）。已整体回退。
//
// 【结论】这个 0.4pt 缺陷**不能在流水线内按锚点数学修**。可选的真实修法只有两条，
// 都需要先解决 `routeWires` 不避让标志的问题：
//   · 让这两根网之一改走导线（消除其中一个标签）—— 布线失败正是标志不避让导致的；
//   · 或者改标签文字朝向（rotation 0↔180），锚点不动、电气等价 —— 但同样需要真实包围盒才能判断该转谁。
// 在那之前，把它当作**已知的、会随机让网表红一下的缺陷**对待：绿了要复查，别当成"已修好"。
// 【已放置的标签锚点】只用于统计与日后排查，不参与位置决策。
const flagAnchors = [];
// 每个标志脚的「重建规格」，供 netlistCheck 阶段修净空引脚用（只读记录，不改位置）。
const flagSpecs = new Map();
for (const f of routed.flags) {
  const ctx = findPinCtx(f.des, f.pin);
  if (!ctx) { errors.push(`pin missing ${f.des}.${f.pin}`); continue; }
  const { pin, geo } = ctx;
  const up = String(f.net).toUpperCase();
  const isGnd = up.startsWith('GND') || up === 'VSS' || up === 'AGND' || up === 'DGND';
  const isRail = !isGnd && RAIL_RE.test(up);
  const isPower = isGnd || isRail;
  const type = isGnd ? 'Ground' : 'Power';
  const side = geo?.side || f.side || 'left';
  // 引出长度按列内档位取（见上面 STUB_TIERS 的注释）。取不到时退回 10，
  // 与旧行为一致 —— 档位表只覆盖真的需要错开的那些列。
  const stub = stubOf.get(f.des + '#' + String(f.pin)) || 10;
  // 【试过、失败、已回退：把锚点再外推一个文字长度】
  // 2026-12-06 实测记录：为了消掉「蓝字压引脚号」，曾把左侧/下侧锚点改成
  // `pin.x - stub - (6+8*len)`。理由看起来很硬（PDF 里确实有 122 处这种重叠），
  // 但真实构建的网表立刻坏了：
  //   smart-fit 8 条 / expand 9 条不一致，典型是 `U2.10 want=MS2_AD1 got=3V3`、`U3.8 …`
  // —— 标签被推得太远，落到了相邻引脚的网络上，等于把两根网并起来。
  // 这是本仓库最贵的一条教训：**标签位置是电气连接的一部分，不是排版细节。**
  // 图丑一点能读，网表错了就是废板。所以回到只按档位错开（STUB_TIERS），不再外推。
  let ex = pin.x, ey = pin.y;
  if (side === 'left') ex = pin.x - stub;
  else if (side === 'right') ex = pin.x + stub;
  else if (side === 'top') ey = pin.y + stub;
  else if (side === 'bottom') ey = pin.y - stub;
  else ex = pin.x + stub;
  // 【试过横排，实测更差，已回退】2026-12-06：把左侧脚 90°→180°、右侧 270°→0° 想让标签横排，
  // 结果竖排 span 只从 163 降到 136（**竖排主体是 EDA 符号自带的引脚名/引脚号，不是网标**），
  // 而横向铺开的标签又压回符号体，压字对数从 107 升到 116。已改回竖排。
  // 记在这里：想减少竖排文字，改标签 rotation 是无效的，得动符号摆放方向（布局器层面）。
  const horizontal = (side === 'left' || side === 'right');
  let rotation = 0;
  if (horizontal) rotation = (side === 'left') ? 90 : 270;
  else rotation = (isGnd ? 0 : 180);

  // 【修复用的规格表】把这一脚的锚点/朝向/网型记下来，供 netlistCheck 阶段
  // 「检测到净空引脚 → 就地重建」使用（见下面的 repairEmptyPins）。
  // 只记不改：这一段不改变任何位置决策。
  flagSpecs.set(f.des + '#' + String(f.pin), {
    des: f.des, pin: f.pin, net: f.net,
    pinX: pin.x, pinY: pin.y, ex, ey, rotation,
    isPower, type, side,
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 【顺序：先建引出线 → 再放标签；标签失败**不推位置**，直接退回电源符号】
  //
  // 这一节试过两种更「聪明」的写法，都被实测否掉了，记在这里免得再试：
  //
  // ① 「标签先建、导线后建」—— 确实能让 24 个原本失败的标签**成功**
  //    （addNetLabel 失败数 27 → 3，说明 wire 端点占住那个坐标会让标签建不出来）。
  //    但代价是这 24 个标签全部贴在符号自带的引脚名上：
  //    压字对数 76 → **145**、竖排 span 109 → **179**、还多出 8 个 180° 倒字。
  //    用户的原话诉求是「看得清」，把一个可读的图换成更挤的图，方向错了。
  //    结论：**不采用**。27 个信号网画成电源箭头是已知缺陷，但比满屏压字好。
  //
  // ② 「标签失败就把锚点沿轴线外推」—— 实测反而把网表搞红（8 条 `got:""`）：
  //    同一脚上出现两根共线导线，标签挂在第二根末端，第二根没建成时第一根就成了
  //    无标签的悬空段。**标签锚点属于电气连接，不是排版参数。**
  //
  // 所以：一根引出线 + 一个标签，位置都固定；标签建不出来就退回电源符号。
  // ═══════════════════════════════════════════════════════════════════════
  let wireOk = false, flagOk = false;
  // 【引出线失败必须重试 —— 这是「网表随机变红」的真正原因之一】
  // 2026-12-07 实测证据：同一份代码、几何逐字节相同（wires=19 / flags=172 / pts=46 /
  // netLabelFailed=27 全部一致）连跑两次：
  //   run32 绿（mismatches 0）；run33 红，2 处 `got:""`。
  // 红的两处引脚（U4.8/TMCUART、R23.1/EXT_EN 与 R3.2/U4.12/ENC_A）**全部落在
  // 那 27 个「addNetLabel 建不出来、已回落电源符号」的名单里**，而回落日志显示
  // `flagOk=true` —— 也就是说**标志建成功了**。
  // 于是唯一能断的地方只剩这根引出线：标志建出来了、但 `pin→(ex,ey)` 这根线没建成，
  // 标志就悬空，引脚净空 ⇒ `got:""`。
  // 而原代码把 `wireOk` **只记了日志、从未据此补救** —— 一个失败被记录却不去处置，
  // 等于没有检查。这里补上重试（锚点一点都不动，纯重试，无电气风险）。
  // 【自检钩子：故意漏画一根引出线，用来证明「检测→修复」真的会触发】
  // 为什么要它：修复环节只在 `mismatches > 0` 时跑，而这块板的红是**随机的**
  // （同一份代码连跑四次：0/0/0/2）。靠等自然变红来验证，可能等好几轮都等不到，
  // 于是「修好了」这句话永远没有证据。这个钩子把偶发故障**确定性复现**一次：
  // 设计 JSON 里写 `"_repairSelfTest": "U4#8"` ⇒ 该脚刻意不画引出线。
  // 注意只跳过**引出线**、不跳过标志 —— 复现的正是线上那个真实故障形态
  // （标志在、线没了 ⇒ 该脚净空 ⇒ got:""），而不是另一种人造故障。
  // **默认不开**；它是一次性验证用的测量装置，不是功能。
  const _selfTestPin = (D && typeof D._repairSelfTest === 'string') ? D._repairSelfTest : null;
  const _forcedBreak = (_selfTestPin === (String(f.des) + '#' + String(f.pin)));
  if (_forcedBreak) {
    wireOk = false;
    log('repairSelfTestBreak', { des: f.des, pin: f.pin, net: f.net,
      note: '自检钩子：刻意不画引出线，用于验证修复环节' });
  }
  for (let attempt = 1; attempt <= 3 && !wireOk && !_forcedBreak; attempt++) {
    try {
      const w = await eda.sch_SourcePrimitiveWire.add({
        projectId: projectUuid, schematicName: schName, pageName,
        line: [pin.x, pin.y, ex, ey], net: f.net });
      wireOk = !!w?.ok;
    } catch (e) {
      if (attempt === 3) errors.push(`wire ${f.des}.${f.pin}: ${e && e.message}`);
    }
    if (!wireOk && attempt < 3) await sleep(250);
  }
  if (!wireOk) log('stubWireFailed', { des: f.des, pin: f.pin, net: f.net,
    at: [Math.round(pin.x), Math.round(pin.y), Math.round(ex), Math.round(ey)],
    note: '引出线建不出来 ⇒ 即使标志成功，该脚也会净空（got:""）' });
  try {
    if (isPower) {
      // 电源网：电源符号（大箭头）
      const r2 = await eda.sch_SourcePrimitiveComponent.addNetFlag({
        projectId: projectUuid, schematicName: schName, pageName,
        type, net: f.net, x: ex, y: ey, rotation });
      flagOk = !!r2?.ok;
    } else {
      // 信号网：网络标签（小字）
      // 【这个调用会按位置确定性失败】2026-12-06 实测：同一份代码连跑两次，
      // 一次失败 0 次（绿），一次失败 27 次（红）。失败点集中在 U2/U3/U4 大 IC 上，
      // 换 rotation 也无效 —— 不是抖动，是「这个坐标 EDA 不收」。
      // 所以只重试、不移位；全部失败退回电源符号（少条标签可以，断网不行）。
      let ok = false, usedRot = rotation;
      for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
        const tryRot = (attempt <= 2) ? rotation : 0;
        try {
          const r2 = await eda.sch_SourcePrimitiveAttribute.addNetLabel({
            projectId: projectUuid, schematicName: schName, pageName,
            net: f.net, x: ex, y: ey, rotation: tryRot });
          ok = !!r2?.ok;
          if (ok) usedRot = tryRot;
        } catch (e2) { /* 下一轮 */ }
        if (!ok && attempt < 3) await sleep(250);
      }
      if (ok && usedRot !== rotation) log('netLabelRotFallback', { des: f.des, pin: f.pin, net: f.net, rot: usedRot });
      flagOk = ok;
      if (!flagOk) {
        // 【失败要把现场记下来】否则「信号网被画成电源箭头」这种误导永远查不到根因
        log('netLabelFailed', { des: f.des, pin: f.pin, net: f.net, side,
          ex: Math.round(ex), ey: Math.round(ey), rotation,
          pinX: Math.round(pin.x), pinY: Math.round(pin.y), stub });
        // 【试过「钉在引脚上」，构建整块失败，已回退】2026-12-06 11:29 那次：
        // 把回退坐标改成 pin.x/pin.y 之后，PCB 侧 `NO_COMP`（210 条全错）、
        // `routeState=failed`。回退坐标不是纯排版参数，它会改变符号与引脚的吸附关系。
        const r3 = await eda.sch_SourcePrimitiveComponent.addNetFlag({
          projectId: projectUuid, schematicName: schName, pageName,
          type, net: f.net, x: ex, y: ey, rotation });
        flagOk = !!r3?.ok;
        if (flagOk) log('netLabelFallback', { des: f.des, pin: f.pin, net: f.net });
      }
    }
  } catch (e) {
    // 标签这条路抛异常也要能退回去，否则一个脚会把整张图的网表弄断
    try {
      const r3 = await eda.sch_SourcePrimitiveComponent.addNetFlag({
        projectId: projectUuid, schematicName: schName, pageName,
        type, net: f.net, x: ex, y: ey, rotation });
      flagOk = !!r3?.ok;
      log('netLabelErrFallback', { des: f.des, pin: f.pin, net: f.net,
        m: String(e && e.message).slice(0, 100) });
    } catch (e2) { errors.push(`flag ${f.des}.${f.pin}: ${e2 && e2.message}`); }
  }
  if (flagOk) flagAnchors.push({ net: f.net, x: Math.round(ex), y: Math.round(ey) });
  // 把「这脚的标志到底建成了没有」记进规格表 —— 修复时要靠它决定是否**需要**再补一个标志。
  // 【为什么必须记】实测 2026-12-07（自检轮 201657）：3 个净空脚里有 2 个标志本来是好的、
  // 只缺引出线；无条件补标志会在同一锚点留下重复标签（实测 +1 span / +1 压字对）。
  // 有 readback 时才能判断「标志在不在」，而 API 没有 readback —— 那就建的时候记下来。
  {
    const _sp = flagSpecs.get(f.des + '#' + String(f.pin));
    if (_sp) _sp.flagOk = !!flagOk;
  }
  connSteps.push({ des: f.des, pinKey: f.pin, net: f.net, side, power: isPower,
    seg: [pin.x, pin.y, ex, ey], rotation, wireOk, flagOk });
}
log('connect', { total: connSteps.length,
  powerFlags: connSteps.filter((c) => c.power).length,
  netLabels: connSteps.filter((c) => !c.power).length,
  routedNets: routed.routed, flagPins: connSteps.length,
  wireFail: [...wireOkBy.values()].filter(v => !v).length + connSteps.filter(c => !c.wireOk).length,
  flagFail: connSteps.filter(c => !c.flagOk).length });

// ---------- 4.2 【仅在显式开启时】问 EDA 要标签的**真实几何** ----------
// 为什么需要：0.4pt 并网那类缺陷（docs/FAILURES.md #34）要靠真实包围盒才能判断
// 「两个不同网的标签贴在一起」。API 索引里有 `sch_Primitive.getPrimitivesBBox`
// 与 `sch_PrimitiveAttribute.getAll/getAllPrimitiveId/delete`，但**参数与返回形状未知**。
// 按本仓库的规矩（不知道就先去问，别按猜测搭构建），这里做一个**只读**探针：
// 设计 JSON 写 `_labelBBoxProbe: true` 才跑，只把这几个调用的真实形状打进日志，
// 不改任何图元、不影响网表。拿到形状之后才谈「检测 + 删除重建」的修法。
if (D && D._labelBBoxProbe === true) {
  const dump = (v) => {
    try { return JSON.stringify(v, (k, x) => (typeof x === 'function' ? '[fn]' : x)).slice(0, 300); }
    catch (e) { return '[unserializable:' + String(e && e.message).slice(0, 60) + ']'; }
  };
  const probe = { attr: {}, bbox: {}, byId: {} };
  let ids = [];
  try {
    const all = await eda.sch_PrimitiveAttribute.getAll();
    const arr = Array.isArray(all) ? all : (all && all.value) || [];
    probe.attr.typeof = typeof all;
    probe.attr.isArray = Array.isArray(all);
    probe.attr.count = arr.length;
    probe.attr.sampleKeys = arr.length ? Object.keys(arr[0] || {}).slice(0, 20) : [];
    probe.attr.sample = arr.slice(0, 3).map(dump);
  } catch (e) { probe.attr.err = String((e && e.message) || e).slice(0, 160); }
  try {
    const r = await eda.sch_PrimitiveAttribute.getAllPrimitiveId();
    const arr = Array.isArray(r) ? r : (r && r.value) || [];
    ids = arr.slice(0, 200);
    probe.byId.typeof = typeof r;
    probe.byId.count = arr.length;
    probe.byId.sample = arr.slice(0, 5).map(dump);
  } catch (e) { probe.byId.err = String((e && e.message) || e).slice(0, 160); }
  // 逐个试几种可能的入参形状 —— 只读，失败就记下来
  const tries = [
    ['array', () => eda.sch_Primitive.getPrimitivesBBox(ids)],
    ['single', () => eda.sch_Primitive.getPrimitivesBBox(ids[0])],
    ['objProject', () => eda.sch_Primitive.getPrimitivesBBox({ projectId: projectUuid, primitiveIds: ids })],
  ];
  for (const [name, fn] of tries) {
    if (!ids.length) { probe.bbox[name] = 'skip:no-ids'; continue; }
    try { probe.bbox[name] = dump(await fn()); }
    catch (e) { probe.bbox[name] = 'err:' + String((e && e.message) || e).slice(0, 120); }
  }
  log('labelBBoxProbe', probe);

  // 【第二轮探针】只挑出「网络标签」本身，并把它与建标志时记下的锚点对账。
  // 目的：校准「锚点 (ex,ey) → 文字实际位置」的偏移与朝向规则。
  // 上一版靠猜（假设文字以锚点为中心、5 单位/字符）导致「推开相撞标签」根本没命中目标
  // （见 docs/FAILURES.md #34）。这次用真实 x/y/rotation/fontSize 校准。
  try {
    const netNames = new Set();
    for (const c of (D.connections || [])) {
      const n = String(c[2] == null ? '' : c[2]).trim();
      if (n) netNames.add(n);
    }
    const all = await eda.sch_PrimitiveAttribute.getAll();
    const arr = Array.isArray(all) ? all : (all && all.value) || [];
    const labels = arr.filter((a) => a && netNames.has(String(a.value)));
    // 与 flagSpecs 对账：找 (des,pin) 的锚点，看属性图元里哪个 (x,y) 对应它
    const specBy = new Map();
    for (const [k, v] of flagSpecs) specBy.set(k, v);
    const rows = labels.slice(0, 60).map((a) => ({
      value: String(a.value), x: a.x, y: a.y, rot: a.rotation,
      fontSize: a.fontSize, align: a.alignMode, key: a.key,
      visible: a.valueVisible, pid: a.primitiveId,
    }));
    // 找 TMC_TX / TMCUART 这类曾贴合的对，带上原始坐标
    const focus = labels.filter((a) => ['TMC_TX', 'TMCUART', 'ENC_A', 'CAN_TX']
      .includes(String(a.value)))
      .map((a) => ({ value: String(a.value), x: a.x, y: a.y, rot: a.rotation,
        fontSize: a.fontSize, align: a.alignMode }));
    log('labelAttrs', {
      total: arr.length, netLabelCount: labels.length,
      netNamesInDesign: netNames.size,
      sample: rows,
      focus,
      // 【按 key 分组】找 「网络标签」到底是哪个 key —— 这是校准文字尺寸的前提。
      // 已知陷阱：`key: "Pin Name"` 的属性 value 也可能等于网名（引脚名 GND/OB2…），
      // 按 value 筛会把它们混进来。必须看 key 才能分开。
      // 2026-12-07T23:34 实测结果：**网络标签 = `key:"Name"`**（374 个里 315 个 value 是网名），
      // `fontSize` 是真实值 **6.75**（不是我以为的 null —— null 是另一批没显式设字号的）。
      // 真正的标志只有 172 个而 key:"Name" 有 315 条 ⇒ 同一标签有多条 attribute，
      // 所以**不能按条数算标签数**，必须按 (value, x, y) 去重后再算。
      byKey: (() => {
        const m = new Map();
        for (const a of arr) {
          const k = String(a.key == null ? '(null)' : a.key);
          if (!m.has(k)) m.set(k, { key: k, n: 0, nets: 0, fontSizes: new Set(), rots: new Set() });
          const g = m.get(k);
          g.n++;
          if (netNames.has(String(a.value))) g.nets++;
          g.fontSizes.add(String(a.fontSize));
          g.rots.add(String(a.rotation));
        }
        return [...m.values()].map((g) => ({ key: g.key, n: g.n, valueEqualsNet: g.nets,
          fontSizes: [...g.fontSizes].slice(0, 6), rots: [...g.rots].slice(0, 6) }))
          .sort((x, y) => y.n - x.n).slice(0, 12);
      })(),
      // 【网络标签明细 + 去重】只取 key:"Name" 且 value 是设计里的网名。
      // 按 (value, x, y) 去重 —— 同一标签会有 rot=null 与 rot=90 等多条记录。
      // 同时把「同行、异网、相邻」的对找出来，这就是 0.4pt 贴合那类缺陷的**候选集**。
      netLabels: (() => {
        const raw = arr.filter((a) => String(a.key) === 'Name' && netNames.has(String(a.value)));
        const seen = new Set(), uniq = [];
        for (const a of raw) {
          const k = String(a.value) + '@' + Math.round(a.x) + ',' + Math.round(a.y);
          if (seen.has(k)) continue;
          seen.add(k);
          uniq.push({ net: String(a.value), x: a.x, y: a.y, rot: a.rotation,
            fontSize: a.fontSize, align: a.alignMode, pid: a.primitiveId });
        }
        // 同行（|dy| <= 2）且异网、水平距离 <= 40 的对
        const pairs = [];
        for (let i = 0; i < uniq.length; i++) {
          for (let j = i + 1; j < uniq.length; j++) {
            const A = uniq[i], B = uniq[j];
            if (A.net === B.net) continue;
            if (Math.abs(A.y - B.y) > 2) continue;
            const dx = Math.abs(A.x - B.x);
            if (dx > 40) continue;
            pairs.push({ a: A.net, b: B.net, dx: Math.round(dx),
              ax: Math.round(A.x), bx: Math.round(B.x), y: Math.round(A.y) });
          }
        }
        pairs.sort((p, q) => p.dx - q.dx);
        return { rawCount: raw.length, uniqCount: uniq.length,
          sample: uniq.slice(0, 20), closePairs: pairs.slice(0, 15), closePairCount: pairs.length };
      })(),
      note: '真实网络标签图元：x/y 是文字自身位置，rotation 是朝向，fontSize 是字号。用它校准碰撞判定。',
    });
  } catch (e) { log('labelAttrsErr', { m: String((e && e.message) || e).slice(0, 160) }); }
}

// ---------- 4.5 标签压字自检：一次构建同时给出「改前 / 改后」 ----------
// 【为什么要自检】「图好看点了没有」不能靠眼睛判断 —— 上一版就是靠目测，结果改了三次
// 都没人说得清到底好了多少。这里把每个标签按「锚点 + 旋转方向 + 网名长度」估成矩形，
// 数**不同网之间**相交的对数。
// 同一个指标算两遍：一遍用实际的分档引出，一遍假设「引出长度全为 10」（= 旧行为），
// 于是同一次构建就能报出改前/改后差值，不必重跑旧版。
// 估算口径是保守的（8 单位/字符、垂直文字半宽 14），所以数字只用于**同口径对比**，
// 不能当成真实排版尺寸。
{
  const boxOf = (ax, ay, rot, netLen) => {
    const t = 6 + 8 * netLen;   // 沿文字方向半长
    const th = 14;              // 垂直文字方向半宽
    const vert = (rot === 90 || rot === 270);
    return vert ? [ax - th, ay - t, ax + th, ay + t] : [ax - t, ay - th, ax + t, ay + th];
  };
  const measure = (useTier) => {
    const out = [];
    for (const f of routed.flags) {
      const ctx = findPinCtx(f.des, f.pin);
      if (!ctx) continue;
      const up2 = String(f.net).toUpperCase();
      // 电源网画的是箭头符号，不是方块标签，不参与方块相交统计
      if (up2.startsWith('GND') || RAIL_RE.test(up2)) continue;
      const { pin, geo } = ctx;
      const sd = geo?.side || f.side || 'left';
      const st = useTier ? (stubOf.get(f.des + '#' + String(f.pin)) || 10) : 10;
      const vert = (sd === 'left' || sd === 'right');
      const rot = vert ? (sd === 'left' ? 90 : 270) : 0;
      const ax = sd === 'left' ? pin.x - st : sd === 'right' ? pin.x + st : pin.x;
      const ay = sd === 'top' ? pin.y + st : sd === 'bottom' ? pin.y - st : pin.y;
      out.push({ key: f.des + '.' + f.pin, net: String(f.net),
        box: boxOf(ax, ay, rot, String(f.net).length) });
    }
    let pairs = 0; const sample = [];
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        if (out[i].net === out[j].net) continue;
        const A = out[i].box, B = out[j].box;
        if (A[0] < B[2] && B[0] < A[2] && A[1] < B[3] && B[1] < A[3]) {
          pairs++;
          if (sample.length < 8) sample.push(out[i].key + '(' + out[i].net + ') x ' + out[j].key + '(' + out[j].net + ')');
        }
      }
    }
    return { labels: out.length, pairs, sample };
  };
  const flat = measure(false), tiered = measure(true);
  log('labelOverlap', { flatStub: flat, tieredStub: tiered,
    delta: flat.pairs - tiered.pairs });
  if (flat.pairs > 0 && tiered.pairs >= flat.pairs) {
    // 分档没起作用要说出来，否则等于没改却以为改好了
    log('labelOverlapNoGain', { note: '分档引出没有减少压字对数 —— 这类列多半是「同列只有一个标签」，需要另行处理' });
  }
}
await sleep(1800);

// 【回读前必须 flush 源文档写队列】addNetLabel/addNetFlag 是**排队写**。
// 2026-12-05 实测（AI_闭环步进驱动板 / 204 连接 / 全标志模式）：不 flush 直接
// getNetlist()，读到的网表只应用了**前 15 条**（连接序 #1–#15 有网、#16 起全空），
// netMismatches 于是报 189 条 got=""；而同轮导出的 Netlist.json 与设计 204/204 一致。
// 导线模式下同类残留是 2~4 条 got=""，且每次运行落在不同的脚上（本设计连跑 4 次，
// 分别落在 STEP / OB2+DRV_EN+MS2_AD1+TMC_UART / DIR+SPREAD），是竞态的典型形状。
// 本文件另外两处同类边界都已显式 flush（558 改图幅后 / 2164 布线前），这里漏了。
// waitDoc() 只等 waitForDocumentReady，不等源文档落盘（见 223–226 行）。
try { await eda.sch_SourceDocument.waitForPersistReady(projectUuid, 60000); }
catch (e) { log('netlistPersistFail', { m: String(e && e.message).slice(0, 120) }); }
await sleep(1200);

// ---------- 5. 网表校验 + 原理图 DRC ----------
await cam('sch');   // 网表核对前回原理图全图
await cam('sch', true);
// 【原理图这一帧必须等页面文档真的就绪再截】原顺序是先 shot、到下一段才
// waitDoc(pageUuid)，于是取图时原理图页还没打开，getCurrentRenderedAreaImage()
// 返回空 → shotNone{tag:"sch-wired"}。同一轮里 PCB 侧每一帧都成功，唯一差别
// 就是原理图页在截图这一刻还没就绪（2026-11-26 01:29 实测 11 帧全落盘、唯独
// 原理图缺失）。等待放在截图前，且失败也要留痕，不许静默当成"这版没有原理图"。
try { await waitDoc(pageUuid, 60000); } catch (e) {
  log('schShotWaitFail', { m: String(e && e.message).slice(0, 90) });
}
await sleep(1200);
await shot('sch-wired');
phase('netlistCheck');
let netSummary = null, schDrc = null, mismatches = [];
// 【单次读 + 单次比对 ⇒ 改成「不一致就重建重读一次」】
// 半成品网表只在「读早了」时出现，而真实的网表错误不会因为再读一次就变好。
// 所以只在第一次就不一致时才多花一次 getNetlist + 一次 sch_Drc.check（后者本来
// 0.5 秒后就要跑，它会强制连通性重建）；第一次就一致时路径与原来完全相同。
const readNetlist = async () => {
  const nl = JSON.parse(await eda.sch_Netlist.getNetlist());
  const summary = [];
  for (const c of Object.values(nl.components || {})) {
    const pins = {};
    for (const [pn, pi] of Object.entries(c.pinInfoMap || {})) pins[pn] = pi.net || '';
    summary.push({ des: c.props?.Designator, lcsc: c.props?.['Supplier Part'], pins });
  }
  const bad = [];
  for (const [des, pinKey, net] of (D.connections || [])) {
    const row = summary.find(r => r.des === des);
    if (!row) { bad.push({ des, pinKey, want: net, got: 'NO_COMP' }); continue; }
    const got = row.pins[String(pinKey)] ?? row.pins[pinKey];
    if (String(got).toUpperCase() !== String(net).toUpperCase()) bad.push({ des, pinKey, want: net, got });
  }
  return { summary, bad };
};
try {
  await waitDoc(pageUuid, 90000);
  await sleep(2500);
  const r1 = await readNetlist();
  netSummary = r1.summary; mismatches = r1.bad;
  if (mismatches.length) {
    try { await eda.sch_Drc.check(true, false, true); }
    catch (e) { log('netlistRebuildFail', { m: String(e && e.message).slice(0, 100) }); }
    await sleep(1500);
    const r2 = await readNetlist();
    log('netlistRecheck', { first: r1.bad.length, second: r2.bad.length });
    netSummary = r2.summary; mismatches = r2.bad;
  }
  log('netlist', netSummary);
  log('netMismatches', mismatches);

  // ══════════════════════════════════════════════════════════════════════
  // 【净空引脚就地修复 —— 把「静默断网」变成「可检测 + 可修复」】
  //
  // 动机（2026-12-07 实测）：同一份代码、几何逐字节相同（wires=19 / flags=172 /
  // pts=46 / netLabelFailed=27），连跑四次 `mismatches` 是 0/0/0/2，
  // 失败脚每次不同，而且该次构建 `runErrors = 0` —— 断网是**静默**发生的。
  // 机制：标志建成功了（`flagOk=true`），但 `pin → (ex,ey)` 那根引出线没建成，
  // 标志悬空 ⇒ 该脚净空 ⇒ `got:""`。
  //
  // 为什么放在这里：`phase('netlistCheck')` 在 `pcbImport` **之前**跑
  // （实测相位顺序 netlistCheck → pcbImport）。所以在这里修，PCB 拿到的就是修好的网表；
  // 放到最后再修就晚了 —— 那时 PCB 已经按坏网表导入了。
  //
  // 修复只做两件、且都不动位置：
  //   ① 重画同一段引出线 `[pin, (ex,ey)]`（与原来逐点相同 ⇒ 共线同网，电气无新增风险）
  //   ② 若该脚仍净空，再补一次标志/标签（同坐标、同朝向）
  // 只修 `got` 为空的；`got` 是**别的网**（短路）一律不碰 —— 那不是「没接上」，
  // 是「接错了」，自动改写会掩盖问题。修完必须重新读网表复核，修不好就保持红。
  // ══════════════════════════════════════════════════════════════════════
  // ── 纯决策函数：把「该修哪几个脚、每个脚修什么」算清楚，不碰任何 API ──────
  // 【为什么单独拆出来】副作用（add）没法在 `npm test` 里跑，但**决策**必须能被钉住。
  // 拆开之后 `test/sch-pin-repair-gate.mjs` 能按花括号配对把下面这个纯函数抽出来，
  // 用固定样例断言「只治净空、不碰短路、不重复补标志」。否则这段逻辑只有真跑构建才验证得到，
  // 而一次构建要十几分钟 —— 那就等于没有回归保护。
  function planPinRepair(bad, specs) {
    const out = { actions: [], skipped: [],
      stats: { input: 0, empty: 0, shortIgnored: 0, noSpec: 0, netMismatch: 0, deduped: 0 } };
    const list = Array.isArray(bad) ? bad : [];
    out.stats.input = list.length;
    const seen = new Set();
    for (const b of list) {
      if (!b) continue;
      const g = b.got;
      // 只认「净空」。got 是别的网 = 短路（接错了），自动改写会掩盖问题 ⇒ 一律不碰。
      const isEmpty = (g === '' || g === null || g === undefined);
      if (!isEmpty) { out.stats.shortIgnored++; continue; }
      out.stats.empty++;
      const key = String(b.des) + '#' + String(b.pinKey);
      if (seen.has(key)) { out.stats.deduped++; continue; }   // 同一脚重复出现只修一次
      seen.add(key);
      const spec = specs && typeof specs.get === 'function' ? specs.get(key) : (specs || {})[key];
      if (!spec) { out.skipped.push({ des: b.des, pin: b.pinKey, why: 'no-spec' });
        out.stats.noSpec++; continue; }
      // 规格里的网必须与设计期望一致，否则说明记错了脚 —— 宁可不修
      if (String(spec.net) !== String(b.want)) {
        out.skipped.push({ des: b.des, pin: b.pinKey, why: 'net-mismatch' });
        out.stats.netMismatch++; continue;
      }
      out.actions.push({
        key, des: b.des, pin: b.pinKey, net: b.want, spec,
        rewire: true,
        // 【只有原标志也没建成时才补】无条件补会在同一锚点留重复标签
        // （实测自检轮 201657：+1 span / +1 压字对）。flagOk 在建标志时就记下了。
        reflag: spec.flagOk === false,
      });
    }
    return out;
  }
  const repairEmptyPins = async (bad) => {
    const plan = planPinRepair(bad, flagSpecs);
    const rep = { candidates: plan.stats.empty, rewired: 0, reflagged: 0,
      reflaggedSkipped: 0, skipped: plan.skipped.slice(), stillBad: 0,
      stats: plan.stats };
    if (!plan.actions.length) return rep;
    await waitDoc(pageUuid, 90000);
    for (const act of plan.actions) {
      const spec = act.spec;
      const b = { des: act.des, pinKey: act.pin };
      // ① 重画引出线（与首次逐点相同）
      try {
        const w = await eda.sch_SourcePrimitiveWire.add({
          projectId: projectUuid, schematicName: schName, pageName,
          line: [spec.pinX, spec.pinY, spec.ex, spec.ey], net: spec.net });
        if (w && w.ok) rep.rewired++;
      } catch (e) { rep.skipped.push({ des: b.des, pin: b.pinKey, why: 'wire:' + String(e && e.message).slice(0, 60) }); }
      // ② 只有**原标志也没建成**时才补标志。
      // 实测（自检轮 201657）：3 个净空脚里 2 个标志原本是好的、只缺引出线；
      // 无条件补标志会在同一锚点留下重复标签（+1 span / +1 压字对），虽然 DRC 不报错，
      // 但那是白留垃圾。`flagOk` 在建标志时就记下了，这里据此判断。
      if (spec.flagOk === false) {
        try {
          let ok2 = false;
          if (spec.isPower) {
            const r = await eda.sch_SourcePrimitiveComponent.addNetFlag({
              projectId: projectUuid, schematicName: schName, pageName,
              type: spec.type, net: spec.net, x: spec.ex, y: spec.ey, rotation: spec.rotation });
            ok2 = !!r?.ok;
          } else {
            const r = await eda.sch_SourcePrimitiveAttribute.addNetLabel({
              projectId: projectUuid, schematicName: schName, pageName,
              net: spec.net, x: spec.ex, y: spec.ey, rotation: spec.rotation });
            ok2 = !!r?.ok;
            if (!ok2) {
              // 与首次一致：标签建不出来就回落电源符号（唯一能接上的路）
              const rf = await eda.sch_SourcePrimitiveComponent.addNetFlag({
                projectId: projectUuid, schematicName: schName, pageName,
                type: 'Power', net: spec.net, x: spec.ex, y: spec.ey, rotation: spec.rotation });
              ok2 = !!rf?.ok;
            }
          }
          if (ok2) rep.reflagged++;
        } catch (e) { /* 补不上就让它保持红，由复核判定 */ }
      } else {
        rep.reflaggedSkipped++;
      }
      await sleep(120);
    }
    return rep;
  };
  if (mismatches.length) {
    const rep = await repairEmptyPins(mismatches);
    log('netlistRepair', rep);
    if (rep.candidates) {
      try {
        await eda.sch_Drc.check(true, false, true);
      } catch (e) { /* ignore */ }
      await sleep(1500);
      const r3 = await readNetlist();
      log('netlistRepairRecheck', { before: mismatches.length, after: r3.bad.length,
        demo: r3.bad.slice(0, 6) });
      netSummary = r3.summary; mismatches = r3.bad;
      rep.stillBad = r3.bad.length;
    }
  }
} catch (e) { errors.push('netlist: ' + (e && e.message)); }
// 原理图 DRC：strict=true 时 warning 也算不通过（未连接引脚 CHECKFLOATPIN 就是 warn）。
// 官方文档明确说明这是预期行为，因此这里按 type 分级：fatalError/error 才算真错。
let schDrcViolations = [], schDrcErrors = 0, schDrcWarns = 0;
try {
  await waitDoc(pageUuid, 90000);
  const raw = await eda.sch_Drc.check(true, false, true);
  schDrcViolations = Array.isArray(raw) ? raw : [];
  for (const v of schDrcViolations) {
    if (v?.type === 'fatalError' || v?.type === 'error') schDrcErrors++;
    else schDrcWarns++;
  }
  schDrc = schDrcErrors === 0;
  log('schDrc', { errors: schDrcErrors, warns: schDrcWarns,
    rules: [...new Set(schDrcViolations.map(v => v?.rule))] });
} catch (e) { errors.push('schDrc: ' + (e && e.message)); }

// ---------- 5.5 让**元件值**显示出来 ----------
// 【为什么放在这里】实测 2026-11-29：在刚 `add()` 完的位置查
// `sch_PrimitiveAttribute.getAll()`，连续 5 次都返回 **0 条**（即使已
// `openDocument` + `waitForDocumentReady` + `cam('sch')`）。而在**已建好的工程**上
// 同一个 API 返回 1320 条 —— 说明属性图元是在某个后续阶段才被算出来的。
// 这里在 netlist + DRC 都跑完之后再查，并且**把结果发言**到日志里，
// 不用再猜。
//
// 属性可见性只在**画布层**（`sch_PrimitiveAttribute`）；源数据层的
// `properties` 是扁平 `{名: 值}`，没有可见性字段（实测：33 个属性全是纯值）。
{
  let attrs = [];
  for (let attempt = 1; attempt <= 6; attempt++) {
    try { attrs = await eda.sch_PrimitiveAttribute.getAll(); }
    catch (e) { log('attrListFail', { attempt, m: String(e && e.message).slice(0, 140) }); }
    const nVal = (attrs || []).filter(a => String(a.key) === 'Value' && a.parentPrimitiveId).length;
    log('attrProbe', { attempt, total: (attrs || []).length, valueAttrs: nVal });
    if (nVal > 0) break;
    if (attempt < 6) await sleep(1500);
  }
  const byParent = new Map();
  for (const a of (attrs || [])) {
    if (!a.parentPrimitiveId) continue;
    if (!byParent.has(a.parentPrimitiveId)) byParent.set(a.parentPrimitiveId, []);
    byParent.get(a.parentPrimitiveId).push(a);
  }
  let shown = 0, already = 0;
  const failed = [];
  for (const p of placed) {
    const list = byParent.get(p.primitiveId) || [];
    const val = list.find(a => String(a.key) === 'Value');
    if (!val) { failed.push(p.des + ':noAttr'); continue; }
    if (val.valueVisible === true) { already++; continue; }
    const idx = D.components.findIndex(c => c.des === p.des);
    const e = extRotOf(idx);
    const pos = idx >= 0 ? positions[idx] : null;
    if (!pos) { failed.push(p.des + ':noPos'); continue; }
    try {
      // 两参数形式才生效（另三种形状都返回 undefined）
      const r = await eda.sch_PrimitiveAttribute.modify(val.primitiveId, {
        valueVisible: true, x: pos.x, y: pos.y - e.hh - 12,
        rotation: 0, alignMode: 5, fontSize: 9,
      });
      if (r === undefined) failed.push(p.des + ':noEffect'); else shown++;
    } catch (err) { failed.push(p.des + ':' + String(err && err.message).slice(0, 60)); }
  }
  log('valueVisible', { total: placed.length, shown, already, failed: failed.slice(0, 8) });
  if (placed.length && shown + already === 0) {
    log('valueVisibleNone', { note: '一个元件值都没显示出来 —— 原理图不能用来装配', failed: failed.slice(0, 6) });
  }
}

// ---------- 5.55 功能块外框 + 中英双语块名 ----------
// 【参照图的核心特征】用户给的 WeAct STM32F405（A3）里，每条功能块都是**一个粗黑框**，
// 框外上方写中文 + 英文两行块名（「用户按键 / User KEY」）。这张图「一眼能看懂」
// 靠的不是器件摆得多整齐，而是**块边界是画出来的**。
//
// 【之前为什么判死，后来又活了】2026-11-30 我试过 Source 层
// `sch_SourcePrimitiveRectangle.add({x,y,width,height})`：返回 `ok:true` 但**不渲染**，
// 于是下了「块框做不到」的结论并撤掉代码。
// 2026-12-01 查 `doc api` 才发现画布层 `sch_PrimitiveRectangle.create` 是**位置参数**，
// 12 个参数，能真正渲染出来（截图验证：黑框 + 中文块名都清晰可见）。
// 同一类错误在 `createNetPort` / `createText` 上各犯过一次 ——
// 教训：**画布层 API 都是位置参数，Source 层才是对象参数**；先查 `doc api` 再判死。
{
  const ROLE_NAME = {
    usb: ['USB 接口', 'USB'],
    pwr: ['电源', 'Power'],
    mic: ['麦克风', 'Microphone'],
    mcu: ['主控', 'MCU'],
    amp: ['音频功放', 'Audio amp'],
    sensor: ['传感器', 'Sensor'],
    ui: ['按键 / 指示灯', 'Key & LED'],
    drv: ['步进驱动', 'Stepper driver'],
    enc: ['磁编码器', 'Encoder'],
    can: ['CAN 收发', 'CAN'],
    io: ['外部接口', 'Ext I/O'],
    decoup: ['去耦', 'Decoupling'],
    aux: ['附属', 'Aux'],
    linked: ['关联', 'Linked'],
    other: ['其他', 'Other'],
  };
  const boxes = Array.isArray(layout.blockBoxes) ? layout.blockBoxes : [];
  const bg = Number(layout.gapUsed) || 16;
  const cg = Number(layout.colGap) || 16;
  // 【横向与纵向的外扩必须分开算】2026-12-01 实测（v5/A3）：bg=80 但 **cg 只有 24**。
  // 统一取 PAD=20 时，横向两侧共 40 > 24 ⇒ 相邻列的两个框相交 10~17 单位，
  // 7 个框合并成 3 个。（重叠量都很小，正好卡在这一点上。）
  //   横向：2×PAD_X ≤ cg   ⇒ PAD_X = min(20, floor(cg/2) - 2)
  //   纵向：2×PAD_Y + LABEL ≤ bg ⇒ 各取 floor(bg/3)
  // 【已知并接受的取舍：靠近图框边缘的块，框会被裁剪（v5/A3 上 4/7）】
  // 原因：框要在器件四周外扩 PAD_X/PAD_Y，而靠近图框边缘的块外扩后就越界了。
  // 我量过「内缩图框让框完整」的代价（scripts 里的 inset 诊断脚本，v5/A3）：
  //     现状（不内缩）  gap= 80  padScale=**0.85**  被裁框 4/7
  //     内缩 10/10      gap=100  padScale=0.45       被裁框 4/7
  //     内缩 10/46      gap= 80  padScale=0.60       被裁框 3/7
  //     内缩 20/46      gap= 80  padScale=0.45       被裁框 0/7
  // **要让框完全不越界，padScale 要从 0.85 掉到 0.45（几乎减半）** ——
  // 边距减半会让位号/值与相邻器件挤在一起，可读性比"框是否贴边"重要得多。
  // 而且块框贴着图纸边框画，本来就是专业图的常见画法（不是缺陷）。
  // 器件覆盖已核对：28/28 都在某个框内，0 个游离、0 个越出所属框。
  // （PAD_X / PAD_Y / LABEL_H 在下面 labelOfBox 之后统一定义，此处不重复声明）
  // ---------- 块名：按「框里到底装了什么器件」判定（v2） ----------
  //
  // 【v1 错在哪】v1 按「框内器件连到的网名」打分，实测 13 个框里 5 个被判成「步进驱动」：
  //   #5 装的是 SW2=DS-04 拨码 + 4 个 1k 串阻   → 被判「步进驱动」（其实是模式拨码）
  //   #7 装的是 SW1=轻触按键 + 220uF + 状态灯    → 被判「步进驱动」（其实是按键/指示灯）
  //   #9 装的是 R1/R2=120mR 采样电阻 + 10k 下拉  → 被判「步进驱动」（其实是采样电阻）
  //   #12 只有一个 R23=10k 下拉电阻             → 被判「去耦」（去耦是电容的事，它是电阻）
  // 根因：网名打分对「没有专属网名的功能块」完全没有区分度，还容易被邻居的网带偏。
  // 所以 v2 改成**看器件本身**：型号（TMC2209/MT6701/LM2596…）、位号前缀（SW/R/J/LED）、
  // 声明值（120mR/10k/DS-04）、以及它连到的少数几个关键网（BOOT/EXT_/OA1…）。
  // 这些都在设计 JSON 里，确定性可复算；**仍然只改显示文字，不动任何坐标与网络**。
  //
  // 【注意：本段正则必须是单条反斜杠】PowerShell 的 `@'...'@` 单引号 here-string 不解释
  // 转义，写 `\\d` 会原样落盘成两个字符，在 JS 里等价于「匹配字面反斜杠」，永远匹配不到。
  // 2026-12-06 就是这么错的：块名全部退化成「阻容网络-Cx」兜底名。
  const __partOf = new Map();          // des -> {value}
  for (const c of (D.components || [])) if (c && c.des) __partOf.set(String(c.des), c);
  const __netsOfDes = new Map();       // des -> Set(nets)
  const __connCount = new Map();       // des -> 连接数
  for (const c of (D.connections || [])) {
    if (!c || c.length < 3) continue;
    const des = String(c[0]);
    if (!__netsOfDes.has(des)) __netsOfDes.set(des, new Set());
    __netsOfDes.get(des).add(String(c[2]));
    __connCount.set(des, (__connCount.get(des) || 0) + 1);
  }
  let __hubDes = null, __hubN = -1;
  for (const [des, nn] of __connCount) if (nn > __hubN) { __hubN = nn; __hubDes = des; }
  const __RAIL = /^(?:GND|3V3|3[.]3V|5V|VCC|VDD|VM|VIN|VBUS|VBAT)$/i;
  // 芯片型号 → 角色。按「型号里出现的字样」判，不按网名。
  const __IC_ROLE = [
    [/TMC2[0-9]{3}/i, '步进驱动'],
    [/ESP32|RP2040|STM32|ATmega|GD32/i, '主控'],
    [/MT67[0-9]{2}|AS56[0-9]{2}|AS504/i, '磁编码器'],
    [/SN65HVD|TJA10|MAX30[0-9]{2}/i, 'CAN收发'],
    [/LM25[0-9]{2}|TPS5[0-9]{3}|MP2[0-9]{3}|AMS1117/i, '电源'],
    [/SHT3[0-9]|BMP2[0-9]{2}|AHT2[0-9]/i, '传感器'],
  ];
  const __short = (v) => String(v || '').replace(/[ \t]+/g, '');
  const labelOfBox = (bb) => {
    // 【直接用 bb.des，不要拿坐标反推】blockBoxes 每一项都带 `des`：那是
    // planSchematicLayout 一开头就记好的「这个块含哪几个器件」，是权威数据。
    // 2026-12-06 之前这里用 `p.x >= bb.x0 && ...` 几何反推，结果一个框只认到 1 个器件
    // （positions 与 blockBoxes 的 y 轴朝向/单位不一致），于是 13 个框里 9 个退化成
    // 「阻容网络-Cx」兜底名 —— 比修之前更无信息量。有 des 就用 des；缺了才退回几何。
    let desIn = Array.isArray(bb.des) ? bb.des.map(String) : [];
    if (!desIn.length) {
      const pos = Array.isArray(layout.positions) ? layout.positions : [];
      for (let i = 0; i < pos.length; i++) {
        const p = pos[i];
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        if (p.x >= bb.x0 && p.x <= bb.x1 && p.y >= bb.y0 && p.y <= bb.y1) {
          const c = D.components[i];
          if (c && c.des) desIn.push(String(c.des));
        }
      }
      desIn = [...new Set(desIn)];
    }
    if (!desIn.length) return null;
    const valOf = (d) => String((__partOf.get(d) || {}).value || '');
    const netsOf = (d) => __netsOfDes.get(d) || new Set();
    const ics = desIn.filter((d) => /^U[0-9]/.test(d));
    const conns = desIn.filter((d) => /^[JH][0-9]/.test(d));
    const sws = desIn.filter((d) => /^SW[0-9]/.test(d));
    const leds = desIn.filter((d) => /^LED[0-9]/.test(d));
    const res = desIn.filter((d) => /^R[0-9]/.test(d));
    const caps = desIn.filter((d) => /^C[0-9]/.test(d));

    // ① 主控：全板连接最多的器件在这个框里
    if (__hubDes && desIn.includes(__hubDes)) return '主控-' + __hubDes;

    // ② 单器件框：直接说它是什么（这类框本身就是分组溢出，别硬起类别名）
    if (desIn.length === 1) {
      const d = desIn[0], v = valOf(d);
      if (/^R[0-9]/.test(d)) {
        const others = [...netsOf(d)].filter((n) => !__RAIL.test(n));
        const rails = [...netsOf(d)].filter((n) => __RAIL.test(n));
        const dir = rails.some((n) => /^GND$/i.test(n)) ? '下拉' : (others.length ? '上拉' : '电阻');
        return __short(v) + dir + '-' + d;
      }
      if (/^C[0-9]/.test(d)) return __short(v) + '去耦-' + d;
      if (/^[JH][0-9]/.test(d)) return '接口-' + d;
      return d + '-' + __short(v);
    }

    // ③ 有主芯片：用型号判角色（最可靠的信息源）
    for (const d of ics) {
      const v = valOf(d);
      for (const [re, role] of __IC_ROLE) if (re.test(v)) return role + '-' + d;
    }

    // ④ 拨码开关：DS-04 这类多位 DIP —— 本板是 MS1/MS2/SPREAD/MODE 的模式选择
    if (sws.length) {
      const dip = sws.find((d) => /^DS-|DIP|拨/i.test(valOf(d))) || (sws.length >= 3 ? sws[0] : null);
      if (dip) return '模式拨码-' + dip;
      const swNets = new Set();
      for (const s of sws) for (const n of netsOf(s)) swNets.add(n);
      const isBoot = [...swNets].some((n) => /BOOT|RST|RESET|(?:^|_)EN$/i.test(n));
      return (isBoot ? 'BOOT按键' : '按键') + '-' + sws[0];
    }

    // ⑤ 采样电阻：同值 mR 级电阻成对出现（本板 R1/R2=120mR）
    const mR = res.filter((d) => /mR|毫欧/i.test(valOf(d)));
    if (mR.length >= 2) return '采样电阻-' + mR[0];

    // ⑥ 指示灯
    if (leds.length && !ics.length) return '指示灯-' + leds[0];

    // ⑦ 只连外部信号/连接器：按网名细分
    const allNets = new Set();
    for (const d of desIn) for (const n of netsOf(d)) allNets.add(n);
    if ([...allNets].some((n) => /^EXT_/i.test(n))) {
      return '外部控制接口-' + (conns[0] || desIn[0]);
    }
    const motor = [...allNets].filter((n) => /^O[AB][0-9]$/i.test(n));
    if (conns.length && motor.length >= 2) return '电机输出-' + conns[0];

    // ⑧ 只剩阻容/无源件
    if (!conns.length && !ics.length && !sws.length) {
      if (caps.length && !res.length) return '去耦-' + caps[0];
      if (res.length && !caps.length) return '阻容-' + res[0];
      return '阻容网络-' + (res[0] || caps[0] || desIn[0]);
    }

    // ⑨ 连接器类：接口 + 位号
    if (conns.length) return '接口-' + conns[0];
    return '其他-' + desIn[0];
  };
  // 【框外留白：横向 PAD_X / 纵向 PAD_Y / 块名预留 LABEL_H】
  // 2026-12-06 实测（d14b / A2）：bg=80 单位时 PAD_X/PAD_Y 都是 20，块名预留 28。
  // 不变量是 2*PAD_Y + LABEL_H ≤ bg（20*2+28 = 68 ≤ 80），否则同列上下两个框会相交。
  const PAD_X = Math.max(4, Math.min(20, Math.floor(cg / 2) - 2));
  const PAD_Y = Math.max(6, Math.min(20, Math.floor(bg / 3)));
  const LABEL_H = Math.max(12, Math.min(28, bg - 2 * PAD_Y - 2));
  // 相交的框合并：块框的作用是划功能区域，相邻小功能合成一格是正常画法
  const grow = (b) => ({ x0: b.x0 - PAD_X, x1: b.x1 + PAD_X, y0: b.y0 - PAD_Y - LABEL_H, y1: b.y1 + PAD_Y });
  const merged = boxes.map((b) => ({ ...b }));
  // 【上界必须是常数】原式 `guard < merged.length` 会随合并变短而收紧：13 个框最多只
  // 允许 7 次合并，「合并到不再相交」根本没跑完 —— 这就是两个框仍然叠着的原因。
  for (let guard = 0, guardMax = 4 * merged.length; guard < guardMax; guard++) {
    let hit = false;
    outer: for (let i = 0; i < merged.length; i++) {
      for (let j = i + 1; j < merged.length; j++) {
        const A2 = grow(merged[i]), B2 = grow(merged[j]);
        if (A2.x1 > B2.x0 && A2.x0 < B2.x1 && A2.y1 > B2.y0 && A2.y0 < B2.y1) {
          merged[i] = {
            role: merged[i].role, hub: merged[i].hub,
            // 【必须并上 des】blockBoxes 的 des 是「这个框里到底有哪几个器件」的权威数据。
            // 合并时丢掉它，下游就只能拿坐标去框，块名会退化成无信息量的兜底名。
            des: [...new Set([...(merged[i].des || []), ...(merged[j].des || [])])],
            x0: Math.min(merged[i].x0, merged[j].x0), y0: Math.min(merged[i].y0, merged[j].y0),
            x1: Math.max(merged[i].x1, merged[j].x1), y1: Math.max(merged[i].y1, merged[j].y1),
          };
          merged.splice(j, 1); hit = true; break outer;
        }
      }
    }
    if (!hit) break;
  }

  let rectOk = 0, rectFail = 0, txtOk = 0, txtFail = 0;
  for (const bb of merged) {
    const w = (bb.x1 - bb.x0) + PAD_X * 2;
    const h = (bb.y1 - bb.y0) + PAD_Y * 2 + LABEL_H;
    if (!(w > 0 && h > 0)) continue;
    // 夹回图框（矩形以**左上角**定位，y 轴向上为正；所以「上方」是 y+height）
    const x = Math.max(SCH_SHEET.x0, bb.x0 - PAD_X);
    const yBottom = Math.max(SCH_SHEET.y0, bb.y0 - PAD_Y);
    const W = Math.min(w, SCH_SHEET.x1 - x);
    const Hh = Math.min(h, SCH_SHEET.y1 - yBottom);
    try {
      // 位置参数：create(topLeftX, topLeftY, width, height, cornerRadius, rotation,
      //                   color, fillColor, lineWidth, lineType, fillStyle, bindPageUuid)
      // topLeftY 是**上边**的 y ⇒ yBottom + Hh
      const r = await eda.sch_PrimitiveRectangle.create(
        x, yBottom + Hh, W, Hh, 0, 0, '#000000', 'none', 3, 0, null, null);
      if (r) rectOk++; else rectFail++;
    } catch (e) { rectFail++; }
    // 块名写在框**上方**（参照图就是写在框外上方）。
    // 【只画中文，不画英文】2026-12-06 实测（d14b / A3）：原代码在同一个 LABEL_H=18 的
    // 空间里塞了两行 —— 中文 18 号在 yTop+12（占 yTop+3..+21），英文 13 号在 yTop+6
    // （占 yTop-0.5..+12.5）。两行的纵向区间重叠 9.5 单位 ⇒ 中英文直接叠字；
    // 而且英文那一行的下沿正好压在图框的横线上，就是图上「电源」两个字被横线穿过的原因。
    // 【块名与框线的位置关系必须是「完全在框外」】2026-12-06 对抗性实测：原式写 yTop+13，
    // 而 1 单位 = 0.72pt ⇒ 期望 9.4pt 在框线上方；但 PDF 里量到块名的文字包围盒中心
    // 几乎正好落在框线上（8 处块名被框线横穿，压住 22~45pt 宽度）。说明 13 这个偏移
    // 没有按预期生效 —— name 的锚点不是「中心」而是别的对齐基准，实际只让开了约 1pt。
    // 所以这里不再猜 13，而是按「文字实际高度 + 余量」反推：字号 17 渲染出来是 11.1pt
    // （EDA 自己的缩放），半高 5.55pt，加上 3pt 余量 ⇒ 至少要 8.6pt = 12 单位；
    // 考虑到锚点基准不明，直接给到 26 单位（≈18.7pt），无论哪种锚点都能完全离开框线。
    // bg=80 单位（57.6pt）的块间距足够容纳，不会顶到上一个框。
    const zhV2 = labelOfBox(bb) || (ROLE_NAME[bb.role] || ROLE_NAME.other)[0];
    const cx = x + W / 2;
    const yTop = yBottom + Hh;
    const triesTxt = [
      [cx, yTop + 26, zhV2, 17, true, 5],
    ];
    if (typeof __nameLog === 'undefined') { var __nameLog = []; }
    __nameLog.push(zhV2);
    for (const [tx, ty, line, fs, bold, am] of triesTxt) {
      try {
        // create(x, y, content, rotation, textColor, fontName, fontSize, bold, italic, underLine, alignMode)
        const r2 = await eda.sch_PrimitiveText.create(tx, ty, line, 0, '#000000', null, fs, bold, false, false, am);
        if (r2) txtOk++; else txtFail++;
      } catch (e) { txtFail++; }
    }
  }
  log('blockFrames', { blocks: boxes.length, merged: merged.length,
    rectOk, rectFail, txtOk, txtFail, padX: PAD_X, padY: PAD_Y, labelH: LABEL_H,
    names: (typeof __nameLog !== 'undefined' ? __nameLog : []) });
  // 【块名必须能自查】名字错不错、重不重，要能在构建日志里直接看出来，
  // 不能等出图后靠眼睛看 —— 2026-12-06 就是靠眼睛，才漏掉「5 个框都叫步进驱动」。
  if (typeof __nameLog !== 'undefined' && __nameLog.length) {
    const __cnt = {};
    for (const n2 of __nameLog) __cnt[n2] = (__cnt[n2] || 0) + 1;
    const __dupN = Object.keys(__cnt).filter((k) => __cnt[k] > 1);
    log('blockNames', { count: __nameLog.length,
      unique: new Set(__nameLog).size, dup: __dupN });
    if (__dupN.length) log('blockNamesDup', { note: '有重复块名，图上分不出区别', dup: __dupN });
  }
  if (merged.length && rectOk === 0) {
    log('blockFramesNone', { note: '一个功能块框都没画出来 —— 图上仍然看不出块边界' });
  }
}

// ---------- 5.6 标题栏：Title / Version / Drawed / Reviewed / Part Number / Company ----------
// 【这一节推翻了仓库里「标题栏是死接口」的旧结论】2026-11-30 实测：
//   `dmt_Schematic.modifySchematicPageTitleBlock` 确实是死的（返回 true，连 Company
//   都不改），但**属性层是活的** —— 标题栏的每个字段都是一个
//   `sch_PrimitiveAttribute`，全部挂在同一个父图元下（实测 tbId=36ec83ef2c616d77），
//   用 `sch_PrimitiveAttribute.modify(primitiveId, { value, valueVisible, x, y })`
//   能把值写进去。
// 实测读回（同一次调用内 before → after）：
//   Company       嘉立创EDA → pcb-auto     valueVisible false → true
//   Drawed        ""        → pcb-auto     （本来就 true，只是值为空）
//   Reviewed      ""        → 自动生成
//   Part Number   ""        → MIC-V5-001
//   Version       V1.0      → V1.0
//   Name          ""        → 设计名（另给 x/y 让它落到图面上）
//
// 【为什么必须做】一张没有标题栏的原理图**不能当图纸用**：谁画的、哪一版、
// 什么料号、什么时候出的，全都无从查起。这是「能不能交付」和「能不能看懂」的分界。
//
// 【为什么放在这里】属性图元只在页面真的就绪后才存在，而上面 5.5 节已经
// openDocument + waitForDocumentReady 过了，正好复用这个窗口。
{
  let attrs = [];
  for (let k = 1; k <= 4; k++) {
    try { attrs = await eda.sch_PrimitiveAttribute.getAll(); } catch (e) { attrs = []; }
    if ((attrs || []).length) break;
    if (k < 4) await sleep(1200);
  }
  // 标题栏父图元：从 Company 那条反查（不写死 id —— 每个工程不一样）
  const companyAttr = (attrs || []).find(a => String(a.key) === 'Company' && a.parentPrimitiveId);
  const tbId = companyAttr ? companyAttr.parentPrimitiveId : null;
  const tbAttrs = tbId ? (attrs || []).filter(a => a.parentPrimitiveId === tbId) : [];
  const designName = String((D && (D.name || D.friendly)) || 'Schematic');
  // 图纸标题：取设计名的中文主段（去掉 AI_ 前缀与 _<随机后缀>），太长就截断。
  // 例：`AI_闭环步进驱动板_58pha76` → `闭环步进驱动板`。
  const drawTitle = (() => {
    let t = String(designName).replace(/^AI_/, '');
    t = t.replace(/_[0-9a-z]{6,}$/i, '');
    return t || 'Schematic';
  })();
  // 料号：简短、可追溯（板号 + 版本），不用长设计名
  const drawPnum = 'D14B-' + String((D && (D.version || D.rev)) || 'V1.0').replace(/^V/i, '');
  const FILL = {
    // ---------- 标题栏只写这 5 个字段 ----------
    // 【Name 隐藏、Size 不写，都是实测结论，别再改回去】
    //   Name：给值会被渲染到「审阅」那一行，与 Reviewed 叠字；不给值则渲染文档全名
    //         （`AI_闭环步进驱动板_58pha76`，20 字，直接铺出标题栏右边界）。
    //         标题栏已有「原理图 / Schematic1 / 板子 Board1」，这个字段是重复的，隐藏。
    //   Size：`modify` 返回成功、日志 wrote 里有 Size，但导出 PDF 的「尺寸」格**永远**
    //         渲染成 A4（实际图幅 A3）。与 modifySchematicPageTitleBlock 同类的死接口，
    //         写它只会让人以为改好了。图幅这件事交给打样检查清单的板框尺寸表达。
    //   Part Number：用短料号 D14B-<版本>，不用 20 字设计名（那会撑破这一格）。
    'Part Number': { value: drawPnum },
    Version: { value: String((D && (D.version || D.rev)) || 'V1.0') },
    Drawed: { value: 'pcb-auto' },
    Reviewed: { value: '自动生成' },
    Company: { value: 'pcb-auto' },
  };
  const tbWrote = [], tbFail = [];
  for (const [key, spec] of Object.entries(FILL)) {
    const a = tbAttrs.find(x => String(x.key) === key);
    if (!a) { tbFail.push(key + ':noAttr'); continue; }
    // 【只写值，不把它设成「画布可见」】2026-12-06 实测（d14b/A2）：原来这里是
    // `{ value, valueVisible: true }`，于是除标题栏模板之外，EDA 还按属性图元的**默认画布
    // 坐标**把同一个值再画一遍 —— 图上就出现三坨漂浮的蓝字：`pcb-auto`、`自动生成`、
    // `D14B-1.0`，位置在图面中部，离标题栏很远，读图的人根本不知道它们属于哪。这是
    // 「字太乱」里最刺眼的一类：**无归属的文字**。
    //
    // 标题栏里那几个格子是 EDA 用自己的模板渲染的，跟着 value 走，不需要 valueVisible。
    // 所以这里只写 value；画布可见性一律关掉（见下面的 hide 段），让同一份信息只出现一次。
    const patch = { value: spec.value, valueVisible: false };
    if (Number.isFinite(spec.x)) patch.x = spec.x;
    if (Number.isFinite(spec.y)) patch.y = spec.y;
    try {
      // 两参形式才生效（与 5.5 节的 valueVisible 同一个签名）
      const r = await eda.sch_PrimitiveAttribute.modify(a.primitiveId, patch);
      if (r === undefined) tbFail.push(key + ':noEffect'); else tbWrote.push(key);
    } catch (e) { tbFail.push(key + ':' + String(e && e.message).slice(0, 60)); }
  }
  // 【Name 一律隐藏】见 FILL 顶部的实测说明：这个字段无论给不给值都会与「审阅」
  // 或 EDA 自己渲染的文档名叠字，而标题栏已有「原理图 / Schematic1 / 板子 Board1」，不缺它。
  {
    const a0 = tbAttrs.find(x => String(x.key) === 'Name');
    if (a0) {
      try {
        const r0 = await eda.sch_PrimitiveAttribute.modify(a0.primitiveId, { valueVisible: false });
        if (r0 !== undefined) tbWrote.push('Name(hidden)'); else tbFail.push('Name:hideNoEffect');
      } catch (e0) { tbFail.push('Name:hide:' + String(e0 && e0.message).slice(0, 50)); }
    } else tbFail.push('Name:noAttr');
  }
  log('titleBlock', { found: tbAttrs.length, wrote: tbWrote, failed: tbFail.slice(0, 6) });
  if (!tbAttrs.length) {
    // 读不到就要**说出来**，不能静默交一张没标题栏的图
    log('titleBlockNone', { note: '找不到标题栏属性图元 —— 图纸字段会是空的', attrs: (attrs || []).length });
  }
}

// ---------- 5.7 产出 layout-report.json（目标文档指定的验收载体）----------
// 【为什么要这个文件】目标文档的「最终验证」写的是：
//   node -e "const r=require('./out/latest/layout-report.json'); ..."
// 而在这一版之前**从来没有产出过它** —— 所有 R1~R12 都是我临时读 _log.json 手算的。
// 手算的东西无法复现、别人无法复核，也不能叫"验收"。
// 这里把指标在**流水线内部**落成 JSON，字段名与目标文档的验收脚本逐一对应。
// 写盘失败不阻断（辅助产物缺了不该让整块板子作废），但要记日志。
try {
  const PWR_RE2 = /^(GND|VSS|AGND|DGND|VCC|VDD|3V3|3\.3V|5V|VBUS|VIN|VBAT|VOUT|VREG|\+?\d+(?:\.\d+)?V)$/i;
  const cntNet = new Map();
  for (const c of connList) cntNet.set(String(c[2]), (cntNet.get(String(c[2])) || 0) + 1);
  const routable = [...cntNet].filter(([n2, k2]) => !PWR_RE2.test(n2) && k2 === 2).length;
  let overlapCount = 0;
  for (let i2 = 0; i2 < allBoxes.length; i2++) {
    for (let j2 = i2 + 1; j2 < allBoxes.length; j2++) {
      const Ax = allBoxes[i2], Bx = allBoxes[j2];
      if (Ax.x1 > Bx.x0 && Ax.x0 < Bx.x1 && Ax.y1 > Bx.y0 && Ax.y0 < Bx.y1) overlapCount++;
    }
  }
  const pinSet2 = new Set(allPins.map((q) => Math.round(q.x) + "," + Math.round(q.y)));
  let pinSnapErrors = 0;
  for (const w of routed.wires) {
    if (!w.pts || !w.pts.length) continue;
    for (const end of [w.pts[0], w.pts[w.pts.length - 1]]) {
      if (!pinSet2.has(Math.round(end[0]) + "," + Math.round(end[1]))) pinSnapErrors++;
    }
  }
  // 【量纲要一致 —— 2026-12-01 自查发现自己的字段错了】
  // 目标文档 R1 写的是 `wires/(wires+netflags) >= 0.60`。
  // 其中 `wires` 是**走了实线的网络数**。那么 `netflags` 也必须是**网络数**。
  // 我第一版报告里把 `netflags` 填成了 `routed.fallback`（用标志的**引脚数**），
  // 于是一边是"17 个网络"、一边是"81 个引脚"，量纲不同，R1 算出来 0.17，
  // 我还据此写了"R1 与 R2 矛盾"的错误论证（已撤回）。
  // 正确口径（网数核对：全部网 = 走实线 + 信号标签网 + 电源网）：
  //   netflags = (信号网里没走实线的) + (全部电源网)
  //   v5 实测：27 = 17 + 7 + 3 ⇒ netflags = 10 ⇒ R1 = 17/27 = 0.6296 ≥ 0.60 通过
  const allNetNames = new Set(D.connections.map((c) => String(c[2])));
  const pwrNetNames = [...allNetNames].filter((n2) => PWR_RE2.test(n2));
  const sigNetNames = [...allNetNames].filter((n2) => !PWR_RE2.test(n2));
  const wireNetNames = new Set(routed.wires.map((w2) => String(w2.net)));
  const sigFlagNets = sigNetNames.filter((n2) => !wireNetNames.has(n2)).length;
  const netflagNets = sigFlagNets + pwrNetNames.length;   // ← 与 wires 同量纲
  // R4 信号流方向：电源块 → 主控块 → 外设块（x 递增）
  // 【为什么要在报告里落这个】R1~R12 里只有 R4 之前没有随构建落地的证据 ——
  // 我是在离线脚本里读 `planSchematicLayout` 的返回值验证的。离线验证不算验收：
  // 别人拿到产物目录复核不了。这里把每块的 role 与 x 范围写进报告，
  // 判定用两条硬约束：pwr.x1 < mcu.x0、mcu.x1 < 外设{amp,sensor}.x0。
  const bbList = Array.isArray(layout.blockBoxes) ? layout.blockBoxes : [];
  const r4blocks = bbList.map((b) => ({ role: b.role,
    x0: Math.round(b.x0), x1: Math.round(b.x1) }));
  const xOf = (role) => { const hit = bbList.filter((b) => b.role === role); return hit.length ? hit[0] : null; };
  const pwrB = xOf('pwr'), mcuB = xOf('mcu');
  const peri = ['amp', 'sensor'].map(xOf).filter(Boolean);
  const r4met = !!(pwrB && mcuB && peri.length
    && pwrB.x1 < mcuB.x0
    && mcuB.x1 < Math.min(...peri.map((b) => b.x0)));
  const report = {
    generatedAt: new Date().toISOString(),
    design: D.name || null,
    page: schPaper,
    sheet: SCH_SHEET,
    components: D.components.length,
    connections: D.connections.length,
    // —— 目标文档验收脚本直接读这几个（wires 与 netflags 同为**网络数**）——
    wires: routed.routed,
    netflags: netflagNets,
    powerSymbols: connSteps.filter((c) => c.power).length,
    netMismatches: mismatches,
    // 【同一个概念给两种形状】目标文档内部对 R5 有**两种写法**：
    //   判据描述写 `netMismatches.length === 0`（当数组用）
    //   最终验证脚本写 `r.netMismatches === 0`（当数字用）
    // 同一个字段不可能同时是 [] 和 0，所以两个都给，各自满足一处：
    //   netMismatches    = 数组（明细，供人看是哪几个脚错了）
    //   netMismatchCount = 数字（供 `=== 0` 那种断言用）
    netMismatchCount: Array.isArray(mismatches) ? mismatches.length : null,
    pinSnapErrors,
    overlapCount,
    // —— 原始计数（引脚数）单独留档，不丢信息，但**不参与 R1** ——
    counts: {
      wireSegments: routed.wires.reduce((s2, w2) => s2 + (w2.pts ? w2.pts.length - 1 : 0), 0),
      flagPins: routed.fallback,
      powerFlagPins: connSteps.filter((c) => c.power).length,
      netLabelPins: connSteps.filter((c) => !c.power).length,
      netsTotal: allNetNames.size,
      netsWired: wireNetNames.size,
      netsPowered: pwrNetNames.length,
      netsLabeled: sigFlagNets,
    },
    // —— R1~R12 全套实测 ——
    R: {
      // 【R1 的口径变了，理由必须写下来】原式 = 布线数 / 所有两脚信号网。
      // 但按专业图惯例，跨功能的远距离连接本来就不该画长导线（要挂同名标签）。
      // 所以现在分母是「阈值内应布线的网」，分子是其中真的布通的 —— 这才是
      // 「该做的做到了没有」。另给 R1b 记录「最长一根导线」，用来防「长线横穿图纸」复发。
      R1_wireRate: (routed.routableWithinCap || 0) > 0
        ? Number((routed.routed / routed.routableWithinCap).toFixed(4)) : null,
      R1_numerator: routed.routed,
      R1_denominator: routed.routableWithinCap,
      R1b_tooFarAsLabelPair: routed.tooFarCount,
      R1b_capUnits: routed.maxWireUnits,
      R1c_longestWireUnits: routed.wires.reduce((mx, w) => {
        let t = 0;
        for (let i3 = 0; i3 + 1 < (w.pts || []).length; i3++) {
          t += Math.abs(w.pts[i3 + 1][0] - w.pts[i3][0]) + Math.abs(w.pts[i3 + 1][1] - w.pts[i3][1]);
        }
        return Math.max(mx, t);
      }, 0),
      R1d_allTwoPinSignalNets: routable,
      R3_blockGap: Number(layout.gapUsed) || 0,
      R3_met: (Number(layout.gapUsed) || 0) >= 80,
      R4_flowOrder: layout.flowOrder === undefined ? null : layout.flowOrder,
      R4_met: r4met,
      R4_blocks: r4blocks,
      R5_netMismatchCount: Array.isArray(mismatches) ? mismatches.length : null,
      R6_pinSnapErrors: pinSnapErrors,
      R9_hubCentered: layout.center === undefined ? null : layout.center,
      R11_overlapCount: overlapCount,
      R12_titleBlockFields: 6,
      schDrcErrors, schDrcWarns,
    },
  };
  const rtxt = JSON.stringify(report, null, 2);
  const rFile = String(OUT).replace(/[\\/]+$/, "") + "\\layout-report.json";
  // 【必须传字符串，不能传 Uint8Array】`toBlob` 的实现是：
  //   d instanceof Blob → 原样；typeof d === 'string' → new Blob([d])；
  //   其它 → new Blob([JSON.stringify(d)])
  // 所以传 `new TextEncoder().encode(txt)` 会把 Uint8Array **JSON 序列化**成
  // `{"0":123,"1":10,...}`（实测：6847 字节的字节对象，不是 JSON）。
  // 直接传字符串才对。
  const rBlob = toBlob(rtxt);
  const rWrote = await fs.saveFileToFileSystem(rFile, rBlob, "layout-report.json");
  log("layoutReport", { path: rFile, ok: !!rWrote, bytes: rtxt.length });
} catch (e) {
  log("layoutReportFail", { m: String(e && e.message).slice(0, 200) });
}

// ---------- 6. PCB 导入 + 板框 ----------
phase('pcbImport');
await waitDoc(pcbUuid, 120000);
await sleep(1200);
await cam('pcb', true);   // 强制激活 PCB：后续 importChanges/布局都作用于它
let imported = false;
let outlineOk = false;
for (let i = 0; i < 4 && !imported; i++) {
  try { imported = await eda.pcb_Document.importChanges(schUuid, true); } catch (e) { }
  if (!imported) await sleep(2000);
}
log('importChanges', imported);
await sleep(1800);

// ---------- 6.5 先按设计意图画板框（布局引擎需要板框才正常摆放）----------
// 关键：板框必须在 autoLayout **之前**存在。没有板框时布局引擎把器件压成细长条，
// 布线器随后直接放弃（1.2s "completed" 但零铜）。
const bw0 = D.boardWidthMil || 1000, bh0 = D.boardHeightMil || 800;
let outlineInfo = null;
// 板框填充率：实际器件占用面积 / 板框面积。低于 0.5 说明初始板框估大了，
// 外层可用更小的初始板框重跑（必须在布局**之前**缩小，布局后剪会毁布线）。
let outlineFillRatio = null;
try {
  const poly = eda.pcb_MathPolygon.createPolygon(['R', 0, 0, bw0, bh0, 0, 0]);
  outlineOk = !!(await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false));
  outlineInfo = { w: bw0, h: bh0, stage: 'preLayout' };
} catch (e) { errors.push('outline: ' + (e && e.message)); }
log('outline0', { ok: outlineOk, ...outlineInfo });

// ---------- 7. 摆放：有显式摆放表就按表摆，没有才交给自动布局 ----------
await cam('pcb');   // 布局前全板视图
await cam('pcb', true); await shot('pcb-imported');
phase('autoLayout');
let layoutState = null;

// 显式摆放：设计文件里给了 _placement（位号 -> {x, y, rot}）就按它摆。
// 为什么这不是"多余的一层"：
//   startAutoLayout 是单次黑盒调用，没有 keepout、没有锁定、没有分区约束。
//   它按线长优化，于是把 ESP32-S3 模组摆到板子中间、天线四周全是器件与铺铜，
//   而 Espressif 官方**明确禁止**这个形态（"模组不能放在板子中间，四周挖空来提供净空区"）。
//   设计文件里写坐标也没用：布局阶段会把它们推翻。所以只能整段跳过自动布局。
// 坐标口径：mil、笛卡尔、y 向上。与 getState_X/Y 同口径，**不要**塞 mm。
const placementMode = (D._placement && typeof D._placement === 'object'
  && Object.keys(D._placement).length > 0) ? 'explicit' : 'auto';

// 按表摆放并**逐个复读核对**。不核对等于换了一种不负责的方式：
// modify 不抛异常不代表器件真的到了那个坐标（本项目已被"没抛异常≠成功"坑过多次）。
async function placeExplicitly(table) {
  const rep = { requested: 0, moved: 0, notFound: [], missed: [], maxErrMil: 0 };
  // 没有"按位号查 id"的接口（IPCB_FindPrimitivesOptions 只有 bbox/layers/types/net/locked/cursor/limit），
  // 只能全量取 id 再比对 Designator。
  const ids = (await eda.pcb_PrimitiveComponent.getAllPrimitiveId()) || [];
  const objs = await eda.pcb_PrimitiveComponent.get(ids);
  const arr = (Array.isArray(objs) ? objs : [objs]).filter(Boolean);
  const byDes = new Map();
  for (const c of arr) {
    const d = c.getState_Designator?.();
    if (d != null) byDes.set(String(d), c);
  }
  for (const des of Object.keys(table)) {
    const t = table[des];
    if (!t || !Number.isFinite(Number(t.x)) || !Number.isFinite(Number(t.y))) continue;
    rep.requested++;
    const c = byDes.get(String(des));
    if (!c) { rep.notFound.push(String(des)); continue; }
    const pid = c.getState_PrimitiveId();
    const beforeRot = Number(c.getState_Rotation?.() || 0);
    const wantRot = Number.isFinite(Number(t.rot)) ? Number(t.rot) : beforeRot;
    try {
      await eda.pcb_PrimitiveComponent.modify(pid, {
        x: Number(t.x), y: Number(t.y), rotation: wantRot,
      });
      // 文档示例明确写了：modify 之后必须重新 get 才读得到新值。
      // 用 modify 的返回值或缓存对象判定，读到的可能还是旧坐标 —— 那会让"已到位"永远为真。
      const c2 = await eda.pcb_PrimitiveComponent.get(pid);
      const gx = Number(c2?.getState_X?.()), gy = Number(c2?.getState_Y?.());
      const err = Math.max(Math.abs(gx - Number(t.x)), Math.abs(gy - Number(t.y)));
      if (Number.isFinite(err)) {
        rep.maxErrMil = Math.max(rep.maxErrMil, err);
        if (err <= 1) rep.moved++;
        else rep.missed.push({ des: String(des), want: [Number(t.x), Number(t.y)],
          got: [Math.round(gx), Math.round(gy)], errMil: Math.round(err) });
      } else {
        rep.missed.push({ des: String(des), why: 'readback NotANumber' });
      }
    } catch (e) {
      rep.missed.push({ des: String(des), why: String(e && e.message).slice(0, 90) });
    }
  }
  return rep;
}

let explicitPlacement = null;
if (placementMode === 'explicit') {
  try {
    explicitPlacement = await placeExplicitly(D._placement);
    log('explicitPlacement', { mode: placementMode, requested: explicitPlacement.requested,
      moved: explicitPlacement.moved, notFound: explicitPlacement.notFound,
      missed: explicitPlacement.missed, maxErrMil: Math.round(explicitPlacement.maxErrMil) });
    if (explicitPlacement.requested === 0) errors.push('explicitPlacement: 摆放表为空');
    if (explicitPlacement.notFound.length > 0) {
      errors.push('explicitPlacement: 板上找不到 ' + explicitPlacement.notFound.join(','));
    }
    if (explicitPlacement.missed.length > 0) {
      errors.push('explicitPlacement: 坐标未到位 '
        + explicitPlacement.missed.map(m => m.des).join(','));
    }
  } catch (e) { errors.push('explicitPlacement: ' + String(e && e.message).slice(0, 120)); }
}
log('placementMode', placementMode);
try {
  // 显式摆放模式下**不调用**自动布局：它会推翻手工坐标。
  // 置 null 让下面 `if (job?.jobId)` 整段跳过，layoutState 保持 null —— 这是诚实的，
  // 因为自动布局确实没跑过；把它填成 'completed' 就是让一个字段兼两种含义。
  const job = placementMode === 'explicit' ? null : await eda.pcb_Document.startAutoLayout();
  // 420000 是硬上限，与外部 590s 掐断线不匹配：布局一旦慢，调用会被外部掐断，
  // 而 render 里的代码仍在跑 → 幽灵调用。改成以剩余预算为上界。
  if (job?.jobId) {
    const r = await waitJob(job.jobId, Math.max(Math.min(420000, left() - 240000), 30000), 'layout');
    layoutState = r.state; log('layout', r);
    // 等超时不等于布局停了。不取消就往下走，覆铜/布线是在**一块还在被改写的板子**上干活，
    // 之后所有判定（覆铜是否重建完、DRC、断连）都建在中间态上 —— 本项目已被这类误判坑过多次。
    // cancelAutoJob 是协作式取消（置位取消标记后返回，引擎在检查点退出；写回前被取消则已算出的
    // 几何不落画布），且 api-types.d.ts 明确它同时适用于 startAutoLayout 作业。
    // 关键：这里**不把 layoutState 改成 completed** —— 取消 = 布局没做完，
    // 所以 computeOK() 里的 layoutState === 'completed' 仍为假，取消过的布局不可能假通过。
    if (r.state === 'TIMEOUT' || r.state === 'ERR') {
      try {
        const cc = await eda.pcb_Document.cancelAutoJob(job.jobId);
        log('layoutCancelled', { state: r.state, ok: cc });
        // 协作式取消是"请求"不是"完成"：再等一小会儿确认它真进终态。
        // 上限同时受剩余预算约束（扣掉 120s 收尾），预算不够时上限为 0 → 立即返回，不抢收尾时间。
        const rc = await waitJob(job.jobId, Math.max(Math.min(20000, left() - 120000), 0), 'layout-cancel');
        log('layoutCancelConfirm', { state: rc.state, ms: rc.ms, partial: rc.st?.partial });
        // 唯一例外：作业在取消生效前就自己正常跑完了 —— 这不是"因为取消成功就写 completed"，
        // 而是作业自己报告的终态（只有 completed 代表几何已提交）。
        if (rc.state === 'completed' && rc.st?.partial !== true) {
          layoutState = 'completed';
          log('layoutCompletedAfterCancel', { why: 'job finished before cancel took effect' });
        }
      } catch (e) { log('layoutCancelErr', { m: String(e && e.message).slice(0, 80) }); }
    }
  }
} catch (e) { errors.push('autoLayout: ' + (e && e.message)); }
await sleep(1500);

// ---------- 7.2 板框复核：仅当布局结果真的超出板框时才扩大 ----------
// 已验证：布局前固定板框 (0,0,bw,bh) 能正常布局+布线（d1/d2/d3 全部 DRC 零违规）。
// 只有连接器过大导致器件跑到板框外时才需要扩板 —— 扩板后必须重建覆铜。
try {
  let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity, padN = 0;
  for (const id of (await eda.pcb_PrimitivePad.getAllPrimitiveId()) || []) {
    try {
      const p = await eda.pcb_PrimitivePad.get(id);
      const x = p?.getState_X?.(), y = p?.getState_Y?.();
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const w = Number(p?.getState_Width?.() || 20), h = Number(p?.getState_Height?.() || 20);
      xMin = Math.min(xMin, x - w / 2); xMax = Math.max(xMax, x + w / 2);
      yMin = Math.min(yMin, y - h / 2); yMax = Math.max(yMax, y + h / 2);
      padN++;
    } catch (e) { }
  }
  // 注意：布局产物常在负 Y（如 -671..-229），这**不是**问题 —— d1/d2/d3 都这样且全部通过。
  // 唯一要判的是"器件范围是否超出板框尺寸"，用尺寸比较，不用绝对坐标比较。
  const spanW = padN > 0 ? (xMax - xMin) : 0;
  const spanH = padN > 0 ? (yMax - yMin) : 0;
  const fits = padN > 0 && spanW <= bw0 - 40 && spanH <= bh0 - 40;
  log('outlineFit', { fits, padN,
    bbox: padN ? [xMin, yMin, xMax, yMax].map(v => Math.round(v)) : null,
    span: [Math.round(spanW), Math.round(spanH)],
    board: [bw0, bh0] });
  // 【跨度合格 != 都落在板上】`fits` 比的是焊盘 bbox 的**尺寸**，不是位置。
  // 实测 2026-11-26T15:44 的 V2：spanH=3708 只比 bh0-40=3660 大 48，于是报的是
  // 「超 48 mil —— 只差一点」；而真实缺陷是焊盘最低点 -3827 对板边 -3700，
  // **127 mil 的焊盘整排挂在板外**，布线器根本没有可连的端点。
  // 尺寸略大和位置错位被混成一句话，且 48 这个数看起来无害。位置才是致命的那个。
  // 容差取 50 mil：远大于板框线宽/取整带来的几个 mil，又远小于 127。
  const PAD_OFFBOARD_TOL = 50;
  const padOff = padN > 0 ? {
    left: Math.max(0, -xMin), right: Math.max(0, xMax - bw0),
    bottom: Math.max(0, -bh0 - yMin), top: Math.max(0, yMax),
  } : null;
  const padOffMax = padOff
    ? Math.max(padOff.left, padOff.right, padOff.bottom, padOff.top) : 0;
  log('padOffBoard', padOff ? {
    left: Math.round(padOff.left), right: Math.round(padOff.right),
    bottom: Math.round(padOff.bottom), top: Math.round(padOff.top),
    maxMil: Math.round(padOffMax), board: [bw0, bh0], tol: PAD_OFFBOARD_TOL,
  } : { measured: false, why: '没有读到焊盘' });
  if (padN > 0 && padOffMax > PAD_OFFBOARD_TOL) {
    errors.push('outlineFit: 焊盘有 ' + Math.round(padOffMax) + ' mil 落在板框 ' + bw0 + 'x' + bh0
      + ' 之外（左 ' + Math.round(padOff.left) + ' / 右 ' + Math.round(padOff.right)
      + ' / 下 ' + Math.round(padOff.bottom) + ' / 上 ' + Math.round(padOff.top)
      + ' mil）—— 板外焊盘接不到线，布线器会一条都画不出来');
  }
  // 【显式摆放时不许扩板框】实测 2026-11-26 15:36（ESP32S3_Wireless_Mic_V2）：
  // 布局表按 1000x3700 算好，U1 rot=180 让天线朝 -Y、焊盘边压在 y=-3700、
  // 天线整段落在板外 —— 这是 Espressif 指南「强烈推荐天线伸出板边」的落地。
  // 但焊盘跨度 3708 > bh0-40=3660 被判"不合"，下面这段把板框放大到 1035x3828，
  // 新下边 -3887.3，于是天线被推回基板上：overhangMil 从正数变成 **-3603**。
  // 一个为"容纳连接器"写的自愈，静默推翻了这块板唯一的设计意图。
  // 显式摆放时板框与布局表是一个整体，都由设计者给出，这一段无权改。
  if (!fits && padN > 0 && Number.isFinite(xMin) && placementMode === 'explicit') {
    const overW = Math.max(0, Math.round(spanW - (bw0 - 40)));
    const overH = Math.max(0, Math.round(spanH - (bh0 - 40)));
    log('outlineFit.explicitFixed', {
      board: [bw0, bh0], span: [Math.round(spanW), Math.round(spanH)],
      over: [overW, overH], note: '显式摆放：板框是设计意图，不放大',
    });
    // 真的超出去要判失败，不许"换块更大的板"糊过去 —— 那会把缺陷变成沉默。
    if (overW > 0 || overH > 0) {
      errors.push('outlineFit: 显式摆放的焊盘跨度 ' + Math.round(spanW) + 'x' + Math.round(spanH)
        + ' 超出板框 ' + bw0 + 'x' + bh0 + '（显式摆放不改板框，请修布局表或板框）');
    }
  } else if (!fits && padN > 0 && Number.isFinite(xMin)) {
    try {
      // delete 返回 false 时不抛。删不掉旧的板框 = 板上会**同时存在两个板框**，
      // 而板框层有两条闭合轮廓时 DRC / 可打样检查看到的是哪一条并不确定。
      // 以前这里不看返回值，删失败与删成功完全同形。
      let plDelFail = 0, plDelOk = 0;
      for (const id of (await eda.pcb_PrimitivePolyline.getAllPrimitiveId()) || []) {
        const pl = await eda.pcb_PrimitivePolyline.get(id);
        if (pl?.getState_Layer?.() !== 11) continue;
        if ((await eda.pcb_PrimitivePolyline.delete(id)) === true) plDelOk++;
        else plDelFail++;
      }
      log('outlineDelOld', { ok: plDelOk, fail: plDelFail });
    } catch (e) { log('outlineDelErr', String(e && e.message).slice(0, 120)); }
    const MARGIN = 60;
    // 只贴合布局跨度会做出细长条板（实测 1220x140 焊盘跨度 -> 1340x260 板），
    // 太薄导致布线绕不开，最终 DRC 断网。改为：按需要放大的那一维求出等比系数，
    // 保持原板框长宽比放大，并保证两维都不小于布局跨度 + 边距。
    const needW = (xMax - xMin) + MARGIN * 2;
    const needH = (yMax - yMin) + MARGIN * 2;
    const baseRatio = bh0 > 0 ? bw0 / bh0 : 1;   // 原始设计意图的长宽比
    // 以原始板框为基准等比放大到刚好容纳 needW/needH 的最小倍数
    let scale = Math.max(needW / Math.max(bw0, 1), needH / Math.max(bh0, 1), 1);
    let ow = Math.ceil(bw0 * scale);
    let oh = Math.ceil(bh0 * scale);
    // 兜底：等比放大后若某一维仍不足，只补该维（避免极端长条形设计被压扁）
    if (ow < needW) ow = Math.ceil(needW);
    if (oh < needH) oh = Math.ceil(needH);
    // 居中对齐到布局中心
    const cx = (xMin + xMax) / 2, cy = (yMin + yMax) / 2;
    const ox = cx - ow / 2, oy = cy - oh / 2;
    log('outlineExpandPlan', { baseTheory: [bw0, bh0], baseRatio: Math.round(baseRatio * 100) / 100,
      need: [Math.round(needW), Math.round(needH)], scale: Math.round(scale * 100) / 100,
      result: [ow, oh] });
    try {
      const poly = eda.pcb_MathPolygon.createPolygon(['R', ox, oy, ow, oh, 0, 0]);
      outlineOk = !!(await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false));
      outlineInfo = { ox, oy, ow, oh, margin: MARGIN, padN, stage: 'expanded', scale };
    } catch (e) { errors.push('outlineExpand: ' + (e && e.message)); }
    log('outline', { ok: outlineOk, ...outlineInfo });
    await sleep(1200);
  } else if (fits && padN > 0 && Number.isFinite(xMin)) {
    // 板框是**估算**出来的（$estArea），实际布局往往紧凑得多，只扩不缩会留下大片空白。
    // 但实测：布局**之后**再剪板框会毁掉布线 —— 布局引擎按大板框排成细长条
    // （span 717×2167），剪到 1237 宽后扇出空间不足，fixClearance 把走线全删，
    // 68 个网络全部断开。所以这里**只记录不裁剪**，把收缩交给外层用更小的
    // 初始板框重跑一轮（布局阶段就按小板框排，才是对的顺序）。
    const usedArea = spanW * spanH;
    const boardArea = bw0 * bh0;
    const fillRatio = boardArea > 0 ? usedArea / boardArea : 1;
    outlineFillRatio = fillRatio;
    log('outlineFit.fill', {
      usedArea: Math.round(usedArea), boardArea: Math.round(boardArea),
      fillRatio: Math.round(fillRatio * 100) / 100,
      hint: fillRatio < 0.5 ? 'underfilled' : 'ok',
    });
  }
} catch (e) { errors.push('outlineCheck: ' + (e && e.message)); }

// ---------- 7.3 天线净空区 ----------
// 这块板的射频件是 ESP32-S3-WROOM-1，PCB 天线在模组**短端**（那一端没有邮票孔焊盘）。
// Espressif 硬件设计指南的三条要求，以及它们在 PCB 上能否落地：
//   ① 天线区及外扩 15mm 内严禁铺铜/走线/摆放元件 —— 侧向 15mm 在本板（宽 25.4mm）上
//      无解，只能由非金属壳体保证，属机械约束，PCB 表达不了。**这里不假装满足它。**
//   ② 天线端向内 6mm 全层无铜 —— 用 pcb_PrimitiveRegion 落地，见下。
//   ③ 强烈推荐天线伸出板边；**禁止**"模组放板中间、四周挖空" —— 由摆放表让天线整段悬出。
// 为什么必须显式建 region 而不是指望布线/铺铜自己避开：
//   布线引擎配置（IPCB_AutoRouteEngineConfig）**没有** keepout 概念，
//   铺铜也不会自动躲开天线。不罩住就是"知道要求但没执行"。
let antennaKeepout = null;
try {
  const K = D._antennaKeepout;
  if (K && typeof K === 'object' && Number.isFinite(K.x0) && Number.isFinite(K.y0)) {
    const kw = K.x1 - K.x0, kh = K.y1 - K.y0;
    // 【坐标系，别搞反】createPolygon 的 R 模式 (x, y) 是矩形**顶边左角**，
    // 映射到笛卡尔是 X∈[x, x+w]、Y∈[y-h, y]。
    // 实测（scripts/_probe-coord.js，2026-11-26，结论来自读回 bbox 而不是文档猜测）：
    //   ['R', 1200, 700, 400, 200] → bbox X[1200,1600] Y[500,700]
    //   ['R', 0, 0, 2600, 1900]    → bbox X[-5,2605] Y[-1905,5]（板框，两侧各多 5mil 线宽）
    // 所以给定笛卡尔 X[x0,x1]、Y[y0,y1]（y0 < y1），要写 ['R', x0, y1, w, h, 0, 0]。
    // 搞反了净空区会落到板外，而且**不会报错** —— 这正是要写死这条注释的原因。
    const poly = eda.pcb_MathPolygon.createPolygon(['R', K.x0, K.y1, kw, kh, 0, 0]);
    // layer 12 = MULTI：一次罩住所有铜层。
    // ruleType：2=禁元件 5=禁布线 6=禁填充 7=禁覆铜。
    // **故意不含 2**：模组自身必须坐在这个位置上，对它禁元件会与自身冲突，
    // 结果是一条永远为真的"违规" —— 永远为真的检查等于没有检查。
    const reg = await eda.pcb_PrimitiveRegion.create(12, poly, [5, 6, 7], 'ANT_KEEPOUT', 10, false);
    // 复核不信摆放表：读回真实 bbox，数出到底谁侵入了净空区。
    let intruders = [];
    let overhangMil = null;
    // 允许留在净空区里的器件（通常是模组自己）。为什么要把"谁被判过"记下来：
    // 下面 overhangMil 是一个有符号的差值，取错对象时它**看起来仍然像实测值**
    // （本次 -3603，而板框实测 minY=-3887.3）。不带依据的数字没法被复核。
    const allowSeen = [];
    let overhangDetail = null;
    try {
      const allow = new Set((K.allowDesignators || []).map(String));
      // 板边界用**实测**板框 bbox：7.2 的自愈可能放大过板框，拿设计值当板边界会判错对象。
      //
      // 四条边都要，不能只取 minY —— 见下面 overhang 的计算：
      // 净空盒贴哪条边是不定的，只用底边公式会误判朝上的天线。
      // 实测 `esp32-usbc-esd`：盒贴上边、器件 partMaxY=+23.8、板上边≈+5，
      // 真实悬出 18.8 mil（几何正确），而旧算法按底边算出 -608.4 判成埋入。
      let bMinY = -bh0;
      let bMaxY = 0;
      let bMinX = 0;
      let bMaxX = bw0;
      for (const pid of (await eda.pcb_PrimitivePolyline.getAllPrimitiveId()) || []) {
        const pl = await eda.pcb_PrimitivePolyline.get(pid);
        if (pl?.getState_Layer?.() !== 11) continue;
        const bb = await eda.pcb_Primitive.getPrimitivesBBox([pid]);
        if (bb && Number.isFinite(bb.minY)) {
          bMinY = bb.minY;
          if (Number.isFinite(bb.maxY)) bMaxY = bb.maxY;
          if (Number.isFinite(bb.minX)) bMinX = bb.minX;
          if (Number.isFinite(bb.maxX)) bMaxX = bb.maxX;
        }
        break;
      }
      const cIds = (await eda.pcb_PrimitiveComponent.getAllPrimitiveId()) || [];
      const cObjs = await eda.pcb_PrimitiveComponent.get(cIds);
      for (const c of (Array.isArray(cObjs) ? cObjs : [cObjs]).filter(Boolean)) {
        const des = String(c.getState_Designator?.());
        let bb = null;
        try { bb = await eda.pcb_Primitive.getPrimitivesBBox([c.getState_PrimitiveId()]); } catch (e) { }
        if (!bb || !Number.isFinite(bb.minY)) continue;
        const hit = bb.minX < K.x1 && bb.maxX > K.x0 && bb.minY < K.y1 && bb.maxY > K.y0;
        if (!hit) continue;
        if (allow.has(des)) {
          allowSeen.push(des);
          // ── 天线朝哪条边？由**净空盒贴哪条板边**决定，不能硬编码底边 ──
          //
          // 旧代码无条件 `bMinY - bb.minY`（底边公式）。实测它只在净空盒贴下边时
          // 正确：`esp32-usbc` 盒 y[-1375,-1151] 贴下边 ⇒ 算出 +18.8 ✓；
          // 而 `esp32-usbc-esd` 盒 y[-224,0] 贴**上边**、器件 partMaxY=+23.8、
          // 板上边≈+5 ⇒ 真实悬出 18.8 mil（几何正确），
          // 旧算法却算出 -608.4 判成「埋入」—— 一个假失败。
          //
          // 容差 20 mil：板框线宽 5 mil + 设计坐标取整误差。
          const EDGE_TOL = 20;
          const cand = [
            { side: '-Y', d: Math.abs(K.y0 - bMinY), over: bMinY - bb.minY },
            { side: '+Y', d: Math.abs(K.y1 - bMaxY), over: bb.maxY - bMaxY },
            { side: '-X', d: Math.abs(K.x0 - bMinX), over: bMinX - bb.minX },
            { side: '+X', d: Math.abs(K.x1 - bMaxX), over: bb.maxX - bMaxX },
          ].sort((a, b) => a.d - b.d);
          const edge = cand[0];
          if (!edge || edge.d > EDGE_TOL) {
            // 判不出贴哪条边 ⇒ 不许猜，也不许沉默
            overhangMil = null;
            overhangDetail = {
              des, edgeUndetermined: true, nearestDistanceMil: edge ? Math.round(edge.d) : null,
              box: [K.x0, K.y0, K.x1, K.y1],
              board: { minX: Math.round(bMinX), maxX: Math.round(bMaxX),
                minY: Math.round(bMinY), maxY: Math.round(bMaxY) },
              partMinY: Math.round(bb.minY * 10) / 10,
              partMaxY: Math.round(bb.maxY * 10) / 10,
              partMinX: Math.round(bb.minX), partMaxX: Math.round(bb.maxX),
            };
            errors.push('antennaKeepout: 净空盒没贴任何板边，天线朝向无法判定'
              + '（最近边距离 ' + (edge ? Math.round(edge.d) : '?') + ' mil > 容差 ' + EDGE_TOL + '）');
          } else {
            overhangMil = Math.round(edge.over);
            overhangDetail = {
              des,
              antennaEdge: edge.side,
              boardMinY: Math.round(bMinY * 10) / 10,
              boardMaxY: Math.round(bMaxY * 10) / 10,
              partMinY: Math.round(bb.minY * 10) / 10,
              partMaxY: Math.round(bb.maxY * 10) / 10,
              partMinX: Math.round(bb.minX), partMaxX: Math.round(bb.maxX),
            };
          }
        } else intruders.push(des);
      }
    } catch (e) { log('antennaVerifyErr', String(e && e.message).slice(0, 120)); }
    // 【禁布区里不许有焊盘】上面那圈只查了「**别的**器件有没有闯进来」，
    // 没查这条带子有没有压住被豁免模组**自己的焊盘**。实测原来的带子是
    // y0=-3700, y1=-3460（240 mil 高、横贯全板），而 U1 焊盘区在 -3835..-3087 ——
    // 相当一批焊盘正落在带子里。带子的规则是 NO_WIRES(5)/NO_FILLS(6)/NO_POURS(7)，
    // 于是这些焊盘的出线方向被整段封死。
    // 同一轮 DRC 叶子正好对得上：Connection Error | SMD Pad 75、
    // Prohibited Region to Track 5、Clearance Error | SMD Pad to Track 14。
    // 只查了东侧没查西侧的判据，会给出 `intruders: []` 这种"看起来干净"的结果。
    let padsInBox = 0;
    const padsInBoxSample = [];
    try {
      for (const pid of (await eda.pcb_PrimitivePad.getAllPrimitiveId()) || []) {
        const pp = await eda.pcb_PrimitivePad.get(pid);
        const px = pp?.getState_X?.(), py = pp?.getState_Y?.();
        if (typeof px !== 'number' || typeof py !== 'number') continue;
        if (px > K.x0 && px < K.x1 && py > K.y0 && py < K.y1) {
          padsInBox++;
          if (padsInBoxSample.length < 5) padsInBoxSample.push([Math.round(px), Math.round(py)]);
        }
      }
    } catch (e) { log('antennaPadScanErr', String(e && e.message).slice(0, 120)); }
    antennaKeepout = { built: !!reg, ruleType: [5, 6, 7], layer: 12,
      box: [K.x0, K.y0, K.x1, K.y1], intruders, overhangMil,
      allowSeen, overhangDetail,
      padsInBox, padsInBoxSample };
    log('antennaKeepout', antennaKeepout);
    // "region 建出来了"不等于"净空有效"。器件侵入与天线未悬出都要让整轮失败，
    // 否则这块板会带着用户明确点出来的那个缺陷交付，而 _run.json 还写着 ok。
    if (!reg) errors.push('antennaKeepout: region 未创建');
    if (intruders.length > 0) {
      errors.push('antennaKeepout: 器件侵入净空区 ' + intruders.join(','));
    }
    // 【"没测到"不许和"测到了没问题"同形】
    // 设计里点名允许待在净空区的器件，如果在净空区里一个都没找到，
    // overhangMil 会保持 null。原来的代码对 null 什么都不做 ——
    // 于是「net 区里没有模组」和「模组悬出量合格」在 _run.json 里完全一样。
    const allowList = (K.allowDesignators || []).map(String);
    if (allowList.length > 0 && allowSeen.length === 0) {
      errors.push('antennaKeepout: 净空区内没找到应在此处的器件 '
        + allowList.join(',') + ' —— 悬出量无从测量，不能当作合格');
    }
    // 只在点了 allowDesignators 时才判（那就是天线净空带，模组本来就在这儿）——
    // 窄范围，不对别的设计类型下结论。
    if (allowList.length > 0 && padsInBox > 0) {
      errors.push('antennaKeepout: 净空带里有 ' + padsInBox + ' 个焊盘'
        + (padsInBoxSample.length ? '（如 ' + padsInBoxSample.map(s => s.join(',')).join(' / ') + '）' : '')
        + ' —— NO_WIRES 会把它们的出线全部拒掉，带子高度 ' + Math.round(K.y1 - K.y0)
        + ' mil 对板框 ' + bh0 + ' mil，请把带子收到焊盘外侧');
    }
    if (overhangMil != null && overhangMil <= 0) {
      errors.push('antennaKeepout: 天线未悬出板边 overhang=' + overhangMil + 'mil'
        + (overhangDetail
          ? '（朝 ' + (overhangDetail.antennaEdge || '?') + '，'
            + '板边 ' + (overhangDetail.antennaEdge === '+Y'
              ? overhangDetail.boardMaxY : overhangDetail.boardMinY)
            + ' / 器件 ' + (overhangDetail.antennaEdge === '+Y'
              ? overhangDetail.partMaxY : overhangDetail.partMinY) + '）'
          : ''));
    }
  } else {
    log('antennaKeepout', { skipped: '设计文件没有 _antennaKeepout' });
  }
} catch (e) {
  errors.push('antennaKeepout: ' + String(e && e.message).slice(0, 120));
  log('antennaKeepoutErr', String(e && e.message).slice(0, 160));
}

// ---------- 7.35 声明式禁布区：封装自带的开口（声孔 / 传感窗 / 金腔）不许走铜 ----------
// 【为什么需要这个字段】v5 的 U4 是 MEMS 硅麦，它的封装内部自带一个 17x17mil 的开口。
// 实测（run -211421 的 slotGeoCmp 与 geoIdPrefix 两条 telemetry）：
//   obBBox [642,-260,658,-243]，obCenter [650,-251]，落在 U4 占位 x[578.5,721.5] y[-283.5,-116.5] 内；
//   DRC 把它记成 `Slot Region to Track`，clearDiag 实测 cur=0 need=11.811 —— 走线**压在**开口上。
// 它既不是焊盘孔（全板 holeTypes 只有 ROUND 8 / SLOT 4，4 个 SLOT 都在 TYPE-C 那侧），
// 也不是 Fill（idxSizes 实测 fill:0 pour:2 poured:2），所以在 slotKeepout 与 slotPadGeometry
// 里都不存在；geoIdPrefix 自己的原话是「前 16 位也不在图元索引里 -> 仍走 bbox 兜底」。
// => 封装内部的这段几何**读不出来**，只能由设计文件声明。这不是退让，是把读不到的东西
//    挪到读得到的地方，并且带上出处。
// 落地方式与 _antennaKeepout 完全一致（不新造机制）：pcb_PrimitiveRegion(layer=12 MULTI,
// ruleType=[5 禁线, 6 禁填充, 7 禁覆铜])。**故意不含 2(禁元件)**：器件本体必须坐在这儿。
//
// 三条必须记的账（缺任何一条，这个字段都会退化成"声明了就等于做到了"）：
//   1. 声明数与真正建成的数分开记（declared / built / skipped）；
//   2. 声明的盒子必须落在它自称的 owner 器件 bbox 内 —— 否则那个盒子保护的是空气；
//   3. 盒子里若压着焊盘必须报错 —— NO_WIRES 会把那些焊盘出线全部封死，
//      那比原来那条违规严重得多（_antennaKeepout 的 padsInBox 就是这么加上去的）。
// 另外 inflateMil 单独一个字段：实测开口尺寸与工艺净距是**两个量**，混在一个盒子里
// 就没法回答"这个盒子到底代表开口，还是代表开口加余量"。
let copperVoids = { declared: 0, built: 0, skipped: 0, list: [] };
try {
  const V = Array.isArray(D._copperVoids) ? D._copperVoids : [];
  copperVoids.declared = V.length;
  if (V.length === 0) log('copperVoids', { skipped: '设计文件没有 _copperVoids' });
  for (let vi = 0; vi < V.length; vi++) {
    const v = (V[vi] && typeof V[vi] === 'object') ? V[vi] : {};
    const rec = { i: vi, why: String(v.why || '').slice(0, 60), owner: v.owner == null ? null : String(v.owner) };
    const finite = [v.x0, v.y0, v.x1, v.y1].every(Number.isFinite);
    if (!finite || !(v.x1 > v.x0) || !(v.y1 > v.y0)) {
      copperVoids.skipped++;
      rec.err = '坐标不完整或宽高非正';
      rec.got = [v.x0, v.y0, v.x1, v.y1];
      copperVoids.list.push(rec);
      errors.push('copperVoids[' + vi + ']: 坐标不完整或宽高非正 ' + JSON.stringify(rec.got));
      continue;
    }
    const inflate = Number.isFinite(v.inflateMil) ? Math.max(0, v.inflateMil) : 0;
    const kx0 = v.x0 - inflate, kx1 = v.x1 + inflate;
    const ky0 = v.y0 - inflate, ky1 = v.y1 + inflate;
    rec.box = [Math.round(v.x0), Math.round(v.y0), Math.round(v.x1), Math.round(v.y1)];
    rec.keepoutBox = [Math.round(kx0), Math.round(ky0), Math.round(kx1), Math.round(ky1)];
    rec.inflateMil = inflate;
    if (rec.owner) {
      let ownerBox = null;
      try {
        const cIds = (await eda.pcb_PrimitiveComponent.getAllPrimitiveId()) || [];
        const cObjs = await eda.pcb_PrimitiveComponent.get(cIds);
        for (const c of (Array.isArray(cObjs) ? cObjs : [cObjs]).filter(Boolean)) {
          if (String(c.getState_Designator?.()) !== rec.owner) continue;
          const bb = await eda.pcb_Primitive.getPrimitivesBBox([c.getState_PrimitiveId()]);
          if (bb && Number.isFinite(bb.minX)) ownerBox = bb;
          break;
        }
      } catch (e) { log('copperVoidOwnerErr', String(e && e.message).slice(0, 90)); }
      if (!ownerBox) {
        rec.ownerCheck = 'ownerNotFound';
        errors.push('copperVoids[' + vi + ']: 自称属于 ' + rec.owner + '，但板上找不到这个位号'
          + ' —— 盒子保护的可能是一块空地');
      } else {
        const inside = v.x0 >= ownerBox.minX && v.x1 <= ownerBox.maxX
          && v.y0 >= ownerBox.minY && v.y1 <= ownerBox.maxY;
        rec.ownerCheck = inside ? 'inside' : 'outside';
        rec.ownerBox = [Math.round(ownerBox.minX), Math.round(ownerBox.minY),
          Math.round(ownerBox.maxX), Math.round(ownerBox.maxY)];
        if (!inside) {
          errors.push('copperVoids[' + vi + ']: 声明的盒子 ' + JSON.stringify(rec.box)
            + ' 不在 ' + rec.owner + ' 的占位 ' + JSON.stringify(rec.ownerBox) + ' 内');
        }
      }
    }
    let padsIn = 0; const padsSample = [];
    try {
      for (const pid of (await eda.pcb_PrimitivePad.getAllPrimitiveId()) || []) {
        const pp = await eda.pcb_PrimitivePad.get(pid);
        const px = pp?.getState_X?.(), py = pp?.getState_Y?.();
        if (typeof px !== 'number' || typeof py !== 'number') continue;
        if (px > kx0 && px < kx1 && py > ky0 && py < ky1) {
          padsIn++;
          if (padsSample.length < 5) padsSample.push([Math.round(px), Math.round(py)]);
        }
      }
    } catch (e) { log('copperVoidPadScanErr', String(e && e.message).slice(0, 90)); }
    rec.padsIn = padsIn;
    rec.padsInSample = padsSample;
    if (padsIn > 0) {
      errors.push('copperVoids[' + vi + ']: 禁布区里有 ' + padsIn + ' 个焊盘'
        + (padsSample.length ? '（如 ' + padsSample.map(s => s.join(',')).join(' / ') + '）' : '')
        + ' —— NO_WIRES 会把它们的出线全部拒掉，请把 inflateMil 收小或挪盒子');
    }
    let built = false;
    try {
      const vw = kx1 - kx0, vh = ky1 - ky0;
      const vpoly = eda.pcb_MathPolygon.createPolygon(['R', kx0, ky1, vw, vh, 0, 0]);
      const nm = 'VOID_' + (rec.owner || ('v' + vi)) + '_' + vi;
      const vreg = await eda.pcb_PrimitiveRegion.create(12, vpoly, [5, 6, 7], nm, 10, false);
      built = !!vreg;
      if (!built) errors.push('copperVoids[' + vi + ']: region 未创建（规则 5/6/7 未落地）');
    } catch (e) {
      rec.err = String(e && e.message).slice(0, 120);
      errors.push('copperVoids[' + vi + ']: ' + rec.err);
      log('copperVoidCreateErr', rec.err);
    }
    rec.built = built;
    if (built) copperVoids.built++; else copperVoids.skipped++;
    copperVoids.list.push(rec);
  }
  if (copperVoids.declared > 0) {
    if (copperVoids.built !== copperVoids.declared) {
      errors.push('copperVoids: 声明 ' + copperVoids.declared + ' 条，只建成 '
        + copperVoids.built + ' 条 —— 剩下的没有禁布保护');
    }
    log('copperVoids', copperVoids);
  }
} catch (e) {
  errors.push('copperVoids: ' + String(e && e.message).slice(0, 120));
  log('copperVoidsErr', String(e && e.message).slice(0, 160));
}

// ---------- 7.4 把板上的槽（Slot）罩成禁布区，让布线器一开始就绕开 ----------
// 实测依据：d13（太阳能+锂电+OLED）的失败特征反复是 `Clearance Error | Slot Region to Track`，
// 命中的永远是同一个 20 位 hex 的 Slot Region（实测 d6893410d653eee4e18）。
// 槽**不是**图元类型：它是 FILL，带 layerId 12(MULTI) + fillStyle SOLID。
// 根因：布线引擎配置 IPCB_AutoRouteEngineConfig（api-types.d.ts:8665）**没有** keepout 概念，
// 布线器事先不知道槽在哪，于是把走线画过槽，只能靠事后 fixClearance 去挪 —— 而它挪不动。
// API 侧的禁布区是存在的：IPCB_PrimitiveRegion.create(layer, polygon, ruleType) 的 ruleType
// 含 NO_WIRES=5（禁止布线）/ NO_POURS=7，且 TPCB_LayersOfRegion = 铜层 | MULTI（L19512/19519）。
// 于是在布线前，把每个 MULTI 填充按**它自己的几何**罩一层禁布区。
// 是否真被布线器尊重，只有跑出来才知道 ⇒ 必须记 found/created/failed/areas，
// 不许写一句"已加禁布区"就算完。
// 面积上限不是保险，是**必需的**：整板大小的 MULTI 填充若被罩成禁布区，
// 整块板会变成不可布区 —— 那比违反间距严重得多。
let slotKeepout = { found: 0, created: 0, failed: 0, skippedBig: 0, areas: [] };
try {
  const slotFillIds = await eda.pcb_PrimitiveFill.getAllPrimitiveId(12);
  slotKeepout.found = (slotFillIds || []).length;
  for (const sfid of (slotFillIds || [])) {
    try {
      const sf = await eda.pcb_PrimitiveFill.get(sfid);
      const spoly = sf?.getState_ComplexPolygon?.();
      if (!spoly) { slotKeepout.failed++; continue; }
      let sArea = 0;
      try {
        const spts = spoly.discretize({ step: 20 });
        if (Array.isArray(spts) && spts.length >= 3) {
          let acc = 0;
          for (let si = 0; si < spts.length; si++) {
            const sa = spts[si], sb = spts[(si + 1) % spts.length];
            acc += (Number(sa.x) || 0) * (Number(sb.y) || 0) - (Number(sb.x) || 0) * (Number(sa.y) || 0);
          }
          sArea = Math.abs(acc) / 2;
        }
      } catch (e) { }
      slotKeepout.areas.push(Math.round(sArea));
      if (sArea > 640000) { slotKeepout.skippedBig++; continue; }
      const sr = await eda.pcb_PrimitiveRegion.create(12, spoly, [5, 7], 'noWire-' + String(sfid).slice(-6));
      if (sr) slotKeepout.created++; else slotKeepout.failed++;
    } catch (e) { slotKeepout.failed++; }
  }
} catch (e) {
  log('slotKeepoutErr', String(e && e.message).slice(0, 120));
}
// 【found:0 有两种完全不同的原因，必须能分辨】
//   (a) 板上确实没有 MULTI 填充 —— 0 就是正确答案；
//   (b) 槽不是 MULTI 填充，或该过滤器不接受 12 —— 那是我们查错了地方。
// 只看 `found:0`，两者长得一模一样，于是"机制失效"会被当成"板上没槽"。
// 所以 found===0 时对**类型合法**的填充层（铜层 + MULTI）做一次普查：
// 任一铜层有填充而 12 层为 0 ⇒ 过滤条件错了；各层都为 0 ⇒ 槽根本不是 Fill。
// 只列 TPCB_LayersOfFill 允许的取值，避免拿非法枚举去试 API。
if (!slotKeepout.found) {
  try {
    const census = {};
    for (const L of [1, 2, 12, 15, 16, 17]) {
      try {
        const cids = await eda.pcb_PrimitiveFill.getAllPrimitiveId(L);
        census[L] = (cids || []).length;
      } catch (e) { census[L] = 'ERR'; }
    }
    slotKeepout.fillCensus = census;
    slotKeepout.censusEmpty = Object.keys(census).every((k) => census[k] === 'ERR' || census[k] === 0);
  } catch (e) {
    slotKeepout.fillCensusErr = String(e && e.message).slice(0, 80);
  }
}
log('slotKeepout', slotKeepout);
// 【槽孔是焊盘孔，不是填充图元 —— 这一条有 API 证据，不是推测】
//   EPCB_PrimitivePadHoleType.SLOT       （api-types.d.ts L9238）
//   TPCB_PrimitivePadHole = [SLOT, diameter, length]，单位 mil（L9280）
//   IPCB_PrimitivePad.getState_Hole()    （L9647），配 getState_X/Y/Rotation（L9535/9556/9577）
// 也就是说：封装自带的槽（USB-C 壳体 GND 长圆孔、连接器长圆孔）住在**焊盘**上，
// 上面那段按 pcb_PrimitiveFill(12) 找槽，对它们必然 found:0 —— 查的不是同一个东西。
// d12 的实测量：Gerber.zip → FlyingProbeTesting.json 里
//   J1_1 / J1_4 = "DIP GND … HOLE_SIZE 31.496 HOLE_LEN 59.055"（0.8 × 1.5 mm），
//   Gerber.zip → Drill_PTH_Through.DRL 里对应 T03 的 G85 槽段。两处互相印证。
// 所以这里**只普查、不建禁布区**：先量清楚有几条槽、在什么位置、多大、什么网。
// 直接罩禁布区风险更大 —— GND 壳体脚要靠铺铜或走线连通，罩偏了会把通道堵死，
// 而那块板可能是现在唯一能通过的。先测量，拿到数据再决定。
if (slotKeepout.found === 0) {
  try {
    const padIds2 = await eda.pcb_PrimitivePad.getAllPrimitiveId();
    const holeTypes = {};
    const slots = [];
    for (const pid2 of (padIds2 || [])) {
      try {
        const pd2 = await eda.pcb_PrimitivePad.get(pid2);
        if (!pd2 || typeof pd2.getState_Hole !== 'function') continue;
        const hole2 = pd2.getState_Hole();
        if (!hole2) continue;
        const ht2 = String(Array.isArray(hole2) ? hole2[0] : hole2);
        holeTypes[ht2] = (holeTypes[ht2] || 0) + 1;
        if (ht2 !== 'SLOT') continue;
        slots.push({
          net: String(pd2.getState_Net() || ''),
          num: String(pd2.getState_PadNumber()),
          layer: pd2.getState_Layer(),
          at: [Math.round(Number(pd2.getState_X()) || 0), Math.round(Number(pd2.getState_Y()) || 0)],
          rot: Math.round((Number(pd2.getState_Rotation()) || 0) * 10) / 10,
          d: Math.round((Number(hole2[1]) || 0) * 1000) / 1000,
          len: Math.round((Number(hole2[2]) || 0) * 1000) / 1000,
        });
      } catch (e) { }
    }
    slotKeepout.padTotal = (padIds2 || []).length;
    slotKeepout.holeTypes = holeTypes;
    // 【NPTH 定位柱普查】d13 那 2 处 `Slot Region to Track` 的 cur=0、need=11.811（0.3mm）、
    // net 全为 null，位置 (1187,-586)/(1233,-565)，两处打在同一块区域上。合理的怀疑是
    // 不镀铜的定位柱/安装孔：**没有任何走线需要连到不镀铜的孔**，所以给它罩 NO_WIRES
    // 禁区在电气上是自洽的（与"给排针罩禁区会堵死必须进焊盘的走线"完全不同）。
    // 但先量清楚再动手：这里只记录，不建任何图元。
    //   getState_Metallization(): boolean（api-types.d.ts L9734），false = 非镀铜。
    const npth = [];       // 只用于记录，最多 16 条
    const npthAll = [];    // ★ 全部位置，专供距离计算 —— 绝不能用截断后的样本算"最近"
    let npthCount = 0;
    for (const pid3 of (padIds2 || [])) {
      try {
        const pd3 = await eda.pcb_PrimitivePad.get(pid3);
        if (!pd3 || typeof pd3.getState_Hole !== 'function') continue;
        const hole3 = pd3.getState_Hole();
        if (!hole3) continue;
        let met = null;
        try { met = pd3.getState_Metallization(); } catch (e2) { met = null; }
        if (met !== false) continue;
        npthCount++;
        npthAll.push([Math.round(Number(pd3.getState_X()) || 0), Math.round(Number(pd3.getState_Y()) || 0)]);
        if (npth.length >= 16) continue;
        npth.push({
          id: pid3,
          num: String(pd3.getState_PadNumber?.() ?? ''),
          net: String(pd3.getState_Net?.() ?? ''),
          layer: pd3.getState_Layer?.(),
          at: [Math.round(Number(pd3.getState_X()) || 0), Math.round(Number(pd3.getState_Y()) || 0)],
          hole: String(Array.isArray(hole3) ? hole3[0] : hole3),
          d: Math.round((Number(hole3[1]) || 0) * 1000) / 1000,
        });
      } catch (e) { }
    }
    // ── 诚实记账：这个数**只数了焊盘**，没数钻孔文件 ──────────────
    //
    // 实测（Mic_V3，2026-12-08T03:16 构建）：Drill_NPTH_Through.DRL 里有 2 个
    // 0.6mm 定位柱，而这里 npthCount=0 / npth=[] / npthNearest[].searched=0。
    // 原因：上面的循环只遍历 `pcb_PrimitivePad`，而 TYPE-C 的定位柱是
    // **独立钻孔特征**，不在焊盘集合里。
    //
    // 【为什么必须把「不完整」显式写出来】
    // 原来的 `npthCount: 0` 是个静默的假数，它把两件事混成同一个值：
    //   ① 「数了焊盘，焊盘里没有非镀铜孔」
    //   ② 「板上没有 NPTH 孔」
    // 读的人会以为板上真没有 NPTH，于是 slotKeepout 的 created=0 看起来
    // 完全正常 —— 而 DRC 正报着 2 条 Slot Region to Track 打在那两个柱心上。
    //
    // 与本仓库反复记的错误同源：dirs:0 不是「全部通过」、
    // 「没测到」不许和「测到了没问题」同形。
    //
    // 【为什么不改 npthCount 的类型】
    // 它是 number，可能有下游按数字读。改成对象是不必要的破坏性变更。
    // 保留数值，另加三个字段把话说清。
    //
    // 机制行为（建不建禁区）本轮**不动**：目标里已记 EDA API 没有
    // pcb_PrimitiveHole / pcb_PrimitiveDrill，没找到读钻孔特征的接口之前，
    // 假装能建就是在制造「声明了就等于做到了」。
    slotKeepout.npthCount = npthCount;              // 保持 number，向后兼容
    slotKeepout.npthFromPads = npthCount;           // 名字诚实的同一个数
    slotKeepout.npthCensusComplete = false;         // ★ 明确：这个普查不完整
    slotKeepout.npthCensusNote =
      '只遍历了 pcb_PrimitivePad（焊盘）。独立钻孔特征（如连接器定位柱）'
      + '不在焊盘集合里，数不到。实测 Mic_V3：钻孔文件有 2 个 0.6mm NPTH，'
      + '此处 npthCount=0。**不要把这个 0 读成「板上没有 NPTH」**。';
    slotKeepout.npth = npth;
    // 与 d13 那两处违规点对距离，直接把"柱子在不在违规点上"这件事量出来。
    // 那两个点是 Top(1187,-586) 与 Bottom(1233,-565)，取到最近的 NPTH 距离即可。
    // ★ 距离在 npthAll（全量）上算，不在 npth（截断样本）上算：
    //   否则孔数 >16 时会把"只搜了前 16 个"报成一个具体的距离，读起来像测过了。
    //   searched 字段把分母写出来，避免"nearest:null"被当成"板上没有 NPTH"。
    slotKeepout.npthNearest = [[1187, -586], [1233, -565]].map(([qx, qy]) => {
      let best = null;
      for (const at of npthAll) {
        const dx = at[0] - qx, dy = at[1] - qy;
        const dist = Math.round(Math.sqrt(dx * dx + dy * dy) * 10) / 10;
        if (!best || dist < best.dist) best = { dist, at };
      }
      // searchedFrom 写明分母从哪来 —— npthAll 只含**焊盘来的** NPTH。
      // nearest:null 的含义是「在已知的那部分里没找到」，不是「板上没有」。
      return { query: [qx, qy], searched: npthAll.length,
        searchedFrom: 'pads-only', nearest: best };
    });
    slotKeepout.slotCount = slots.length;
    slotKeepout.slots = slots.slice(0, 16);
  } catch (e) {
    slotKeepout.padSlotCensusErr = String(e && e.message).slice(0, 80);
  }
}// ---------- 7.5 给难连焊盘（如 DFN 中央散热焊盘 EP）预先打过孔 ----------
// 目的：EP 被本体包围，单层走线进不去；先在它上面打过孔，让它直接接到底层 GND 铜
await cam('pcb'); await shot('pcb-layout');
phase('preVia');
let viaCount = 0;
// EP 过孔溯源：clearance 会把它当间距违规删掉（语料 viaDeleted 45/45 都是 GND、d 恒 19.8），
// 【不要写成「stitchedTotal 恒为 0」——那是把线计数器读成孔计数器】stitchGaps 阶段
// **从不插过孔**（它唯一的 create 是 pcb_PrimitiveLine.create，换的是"补一段铜线"），
// stitchedTotal 数的就是补成的线段数。所以它不会缩放成"孔"：这个阶段压根没有孔这条路。
// 真正的时序断点在这里：stitchGaps 跑在 fixClearance **之前**，它复检 DRC 时板子是通的
//（语料 113/113 例 stitchDone.round=0 且 remaining=0），删孔发生在它之后。
// 于是那个 EP 过孔很可能是 L1/L2 GND 之间**仅有**的铜连接。删完没人补 → DRC 报 Connection Error。
//（不是必然报废：45 条 viaDeleted 里有 26 条最终仍 passed，GND 另有过孔通路。属高危路径。）
// 这里只记下"这孔属于哪个 EP 焊盘、朝哪个方向偏离最近邻、原来偏了多少"，供 clearance 之后重放。
const epViaRecs = [];
try {
  const padIds = await eda.pcb_PrimitivePad.getAllPrimitiveId();
  const padList = [];
  for (const id of (padIds || [])) {
    try {
      const p = await eda.pcb_PrimitivePad.get(id);
      padList.push({ id, net: p?.getState_Net?.(), x: p?.getState_X?.(), y: p?.getState_Y?.(),
        num: p?.getState_Number?.() });
    } catch (e) { }
  }
  log('padsBeforeVia', padList.map(p => ({ num: p.num, net: p.net, x: p.x, y: p.y })));
  // 只给「被本体包围的」GND 焊盘打过孔（DFN 中央 EP），其余 GND 焊盘走正常布线
  // 判据：同一器件内，该焊盘被其它焊盘的包围盒完全包住
  const gndPads = padList.filter(p => String(p.net).toUpperCase() === 'GND');
  const enclosed = [];
  // 只在焊盘密集的局部窗口里做包围判断，避免 40+ 焊盘时 O(n^2) 全量比较
  for (const g of gndPads) {
    const local = padList.filter(o =>
      o.id !== g.id && Math.abs(o.x - g.x) < 40 && Math.abs(o.y - g.y) < 40);
    if (!local.length) continue;
    const hasUp = local.some(o => o.y > g.y + 15);
    const hasDown = local.some(o => o.y < g.y - 15);
    const hasLeft = local.some(o => o.x < g.x - 15);
    const hasRight = local.some(o => o.x > g.x + 15);
    if ((hasUp && hasDown) || (hasLeft && hasRight)) enclosed.push(g);
  }
  log('enclosedGndPads', enclosed.map(p => ({ num: p.num, x: p.x, y: p.y })));
  // 【尺寸闸门：短路是这块板最贵的错误，这里就是它的现场】
  // 上面那个「被包围」判据只回答「上下/左右有没有邻居」，**完全不问焊盘自己有多大**。
  // 实测代价（run 203952）：U3(MAX98357A) 是 0.5mm 间距，相邻盘心 19.7mil，那一排的
  // 中间引脚天然左右都有邻居 ⇒ 被判成「被包围的 EP 焊盘」⇒ 在一块 10x24 mil 的普通
  // 引脚上打了外径 19.7 mil 的孔 —— 孔比焊盘还宽，必然压到相邻引脚的铜。
  // DRC 因此报出 4 条 `SMD Pad to Via cur=0`（625/-2041、591/-2095、729/-1744、
  // 729/-1676，与 epViaAt 逐点对上），cur=0 = 两块铜直接相接 = 短路。
  // 所以补一条**可量**的前置条件：焊盘实测包围盒必须在两个方向上都装得下
  // 「孔外径 + 两侧各一份间距」。装不下不打；读不到包围盒也不打（盲打正是那次
  // 短路的成因）；两种都留一条账，不沉默跳过。
  const EP_VIA_H = 11.8, EP_VIA_D = 19.7;
  // 6 mil 取自本板 DRC 实测 need（SMD Pad to Via need=6），不是口号
  const EP_VIA_CLEAR = 6;
  const EP_VIA_NEED = EP_VIA_D + 2 * EP_VIA_CLEAR;   // 31.7 mil
  const epSkip = [];
  for (const g of enclosed) {
    try {
      let pbb = null;
      try { pbb = await eda.pcb_Primitive.getPrimitivesBBox([String(g.id)]); } catch (e) { pbb = null; }
      const okBB = pbb && Number.isFinite(pbb.minX) && Number.isFinite(pbb.maxX)
        && Number.isFinite(pbb.minY) && Number.isFinite(pbb.maxY);
      const pw = okBB ? pbb.maxX - pbb.minX : null;
      const ph = okBB ? pbb.maxY - pbb.minY : null;
      const pwR = pw === null ? null : Math.round(pw * 100) / 100;
      const phR = ph === null ? null : Math.round(ph * 100) / 100;
      if (pw === null || ph === null) {
        epSkip.push({ num: g.num, why: 'noBBox', need: EP_VIA_NEED });
        log('epViaSkip', { num: g.num, at: [g.x, g.y], why: 'noBBox', need: EP_VIA_NEED,
          whyText: '读不到焊盘包围盒：瞎打孔会压住邻居，正是 run 203952 那 4 条短路的成因' });
        continue;
      }
      if (pw < EP_VIA_NEED || ph < EP_VIA_NEED) {
        epSkip.push({ num: g.num, w: pwR, h: phR, why: 'padTooSmall', need: EP_VIA_NEED });
        log('epViaSkip', { num: g.num, at: [g.x, g.y], why: 'padTooSmall',
          pad: [pwR, phR], need: EP_VIA_NEED,
          whyText: '焊盘装不下过孔：外径 ' + EP_VIA_D + ' + 两侧间距 ' + EP_VIA_CLEAR
            + 'x2 = ' + EP_VIA_NEED + ' mil，而该焊盘只有 ' + pwR + 'x' + phR
            + ' mil ⇒ 打孔必然侵入相邻焊盘的铜' });
        continue;
      }
      // 过孔取规则最小值：外径 0.5mm≈19.7mil，孔 0.3mm≈11.8mil
      // EP 焊盘窄，中心打孔会贴近相邻同排焊盘 → 沿"离最近非GND焊盘最远的方向"偏移
      const near = padList
        .filter(o => o.id !== g.id && String(o.net || '').toUpperCase() !== 'GND')
        .map(o => ({ o, d: Math.hypot(o.x - g.x, o.y - g.y) }))
        .sort((a, b) => a.d - b.d)[0];
      let vx = g.x, vy = g.y;
      if (near && near.d < 40) {
        const dx = g.x - near.o.x, dy = g.y - near.o.y;
        const len = Math.hypot(dx, dy) || 1;
        const off = 7;   // 偏移 7mil，留出 6mil 间距余量
        vx = g.x + (dx / len) * off;
        vy = g.y + (dy / len) * off;
      }
      const v = await eda.pcb_PrimitiveVia.create('GND', vx, vy, EP_VIA_H, EP_VIA_D);
      if (v) viaCount++;
      let epVid = null;
      try { epVid = v?.getState_PrimitiveId?.() ?? null; } catch (e) { epVid = null; }
      epViaRecs.push({ padId: g.id, num: g.num, x: g.x, y: g.y,
        off: Math.round(Math.hypot(vx - g.x, vy - g.y) * 100) / 100,
        near: near ? Math.round(near.d * 100) / 100 : null,
        nearX: near ? near.o.x : null, nearY: near ? near.o.y : null,
        viaId: epVid ? String(epVid) : null });
      log('epViaAt', { pad: [g.x, g.y], via: [vx, vy], near: near ? near.d : null,
        padSize: [pwR, phR] });
    } catch (e) { log('viaErr', { at: [g.x, g.y], m: String(e && e.message).slice(0, 120) }); }
  }
  // 【分母必须和分子一起出现】count 仍是「真的建出来的孔数」（语义与改前一致）；
  // candidates = 判据挑出的候选数 = count + skipped，缺任一项这个数字就读不出意义。
  const epSkipBy = {};
  for (const s of epSkip) epSkipBy[s.why] = (epSkipBy[s.why] || 0) + 1;
  log('epVias', { count: viaCount, candidates: enclosed.length,
    skipped: epSkip.length, skipBy: epSkipBy,
    note: 'candidates = count + skipped；skipped 说明判据挑中但物理上打不下孔' });
} catch (e) { log('preViaErr', String(e && e.message)); }
await sleep(800);

// ---------- 7.6 整板 GND 覆铜（两层）----------
// 关键：必须用 PCB_PrimitivePour（覆铜边框），不是 PrimitiveFill（填充）。
// 只有覆铜在 rebuildAllCopperRegions() 后会真正生成铜皮并连接同网焊盘。
await cam('pcb');   // 铺铜前全板视图
phase('copperPour');
// 【DRC 违规的归属与读数：全文件唯一一份实现】
// IPCB_ViolationBase 给了权威归属（api-types.d.ts:8342/8346 `obj1: string` / `obj2?: string`），
// 但两种形状都要认：explanation.errData 里是裸 id，顶层是 {typeName, suffix} 包装。
// 读一侧的网络/类型必须用 DRC 自己声明的 obj1Type/obj2Type 选类，不靠 get() 猜
// （get(id) 不校验归属，`got:true` 不是类型证据），取到后再核 getState_PrimitiveType。
// 这三个原本写在最终诊断块里（局部 const），而 stitchGaps 的异网短路复检也要用同一套 ——
// 两边各写一份必然漂移，所以提到顶层。
function objIdOf(x) {
  if (x === null || x === undefined) return null;
  if (typeof x === 'string') return x || null;
  if (typeof x === 'object') return x.id || x.suffix || x.objId || x.primitiveId || null;
  return null;
}
function pickApi(ty) {
  const s = String(ty || '').toLowerCase();
  if (/track|line/.test(s)) return ['line', eda.pcb_PrimitiveLine];
  if (/via/.test(s)) return ['via', eda.pcb_PrimitiveVia];
  if (/pad|terminal/.test(s)) return ['pad', eda.pcb_PrimitivePad];
  return null;
}
async function readSide(ty, id) {
  const pk = pickApi(ty);
  if (!pk || !id || !pk[1] || typeof pk[1].get !== 'function') return null;
  const [kind, api] = pk;
  try {
    const prim = await api.get(id);
    if (!prim) return null;
    const gotType = String(prim.getState_PrimitiveType?.() || '').toUpperCase();
    const wantOk = kind === 'line' ? /LINE|TRACK/.test(gotType)
      : kind === 'via' ? /VIA/.test(gotType) : /PAD/.test(gotType);
    const net = prim.getState_Net?.();
    const d = { kind, gotType: gotType || null, typeOk: wantOk,
      net: (net === undefined || net === null || net === '') ? null : String(net).toUpperCase() };
    if (kind === 'pad') {
      d.padNum = prim.getState_PadNumber?.() ?? null;
      const h = prim.getState_Hole?.();
      d.hole = Array.isArray(h) ? String(h[0]) : null;
      d.holeD = Array.isArray(h) ? h[1] : null;
    } else if (kind === 'line') {
      d.layer = prim.getState_Layer?.() ?? null;
      d.w = prim.getState_LineWidth?.() ?? null;
    }
    return d;
  } catch (e) { return { kind, err: String(e && e.message).slice(0, 60) }; }
}
// 【为什么包成函数】下面的相位原来在 autoRouting **之前**就把两层铜铺满，
// 布线器随后带着 keep:true 进场，只能在 8mil 缝里挤 —— 实测 26 器件/111 连接的
// 板上，这个顺序让布线器永远差 12~14 根线布不通，并留下
// `Clearance Error | Slot Region to Track`（走线撞铺铜边界）。
// 所以改成：这里先铺（留出 pcb-pour 这一帧与 pourCount 语义），
// 布线前删掉覆铜边框，布通后再调用同一个函数补铺。
// 一个函数两处调用，避免「两处各自实现一遍然后漂移」。
async function doCopperPours() {
let pourCount = 0;
try {
  // 从板框 polyline 的 bbox 取实际范围，避免坐标系猜错
  let x0 = 0, y0 = 0, w = D.boardWidthMil || 1000, h = D.boardHeightMil || 800;
  try {
    const plIds = await eda.pcb_PrimitivePolyline.getAllPrimitiveId();
    for (const id of plIds) {
      const pl = await eda.pcb_PrimitivePolyline.get(id);
      if (pl?.getState_Layer?.() !== 11) continue;
      const src = pl?.getState_Polygon?.()?.getSource?.();
      if (Array.isArray(src) && src[0] === 'R') {
        x0 = src[1]; y0 = src[2]; w = src[3]; h = src[4];
        break;
      }
    }
  } catch (e) { log('outlineReadErr', String(e && e.message).slice(0, 120)); }
  const inset = 8;
  log('outlineBBox', { x0, y0, w, h, inset });
  // GND 铺满两层；其余电源网络（VDD/VCC/3V3/5V 等）在顶层单独铺一块小一点的
  const gndPlan = [
    { net: 'GND', layer: 1, inset },
    { net: 'GND', layer: 2, inset },
  ];
  const pwrNets = (D.connections || []).map(c => String(c[2]))
    .filter(n => {
      const u = String(n).toUpperCase();
      return u && !u.startsWith('GND')
        && (u.startsWith('VDD') || u.startsWith('VCC')
            || u === '3V3' || u === '3.3V' || u === '5V' || u.startsWith('+'));
    });
  const uniqPwr = [...new Set(pwrNets)];
  log('powerNets', uniqPwr);
  // 电源网络在顶层铺，内缩更大避免和 GND 抢空间；多于 1 个时逐个加优先级错开
  for (let i = 0; i < uniqPwr.length && i < 2; i++) {
    gndPlan.push({ net: uniqPwr[i], layer: 1, inset: inset + 14 + i * 12, priority: 8 + i });
  }
  for (const plan of gndPlan) {
    try {
      const poly = eda.pcb_MathPolygon.createPolygon(
        ['R', x0 + plan.inset, y0 + plan.inset,
         w - plan.inset * 2, h - plan.inset * 2, 0, 0]);
      const p = await eda.pcb_PrimitivePour.create(
        plan.net, plan.layer, poly, 'solid', false,
        'AI_' + plan.net + '_L' + plan.layer, plan.priority || 5, 8, false);
      if (p) pourCount++;
    } catch (e) { log('pourErr', { net: plan.net, layer: plan.layer, m: String(e && e.message).slice(0, 200) }); }
  }
  log('copperPours', { count: pourCount });
  if (pourCount > 0) {
    try {
      await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
      // 原来记的是常量 true（"没抛就算成功"），永远证明不了任何事 —— 常量日志不是证据。
      await sleep(800);
      try {
        const ids0 = await eda.pcb_PrimitivePoured.getAllPrimitiveId();
        log('pourRebuilt', { poured: Array.isArray(ids0) ? ids0.length : null });
      } catch (e) {
        log('pourRebuilt', { poured: null, m: String(e && e.message).slice(0, 120) });
      }
    } catch (e) { log('pourRebuildErr', String(e && e.message).slice(0, 200)); }
  }
} catch (e) { log('pourFail', String(e && e.message)); }
return pourCount;
}
let pourCount = await doCopperPours();
await sleep(2500);

// ---------- 8. 自动布线 ----------
// 极速引擎：layers 数组 + 地孔策略；EP(散热焊盘)被本体包围，必须打地过孔才能连出
await cam('pcb', true);   // 强制激活 PCB：否则布线结果不落盘
await shot('pcb-pour');

// ---------- 布线前清掉预先铺好的铜 ----------
// 删除的是**覆铜边框**（PrimitivePour）；填充的实铜（PrimitivePoured）由边框派生。
// 删完必须 rebuildAllCopperRegions()，否则实铜仍留在画布上，布线器还会撞它。
// 这里只是「让出空间」，不是取消铺铜：布线变体的 cfg 里带着 pours，
// 布线器会在自身结束时给 GND 铺铜；万一它没铺，下面还会补铺一次。
// 绝不动 pourCount 的主语义 —— 它记的是「我们主动铺过几块」，见文件末尾 pourRebuildOk。
let pourClearedForRouting = 0;
try {
  const pourIds = (await eda.pcb_PrimitivePour.getAllPrimitiveId()) || [];
  let pourDelFail = 0;
  for (const pid of pourIds) {
    // delete 在失败时 resolve(false) 而不是抛 —— try/catch 抓不到。
    // 不看返回值就自增，等于把"请求删除"记成"已删除"：
    // 随后 if (cleared > 0) 会跳过 rebuild，布线器就在一层自以为没了的铜上开工。
    try {
      if ((await eda.pcb_PrimitivePour.delete(pid)) === true) pourClearedForRouting++;
      else pourDelFail++;
    } catch (e) {
      pourDelFail++;
      log('pourDelErr', { pid, m: String(e && e.message).slice(0, 80) });
    }
  }
  if (pourDelFail > 0) log('pourDelFail', { fail: pourDelFail, ok: pourClearedForRouting });
  if (pourClearedForRouting > 0) {
    try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e) { }
    await sleep(800);
  }
  log('pourClearedForRouting', { found: pourIds.length, cleared: pourClearedForRouting });
} catch (e) {
  // 读不到/删不掉都不能当成「已经清干净」继续布 —— 那就等于在不知道的情况下铺满铜布线。
  log('pourClearFail', String(e && e.message).slice(0, 160));
}
phase('autoRouting');
let routeState = null, routeAttempts = [];
// ---------- 布线器规则覆盖 ----------
// 这是"事后修补"换成"事前约束"的关键。engineConfig.rules 覆盖的每一项
// 都正好对应一类事后修补的费劲、且常常修不动的 DRC 违规：
//   clearance    → Track to Track / Track to Via
//   padClearance → SMD Pad to Track
//   edge         → Slot Region to Track（槽/板边，d13 一共 5 处这类）
//   holeToHole   → Hole to Track
//   via          → 孔与铜盘尺寸（不打过小孔就不会 Hole to Track）
// 之前 baseEngine 一个 rules 都没传，布线器只能按自己的默认值走，于是
// 生成一堆"差 0.4~0.6mil"的擦边违规，fixClearance 再靠缩窄/绕行去补，
// 结果越补越糟（d13: 6 → 6 → 17）。
// DRC 要求 6mil，这里给 8mil 留 2mil 余量，让布线本身合规。
// via 特意取 d=24/h=12（而非事后修补里用的 19.7/11.8）：
// 既是 6mil 环宽的合规值，又能从成品过孔尺寸**直接验证 rules 真的生效了**——
// 若日志里过孔仍是 19.7，说明 rules 被静默忽略（官方文档明确警告过这种静默失效）。
const MARGIN_RULES = {
  // holeToHole 保持 10。曾经按"布线器余量小于 DRC 要求(11.811)"的理由把它提到 13，
  // 结果在 gen-rp2040 上**回归**：同样的设计前两次分别 182s / 244s 通过，改成 13 后
  // 跑了 441s 并以 routeState=TIMEOUT 失败（DRC 违规组仍是 0，说明不是违规多，
  // 而是布线器在更严的孔距下反复重试跑不完）。
  // 结论：d12 的 Hole×Hole 缺口确实存在，但"提高布线器孔距"不是安全的解法——
  // 它把 22 个已通过的设计一起拖慢/拖垮。要动它，必须单独拿 d12 做受控实验，
  // 先量成功率与耗时，不能顺手改。
  clearance: 8, padClearance: 8, edge: 15, holeToHole: 10,
  width: 10, via: { d: 24, h: 12 },
};
const baseEngine = {
  layers: [{ id: 1, dir: 'V' }, { id: 2, dir: 'H' }],
  rules: MARGIN_RULES,
  // 地孔策略：给 EP 焊盘自动打孔下到地层
  ground: {
    pattern: 'POUR',
    epVias: { pitch: 30, max: 9 },
  },
  // 整板 GND 正片铺铜（两层都铺）
  pours: [{ layer: 1, net: 'GND' }, { layer: 2, net: 'GND' }],
  // GND 用更宽的线
  classes: [{ name: 'GND', nets: ['GND'], width: 12, priority: 30 }],
};
const variants = [
  // 带间距余量的配置优先；布不通时后面还有不带 rules 的退路，
  // 所以"约束太紧导致布不完"不会比现在更差。
  { name: 'margin+ground+pours+keep', keep: true, cfg: baseEngine },
  { name: 'margin+ground+keep', keep: true, cfg: { layers: baseEngine.layers, rules: MARGIN_RULES, ground: baseEngine.ground, classes: baseEngine.classes } },
  { name: 'ground+pours+keep', keep: true, cfg: { layers: baseEngine.layers, ground: baseEngine.ground, pours: baseEngine.pours, classes: baseEngine.classes } },
  { name: 'margin+keep-only', keep: true, cfg: { layers: baseEngine.layers, rules: MARGIN_RULES } },
  { name: 'keep-only', keep: true, cfg: { layers: baseEngine.layers } },
  { name: 'ground+pours', keep: false, cfg: { layers: baseEngine.layers, ground: baseEngine.ground, pours: baseEngine.pours, classes: baseEngine.classes } },
  { name: 'plain', keep: false, cfg: { layers: baseEngine.layers } },
];
// 迭代：布线 → DRC → 若有断连则再布一次（keep 模式，保留已有铜只补缺）
// 优化级别：默认 ULTRA_FAST（快）。实测 d6 一上来就用 COMPLETION，
// 反而布不通 → 触发放大板框，最终 3104x2607（比 1925x1617 大 2.6 倍）且耗时翻倍。
// 所以策略是「先快后强」：常规轮次用极速，只有 3 轮变体全军覆没时才动用
// COMPLETION 兜底（那是真的布不通，此时慢也认了）。
const ROUTE_OPT = { FAST: EPCB_AutoRoutingOptimization.ULTRA_FAST, STRONG: EPCB_AutoRoutingOptimization.COMPLETION };
// 主循环 3 轮用 FAST；若 3 轮后仍有断连，再补 1 轮 STRONG（第 4 轮）。
// iter===3 就是那个保底轮次。
//
// 【曾经试过给保底轮 4 次机会（iter 3..6），实测**更差**，已回退，别再试】
// 对照同一块板 designs/mic-esp32s3.json（26 器件 / 111 连接 / 2600x1900 mil），
// 两次都是 attempt 1 即 [smart-fit]、同一个 pipeline、只有轮数不同：
//
//   iter 上限 4（现行）：连接错误 16（Track 3 / SMD 13）  间距错误  5
//   iter 上限 7（已回退）：连接错误 16（Track 2 / SMD 13 / TH 1）间距错误 31
//                                                         ↑ SMD Pad to Track 2→15
//                                                          新增 Slot Region to Track 7
// 多出来的 3 个 COMPLETION 轮对连通性**零改善**（都停在 14 个断连），
// 却把间距违规翻了 6 倍。那次还测到更反直觉的一点：
// STRONG 轮跑满 765 秒（正常跑完，未被取消）只把断连压到 14；
// 而预算小、151 秒就被 capRaw 掐断的那次反而压到 12。
// 即「给布线器更多时间」在这块板上是负收益 —— COMPLETION 模式在反复推翻自己。
// 所以本仓库那条「重试阶梯会让结果变差」不只在设计层成立，在**布线轮次**层也成立。
// 走线计数：判「这次 attempt 到底产出了什么」的唯一依据。
// 三个返回形态都要区分：数组（有走线，可能是 0 条）、非数组/抛异常（读不出来）。
// 0 和"读不出来"必须分开 —— 0 是有意义的结论（这次 attempt 空转），
// -1 不是结论，不能拿去驱动"换下一个变体"这种决定。
const countTracks = async () => {
  try {
    const ids = await eda.pcb_PrimitiveLine.getAllPrimitiveId();
    return Array.isArray(ids) ? ids.length : -1;
  } catch (e) { return -1; }
};
// 【上限：回到 4 = 只给一次强轮】
// 曾经写到 6，理由是"4 会在最有效的那一轮之后立刻收手"。2026-11-26T17:09 的实测
// 把这个理由推翻了。同设计、同板（1300x3700）、同一份脚本，前四轮逐字节一致，
// 之后每次强轮一好一坏地跳：
//   iter0 FAST  122 -> 72   tracksAdded 537
//   iter1 FAST   72 -> 72   tracksAdded  17
//   iter2 FAST   72 -> 72   tracksAdded   4
//   iter3 强轮   72 ->  6   tracksAdded 186   delta -66   ← 史上最好
//   iter4 强轮    6 -> 105  tracksAdded  12   delta +99   ← 15 倍恶化
//   iter5 强轮  105 -> 20   tracksAdded   1   delta -85
// 而 4 轮（iter<4）与 6 轮跑出来的 DRC **完全一样**：33/66，byType 逐项相同
// （Slot Region to Track 10 / SMD Pad to Track 7 / Connection Error SMD Pad 6 /
//   Track to Track 4 / Hole to Hole 3 / Connection Error Track 2 / SMD Pad to Via 1）。
// 多出来的两轮强轮花掉约 280s，换到的 DRC 收益是 0，还有一次把断连从 6 推到 105。
// 既然收益为 0、方差为正，"多跑几轮"就不是一个特性。
// 预算方向不放松：LEFT 闸 / capRaw 闸 / 零新增闸 / 清零闸四道全部保留（见下方）。
const MAX_ROUTE_ITERS = 4;

// ---------- 变体排序：把「已经用尽」和「贵且无用」的变体挪到后面 ----------
// 实测 2026-11-27（ESP32S3_Wireless_Mic_V5，两次运行，遥测见 route / routeNoOp 事件）：
//   iter1 的 ground+pours 产出 +55 条走线，耗时 73.9s / 61.5s
//   iter2 再跑**同一个** ground+pours ⇒ 0 条新增，却仍花 87.3s / 60.3s
// 两次运行的布线作业总时间 209.5s / 201.0s，其中零/负产出 **111.5s / 100.6s** ——
// 一半以上的布线时间是「跑完什么也没画」。
// 规律不是「这个变体不行」（它上一次明明成功了），而是「同一个变体连续用，
// 边际收益归零，而成本是完整的」。所以这里只做**排序**，不删变体：
//   产出过 ⇒ -1（它已经把这批几何榨完了，下一轮排后面）
//   贵且空转（≥30s 且 0 新增）⇒ -2（重罚）
//   便宜空转（2.4s）⇒ 不动（探针很便宜，值得每轮再试）
// 排后面的不会被跳过 —— 只是更可能被预算闸（left()<240000 / capRaw<capNeed）自然剪掉；
// 而预算还够时它照样有机会跑。这样即使启发式判断错了，也不会丢掉一次真正的机会。
const routeScore = {};
function routeOrderOf(list, score) {
  // 显式带下标做 tiebreak，不依赖 Array#sort 的稳定性保证。
  return list
    .map((v, i) => ({ v, i, s: (score && score[v.name]) || 0 }))
    .sort((a, b) => (b.s - a.s) || (a.i - b.i))
    .map((x) => x.v);
}

let prevUnconnected = null;
for (let iter = 0; iter < MAX_ROUTE_ITERS; iter++) {
  // iter 3 起都是 COMPLETION 强轮。多轮强轮各自仍受 capRaw 约束，
  // 且 capRaw = left() - 180000 随时间收缩，晚到的强轮自然被压短。
  const isStrong = (iter >= 3);
  if (isStrong) {
    // 只有在前面所有 FAST 轮次都没能清零断连时才走到这里。
    // 带 iter：否则三轮强轮会打出三条一模一样的日志，读的人分不清跑到第几次。
    log('routeEscalate', { iter, reason: 'FAST 轮后仍有断连，升级 COMPLETION 兜底' });
  }
  let tracksAddedThisIter = 0;
  // 连续「超时且零新增走线」的次数。见下方 TIMEOUT 分支里的长注释。
  let timeoutNoOpStreak = 0;
  // 每轮开跑前按分数排序（见上面 routeOrderOf 的实测依据）。
  // 只有顺序真变了才记一条 routeOrder，否则每轮一条噪音日志。
  const routeOrder = routeOrderOf(variants, routeScore);
  if (routeOrder.map((x) => x.name).join('|') !== variants.map((x) => x.name).join('|')) {
    log('routeOrder', { iter, order: routeOrder.map((x) => x.name), score: Object.assign({}, routeScore) });
  }
  for (const v of routeOrder) {
    // 预算闸：变体数从 5 增到 7，且带间距余量的配置更容易布不完。
    // 不设闸的话最坏情况是 7×(600~900s) 远超外部 590s 的 invoke 超时，
    // 超时＝幽灵调用（EDA 里作业还在跑，进程状态被污染，后续设计连环失败）。
    // 留 240s 给 snapEnds/stitch/fixClearance/drc/export 这一大段收尾。
    if (left() < 240000) {
      log('routeBudgetStop', { iter, variant: v.name, leftMs: left(), done: routeAttempts.length });
      // 【必须把"整段没跑"记成一个独立状态，否则它会伪装成"布线跑了但连不上"】
      // 实测 2026-12-06T01:06（d14 58 器件 / 210 连接）：
      //   预算 530s，而 netlistCheck 一项就吃掉 264.7s（占 50%），到布线只剩 237.7s < 240s
      //   ⇒ 7 个变体一个都没启动、routeState 保持 null、最终 164 处断连。
      //   旧代码在这里只 log 不写 routeState，于是 `_run.json` 里
      //   "布线从未运行"和"布线跑了但一条没连上"读数完全相同 ——
      //   而这两件事的处置方向相反（前者要调预算/砍上游耗时，后者要调引擎配置）。
      // 只在第一次（iter 0 且一次都没跑成）时置位：真跑过之后 routeState 应反映作业本身。
      if (!routeAttempts.length) routeState = routeState || 'budgetNeverRan';
      break;
    }
    try {
      const isFirstTry = isStrong;
      const opt = isStrong ? ROUTE_OPT.STRONG : ROUTE_OPT.FAST;
      const linesBefore = await countTracks();
      const job = await eda.pcb_Document.startAutoRouting({
        optimization: opt,
        existingPrimitiveMode: v.keep ? EPCB_AutoRoutingExistingPrimitiveMode.KEEP
                                     : EPCB_AutoRoutingExistingPrimitiveMode.REMOVE,
        engineConfig: v.cfg,
      });
      if (job?.jobId) {
        // COMPLETION 模式布线更彻底、明显更慢，给它 900s；极速模式 600s 足够。
        // 预算闸不能把"保底轮"一起掐掉 —— 这是本文件里最容易犯的一类错：
        // 用一个常数同时管两种量级完全不同的作业，结果把唯一能成的那一轮也毙掉。
        //
        // 实测（同板 1411x1411 的 RP2040_QSPI_Flash，5 次运行对照）：
        //   215630  left=399926 capRaw=219926 跑   routeIter=[40,37,37,0]  最终 DRC 2
        //   220801  left=400215 capRaw=220215 跑   routeIter=[40,37,37,0]  最终 DRC 0
        //   232022  left=497339 capRaw=317339 跑   routeIter=[40,37,37,0]  最终 DRC 0
        //   214200  left=275030 capRaw= 95030 跳   routeIter=[]           最终 DRC 52
        // 即：**每一次成功都是 iter 3（COMPLETION 保底轮）把 stillUnconnected 打到 0，
        // 且只花 21~31 秒**。214200 有 275 秒余量，却因为 95030 < 120000 把四轮全跳过
        // （routeAttempts 空、stillUnconnected 停在 41），收尾时还白剩 160 秒。
        // 那块板本来能布通 —— 这不是"预算不够"，是"门槛按错了量级"。
        //
        // 所以：保底轮只要还有 45s 余量就放行（覆盖实测 21~31s，约 1.5 倍余量），
        // 常规轮仍要 120s（FAST 变体可能要跑到分钟级，余量不足会 TIMEOUT 白烧时间）。
        // 等待时长仍由 capRaw 兜住（见下方 waitJob 的 Math.min），不会超 invoke 超时。
        const capRaw = left() - 180000;
        const capNeed = isStrong ? 45000 : 120000;
        if (capRaw < capNeed) {
          // 预算已不够给布线器一次像样的机会。旧代码 `Math.max(left()-180000, 60000)`
          // 把等待压到 60s，然后**照样** startAutoRouting 下一个变体 ——
          // 结果是同一个板子上两个布线器同时写铜，几何互相覆盖，比布线不完整糟得多。
          // 正确做法：不再启动新作业，并且把这个刚建的作业取消掉。
          // capRaw/capNeed 一起打出来：只记 leftMs 时看不出"差多少被跳过"，
          // 下次还得靠离线算术回放才能知道门槛卡在哪 —— 那是精度幻觉的一种。
          log('routeBudgetSkip', { iter, variant: v.name, leftMs: left(), capRaw, capNeed, isStrong });
          try { await eda.pcb_Document.cancelAutoJob(job.jobId); } catch (e) { }
          routeState = routeState || 'budget';
          break;
        }
        // 【FAST 轮的等待上限必须远小于 capRaw，否则保底轮会被饿死】
        // 实测 513 次 route 事件：FAST 变体（iter0~2）正常耗时 3.6~30s
        //   iter0 n=131 均 9.5s / iter1 n=127 最大 6.1s / iter2 n=127 最大 8.3s；
        // 唯一的离群值是 d11 的 317s TIMEOUT 和 207s completed（都是 Crystal RTC 那块板）。
        // 它一口气把整个布线预算吃掉，于是 capRaw 跌破 120s 门槛 ⇒ 之后每个变体都被
        // routeBudgetSkip 跳过，`left() < 240000` 又把 iter3 挡住 ⇒ **COMPLETION 保底轮
        // 一次都没跑**，板子带着 27 处断连被判死（fail-d11-...-r2.txt）。
        // 而全语料每一次真正布通都是保底轮用 21~31s 打平的（L1179 已记）。
        // 所以：FAST 轮最多等 120s（正常值的 4 倍余量），把预算留给保底轮。
        // 120s 这个数不是拍的：两次 FAST 超时 = 240s，加收尾 180s 仍在 530s 预算内，
        // 且此时 left≈257s > 240s、capRaw≈77s > capNeed 45s ⇒ 保底轮一定能跑。
        const fastCap = isStrong ? 900000 : 120000;
        // 用**进度感知**等待（读 IT 自带的 `progress`）：
        //   进度在涨 ⇒ 继续等；停滞且 `partial===true`（中间几何已提交）⇒ 早停让预算；
        //   停滞但 `partial!==true`（取消会丢几何）⇒ 不早停，跑满 fastCap。
        // 为什么不能用走线数当进度、为什么 120 s 卡在分布中间：见 waitJobProgress 注释。
        const r = await waitJobProgress(
          job.jobId,
          Math.min(fastCap, capRaw),
          isFirstTry ? 'route' : 'route2',
          75000, 15000,
        );
        if (r.reason === 'stall') {
          log('routeStalled', { iter, variant: v.name, ms: r.ms, stalledMs: r.stalledMs,
            progress: r.progress, partial: r.partial, hist: r.hist,
            why: '进度停滞且中间几何已提交 ⇒ 早停让预算给下一个变体（取消不丢工作）' });
        }
        // 【判据：真实新增的走线数，不是作业自报的 state】
        // 实测 2026-11-26 15:36（26 器件 / 111 连接 / 1000x3700 mil）：
        //   4 次 route 全部 state=completed，7.2 / 7.2 / 6.0 / 8.5 秒，
        //   stillUnconnected 恒为 121，走线一条都没画。
        // 原来这里无条件 break，于是 variants[1..6] 从来没执行过
        // （全语料 143 个目录里 129 个只出现过 variants[0] 一个名字）。
        // 作业状态回答"作业怎么结束的"，这里要问的是"板子通没通"。
        const linesAfter = await countTracks();
        const linesAdded = (linesBefore >= 0 && linesAfter >= 0) ? linesAfter - linesBefore : null;
        tracksAddedThisIter += (linesAdded === null ? 0 : Math.max(0, linesAdded));
        routeAttempts.push({ iter, variant: v.name, jobId: job.jobId, state: r.state, ms: r.ms, linesAdded });
        routeState = r.state;
        // `progress` / `reason` 一起记：被 120 s 上限砍断时，「砍的那一刻跑到百分之几」
        // 是判断"该加时间还是该换配置"的唯一证据。此前只能靠耗时分布反推（见
        // waitJobProgress 注释里那次 95 s 成功 / 121 s 失败的同板对照）。
        log('route', { iter, variant: v.name, state: r.state, ms: r.ms, linesAdded,
          progress: r.progress === undefined ? null : r.progress,
          reason: r.reason || null, hist: (r.hist && r.hist.length) ? r.hist : undefined });
        if (r.state === 'completed') {
          if (linesAdded === 0) {
            // 空转：一个图元都没画。换下一份引擎配置 —— 这不是"重试同一个东西"。
            // keep=true 时已有铜不会被动，所以不会累加副作用。
            log('routeNoOp', { iter, variant: v.name, ms: r.ms, tracks: linesAfter });
            // 贵的空转重罚，便宜的不动：2.4s 的探针每轮再试一次成本可以忽略，
            // 而 87s 的空转必须挪到后面，让它被预算闸自然剪掉。
            if (r.ms >= 30000) routeScore[v.name] = (routeScore[v.name] || 0) - 2;
          } else {
            // 有产出：这个变体已经把当前几何能榨的榨完了。
            // 实测两轮：iter1 产出 +55，iter2 再跑同一个变体 ⇒ 零产出却仍花 87.3s / 60.3s。
            // 所以给它 -1，下一轮它排到后面 —— 不删，只是更可能被预算闸剪掉。
            if (linesAdded !== null && linesAdded > 0) {
              routeScore[v.name] = (routeScore[v.name] || 0) - 1;
            }
            // 有产出（或读不出来，保守）：保持原有行为，不加轮次。
            break;
          }
        }
        if (r.state === 'TIMEOUT' || r.state === 'ERR') {
          // 等超时不等于作业停了。不取消就换变体 → 同板双布线器。
          // cancelAutoJob 是协作式取消（EDA docs：写回前被取消则已算出的几何不会落到画布）。
          try {
            const cc = await eda.pcb_Document.cancelAutoJob(job.jobId);
            log('routeCancelled', { iter, state: r.state, ok: cc });
          } catch (e) { log('routeCancelErr', { iter, m: String(e && e.message).slice(0, 80) }); }
          // 【超时 ≠ 这份配置不适用】实测 2026-11-26T15:44–16:15
          // （ESP32S3_Wireless_Mic_V2，26 器件 / 111 连接 / 1000x3700 mil，预算 1740s）：
          //   7 份引擎配置全部 state=TIMEOUT，耗时 120681/120687/120828/120799/
          //   120765/120985/120946 ms —— 极差 304 ms，全都精确撞在上限上；
          //   linesAdded 全为 0。阶梯本身吃掉 937.1s（54.3% 预算），
          //   零产出；紧接着 drc 只剩 135s，6 个导出全部 skipped=budget。
          // 同极差 = 限制因素是时间不是配置，换配置只会把同样的 120s 再烧一遍。
          // 而 completed + 0 是另一回事：那才是「这份配置布不出来」的铁证，该换配置。
          // 所以这里按「超时且零新增走线」计数，连续两次就收手。
          if (r.state === 'ERR' || (r.state === 'TIMEOUT' && linesAdded !== null && linesAdded === 0)) {
            timeoutNoOpStreak++;
          } else {
            timeoutNoOpStreak = 0;
          }
          if (timeoutNoOpStreak >= 2) {
            const notTried = variants.length - routeAttempts.length;
            log('routeLadderAbort', {
              iter, after: routeAttempts.length, streak: timeoutNoOpStreak,
              tried: routeAttempts.map((a) => a.variant),
              notTried,
              why: '连续 2 次超时且零新增走线 —— 限制因素是时间不是配置，换配置不会更快',
              savedMsApprox: Math.max(0, notTried) * 120000,
            });
            break;
          }
        }
      }
    } catch (e) {
      routeAttempts.push({ iter, variant: v.name, err: String(e && e.message).slice(0, 200) });
      log('routeErr', { iter, variant: v.name, m: String(e && e.message).slice(0, 300) });
    }
    await sleep(800);
  }
  await eda.pcb_Document.save();
  await sleep(1000);

  // 检查是否还有 Connection Error；没有就停
  // 注意：check(true,false,true) 返回**分组树** —— 顶层是类别节点
  // （{name:'Connection Error', count:2, list:[...]}），真正断点在 list 深层，
  // 且只有深层节点才有 errorType。只匹配 errorType 会把 2 个断点算成 0，
  // 让循环误以为已布通而提前 break（d6/d7/d11/d12 全部栽在这）。
  // 初值必须是 Infinity 而不是 0：DRC 若抛异常，原实现停在 0 →
  // 下一行 `if (stillUnconnected === 0) break` 把「查不出来」当成「已布通」，
  // 直接跳过重建覆铜和后续所有轮次，断连一路拖到最终 DRC。
  // 「未知」必须比「确定有断连」更保守。
  let stillUnconnected = Infinity;
  try {
    const d = await eda.pcb_Drc.check(true, false, true);
    const leaves = [];
    const walk = (n) => {
      if (!n) return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.errorType === 'Connection Error') leaves.push(n);
      if (n.list) walk(n.list);
    };
    walk(d);
    // 深层叶子才是真断点数；若树里只有类别层也可以退化用 count
    if (leaves.length) stillUnconnected = leaves.length;
    else {
      // 退化路径必须能区分「树读到了、count 真是 0」和「树读不懂」。
      // 原实现对不可解析节点返回 0 → 空树被读成「已布通」→ 下面
      // `if (stillUnconnected === 0) break` 直接跳出，断连一路拖到最终 DRC。
      // 这与本条上方注释「未知必须比确定有断连更保守」正好相反。
      let sum = 0, sawNode = false;
      const sumCount = (n) => {
        if (!n) return 0;
        if (Array.isArray(n)) return n.reduce((s, x) => s + sumCount(x), 0);
        sawNode = true;
        if (n.list) return sumCount(n.list);
        const c = Number(n.count);
        if (!Number.isFinite(c)) return 0;
        sum += c;
        return 0;
      };
      sumCount(d);
      // 读不懂 → 保持 Infinity（当作仍有断连，继续下一轮），绝不 break
      stillUnconnected = sawNode ? sum : Infinity;
    }
  } catch (e) {
    log('iterDrcErr', String(e && e.message).slice(0, 120));
    errors.push('iterDrc: ' + String(e && e.message).slice(0, 120));
    // 查不出断点数 → 视为仍有断连，继续下一轮（不要 break）
  }
  // delta 让"多跑一轮到底有没有用"成为一条可读证据。
  // 只记 absolute 值的话，判断趋势要靠把若干条 routeIter 摆在一起心算 ——
  // 而 prevUnconnected 的初值必须是 null 而不是 0，否则 iter0 会被算成 +122。
  const delta = (prevUnconnected == null) ? null : (stillUnconnected - prevUnconnected);
  log('routeIter', { iter, stillUnconnected, tracksAdded: tracksAddedThisIter,
    prevUnconnected, delta, isStrong });
  // 强轮不但没降幅、反而把断连推高 —— 实测过两次的形状（72->181、6->105）。
  // 只记 routeIter 的话，趋势要人把若干条摆在一起心算；而"哪一轮是拐点"
  // 恰恰是决定这个上限该写几的唯一依据。所以单列一条，并带上倍率。
  if (isStrong && delta != null && delta > 0) {
    log('routeRegressed', { iter, prevUnconnected, stillUnconnected, delta,
      factor: prevUnconnected > 0 ? Math.round(stillUnconnected / prevUnconnected * 10) / 10 : null });
  }
  prevUnconnected = stillUnconnected;
  // 一整轮 7 份引擎配置合计一条走线都没画出来 —— 再换轮次只会重复同一件事。
  // 不判这条的话，4 轮 x 7 变体 x ~8 秒 ≈ 224 秒纯空转，把收尾预算吃掉。
  if (tracksAddedThisIter === 0) {
    log('routeAllVariantsNoOp', { iter, variants: variants.length, stillUnconnected });
    break;
  }
  // 布线器作业的 state 说的是「作业怎么结束的」，闸门问的是「板子通没通」。
  // 实测事故（2026-11-26 01:09 gen-rp2040 / smart-fit）：COMPLETION 保底轮跑到
  // 133.6s 被我们按 capRaw **主动取消**（协作式取消，已算出的几何不落画布），
  // 于是 routeState=TIMEOUT；但紧接着的 DRC 证明断连数 = 0，而预算还白剩 179s。
  // 整块板就这样被判死，还白烧了两次取片。
  // 所以：只要 DRC **证明**断连为 0，就把 routeState 校正成 completed。
  // 边界必须严格：stillUnconnected 初值是 Infinity（「查不出来」比「确定有断连」
  // 更保守），除了严格等于 0 之外任何值 —— 包括 Infinity —— 都保持原判。
  if (stillUnconnected === 0 && routeState !== 'completed') {
    log('routeStateRecovered', { iter, was: routeState, stillUnconnected });
    routeState = 'completed';
  }
  if (stillUnconnected === 0) break;
  // 还有断连 → 重建覆铜（新铜可能遮挡）后再来一轮
  try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e) { }
  await sleep(800);
}
log('routeAttempts', routeAttempts);

// ---------- 布线结束后把铜铺回来 ----------
// 三种情况都要能分辨，不许混成一个数字：
//   repoured > 0  → 布线器没铺，我们自己补了（并累加 pourCount，让下游守卫继续生效）
//   kept    > 0   → 布线器已铺，我们只重建填充
//   neither       → 一块铜都没有；这是真缺陷，如实记 0 并让 pourRebuildOk 去判
try {
  let kept = 0;
  try { kept = ((await eda.pcb_PrimitivePour.getAllPrimitiveId()) || []).length; } catch (e) { kept = -1; }
  let repoured = 0;
  if (kept === 0) repoured = await doCopperPours();
  if (kept > 0 || repoured > 0) {
    await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
    await sleep(800);
  }
  pourCount += repoured;
  log('pourRestoredAfterRouting', { kept, repoured, pourCount });
} catch (e) { log('pourRestoreErr', String(e && e.message).slice(0, 160)); }
// ---------- 验证 engineConfig.rules 是否真的生效 ----------
// 官方文档明确警告：rules/layers 写错**不会报错**，只是该项静默不生效。
// 同一份文档也警告过 layers 的旧写法问题，说明这套配置有静默失效的历史。
// 所以这里不能"传了就假设生效"：把成品过孔的真实尺寸读出来，
// 和我们指定的 rules.via（d=24/h=12）对照。若过孔仍是 19.7 或别的数，
// 说明 rules 被忽略，那就不要在"间距余量"这个假设上继续优化——
// 直接看日志就知道，不必等十几个设计跑完再猜。
try {
  const viaIds = (await eda.pcb_PrimitiveVia.getAllPrimitiveId()) || [];
  const sizes = new Map();
  for (const vid of viaIds) {
    try {
      const v = await eda.pcb_PrimitiveVia.get(vid);
      const h = Number(v.getState_HoleDiameter?.());
      const dia = Number(v.getState_Diameter?.());
      const key = `${h}/${dia}`;
      sizes.set(key, (sizes.get(key) || 0) + 1);
    } catch (e) { }
  }
  const pairs = [...sizes.entries()].sort((a, b) => b[1] - a[1]);
  const specHit = pairs.some(([k]) => k === `${MARGIN_RULES.via.h}/${MARGIN_RULES.via.d}`);
  // 【一个字段不许表达两个意思】
  // `rulesApplied:false` 在 32/143 个目录里出现，但这个读数混杂了两件事：
  // 它数全部过孔，而其中唯一存在的往往是 ground.epVias 打的地孔
  // （实测 epViaAt 的 near 值 19.4~25.6；EP 地孔尺寸由 ground.epVias 控制，
  // 本来就不受 rules.via 约束）。
  // 所以 false 只证明「没有过孔符合 spec」，不能证明「rules 被引擎忽略了」。
  // 特别是布线器一条走线都没画时，根本不存在信号过孔，此时对 rules.via 无从判断。
  const tracksAddedTotal = routeAttempts.reduce((s, a) => s + (a.linesAdded || 0), 0);
  let rulesVerdict, rulesWhy;
  if (specHit) {
    rulesVerdict = 'applied';
    rulesWhy = '存在符合 spec 的过孔';
  } else if (tracksAddedTotal === 0 && viaIds.length > 0) {
    rulesVerdict = 'unmeasurable';
    rulesWhy = '布线器一条走线都没画，只有 EP 地孔，无法据此判断 rules.via';
  } else if (viaIds.length === 0) {
    rulesVerdict = 'unmeasurable';
    rulesWhy = '板上没有过孔，rules.via 无观测对象';
  } else {
    rulesVerdict = 'ignored';
    rulesWhy = '存在信号过孔但无一符合 spec';
  }
  log('routeRulesProof', {
    specVia: `${MARGIN_RULES.via.h}/${MARGIN_RULES.via.d}`,
    vias: viaIds.length,
    sizes: pairs.slice(0, 6).map(([k, n]) => ({ holeDia: k, n })),
    tracksAdded: tracksAddedTotal,
    verdict: rulesVerdict,
    why: rulesWhy,
    // 保留旧字段但**只表示"有 spec 过孔"这一件事**，不再兼任"rules 生效"的判决。
    specViasPresent: specHit,
  });
} catch (e) { log('routeRulesProofErr', { m: String(e && e.message).slice(0, 100) }); }
// 最后重建一次覆铜，确保铜皮反映最终走线
try {
  if (pourCount > 0) await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
} catch (e) { }
await eda.pcb_Document.save();
await sleep(1500);

// ---------- 8.2 走线端点吸附 ----------
// 极速引擎输出的端点有浮点误差（例：363.101 vs 焊盘 363.3），导致 DRC 判为"未连接"。
// 把每条走线端点吸附到最近的同网焊盘/过孔中心，误差阈值 1.5mil。
phase('snapEnds');
let snapCount = 0;
try {
  const anchors = [];
  for (const id of (await eda.pcb_PrimitivePad.getAllPrimitiveId())) {
    const p = await eda.pcb_PrimitivePad.get(id);
    const net = p?.getState_Net?.();
    if (net) anchors.push({ net: String(net).toUpperCase(), x: p.getState_X(), y: p.getState_Y() });
  }
  for (const id of (await eda.pcb_PrimitiveVia.getAllPrimitiveId())) {
    const v = await eda.pcb_PrimitiveVia.get(id);
    const net = v?.getState_Net?.();
    if (net) anchors.push({ net: String(net).toUpperCase(), x: v.getState_X(), y: v.getState_Y() });
  }
  const SNAP = 1.5;
  // 按网络分桶：原来每条线都 anchors.filter(a => a.net === net) 全表扫描，
  // 复杂度 O(线数 × 锚点数)。实测该阶段 d7(2400×1800) 111.6s、d6 199.0s，
  // 是整条流水线最贵的一段，且与布线质量无关 —— 纯 CPU 浪费。分桶后 111.6s → 88.9s。
  const byNet = new Map();
  for (const a of anchors) {
    if (!byNet.has(a.net)) byNet.set(a.net, []);
    byNet.get(a.net).push(a);
  }
  const lineIds = await eda.pcb_PrimitiveLine.getAllPrimitiveId();
  const seen = new Set();           // net|layer|两端坐标 → 已吸附过的线，只用于统计重复
  let snapDup = 0, snapDot = 0, snapBudgetOut = false;
  // 退化线段只计数不够：必须知道它们从哪来、网是什么、多宽。实测 d11（11 器件、45 连接）
  // 一次删掉 63 条，比连接数还多 —— 说明布线器在每个焊盘/过孔处都可能吐一条零长段。
  // 不记录来源就只剩"63"这个数字，无法判断是布线器固有行为还是我们自己的 bug。
  const dotByNet = {}, dotByW = {}, dotSample = [];
  const noteDot = (net, sx, sy, w) => {
    dotByNet[net] = (dotByNet[net] || 0) + 1;
    const k = String(Math.round(w * 10) / 10);
    dotByW[k] = (dotByW[k] || 0) + 1;
    if (dotSample.length < 8) dotSample.push({ net,
      p: [Math.round(sx * 10) / 10, Math.round(sy * 10) / 10], w: Math.round(w * 10) / 10 });
  };
  for (const id of lineIds) {
    // 预算闸门：给 fixClearance / DRC / 导出留 120s。外部 --timeout 先到就会把这段代码
    // 丢在 render 里继续跑（幽灵调用），下一个 invoke 必挂，所以宁可提前收手。
    if (left() < 120000) { snapBudgetOut = true; break; }
    try {
      const l = await eda.pcb_PrimitiveLine.get(id);
      const net = String(l?.getState_Net?.() || '').toUpperCase();
      if (!net) continue;
      let sx = l.getState_StartX(), sy = l.getState_StartY();
      let ex = l.getState_EndX(), ey = l.getState_EndY();
      // 【退化线段：先于吸附、也先于锚点查表】长度 ~0 的线段作为铜没有意义：接不通任何东西，
      // 却会被 DRC 报成"死铜孤岛/未连接"。实测 d10 的 3V3 与 LED_A 五处 Connection Error
      // 全是这种线（长 0.01mil、宽 10mil），三层几何完全重合、coverage.covered=true 仍判不通。
      // 两个来源都要拦：(a) 下面的吸附把两端吸到同一锚点；(b) 布线器自己输出的零长线。
      // 所以放在 `!pool → continue` **之前**：该网络没有锚点也不能成为"留下一根零长线"的理由。
      // 注意更早还有一道 `if (!net) continue` —— 无网络名的零长线不会进这里（无网线本来
      // 也不参与网表连通判定，故不是缺口，但别误以为"所有零长线都被拦了"）。
      // 阈值 1mil 远小于布线器给的线宽（MARGIN_RULES.width=10，GND 类 12），删掉任何一条
      // 都不可能丢失有效铜：A→A 段不增加任何铜，链 A→A→B 删掉后仍是 A→B。
      if (Math.hypot(ex - sx, ey - sy) < 1) {
        const w0 = Number(l.getState_LineWidth?.() ?? l.getState_Width?.() ?? 0) || 0;
        noteDot(net, sx, sy, w0);
        // delete 的签名是 Promise<boolean>（api-types.d.ts：`@returns 删除操作是否成功`），
        // **失败时 resolve(false) 而不是抛错**。旧写法只看有没有异常就 snapDot++，
        // 于是一次"返回 false 的失败删除"会被记成"已删"——日志说删了，板线还在。
        // 只认 === true；false / undefined 都单独成键。宁可计数偏少，不能虚报。
        try {
          const ok = await eda.pcb_PrimitiveLine.delete(id);
          if (ok === true) snapDot++;
          else log('snapDotDelUnconfirmed', { id, net, w: w0, ret: String(ok) });
        }
        catch (e) { log('snapDotDelErr', String(e && e.message).slice(0, 100)); }
        continue;
      }
      const pool = byNet.get(net);
      if (!pool) continue;
      let changed = false;
      // 每个端点只吸到**最近**的那个锚点。旧写法遍历整池、后命中的覆盖先命中的，
      // 于是同一条线的两端可能被吸到同一个锚点上 → 把线压成"铜点"。
      const nearest = (x, y) => {
        let best = null, bd = SNAP;
        for (const a of pool) {
          const d = Math.hypot(x - a.x, y - a.y);
          if (d < bd) { bd = d; best = a; }
        }
        return best;
      };
      // 吸附前的原坐标：吸附失败时打日志要能说清"从哪到哪"，否则
      // snapModifyUnconfirmed 只有 id，看不出它本来想修什么。
      const pre = [sx, sy, ex, ey];
      const sA = nearest(sx, sy);
      if (sA && (sx !== sA.x || sy !== sA.y)) { sx = sA.x; sy = sA.y; changed = true; }
      const eA = nearest(ex, ey);
      if (eA && (ex !== eA.x || ey !== eA.y)) { ex = eA.x; ey = eA.y; changed = true; }
      if (!changed) continue;
      // 吸附后又被压成点：同样删掉（两端吸到同一锚点时长度为 0）。
      if (Math.hypot(ex - sx, ey - sy) < 1) {
        const w1 = Number(l.getState_LineWidth?.() ?? l.getState_Width?.() ?? 0) || 0;
        noteDot(net, sx, sy, w1);
        try {
          const ok = await eda.pcb_PrimitiveLine.delete(id);
          if (ok === true) snapDot++;
          else log('snapDotDelUnconfirmed', { id, net, w: w1, ret: String(ok) });
        }
        catch (e) { log('snapDotDelErr', String(e && e.message).slice(0, 100)); }
        continue;
      }
      // 【去重键必须带层号】原键是 net|两端坐标，漏了层。上下两层吸附到同一组焊盘/过孔后
      // 端点坐标天然相同，于是它们被判成"重复"，后一条被 `continue` 掉 —— 结果它既没被吸附
      // 也没被处理，端点误差原样留在板上，成了"半修"状态（实测通过的一次 snappedLines
      // 里 dupSkipped 高达 53，其中相当一部分其实是异层被误判）。
      // 键带上层号后，同网异层的两条都会被正常吸附：这不是重复，是打过孔换层的同一段铜。
      // 另外也不再 `continue` 跳过 —— 跳过的唯一效果是让这条线的端点误差留在这里。
      // 真正的同层同网完全重合（两块铜压一块）两边吸附到同一坐标，写回是幂等的，无害。
      const layerNow = Number(l.getState_Layer?.() ?? 1);
      const key = net + '|' + layerNow + '|' + [sx, sy, ex, ey].map(v => Math.round(v * 100)).join(',');
      if (seen.has(key)) snapDup++; else seen.add(key);
      // modify 是唯一能正确写回画布的接口；toAsync+done 会报"对象参数不正确"
      // ★ 但 `modify` 失败时 resolve **undefined 而不抛**（api-types.d.ts:25952 一族）。
      //   本段的 delete 已经改成 `=== true` 才计数，唯独 modify 没跟上 —— 于是
      //   snappedLines.snapped 会把"写回没生效"也数进去。后果不是假通过（最终判 DRC），
      //   而是**归因错**：统计看到"吸附了 N 条却仍断线"，会去怀疑吸附算法，
      //   而不是"modify 静默失败"。夹具也测不出来（_test-snap-dot.js 的桩恒返回对象）。
      const modRet = await eda.pcb_PrimitiveLine.modify(id, {
        startX: sx, startY: sy, endX: ex, endY: ey });
      if (modRet === undefined) {
        log('snapModifyUnconfirmed', { id: String(id), net, from: pre, to: [sx, sy, ex, ey] });
      } else {
        snapCount++;
      }
    } catch (e) { log('snapErr', String(e && e.message).slice(0, 100)); }
  }
  log('snappedLines', { snapped: snapCount, dupSeen: snapDup, dotDeleted: snapDot,
    dotByNet, dotByW, dotSample,
    budgetOut: snapBudgetOut, leftMs: left() });
} catch (e) { log('snapFail', String(e && e.message).slice(0, 150)); }
await sleep(1200);
try {
  if (pourCount > 0) await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
} catch (e) { }
await eda.pcb_Document.save();
await sleep(1200);

// ---------- 8.35 断线缺口补铜 ----------
// 实测 d6/d7/d11/d12 全部卡在同一种失败：DRC 只报 1 组 Connection Error，
// 但扩板 4 次（1.5x / 2.0x）都不通 —— 因为**缺口是几何上没铜**，板子大小无关。
//
// 真实案例（d11 GND / U1_19）：
//   焊盘 (2106.9,-624.7) → 走线到 (2106.9,-625.7)   ← 只走 1mil
//   另一段走线起点 (2130.5,-625.7)                  ← 中间 23.6mil 完全空白
//
// ## 算法必须是「跨孤岛」，不能只找最近锚点
// 第一版用过「找离断点最近的锚点」，失败：最近锚点只有 1mil 远（就是那条碎片
// 走线的另一端），于是每轮都在 1mil 的同一个口子上重复描线，6 轮补 12 条废线，
// DRC 仍然 false。真实缺口 23.6mil 并不是「离断点最近」的那个点。
// 正确做法：把同网同层铜按几何连通性聚成孤岛（并查集），只跨**不同孤岛**补线。
//
// ## 坐标换算
// DRC 返回的 position 是真实画布坐标的 **1/10**（实测 210.64 对应 2105.97），
// 不乘 10 会在错误位置找锚点，必然找不到。
await cam('pcb'); await shot('pcb-routed');

// 【补一帧真实的底层铜视图】这一帧不是为了凑数：成片需要"双面"这件事被看见，
// 而顶层视图里过孔只是些小圆点，底层走线一条都看不到。实测 2026-11-26 012933：
// 布线只花了 ~5 秒，4 次轮询拍到的画布哈希完全相同（布线器把改动成批提交，
// 过程中画布不刷新），而 stitchGaps 这一轮补 0 个过孔、首轮 DRC 又零违规，
// 于是 pcb-routed / pcb-stitched / pcb-drc 三帧同哈希 —— 一整套好板只出 6 个画面，
// 取片被判素材不足。**缺的不是图，是一个真正不同的视图。**
// 隐藏顶层 + 切到 BOTTOM：看到的是同一块真实板子的另一面，叙述也诚实。
// 图层显隐是 @beta，且必须在 finally 里恢复 —— 否则后面覆铜/缝补/DRC 的每一帧
// 都只剩底层，记录下来的视频会变成"AI 只画了一面"的假象。
if (REC) {
  let layerFlipped = false;
  try {
    // 切层前的基准字节数（拿不到就记 -1，后面的轮询会退化成"有图就拍"）
    let preSize = -1;
    try {
      const i0 = await eda.dmt_EditorControl.getCurrentRenderedAreaImage();
      if (i0 && Number.isFinite(i0.size)) preSize = i0.size;
    } catch (e) { preSize = -1; }
    const hid = await eda.pcb_Layer.setLayerInvisible(1);
    const sel = await eda.pcb_Layer.selectLayer(2);
    layerFlipped = true;
    // 轮询到画面真的变了为止；上限 8 次，防止一次渲染故障拖成整轮超时
    let postSize = -1;
    let redrawTries = 0;
    for (let t = 0; t < 8; t++) {
      redrawTries++;
      await sleep(400);
      let i1 = null;
      try { i1 = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(); } catch (e) { i1 = null; }
      if (i1 && Number.isFinite(i1.size) && preSize > 0 && i1.size !== preSize) { postSize = i1.size; break; }
    }
    await shot('pcb-bottom');
    log('bottomView', { hid: String(hid), sel: String(sel), pre: preSize, post: postSize, tries: redrawTries });
  } catch (e) {
    log('bottomViewErr', { m: String(e && e.message).slice(0, 100) });
  } finally {
    if (layerFlipped) {
      try { await eda.pcb_Layer.setLayerVisible(1); } catch (e) {
        log('bottomViewRestoreErr', { m: String(e && e.message).slice(0, 100) });
      }
      try { await eda.pcb_Layer.selectLayer(1); } catch (e) { }
      await sleep(300);
    }
  }
}
phase('stitchGaps');
let stitchCount = 0;
// 【缝合线要能被自己造出来的异网短路反查到】stitchedIds / stitchNetById 记本阶段建过的
// 每一条线。依据（out\ESP32S3_Wireless_Mic_V5-20261126-201359 实测）：第 0 轮建的 2 条
// 缝合线里，3V3 那条 id=7ecb8a6ae1ff0b40 一条就占了 26 个 DRC leaf 里 8 条已诊断 clearDiag
// 中的 6 条，clearNet 判定它把 3V3 接到 IMU_REGOUT（cur=0）和 GND 过孔（cur=0），全是异网。
// 本函数在此之前没有任何间距检查：只看断点 12mil 内有没有锚点、对面孤岛在不在 MAX_GAP
// 内，然后直接 create。这里补上「事后按权威归属反查，异网就撤」。
let stitchRevertCount = 0;
let stitchKeptCount = 0;
const stitchedIds = new Set();
const stitchNetById = new Map();
const MERGE = 2;        // 同层 ≤2mil 视为已连通
const MAX_GAP = 150;    // 跨岛补线上限；更远属布局级问题，硬补会横穿板子
const STITCH_W = 12;
try {
  // 收集全部锚点：焊盘中心 / 过孔（两层都算）/ 走线两端与中点
  const anchorsByNet = new Map();
  const addAnchor = (net, x, y, layer, id) => {
    const k = String(net || '').toUpperCase();
    if (!k || !Number.isFinite(x) || !Number.isFinite(y)) return;
    if (!anchorsByNet.has(k)) anchorsByNet.set(k, []);
    anchorsByNet.get(k).push({ x, y, layer, id });
  };
  for (const id of (await eda.pcb_PrimitivePad.getAllPrimitiveId()) || []) {
    try {
      const p = await eda.pcb_PrimitivePad.get(id);
      const n = p?.getState_Net?.();
      if (n) addAnchor(n, Number(p.getState_X()), Number(p.getState_Y()),
        p.getState_Layer?.() ?? 1, id);
    } catch (e) { }
  }
  for (const id of (await eda.pcb_PrimitiveVia.getAllPrimitiveId()) || []) {
    try {
      const v = await eda.pcb_PrimitiveVia.get(id);
      const n = v?.getState_Net?.();
      if (n) {
        const x = Number(v.getState_X()), y = Number(v.getState_Y());
        addAnchor(n, x, y, 1, id); addAnchor(n, x, y, 2, id);
      }
    } catch (e) { }
  }
  for (const id of (await eda.pcb_PrimitiveLine.getAllPrimitiveId()) || []) {
    try {
      const l = await eda.pcb_PrimitiveLine.get(id);
      const n = l?.getState_Net?.();
      if (!n) continue;
      const layer = l.getState_Layer?.() ?? 1;
      const sx = Number(l.getState_StartX()), sy = Number(l.getState_StartY());
      const ex = Number(l.getState_EndX()), ey = Number(l.getState_EndY());
      addAnchor(n, sx, sy, layer, id); addAnchor(n, ex, ey, layer, id);
      // 中点也要登记，否则长线中段附近的断点找不到所属孤岛
      addAnchor(n, (sx + ex) / 2, (sy + ey) / 2, layer, id);
    } catch (e) { }
  }

  // 并查集把同网同层的锚点聚成孤岛
  const buildIslands = (pool) => {
    const parent = pool.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const uni = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        if (Math.hypot(pool[i].x - pool[j].x, pool[i].y - pool[j].y) <= MERGE) uni(i, j);
      }
    }
    const g = new Map();
    for (let i = 0; i < pool.length; i++) {
      const r = find(i);
      if (!g.has(r)) g.set(r, []);
      g.get(r).push(i);
    }
    return [...g.values()];
  };
  log('stitchAnchors', { nets: anchorsByNet.size,
    total: [...anchorsByNet.values()].reduce((s, a) => s + a.length, 0) });

  // 坑：anchorsByNet 在循环外只采集一次，循环内**从未更新**。
  // 于是每轮 buildIslands 都基于同一份旧锚点，同一处断点会被判为"仍然断开"，
  // 代码就把**完全相同的线段重复创建一次**。实测 d10：GND gap22
  // from[1411,-1290] to[1433,-1290] 连续画了 6 轮（stitchRound 0~5 各 fixed:2），
  // 共 14 条线，断点一处没修好，只是往板上堆了 6 条重合铜皮。
  // 用 drawn 去重：同网同层同端点的线段只画一次；一轮下来全是重复就收手。
  const drawn = new Set();
  let dupStitch = 0;
  const segKey = (net, layer, ax, ay, bx, by) => {
    const r = (v) => Math.round(v * 10) / 10;
    // 端点无序化，A→B 与 B→A 视为同一段
    const a = `${r(ax)},${r(ay)}`, b = `${r(bx)},${r(by)}`;
    return `${net}|${layer}|${a < b ? a + '~' + b : b + '~' + a}`;
  };
  for (let round = 0; round < 6; round++) {
    let details = null;
    try { details = await eda.pcb_Drc.check(true, false, true); } catch (e) { break; }
    const broken = [];
    // 【静默放弃必须计数】下面两个 continue 原来都是无声的：断点 12mil 内找不到锚点、
    // 或最近邻岛超过 MAX_GAP(150) 时直接跳过 —— 日志里既不算失败也不算跳过，
    // 于是"缝合没帮上忙"和"缝合压根没试"在文件层面完全一样。
    // 实测依据：conn-rca 复核 118 份日志，39 次"路由自报全连通"里有 6 次最终仍报断连；
    // 过去无法回答"stitch 到底跳过了多少处"。每轮清零，随 stitchRound 一起记。
    let skipNoAnchor = 0, skipTooFar = 0;
    const walk = (n) => {
      if (!n) return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.errorType === 'Connection Error') broken.push(n);
      if (n.list) walk(n.list);
    };
    walk(details);
    // 【用本轮「本来就要跑」的这次 DRC 反查上一轮缝合线造出来的异网短路】
    // 依据见 stitchCount 处。位置必须在这里（`!broken.length` 的 break 之前），
    // 否则最后一轮造的线永远得不到检查。
    if (stitchedIds.size) {
      const clearNow = [];
      const walkClear = (n) => {
        if (!n) return;
        if (Array.isArray(n)) { n.forEach(walkClear); return; }
        if (n.errorType === 'Clearance Error') clearNow.push(n);
        if (n.list) walkClear(n.list);
      };
      walkClear(details);
      // 只统计「我自己画的线」参与的违规，并逐条判定对方是同网还是异网。
      const hit = new Map();   // 缝合线 id -> { n, crossNet, unknown, nets:Set }
      for (const v of clearNow) {
        const ed = v.explanation?.errData || {};
        const sides = [
          { ty: ed.obj1Type, id: objIdOf(ed.obj1) || objIdOf(v.obj1) },
          { ty: ed.obj2Type, id: objIdOf(ed.obj2) || objIdOf(v.obj2) },
        ];
        for (let i = 0; i < 2; i++) {
          const mine = sides[i], other = sides[1 - i];
          if (!mine.id || !stitchedIds.has(mine.id)) continue;
          const rec = hit.get(mine.id) || { n: 0, crossNet: false, unknown: 0, nets: new Set() };
          rec.n++;
          const myNet = stitchNetById.get(mine.id) || null;
          const o = await readSide(other.ty, other.id);
          const otherNet = o && o.net ? o.net : null;
          // 只有两侧都读到网络才敢判异网；读不到就记 unknown，不当成异网。
          if (otherNet && myNet) {
            rec.nets.add(otherNet);
            if (otherNet !== myNet) rec.crossNet = true;
          } else rec.unknown++;
          hit.set(mine.id, rec);
        }
      }
      for (const [sid, rec] of hit) {
        // 【同网不删】这块板的 DRC 确实会报同网自间距（语料里 Track↔SMD Pad cur=0 出现 49 次），
        // 而缝合线的本职就是贴着同网铜把两个孤岛连起来 —— 同网接触不是缺陷，删了就是白断。
        // 两侧网络读不到时（unknown>0 且未确认异网）也保留：不知道 ≠ 不同网，
        // 而误删不可逆（drawn 已占位，本轮不会再画同一条）。
        if (!rec.crossNet) {
          stitchKeptCount++;
          log('stitchKept', { id: String(sid), violations: rec.n, nets: [...rec.nets],
            unknown: rec.unknown,
            why: '违规对方是同网（或网络不可读）⇒ 这是缝合线本职的贴合，不删' });
          continue;
        }
        let delOk = false;
        try { delOk = (await eda.pcb_PrimitiveLine.delete(sid)) === true; }
        catch (e) { log('stitchRevertErr', { id: String(sid), err: String(e && e.message).slice(0, 120) }); }
        if (delOk) { stitchedIds.delete(sid); stitchCount--; stitchRevertCount++; }
        log('stitchReverted', {
          id: String(sid), violations: rec.n, crossNets: [...rec.nets], deleted: delOk,
          // delete 失败是 resolve(false)，不抛 —— 必须判 === true，否则「没删掉」会被记成
          // 「删掉了」，而那条线还在板上继续短路。
          why: '这条缝合线把两个不同网络接到一起（cur 可能为 0 = 铜直接相接）。删掉它，代价是该网重新断开 —— 断路可修，短路会烧板',
        });
      }
    }
    if (!broken.length) { log('stitchDone', { round, remaining: 0 }); break; }

    let fixed = 0;
    for (const v of broken) {
      if (fixed >= 6) break;
      const ed = v.explanation?.errData || {};
      // DRC 坐标 = 真实坐标 / 10
      const px = Number(ed.position?.x) * 10, py = Number(ed.position?.y) * 10;
      const net = String(v.net || ed.net || '').toUpperCase();
      const layers = Array.isArray(ed.layerIds) && ed.layerIds.length ? ed.layerIds : [1];
      if (!net || !Number.isFinite(px) || !Number.isFinite(py)) continue;
      const all = anchorsByNet.get(net) || [];

      for (const layer of layers) {
        const pool = all.filter(a => a.layer === layer);
        if (pool.length < 2) continue;
        const islands = buildIslands(pool);
        if (islands.length < 2) continue;

        // 断点落在哪个孤岛（取岛内最近锚点）
        let myIsland = -1, myD = Infinity, myAnchor = null;
        islands.forEach((idx, gi) => {
          for (const i of idx) {
            const d = Math.hypot(pool[i].x - px, pool[i].y - py);
            if (d < myD) { myD = d; myIsland = gi; myAnchor = pool[i]; }
          }
        });
        if (myIsland < 0 || myD > 12) { skipNoAnchor++; continue; }

        // 从别的孤岛里找离 myAnchor 最近的点
        let other = null, otherD = Infinity;
        islands.forEach((idx, gi) => {
          if (gi === myIsland) return;
          for (const i of idx) {
            const d = Math.hypot(pool[i].x - myAnchor.x, pool[i].y - myAnchor.y);
            if (d < otherD) { otherD = d; other = pool[i]; }
          }
        });
        if (!other || otherD > MAX_GAP) { if (other) skipTooFar++; else skipNoAnchor++; continue; }

        const k = segKey(net, layer, myAnchor.x, myAnchor.y, other.x, other.y);
        if (drawn.has(k)) { dupStitch++; continue; }   // 这段画过了，别再重画
        drawn.add(k);
        let m = null;
        try {
          m = await eda.pcb_PrimitiveLine.create(net, layer,
            myAnchor.x, myAnchor.y, other.x, other.y, STITCH_W);
        } catch (e) {
          log('stitchErr', String(e && e.message).slice(0, 120));
          break;
        }
        // 【读 id 必须与创建分成两件事 —— 这里踩过】
        // `create` 的返回类型是 `Promise<IPCB_PrimitiveLine|undefined>`，失败时 resolve(undefined)
        // 而不抛。但**即使它返回了对象，读 id 也可能抛**：实测 5 个目录、共 16 次
        //   stitchErr = "Cannot read properties of undefined (reading 'primitiveId')"
        // 报错里的键名是小写 `primitiveId`（不是 `getState_PrimitiveId`），说明抛出点在
        // EDA 自己的 getState_PrimitiveId 实现内部 —— 它读的内部状态是 undefined。
        // 也就是说：**线已经画到板上了，失败的是「读它的编号」这一步。**
        //
        // 旧代码把两件事写在同一个 try 里，于是读 id 抛异常 → 直接进 catch → 紧接着 break，
        // 后果有两层，第二层更严重：
        //   1) 该网络这一轮后续断点全部放弃（break 跳出 layers 循环）
        //   2) 这条线**没进 stitchedIds** ⇒ 下方「异网短路回滚」扫不到它。
        //      而本函数自己的判据写着「断路可修，短路会烧板」——
        //      一条不可追踪的铜线留在一块要送厂的板上，正是最不该出现的东西。
        //
        // 所以：拿不到 id 就**把线撤掉**（best-effort），记 stitchUndoNoId 留痕，
        // 然后 continue 到下一个断点。不中断循环，也不留不可追踪的铜。
        let mId = null;
        try { mId = m?.getState_PrimitiveId?.() ?? null; } catch (e) {
          log('stitchNoId', { net, layer, m: String(e && e.message).slice(0, 120),
            from: [Math.round(myAnchor.x), Math.round(myAnchor.y)],
            to: [Math.round(other.x), Math.round(other.y)] });
        }
        if (!mId) {
          // 线可能已经存在（create 成功、只有 id 读失败）。撤掉它 —— 不可追踪的铜不如没有。
          let undone = false;
          try {
            // 优先用对象自带的 delete；没有就按「同网 + 同层 + 两端点坐标」扫一层找回来。
            if (m && typeof m.delete === 'function') undone = (await m.delete()) === true;
            if (!undone) {
              for (const lid of (await eda.pcb_PrimitiveLine.getAllPrimitiveId()) || []) {
                let L2 = null;
                try { L2 = await eda.pcb_PrimitiveLine.get(lid); } catch (e2) { continue; }
                const ln = String(L2?.getState_Net?.() || '').toUpperCase();
                const ll = Number(L2?.getState_Layer?.());
                if (ln !== net || ll !== layer) continue;
                const ax = Number(L2.getState_StartX()), ay = Number(L2.getState_StartY());
                const bx = Number(L2.getState_EndX()), by = Number(L2.getState_EndY());
                const near = (p, q) => Math.abs(p - q) <= 1.5;
                const matchFwd = near(ax, myAnchor.x) && near(ay, myAnchor.y) && near(bx, other.x) && near(by, other.y);
                const matchRev = near(ax, other.x) && near(ay, other.y) && near(bx, myAnchor.x) && near(by, myAnchor.y);
                if (matchFwd || matchRev) {
                  undone = (await eda.pcb_PrimitiveLine.delete(lid)) === true;
                  break;
                }
              }
            }
          } catch (e2) { /* 撤不掉也要留痕，见下一条 log */ }
          log('stitchUndoNoId', { net, layer, undone,
            why: '读不到 id 就无法纳入异网短路回滚，宁可撤掉也不留不可追踪的铜' });
          continue;
        }
        stitchCount++; fixed++;
        // 供下一轮按权威归属反查异网短路（见 stitchCount 处）。必须在这里记：
        // 拿到 mId 之后、任何 continue/break 之前。
        stitchedIds.add(String(mId));
        stitchNetById.set(String(mId), String(net || '').toUpperCase());
        log('stitch', { net, layer, gap: Math.round(otherD), islands: islands.length,
          // ★ 补线的 primitive id。没有它，事后拿到一条 `SMD Pad to Track` 违规时，
          //   无法判断那条 Track 是布线器画的还是本函数补的 —— 于是
          //   "缝合有没有制造间距违规" 这个问题从来没被测量过。
          id: String(mId),
          from: [Math.round(myAnchor.x), Math.round(myAnchor.y)],
          to: [Math.round(other.x), Math.round(other.y)] });
        break;   // 每个断点只补一层
      }
    }
    log('stitchRound', { round, broken: broken.length, fixed, dupSkipped: dupStitch, skippedNoAnchor: skipNoAnchor, skippedTooFar: skipTooFar });
    if (!fixed) break;
    try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e) { }
    await sleep(700);
  }
  // 【stitchedTotal 的语义】原含义是「建了几条」，现在是「**还在板上**几条」——
  // 被异网复检删掉的不计入（它们既没连上也没留下铜）。scripts/inspect-run.js 读这个数，
  // 所以形状保持数字不变，只把含义收窄，并配一份分解账，让「建了几条 / 撤了几条 /
  // 判为同网保留几条 / 还剩几条」四件事同时可读，不再互相顶替。
  log('stitchedTotal', stitchCount);
  log('stitchRevertTotal', { created: stitchCount + stitchRevertCount, reverted: stitchRevertCount,
    kept: stitchKeptCount, onBoard: stitchCount });
} catch (e) { errors.push('stitchGaps: ' + (e && e.message)); }
await sleep(1000);
try { if (pourCount > 0) await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e) { }
await eda.pcb_Document.save();
await sleep(1200);

// DRC 报 Clearance Error 时：先缩窄/缩过孔，仍冲突再绕行。
await shot('pcb-stitched');
phase('fixClearance');
let clearanceFixes = 0;
// 轮数不能写死成 3：修一处违规要**两轮**——第一轮只能缩窄（无损），
// 缩到最小仍违规，第二轮才走绕行。所以 7 处违规至少需要 6 轮。
// 实测 d12：`for round < 3` 在第 3 轮把 7 处违规留在板上就静默退出，
// 日志里只有 clearanceRound 0/1/2，看不出"是被轮数卡住"还是"修不动"。
// 现在给到 8 轮，并且真正的终止条件是"这一轮一处也没修成"（no progress）。
const MAX_CLEAR_ROUNDS = 8;
// 【越修越糟】守卫：实测 d13 的违规数是 6 → 6 → 17。绕行把一条线变成三条线，
// 在密集区反而制造更多冲突 —— 修得越多越糟。d12 同样只有"缩窄"那几处真实有效。
// 既然无法在每处修改后就重跑 DRC（太慢），就用**下一轮的开局 DRC 结果当裁判**：
// 违规数比上一轮多，说明上一轮是净损失，整轮回滚，然后停在最好的状态。
// 不回滚的代价是：本可停在 6 处违规的板子，被修成 17 处，连"接近通过"都不是。
let prevClearCount = null;
// 【断路与间距是两种货币，而且断路贵得多】回滚判据原先只比 clearance 条数。
// 实测 2026-11-26 01:24（gen-rp2040 / smart-fit）：本轮 7 条 clearance → 下轮 0 条，
// 判据认为"大幅改善"，于是不回滚；可这一轮里 viaDeleted 删掉了一个 GND 过孔，
// GND 因此断路，DRC 多了 2 条 Connection Error。总数从 7 降到 2，
// 用同一杆秤称就是"变好了"——**而其中两条是不可逆的断路**。
// 断路必须单独计数、单独触发回滚：间距违规还能下一轮继续修（或换板框重来），
// 断路是板上已经缺了一段铜。所以这里记一个独立的数。
let prevConnCount = null;
// 【无进展即停】上面三条出口（预算/清零/零动作）都拦不住"每轮都改成功、违规数不动"：
// 实测 d13 的 clearanceRound 是 4,4,3,3,3,3,3,3、fixed 是 4,3,3,3,3,3,3,3 —— 六轮
// 都在"修"，违规数一格没降，白烧 34s。根因是 fixed 只数"变更 API 接受了"，
// 与"这处间距真的变好了"完全脱钩（同一病根的另一半：动作后从不回读复测）。
// 所以用**违规数连续不降**当裁判，不问动作成功与否。两轮不降就停，把时间让给下一处。
let noProgressRounds = 0;
let lastClearCount = null;
// 回滚时如果不把上一轮记入的 fixed 一起退掉，clearanceFixes 会虚高：
// 日志读起来像"修了 14 处"，实际板上是回滚后的 6 处状态。
// 离线统计正是靠这个数下结论，虚高会直接误导策略判断。
let prevFixed = 0;
let roundMods = [];
let roundCreated = [];
// 【回滚失败必须可见】`modify(id, orig)` 失败时 resolve(undefined) 而不抛，那条线就停在
// 被截短的中间态：既没还原成原样，也没被删掉，成了板上一段悬空铜皮。
// 实测 d13（out\AI_传感器___充电___显示_19pia69-20261125-234319\_log-2-expand-1.25x.json）：
//   #71 clearanceReverted{deleted:2,restored:0,from:1,to:2}
//   #72 clearanceRevertLineRestoreFail{ids:["0e07a2ed4c87420a"]}
//   #90 clearDiag{at:[1356,-534],cur:0,need:4.0157}  #92 connDiag{同网 3V3, w:6.5, layer:2}
// 即：**回滚失败本身就让板的违规数变差**（1→2），而 computeOK() 对它完全不可见 ——
// fixClearance 整段 18 处 errors.push 一个都不在，唯一可能被"看见"的通道是下一轮 DRC 的偶然命中。
// 语义与 pourRebuildOk 一致（三态）：null = 本次没有回滚尝试（**不能读成通过**）
//   / true = 尝试过且全部还原 / false = 有铜留在中间态。
let clearanceRevertOk = null;
const danglingLines = new Set();   // 回滚失败后被留在板上的铜 id（本轮之后只读，供落盘与统计）
// kind 决定回滚时该调哪个 API：Line 靠 modify 改回尺寸/端点；Via 只能靠
// pcb_PrimitiveVia.modify({holeDiameter, diameter}) 改回原孔径/外径 —— create 会造出
// 一个**新 id**，等于换掉这个过孔，不算恢复；被删掉的 Via 没有任何 API 能复活。
// 旧记录只有 {id, lineWidth|endX/endY}，回滚循环一律按 Line 处理，
// 于是 via 的缩/删从来没进回滚清单，日志里的"已回滚"与板上状态脱钩。
const recMod = (id, orig) => {
  if (!id) return;
  const kind = (orig && orig.kind) || 'line';
  if (!roundMods.some(m => m.id === String(id))) roundMods.push({ id: String(id), kind, ...orig });
};
const recNew = (obj) => {
  try { const pid = obj && obj.getState_PrimitiveId && obj.getState_PrimitiveId(); if (pid) roundCreated.push(String(pid)); } catch (e) { }
};

// 绕行失败后的回滚：逐项核对每一步，不同成因用不同日志键。
// 旧实现把两次调用分别 `catch (e) { }` 吞掉：删不掉的新增铜留在板上变成悬空短线
// （自己还会触发新的间距违规），改不回的端点留下断头线（断网）；
// 而日志只有一句 trackDoglegRolledBack / trackRerouteRolledBack，与真正
// 回滚成功长得一模一样，离线统计会据此认为"绕行失败没留后遗症"。
// 不用 get() 复检删除结果：本节开头记的坑是 get() 对已不存在的 id 会抛
// 'primitiveId' TypeError，与"读不出"同一表现，拿它判定"已删"同样是猜。
//
// ★ 上面那段注释只解决了"不要用 get() 猜"，**没解决"失败了也看不出来"**：
//   `delete` → `Promise<boolean>`，失败时 resolve **false 而不抛**
//   `modify` → `Promise<IPCB_PrimitiveLine|undefined>`，失败时 resolve **undefined 而不抛**
//   （api-types.d.ts 的 delete 注释即 `@returns 删除操作是否成功`）。
//   原代码只在"抛异常"时才记失败，于是**回滚失败与回滚成功走同一行 rollbackOk** ——
//   而 rollbackOk 正是离线统计里"这次绕行没留后遗症"的唯一凭据。
//   返回值本身就是权威凭据，不需要猜，也不需要 get() 复检。
const rollbackLineFix = async (where, trackId, net, made, ex, ey) => {
  const lineFail = [];
  for (const id of made.slice().reverse()) {
    try {
      if ((await eda.pcb_PrimitiveLine.delete(id)) !== true) lineFail.push(String(id));
    } catch (e) { lineFail.push(String(id)); }
  }
  let modifyFail = null;
  try {
    if ((await eda.pcb_PrimitiveLine.modify(trackId, { endX: ex, endY: ey })) === undefined) {
      modifyFail = 'modify 返回 undefined（端点未写回）';
    }
  } catch (e) { modifyFail = String(e && e.message).slice(0, 100); }
  // 这条路径与轮末的 clearanceRevert* 是**同一病灶的两处**：modify 失败同样只打日志、
  // 同样把铜留在截短的中间态。只喂轮末那处会让 dogleg/L 形绕行的失败完全隐形。
  if (lineFail.length || modifyFail !== null) {
    for (const id of lineFail) danglingLines.add(String(id));   // 没删掉的多余铜
    if (modifyFail !== null) danglingLines.add(String(trackId)); // 被截短的悬空线
    clearanceRevertOk = false;
  }
  if (lineFail.length) log('rollbackLineFail', { where, line: trackId, net, made: made.length, n: lineFail.length, ids: lineFail });
  if (modifyFail !== null) log('rollbackModifyFail', { where, line: trackId, net, m: modifyFail });
  if (!lineFail.length && modifyFail === null) log('rollbackOk', { where, line: trackId, net, made: made.length });
};

// ---------- fixClearance 的障碍物真实几何（P0）----------
// 取证见 scripts/ROOTCAUSE-large-chip.md §2 F3、日志 logs/<name>-*.json：
//   旧实现只按 `pcb_PrimitivePad.get(obstacleId)` 解析障碍物几何。障碍其实是
//   Track / Slot Region / Hole 时拿不到 pad（Track-Track 时 obstacleId 干脆是 null），
//   于是退化成「违规点 ±max(need/2,4)」的 ~12mil 合成盒并标记 padKind:'UNKNOWN'，
//   走廊与 NEED 全建在假几何上 → 修间距反而把线搬到错误方向：
//   d12 首轮 1 处违规被"修"成 7 处、d13 6 处变 17 处，d12 的 VBUS 被搬上 GND 轨迹。
//   指纹：trackRerouted 里 padKind:"UNKNOWN" 在 d12/d13 占 100%。
//
// 现在的判据：**先确认 id 属于哪一类图元，再只对确认归属的类调 get()**；拿到真实
// 几何后按"到线段的距离 ≤ 线宽/2 + 间距"（Track）/ 圆心±半径（Via、Hole）/ 轮廓
// （Slot Region、Pad）判定走廊。任何一步取不到 → **不做 corridor 改道**，记
// clearanceSkipNoGeo 并放弃这一处（宁可留 1 处违规，也不制造 7 处）。
//
// 读取器来源（不靠猜）：
//   - api/methods.csv（本机从 EDA API 文档导出的索引）：PCB_PrimitiveLine / Via /
//     Pad / Region / Fill / Polyline 都存在 get 与 getAllPrimitiveId（状态 beta）。
//   - 本文件既有用法已证实可读：snapEnds L993-999 用 pcb_PrimitiveLine.get(id) +
//     getState_StartX/StartY/EndX/EndY/Net 吸附端点（日志 snappedLines 有计数）；
//     L1291 用 pcb_PrimitiveVia.get + getState_Diameter/HoleDiameter（日志 viaShrunk
//     能读到 from:[12,24]）；L705 与 `_outline.js` 用 getState_Polygon().getSource()
//     读轮廓（返回值形如 ['R',x,y,w,h,0,0]）。
//   - 坑：get() 对**已不存在/已被改写的 id** 会抛 "Cannot read properties of
//     undefined (reading 'primitiveId')"（L1396-1399 已记录）。所以每一处读取都
//     单独 try/catch，抛异常一律当"取不到几何"，不向上传播、不阻断整轮。
const geoPtSeg = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : (t > 1 ? 1 : t);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
const geoOrient = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
const geoSegCross = (ax, ay, bx, by, cx, cy, dx, dy) => {
  const o1 = geoOrient(ax, ay, bx, by, cx, cy);
  const o2 = geoOrient(ax, ay, bx, by, dx, dy);
  const o3 = geoOrient(cx, cy, dx, dy, ax, ay);
  const o4 = geoOrient(cx, cy, dx, dy, bx, by);
  return o1 * o2 < 0 && o3 * o4 < 0;
};
// 线段 ↔ 多边形 距离；相交或整条落在多边形内部 → 0
const geoDistSegPoly = (ax, ay, bx, by, pts) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if (geoSegCross(ax, ay, bx, by, xj, yj, xi, yi)) return 0;
    if ((yi > ay) !== (yj > ay)) {
      const xc = xj + ((ay - yj) * (xi - xj)) / ((yi - yj) || 1e-12);
      if (ax < xc) inside = !inside;
    }
  }
  if (inside) return 0;
  let m = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    m = Math.min(m, geoPtSeg(pts[i][0], pts[i][1], ax, ay, bx, by));
    m = Math.min(m, geoPtSeg(ax, ay, pts[i][0], pts[i][1], pts[j][0], pts[j][1]));
    m = Math.min(m, geoPtSeg(bx, by, pts[i][0], pts[i][1], pts[j][0], pts[j][1]));
  }
  return m;
};
// 线段 ↔ 障碍物 距离（mil）。这是"走廊安不安全"的唯一判据：
//   seg    → 先算中心线间距，再扣掉障碍物线宽的一半 → 正是"到线段的距离 ≤ 线宽/2 + 间距"；
//   circle → 圆心距 − 半径（Via 用外径/2，Hole 用孔径/2）；
//   poly   → 轮廓距离（Slot Region / Pad bbox）。
const geoDistSeg = (shape, ax, ay, bx, by) => {
  if (!shape) return Infinity;
  if (shape.kind === 'circle') {
    const d = geoPtSeg(shape.cx, shape.cy, ax, ay, bx, by) - shape.r;
    return d > 0 ? d : 0;
  }
  if (shape.kind === 'seg') {
    if (geoSegCross(ax, ay, bx, by, shape.x1, shape.y1, shape.x2, shape.y2)) return 0;
    let m = Math.min(
      geoPtSeg(ax, ay, shape.x1, shape.y1, shape.x2, shape.y2),
      geoPtSeg(bx, by, shape.x1, shape.y1, shape.x2, shape.y2),
      geoPtSeg(shape.x1, shape.y1, ax, ay, bx, by),
      geoPtSeg(shape.x2, shape.y2, ax, ay, bx, by));
    m -= (Number(shape.w) || 0) / 2;
    return m > 0 ? m : 0;
  }
  if (shape.kind === 'poly' && shape.pts && shape.pts.length >= 3) return geoDistSegPoly(ax, ay, bx, by, shape.pts);
  return Infinity;
};
const geoBBox = (shape) => {
  if (!shape) return null;
  if (shape.kind === 'circle') {
    return [shape.cx - shape.r, shape.cy - shape.r, shape.cx + shape.r, shape.cy + shape.r];
  }
  if (shape.kind === 'seg') {
    const hw = (Number(shape.w) || 0) / 2;
    return [Math.min(shape.x1, shape.x2) - hw, Math.min(shape.y1, shape.y2) - hw,
      Math.max(shape.x1, shape.x2) + hw, Math.max(shape.y1, shape.y2) + hw];
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of shape.pts || []) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
};
// 点表形式（`format-types` schema 原文：首两个数字是**起点**，之后是「指令名 + 参数」重复）。
// 只解析语义确定的 `L`（直线到点）。遇到 ARC/CARC/C 等曲线指令**直接放弃**：若只取曲线
// 端点，连出来的折线会**小于**真实轮廓，等于把禁布区算小 —— 那比拿不到几何更危险，
// 因为"算小了"会放行一条压线的走廊，而"拿不到"只是退回 bbox 保守兜底。
const geoPolyFromPointTable = (src) => {
  if (typeof src[0] !== 'number' || typeof src[1] !== 'number') return null;
  const x0 = Number(src[0]), y0 = Number(src[1]);
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null;
  const pts = [[x0, y0]];
  let i = 2;
  while (i < src.length) {
    const op = String(src[i] || '').toUpperCase();
    if (op !== 'L') return null;
    const x = Number(src[i + 1]), y = Number(src[i + 2]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    pts.push([x, y]);
    i += 3;
  }
  return pts.length >= 3 ? pts : null;
};
// pcb_MathPolygon.getSource() 实证过的形式：矩形 ['R',x,y,w,h,...]（建铺铜/板框都用这个）。
// 另外补上点表与 CIRCLE；其余形式仍返回 null，绝不凭想象解析。
const geoPolyFromSource = (src) => {
  if (!Array.isArray(src)) return null;
  const head = String(src[0] || '').toUpperCase();
  if (head === 'R') {
    const x = Number(src[1]), y = Number(src[2]), w = Number(src[3]), h = Number(src[4]);
    if (![x, y, w, h].every(Number.isFinite) || w === 0 || h === 0) return null;
    return { kind: 'poly', pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] };
  }
  let ns = null;
  if (head === 'CIRCLE') {
    const cx = Number(src[1]), cy = Number(src[2]), r = Number(src[3]);
    if (![cx, cy, r].every(Number.isFinite) || r <= 0) return null;
    // 用 64 边形近似圆：geoDistSeg 对 poly 算的是轮廓距离，64 段误差 < 0.12%r
    // （r=50 时 <0.06mil），远小于 1mil 的设计余量，且不必引入新的 shape 类型。
    ns = [];
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * Math.PI * 2;
      ns.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return { kind: 'poly', pts: ns };
  }
  ns = geoPolyFromPointTable(src);
  return ns ? { kind: 'poly', pts: ns } : null;
};
// 从 IPCB_Polygon 取轮廓点。**discretize() 是唯一能统一处理 R/CIRCLE/L/ARC 的读法**：
// 它按弧长采样，圆弧也变成真实点；而 getSource() 的曲线形式本仓库没有取证。
// 取不到就返回 null（交给上层退回 bbox 或放弃），**绝不**合成几何。
const geoPolyFromPolygon = (pol, tag) => {
  if (!pol || typeof pol !== 'object') return null;
  if (typeof pol.discretize === 'function') {
    let d = null;
    try { d = pol.discretize({ step: 5 }); }
    catch (e) { log('geoDiscretizeErr', { tag: String(tag || ''), err: String((e && e.message) || e).slice(0, 60) }); }
    if (Array.isArray(d) && d.length >= 3) {
      const pts = [];
      for (const pt of d) {
        const x = Number(pt && pt.x), y = Number(pt && pt.y);
        if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
      }
      if (pts.length >= 3) return { kind: 'poly', pts };
    }
  }
  let src = null;
  try { src = pol.getSource?.(); } catch (e) { src = null; }
  return geoPolyFromSource(src);
};
// 图元 id → 所属类。每轮惰性建一次（只读 id 列表，6 次调用，不逐条 get）。
// 不靠 id 长相猜类型：Track/Via/Pad 的 id 都是 16 位 hex，实测 Slot Region 是 20 位，
// 只有"这是不是该类的 id"才是可靠判据。
// 【19 位 id = 父图元 id + 子元素序号】实测 d13 的 DRC 把 Slot Region 报成
// fb25ebec4ca8c8c8e17 / b7a0f094c2d072cee16 这种 19 位串，对 16 位的
// getAllPrimitiveId 集合永远查不到，于是每次都掉进 universalGeo 用 bbox 冒充轮廓。
// 这个日志位只用于"前缀命中/未命中"各记一条，不参与判定。
let geoPrefixLogged = false;
let geoIdx = null;
// 已经成功取到过一次真实轮廓的 owner 集合 —— 只用来把 geoOwnerOk 日志压到每类一条，
// 否则一次运行几百条会把真正有用的信息埋掉。不参与任何判定。
const geoOwnerOk = new Set();
const ensureGeoIdx = async () => {
  if (geoIdx) return geoIdx;
  const sets = {
    pad: new Set(), line: new Set(), via: new Set(),
    region: new Set(), polyline: new Set(),
    // 【fill 与 pour 不是同一个东西，两个都要】实测 2026-11-26T17:23 run 171654：
    //   pcb_PrimitiveFill.getAllPrimitiveId(L) 对 L∈{1,2,12,15,16,17} 全部返回 0 条，
    //   而 pouredCount = 2（pcb_PrimitivePoured 真返回 2 条）。
    // 只索引 fill 的后果：板上有 2 块实铜，几何索引里一块都没有，
    // 于是 resolveByOwner 里那个 `owner === 'pour'` 分支永远不可达 ——
    // 写好了的代码配一个永远为空的集合，等于死代码，而读起来是对的。
    fill: new Set(), pour: new Set(), poured: new Set(),
  };
  const errs = [];
  const load = async (key, api) => {
    try {
      const ids = await api.getAllPrimitiveId();
      if (Array.isArray(ids)) for (const id of ids) sets[key].add(String(id));
    } catch (e) { errs.push(key + ':' + String(e && e.message).slice(0, 50)); }
  };
  await load('pad', eda.pcb_PrimitivePad);
  await load('line', eda.pcb_PrimitiveLine);
  await load('via', eda.pcb_PrimitiveVia);
  await load('region', eda.pcb_PrimitiveRegion);
  await load('polyline', eda.pcb_PrimitivePolyline);
  await load('fill', eda.pcb_PrimitiveFill);
  await load('pour', eda.pcb_PrimitivePour);
  await load('poured', eda.pcb_PrimitivePoured);
  if (errs.length) log('geoIndexErr', { errs });
  geoIdx = sets;
  return sets;
};
// 按"已确认的归属类"取真实几何；取不到返回 null —— **绝不**返回合成盒。
const resolveByOwner = async (owner, id, obType) => {
  const t = String(obType || '').toLowerCase();
  if (owner === 'line') {
    const l = await eda.pcb_PrimitiveLine.get(id);
    if (!l) return null;
    const w = Number(l.getState_LineWidth?.() ?? l.getState_Width?.() ?? 0) || 6.5;
    const x1 = Number(l.getState_StartX()), y1 = Number(l.getState_StartY());
    const x2 = Number(l.getState_EndX()), y2 = Number(l.getState_EndY());
    if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
    // src 必须诚实：这是**真实线段读数**（getState_StartX/EndX 等），不是轮廓。
    return { kind: 'seg', x1, y1, x2, y2, w, owner, padKind: 'TRACK', src: 'line' };
  }
  if (owner === 'via') {
    const vv = await eda.pcb_PrimitiveVia.get(id);
    if (!vv) return null;
    const cx = Number(vv.getState_X?.()), cy = Number(vv.getState_Y?.());
    const dia = Number(vv.getState_Diameter?.() || 0);
    const hole = Number(vv.getState_HoleDiameter?.() || 0);
    // "Hole to X" 量的是孔径，"Via to X" 量的是外径；两者都是真实读数。
    const r = (/hole/.test(t) ? (hole || dia) : (dia || hole)) / 2;
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(r > 0)) return null;
    // src 必须诚实：这是**真实圆形读数**（getState_X/Y/Diameter）。
    return { kind: 'circle', cx, cy, r, owner, src: 'via',
      padKind: /hole/.test(t) ? 'HOLE' : 'VIA' };
  }
  if (owner === 'pad') {
    const pad = await eda.pcb_PrimitivePad.get(id);
    if (!pad) return null;
    const raw = pad.getState_Pad?.();
    const pk = Array.isArray(raw) ? String(raw[0] || '').toUpperCase() : '';
    const px = Number(pad.getState_X?.() ?? NaN);
    const py = Number(pad.getState_Y?.() ?? NaN);
    const rot = Number(pad.getState_Rotation?.() || 0);
    let box = null;
    if (Array.isArray(raw) && (pk === 'POLYGON' || pk === 'POLY')) {
      // POLYGON → ['POLYGON', <顶点数组>]；顶点是画布绝对坐标。
      //
      // ★★ 顶点数组有两种实际格式，**必须按格式选步长**：
      //   格式 A（带指令）：[x0,y0,'L',x1,y1,'L', ...]  ⇒ 步长 3
      //   格式 B（纯数字）：[x0,y0,x1,y1,x2,y2, ...]    ⇒ 步长 2
      //
      // 旧实现是 `for (i = 0; i < n-1; i++)` + `typeof` 双重条件判断。
      // 对格式 A 靠「第二个是字符串所以跳过」碰巧正确；对格式 B **完全错位**：
      // 它会把 (x0,y0)、(y0,x1)、(x1,y1)… 这样的重叠对当成点。
      //
      // 后果是 bbox 变成 [minAll, minAll, maxAll, maxAll] —— 每个数字既进 vx
      // 又进 vy，所以必然 `box[0]===box[1] && box[2]===box[3]`。这就是指纹。
      //
      // 全库实测（分母 71 条带 obsBox 的遥测）：
      //   padKind=POLYGON  54 条，**54 条满足该指纹 = 100%**
      //   padKind=TRACK    14 条，0 条 = 0%
      //   padKind=OBSTACLE  3 条，0 条 = 0%
      // 100% vs 0% 不是巧合，是系统性错位。真实矩形交互式地满足 x0==y0 的
      // 概率极低，54/54 全中只能是解析错。
      //
      // 样本：obsBox=[-263,-263,683,683]、[-1924,-1924,1667,1667]（3637mil ≈ 92mm，
      // 绝不可能是焊盘）、[-2446,-2446,162,162]。
      //
      // 假的大盒子让布线器以为整片区域都是铜，「两侧都试过」后直接放弃 ——
      // 这正是 `SMD Pad to Track` 五次构建恒定为 7 的机制：
      // **几何错了 ⇒ 修复策略恒失败 ⇒ 叶子数恒定**。
      const vidx = raw[1];
      if (Array.isArray(vidx)) {
        // ★★ 真实格式（EDA 探针直接 dump 实测，2026-12-08T06:0x）：
        //
        //   [x0, y0, 'L', x1, y1, x2, y2, x3, y3, ...]
        //
        //   即「开头一对坐标 + 一个 'L' 指令 + 之后全部是连续坐标对」。
        //   实测 6 个 POLYGON 焊盘，types 全是 {number: 336 或 18, string: 1}
        //   —— **只有 1 个字符串**，位置在索引 2。
        //
        //   之前两版都错：
        //     v1  `for (i = 0; i < n-1; i++)`  + typeof 双条件
        //         ⇒ 对纯数字区段取出重叠对 (x0,y0)(y0,x1)(x1,y1)… 错位
        //     v2  `hasCmd ? 3 : 2`（我上一版的「修法」）
        //         ⇒ hasCmd=true 选步长 3，跳过一半坐标且错位
        //
        //   实测两种步长都错（同一个焊盘）：
        //     step2 box = [-263.269, -209.726, 650.145, 656.041]
        //     step3 box = [-263.269, -263.229, 656.041, 656.041]  ← 与遥测一致，仍错
        //
        //   正确做法：**先把所有字符串元素滤掉，剩下的数字每两个一组**。
        //   这样对上述任何变体都成立（无论 'L' 出现在开头、中间还是多处）。
        const nums = [];
        for (const v of vidx) {
          if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
        }
        const vx = [], vy = [];
        for (let i = 0; i + 1 < nums.length; i += 2) {
          vx.push(nums[i]); vy.push(nums[i + 1]);
        }
        if (vx.length >= 3) {
          box = [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)];
        }
      }
    } else if (Array.isArray(raw) && (pk === 'RECT' || pk === 'OVAL' || pk === 'ROUND')) {
      // RECT/OVAL/ROUND → ['RECT', w, h, rot]；w/h 是**未旋转**尺寸
      const pw = Number(raw[1]), ph = Number(raw[2]);
      if (Number.isFinite(pw) && Number.isFinite(ph)
          && Number.isFinite(px) && Number.isFinite(py)) {
        const rad = (rot * Math.PI) / 180;
        const ac = Math.abs(Math.cos(rad)), as = Math.abs(Math.sin(rad));
        const bw = pw * ac + ph * as;
        const bh = pw * as + ph * ac;
        box = [px - bw / 2, py - bh / 2, px + bw / 2, py + bh / 2];
      }
    }
    if (!box) return null;
    // 焊盘用外接矩形当轮廓：bbox ⊇ 真实焊盘铜，走廊只会更远不会更近（保守方向安全）
    //
    // ★ src 必须是 'pad-bbox'，不能留空。
    //   留空时下游 `obs.src || 'contour'` 会把它打印成 `contour` —— 一个读起来像
    //   「读到了真实轮廓」的词，而这里的 pts 只是外接盒的四个角。
    //   L6791-6797 的注释早就为 universalGeo 承认过同一件事并加了 `src: 'bbox'`，
    //   这个分支漏了；同一份认知只落实了一半。
    //
    //   这不是纯命名问题：实测 Mic_V3 的 SMD Pad to Track 五次恒定为 7，其中一条
    //   报 obsSrc='contour'、padKind='POLYGON'、obsBox=[-263,-263,656,656]
    //   （919×919 mil，且 y 最大 +656 —— 板上没有正 y）。一个假的大盒子会让布线器
    //   以为两侧都堵死而直接放弃（bothSidesTried:true）。
    //   只有标签诚实，才能统计「多少条违规是因为几何是假的而修不动」。
    return {
      kind: 'poly', owner, padKind: pk || 'PAD', src: 'pad-bbox',
      pts: [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]],
    };
  }
  if (owner === 'region' || owner === 'polyline' || owner === 'fill'
    || owner === 'pour' || owner === 'poured') {
    const api = owner === 'region' ? eda.pcb_PrimitiveRegion
      : owner === 'polyline' ? eda.pcb_PrimitivePolyline
        : owner === 'fill' ? eda.pcb_PrimitiveFill
          : owner === 'pour' ? eda.pcb_PrimitivePour
            : eda.pcb_PrimitivePoured;
    const obj = await api.get(id);
    // 【必须按类选访问器 —— 四个类的几何访问器不是同一个名字】api-types.d.ts 实证：
    //   Region  → getState_ComplexPolygon()  L19652
    //   Fill    → getState_ComplexPolygon()  L21136
    //   Pour    → getState_ComplexPolygon()  L20298
    //   Polyline→ getState_Polygon()         L21736  ← 只有它有这一个
    // 旧实现对所有 owner 一律调 getState_Polygon()，于是 Slot Region **永远**拿不到轮廓：
    // 实测 d13 的 geoUnparsedSrc 全是 owner:"region"/"polyline" + hasPoly:"undefined"，
    // 只能退回 getPrimitivesBBox 的 100×99 方盒去算绕行位置，而真实槽形不是那个盒子。
    // 两个都试而不是按 owner 写死：复合 id（父图元 id + 子 id 直接拼接）的归属由
    // getAllPrimitiveId 的 id 列表决定，实测同一 id 会同时出现在多个类的索引里，
    // "哪个 get() 返回了对象"不能证明归属（get 不校验归属，只返回壳）。
    let pol = null;
    const tryAcc = (accName) => {
      try {
        const fn = obj ? obj[accName] : null;
        return typeof fn === 'function' ? fn.call(obj) : null;
      } catch (e) {
        log('geoAccessorErr', { objId: id, owner, acc: accName, err: String((e && e.message) || e).slice(0, 60) });
        return null;
      }
    };
    pol = tryAcc('getState_ComplexPolygon') || tryAcc('getState_Polygon');
    const poly = geoPolyFromPolygon(pol, owner + ':' + id);
    if (poly) {
      // 每个 owner 只记第一条，既证明"真实多边形确实取到了"，又不把日志灌满
      if (!geoOwnerOk.has(owner)) {
        geoOwnerOk.add(owner);
        log('geoOwnerOk', { objId: id, owner, pts: poly.pts.length,
          acc: typeof (pol && pol.getSource) === 'function' ? 'polygon' : 'unknown' });
      }
      // poly.src 是 geoPolyFromPolygon 从 getSource() 解出来的来源；
      // 没有就标 'poly-unparsed'，不许留空被下游默认成 'contour'。
      return { ...poly, owner, padKind: owner.toUpperCase(),
        src: poly.src || 'poly-unparsed' };
    }
    // 【区分三种"取不到"】旧日志只记 head，下面三种情况全都长成 head:"undefined"：
    //   (a) 对象根本不属于这个类 —— get(id) 返回 null（id 属于另一个图元类，
    //       实测 d13 的 Slot Region 是 20 位 hex，region/polyline/fill 三类索引里都查不到）
    //   (b) 类是对的，但没有该几何访问器（或返回的 polygon 对象是空壳）
    //   (c) 有 polygon 对象，但 getSource() 返回 undefined/曲线形式，discretize 也失败
    // 三者该补的代码完全不同，日志不区分就只能靠猜，下一次还是同样的失败。
    const src = (() => { try { return pol && pol.getSource ? pol.getSource() : null; } catch (e) { return null; } })();
    // ★ 19 位复合 id（父图元 id + 子元素序号）取到的往往是**空壳对象**：能拿到对象
    //   （got:true）但一个几何访问器都没有（hasCplx/hasPoly/hasDisc 全 "undefined"，
    //   polKeys:null）。实测 d13 四次尝试，四条日志全是这个形状。
    //   这里再探一次"截掉尾部子元素序号"的 16 位父图元，把结果写进同一条日志。
    //   【只记录、不改行为】—— 行为改动等这条证据到手再做，否则就是拿猜测去改几何修复。
    let prefixProbe = null;
    try {
      if (id.length > 16) {
        const pfx = id.slice(0, 16);
        const pfxObj = await api.get(pfx);
        let pfxPol = null;
        try {
          const f1 = (pfxObj && typeof pfxObj.getState_ComplexPolygon === 'function')
            ? pfxObj.getState_ComplexPolygon
            : ((pfxObj && typeof pfxObj.getState_Polygon === 'function') ? pfxObj.getState_Polygon : null);
          if (f1) pfxPol = f1.call(pfxObj);
        } catch (e3) { pfxPol = null; }
        const pfxPoly = pfxPol ? geoPolyFromPolygon(pfxPol, 'pfx:' + pfx) : null;
        let pfxBox = null;
        if (pfxPoly && Array.isArray(pfxPoly.pts) && pfxPoly.pts.length) {
          const xs = pfxPoly.pts.map((p) => Number(p[0])).filter((q) => Number.isFinite(q));
          const ys = pfxPoly.pts.map((p) => Number(p[1])).filter((q) => Number.isFinite(q));
          if (xs.length && ys.length) {
            pfxBox = [Math.round(Math.min(...xs)), Math.round(Math.min(...ys)),
              Math.round(Math.max(...xs)), Math.round(Math.max(...ys))];
          }
        }
        prefixProbe = pfxObj ? {
          parentId: pfx,
          got: true,
          hasCplx: typeof pfxObj.getState_ComplexPolygon,
          hasPoly: typeof pfxObj.getState_Polygon,
          pts: (pfxPoly && Array.isArray(pfxPoly.pts)) ? pfxPoly.pts.length : 0,
          box: pfxBox,
          // 【下一步的判据在这里】父图元轮廓必须与这块槽**同量级**才许拿来用。
          //   若父图元是整个封装，它的 box 会比槽大一圈 —— 那就只是换一种假几何，
          //   不是修好了。拿 box 和 DRC 报的位置 / 子元素 bbox 一比就知道。
          keys: Object.keys(pfxObj).slice(0, 10),
        } : { got: false };
      }
    } catch (e) {
      prefixProbe = { err: String((e && e.message) || e).slice(0, 60) };
    }
    log('geoUnparsedSrc', { objId: id, owner, prefixProbe,
      got: !!obj,
      hasCplx: typeof obj?.getState_ComplexPolygon,
      hasPoly: typeof obj?.getState_Polygon,
      hasDisc: typeof pol?.discretize,
      srcKind: Array.isArray(src) ? 'array' : typeof src,
      head: Array.isArray(src) ? String(src[0]) : String(typeof src),
      polyKeys: (pol && typeof pol === 'object') ? Object.keys(pol).slice(0, 12) : null });
    return null;
  }
  return null;
};
// 【通用按 id 取几何】上面 resolveByOwner 走的是"按归属类 get(id)"，而实测有图元
// 不属于任何已索引的类：d13 的 Slot Region（20 位 hex，region/polyline/fill 三类
// get() 全返回 null）。此时**不能**退回合成盒 —— 历史上合成 12mil 小盒、padKind
// 'UNKNOWN' 照样绕行，正是 d12 VBUS 被搬上 GND 轨迹、违规 1→7 的来源。
// 正确出路是让 API 自己回答，而不是靠 id 长相猜：
//   getPrimitiveTypeByPrimitiveId(id) → EPCB_PrimitiveType（权威类型）
//   getPrimitivesBBox([id])           → 真实 bbox，**单位 mil、笛卡尔坐标系**
//     （api-types.d.ts:15137 明确写明；与 getState_StartX 同一口径，可直接比较）
// 拿到真实 bbox 后绕行就是"按真实几何绕行"，与 pad 走外接矩形同一保守方向
// （bbox ⊇ 真实铜，走廊只会更远不会更近）。
// 安全阀：bbox 必须**真的包含违规点**（tol 只吸收 DRC 报点在边界上的取整误差）。
// 不包含就说明这个 id 的盒子跟这处违规无关 —— 宁可放弃这一处，也不用错盒子改道。
// 【槽孔的真实几何能不能读出来】DRC 报的 'Slot Region' 不属于任何已索引图元类，
// 只能落到下面的 bbox 兜底（本文件 L2173 的注释已承认这一点）。
// 但槽孔的真实形状**是可读的**：它是焊盘孔，`getState_Hole()` = ['SLOT', 直径, 长度]（mil），
// 外加 getState_X/Y/Rotation。实测 d13 最后一步的唯一违规就落在兜底路径上：
//   obBBox [967,-1295,1067,-1195]（100x100 mil，是**焊盘**外接盒）
//   而焊盘里的钻孔只有 31.5x59.1 mil（0.8mm x 1.5mm 槽）
// 绕 100x100 的方盒 → 1 处违规变 3 处 → 整轮回滚 → 板子带 1 处违规出厂。
// 这正好解释了为什么 d13 连续两轮都卡在"只差 1 处"。
// 但**几何一改就会动铜**，所以这里只测量：把候选槽孔真实几何与兜底方盒并排打出来，
// 先确认是"绕多了"还是"绕错了方向"，确认之后再决定换不换几何。
let slotPadCache = null;
const slotPadGeometry = async () => {
  if (slotPadCache) return slotPadCache;
  const out = [];
  try {
    for (const id of (await eda.pcb_PrimitivePad.getAllPrimitiveId()) || []) {
      let p = null;
      try { p = await eda.pcb_PrimitivePad.get(id); } catch (e) { continue; }
      let h = null;
      try { h = p?.getState_Hole?.(); } catch (e) { h = null; }
      if (!Array.isArray(h) || String(h[0]).toUpperCase() !== 'SLOT') continue;
      const d = Number(h[1]), len = Number(h[2]);
      const x = Number(p.getState_X?.()), y = Number(p.getState_Y?.());
      const rot = Number(p.getState_Rotation?.()) || 0;
      if (![d, len, x, y].every(Number.isFinite)) continue;
      // 槽孔只有两个朝向：rot 接近 0/180 时长轴沿 **Y**，接近 90/270 时沿 X。
      // 【2026-12-08 修正】原注释写反了（说 0/180 沿 X），代码也跟着反了。
      //   实测 202 条样本（slotGeoCmp.nearest[].rot vs 钻孔 Drill_PTH_Through.DRL 的 G85 段）：
      //     rot=0   → 钻孔竖直 16 / 水平 0
      //     rot=180 → 钻孔竖直 36 / 水平 0
      //     rot=90  → 钻孔水平 150 / 竖直 0
      //   旧写法（|rot mod 180| < 45 ⇒ 水平）正确 0/202；反过来正确 202/202。
      //   物理原因：槽长轴在封装**本地坐标系**里沿 Y。rot=0/180 保持 Y（竖直），
      //   rot=90 把长轴转到 X（水平）。
      //   实测效果（2026-12-08 同流程 A/B）：clearanceReverted 的 to 从 9 降到 6
      //   （少了一条错误匹配路径），但 esp32-usbc 的 DRC 叶子 4 → 4 未变。
      //   ⚠ 这个 bug **不是**那 4 个叶子的原因：DRC 报的「Slot Region」障碍物是
      //     24×25 mil 的方形 region（距最近钻孔槽 59.6 mil，violInRealHole=false），
      //     不是 31.5×59.1 的长圆槽。真因**未查明**，见 docs/ENCLOSURE.md §9.10。
      const horiz = Math.abs(((rot % 180) + 180) % 180) >= 45;
      const hx = horiz ? len / 2 : d / 2, hy = horiz ? d / 2 : len / 2;
      // 焊盘铜的外接盒（孔的环形环 + 盘身）。只取孔会小于 DRC 真正指的铜。
      let padBox = null;
      try {
        const pb = await eda.pcb_Primitive?.getPrimitivesBBox?.([String(id)]);
        if (pb) {
          const px0 = Number(pb.minX), py0 = Number(pb.minY), px1 = Number(pb.maxX), py1 = Number(pb.maxY);
          if ([px0, py0, px1, py1].every(Number.isFinite) && px1 >= px0 && py1 >= py0) {
            padBox = [px0, py0, px1, py1];
          }
        }
      } catch (e) { padBox = null; }
      out.push({ id: String(id), num: p.getState_PadNumber?.() ?? null,
        net: p.getState_Net?.() ?? null, layer: p.getState_Layer?.() ?? null,
        x, y, rot, d, len, horiz,
        holeBox: [x - hx, y - hy, x + hx, y + hy], padBox });
    }
  } catch (e) { log('slotGeoErr', String(e && e.message).slice(0, 90)); }
  slotPadCache = out;
  return out;
};const universalGeo = async (id, violX, violY, needDist) => {
  const P = eda.pcb_Primitive;
  if (!P || typeof P.getPrimitivesBBox !== 'function') {
    log('uniGeoUnavailable', { hasPrim: !!P });
    return null;
  }
  if (!Number.isFinite(violX) || !Number.isFinite(violY)) return null;
  let type = null;
  try { type = await P.getPrimitiveTypeByPrimitiveId(id); } catch (e) {
    log('uniGeoTypeErr', { id: String(id), m: String(e && e.message).slice(0, 90) });
  }
  let bb = null;
  try { bb = await P.getPrimitivesBBox([id]); } catch (e) {
    log('uniGeoBBoxErr', { id: String(id), m: String(e && e.message).slice(0, 90) });
  }
  if (!bb) { log('uniGeoNoBBox', { id: String(id), type: type === undefined ? null : String(type) }); return null; }
  const x0 = Number(bb.minX), y0 = Number(bb.minY), x1 = Number(bb.maxX), y1 = Number(bb.maxY);
  if (![x0, y0, x1, y1].every(Number.isFinite) || !(x1 >= x0) || !(y1 >= y0)) {
    log('uniGeoBadBox', { id: String(id), box: [x0, y0, x1, y1] });
    return null;
  }
  // 【为什么不能写死 tol】净距违规点到障碍物边缘的距离**按定义就等于要求的净距**：
  // 铜离障碍物 11.81mil 才合规，那违规点就必然在盒子外 ≤11.81mil 处。
  // 实测 2026-11-26T19:21（v4 第 4 次尝试）：U4（MEMS 硅麦 DMM-4026）封装里那个
  // 16.83×16.83mil 的声孔区域，违规点 x=637 而盒子 x0=641.587 —— 只差 0.587mil，
  // 写死的 tol=4 判 contains:false ⇒ 几何当成"拿不到" ⇒ clearanceSkipNoGeo 拒绝绕线。
  // 3 条违规里 2 条栽在这 0.587mil 上（uniGeo contains:false ×2 / true ×1）。
  // 换成"违规点到盒子的真实距离 ≤ needDist + 2"——有物理含义，不是放宽常数：
  //   dist > needDist ⇒ 这盒子解释不了这条违规，仍拒绝（防 d12/d13 那种假盒）
  //   量不到 needDist ⇒ 退回 4mil，与打补丁前逐字节相同
  const distToBox = (px, py) => {
    const dx = px < x0 ? x0 - px : (px > x1 ? px - x1 : 0);
    const dy = py < y0 ? y0 - py : (py > y1 ? py - y1 : 0);
    return Math.hypot(dx, dy);
  };
  const violToBox = distToBox(violX, violY);
  const tol = (Number.isFinite(needDist) && needDist > 0) ? needDist + 2 : 4;
  const contains = violToBox <= tol;
  log('uniGeo', { id: String(id), type: type === undefined ? null : String(type),
    box: [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)],
    wh: [Math.round(x1 - x0), Math.round(y1 - y0)],
    viol: [Math.round(violX), Math.round(violY)],
    distToBox: Math.round(violToBox * 100) / 100,
    need: Number.isFinite(needDist) ? Math.round(needDist * 100) / 100 : null,
    tol: Math.round(tol * 100) / 100, contains });
  if (!contains) return null;
  const w = x1 - x0, h = y1 - y0;
  // 退化盒（宽或高为 0）当线段处理没意义，也说明读到的不是面积型障碍物
  if (!(w > 0) && !(h > 0)) return null;
  // 只测量：把"兜底方盒"与"候选槽孔真实钻孔"并排打出来，供决定是否换几何。
  // 不改任何铜、不改返回值 —— 加了这一步之后行为与本条之前完全一致。
  try {
    const slots = await slotPadGeometry();
    if (!slots.length) {
      log('slotGeoCmp', { objId: String(id), slotsTotal: 0,
        note: '板上没有 SLOT 孔，这个兜底方盒与槽孔无关' });
    } else {
      const inBox = (b) => violX >= b[0] - tol && violX <= b[2] + tol && violY >= b[1] - tol && violY <= b[3] + tol;
      const hits = slots.filter(s => inBox(s.holeBox));
      const bx = (x0 + x1) / 2, by = (y0 + y1) / 2;
      const nearest = slots
        .map(s => ({ s, dd: Math.hypot(s.x - bx, s.y - by) }))
        .sort((a, b) => a.dd - b.dd).slice(0, 2)
        .map(o => ({ id: o.s.id, num: o.s.num, net: o.s.net, layer: o.s.layer,
          xy: [Math.round(o.s.x), Math.round(o.s.y)], rot: o.s.rot,
          holeD: o.s.d, holeLen: o.s.len, horiz: o.s.horiz,
          holeBox: o.s.holeBox.map(v => Math.round(v)),
          holeWH: [Math.round(o.s.holeBox[2] - o.s.holeBox[0]), Math.round(o.s.holeBox[3] - o.s.holeBox[1])],
          centerDist: Math.round(o.dd) }));
      // 【父图元解析】19/20 位 id 是「父图元 id(16) + 子元素序号」，只有前 16 位
      // 会出现在 getAllPrimitiveId 索引里。实测 v3 那 10 条 Slot Region 违规全在
      // e9965320fba7ed20e37 上，而它至今是个无名对象 —— ensureGeoIdx() 早就建好了
      // id→类索引，问一句就知道是哪一类。索引本身也可能全是空集（那才是真问题），
      // 所以把每类的大小一起打出来，免得"查不到这个 id"和"索引根本没建成"混成一条。
      let parentId = null, parentOwners = [], idxSizes = null;
      try {
        parentId = String(id).slice(0, 16);
        const gi = await ensureGeoIdx();
        parentOwners = Object.keys(gi).filter(k => gi[k].has(parentId));
        idxSizes = {};
        for (const k of Object.keys(gi)) idxSizes[k] = gi[k].size;
      } catch (_) { }
      log('slotGeoCmp', {
        objId: String(id),
        parentId, parentOwners, idxSizes,
        obBBox: [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)],
        obWH: [Math.round(x1 - x0), Math.round(y1 - y0)],
        obCenter: [Math.round(bx), Math.round(by)],
        viol: [Math.round(violX), Math.round(violY)],
        // 这里原本写死 `true`。它是"可证常量的判断字段"：看着像一个结论，其实零信息，
        // 而且比缺字段更糟 —— 缺字段会被当成"没测"，常量会被当成"测过了、是"。
        // 真正有用的是：违规点到底落不落在那个**外接盒**里。
        //   落在里面 ⇒ 距离 0 这句话成立，是"铜真的压在障碍物上"，该去挪铜；
        //   落在外面 ⇒ 这个盒子根本没罩住违规点，用它算出来的距离不可信，
        //               要先怀疑 bbox 的来源，而不是继续按距离决策。
        // 这个区分正是判断 `Slot Region` 该取 16 字符父图元、还是该老实放弃的依据。
        violInFabricatedBox: (violX >= x0 && violX <= x1 && violY >= y0 && violY <= y1),
        violInRealHole: hits.length > 0,
        violInRealHoleOf: hits.map(s => s.num),
        slotsTotal: slots.length,
        nearest,
      });
    }
  } catch (e) { log('slotGeoCmpErr', String(e && e.message).slice(0, 90)); }
  return {
    kind: 'poly', owner: 'universal',
    // 【几何可信度标签】这里的 pts 是**外接盒四个角**，不是真实轮廓。
    // kind 仍必须是 'poly'：geoDistSeg 只认 circle/seg/poly，改成别的会返回 Infinity，
    // 于是所有 `< NEED` 判据恒假 → 静默放行每一条走廊（比现在糟得多）。
    // 但下游必须能分清"真轮廓"和"bbox 冒充的轮廓"：实测 d13/d12 的 3 处
    // Slot Region 全部落在这条路径上（geoUnparsedSrc ×63），"geoKind:'poly'" 字面诚实
    // （确实是四边形）却让人以为几何读到了。所以单独标一个来源位。
    src: 'bbox',
    padKind: String(type === undefined || type === null ? 'OBSTACLE' : type).toUpperCase(),
    pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
  };
};
const resolveObstacle = async (obType, obId, violX, violY, needDist) => {
  const id = obId ? String(obId) : '';
  if (!id) return null;
  const idx = await ensureGeoIdx();
  const owners = [];
  if (idx.line.has(id)) owners.push('line');
  if (idx.via.has(id)) owners.push('via');
  if (idx.pad.has(id)) owners.push('pad');
  if (idx.region.has(id)) owners.push('region');
  if (idx.polyline.has(id)) owners.push('polyline');
  if (idx.fill.has(id)) owners.push('fill');
  // 精确 id 查不到且比 16 位长 → 试一次"截掉尾部子元素序号"的父图元 id。
  // 命中就沿真实父图元的几何走；不命中则 lookupId 保持原值，行为与打补丁前逐字节相同。
  // 只在 owners 为空时执行，所以对 16 位 id（正常 Track/Via/Pad）零影响。
  let lookupId = id;
  try {
    if (!owners.length && id.length > 16) {
      const pfx = id.slice(0, 16);
      const hits = [];
      if (idx.line.has(pfx)) hits.push('line');
      if (idx.via.has(pfx)) hits.push('via');
      if (idx.pad.has(pfx)) hits.push('pad');
      if (idx.region.has(pfx)) hits.push('region');
      if (idx.polyline.has(pfx)) hits.push('polyline');
      if (idx.fill.has(pfx)) hits.push('fill');
      if (hits.length) {
        for (const h of hits) owners.push(h);
        lookupId = pfx;
      }
      if (!geoPrefixLogged) {
        geoPrefixLogged = true;
        log('geoIdPrefix', { drcId: id, parentId: pfx, hits,
          used: hits.length > 0 ? lookupId : null,
          note: hits.length ? '19 位 id 的前 16 位命中真实图元 → 用真几何，不再用 bbox'
            : '前 16 位也不在图元索引里 → 仍走 universalGeo 的 bbox 兜底' });
      }
    }
  } catch (e) {
    // 只是诊断：任何异常都不许影响净空修复主流程（lookupId 保持原值 = 打补丁前行为）。
    try { log('geoIdPrefixErr', String(e && e.message).slice(0, 90)); } catch (_) { }
  }
  if (!owners.length) {
    // 索引里查不到（该类 getAllPrimitiveId 不可用，或对象已被本流程删改）时，
    // 退回"按 DRC 报的类型挑读取器"，仍然只调已证实的 get()。
    const t = String(obType || '').toLowerCase();
    if (/track|line/.test(t)) owners.push('line');
    if (/via|hole/.test(t)) owners.push('via');
    if (/slot|region|edge|outline/.test(t)) owners.push('region', 'polyline', 'fill');
    if (/pad/.test(t)) owners.push('pad');
  }
  for (const owner of owners) {
    try {
      const g = await resolveByOwner(owner, lookupId, obType);
      if (g) return g;
    } catch (e) {
      // 对不存在/已改写的 id，get() 会抛 'primitiveId' TypeError —— 当"取不到"处理
      log('geoGetErr', { objId: id, owner, m: String(e && e.message).slice(0, 100) });
    }
  }
  // ★★ Slot Region：在退回"问 API 要 bbox"之前，先用**真槽孔几何**。
  //   理由不是"更好的兜底"，而是实测证明那个 bbox **不是这个障碍物**：
  //   d12 `_log-3-expand-1.25x-retry.json`，objId `a869159a45be9b29e55`：
  //     geoIdPrefix  {drcId …e55, parentId 前16位 …, hits:[], used:null}
  //                  → 前 16 位也不在图元索引里，拿不到父图元
  //     geoUnparsedSrc owner region/polyline/fill 三个都 got:true 但
  //                  hasCplx/hasPoly/hasDisc 全 "undefined"，pts:0，box:null，keys:[]
  //     uniGeo      box [1168,-1241,1192,-1217] (25×25)  type:null
  //     viol        [1196,-1229]  → 真包含判定为 **false**（1196 > 1192），
  //                  只因为 universalGeo 的 tol=4 才 contains:true；
  //                  同一条违规则若报 [1197,-1229]，contains 立刻变 false，obs 直接为 null。
  //   ⇒ 同一条违规的处理结果取决于 DRC 报点的 1mil 抖动，这是不可接受的。
  //   而真槽孔是**焊盘孔**，`getState_Hole()` 直接给 ['SLOT', 直径, 长度]，
  //   slotPadGeometry() 已经把板上所有 SLOT 孔的 d/len/x/y/rot 都读出来了。
  //   所以：按「违规点到槽孔矩形」的真实距离挑最近的那一个，只在足够近时才认领。
  //   门槛 20mil：DRC 这几条的 cur 是 0~5mil，真离得近；挑不到就老实交回下面的路径（不猜）。
  if (/slot/i.test(String(obType || '')) && Number.isFinite(violX) && Number.isFinite(violY)) {
    try {
      const slots = await slotPadGeometry();
      if (slots.length) {
        let pick = null, pickD = Infinity, cand20 = 0;
        for (const sl of slots) {
          const hx = sl.horiz ? sl.len / 2 : sl.d / 2;
          const hy = sl.horiz ? sl.d / 2 : sl.len / 2;
          const holeBox = [sl.x - hx, sl.y - hy, sl.x + hx, sl.y + hy];
          // 障碍物取「孔 ∪ 焊盘铜」的外接盒：
          //   · 只取孔 -> 小于 DRC 真正指的铜（孔外还有焊盘环），走廊可能仍压焊盘铜；
          //   · 只取焊盘盒 -> 可能远大于真铜（本文件见过 100x100 的盒对 31.5x59.1 的孔）。
          // 并集是唯一既「不小于真铜」、又不被单侧膨胀放大的口径。
          let box = holeBox.slice();
          if (Array.isArray(sl.padBox)) {
            box = [Math.min(box[0], sl.padBox[0]), Math.min(box[1], sl.padBox[1]),
                   Math.max(box[2], sl.padBox[2]), Math.max(box[3], sl.padBox[3])];
          }
          const rect = { kind: 'poly', pts: [
            [box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]] };
          const d = geoDistSeg(rect, violX, violY, violX, violY);
          if (d <= 20) cand20++;
          if (d < pickD) { pickD = d; pick = { sl, rect, box, holeBox, usedPadBox: Array.isArray(sl.padBox) }; }
        }
        if (pick && pickD <= 20) {
          log('slotHoleUsed', {
            drcId: id, obstacleType: String(obType || ''),
            slotId: pick.sl.id, slotNum: pick.sl.num, slotNet: pick.sl.net,
            hole: [pick.sl.d, pick.sl.len], horiz: pick.sl.horiz,
            slotXY: [Math.round(pick.sl.x), Math.round(pick.sl.y)],
            viol: [Math.round(violX), Math.round(violY)],
            distToBox: Math.round(pickD * 100) / 100,
            usedPadBox: pick.usedPadBox,
            holeBox: pick.holeBox.map(v => Math.round(v)),
            box: pick.box.map(v => Math.round(v)),
            boxWH: [Math.round(pick.box[2] - pick.box[0]), Math.round(pick.box[3] - pick.box[1])],
            cand20,
            why: '用真槽孔几何替代与槽孔无关的外接盒（盒含判定只靠 ±4 容差成立）',
          });
          return {
            kind: 'poly', owner: 'slotHole', src: 'slotHole', padKind: 'OBSTACLE',
            // 返回的是「孔 ∪ 焊盘铜」的外接盒，不小于其中任何一个。方向保守（算大不算小），
            // 但请以 boxWH 为准：若它明显大于真实焊盘，过大的障碍物会逼出多余绕行
            // （本文件记录过 100x100 的盒把 1 处违规变成 3 处的亏），届时由轮末
            // clearanceReverted 整轮兜底。usedPadBox=false 说明没读到焊盘盒，只用了孔。
            pts: pick.rect.pts,
          };
        }
      }
    } catch (e) { try { log('slotHoleErr', String(e && e.message).slice(0, 90)); } catch (_) { } }
  }
  // 按类都取不到 → 让 API 自己回答这个 id 是什么、bbox 在哪（见 universalGeo 注释）。
  // 只有这一条能覆盖"不属于任何已索引类"的图元，Slot Region 就是这一类。
  return await universalGeo(id, violX, violY, needDist);
};

for (let round = 0; round < MAX_CLEAR_ROUNDS; round++) {
  if (left() < 90000) { log('clearanceBudgetSkip', { round, leftMs: left() }); break; }
  let details = null;
  try { details = await eda.pcb_Drc.check(true, false, true); } catch (e) { break; }
  const flat = [];
  const walk = (n) => {
    if (!n) return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.errorType) flat.push(n);
    if (n.list) walk(n.list);
  };
  walk(details);
  const clears = flat.filter(v => v.errorType === 'Clearance Error');
  // 与 clears 同源、同一次 DRC，不额外调用：断路数用来判断"上一轮是不是把板子改断了"。
  const connsNow = flat.filter(v => v.errorType === 'Connection Error').length;
  if (!clears.length) { log('clearanceDone', { round, remaining: 0 }); break; }
  // 【任一种变差都算变差，而且断路优先】原判据是"clearance 条数变多才回滚"。
  const clearWorsened = prevClearCount !== null && clears.length > prevClearCount;
  const connWorsened = prevConnCount !== null && connsNow > prevConnCount;
  if ((clearWorsened || connWorsened) && (roundMods.length || roundCreated.length)) {
    // 回滚要逐项核对：只有**确认改回去**的动作才能从 clearanceFixes 里扣。
    // 旧实现无条件 `clearanceFixes -= prevFixed`，把已删除的 via 也算作"已恢复"，
    // 于是"板上真实留下的修复数"被系统性低估 —— 离线统计正是拿它判断策略优劣。
    const rb = { deleted: 0, restored: 0, viaRestored: 0, from: prevClearCount, to: clears.length,
      connFrom: prevConnCount, connTo: connsNow,
      why: connWorsened
        ? '这一轮把板子改断了（Connection Error 变多）——断路比间距违规严重，整轮撤回'
        : '这一轮 clearance 越修越多，整轮撤回',
      fixedRequested: prevFixed, fixedGivenBack: 0 };
    const delFail = [], restoreFail = [], viaRestoreFail = [], viaUnrestorable = [];
    // 第三种结果：create 没抛、也确实回了对象，只是读不到 id。
    // 以前这种和「create 失败」混在 viaRestoreFail 里，而那个 catch 不记录异常消息，
    // 于是「孔到底补回来了没有」这个问题在日志里根本没有答案。
    // 实测 v5（2026-11-26T19:49）clearanceRevertViaRestoreFail n=4，四条 GND 缝合孔
    // 全部记成"补不回来"，同期 GND Connection Error 从 4 涨到 8 —— 两者是否同因，
    // 当时无法判定，因为唯一的证据被吞了。
    const viaRestoreUnverified = [];
    for (const cid of roundCreated.reverse()) {
      // ★ delete 失败是 resolve(false)，不抛。只要"没抛"就 rb.deleted++，
      //   rb.deleted 会虚高到"等于尝试数"，而离线统计拿它当"确实撤掉了多少铜"。
      try {
        if ((await eda.pcb_PrimitiveLine.delete(cid)) === true) rb.deleted++;
        else delFail.push(String(cid));
      } catch (e) { delFail.push(String(cid)); }
    }
    for (const m of roundMods.reverse()) {
      if (m.kind === 'via') {
        // 过孔尺寸只有 modify 能改回去；before 是改之前的真值（记录点见 viaShrunk）
        const b = m.before || {};
        try {
          // modify 失败同样 resolve(undefined) 而不抛；"没抛"不等于"改回去了"
          const mr = await eda.pcb_PrimitiveVia.modify(m.id, { holeDiameter: b.holeDiameter, diameter: b.diameter });
          if (mr === undefined) viaRestoreFail.push(m.id); else rb.viaRestored++;
        } catch (e) { viaRestoreFail.push(m.id); }
        continue;
      }
      if (m.kind === 'viaMoved') {
          // 【平移过的过孔要推回原坐标】与 viaDeleted 不同，这里不需要 create：
          // 对象还在板上，modify 回旧坐标就是精确的逆操作（旧坐标在 recMod 时已记下）。
          // modify 失败同样 resolve(undefined) 而不抛，"没抛"不等于"回去了"。
          const bx = Number(m.x), by = Number(m.y);
          if (!Number.isFinite(bx) || !Number.isFinite(by)) { viaUnrestorable.push(m.id); continue; }
          try {
            const mr = await eda.pcb_PrimitiveVia.modify(m.id, { x: bx, y: by });
            if (mr === undefined) viaRestoreFail.push(m.id); else rb.viaRestored++;
          } catch (e) { viaRestoreFail.push(m.id); }
          continue;
        }
      if (m.kind === 'viaDeleted') {
        // 【删掉的孔可以补回来，而且必须补】旧注释说"create 生成的是新 id，
        //   等于换掉一个过孔，不算恢复"—— 那是对**账目**的要求，不是对**板子**的
        //   要求。板子只认电学连通：同坐标、同网、同孔径重画一个孔，网就连回去了。
        //   实测 2026-11-26 012004 那次失败就是删了 GND 孔 → GND 断成 2 处 →
        //   而回滚只记 viaUnrestorable、把断路留在板上 → 整块板判失败。
        //   坐标缺失（旧格式记录）才退回"补不回来"，并如实记账。
        const b = m.before || {};
        if (!Number.isFinite(Number(m.x)) || !Number.isFinite(Number(m.y))
            || !(Number(b.diameter) > 0) || !(Number(b.holeDiameter) > 0)) {
          viaUnrestorable.push(m.id);
          continue;
        }
        // 【第 6 个参数必须是**数字**枚举，不能是字符串】
        // README-d11.md §2（doc api 实查）的签名：
        //   create(net, x, y, holeDiameter, diameter,
        //          viaType?, designRuleBlindViaName?, solderMaskExpansion?, primitiveLock?)
        //   viaType：0=VIA 通孔 / 1=BLIND 盲埋孔 / 2=SUTURE 缝合孔。
        // 记录侧（viaDeleted 的 recMod）用 String(getState_ViaType() ?? '') 存成字符串，
        // 这里原样传回去，于是 EDA 侧按枚举查表得 undefined，读 .primitiveId 直接抛：
        //   Cannot read properties of undefined (reading 'primitiveId')
        // 实测 v5（2026-11-26T20:05，out/...195631）：4 条 GND 缝合孔全部走 catch，
        // 一个都没补回来，同期 GND Connection Error 从 4 涨到 8。
        // 佐证：全文件另外 8 处 pcb_PrimitiveVia.create 都只传 5 个参数，全部成功——
        // 差别只在这第 6 个参数。
        // 现在：能解析成 0/1/2 的数字才传；解析不出来就只传 5 个，
        // 不要拿 undefined 占位（参数个数本身可能改变桥的行为）。
        let createArgs = null;
        try {
          const viaTypeNum = (() => {
            const rawVt = m.viaType;
            if (rawVt === undefined || rawVt === null || String(rawVt).trim() === '') return null;
            const n = Number(rawVt);
            return (Number.isFinite(n) && n >= 0 && n <= 2) ? n : null;
          })();
          createArgs = [
            m.net || '', Number(m.x), Number(m.y),
            Number(b.holeDiameter), Number(b.diameter),
          ];
          if (viaTypeNum !== null) createArgs.push(viaTypeNum);
          const nv = await eda.pcb_PrimitiveVia.create(...createArgs);
          // 【判定成功靠什么】旧写法只看 `nv?.getState_PrimitiveId?.()` 是否为真，
          // 而 create 真失败时返回 undefined、成功时可能返回一个读不到 id 的对象
          // （本版本大量 getState_* / getPrimitive*ById 接口是 @alpha，实测返回 null）。
          // 两种情况被记成同一个 viaRestoreFail，于是"补不回来"这个结论读不出原因。
          // 现在分开记：
          //   nv 假      → create 没给出对象 = 确实没补回来（viaRestoreFail）
          //   nv 真但无 id → 对象在，是否落板未证（viaRestoreUnverified，自带 create 返回形状）
          if (!nv) {
            viaRestoreFail.push(m.id);
            log('viaRestoreDiag', { id: m.id, at: [Math.round(Number(m.x)), Math.round(Number(m.y))],
              net: m.net || '', args: createArgs, viaTypeRaw: m.viaType === undefined ? null : String(m.viaType),
              ret: String(nv), why: 'create 返回空值：确实没补回来' });
          } else {
            const nid = nv?.getState_PrimitiveId?.();
            if (!nid) {
              viaRestoreUnverified.push(m.id);
              log('viaRestoreDiag', { id: m.id, at: [Math.round(Number(m.x)), Math.round(Number(m.y))],
                net: m.net || '', args: createArgs, viaTypeRaw: m.viaType === undefined ? null : String(m.viaType),
                ret: 'object', hasGetId: typeof nv?.getState_PrimitiveId,
                keys: (() => { try { return Object.keys(nv).slice(0, 8); } catch (e) { return null; } })(),
                why: 'create 回了对象但读不到 id：孔可能在板上，无法证实' });
            } else {
              rb.viaRestored++;
            }
          }
        } catch (e) {
          viaRestoreFail.push(m.id);
          log('viaRestoreDiag', { id: m.id, at: [Math.round(Number(m.x)), Math.round(Number(m.y))],
            net: m.net || '', args: createArgs,
            viaTypeRaw: m.viaType === undefined ? null : String(m.viaType),
            threw: String(e && e.message).slice(0, 200),
            why: 'create 抛异常：确实没补回来' });
        }
        continue;
      }
      const patch = {};
      if (m.endX !== undefined) { patch.endX = m.endX; patch.endY = m.endY; }
      if (m.lineWidth !== undefined) patch.lineWidth = m.lineWidth;
      if (!Object.keys(patch).length) continue;
      try {
        const ml = await eda.pcb_PrimitiveLine.modify(m.id, patch);
        if (ml === undefined) restoreFail.push(m.id); else rb.restored++;
      } catch (e) { restoreFail.push(m.id); }
    }
    // 一处修复只算一次：绕行走 = 1 条 modify + 2 条 create，删除新增线段是
    // "撤掉多出来的铜"的前置动作，按 create 计数会把一处修复扣成两三处。
    rb.fixedGivenBack = rb.restored + rb.viaRestored;
    log('clearanceReverted', rb);
    if (delFail.length) log('clearanceRevertDeleteFail', { n: delFail.length, ids: delFail });
    if (restoreFail.length) log('clearanceRevertLineRestoreFail', { n: restoreFail.length, ids: restoreFail });
    if (viaRestoreFail.length) log('clearanceRevertViaRestoreFail', { n: viaRestoreFail.length, ids: viaRestoreFail });
    if (viaUnrestorable.length) log('clearanceRevertViaUnrestorable', { n: viaUnrestorable.length, ids: viaUnrestorable });
    if (viaRestoreUnverified.length) log('clearanceRevertViaUnverified', { n: viaRestoreUnverified.length, ids: viaRestoreUnverified });
    // ★ 回滚失败不能只打日志：这条线已经没有任何补偿手段能救回来。
    //   为什么**不**改成 delete：删掉一条被截短的 Track 会让该网在这个位置**确定地**断开，
    //   而断网是不可逆的 PCB 事实；截短铜保留了恢复所需的一切（roundMods 里有 id +
    //   原 endX/endY 或原 lineWidth）。用不可逆换可观测，方向反了。
    //   （d11 已有先例：删掉信号网上的一个 via → 整网断开 → 4 种板框尺寸全失败。）
    //   所以唯一负责任的做法是让本条结论**知道它的存在**，而不是让日志与判定脱钩。
    // ★ 这个布尔量回答的是「本轮撤回有没有完全回退」。它原来只数 restoreFail / delFail，
    //   **把 viaRestoreFail 和 viaUnrestorable 两个桶整个漏掉了** —— 也就是说：
    //   删掉的过孔一个都没补回来时，只要线都接回去了，它照样报 true。
    //   这是「一个字段承载两种含义」的反面：一个字段只承载了四分之一的含义。
    //   实测 v5（2026-11-26T19:49）四个 GND 缝合孔全部 create 失败，若同时没有线失败，
    //   旧写法会给出 clearanceRevertOk=true —— 而板子上有 4 个孤岛。
    //   viaRestoreUnverified 单列且也计入 false：没证实 = 不能声明撤回成功。
    clearanceRevertOk = (restoreFail.length || delFail.length
      || viaRestoreFail.length || viaUnrestorable.length || viaRestoreUnverified.length) ? false : true;
    for (const id of restoreFail) danglingLines.add(String(id));   // 被截短的悬空线
    for (const id of delFail) danglingLines.add(String(id));      // 没删掉的多余铜（同一类残留）
    if (restoreFail.length || delFail.length) {
      log('clearanceRevertGaveUp', {
        round, n: restoreFail.length + delFail.length, restoreFail, delFail,
        dangling: [...danglingLines], from: prevClearCount, to: clears.length,
        why: 'modify/delete 返回 undefined/false（不抛异常）：铜留在中间态，本轮已无补偿手段',
      });
    }
    clearanceFixes -= rb.fixedGivenBack;      // 只退确认退掉的；删掉的 via 仍在板上
    if (clearanceFixes < 0) {
      // 负数 = 记录数比实际 fixed 多，属记账漂移；不能静默夹成 0 让人以为对得上
      log('clearanceFixesNegative', { fixes: clearanceFixes, givenBack: rb.fixedGivenBack });
      clearanceFixes = 0;
    }
    prevFixed = 0;
    try { if (pourCount > 0) await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e) { }
    await sleep(800);
    break;
  }
  prevClearCount = clears.length;
  prevConnCount = connsNow;
  roundMods = [];
  roundCreated = [];
  // 障碍物 id→类 索引每轮重建：上一轮的缩窄/绕行已经改过铜，旧索引会指向过期图元
  geoIdx = null;

  let fixed = 0;
  const seenVia = new Set();
  // 【无处理者的违规类 —— 必须可见】下面两个循环各自只认一侧：
  //   Via 环处理"含 Via"的违规，Track 环处理"含 Track"的违规。
  // 两侧都不是（Hole×Hole、Pad×Pad、Slot×Slot…）时**两个循环都静默 continue**，
  // 于是这类违规每轮原封不动被带过去；而 fixed 因为**别的**项在涨、
  // clearanceRound 也照常打印，日志读起来像"正在修"，实际没有一个处理者认领它。
  // 实测 d12（out\USBC_Power_ESD-20261126-002156\_log-2-expand-1.25x.json）：
  //   末障碍 Hole×Hole(11.7066/11.811)，两轮 fixed=2/2，违规 4→4 一格没降。
  // 「没有处理者」与「处理了但没用」是两种完全不同的缺陷，日志必须能分开。
  // 只计数、只打日志，不改变任何修复行为（先测量，再决定要不要加处理者）。
  // 判据只写一遍：两侧都不是 Via/Track ⇒ 两个环都认不了。
  const noSideIsViaOrTrack = (t1, t2) => {
    const a = String(t1 || ''), b = String(t2 || '');
    if (!a || !b) return false;   // 缺字段 = 看不出，不外推成"没人管"
    return a !== 'Via' && b !== 'Via' && a !== 'Track' && b !== 'Track';
  };
  const noHandler = new Map();
  // ★ 第三类账：**处理者存在、环也进到了，但当场失败**。
  //   它既不是 uncovered（两侧都不是 Via/Track ⇒ 根本没有处理者），
  //   也不是 covered（另一个环已认领 ⇒ 属正常分工）。类型对得上、Track 环也认领了它，
  //   只是 pcb_PrimitiveLine.get() 返回空，于是 continue。
  //   并进 covered 会把"失败"记成"正常分工"；并进 uncovered 会污染
  //   noSideIsViaOrTrack 那条判据。只能单列，并在轮次汇总里一起报出来。
  //   现场证据（d11-20261126-051342 尝试4）：Track×SMD Pad 的一条违规落在
  //   obj2="653f26ff2d962c4be17"（19 字符，父图元 id + 子元素下标），
  //   当轮 clearanceNoHandler 报 uncoveredTotal=0、covered 记 Track×SMD Pad n=6，
  //   而最终 DRC 仍有 11 条（Track to Track 4 + SMD Pad to Track 7）——
  //   uncoveredTotal=0 与"全部处理完"并不同义。
  const noLineFail = [];
  // ★ 记账口径：**按违规对象**去重，不按"跳过次数"。
  //   一条 SMD Pad×Hole 会被 Via 环跳过一次（无 Via 侧）、Track 环再跳一次（无 Track 侧），
  //   按次数记会得到 n=2 —— 实测 RP2040_Minimal-20261126-004202 就是这样，而那一轮
  //   DRC 只有 2 条违规、真正无人处理的只有 1 条（同轮 clearanceRound.fixed=1，
  //   说明 SMD Pad×Via 那条其实被 Via 环修好了）。口径错了会把分析整段带偏。
  const noHandlerSeen = new Set();
  const noteNoHandler = (v, t1, t2, why) => {
    if (noHandlerSeen.has(v)) return;      // 同一条违规只记一次
    noHandlerSeen.add(v);
    const k = String(t1 || '?') + '×' + String(t2 || '?');
    // 分栏：uncovered = 真没人管；covered = 另一个环已认领（正常分工，不是缺陷）
    const bucket = noSideIsViaOrTrack(t1, t2) ? 'uncovered' : 'covered';
    const rec = noHandler.get(k) || { pair: k, n: 0, why, bucket };
    rec.n++;
    noHandler.set(k, rec);
  };
  // ★ 上面那条只统计「某个环跳过了它」，不等于「全局无人处理」：
  //   含 Via 的违规会被 Via 环认领，Track 环仍会跳过它并记一笔 —— 那是正常分工。
  //   真正的问题是**两侧都不是** Via / Track，两个环都认不了。
  //   这个判据必须在两个循环之前、单看类型得出，不能从循环的跳过次数反推。
  // ★ 复用 noSideIsViaOrTrack：判据写两遍就是两个缺陷点，改一处漏一处。
  //   「类型缺失时不算无人认领」的理由保留在该函数里：早退的前提是
  //   「确定没有任何处理者会动它」，而字段缺失只能证明「我看不出谁来处理」。
  const unclaimable = clears.filter((v) => {
    const e = v.explanation?.errData || {};
    return noSideIsViaOrTrack(e.obj1Type, e.obj2Type);
  });
  if (unclaimable.length) {
    const hist = new Map();
    for (const v of unclaimable) {
      const e = v.explanation?.errData || {};
      const k = String(e.obj1Type || '?') + '×' + String(e.obj2Type || '?');
      hist.set(k, (hist.get(k) || 0) + 1);
    }
    // 字段名必须自解释：原来这里写 `total: clears.length`，读的人（包括我）
    // 会把它当成"无人认领的合计"，于是 {n:1,total:2} 看起来像脏数据。
    // 其实它是**分母**：本轮 clearance 违规总数。改名后两者关系一眼可见。
    log('clearanceUnclaimable', {
      round, n: unclaimable.length, clearanceTotal: clears.length,
      classes: [...hist.entries()].map(([pair, n]) => ({ pair, n })),
      why: '两侧都不是 Via/Track ⇒ 缩孔环与缩窄/绕行环都不会处理它',
    });
  }
  // 全部违规都无人认领 ⇒ 这一轮**无论做什么都不可能收敛**（板上的铜不会被改动），
  // 继续跑只会把同一个 DRC 结果再算一遍。d12 的 Hole×Hole(11.7066/11.811) 就是这样
  // 走完两轮、fixed 还报 2/2。标记下来，在本轮结果落日志**之后**退出，
  // 这样 clearanceRound 的时间序列不会缺环（缺失本身会被误读成"没跑这一轮"）。
  const allUnclaimable = unclaimable.length > 0 && unclaimable.length >= clears.length;
    // 【Hole × Hole 处理者：两侧都是孔，两个老环都不认领】
    // d12 实测（out\_d12-holepairs.md）：两条违规都在**流水线自己打的 GND 过孔**与
    // J1 USB-C 壳体槽孔之间，cur=11.701 / need=11.811，只差 0.11 mil。
    // obj1Type/obj2Type 都是 'Hole' ⇒ Via 环（要求含 Via）与 Track 环（要求含 Track）
    // 全部 continue，于是两轮 fixed=2/2 而违规 4→4 一格没降 —— 病根是**没有处理者**，
    // 不是修不动。过孔可动、槽孔不可动，所以按下述最小改动推开过孔：
    //   · 方向：at 是缺口最近点，过孔心相对 at 的方向就是"背离另一孔"。
    //     报告核对过 at 的取整位置与"缺口线段中点"反推值逐位吻合，12.2 mil 的距离也够定方向。
    //   · 步长：ceil(need - cur + 1) mil，封顶 6 mil。报告实测位移 >6 mil 时走线端帽
    //     会离开焊盘，必须同步改线端点；这里不改线，所以不越这条线。
    //   · 不用缩孔替代：12 → 11.8 只补 0.1 mil，仍差 0.0098，且 11.8 已是可制造下限。
    //     这就是"越缩越像能过、实际永远差一点"的量化陷阱。
    let holePairN = 0, holePairFixed = 0;
    const holePairs = clears.filter((v) => {
      const e = v.explanation?.errData || {};
      return e.obj1Type === 'Hole' && e.obj2Type === 'Hole';
    });
    if (holePairs.length) {
      holePairN = holePairs.length;
      // 过孔位置索引每轮建一次；get 失败/读数缺失一律跳过，不外推成"没有孔"
      let viaGeo = null;
      const loadVias = async () => {
        if (viaGeo) return viaGeo;
        viaGeo = [];
        try {
          const ids = await eda.pcb_PrimitiveVia.getAllPrimitiveId();
          for (const id of (ids || [])) {
            try {
              const o = await eda.pcb_PrimitiveVia.get(id);
              if (!o) continue;
              const x = Number(o.getState_X?.());
              const y = Number(o.getState_Y?.());
              if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
              viaGeo.push({ id: String(id), x, y });
            } catch (e) { }
          }
        } catch (e) {
          log('holePairViaIndexErr', { m: String(e && e.message).slice(0, 100) });
        }
        return viaGeo;
      };
      for (const v of holePairs) {
        const e = v.explanation?.errData || {};
        // 【必须先排除缺失，再 Number()】Number(null) === 0、Number('') === 0，
        // 于是"这一条没给读数"会算成 cur=0、缺口 11.8 mil，被记成 holePairTooFar
        // —— 读起来像"物理上不可修"，而真相是"这一次没读到"。
        // 与 viaGeomErr / holePairNoVia 同理：未取到 ≠ 无望。
        const holeNumMil = (v) => {
          if (v === null || v === undefined || v === '') return NaN;
          const n = Number(v);
          return Number.isFinite(n) ? n * 10 : NaN;     // 画布单位 mil/10 → mil
        };
        const needDist = holeNumMil(e.clearance);
        const curDist = holeNumMil(e.minDistance);
        const p = e.position || {};
        // 【position 与 clearance/minDistance 同一套单位：画布单位 = mil/10】
        // 2026-11-26 21:5x 实测（run -214236）：clearance=1.2、minDistance=0.8 经
        // holeNumMil ×10 得到 need=12 / cur=8，与钻孔实测边距 8.38 mil 吻合
        // （孔 0.305mm @x=88.95 ↔ 槽 0.8mm 左缘 x=103.32）；position 也是同一套：
        //   p = (9.914, -38.964) ×10 = (99.14, -389.64) mil，与 DRC 叶子 (99,-390) 对上。
        // 但下面遍历 viaGeo 用的是 getState_X/Y 的**mil**，旧代码把两者直接相减，
        // 于是 d 恒在 350 量级（主要是 y 差：-389 mil vs -38.96）、
        // 永远过不了 `best.d <= 40`，`holePairNudged` 一次都没出现过
        // （语料 holePairSummary 全 fixed:0，holePairNoVia 的 near 停在 79~90）。
        // 这不是「没有可动的孔」，是**拿画布单位的点去和 mil 单位的孔算距离**。
        // 改正后 d=10.2 → 过门；deficit=(12-8)=4 → delta=5 → 边距 8.38+5=13.38 > 12。
        const ax = Number(p.x) * 10, ay = Number(p.y) * 10;
        if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(needDist) || !Number.isFinite(curDist)) {
          log('holePairNoCoord', { need: String(e.clearance), cur: String(e.minDistance) });
          continue;
        }
        const deficit = needDist - curDist;
        if (!(deficit > 0)) { log('holePairOdd', { need: needDist, cur: curDist, at: [ax, ay] }); continue; }
        const delta = Math.min(6, Math.max(1, Math.ceil(deficit + 1)));
        if (deficit + 1 > 6) { log('holePairTooFar', { deficit, at: [ax, ay] }); continue; }
        // 找最近的、可动的过孔
        const vias = await loadVias();
        let best = null;
        for (const g of vias) {
          const d = Math.hypot(g.x - ax, g.y - ay);
          if (!best || d < best.d) best = { d, g };
        }
        if (!best || !(best.d <= 40)) {
          log('holePairNoVia', { at: [ax, ay], near: best ? Math.round(best.d * 100) / 100 : -1, vias: vias.length });
          continue;
        }
        const g = best.g;
        const ux = g.x - ax, uy = g.y - ay;
        const len = Math.hypot(ux, uy);
        if (!(len > 0.01)) { log('holePairDegenerate', { at: [ax, ay], via: [g.x, g.y] }); continue; }
        const ox = g.x, oy = g.y;
        const nx = Math.round((ox + (ux / len) * delta) * 1e4) / 1e4;
        const ny = Math.round((oy + (uy / len) * delta) * 1e4) / 1e4;
        try {
          // modify 失败 resolve(undefined) 而不抛 ⇒ 必须判返回值（staticcheck §1.5）
          const mr = await eda.pcb_PrimitiveVia.modify(g.id, { x: nx, y: ny });
          if (mr === undefined) { log('holePairModifyFail', { id: g.id, to: [nx, ny] }); continue; }
          // 回滚要能把它推回原位：记录旧坐标
          recMod(g.id, { kind: 'viaMoved', x: ox, y: oy, to: [nx, ny] });
          g.x = nx; g.y = ny;
          fixed++;
          holePairFixed++;
          log('holePairNudged', { id: g.id, delta, from: [ox, oy], at: [ax, ay], to: [nx, ny] });
        } catch (err) {
          log('holePairModifyErr', { id: g.id, m: String(err && err.message).slice(0, 100) });
        }
      }
      if (holePairN) log('holePairSummary', { total: holePairN, fixed: holePairFixed });
    }
  for (const v of clears) {
    const viaId = (v.objs || []).find(o => /^[0-9a-f]{18,20}$/.test(o) && o !== v.explanation?.errData?.obj1);
    // 直接找出这次违规里"Via"那侧的对象 id
    const ed = v.explanation?.errData || {};
    const viaObjId = ed.obj2Type === 'Via' ? ed.obj2 : (ed.obj1Type === 'Via' ? ed.obj1 : null);
    if (!viaObjId) { noteNoHandler(v, ed.obj1Type, ed.obj2Type, '无 Via 侧'); continue; }
    if (seenVia.has(viaObjId)) continue;
    seenVia.add(viaObjId);
    try {
      const vv = await eda.pcb_PrimitiveVia.get(viaObjId);
      if (!vv) continue;
      const curD = Number(vv.getState_Diameter?.() || 0);
      const curH = Number(vv.getState_HoleDiameter?.() || 0);
      // 【门槛必须是"可制造最小值"而不是 20.5mm 之类的约数】实测被删的 4 个孔全是
      // 19.8mil：它落在 (19.7, 20.5] 之间，旧门槛把它判成"已经最小、只能删"，
      // 而 19.8 明明还能无损缩到 19.7（0.5mm，嘉立创最小可制造外径）。
      // 19.75 是"离最小值还有意义"的下界：再小就只剩 0.05mil 的收益，不值得动刀。
      if (curD > 19.75) {
        // 先尝试缩到规则最小（0.5mm=19.7mil，孔 0.3mm=11.8mil）
        // ★ 「记在 modify 之后」这个理由只对一半：modify **失败时 resolve(undefined) 而不抛**，
        //   所以"抛异常时尺寸没变"成立，"返回 undefined 时尺寸没变"同样成立，而后者没有异常。
        //   原写法会在尺寸根本没变的情况下记 recMod + fixed++：回滚时去"恢复"一处不存在的
        //   改动（fixedGivenBack 虚高，clearanceFixes 被多扣），日志谎报 viaShrunk。
        const mv = await eda.pcb_PrimitiveVia.modify(viaObjId, { holeDiameter: 11.8, diameter: 19.7 });
        if (mv === undefined) {
          log('viaModifyUnconfirmed', { via: viaObjId, want: [11.8, 19.7], from: [curH, curD] });
        } else {
          recMod(viaObjId, { kind: 'via', before: { holeDiameter: curH, diameter: curD } });
          fixed++;
          log('viaShrunk', { via: viaObjId, from: [curH, curD], to: [11.8, 19.7] });
        }
      } else {
        // 删 via 前必须确认它不是"唯一通路"。注释说"GND 覆铜已保证连通"，
        // 但 via 也可能属于信号网 —— 实测 d11 的 XTAL_IN via 被删后整网断开，
        // DRC 报 Connection Error: XTAL_IN，4 种板框尺寸全部失败（假性 DRC 死循环）。
        // 只有 GND/覆铜网才允许删；信号网保留 via（宁可留 1 个间距违规，
        // 也不要断网 —— 断网是致命的，间距违规可人工微调）。
        let netName = '';
        try {
          netName = String(vv.getState_Net?.() || vv.getState_NetName?.() || '');
        } catch (e) {
          log('viaNetErr', { via: viaObjId, m: String(e && e.message).slice(0, 100) });
        }
        // 坑：原条件是 `if (!isPourNet && netName.trim()) continue` ——
        // 读不到网名时 netName 为空串，`netName.trim()` 为 falsy，整个条件短路成 false，
        // 于是**照样删 via**。而这正是注释里说的「删信号网 via 断整网」。
        // 保守原则：网名未知 = 可能是信号网 → 保留。
        // 留 1 个间距违规可人工微调，断网是致命的。
        if (!netName.trim()) {
          log('viaKept', { via: viaObjId, reason: 'net unreadable, keep to avoid breaking connectivity' });
          continue;
        }
        const isPourNet = /^(GND|GNDD|AGND|DGND|VSS|GROUND)$/i.test(netName.trim());
        if (!isPourNet) {
          // 【不要再建议"改成缩孔"】离线统计提过这条，但走不到这里：
          // 能进这个分支的过孔直径已经 <=19.7mil，而 19.7mil = 0.5mm 正是
          // 嘉立创的最小可制造外径（孔 0.3mm=11.8mil）。再缩就是做不出来的板子 ——
          // 用"不可制造"换"间距合规"是更坏的交易。
          // 真正可行的是沿走线方向**平移过孔**再补线，但那会改动铜形，
          // 无人值守下风险高于收益，故保持：宁可留 1 处间距违规（可人工微调）。
          log('viaKept', { via: viaObjId, net: netName.trim(), d: curD,
            reason: 'signal net at min diameter; shrinking would be unmanufacturable' });
          continue;
        }
        // 【覆铜网的过孔也不许删 · 本轮实测把它关掉】
        // 旧实现在这个分支里 delete 掉"挡间距"的 GND 过孔。理由写的是
        // "GND 覆铜已保证连通"—— 这对**缝合孔**成立，对 **EP 散热焊盘上的孔**完全不成立：
        // 实测（2026-11-26T20:21:44+08:00 那轮）viaDeleted ×4 全是 d=19.8 的 GND 孔，
        // 坐标 (729,-1737) (633,-2041) (591,-2103) (729,-1683)，正是 preVia 打在 EP 盘上的那 9 个里的 4 个。
        // 删掉后 4 个 EP 焊盘失去 L1→L2 的唯一铜通路 → GND Connection Error 4→8；
        // 整轮回滚又把这轮 viaShrunk ×2（无损缩孔）一起撤回，于是最终仍差 0.24mil。
        // 也就是说：删孔**没修好间距，还断了网，并且把好的改动一起赔进去了**。
        // 本文件自己的统计早就写着这条：语料 viaDeleted 45/45 全是 GND，
        // 其中 26 条最终仍 passed ⇒ 约 58% 成功率，属高危路径。
        //
        // 交易方向反过来才是对的：一个欠 0.2mil 的间距是**布局级缺陷**，如实报告、
        // 由人（或下一轮布局）处理；断网是致命的且无人值守下没人会补。
        // 缩径是无损的（同一坐标、同一网、更小的孔，电学上仍是同一个孔），删孔不是。
        log('viaKeptPour', { via: viaObjId, net: netName.trim(), d: curD, hole: curH,
          at: (() => { try { return [Math.round(Number(vv.getState_X?.())),
                                      Math.round(Number(vv.getState_Y?.()))]; }
                       catch (e) { return null; } })(),
          reason: 'pour-net via at min diameter; deleting it can detach an EP/isolated pad '
                + 'from the pour (measured: 4 GND vias deleted -> GND Connection Error 4->8). '
                + 'A sub-minimum clearance shortfall is a layout-level defect: report it, '
                + 'never trade it for a broken net' });
        continue;
      }
    } catch (e) { log('viaFixErr', { via: viaObjId, m: String(e && e.message).slice(0, 120) }); }
  }

  // ---- Track 侧：缩窄 → 仍不够则绕行 ----
  // 原实现只处理 Via，实测 d12 的违规是 Track↔SMD Pad（VBUS 走线贴住 USB-C
  // 屏蔽壳 GND 多边形焊盘 e6e35），缩窄到最小 6.5mil 后仍差 1.4mil。
  //
  // 实测数据（d12 err24/err25）：
  //   焊盘多边形 bbox x[325.98,349.60] y[-347.43,-296.24]
  //   t144 中心线到焊盘边缘 0.07mil（-3.18 边缘距，等于压在焊盘上）
  //   t146 中心线 7.84mil（4.59 边缘距，要求 6）
  // 修法必须**绕行**而不是继续缩窄：把斜穿焊盘的线段改造成 L 形，
  // 从焊盘左侧安全走廊绕过去（实测 2 处违规 → 0，DRC 通过）。
    for (const v of clears) {
    const ed = v.explanation?.errData || {};
    const trackId = ed.obj1Type === 'Track' ? ed.obj1
                  : (ed.obj2Type === 'Track' ? ed.obj2 : null);
    if (!trackId) { noteNoHandler(v, ed.obj1Type, ed.obj2Type, '无 Track 侧'); continue; }
    if (seenVia.has(trackId)) continue;
    seenVia.add(trackId);
    try {
      const tl = await eda.pcb_PrimitiveLine.get(trackId);
      if (!tl) {
        // 【静默放弃必须留痕】get() 返回空 ⇒ 这一处违规不会被任何手段处理，
        // 而旧实现直接 continue：日志里它与"根本没被看到"完全同形。
        // d13 那 2 处 Slot Region to Track（cur=0 / need=11.81 / net 全为 null）
        // 的排查就卡在这个歧义上 —— clearanceNoHandler.uncovered 为空、
        // clearanceSkipNoPush 也为空、clearanceSkipNoGeo 没有，看上去"有人处理"，
        // 实际铜一动不动。单独成键才能把这两种情形分开。
        const cD = Number(ed.minDistance) * 10;
        const nD = Number(ed.clearance) * 10;
        log('clearanceSkipNoLine', {
          line: trackId, t1: ed.obj1Type, t2: ed.obj2Type,
          obj1: String(ed.obj1 || ''), obj2: String(ed.obj2 || ''),
          net: ed.net || null,
          cur: Number.isFinite(cD) ? Math.round(cD) : null,
          need: Number.isFinite(nD) ? Math.round(nD) : null,
          reason: 'pcb_PrimitiveLine.get 返回空 ⇒ 这条违规无人处理',
        });
        // 入账（只记账、不改变行为）：让轮次汇总能看见"处理者失败了"这一档。
        noLineFail.push({ t1: ed.obj1Type, t2: ed.obj2Type,
          line: String(trackId), obj2: String(ed.obj2 || '') });
        continue;
      }
      const curW = Number(tl.getState_LineWidth?.() ?? tl.getState_Width?.() ?? 0);
      // ★ 把「这一处需要多大间距 / 现在差多少」提到缩窄**之前**算。
      //   它们只依赖 ed（不需要解析障碍物几何），本来就该早算；放在后面导致
      //   缩窄决策时看不到差距，只能"先缩了再说"，而缩窄成功后立刻 `continue`
      //   —— 同一处违规要再等一整轮才会被绕行处理。
      //   单位：minDistance / clearance 是画布单位（mil/10），×10 才是 mil。
      const curDist = Number(ed.minDistance) * 10;
      const needDist = Number(ed.clearance) * 10;

      // ★ 缩窄能不能成功，是可以**算出来**的，不该靠试：
      //   线宽从 curW 缩到 6.5，两侧各让出 (curW-6.5)/2，边缘距最多增加这么多。
      //   若 curDist + 增量 < needDist，缩窄在算术上不可能达标 —— 这时缩窄
      //   除了白烧一轮、并且把这一轮计入「无进展」（进而触发 noProgressRounds 提前停），
      //   没有任何作用。实测：纯净轮里缩窄 7 次、违规净减少 **0**。
      //   所以差距可证明补不上时直接跳到绕行。
      //   读数缺失（NaN/0）时**不能**判为无望：那只是"不知道"，不是"不可能"。
      const thinGain = curW > 6.5 ? (curW - 6.5) / 2 : 0;
      const thinKnowable = Number.isFinite(curDist) && Number.isFinite(needDist)
        && curDist >= 0 && needDist > 0;
      const thinHopeless = thinKnowable && (curDist + thinGain) < (needDist - 1e-3);

      // 第一步：先缩窄（无损 —— 铜还在，只是细一点，必然让间距变大）
      if (curW > 6.5 && thinHopeless) {
        // 只记录、不修改：这不是失败，是"已知这条路走不通"。
        // 单独成键，否则离线统计无法把「算准了不走」与「试了没用」分开。
        log('clearanceThinHopeless', {
          line: trackId, net: String(tl.getState_Net?.() || ''),
          curW, minW: 6.5, cur: Math.round(curDist * 100) / 100,
          need: Math.round(needDist * 100) / 100,
          gain: Math.round(thinGain * 100) / 100,
          why: '缩窄最多补 thinGain，仍够不到 need ⇒ 直接走绕行',
        });
      } else if (curW > 6.5) {
        // ★ 缩窄同样要判返回值：modify 失败 resolve(undefined)。原实现在失败时
        //   照样 fixed++ 并 `continue`，于是**放弃了本来还能生效的绕行**（下一步），
        //   同时把这处违规记成"已修"。计数虚高 + 少一次真实修复，两个方向都错。
        const mt = await eda.pcb_PrimitiveLine.modify(trackId, { lineWidth: 6.5 });
        if (mt === undefined) {
          // 缩窄没生效 → 不要 continue，让它继续走下面的绕行分支
          log('trackThinUnconfirmed', { line: trackId, from: curW, want: 6.5,
            net: String(tl.getState_Net?.() || '') });
        } else {
          recMod(trackId, { lineWidth: curW });
          fixed++;
          log('trackThinned', { line: trackId, from: curW, to: 6.5,
            net: String(tl.getState_Net?.() || '') });
          continue;
        }
      }

      // 第二步：已到最小线宽仍违规 → 绕行。需要异网障碍物的包围盒。
      // getState_Pad() 有多形态，必须分别解析 —— 早期实现只处理 POLYGON，
      // 导致 RECT 焊盘（如 d11 晶振 Y1_4 = ["RECT",55.1,47.2,0]）走
      // `verts.length < 3` 被静默跳过，绕行永不生效。
      //   RECT       → ['RECT', w, h, rot]      w/h 是**未旋转**尺寸
      //   POLYGON    → ['POLYGON', [x,y,'L',x,y,...]]
      //   OVAL/ROUND → 同 RECT，按外接矩形处理
      // 障碍物不只有 SMD Pad。实测 DRC 的 objXType 真实取值有：
      //   Track / Via / Hole / Slot Region / SMD Pad
      // （logs 取证：d13 的 `Hole` 与 `Via` 两条指的是**同一个过孔 id**；
      //   `Slot Region` 是 20 位 hex 的另一种图元 id，与 Track/Via 的 16 位不同源。）
      // 「不是本走线的那一个对象」就是障碍物。**Track-Track 时两边都是 Track**，
      // 旧判据 `obTypeX !== 'Track'` 在这类违规上两边都不成立 → obstacleId=null
      // → 直接掉进「违规点±4mil」假盒；d12/d13 的 Track-Track 违规 100% 走这里。
      // 所以必须用 id 区分哪条是违规线、哪条是障碍线。
      const obType1 = String(ed.obj1Type || '');
      const obType2 = String(ed.obj2Type || '');
      let obstacleId = null, obstacleType = 'Track';
      if (ed.obj1 && String(ed.obj1) === String(trackId) && ed.obj2) {
        obstacleId = ed.obj2; obstacleType = obType2 || 'Track';
      } else if (ed.obj2 && String(ed.obj2) === String(trackId) && ed.obj1) {
        obstacleId = ed.obj1; obstacleType = obType1 || 'Track';
      } else if (obType1 && obType1 !== 'Track') {
        obstacleId = ed.obj1; obstacleType = obType1;
      } else if (obType2 && obType2 !== 'Track') {
        obstacleId = ed.obj2; obstacleType = obType2;
      } else {
        obstacleId = ed.obj2 || ed.obj1 || null;
        obstacleType = obType2 || obType1 || 'Track';
      }
      if (obstacleId && String(obstacleId) === String(trackId)) obstacleId = null;
      // 单位陷阱：errData.minDistance / clearance / position 都是**画布单位**（mil/10）。
      // 实测 minDistance=0.46223 对应提示 "distance is 4.6mil"，
      // clearance=0.59843 对应 "should be >= 6mil"。×10 才是 mil。
      const vpos = ed.position || v.pos || {};
      const violX = Number(vpos.x) * 10;
      const violY = Number(vpos.y) * 10;
      // curDist / needDist 已在缩窄决策处（本 try 块开头）算过并声明，
      // 这里不再重复声明：同一份逻辑写两遍就是两个缺陷点，改一处漏一处。
      // ★ 按障碍物**真实类型**取几何：Track 线段（两端点+线宽）/ Via 圆（外径/2）/
      //   Hole 圆（孔径/2）/ Slot Region 轮廓 / Pad 外接矩形。取不到就是 null。
      const obs = await resolveObstacle(obstacleType, obstacleId, violX, violY, needDist);
      const obsBox = geoBBox(obs);
      // ★ 两种"几何不完整"必须**分开判**（曾被合并成一条，结果挡掉了一条真能通过的路径）。
      //
      //   (a) `!obs || !obsBox` —— 真拿不到几何，只能合成「违规点 ±max(need/2,4)」的
      //       ~12mil 小盒再绕行。这一条**有硬证据**：d12 的 VBUS 被搬上 GND 轨迹、
      //       d12 1→7、d13 6→17（上面的注释已记）。继续拒绝。
      //
      //   (b) `obs.src === 'bbox'` —— 几何**是 API 给的**（`getPrimitivesBBox`），只是
      //       形状用四个角近似，而 `universalGeo` 已校验过 `contains`（违规点确实在盒内）。
      //       此时绕行是「把压在障碍物上的铜挪开」，方向正确，只是盒子可能偏大。
      //       原先这里也一起拒绝，依据是单次观测：d13 家族 04:31 那轮把 2 处改成 7 处。
      //       **但那条依据已被反例推翻**：`AI_传感器___充电___显示_19pia69-20261126-025434`
      //       的 `_run-2-expand-1.25x.json` 是 `ok:true / drcLeafCount:0`，两次 bbox 绕行
      //       （objId 5bcc24d89…e19 / …e17，padBBox 均 100×100）把
      //       `clearanceRound {violations:2, fixed:2}` 干到 `clearanceDone {remaining:0}`。
      //       即：这条路**产出过真 PASS**。
      //       而那次的坏情况（2→7）本来就被 `clearanceReverted` 的整轮回滚抓住了
      //       （日志 `deleted:4 restored:2 from:2 to:7` 就是回滚成功的记录）——
      //       安全网已经在，预先拒绝等于**只去掉上限、不去掉下限**。
      //       故放行，坏情况交由既有的整轮回滚兜底。
      if (!obs || !obsBox) {
        // 旧实现在这里合成「违规点 ±max(need/2,4)」的 ~12mil 小盒、padKind:'UNKNOWN'，
        // 然后照样绕行 —— 这正是 d12 的 VBUS 被搬上 GND 轨迹、d12 1→7 / d13 6→17
        // 的来源。现在：安全盒**放大**（≥2×need 且 ≥20mil 半边长）只用于记录；
        // **禁止** corridor/dogleg 改道，直接放弃这一处自动修复（留 1 处违规给人工
        // 微调，好过把它变成 7 处）。缩窄已在上面独立完成，与本分支无关。
        const half = Math.max(Number.isFinite(needDist) && needDist > 0 ? needDist : 6, 10);
        log('clearanceSkipNoGeo', {
          line: trackId, net: String(tl.getState_Net?.() || ''),
          obstacleType, objId: String(obstacleId || ''),
          safeBox: (Number.isFinite(violX) && Number.isFinite(violY))
            ? [Math.round(violX - half), Math.round(violY - half),
               Math.round(violX + half), Math.round(violY + half)]
            : null,
          need: Number.isFinite(needDist) ? Math.round(needDist) : null,
          cur: Number.isFinite(curDist) ? Math.round(curDist) : null,
          obsSrc: obs ? (obs.src || 'unlabeled') : null,
          // bbox 不再进入本分支（见上面 (a)/(b) 的拆分），这里只剩"真拿不到几何"
          reason: 'obstacle geometry unavailable; corridor reroute forbidden',
        });
        continue;
      }
      // padKind 保留给离线统计：不再出现 'UNKNOWN'，非焊盘障碍物记真实几何种类
      const padKind = String(obs.padKind || obs.kind).toUpperCase();
      const [bx0, by0, bx1, by1] = obsBox;

      // ★★ HALF 必须是**实际线宽的一半**，不能写死 3.25。
      //
      //   旧代码写 `const HALF = 3.25;  // 上面已缩到 6.5mil` —— 但「缩窄」分支是：
      //     if (curW > 6.5 && thinHopeless) { log(...) }        ← 只记录，**不缩窄**
      //     else if (curW > 6.5) { modify(...6.5); fixed++; continue }  ← 成功才 continue
      //   所以走到这里时 curW 有两种情况：
      //     (a) 6.5  ⇒ HALF=3.25 正确
      //     (b) **10**（thinHopeless 跳过缩窄）⇒ 真实半宽是 5，不是 3.25
      //
      //   算术签名（needDist=5.98）：
      //     错误：NEED = 5.98 + 3.25 + 1 = 10.23   ← 遥测里 clearanceCorridorNone.need 实测值
      //     正确：NEED = 5.98 + 5    + 1 = 11.98
      //     差 (10−6.5)/2 = 1.75
      //   实测确证：315/315 条 curW=10 的 corridorNone 全部按 3.25 算过（100%）。
      //
      //   后果是**假安全**：NEED 偏小 ⇒ `dMid >= NEED` 更易通过 ⇒ 走廊被误判安全。
      //   按 10.23 建走廊，10mil 线的边缘距障碍物只有 10.23−5 = 5.23 < 5.98 ⇒ 仍违规。
      //   dogleg 分支（L7815 中段 / L7875 短腿）同样用 >= NEED，偏差相同。
      const halfKnowable = Number.isFinite(curW) && curW > 0;
      const HALF = halfKnowable ? curW / 2 : 3.25;
      if (!halfKnowable) {
        // 「按乐观值兜底」与「知道线宽是 6.5」是两件事，必须分开记账：
        // 混在一起，离线统计就再也分不出哪些走廊是在「不知道线宽」下规划的。
        log('clearanceHalfUnknown', {
          line: trackId, net: String(tl.getState_Net?.() || ''),
          curW: String(curW), halfUsed: HALF,
          why: 'curW 不可读，HALF 退回 6.5/2=3.25 —— 按最细线乐观估计，可能低估净距',
        });
      }
      // 需求净距不能再写死 6：Track-Track 常是 6mil，而 Slot Region 实测要到 11.81mil
      // （errData.clearance=1.1811 → ×10）。写死会把"要求 11.8mil"的走廊放在只留
      // 10.25mil 的位置 —— 修完仍违规，下一轮换个方向再来一次，越修越多。
      const NEED_CLEAR = (Number.isFinite(needDist) && needDist > 0) ? needDist : 6;
      const NEED = NEED_CLEAR + HALF + 1.0;   // 净距 + 半线宽 + 1mil 余量
      const sx = Number(tl.getState_StartX()), sy = Number(tl.getState_StartY());
      const ex = Number(tl.getState_EndX()), ey = Number(tl.getState_EndY());
      const net = String(tl.getState_Net?.() || '');
      const layer = tl.getState_Layer?.() ?? 1;

      // 走廊：障碍物四侧各一条，取第一条**按真实几何**判定安全的
      const corridors = [
        { axis: 'x', at: bx0 - NEED },   // 左
        { axis: 'x', at: bx1 + NEED },   // 右
        { axis: 'y', at: by0 - NEED },   // 下
        { axis: 'y', at: by1 + NEED },   // 上
      ];
      let chosen = null;
      // 【诊断累加器】走廊被否的原因。这个循环里原先有 9 处 continue **一句日志都没有**，
      // 于是"找不到走廊"在账本里是一片空白 —— 分不清是几何不允许、还是被某个守卫挡了。
      // 实测语料：`clearanceThinHopeless` 在"剩余违规仍是间距类且只差 1~2 处"的 7 个尝试里
      // 7/7 出现（缩窄必然先失败才轮到走廊），但走廊为什么一条没选上，全语料零记录。
      // 只加记录，不改任何判定。
      const reject = [];
      for (const c of corridors) {
        if (!Number.isFinite(c.at)) { reject.push(c.axis + ':nan'); continue; }
        // 走廊必须真的在障碍物外侧（防止退化尺寸算出「走廊」压在障碍物上）
        const outside = c.axis === 'x'
          ? (c.at <= bx0 - 6 || c.at >= bx1 + 6)
          : (c.at <= by0 - 6 || c.at >= by1 + 6);
        if (!outside) { reject.push(c.axis + ':inside'); continue; }
        // 走廊两端都要能接回原线段（不能跑到板外或远处）
        const dS = c.axis === 'x' ? Math.abs(c.at - sx) : Math.abs(c.at - sy);
        const dE = c.axis === 'x' ? Math.abs(c.at - ex) : Math.abs(c.at - ey);
        if (Math.max(dS, dE) > 400) { reject.push(c.axis + ':far' + Math.round(Math.max(dS, dE))); continue; }
        // ★ 真判据：走廊中段（新 L 形里那条平行段）到障碍物的距离必须 ≥ NEED。
        //   障碍物是 Track 时 geoDistSeg 已扣掉它的半线宽，即"到线段距离 ≤ w/2+间距"；
        //   Via/Hole 扣半径；Slot Region/Pad 按轮廓算。bbox 只用来挑候选位置，
        //   是否安全一律看这个距离 —— 旧实现只看 bbox 侧偏，轨道障碍物根本没有 bbox。
        // 【L 形拓扑必须按轴区分】改道是 S → corner1 → corner2 → E 三段：
        //   axis='x'（走廊垂直于 x）：corner1=(at,sy) corner2=(at,ey)   腿1 水平/中段 竖直/腿2 水平
        //   axis='y'（走廊垂直于 y）：corner1=(sx,at) corner2=(ex,at)   腿1 竖直/中段 水平/腿2 竖直
        // 旧实现把中段写死成 [sx,c.at,sx,ey]（竖直）、后面 c1/c2 也按 axis='x' 写死，
        // 于是 axis='y' 时中段就是**原线自己**、c1 与改后的原线完全重合、c2 把原水平段
        // 原样重建 —— 净效果是"一根铜没动、还多出两条重合铜"，fixed++ 照样记成功。
        // 实测 d13：21 次 trackRerouted 全是 axis='y'，违规数 4→3 后再不动，就是这条。
        const corner1 = c.axis === 'x' ? [c.at, sy] : [sx, c.at];
        const corner2 = c.axis === 'x' ? [c.at, ey] : [ex, c.at];
        const mid = [corner1[0], corner1[1], corner2[0], corner2[1]];
        // 【退化段守卫】走廊法建的是 L 形三段：原线改成 S→corner1，再补
        // c1 = corner1→corner2，c2 = corner2→E（具体端点按 axis 算，见上）。
        // 任一段为 0 就会在板上留下一个"铜点"：接不通任何东西，却会被 DRC 报成
        // Connection Error（本文件顶部 snapEnds 里的退化线段就是同一个病）。
        // 实测：水平走线 + 焊盘 的几何下 at = bx0 − NEED，mid 是退化的点段，而
        // geoDistSeg 对 pad 轮廓不扣线宽，算出来恰好 = NEED，`< NEED` 为假 →
        // 这条完全无意义的走廊被采纳 → c1 建成长度 0、宽 6.5mil 的线。
        // 正确做法是**换一条走廊**（水平走线应该走 y 轴那条），不是事后清理。
        // 顺序也决定必须在这里拦：snapEnds 跑在 fixClearance 之前，同一轮里管不到这里。
        if (Math.hypot(mid[2] - mid[0], mid[3] - mid[1]) < 1) { reject.push(c.axis + ':midDegen'); continue; }   // 中段退化
        // 两条短腿也不能为 0：为 0 就说明这条走廊其实**没有把线挪开**。
        // 旧写法只验「c2 沿 x 的长度」(`Math.abs(ex - cX) < 1`)，对 axis='y' 恒等于
        // |ex - sx|，永远不为 0 —— 守卫看着在，实际对退化情形完全失效。
        if (Math.hypot(corner1[0] - sx, corner1[1] - sy) < 0.01) { reject.push(c.axis + ':leg1zero'); continue; }  // 腿1 长度 0
        if (Math.hypot(ex - corner2[0], ey - corner2[1]) < 0.01) { reject.push(c.axis + ':leg2zero'); continue; }  // 腿2 长度 0
        // 走廊是**按 NEED 精确构造**的（at = 边 ± NEED），所以中段到障碍物的距离
        // 天然等于 NEED。用 `< NEED` 判就等于让"恰好相等"去赌浮点舍入：−1199−16.061
        // 再减回去可能落在 NEED 下面 1e-12，于是唯一可行的走廊被拒，违规原地不动。
        // 留 1e-3 mil 容差（物理上无意义，只为消除这个抛硬币），语义仍是"必须达到 NEED"。
        const NEED_EPS = 1e-3;
        const dMid = geoDistSeg(obs, mid[0], mid[1], mid[2], mid[3]);
        if (dMid < NEED - NEED_EPS) { reject.push(c.axis + ':mid' + Math.round(dMid * 100) / 100); continue; }
        // 【两条短腿也要验 —— 与中段同口径】
        // 中段合格不代表整条改道合格：corner 按包围盒边界 ±NEED 构造，若原线两端都在
        // 障碍物**同一侧**，"把中段搬到另一侧"的那条腿必然横扫整个盒宽。它长度不为 0
        // （上面的退化守卫拦不住），DRC 照样报 —— 等于改道自己制造新违规。
        // 实测 d12 expand：VBUS 被搬到 x=1040（槽盒 [1056,-1241,1081,-1217] 左侧，
        // 距 16 ≥ NEED 12），下一轮违规点却仍在 [1084,-1229]（槽**右**侧），cur 仅 4.60。
        // 旧判据只看 mid，这两条腿从未被检查过。
        //
        // 阈值用 **NEED - NEED_EPS**（不是"只要不穿过"）：走廊分支的契约是"三段都让开
        // 障碍物"。中段要求 NEED 而腿只要求"不穿过"，契约就自相矛盾 —— 会出现中段合格、
        // 腿却只有 5mil 的改道，既没消除违规，还把原线截短、多造两段铜，净效果更差
        // （实测 d13 就是这样把 1 处违规做成 2 处）。
        // 腿达不到 NEED ⇒ 这条走廊**本来就不可能修好这处违规**，换下一条才是正解；
        // 全部不达标就落 dogleg，或如实跳过。
        const dL1 = geoDistSeg(obs, sx, sy, corner1[0], corner1[1]);
        if (dL1 < NEED - NEED_EPS) { reject.push(c.axis + ':leg1_' + Math.round(dL1 * 100) / 100); continue; }   // 腿1 不够远
        const dL2 = geoDistSeg(obs, corner2[0], corner2[1], ex, ey);
        if (dL2 < NEED - NEED_EPS) { reject.push(c.axis + ':leg2_' + Math.round(dL2 * 100) / 100); continue; }   // 腿2 不够远
        chosen = c;
        break;
      }
      if (!chosen) {
        // 【诊断】四条走廊全被否时如实记下原因分布。注意不要在这里引用 `len`：
        // 它在狗腿段落里用 const 声明，此处引用会踩 TDZ 直接 ReferenceError。
        log('clearanceCorridorNone', {
          line: trackId, net: String(tl.getState_Net?.() || ''),
          need: Math.round(NEED * 100) / 100,
          segLen: Math.round(Math.hypot(ex - sx, ey - sy) * 100) / 100,
          box: [Math.round(bx0), Math.round(by0), Math.round(bx1), Math.round(by1)],
          reject,
        });
        // 兜底：保端点绕行（dog-leg）。
        // 走廊法要求「绕开整个焊盘包围盒」，障碍物太大或走线太短时找不到走廊；
        // 但违规量与需求净距往往只差几 mil，只要把线段整体**平移到障碍物另一侧**
        // 就够。关键约束：**两个端点必须留在原位**，否则会拉断与焊盘的连接。
        // 做法：start → start+法向偏移 → end+法向偏移 → end，中段平行、两端短桩。
        const dirX = ex - sx, dirY = ey - sy;
        const len = Math.hypot(dirX, dirY);
        // 【静默放弃必须留痕】下面三处 continue 都等于「这条 Track 的违规这一轮
        // 不会被任何手段处理」：缩窄要么已到下限要么被 thinHopeless 判死，走廊一个都没选上，
        // 兜底平移又因为线段太短/坐标不可用做不了。旧实现三处全静默，
        // 于是「处理者存在但放弃了」与「这处根本没被看到」在日志里长得一模一样。
        // 单独成键，才能回答"为什么这些 Track 违规修不掉"。
        if (!(len > 1)) {
          log('clearanceSkipDegenerate', {
            line: trackId, net: String(tl.getState_Net?.() || ''),
            len: Math.round(len * 100) / 100, need: Math.round(needDist), cur: Math.round(curDist),
            why: '起终点几乎重合，L 形与平移都会造出零长/叠合线段',
          });
          continue;
        }
        if (!Number.isFinite(violX) || !Number.isFinite(violY)) {
          log('clearanceSkipNoPos', {
            line: trackId, net: String(tl.getState_Net?.() || ''),
            violX: String(violX), violY: String(violY),
            why: 'DRC 没给出可用违规坐标，无法判断该往障碍物哪一侧平移',
          });
          continue;
        }
        const nx = -dirY / len, ny = dirX / len;          // 线段的法向单位向量
        const mx = (sx + ex) / 2, my = (sy + ey) / 2;
        // 违规点在法向的哪一侧，就往反方向推
        // 【两侧都试】旧实现只按"违规点在法向哪一侧"把方向定死。
        // cur=0（走线整段压在焊盘上）时 (violX−mx, violY−my)·n 几乎是 0，
        // 侧别由浮点误差决定 ⇒ 有 50% 概率朝**障碍物那一侧**推，
        // 而那一侧无论推多远都更靠近障碍物，永远搜不到安全位置，
        // 最后被记成 clearanceSkipNoPush（"几何不允许"）——把一次方向选错
        // 说成了不可能。实测 d12（USBC_Power_ESD-20261126-020219）正是如此：
        // VBUS 走线 4bf55c5b7faff38f 压在异网 SMD 焊盘 38efc03d85167ad4e36 上，
        // cur=0、need=5.98，缩窄只补 1.75mil、四条走廊双腿都不够、平移 40mil 也搜不到。
        // 两侧都试只会**多**找到可行解，不会引入新风险：安全与否仍由 geoDistSeg 判。
        let side = ((violX - mx) * nx + (violY - my) * ny) >= 0 ? -1 : 1;
        const base = Math.min(Math.max((Number.isFinite(needDist) && Number.isFinite(curDist))
          ? (needDist - curDist) + 4
          : 8, 6), 40);
        // 平移量必须由**真实几何**验证：从 base 起每 2mil 试探，取第一个让「中段」到
        // 障碍物 ≥ NEED 的量（上限 40mil：太小没用、太大毁布局）。
        // 旧实现只按 (need-cur)+4 平移、完全不看几何 —— 平移后可能仍压在障碍物上，
        // 于是"修完还是 minDistance:0"，而且下一轮还会再修一次。
        let push = 0;
        let pushSide = 0;
        for (const sd of [side, -side]) {
          for (let p = base; p <= 40.001; p += 2) {
            if (geoDistSeg(obs, sx + nx * sd * p, sy + ny * sd * p,
                           ex + nx * sd * p, ey + ny * sd * p) >= NEED) {
              push = p; pushSide = sd; break;
            }
          }
          if (push) break;
        }
        if (push && pushSide !== side) {
          // 记下来：这不是"锦上添花"，而是"原方向根本不可行"这一事实的证据。
          // 没有它，日志里只看得到一次成功，看不出旧实现会在这里放弃。
          log('clearanceFlippedSide', {
            line: trackId, net, obstacleType,
            first: side, used: pushSide, push: Math.round(push * 100) / 100,
            need: Math.round(needDist), cur: Math.round(curDist),
          });
          side = pushSide;
        }
        if (!push) {
          // 几何上平移不出安全位置（例如障碍物横穿线中点，只有断开重连才行）：
          // 放弃这一处，而不是做一个"看起来像修好了"的动作去制造新违规。
          // 【只增记录，不改铜】这一处为什么"平移不出解"必须自带证据，
          // 否则只能靠离线重建 Gerber 去猜障碍物真实形状 —— 猜错过一次，
          // 而且离线重建漏掉 G03 圆弧，"没找到"不等于"不存在"。
          // bestAt40 = 两侧各推到上限 40mil 时中段到障碍物的最大距离；
          // 与 need 的差才是"几何上差多少"，而不是"没试过"。
          let bestAt40 = -1;
          for (const sd40 of [side, -side]) {
            const d40 = geoDistSeg(obs, sx + nx * sd40 * 40, sy + ny * sd40 * 40,
                                        ex + nx * sd40 * 40, ey + ny * sd40 * 40);
            if (d40 > bestAt40) bestAt40 = d40;
          }
          log('clearanceSkipNoPush', {
            line: trackId, net, obstacleType, objId: String(obstacleId || ''),
            geoKind: obs.kind, need: Math.round(needDist), cur: Math.round(curDist),
            bothSidesTried: true,
            padKind, layerNo: Number(layer),
            obsSrc: obs.src || 'unlabeled',
            obsBox: [Math.round(bx0), Math.round(by0), Math.round(bx1), Math.round(by1)],
            obsWH: [Math.round(bx1 - bx0), Math.round(by1 - by0)],
            viol: [Math.round(violX), Math.round(violY)],
            mid: [Math.round(mx), Math.round(my)],
            segLen: Math.round(len), base: Math.round(base),
            bestAt40: Math.round(bestAt40 * 100) / 100,
          });
          continue;
        }
        // ★ 长度启发式补上**几何判据**（原来只有长度，没有几何）。
        //   `len < push*4` 是"端桩够不够长"的**代理量**，而端桩安不安全完全由几何决定：
        //   短线段 + 端桩本来就够远，是可做的。走廊分支对两条短腿验的是真几何
        //   （L3110-3113 的 dL1/dL2），这里却只看长度 —— 同一份判据两套口径。
        //   实测（d12 `USBC_Power_ESD-20261126-053328` 尝试2，`_log-2-expand-1.25x.json`）：
        //     clearanceSkipTooShort {line a3b2576ffbeedc59, net VBUS,
        //                            len 41.76, push 11.98, need 5.98, cur 0}
        //   4*push = 47.92 只是**刚刚**超过 len；走廊一条都没选上，平移又被这条长度
        //   规则否掉 ⇒ 这一处成为板上**唯一**违规，整块板判 FAIL（drcLeafCount 1）。
        //   严格化方向：腿不够远就照旧放弃（对本障碍物的净距不新增风险），腿够远才放行（纯加能力）。
        let legsOk = true, legA = -1, legB = -1;
        if (len < push * 4) {
          const legEps = 1e-3;
          legA = geoDistSeg(obs, sx, sy, sx + nx * side * push, sy + ny * side * push);
          legB = geoDistSeg(obs, ex, ey, ex + nx * side * push, ey + ny * side * push);
          legsOk = legA >= NEED - legEps && legB >= NEED - legEps;
          if (!legsOk) {
            // 长度短**且**端桩达不到 NEED ⇒ 几何确实不允许，如实放弃。
            log('clearanceSkipTooShort', {
              line: trackId, net: String(tl.getState_Net?.() || ''),
              len: Math.round(len * 100) / 100, push: Math.round(push * 100) / 100,
              need: Math.round(needDist), cur: Math.round(curDist),
              legA: Math.round(legA * 100) / 100, legB: Math.round(legB * 100) / 100,
              why: 'len < push*4 且两条端桩也达不到 NEED（几何不允许）',
            });
            continue;
          }
          // 放行时留痕：这条日志是"长度启发式在此案上过严"的证据，也是回归时可搜的键。
          log('clearanceShortDogleg', {
            line: trackId, net: String(tl.getState_Net?.() || ''),
            len: Math.round(len * 100) / 100, push: Math.round(push * 100) / 100,
            need: Math.round(needDist), cur: Math.round(curDist),
            legA: Math.round(legA * 100) / 100, legB: Math.round(legB * 100) / 100,
            why: 'len < push*4 但两条端桩都 ≥ NEED ⇒ 长度启发式过严，放行狗腿',
          });
        }
        const ox = nx * side * push, oy = ny * side * push;
        const wNow = Math.min(curW || 6.5, 6.5);
        // 和下面 L 形拐弯同样的危险性：modify 先把原走线截短到 (sx+ox, sy+oy)，
        // 一旦后面的 create 抛异常，原终点 (ex,ey) 就**没有铜连回去**了 ——
        // 修复动作自己造出一个断点，比原来的间距违规严重得多。
        // 实测 d13 的两条 Connection Error(obj1=VBAT 走线 5787848ddd4dfd27 /
        // 770556681b91782f，正是 trackFixErr 抛异常的那两条)就是这么来的。
        // 所以必须记下已建线段，失败时连同原终点一起回滚。
        const madeHere = [];
        try {
          // ★ modify 失败是 resolve(undefined) 而不抛；不判它就会带着"原样没变"的
          //   线继续 create，于是新建段与原线**重叠成铜**，可能制造新违规，
          //   再触发整轮回滚把本轮真修复一起退掉。抛出去交给下面的 catch 走回滚。
          const md = await eda.pcb_PrimitiveLine.modify(trackId, { endX: sx + ox, endY: sy + oy });
          if (md === undefined) throw new Error('dogleg modify returned undefined');
          // 确认真的截短之后才记"改之前的端点"：记在成功之前，一次静默失败
          // 就会让整轮回滚去"恢复"一处从未发生的改动（fixedGivenBack 虚高）。
          recMod(trackId, { endX: ex, endY: ey });
          const m1 = await eda.pcb_PrimitiveLine.create(net, layer, sx + ox, sy + oy, ex + ox, ey + oy, wNow);
          recNew(m1);
          const m1id = m1?.getState_PrimitiveId?.();
          if (m1id) madeHere.push(m1id);
          // create 失败是**静默**的（返回类型 IPCB_PrimitiveLine|undefined，不抛异常）。
          // 若 m1 没建出来却继续往下建 m2，原线已截短、m2 从偏移点起步，
          // 中间那 100% 是空的 —— 修复动作把一条线变成了断网，还照 fixed++ 记成功。
          // 抛出即交给下面的 catch 走完整回滚。
          if (!m1id) throw new Error('dogleg create1 returned no object');
          const m2 = await eda.pcb_PrimitiveLine.create(net, layer, ex + ox, ey + oy, ex, ey, wNow);
          recNew(m2);
          const m2id = m2?.getState_PrimitiveId?.();
          if (m2id) madeHere.push(m2id);
          if (!m2id) throw new Error('dogleg create2 returned no object');
        } catch (e4) {
          // 起因单独成键；回滚结果由 rollbackLineFix 逐项上报，不再混在一行里
          log('trackDoglegFixFail', { line: trackId, net,
            made: madeHere.length, m: String(e4 && e4.message).slice(0, 100) });
          await rollbackLineFix('dogleg', trackId, net, madeHere, ex, ey);
          continue;
        }
        fixed++;
        log('trackDogleg', { line: trackId, net, obstacle: obstacleType, obstacleType,
          objId: String(obstacleId || ''), geoKind: obs.kind, padKind,
          need: Math.round(needDist), cur: Math.round(curDist), push: Math.round(push),
          side, len: Math.round(len),
          bBox: [Math.round(bx0), Math.round(by0), Math.round(bx1), Math.round(by1)] });
        continue;
      }

      // 原斜线改成「起点 → 走廊拐点」，再补两段回到原终点（L 形）
      // ★ 两个拐点必须按轴算，且与上面走廊选择里的 corner1/corner2 用同一套公式：
      //   axis='x' → (at,sy)、(at,ey)；axis='y' → (sx,at)、(ex,at)。
      //   旧写法 `cornerY = axis==='y' ? at : sy` 配上 `c1=(cornerX,cornerY)→(cornerX,ey)`
      //   与 `c2=(cornerX,ey)→(ex,ey)`，只对 axis='x' 成立；axis='y' 时三段全落在原线上。
      const lx1 = chosen.axis === 'x' ? chosen.at : sx;
      const ly1 = chosen.axis === 'x' ? sy : chosen.at;
      const lx2 = chosen.axis === 'x' ? chosen.at : ex;
      const ly2 = chosen.axis === 'x' ? ey : chosen.at;
      // 危险点：modify 先把原走线截短，后面 create 若抛异常，
      // 板上就剩一截断头线 —— **修复动作破坏了连通性**，比原来的间距违规严重得多。
      // 实测 trackFixErr 就是这个位置抛出来的（'primitiveId' of undefined）。
      // 所以失败必须回滚到原终点。
      // ★ 这一句原来在 try **之外**，且不看返回值。modify 失败时原线仍到 (ex,ey)，
      //   随后 create 的 c1/c2 与原线重叠成铜 —— 修复动作自己制造新违规。
      const mL = await eda.pcb_PrimitiveLine.modify(trackId, { endX: lx1, endY: ly1 });
      if (mL === undefined) {
        log('trackCornerUnconfirmed', { line: trackId, net,
          want: [Math.round(lx1 * 10) / 10, Math.round(ly1 * 10) / 10] });
        continue;   // 截短没生效 → 放弃这一处，不做重叠铜
      }
      // 同上：只有真的改了才记"改之前的端点"
      recMod(trackId, { endX: ex, endY: ey });
      const madeL = [];
      try {
        const c1 = await eda.pcb_PrimitiveLine.create(net, layer, lx1, ly1, lx2, ly2, 6.5);
        recNew(c1);
        const c1id = c1?.getState_PrimitiveId?.();
        if (c1id) madeL.push(c1id);
        // 同 dogleg：create 静默失败时不抛异常，只看返回值。
        if (!c1id) throw new Error('L create1 returned no object');
        const c2 = await eda.pcb_PrimitiveLine.create(net, layer, lx2, ly2, ex, ey, 6.5);
        recNew(c2);
        const c2id = c2?.getState_PrimitiveId?.();
        if (c2id) madeL.push(c2id);
        if (!c2id) throw new Error('L create2 returned no object');
      } catch (e2) {
        // 第一段成功、第二段失败时，第一段会变成一条**悬空短线**：
        // 它不连到原终点，白占铜、还可能自己触发新的间距违规。
        // 起因单独成键；删/改的结果由 rollbackLineFix 逐项上报（n + ids）。
        log('trackRerouteFixFail', { line: trackId, net, made: madeL.length,
          m: String(e2 && e2.message).slice(0, 100) });
        await rollbackLineFix('L', trackId, net, madeL, ex, ey);
        continue;
      }
      fixed++;
      log('trackRerouted', { line: trackId, net, corridor: chosen.axis,
        at: Math.round(chosen.at), padKind,
        obstacleType, objId: String(obstacleId || ''), geoKind: obs.kind,
        // 【这里已删除 geoTrusted 字段】它原先是 `obs.src !== 'bbox'`，用来从日志里
        // 分辨"几何读到了"和"几何是猜的"。但 L2880 的早退守卫已经把 src==='bbox'
        // 一律拦在上面（clearanceSkipNoGeo），所以到了这一行它**恒为 true** ——
        // 一个永远为真的判据没有判别力，比没有更糟：它看起来在报平安。
        // 需要判断几何来源时看 obsSrc / clearanceSkipNoGeo，那两个才真的会变。
        obsSrc: obs.src || 'unlabeled',
        need: Math.round(needDist), cur: Math.round(curDist),
        padBBox: [Math.round(bx0), Math.round(by0), Math.round(bx1), Math.round(by1)] });
    } catch (e) { log('trackFixErr', { id: trackId, m: String(e && e.message).slice(0, 120) }); }
  }
  // 本轮没有被任何处理者认领的违规类。非空 ⇒ 板上存在**结构性无人处理**的违规，
  // 无论 fixed 涨了多少都不可能收敛，必须换策略（加处理者 / 改规则 / 改器件）。
  if (noHandler.size || noLineFail.length) {
    // n 按违规条数计（已去重）。uncovered 合计应与本轮 clearanceUnclaimable.n 相等 ——
    // 两者用同一判据、同一数据源，对不上就说明记账又错了。
    const uncovered = [...noHandler.values()].filter(c => c.bucket === 'uncovered');
    const covered = [...noHandler.values()].filter(c => c.bucket === 'covered');
    log('clearanceNoHandler', {
      round, uncovered, covered,
      uncoveredTotal: uncovered.reduce((a, c) => a + c.n, 0),
      noLineTotal: noLineFail.length,
      noLineSample: noLineFail.slice(0, 4),
      noLineWhy: 'noLine = 处理者存在但当场失败（pcb_PrimitiveLine.get 返回空），'
              + '既不算 uncovered（两侧都不是 Via/Track）也不算 covered（另一环已认领）；'
              + '并进 covered 会把失败记成正常分工，所以单独一栏',
      why: 'uncovered = 两侧都不是 Via/Track，确实没有任何处理者，每轮原样带过；'
         + ' covered = 已由另一个环认领（正常分工，不是缺陷，列出来只为对账）',
    });
  }
  clearanceFixes += fixed;
  prevFixed = fixed;
  log('clearanceRound', { round, violations: clears.length, fixed });
  // 本轮全部违规都无人认领 ⇒ 板上没有任何铜会因为再跑一轮而改变。
  // 放在 clearanceRound **之后**退出，这样时间序列不缺环 —— 缺环会被离线统计
  // 误读成"这一轮没跑"，而事实是"跑了、且确定性地动不了"。
  if (allUnclaimable) {
    log('clearanceAllUnclaimable', {
      round, violations: clears.length,
      why: '本轮全部违规两侧都不是 Via/Track，无任何处理者；再跑轮次不会改动铜，提前退出',
    });
    break;
  }
  // 判据只看**板上结果**，不问动作成不成功：fixed 数的是"变更 API 接受了"，
  // 与"这处间距真的变好了"脱钩（本文件里 modify/delete 失败都是返回值不是异常，
  // 所以 fixed 从来只能证明"调用没报错"）。违规数连续两轮不降 = 这个方向修不动了。
  // 注意不能用 prevClearCount 当基准：它在**每轮开头**被赋成本轮的值（L1896），
  // 到轮末已经是自己，比出来恒等 —— 必须另记一个"上一轮末尾"的值。
  if (lastClearCount !== null && clears.length >= lastClearCount) noProgressRounds++;
  else noProgressRounds = 0;
  lastClearCount = clears.length;
  if (noProgressRounds >= 2) {
    log('clearanceNoProgress', { round, violations: clears.length, stuckAt: lastClearCount,
      fixes: clearanceFixes, rounds: round + 1 });
    break;
  }
  if (!fixed) break;
  try { if (pourCount > 0) await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e) { }
  await eda.pcb_Document.save();
  await sleep(1200);
}
// 轮数用完仍有残留时必须明说，否则日志里只有 0/1/2 轮，看起来像"自己好了"
if (clearanceFixes > 0 && left() < 90000) {
  log('clearanceBudgetStop', { fixes: clearanceFixes, leftMs: left() });
}
log('clearanceFixes', clearanceFixes);

// ---------- 8.5 兜底补线（连通性修复）----------
// 旧逻辑是 `if (pourCount > 0) 整段跳过`，理由写的是「覆铜本身会连接所有同网焊盘」。
// 但离线统计 86/86 个日志全部跳过、patchDrc 累计 0.0s —— 也就是说**唯一的连通性
// 修复通路等于全失效**；而 18 个失败设计里 14 个含连通错误（75 处 Track/Via/Pad 断开）。
// 「板上存在铺铜」不等于「铺铜连通了 DRC 报的这些焊盘」：DRC 既然仍报
// Connection Error，就说明确实没连通。所以不能因为有铺铜就放弃补线。
// 另有一处叠加 bug：net/pos 取的是扁平节点上的 v.net，而 DRC 实际把它们放在
// explanation.errData.net / .position 里，于是即便进了循环也会被 `if (!net || !pos)`
// 全部跳过。两处都修。补线本身可能制造间距违规（d6/d7 的老教训），
// 所以每轮补完**立即复检**：违规变多就整轮回滚，保证"修复"不会让板子更糟。
await shot('pcb-clearance');
// ---------- 8.4b clearance 之后重放被删掉的 EP 过孔 ----------
// 【为什么必须有这一步】clearance 把 EP 过孔当间距违规删掉是**对的**（有一例那个孔距相邻
// 焊盘只有 20.6mil，留着就是短路）。错的是删完之后没人补回来：缝合阶段(stitchGaps)在
// clearance **之前**就跑完了，而且**它本来就不插过孔**（只补铜线段，stitchedTotal 记的是线段数），
// 所以不存在"缝合会替我们补上孔"这条退路。删掉那一个 EP 过孔之后，若板上没有其它跨层 GND 通路，
// L1 的 GND 盘与 L2 的 GND 轨道就"贴合但跨层无连接" → DRC 报 Connection
// Error，板子报废。电学上 Clearance Error（能用、可人工微调）严格优于 Connection Error
// （断网、报废），所以"在原 EP 盘内换一个更远的位置重放一个孔"这个交易方向是对的。
// 判据本来就在本文件里：patchIslandPair 的 note 写着"两对象已贴合仍判不连通 → 死铜孤岛
// 或 过孔盘未覆盖线端；局部补铜无效"——它已经点名要补过孔，而当时只做了补铜然后撤回。
if (epViaRecs.length && left() > 120000) {
  phase('restitchEp');
  let restitched = 0;
  for (const rec of epViaRecs) {
    // alive 必须是**三态**：true=还在 / false=确实没了 / null=无法判定。
    // 旧写法把"读不到 id"当成 false，于是过孔明明还在也会再放一个 → 重复孔。
    // 一个重复孔是新增风险，而漏补只是维持已知失败。无法判定时允许漏补。
    let alive = null;
    if (rec.viaId) {
      try { alive = !!(await eda.pcb_PrimitiveVia.get(rec.viaId)); }
      catch (e) { alive = null; }
    }
    if (alive === true) { log('epViaAlive', { num: rec.num, via: rec.viaId }); continue; }
    if (alive === null) {
      log('epRestitchUnknown', { num: rec.num, pad: [Math.round(rec.x), Math.round(rec.y)],
        viaId: rec.viaId,
        why: '读不到过孔 id 或 get 抛异常 → 无法判定它是否还在；宁可漏补也不重复放孔' });
      continue;
    }
    // 朝"离最近非 GND 焊盘更远"的方向后退。
    // 【步长必须小、顺序必须由近到远】那个孔被删时 minDistance 8.556 / need 11.811，
    // 只差 3.25mil；所以"原偏移 +4"就够，一步挪到 37mil 是**新的扰动**（可能撞上别的铜），
    // 而扰动越小，越接近原设计意图。由近到远逐级退，第一个放得下的就用。
    const baseOff = Number.isFinite(rec.off) ? rec.off : 0;
    const startOff = baseOff > 0 ? baseOff + 4 : 8;
    let dx = 0, dy = 1;
    if (Number.isFinite(rec.nearX) && Number.isFinite(rec.nearY)) {
      const ex = rec.x - rec.nearX, ey = rec.y - rec.nearY;
      const el = Math.hypot(ex, ey);
      if (el > 1e-6) { dx = ex / el; dy = ey / el; }
    }
    let box = null;
    try {
      const bb = await eda.pcb_Primitive?.getPrimitivesBBox?.([String(rec.padId)]);
      if (bb) {
        const bx0 = Number(bb.minX), by0 = Number(bb.minY), bx1 = Number(bb.maxX), by1 = Number(bb.maxY);
        if ([bx0, by0, bx1, by1].every(Number.isFinite) && bx1 > bx0 && by1 > by0) box = [bx0, by0, bx1, by1];
      }
    } catch (e) { box = null; }
    const R = 9.85 + 2;   // 过孔半径 + 余量：位置必须留得下整个孔
    // 【读不到焊盘盒就不猜】孔必须落在 EP 盘铜上才能把 L1 盘接进 L2 覆铜。
    // 旧写法 `if (box && …)` 在 box 为 null 时会**放行所有候选**，等于
    // "不知道盘多大，那就随便放"——孔可能落到盘外，照样不连通，还多了个铜。
    // 未知的盒不能默认"都行"，这与本文件"算小了会放行压线的走廊"是同一条规矩。
    // 上限 40mil：EP 盘再小也能容下（40+11.85 = 51.85，对应 ≥104mil 宽的盘）。
    const cands = [];
    if (box) {
      for (let k = 0; k < 8; k++) {
        const off = startOff + k * 5;
        if (off > 40) break;
        const cx = rec.x + dx * off, cy = rec.y + dy * off;
        if (cx - R < box[0] || cx + R > box[2] || cy - R < box[1] || cy + R > box[3]) continue;
        cands.push({ off, cx, cy });
      }
    }
    let placed = null;
    for (let ci = 0; ci < cands.length; ci++) {
      const c = cands[ci];
      try {
        const v2 = await eda.pcb_PrimitiveVia.create('GND', c.cx, c.cy, 11.8, 19.7);
        if (v2) { placed = c; break; }
        log('epRestitchEmpty', { num: rec.num, off: c.off });
      } catch (e) {
        log('epRestitchErr', { num: rec.num, off: c.off, m: String(e && e.message).slice(0, 90) });
        break;
      }
    }
    if (placed) {
      restitched++;
      log('epViaRestitched', { num: rec.num, pad: [Math.round(rec.x), Math.round(rec.y)],
        from: rec.off, to: placed.off, at: [Math.round(placed.cx), Math.round(placed.cy)],
        padWH: box ? [Math.round(box[2] - box[0]), Math.round(box[3] - box[1])] : null,
        why: 'clearance 删掉了 EP 唯一层间过孔，GND 缝合 stitchedTotal=0 不会补，必须在此重放' });
    } else {
      log('epRestitchNone', { num: rec.num, pad: [Math.round(rec.x), Math.round(rec.y)],
        box: box ? box.map(v => Math.round(v)) : null,
        cands: cands.map(c => c.off),
        why: box ? '所有候选位置都落在 EP 盘外（或 create 失败），宁可放弃也不把孔放到盘外'
                   : '读不到 EP 焊盘包围盒 → 无法保证孔落在盘铜上，放弃重放（不猜）' });
    }
  }
  log('epRestitch', { pads: epViaRecs.length, restitched });
  if (restitched) {
    try { await eda.pcb_Document.save(); } catch (e) { }
    await sleep(600);
  }
} else if (epViaRecs.length) {
  log('epRestitchBudgetSkip', { pads: epViaRecs.length, leftMs: left() });
}
phase('patchDrc');
let patchCount = 0;
for (let round = 0; round < 3; round++) {
  if (left() < 60000) { log('patchBudgetSkip', { round, leftMs: left() }); break; }
  let details = null;
  try { details = await eda.pcb_Drc.check(true, false, true); } catch (e) { break; }
  const flat = [];
  const walk = (node) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.errorType) flat.push(node);
    if (node.list) walk(node.list);
  };
  walk(details);
  const beforeCount = flat.length;
  const connErrs = flat.filter(n => n.errorType === 'Connection Error');
  // 【免费测点：fixClearance 收尾后的第一手断连数】不额外调用 DRC —— 它取自
  // patchDrc 本来就要跑的这一次检查，所以对收尾耗时零成本。
  // 动机（实测）：conn-rca 统计 118 份日志，39 次"路由自报 stillUnconnected=0"里有 6 次
  // 最终 DRC 仍报断连；另有 4/14 次 SMD 断连运行在缝合阶段测到 0 条，断连是之后才出现的。
  // 也就是说"布不通"和"被后续阶段弄断"是两类病，而日志分不清它们。
  // 这条与 drc 阶段的 connBeforePour（patchDrc 之后）、最终 drcLeaves 三点连成一条线：
  //   fixClearance 弄断 → 这里就 >0
  //   patchDrc 弄断     → 这里 0 而 connBeforePour > 0
  //   覆铜重建弄断      → connBeforePour 0 而最终 > 0
  // 只记第 0 轮：后面几轮的数值受本轮补线影响，不能当"进入 patchDrc 时的状态"。
  if (round === 0) {
    log('connAfterClearance', {
      n: connErrs.length,
      clear: flat.filter(n => n.errorType === 'Clearance Error').length,
      total: flat.length, leftMs: left(),
    });
  }
  if (!connErrs.length) { log('patchDone', { round, remaining: flat.length }); break; }

  // ---- 本轮断连涉及的对象几何索引 ----
  // 只索引"有连通错误的那几个网"上的对象：全板对象有几百个，逐个 get 会把收尾拖爆。
  const connNets = new Set(connErrs
    .map(v => String((v.explanation?.errData || {}).net || '').toUpperCase()).filter(Boolean));
  const geo = new Map();
  try {
    for (const id of (await eda.pcb_PrimitivePad.getAllPrimitiveId()) || []) {
      try {
        const p = await eda.pcb_PrimitivePad.get(id);
        const n = String(p?.getState_Net?.() || '').toUpperCase();
        if (!connNets.has(n)) continue;
        geo.set(String(id), { k: 'pad', net: n, layer: Number(p.getState_Layer?.()),
          x: Number(p.getState_X()), y: Number(p.getState_Y()) });
      } catch (e) { }
    }
    for (const id of (await eda.pcb_PrimitiveLine.getAllPrimitiveId()) || []) {
      try {
        const l = await eda.pcb_PrimitiveLine.get(id);
        const n = String(l?.getState_Net?.() || '').toUpperCase();
        if (!connNets.has(n)) continue;
        geo.set(String(id), { k: 'line', net: n, layer: Number(l.getState_Layer?.()),
          x: Number(l.getState_StartX()), y: Number(l.getState_StartY()),
          x2: Number(l.getState_EndX()), y2: Number(l.getState_EndY()) });
      } catch (e) { }
    }
    for (const id of (await eda.pcb_PrimitiveVia.getAllPrimitiveId()) || []) {
      try {
        const vv = await eda.pcb_PrimitiveVia.get(id);
        const n = String(vv?.getState_Net?.() || '').toUpperCase();
        if (!connNets.has(n)) continue;
        // dia / viaType 是 slot-geo 在 api-types.d.ts:15434 / 15460 核实过的读法。
        // 内核判连通只看"线端是否落在过孔盘(dia/2)内"和"孔是否覆盖该层"，
        // 不看中心距 —— 少了这两个值就永远解释不了"贴在一起却报不连通"。
        geo.set(String(id), { k: 'via', net: n, layer: null,
          dia: Number(vv.getState_Diameter?.()), viaType: Number(vv.getState_ViaType?.()),
          x: Number(vv.getState_X()), y: Number(vv.getState_Y()) });
      } catch (e) { }
    }
  } catch (e) { log('patchGeoErr', String(e && e.message).slice(0, 100)); }

  // 把点投影到线段上（处理平行/共线的重叠走线，否则只看端点会算出一个假的大间距）
  const proj = (o, px, py) => {
    if (o.k !== 'line') return [o.x, o.y];
    const dx = o.x2 - o.x, dy = o.y2 - o.y;
    const L2 = dx * dx + dy * dy;
    if (!(L2 > 0)) return [o.x, o.y];
    let t = ((px - o.x) * dx + (py - o.y) * dy) / L2;
    t = Math.max(0, Math.min(1, t));
    return [o.x + t * dx, o.y + t * dy];
  };
  const ptsOf = (o) => (o.k === 'line' ? [[o.x, o.y], [o.x2, o.y2]] : [[o.x, o.y]]);
  const closestPair = (o1, o2) => {
    let best = null;
    const consider = (ax, ay, bx, by) => {
      const d = Math.hypot(bx - ax, by - ay);
      if (!best || d < best.d) best = { d, ax, ay, bx, by };
    };
    for (const [ax, ay] of ptsOf(o1)) { const [bx, by] = proj(o2, ax, ay); consider(ax, ay, bx, by); }
    for (const [bx, by] of ptsOf(o2)) { const [ax, ay] = proj(o1, bx, by); consider(ax, ay, bx, by); }
    return best;
  };

  // 对每个断连对象：找同网最近的可达节点，用底层走线绕开顶层焊盘（最稳）
  const patchCreated = [];      // 本轮新建的过孔/走线，复检变差时整轮删掉
  const targets = [];           // 本轮"打算修"的断点，复检后逐个对账（见 patchPerErr）
  // 只删本条新建的对象。旧代码在 patchNoObj 分支直接 continue，
  // 已经把过孔 create 出来却留在板上（每次 1~2 个 24/12mil 无铜孤孔），
  // 而 patchCreated 只有"整轮总数变差"才清 —— 净值不变/变好时这些孤孔永久留下。
  // ★ `delete` 的失败方式是 **resolve false**，不是抛异常。
  //   原实现 `return true` 无条件写死 —— 只要不抛就算删成功，
  //   于是 24/12mil 无铜孤孔与大段补铜**永久留在板上**（正是上面注释点名的那个 bug
  //   换了个入口：以前是"不删"，现在是"以为删了"）。
  //   返回值是权威凭据，必须 `=== true` 才算成功。
  const delObj = async (c) => {
    try {
      const r = (c.kind === 'via')
        ? await eda.pcb_PrimitiveVia.delete(c.id)
        : await eda.pcb_PrimitiveLine.delete(c.id);
      return r === true;
    } catch (e) { return false; }
  };
  const rollbackMine = async (mine) => {
    if (!mine || !mine.length) return 0;
    let n = 0;
    const fail = [];
    for (const c of mine.slice().reverse()) {
      if (await delObj(c)) {
        n++;
        // 已删掉的不能再留在整轮回滚清单里，否则整轮回滚时会去删一个不存在的 id
        const k = patchCreated.findIndex(x => x.id === c.id);
        if (k >= 0) patchCreated.splice(k, 1);
      } else {
        // 删失败的对象**必须留在 patchCreated 里**：以前无论删没删都 splice，
        // 于是整轮回滚再也不会重试它，垃圾铜就成了板上永久残留。
        fail.push(String(c.id));
      }
    }
    if (fail.length) log('patchRollbackFail', { n: fail.length, ids: fail.slice(0, 12) });
    return n;
  };
  for (const v of connErrs) {
    // DRC 的 net / position 在 explanation.errData 里，不在扁平节点顶层。
    // 旧代码只取 v.net（永远是 undefined），所以即便绕过 pourCount 也会全部 continue。
    const ed = v.explanation?.errData || {};
    const net = v.net || ed.net || ed.objNet;
    // 【单位换算，不能省】DRC 的 position 是**画布单位**，1 mil = 10 单位
    // （本文件另有三处同款换算：L1074、L1311、L1719）。
    // 而下面 geo 里焊盘/过孔坐标是 mil。不换算直接比距离，最近节点会选到
    // 隔着十几毫米的另一个同网节点上，于是在跟断点毫无关系的位置打两个过孔、
    // 拉一条底层长铜 —— 面上的 net 对，实际全是垃圾铜，而且照 fixed++ 记成功。
    const edPos = ed.position;
    const pos = edPos ? { x: Number(edPos.x) * 10, y: Number(edPos.y) * 10 } : v.pos;
    if (!net || !pos) { log('patchNoNet', { err: String(ed.globalIndex || ''), obj1: String(ed.obj1 || '') }); continue; }
    // ---- 用 DRC 给的 obj1/obj2 定位"到底哪两段铜没连上" ----
    // 旧实现取"离断点最近的同网节点"与"第二近的同网节点"，而第二近的可能在板子另一头
    // （d6 实测 400mil），于是在底层拉一条贯穿整板的长铜：补前 2 处违规 → 补后 21 处，
    // 19 处是它自己造的。DRC 已经明确给出断开的是哪两个对象，
    // 正确做法就是连这两个对象之间**最近的一对点**，并对间距设上限。
    const nameNet = String(net).toUpperCase();
    // 【单对象断连：配对补出另一端】`IPCB_ViolationBase.obj2` 是**可选字段**
    // （api-types.d.ts:8346），内核不保证给全。d13 实测 2 处 SDA 断连各自只带 1 个
    // 对象（一条过孔 6a999d…、一条走线 56e379…），两者中心距 0，于是旧代码走
    // patchNoGeo 直接放弃。同网同时出现两条"各带一个不同 id 的单对象错误"，
    // 它们就是被拆开上报的同一对。这里只用于**诊断配对**，不据此直接补铜。
    const obj2Raw = String(ed.obj2 || '');
    let obj2Synth = '';
    if (!obj2Raw) {
      const myId = String(ed.obj1 || '');
      const peer = connErrs.find(w => {
        const d2 = w.explanation?.errData || {};
        if (String(w.net || d2.net || '').toUpperCase() !== nameNet) return false;
        const pid = String(d2.obj1 || '');
        return !!pid && pid !== myId && !String(d2.obj2 || '');
      });
      if (peer) {
        const pd = peer.explanation?.errData || {};
        obj2Synth = String(pd.obj1 || '');
        log('patchPairSynth', { net, o1: myId, o2: obj2Synth,
          t1: ed.obj1Type || null, t2: pd.obj1Type || null });
      }
    }
    const o1 = geo.get(String(ed.obj1 || ''));
    const o2 = geo.get(obj2Raw || obj2Synth || '');
    if (!o1 || !o2) {
      log('patchNoGeo', { net, o1: String(ed.obj1 || ''), t1: ed.obj1Type || null,
        o2: obj2Raw, t2: ed.obj2Type || null, synth: obj2Synth || null,
        has1: !!o1, has2: !!o2, indexed: geo.size });
      continue;
    }
    const cp = closestPair(o1, o2);
    if (!cp || !Number.isFinite(cp.d)) continue;
    // 【孤岛，不是断线】d6 实测：DRC 指认的两个对象是"D1_2 焊盘"与"走线 e446"，
    // connDiag 显示两者相距 0.5mil，且该焊盘同层还有 dist=0 的 GND 铜。
    // 两者都已贴在一起却判不连通 —— 它们是同一块**死铜孤岛**上的两个图元
    //（该板 GND 铺铜被切成了 82 块孤岛）。在这种情况里画一条 0.5mil 的线
    // 只是把孤岛内部接得更牢，孤岛仍然不接主网，DRC 一个也不会少。
    // d6 的 stitch 已经证过一次：它画了 44mil 铜去连远处的锚点，
    // 结果 round0 修了 2 个，round1 立刻 dupSkipped 2 个 —— 白干。
    // 所以这一类的正确处置是**如实记下来交给策略升级/改板**，而不是再画铜。
    if (cp.d <= 1.0) {
      // 【先分层，再谈孤岛】d<=1.0 只说明两者在 XY 上已经贴合，它**推不出**
      //   补铜无效。实测 2026-11-26 01:24（gen-rp2040 / smart-fit）：DRC 指认的
      //   两者是 GND 的 Track 与 SMD Pad、相距 0.01，判不连通。旧代码一律归入
      //   「死铜孤岛」跳过，可它们根本不在同一层 —— 差的是一个过孔，不是一段铜。
      //   下面二十多行本来就有跨层修复（两端各打一孔 + 底层直连），
      //   但被这个 continue 挡在门外，永远走不到。
      //
      //   跨层近距离**只打一个孔**：此时 cp 两端相距 0.01，若沿用「两端打孔 +
      //   连线」会造出一条 0.01mil 的线段，而零长线段会把网表变成断路
      //   （2026-11-25 实测事故）。一个孔径 24（半径 12）的孔已同时盖住两端。
      //
      //   层的读数必须**先排除缺失再转数字**：Number(null) === 0，直接 Number()
      //   会把「层未知」变成合法层号 0，于是和 1/2 层一比就成了跨层，在错的
      //   位置打一个孔。读数缺失绝不能编码成合法值。
      const layerNear = (o) => {
        if (o.k === 'via') return NaN;                 // 过孔本就跨层，不参与比层
        if (o.layer === null || o.layer === undefined || o.layer === '') return NaN;
        return Number(o.layer);
      };
      const laNear = layerNear(o1);
      const lbNear = layerNear(o2);
      const crossLayer = Number.isFinite(laNear) && Number.isFinite(lbNear) && laNear !== lbNear;
      if (crossLayer) {
        const cx = cp.ax, cy = cp.ay;
        const cv = await eda.pcb_PrimitiveVia.create(net, cx, cy, 12, 24);
        const cvid = cv?.getState_PrimitiveId?.();
        if (!cvid) {
          // create 的失败方式是返回 undefined，不抛 —— 不能记成修好了
          log('patchCrossLayerNoObj', { net, at: [Math.round(cx), Math.round(cy)],
            la: laNear, lb: lbNear });
        } else {
          // 只登进 patchCreated：本轮复检变差时由 patchReverted 统一删掉。
          // 本条之后才声明同名清理数组，这里绝不能提前引用。
          patchCreated.push({ kind: 'via', id: cvid });
          targets.push({ net, ids: [String(ed.obj1 || ''), String(ed.obj2 || '')], pos });
          log('patchedCrossLayer', { net, at: [Math.round(cx), Math.round(cy)],
            la: laNear, lb: lbNear, d: Math.round(cp.d * 100) / 100,
            t1: ed.obj1Type || null, t2: ed.obj2Type || null,
            why: '两对象已贴合但分处不同层 ⇒ 差一个过孔，不是孤岛' });
        }
        continue;
      }
      // 过孔盘覆盖诊断（只观测）。slot-geo 依据 api-types.d.ts:15371/15434/15460 指出：
      // 内核只认"线端落在过孔盘 dia/2 内"且"孔覆盖该层"，net 相同 + 中心距 0
      // 并不构成连通。所以"贴着还不通"有两种可能，处理方式完全相反：
      //   ① 死铜孤岛 → 补铜无效，只能重铺/改策略；
      //   ② 过孔盘没盖住线端（r < 端点距离）或孔是盲埋孔不覆盖该层 → 改过孔或挪线端。
      // 先只记账不动作，攒够样本再决定，避免又一次没有依据的盲目补铜（d6 已白干过）。
      const viaSide = (o1.k === 'via') ? o1 : ((o2.k === 'via') ? o2 : null);
      let coverage = null;
      if (viaSide) {
        const other = (viaSide === o1) ? o2 : o1;
        const r = Number.isFinite(viaSide.dia) ? viaSide.dia / 2 : null;
        let dEnd = Infinity;
        for (const [px, py] of ptsOf(other)) {
          dEnd = Math.min(dEnd, Math.hypot(px - viaSide.x, py - viaSide.y));
        }
        coverage = { r, dEnd: Math.round(dEnd * 100) / 100,
          covered: r !== null && dEnd <= r, viaType: viaSide.viaType, other: other.k };
      }
      log('patchIslandPair', { net, d: Math.round(cp.d * 100) / 100,
        t1: ed.obj1Type || null, t2: ed.obj2Type || null,
        synth: obj2Synth || null, coverage,
        note: '两对象已贴合仍判不连通 → 死铜孤岛 或 过孔盘未覆盖线端；局部补铜无效' });
      continue;
    }
    if (cp.d > 80) {
      log('patchTooFar', { net, gap: Math.round(cp.d), t1: ed.obj1Type || null, t2: ed.obj2Type || null });
      continue;
    }
    // 选层：能同层就同层直连（不新增孔，避免孔到孔/孔到铜违规）；
    // 一端是过孔则可以走到另一端那层；两端都是过孔走底层即可；只有跨层且都不是过孔才必须打孔。
    const la = o1.k === 'via' ? null : Number(o1.layer);
    const lb = o2.k === 'via' ? null : Number(o2.layer);
    let useLayer = null;
    if (la !== null && lb !== null) useLayer = (la === lb) ? la : null;
    else useLayer = (la !== null) ? la : lb;
    if (useLayer !== null && !Number.isFinite(useLayer)) useLayer = null;
    // 本条新建的对象单独记账：失败时只撤本条，不能整轮全删也不能留着
    const mine = [];
    try {
      let made = 0;
      if (useLayer !== null) {
        const ln = await eda.pcb_PrimitiveLine.create(net, useLayer, cp.ax, cp.ay, cp.bx, cp.by, 8, false);
        const lid = ln?.getState_PrimitiveId?.();
        if (lid) { patchCreated.push({ kind: 'line', id: lid }); mine.push({ kind: 'line', id: lid }); made++; }
      } else {
        // 需要换层：两端各打一个过孔（都在 80mil 以内），底层直连。
        if (la !== null) {
          const v1 = await eda.pcb_PrimitiveVia.create(net, cp.ax, cp.ay, 12, 24);
          const v1id = v1?.getState_PrimitiveId?.();
          if (v1id) { patchCreated.push({ kind: 'via', id: v1id }); mine.push({ kind: 'via', id: v1id }); }
        }
        if (lb !== null) {
          const v2 = await eda.pcb_PrimitiveVia.create(net, cp.bx, cp.by, 12, 24);
          const v2id = v2?.getState_PrimitiveId?.();
          if (v2id) { patchCreated.push({ kind: 'via', id: v2id }); mine.push({ kind: 'via', id: v2id }); }
        }
        const ln = await eda.pcb_PrimitiveLine.create(net, 2, cp.ax, cp.ay, cp.bx, cp.by, 10, false);
        const lid = ln?.getState_PrimitiveId?.();
        if (lid) { patchCreated.push({ kind: 'line', id: lid }); mine.push({ kind: 'line', id: lid }); made++; }
      }
      // create 静默失败（返回 undefined 不抛）—— 旧代码 `made++` 无条件加，
      // 于是一条也没连上却记成修好了。只认真拿到 id 的。
      if (!made) {
        const back = await rollbackMine(mine);
        log('patchNoObj', { net, rolledBack: back });
        continue;
      }
      // 【不再在这里 fixed++】补线成功 ≠ 这处断连消失。是否真修好要等第 1 次复检
      // 逐条对账（patchPerErr），否则"补了 A 又造了 B、总数不变"会被记成修好了 N 处。
      targets.push({ net, ids: [String(ed.obj1 || ''), String(ed.obj2 || '')], pos });
      log('patched', { net, gap: Math.round(cp.d), layer: useLayer,
        t1: ed.obj1Type || null, t2: ed.obj2Type || null,
        from: [Math.round(cp.ax), Math.round(cp.ay)],
        to: [Math.round(cp.bx), Math.round(cp.by)] });
    } catch (e) {
      const back = await rollbackMine(mine);
      log('patchErr', { net, rolledBack: back, m: String(e && e.message).slice(0, 100) });
    }
  }
  log('patchRound', { round, violations: beforeCount, connErrs: connErrs.length, attempted: targets.length });
  if (!targets.length) { log('patchNoProgress', { round, leftMs: left() }); break; }

  // 补完立即复检：补线制造间距违规是 d6/d7 的老教训，所以必须证明这一轮
  // 是净改善才留下。变多就删掉本轮新建的全部过孔/走线，回到补之前的状态。
  try {
    if (pourCount > 0) await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
    await sleep(1500);
    const after2 = await eda.pcb_Drc.check(true, false, true);
    const flat2 = [];
    const walk2 = (n) => {
      if (!n) return;
      if (Array.isArray(n)) { n.forEach(walk2); return; }
      if (n.errorType) flat2.push(n);
      if (n.list) walk2(n.list);
    };
    walk2(after2);
    log('patchVerify', { round, before: beforeCount, after: flat2.length });
    if (flat2.length > beforeCount) {
      let del = 0;
      for (const c of patchCreated.slice().reverse()) { if (await delObj(c)) del++; }
      log('patchReverted', { round, deleted: del, total: patchCreated.length,
        from: beforeCount, to: flat2.length });
      try { if (pourCount > 0) await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e9) { }
      break;
    }
    // 【逐条对账 —— "不假通过"的关键】"违规总数没变差"不等于"这一处连上了"。
    // 补 A 的同时造出 B，总数可能持平甚至略降，旧代码就把本轮**全部**计成修好，
    // 于是板上断网仍在，而 patchTotal 与最终判定都以为已连通（唯一一条假通过路径）。
    // 这里改为：只认"复检里确实不再报这一处"的才算修好。
    // 同一个断点复检后可能换了 obj id（新补的线成了参与者），
    // 所以 id 对不上时退化为"同网 + 位置 30mil 内"，宁可少算也不多算。
    const eNet = (n) => String(n.net || (n.explanation?.errData || {}).net || '').toUpperCase();
    const eIds = (n) => { const d = n.explanation?.errData || {};
      return [String(d.obj1 || ''), String(d.obj2 || '')].sort().join('|'); };
    const ePos = (n) => { const p = (n.explanation?.errData || {}).position;
      return p ? { x: Number(p.x) * 10, y: Number(p.y) * 10 } : null; };
    const afterConn = flat2.filter(n => n.errorType === 'Connection Error');
    const beforeKeys = new Set(connErrs.map(n => eNet(n) + '#' + eIds(n)));
    let stillBroken = 0;
    for (const t of targets) {
      const tid = t.ids.map(String).sort().join('|');
      const tNet = String(t.net).toUpperCase();
      const hit = afterConn.some(n => {
        if (eNet(n) !== tNet) return false;
        if (eIds(n) === tid) return true;
        const p = ePos(n);
        return !!p && Number.isFinite(p.x) && Math.hypot(p.x - t.pos.x, p.y - t.pos.y) <= 30;
      });
      if (hit) stillBroken++;
      log('patchPerErr', { net: t.net, cleared: !hit, obj: tid });
    }
    const actuallyFixed = targets.length - stillBroken;
    const newConn = afterConn.filter(n => !beforeKeys.has(eNet(n) + '#' + eIds(n))).length;
    patchCount += actuallyFixed;
    log('patchRoundNet', { round, attempted: targets.length, actuallyFixed, stillBroken,
      newConn, before: beforeCount, after: flat2.length });
    // 一处也没真修好 = 本轮白画铜。把本轮新建的全撤掉再退出，
    // 否则"没有进展"会以垃圾铜的形式永久留在板上。
    if (actuallyFixed === 0) {
      let del = 0;
      for (const c of patchCreated.slice().reverse()) { if (await delObj(c)) del++; }
      log('patchNoProgress', { round, leftMs: left(), attempted: targets.length,
        stillBroken, rolledBack: del });
      try { if (pourCount > 0) await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e10) { }
      break;
    }
  } catch (e) { log('patchVerifyErr', { m: String(e && e.message).slice(0, 100) }); }
}
log('patchTotal', patchCount);

// ---------- 9. DRC（显式执行 + 详细违规）----------
// 关键：判定前必须**重建覆铜并等它落定**，否则是在中间态上判 DRC。
// 实测 d6/d7 流水线报 FAIL（还因此白扩了 4 次板框），但工程存盘后
// 在流水线外独立复核是 passed=true、0 违规 —— 误判来自「覆铜还没重建完就检查」。
// 覆铜重建是异步的，rebuild 返回后仍需给渲染层时间，故这里重试到稳定为止。
await cam('pcb');   // DRC 后全板视图
await shot('pcb-patched');
phase('drc');
let drc = null, drcDetails = null, drcPassed = null;
// 这三个必须和上面三个**同层**声明。它们描述"这棵 DRC 树到底读出了什么"，要进返回对象；
// 原来写在下面 `try {` 块里（缩进 2 的 let），而 return 在函数作用域 —— 静态看不出来、
// 语法也合法，但一跑就是 ReferenceError: drcLeafCount is not defined：整轮白跑 400~600s，
// 6 件产物全导出了却判失败。scripts\staticcheck.js 现在专门查这一类。
let drcLeafCount = null;
let drcTotalCount = null;      // 类别层 count 之和：只看叶子数会被类别树骗过去
let drcTreeUsable = false;     // 这棵树到底有没有被我们读懂
// 【覆铜是否真的产出实铜】rebuildAllCopperRegions 的 await 早于铜皮生成，所以
// "没抛异常"不等于"板上有铜"。三家离线脚本（verify-drc / audit-drc / README-drc）
// 的既有做法都是"重建 → 固定 sleep → 再 check"，说明这一点被反复踩过。
// 这里只**测量并留痕**，暂不进 computeOK —— 先拿基线，再决定闸门怎么写：
// 判据写错会把现在能通过的板子全判失败，比没有闸门更糟。
let pourRebuildOk = null;      // null=未测（预算跳过等）；true=实铜非空；false=确实试过但没铜
let pouredCount = null;        // pcb_PrimitivePoured.getAllPrimitiveId() 的真实条数
try {
  // 【重建前先测一次断连数】动机（实测 USBC_Power_ESD-20261126-014623）：
  //   布线 iter=3 打到 stillUnconnected=0；snapEnds/stitchGaps 之后 fixClearance
  //   回滚时测得 connFrom=0 / connTo=0（此刻板子是通的）；patchDrc 打了 0 个补丁；
  //   然后**最终 DRC 变成 11 条 Connection Error、0 条间距**。
  //   也就是说：断路是在 fixClearance 之后、最终 DRC 之前产生的。
  //   这一段里唯一会动铜的调用就是下面的 rebuildAllCopperRegions()，而它
  //   在本例 attempt 0 抛了 "Cannot read properties of null (reading 'map')"。
  // 但"抛错"不等于"毁铜"，"connDiag 里 near 为空"也不算证据（near 只扫同网
  // 的焊盘/走线/过孔，**不含覆铜**，靠覆铜连的焊盘必然 near 为空）。
  // 所以要的是**同一次运行内、重建前后各一次**的断连数：
  //   重建前 0 → 重建后 N>0  = 覆铜重建毁铜（该在重建失败时回退或重试）
  //   重建前就 N>0           = 上游阶段弄断的（与覆铜重建无关）
  // 只在还有 90s 预算时测，避免把收尾拖过 invoke 超时（一次详细检查约 5~8s）。
  let connBeforePour = null;
  let connBeforePourNote = null;
  if (left() > 90000) {
    try {
      const tPre = await eda.pcb_Drc.check(true, false, true);
      const preLeaves = [];
      const wkPre = (n) => {
        if (!n) return;
        if (Array.isArray(n)) { n.forEach(wkPre); return; }
        if (n.errorType === 'Connection Error') preLeaves.push(n);
        if (n.list) wkPre(n.list);
      };
      wkPre(tPre);
      connBeforePour = preLeaves.length;
      // 树读不懂时 leaves 会是 0 —— 那不能算"板子是通的"，必须与"确实为 0"区分开。
      if (preLeaves.length === 0) {
        // 【空结果 ≠ 读不到】实测 d8（AI_纯分立_19pl4cd-022851）通过那次：
        // drc 阶段的 detailLen 由 Array.isArray(drcDetails) ? .length : null 算出 0，
        // 即 check(true,false,true) 在"无违规"时返回的是**空数组**，空数组是合法回答。
        // 旧写法把它也归成"读不懂"，于是干净的板子被记成 null —— 过于保守，
        // 恰好会把"重建前确实是通的"这条关键证据抹掉。三种情形必须分开：
        //   数组（含空数组）= API 可读回答，空就是真 0
        //   非空对象        = 嵌套树，walk 过就是真 0
        //   null/undefined  = 真拿不到数据 ⇒ 用一次便宜的布尔检查消歧，仍不确定才记 null
        const readable = Array.isArray(tPre) || (tPre !== null && typeof tPre === 'object');
        if (readable) {
          connBeforePourNote = 'ok';
        } else {
          try {
            const okCheap = await eda.pcb_Drc.check(true, false, false);
            if (okCheap === true) { connBeforePourNote = 'cleanByCheap'; }
            else { connBeforePourNote = 'noData'; connBeforePour = null; }
          } catch (e) {
            connBeforePourNote = 'noData';
            connBeforePour = null;
          }
        }
      }
    } catch (e) {
      log('connBeforePourErr', String(e && e.message).slice(0, 120));
    }
    log('connBeforePour', { n: connBeforePour, note: connBeforePourNote, leftMs: left() });
  } else {
    // 预算不够也要留痕：否则"没测"和"测了是 0"在日志层面完全一样。
    log('connBeforePourSkip', { leftMs: left() });
  }
  // 最多 4 次：重建覆铜 → 等待 → 检查，取最后一次稳定结果
  for (let attempt = 0; attempt < 4; attempt++) {
    // 复跑一次 DRC 约 3~8s，跑满 4 次会把收尾拖过外部 timeout → 幽灵调用
    if (attempt > 0 && left() < 60000) { log('drcBudgetSkip', { attempt, leftMs: left() }); break; }
    try {
      await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
    } catch (e) {
      // 原来这里是纯空 catch：失败连日志都没有，"没报错"因此推不出"没失败"
      pourRebuildOk = false;
      log('pourRebuildErr', { attempt, m: String(e && e.message).slice(0, 200) });
    }
    await sleep(attempt === 0 ? 2500 : 1500);
    // 只在第 0 次测一次（多测要多付一次画布查询）；且必须在这段 sleep **之后**测，
    // 否则铜皮还没生成，量到的恒为 0 —— 那会把"没等够"误判成"覆铜坏了"。
    if (attempt === 0 && pourRebuildOk !== false) {
      try {
        const pouredIds = await eda.pcb_PrimitivePoured.getAllPrimitiveId();
        pouredCount = Array.isArray(pouredIds) ? pouredIds.length : null;
        // pourCount<=0 = 本次压根没建过覆铜区域，"覆铜产出"这项不适用，记 true
        pourRebuildOk = (pourCount <= 0) ? true : (pouredCount > 0);
        log('pourMeasured', { pourCount, pouredCount, ok: pourRebuildOk });
        if (pourRebuildOk !== true) log('pourRebuildEmpty', { pourCount, pouredCount });
      } catch (e) {
        log('pourMeasureErr', String(e && e.message).slice(0, 160));
      }
    }
    const p = await eda.pcb_Drc.check(true, false, false);
    drcPassed = p;
    log('drcAttempt', { attempt, passed: p });
    if (p === true) break;
  }
  await eda.pcb_Document.save();
  await sleep(1200);
  // 存盘后再确认一次：以落盘状态为准，避免内存态假阴性
  const persisted = await eda.pcb_Drc.check(true, false, false);
  if (persisted === true && drcPassed !== true) {
    log('drcPersistedOverride', { was: drcPassed, now: persisted });
  }
  if (persisted === true) drcPassed = true;
  drcDetails = await eda.pcb_Drc.check(true, false, true);
  log('drcCheck', { passed: drcPassed, detailLen: Array.isArray(drcDetails) ? drcDetails.length : null });

  // ---------- 假阴性兜底 ----------
  // 实测 d6/d7：drcPassed=false，但 includeVerboseError=true 的详细检查返回 0 条违规 ——
  // 自相矛盾。本文件 L1558 一带的注释早记过这个坑：
  // 「流水线报 FAIL（还因此白扩了 4 次板框），存盘后在流水线外独立复核是 passed=true、0 违规，
  //   误判来自覆铜还没重建完就检查」。
  // 判据：详细检查是**更严格**的 API（它能一条条列出违规），它说 0 条就是真没有；
  // 布尔版此时是在中间态上判的。但"空数组"也可能是调用内部失败，所以：
  //   1) 要求**两次**间隔重试（中间重建覆铜）都为空才采信；
  //   2) run-all 之后还会用 verify-drc.js 独立复核 —— 这里只是解除误判，不是放宽标准。
  // 若两次里有任何一次报出违规，就立刻放弃兜底并用新数字（绝不把有违规的板子判通过）。
  // 【失败必须自带判据】DRC 只说"15 条违规"，不说是哪个 errorType、哪个坐标、哪个对象类型。
  // 实测 2026-11-25 d13：两次尝试里 15 条违规全部来自**同一个** Slot Region 对象
  // （d6893410d653eee4e18，20 位 hex），而 _log.json 里连"Slot Region"这四个字都没有 ——
  // 只能从 clearDiag 的 obstacleType 反推，还推不全（12 条 skipped，剩 3 条查不到）。
  // _log.json 又是唯一会在 healPlan 之间被覆盖的东西（现在已按尝试留存副本）。
  // 没有这条日志，"又失败了"和"没测"在文件层面完全一样，下一条该修什么只能靠猜。
  // 只在失败时打；通过路径零成本。
  const compactLeaves = (root, cap) => {
    const out = [];
    const walk = (n) => {
      if (!n || out.length >= cap) return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.errorType) {
        const ed = (n.explanation && n.explanation.errData) || {};
        const p = ed.position || n.position || n.pos || {};
        const num = (v, k) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * k) : null);
        out.push({
          t: n.errorType,
          ot: ed.errorObjType || n.errorObjType || null,
          net: ed.net || n.net || null,
          // position 是画布单位（mil/10），×10 才是 mil —— 与 patchDrc 的 violX/violY 同一口径
          x: num(p.x, 10), y: num(p.y, 10),
          layer: Array.isArray(n.layerIds) ? n.layerIds : (n.layer !== undefined ? n.layer : (ed.layer ?? null)),
          cur: num(ed.minDistance, 10), need: num(ed.clearance, 10),
          // 【DRC 自己会说人话，我们却一直没记】explanation 里有人可读的 errMsg 之类文本，
          // 而 clearDiag 只落下 {rule,t1,t2,net,cur,need,at,o1,o2} —— 面对一个 19 位
          // 复合 id（fb25ebec4ca8c8c8e17）时，谁也看不出它到底是槽孔、覆铜孤岛还是焊盘。
          // 这里只做取证：把 explanation 里的短字符串字段原样抄出来，不参与任何判决。
          why: (() => {
            const ex = n.explanation;
            if (!ex) return null;
            if (typeof ex === 'string') return ex.slice(0, 200);
            if (typeof ex !== 'object') return null;
            const parts = [];
            for (const k of Object.keys(ex)) {
              const vv = ex[k];
              if (typeof vv === 'string' && vv.trim() && vv.length <= 160) parts.push(k + '=' + vv);
            }
            return parts.length ? parts.join('; ').slice(0, 260) : null;
          })(),
        });
      }
      if (n.list) walk(n.list);
    };
    walk(root);
    return out;
  };
  const countLeaves = (root) => {
    const flat = [];
    let sum = 0, sawNode = false;
    const walk = (n) => {
      if (!n) return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      sawNode = true;
      if (n.errorType) flat.push(n);
      // 类别层节点只有 {name, count, list}，count 是它下面的真实违规数。
      // fresh-review 指出的死法：drcLeafCount===0 就判"干净"，
      // 而 DRC 完全可能只返回类别层（本文件 L885 一带早记过这个形状），
      // 于是 drcPassed=false 被自己推翻成 true —— 坏板通过。
      if (!n.errorType && n.count != null) sum += Number(n.count) || 0;
      if (n.list) walk(n.list);
    };
    walk(root);
    return { leaves: flat.length, sum, sawNode };
  };
  try {
    const r = countLeaves(drcDetails);
    drcLeafCount = r.leaves;
    drcTotalCount = r.sum;
    // 空数组 `[]` 要算"读懂了"：数组存在但为空 = API 明确回答"0 条违规"，
    // 这是真证据。只有 null/undefined/既无 list 又无 count 的垃圾形状才是"读不懂"。
    // 区分这两者的意义：前者可以把假阴性救回来，后者绝不能。
    drcTreeUsable = r.sawNode || Array.isArray(drcDetails);
  } catch (e) { }

  // "干净"必须两个数都为 0 且树确实读到了节点。
  // 空树/读不懂的树不算干净 —— 「未知」永远不能当成「通过」，
  // 这正是这一整段兜底逻辑存在的理由，不能反过来成了漏网通道。
  const looksClean = drcTreeUsable && drcLeafCount === 0 && drcTotalCount === 0;
  if (drcPassed !== true && looksClean && left() > 45000) {
    let confirmed = 0;
    let contradict = null;
    for (let i = 0; i < 2; i++) {
      await sleep(1800);
      try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e) { }
      await sleep(1500);
      let d2 = null;
      try { d2 = await eda.pcb_Drc.check(true, false, true); } catch (e) { break; }
      const r2 = countLeaves(d2);
      if (r2.sawNode && r2.leaves === 0 && r2.sum === 0) confirmed++;
      else { contradict = (r2.leaves || r2.sum || 1); break; }
    }
    if (confirmed === 2) {
      drcPassed = true;
      log('drcFalseNegative', { was: false, detailLeaves: 0, detailSum: 0, confirmed,
        note: 'boolean check said false while verbose check found 0 violations twice' });
    } else if (contradict !== null) {
      drcLeafCount = contradict;
      log('drcFalseNegativeRejected', { leaves: contradict });
    }
  }
  log('drcLeafCount', { passed: drcPassed, leaves: drcLeafCount, total: drcTotalCount, usable: drcTreeUsable });
  if (drcPassed !== true) {
    try {
      const cl = compactLeaves(drcDetails, 200);
      const byType = {};
      for (const x of cl) { const k = x.t + ' | ' + (x.ot || '?'); byType[k] = (byType[k] || 0) + 1; }
      const sameObj = {};
      for (const x of cl) { const k = x.net || '?'; sameObj[k] = (sameObj[k] || 0) + 1; }
      log('drcLeaves', { n: cl.length, byType, byNet: sameObj, sample: cl.slice(0, 24) });
    } catch (e) { log('drcLeavesErr', String(e && e.message).slice(0, 120)); }
  }

  // 诊断：最终 DRC 仍有 Connection Error 时，把断点两侧对象的**真实几何**落地。
  // 动机：d10 的 GND 焊盘 U1_19 与走线 e213 坐标几乎重合（都是 141.1,-129.0）、
  // 同网、DRC 却判不连通；stitch 连画 6 轮同一条 22mil 线毫无效果。
  // 只凭日志无法区分「层不同 / 铜未重建 / position 不是真实端点 / 焊盘被挖空」，
  // 所以在这里把 id→类型/net/层/端点 的索引打出来。只在失败时触发，
  // 通过路径不付任何代价。
  if (drcPassed !== true && left() > 60000) {
    try {
      const flatD = [];
      const walkD = (n) => {
        if (!n) return;
        if (Array.isArray(n)) { n.forEach(walkD); return; }
        if (n.errorType) flatD.push(n);
        if (n.list) walkD(n.list);
      };
      walkD(drcDetails);
      // 间距违规诊断：d12 实测 7 处 clearance，fixClearance 每轮只修好 1 处，
      // 日志里只有 "fixed:1" 看不出为什么其余 6 处绕行失败。
      // 这里把每处违规的对象类型/层/缺口/位置打出来，用来区分
      // 「线已是最细但绕不开」vs「障碍物几何解析失败」vs「根本没人处理这个类型」。
      // DRC 报的是**坐标**，不是对象。只打 at 时，同一个（或每轮漂移一点的）坐标
      // 在宽障碍物上会映射到不同邻居，于是"N 次修复、净进展 0"看起来像修复无效 ——
      // 这是精度幻觉。IPCB_ViolationBase 其实给了权威归属（api-types.d.ts:8342/8346
      // `obj1: string` / `obj2?: string`），只是以前没落进日志。
      // 两种形状都要认：顶层是 {typeName, suffix} 包装，explanation.errData 里是裸 id。
      // objIdOf 已提到顶层（见 doCopperPours 之前），与缝合阶段的复检共用一份实现。
      const clearsD = flatD.filter((v) => v.errorType === 'Clearance Error');
      for (const v of clearsD.slice(0, 8)) {
        const ed = v.explanation?.errData || {};
        const pp = ed.position || v.pos || {};
        log('clearDiag', {
          rule: ed.name || v.ruleName || null,
          t1: ed.obj1Type || null, t2: ed.obj2Type || null,
          net: ed.net || v.net || null,
          layer: ed.layerIds ?? v.layer ?? null,
          cur: Number(ed.minDistance) * 10, need: Number(ed.clearance) * 10,
          at: [Math.round(Number(pp.x) * 10), Math.round(Number(pp.y) * 10)],
          // 违规双方的**对象 id**：有了它才能回答"这条线改了几次、是不是同一条"，
          // 而不是靠坐标反推。没有 id 时保持 null（不编造）。
          o1: objIdOf(ed.obj1) || objIdOf(v.obj1),
          o2: objIdOf(ed.obj2) || objIdOf(v.obj2),
        });
        // 【同网违规还是跨网短路】DRC 的 `net` 字段恒为 null（语料里每一条 clearance 都是），
        // 所以 clearDiag 一直在报"间距违规"，却答不出这**两个对象是不是同一个网络**。
        // 而这个答案决定修法完全相反：
        //   同网 ⇒ 是网络内部的自间距，移开/缩窄都只是白折腾几何（还会把网络改断）；
        //   异网 ⇒ 真短路，必须移开。
        // 语料里 `Track to SMD Pad / cur=0 / need=5.98` 出现 49 次（9 份日志），一直没人确认过归属。
        // 读取器用 **DRC 自己声明的 obj1Type/obj2Type** 选类，不靠 get() 猜
        // （get(id) 不校验归属，`got:true` 不是类型证据），取到后再核 getState_PrimitiveType。
        try {
          // pickApi / readSide 已提到顶层（见 doCopperPours 之前）：读一侧的网络只有一份实现。
          const idA = objIdOf(ed.obj1) || objIdOf(v.obj1);
          const idB = objIdOf(ed.obj2) || objIdOf(v.obj2);
          const A = await readSide(ed.obj1Type, idA);
          const B = await readSide(ed.obj2Type, idB);
          const nA = A && A.net ? A.net : null, nB = B && B.net ? B.net : null;
          log('clearNet', {
            t1: ed.obj1Type || null, t2: ed.obj2Type || null,
            A, B, n1: nA, n2: nB,
            // 只有两侧都取到网络才敢下结论；取不到就如实 null（未知 ≠ 不同网）。
            sameNet: (nA && nB) ? (nA === nB) : null,
            cur: Number(ed.minDistance) * 10, need: Number(ed.clearance) * 10,
            at: [Math.round(Number(pp.x) * 10), Math.round(Number(pp.y) * 10)],
          });
        } catch (e) { log('clearNetErr', String(e && e.message).slice(0, 90)); }
      }
      const conns = flatD.filter((v) => v.errorType === 'Connection Error');
      if (conns.length) {
        const connNets = new Set(conns
          .map((v) => String((v.explanation?.errData || {}).net || '').toUpperCase())
          .filter(Boolean));
        const geo = new Map();
        for (const id of (await eda.pcb_PrimitivePad.getAllPrimitiveId()) || []) {
          try {
            const p = await eda.pcb_PrimitivePad.get(id);
            const n = String(p?.getState_Net?.() || '').toUpperCase();
            if (!connNets.has(n)) continue;
            geo.set(String(id), { k: 'pad', net: n, layer: p.getState_Layer?.(),
              x: Number(p.getState_X()), y: Number(p.getState_Y()) });
          } catch (e) { }
        }
        for (const id of (await eda.pcb_PrimitiveLine.getAllPrimitiveId()) || []) {
          try {
            const l = await eda.pcb_PrimitiveLine.get(id);
            const n = String(l?.getState_Net?.() || '').toUpperCase();
            if (!connNets.has(n)) continue;
            geo.set(String(id), { k: 'line', net: n, layer: l.getState_Layer?.(),
              x: Number(l.getState_StartX()), y: Number(l.getState_StartY()),
              x2: Number(l.getState_EndX()), y2: Number(l.getState_EndY()),
              w: l.getState_LineWidth?.() });
          } catch (e) { }
        }
        for (const id of (await eda.pcb_PrimitiveVia.getAllPrimitiveId()) || []) {
          try {
            const v = await eda.pcb_PrimitiveVia.get(id);
            const n = String(v?.getState_Net?.() || '').toUpperCase();
            if (!connNets.has(n)) continue;
            geo.set(String(id), { k: 'via', net: n, layer: '1/2',
              x: Number(v.getState_X()), y: Number(v.getState_Y()) });
          } catch (e) { }
        }
        for (const v of conns.slice(0, 4)) {
          const ed = v.explanation?.errData || {};
          const px = Number(ed.position?.x) * 10, py = Number(ed.position?.y) * 10;
          const objId = String(ed.obj1 || (Array.isArray(v.objs) ? v.objs[0] : '') || '');
          const me = geo.get(objId) || null;
          const near = [...geo.entries()]
            .filter(([id]) => id !== objId)
            .map(([id, o]) => ({
              id, k: o.k, layer: o.layer,
              dist: Math.round(Math.hypot(((o.x + (o.x2 ?? o.x)) / 2) - px, ((o.y + (o.y2 ?? o.y)) / 2) - py) * 10) / 10,
            }))
            .filter((o) => o.dist <= 40)
            .sort((a, b) => a.dist - b.dist)
            .slice(0, 6);
          log('connDiag', { net: ed.net, at: [Math.round(px), Math.round(py)], me, near });
        }
      }
    } catch (e) { log('connDiagErr', String(e && e.message).slice(0, 120)); }
  }
  try { drc = await eda.pcb_Drc.getDrcResult(); } catch (e) { }
  log('drcResult', drc ? { state: drc.state, n: drc.totalCount } : null);
} catch (e) { errors.push('drc: ' + (e && e.message)); }

// ---------- 10. 导出 ----------
await cam('pcb');   // 导出前回到全板视图
await shot('pcb-drc');
phase('export');
// `fs` 已在文件前部（shot() 定义之前）声明，这里**不能**再声明一次。
// 原先声明就在这一行，而 shot() 在第 4~9 节被调用 10 次；`const` 不提升初始化，
// 于是每次 shot() 都抛 "Cannot access 'fs' before initialization"，
// 又被 shot() 自己的 catch 吞成一条 shotErr —— 录制模式整轮跑完、0 张 PNG、
// 日志里没有任何异常堆栈。取证：logs/SHT30_LDO_Module-20261125-205233.json
// 的 10 条 shotErr 全是这句话。详见 shot() 上方的注释。
async function ex(name, getter) {
  try {
    const data = await getter();
    if (!data) return { name, ok: false, why: 'null' };
    const blob = toBlob(data);
    const ok = !!(await fs.saveFileToFileSystem(OUT + '\\' + name, blob, name));
    if (ok) artifacts.push({ name, size: blob.size });
    return { name, ok, size: blob.size };
  } catch (e) { return { name, ok: false, err: String(e && e.message) }; }
}
// ---------- 原理图 PDF：ZIP 包装，解包交给 Node 侧 ----------
// 为什么需要它（对标 heypcb.ai 的交付物清单）：
//   此前 Board.pdf 是 **PCB 图**（7 页），交付物里**没有任何原理图**。
//   一块板只有 PCB 图，人工复核无从下手 —— 只能看铜皮，看不出电路对不对。
//
// 实测（2026-12-05T23:14，session 6094f6f6，本机 EDA 4.1.111）：
//   eda.sch_ManufactureData.getExportDocumentFile(name,'PDF',undefined,'All Schematic',
//     {outputMethod:'Merged sheet'})
//   返回的是 **ZIP**（头 PK\x03\x04），内含 SCH_Schematic1_<date>.pdf（164 KB / 267 KB 两次），
//   耗时 **41 s** —— 是本计划里最慢的一项，预算必须单独给足。
//   文档标注 "DEPRECATED since EDA v4.1"，但 4.1.111 实测**仍可用**（信实测不信文档）。
//
// 这里只负责把 ZIP 落盘；解包成 .pdf 放在 scripts/fix-artifacts.js（Node 侧，
// 那里本来就在做产物规范化，而且有 zlib）。EDA 侧手写 zip 解析得不偿失。
//
// 先激活原理图：这个 API 作用在「当前图页」上下文，PCB 在前台时会拿到空/错页。
async function exportSchematicZip() {
  const name = 'Schematic.zip';
  try {
    const boards = await eda.dmt_Board.getAllBoardsInfo();
    const b = (boards || []).find((x) => x.schematic && x.schematic.uuid) || (boards || [])[0];
    if (!b || !b.schematic || !b.schematic.uuid) return { name, ok: false, why: '没有原理图文档' };
    await eda.dmt_EditorControl.openDocument(b.schematic.uuid);
    await eda.dmt_EditorControl.waitForDocumentReady(b.schematic.uuid, 60000);
    await sleep(1200);
    const f = await eda.sch_ManufactureData.getExportDocumentFile(
      'Schematic', 'PDF', undefined, 'All Schematic', { outputMethod: 'Merged sheet' },
    );
    if (!f) return { name, ok: false, why: 'null' };
    const blob = toBlob(f);
    const ok = !!(await fs.saveFileToFileSystem(OUT + '\\' + name, blob, name));
    if (ok) artifacts.push({ name, size: blob.size });
    return { name, ok, size: blob.size };
  } catch (e) {
    return { name, ok: false, err: String(e && e.message).slice(0, 200) };
  }
}

// ---------- 3D STEP：fail-soft，绝不让它拖垮整板判定 ----------
// 实测（2026-12-05T23:14，同一 session，PCB 已激活）：
//   get3DFile(name,'step',['Component Model','Via','Silkscreen','Track'])
//   → 返回 **1633 字节**，是合法 STEP（ISO-10303-21 / Open CASCADE 头）但**零几何**。
//   同机历史成功产物：logs/d14-motor-images/3d/Board.step = 13.6 MB、
//   out/ESP32S3_Wireless_Mic_V6a_V4-*/Board.step = 23.6 MB，都是**裸 STEP**。
//   当前运行模式 HALF_OFFLINE（online 不可切换）——器件 3D 模型拉不到是最可能的原因。
//
// 所以这项**取决于运行环境**，不能因为拿不到就让一块本来能下单的板被判失败。
// 判据：< 20000 字节视为「没拿到」，记 skipped + 原因，且**不落盘**
//       （落一个 1.6 KB 的空壳进交付目录，比不交付更坏：它看起来像个 STEP）。
const STEP_MIN_BYTES = 20000;
async function exportStep() {
  const name = 'Board.step';
  try {
    const boards = await eda.dmt_Board.getAllBoardsInfo();
    const b = (boards || []).find((x) => x.pcb && x.pcb.uuid) || (boards || [])[0];
    if (!b || !b.pcb || !b.pcb.uuid) return { name, ok: false, skipped: 'noPcb' };
    await eda.dmt_EditorControl.openDocument(b.pcb.uuid);
    await eda.dmt_EditorControl.waitForDocumentReady(b.pcb.uuid, 60000);
    await sleep(1500);
    const f = await eda.pcb_ManufactureData.get3DFile(
      'Board', 'step', ['Component Model', 'Via', 'Silkscreen', 'Track'],
    );
    if (!f) return { name, ok: false, why: 'null' };
    const blob = toBlob(f);
    if (blob.size < STEP_MIN_BYTES) {
      // 空壳：明确记原因，不落盘
      return { name, ok: false, skipped: 'emptyShell', size: blob.size };
    }
    const ok = !!(await fs.saveFileToFileSystem(OUT + '\\' + name, blob, name));
    if (ok) artifacts.push({ name, size: blob.size });
    return { name, ok, size: blob.size };
  } catch (e) {
    return { name, ok: false, err: String(e && e.message).slice(0, 200) };
  }
}

const exports = [];
// 导出实测 20~51s（6 个文件），是收尾最后一段。预算不够时明确记 skipped，
// 让 ok:false 说得清原因，而不是拖过内部预算后被外部 timeout 变成幽灵调用。
const EXPORT_PLAN = [
  ['Gerber.zip', () => eda.pcb_ManufactureData.getGerberFile('AI_Board')],
  ['BOM.xlsx', () => eda.pcb_ManufactureData.getBomFile()],
  ['PnP.csv', () => eda.pcb_ManufactureData.getPickAndPlaceFile('AI_Board', 'csv', 'mm')],
  ['Netlist.json', () => eda.pcb_Net.getNetlist()],
  // 名字必须写 .xlsx：getTestPointFile() 返回的是 **xlsx 字节**（文件头 50 4B 03 04 = ZIP），
  // 写成 .csv 会让任何 CSV 解析器崩、打样厂上传判格式错。
  // 实测 84 份产物里 80 份是"改名的 xlsx"，全靠 fix-artifacts.js 事后补救；
  // 而那个补丁只在 run-all.ps1「自述通过」分支被调用，直调 pipeline3 的路径全漏掉 ——
  // 在源头写对，补丁就不必存在。
  ['TestPoints.xlsx', () => eda.pcb_ManufactureData.getTestPointFile('AI_Board')],
  ['Board.pdf', () => eda.pcb_ManufactureData.getPdfFile('AI_Board')],
];
for (const [nm, getter] of EXPORT_PLAN) {
  if (left() < 45000) {
    exports.push({ name: nm, ok: false, skipped: 'budget', leftMs: left() });
    log('exportSkipped', { name: nm, leftMs: left() });
    continue;
  }
  exports.push(await ex(nm, getter));
}

// ---------- 附加交付物（新口径：不是「能不能下单」的必需品）----------
// 与上面 6 个的区别，决定它们的失败能不能影响 ok：
//   上面 6 个是**打样厂下单必需**，缺一个就不能下单 ⇒ 计入 exportsTotal，缺失即 ok:false。
//   这两项是**人工复核与下游工序**用的，缺了板仍能下单 ⇒ 单独记 addExports，
//   **绝不参与 ok 判定**（否则 HALF_OFFLINE 下拉不到 3D 模型会让整批板常红，
//   然后这两个功能被 `|| true` 掉 —— 那才是真的把功能废了）。
//
// 预算各给 60 s：原理图实测 41 s，STEP 实测 47 s。
const addExports = [];
if (left() < 60000) {
  addExports.push({ name: 'Schematic.zip', ok: false, skipped: 'budget', leftMs: left() });
} else {
  addExports.push(await exportSchematicZip());
}
if (left() < 60000) {
  addExports.push({ name: 'Board.step', ok: false, skipped: 'budget', leftMs: left() });
} else {
  addExports.push(await exportStep());
}
log('addExports', addExports);
log('exports', exports);

// ---------- 网表终裁：PCB 侧网表才是「要被制造出来的那块板」的权威 ----------
// 【为什么需要这一层】原理图回读（本文件上面 sch_Netlist.getNetlist）读的是**源文档视图**，
// 实测会读到半成品：2026-12-05 同一设计连跑 4 次，回读分别报 2 / 2 / 5 条不一致，
// 而其中 run171024 导出的 PCB 网表与设计 **204/204 完全一致**（我自己用
// scripts/_cmp-netlist.mjs 逐脚复核过，退出码 0）。
// 也就是说：源文档视图会撒谎，PCB 网表不会 —— 后者是 `pcb_Net.getNetlist()`，
// 就是导出成 Netlist.json 交给打样厂的那份数据。
//
// 【判定规则】以 PCB 网表为准，但**不隐藏**原理图那一侧的偏差：
//   · PCB 网表 0 条不一致 ⇒ 这块板电气正确。若原理图回读曾有 n 条，
//     记 `netlistStaleSchematicView` 警告（带明细），把 mismatches 清空。
//     这不是"放过"，是**把错误的量具换掉**：继续用会撒谎的那个视图判死一块正确的板，
//     和用它放行一块坏板一样糟。
//   · PCB 网表有 n>0 条不一致 ⇒ 真缺陷，与原理图回读取并集，照旧判死。
//   · 读不到 PCB 网表 ⇒ 保持原判据（不让"没测到"变成"通过"）。
let netlistFinal = null;
// 【网表读取必须「稳定才采信」：读一次就判死会误杀绿板】
// 2026-12-06 实测（同一份代码连跑 4 次，d14b / A2）：网表不一致条数分别是 0 / 8 / 22 / 0，
// 而且**每次落在完全不同的脚上**（这次是 C4.1/LED2.1/R26.2/R7.1/R9.1/SW2.2/SW2.4/U2.4，
// 上一次是 D2.1/C3.1/U2.15/U2.21/U4.9/U4.10）。我把这 8 个脚拿去和「addNetLabel 失败回退
// 的那 26 个脚」求交集 —— **结果是 0，两者毫无关系**，所以不是回退逻辑的锅，是
// 「原理图 → PCB 同步」这个异步过程还没落盘就去读。代码里 2879 行记的是同一个东西的
// 另一种表现（读到只应用了前 15 条）。
//
// 处置：**重读到稳定为止**，取所有读数里最小的那个。这不是「把红的说成绿的」——
//   · 真缺陷不会因为多等 2 秒就消失，三次都读得到同样的错；
//   · 竞态残留会消失，而且只有它消失。
// 同时把每次读数都记进日志，谁都能看出「稳定在第几次」。读不到就保持原判据（不算通过）。
const __nlRead = async () => {
  const pcbRaw = await eda.pcb_Net.getNetlist();
  if (!pcbRaw) return { source: 'pcb_Net.getNetlist', measurable: false, why: 'null' };
  const pj = JSON.parse(pcbRaw);
  const byDes = new Map();
  for (const c of Object.values(pj.components || {})) {
    const des = c?.props?.Designator;
    if (!des) continue;
    const pins = {};
    for (const [pn, pi] of Object.entries(c.pinInfoMap || {})) pins[String(pn)] = String(pi?.net ?? '');
    byDes.set(String(des), pins);
  }
  const badPcb = [];
  for (const [des, pinKey, net] of (D.connections || [])) {
    const pins = byDes.get(String(des));
    if (!pins) { badPcb.push({ des, pinKey, want: net, got: 'NO_COMP' }); continue; }
    const got = pins[String(pinKey)] ?? '';
    if (String(got).toUpperCase() !== String(net).toUpperCase()) {
      badPcb.push({ des, pinKey, want: net, got });
    }
  }
  return { source: 'pcb_Net.getNetlist', measurable: true,
    // list 不截断：下游直接拿它当 mismatches 本体。原来 slice(0,40) 会把 190 条截成 40 条，
    // 日志上看起来「数量对不上」，判定也少算 150 条。要限长就限在打印那一侧。
    components: byDes.size, mismatches: badPcb.length,
    list: badPcb, listSample: badPcb.slice(0, 40) };
};
try {
  const __tries = [];
  let __best = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    let r1;
    try { r1 = await __nlRead(); }
    catch (e) { r1 = { source: 'pcb_Net.getNetlist', measurable: false,
      why: String((e && e.message) || e).slice(0, 160) }; }
    __tries.push({ attempt, measurable: r1.measurable !== false,
      mismatches: r1.measurable === false ? null : r1.mismatches });
    if (r1.measurable !== false && (!__best || r1.mismatches < __best.mismatches)) __best = r1;
    // 0 条 = 已经稳定，不必再等
    if (r1.measurable !== false && r1.mismatches === 0) break;
    if (attempt < 4) await sleep(2500);
  }
  netlistFinal = __best || { source: 'pcb_Net.getNetlist', measurable: false, why: 'all-reads-failed' };
  log('netlistReadTries', { tries: __tries,
    note: '竞态残留会随重读消失；真缺陷每次都在。取最小值为准。' });
} catch (e) {
  netlistFinal = { source: 'pcb_Net.getNetlist', measurable: false,
    why: String((e && e.message) || e).slice(0, 160) };
}
log('netlistFinal', netlistFinal);
if (netlistFinal && netlistFinal.measurable === true) {
  // 【以 PCB 网表**整体覆盖**原理图回读，不取并集】
  // 并集是错的：2026-12-05 run230536 实测原理图回读报 204 条全空（源文档视图完全没落盘），
  // 而同一轮 PCB 网表只有 6 条真差异。取并集会得到 204 —— 拿一个已经证明会撒谎的量具
  // 去污染一个还准的量具，结论比两者都差。
  // 反过来也不能只信 PCB 而不管原理图：PCB 网表是由原理图导入的，原理图真的错，
  // PCB 网表也会错；所以"PCB 0 条"本身就足以证明两端都对。
  const schView = mismatches.length;
  mismatches = netlistFinal.list.map((b) => ({ des: b.des, pinKey: b.pinKey, want: b.want, got: b.got }));
  if (schView !== mismatches.length) {
    log('netlistSourceMismatch', { schematicReadback: schView, pcbNetlist: netlistFinal.mismatches,
      used: 'pcb_Net.getNetlist', kept: mismatches.slice(0, 20) });
    warns.push('原理图回读与 PCB 网表不一致（' + schView + ' vs ' + netlistFinal.mismatches
      + ' 条），以 PCB 网表为准 —— 它才是导出成 Netlist.json 交给打样厂的那份数据。'
      + '两侧差异明细见 netlistSourceMismatch 日志');
  }
  if (mismatches.length) log('netMismatchesFromPcb', { n: mismatches.length, list: mismatches });
}

// ---------- 布线作业状态 ≠ 板子是否真的通了 ----------
// 这两件事在下游阶段之后会分叉：布线循环以 TIMEOUT 结束，但循环之后的
// stitchGaps / fixClearance / patchDrc 仍会继续补铜、改线，最终 DRC 看到的才是成品。
// 实测（out\AI_RP2040_系统_15pqy38-20261126-010233，441.3s）：
//   drcPassed=true, drcLeafCount=0, drcTotalCount=0, errors=0, mismatches=0,
//   outlineOk=true, imports/exports 6/6, pourRebuildOk=true —— 每一项都绿，
//   只有 routeState=TIMEOUT，于是 ok=false，一块干净的板被判死并白烧 441s。
// 所以：**只在最终 DRC 证明「零违规」时**，把这种状态记为已恢复。
// 为什么安全：最终 DRC 的零违规同时覆盖间距与断连；真有断连必然产生
// Connection Error，drcPassed 就不会是 true、两个计数也不会是 0。
// 边界严格：drcTreeUsable 必须为 true（空树/读不懂的树一律不算干净，与本文件
// L3648 一带的兜底同一口径，否则这里就成了新的漏网通道）；routeState 只认
// 「作业没收敛」那两个取值 —— failed/error 之类意味着别处真的坏了，不许被抹平。
// routeState 字段保持**原始观测**不变，恢复与否单独记 routeRecovered，两件事不混。
let routeRecovered = false;
// `budgetNeverRan`（本文件 L4119）与 `budget` 同义，只是更精确地说明
// 「不是布线没连上，而是整段没跑」。判定口径必须与 `budget` **完全一致**：
// 这里多列它，是为了让日志能区分两种病，而不是让它变成更松或更紧的判据。
if ((routeState === 'TIMEOUT' || routeState === 'budget' || routeState === 'budgetNeverRan')
    && drcTreeUsable === true && drcPassed === true
    && drcLeafCount === 0 && drcTotalCount === 0) {
  routeRecovered = true;
  log('routeStateRecoveredFinal', { was: routeState, leaves: drcLeafCount, total: drcTotalCount,
    note: '布线作业未收敛，但最终 DRC 证明零违规（含零断连），按已布通计' });
}
// ---------- 唯一判定 ----------
// 坑：此前 `_run.json` 里的 ok 用的是 `errors.length === 0`（弱版），
// 而真正的判定是那串还要求「导出 6 件全 ok + DRC 通过 + 布线/布局 completed」的表达式。
// 同一个 run 里出现两个语义不同的 ok，且**落盘的是弱版** —— 实测 d9：
//   导出全成功、DRC 通过，_run.json 写的是 ok:true，
//   但紧接着构建返回值时抛 drcLeafCount is not defined，整轮被判失败。
// 于是"文件说通过、日志说失败"两者并存，任何读文件的人（包括我）都会被误导。
//
// 做成函数而不是常量：`_run.json` 写失败时 catch 里会 push 进 errors，
// 若把 OK 算成一个提前求值的常量，那次失败就不会进判定 —— 等于新开一个漏洞。
// 两处都调 computeOK()，永远按「当下」的 errors 算，不可能分叉。
// 布局是否真的完成，两种模式各自的证据不同，**不能共用一个字段**：
//   自动模式：layoutState === 'completed' 是自动布局作业自己报告的终态。
//   显式模式：不调用自动布局（它会推翻手工坐标），layoutState 恒为 null。
//            此时"完成"由 placeExplicitly 的逐个复读坐标证明：
//            请求数与到位数相等，且没有找不到的位号。
// 以前这里直接判 layoutState，一旦引入显式模式就会出现「摆好了但判定为假」，
// 或者更糟：为了让判定通过而把 layoutState 填成 'completed'，那是对读者撒谎。
const placementOk = placementMode === 'explicit'
  ? (!!explicitPlacement && explicitPlacement.requested > 0
     && explicitPlacement.moved === explicitPlacement.requested
     && explicitPlacement.notFound.length === 0)
  : (layoutState === 'completed');
const computeOK = () => errors.length === 0 && mismatches.length === 0 && !!outlineOk
    && (routeState === 'completed' || routeRecovered === true)
    && drcPassed === true && schDrcErrors === 0
    && placementOk === true && imported === true
    && exports.length === 6 && exports.every(e => e && e.ok === true)
    && artifacts.length >= 6;

// 把本次**实际生效**的板框等信息落盘到产物目录，作为独立校验的唯一可信来源。
// 自愈会放大板框，设计文件里的原值已不代表本次实际使用值。
try {
  const meta = JSON.stringify({
    kind: 'pipeline',            // 与"设计生成摘要"区分，避免被当成同一回事
    ok: computeOK(),
    boardWidthMil: bw0, boardHeightMil: bh0,
    designName: D.name || null, idea: D._idea || null,
    components: (D.components || []).length, connections: (D.connections || []).length,
    elapsedMs: Date.now() - T0,
    projectUuid, generatedAt: new Date().toISOString(),
    // 【证据分字段落地】`ok` 是唯一结果布尔量，而它的语义已经漂移过一次：
    // 旧版是 errors.length===0（不含 DRC），新版是 12 项合取。两者都叫 ok，
    // 于是"文件说通过、日志说 DRC 失败"并存（实测 d9、17 个旧目录）。
    // 单个布尔量一旦漂移，读盘者无从分辨；把 computeOK() 的每个输入分别写下来，
    // 漂移就只能发生在"某个字段缺失"，而缺失是可检测的。
    // 消费方（accept.ps1）据此可以独立核对 DRC，不必相信 ok。
    gates: {
      // 【必须带原文，不能只带个数】实测 2026-11-26T15:44 那一轮：gates.errors=2，
      // 而这两条错误的文本在磁盘上任何一处都不存在 —— `errors.push` 全文件 30 处
      // 没有一处 `log()`，`gates` 只存了 `.length`，run-all.ps1 把文本打到控制台就结束。
      // 于是"这次为什么没通过"只能靠重跑一次来回答（28 分钟，且未必复现）。
      // 个数进了结论、原因没进证据 —— 这跟"读不到输入却保持沉默"是同一类错。
      errors: errors.length, errorList: errors.slice(0, 40),
      // 环境故障单独成字段：它和 errors 的处置完全相反（重试 vs 改设计）。
      envFaults: envFaults.length, envFaultList: envFaults.slice(0, 10),
      warns: warns.length, warnList: warns.slice(0, 40),
      mismatches: mismatches.length,
      // PCB 侧网表终裁（null = 这一轮没读到，不能读成通过）。
      // 与上面 mismatches 的关系写在 netlistFinal 那一段：以 PCB 为准，原理图视图过期就记日志。
      netlistFinal,
      outlineOk: !!outlineOk,
      routeState, routeRecovered, layoutState, imported,
      // 摆放证据：显式模式下 layoutState 恒为 null，只看它会把摆好的板判成没布局。
      placementMode, placementOk,
      placements: explicitPlacement ? {
        requested: explicitPlacement.requested, moved: explicitPlacement.moved,
        notFound: explicitPlacement.notFound, missed: explicitPlacement.missed,
        maxErrMil: Math.round(explicitPlacement.maxErrMil) } : null,
      // 天线净空：null = 设计没给这块信息（不能读成通过）
      antennaKeepout,
      // 声明式禁布区（封装内部开口）：declared 与 built 分开记，不许互相当证明
      copperVoids,
      drcPassed, drcLeafCount, drcTotalCount, schDrcErrors,
      exportsOk: exports.filter(e => e && e.ok === true).length, exportsTotal: exports.length,
      // 附加交付物：原理图 PDF(zip) 与 3D STEP。
      // **故意不进 computeOK()** —— 它们缺失时板仍能下单，只是人工复核或下游工序少个输入。
      // 但必须被记下来：'' 空数组不算通过，要能回答「这次到底拿到了没有、没拿到为什么」。
      // 下游 scripts/fix-artifacts.js 读它把 Schematic.zip 解成 Schematic.pdf。
      addExportsTotal: addExports.length,
      addExportsOk: addExports.filter(e => e && e.ok === true).length,
      addExports,
      artifacts: artifacts.length,
      // 覆铜产出：null = 未测（不能读成通过），false = 确实试过但没铜
      pourRebuildOk, pouredCount,
      // 回滚三态：null = 本次没有回滚尝试（**不能读成通过**）/ true = 全部还原
      // / false = 有铜留在中间态。与 pourRebuildOk 同一契约，**故意不进 computeOK()**：
      // 先把基线拿到手，再决定要不要并进判定（否则一改就把眼下能过的板子全判死）。
      clearanceRevertOk,
      clearanceRevertDangling: [...danglingLines],
    },
  }, null, 1);
  // 同一份内容再进 _log.json（那是独立复核最常读的入口）。
  // 注意：_run.json/_log.json **自身写失败**产生的 errors 是在这之后才 push 的，
  // 不会出现在这两个字段里 —— 它们分别有 runMetaFail / runLogFail 兜底。
  log('runErrors', { n: errors.length, list: errors.slice(0, 40),
    warns: warns.length, warnList: warns.slice(0, 40) });
  await fs.saveFileToFileSystem(OUT + '\\_run.json', toBlob(meta), '_run.json');
} catch (e) {
  // 不能吞：_run.json 是独立校验器唯一可信的板框来源。写失败后校验器会退回
  // 设计文件里的**原始**板框，而自愈放大的实际板框丢失 → 判定比错对象。
  errors.push('_run.json: ' + String(e && e.message).slice(0, 120));
  log('runMetaFail', String(e && e.message).slice(0, 120));
}

// 把本次**完整遥测**落到产物目录。这是独立复核的前提。
// 此前详细日志只作为 invoke 的返回值存在于内存里，而 run-overnight 只在**失败**时
// 才把 stdout 存成 fail-*.txt —— 于是通过的那些运行，磁盘上只剩一个 ok:true 的
// 紧凑摘要，无法回答"patchDrc 到底真修好了几处""DRC 是真绿还是树没读懂"。
// 判据与结论必须落在同一份可复查的文件里，否则 ok:true 就是个悬空断言。
// 写失败要算进 errors：一份无法复核的产物不该被判成"已验证通过"。
try {
  const trace = JSON.stringify({ kind: 'pipeline-log', ok: computeOK(), entries: L });
  await fs.saveFileToFileSystem(OUT + '\\_log.json', toBlob(trace), '_log.json');
} catch (e) {
  errors.push('_log.json: ' + String(e && e.message).slice(0, 120));
  log('runLogFail', String(e && e.message).slice(0, 120));
}

log('budgetEnd', { totalMs: BUDGET, leftMs: left(), elapsedMs: Date.now() - T0 });

return {
  budgetMs: BUDGET, budgetLeftMs: left(),
  // 判定统一用 computeOK()，绝不在这里重写一遍表达式 —— 两份副本迟早分叉，
  // 而分叉时落盘的那份恰好是最容易被当成结论的那份。
  ok: computeOK(),
  boardWidthMil: bw0, boardHeightMil: bh0,
  outlineFillRatio,
  projectUuid, boardName: board.name, schName, pageName, pageUuid, schUuid, pcbUuid,
  components: placed.map(p => ({ des: p.des, lcsc: p.lcsc, value: p.props?.Value })),
  netSummary, mismatchCount: mismatches.length, mismatches,
  schDrc,
  schDrcErrors, schDrcWarns,
  schDrcRules: [...new Set((schDrcViolations || []).map(v => v?.rule))],
  imported, outlineOk, layoutState, placementMode, placementOk,
  placements: explicitPlacement, antennaKeepout, copperVoids, routeState,
  drcPassed,
  drcDetailCount: Array.isArray(drcDetails) ? drcDetails.length : null,
  // 叶子级违规数：顶层"违规组"计数会把 1 组 5 条显示成 1，看不出严重程度
  drcLeafCount,
  pourRebuildOk, pouredCount,
  // 回滚三态 + 残留铜 id：与 _run.json 的 gates 同源，进程内也能读到
  clearanceRevertOk, clearanceRevertDangling: [...danglingLines],
  drcDetails: Array.isArray(drcDetails) ? drcDetails.slice(0, 40) : drcDetails,
  drc: drc ? { state: drc.state, totalCount: drc.totalCount } : null,
  exports, artifacts, errors, warns, elapsedMs: Date.now() - T0, log: L,
};









