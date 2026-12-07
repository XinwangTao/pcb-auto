#!/usr/bin/env node
'use strict';
/**
 * brief-check.js —— 交付期「想法 → 板上」核对闸门
 *
 * ## 它回答的问题，和别的闸门都不一样
 *
 * | 闸门 | 它回答的问题 |
 * |---|---|
 * | `audit-design.js`      | 这块板**电气上自洽**吗（网表、电源、引脚） |
 * | `failed 的 DRC`         | 这块板**几何上做得出来**吗 |
 * | `fabcheck.js`          | 这堆产物**能下单**吗 |
 * | **`brief-check.js`**   | **这块板是不是用户当初要的那块** |
 *
 * 前三者都可以全绿，而第四者是红的。实测（2026-12-05，分母见下）就撞到过：
 * `out/` 下 214 个 run / 161 个带 `_design.snapshot.json`，其中 9 个出现
 * 「同一位号、同值、换料号」的静默替换（例 C7：`C1651` → `C3850164`，值都是 2.2nF）。
 * 设计→交付这段的位号与料号是对得上的（137/137 精确匹配），
 * 但**「用户当初点名的那颗料」没有任何闸门在看**。
 *
 * ## 为什么必须读「交付物」而不是读设计
 *
 * `idea2design.js` 编译期已经有一道闸（「点名却没装」），但它比的是
 * **编译出来的 design** 与想法。而块板最后交付的是 `out/<run>/Netlist.json`。
 * 两者之间隔着一整条流水线（布局、布线、重试阶梯、换料）。实测那 9 个替换
 * 就发生在这段里，编译期闸门看不见。
 *
 * 所以本闸门的 `placedLcsc` **只从 Netlist.json 取**，不从设计取。
 * 这是它与编译期那道闸的唯一但决定性的区别。
 *
 * ## 三桶，不许合并
 *
 * - `onBoard: true`      —— 想法里的 X，板上找到了证据
 * - `onBoard: false`     —— 板上**所有**器件都在目录内，且没有一个认领 X ⇒ 确实没做到
 * - `unmeasurable`       —— 板上存在**目录外**器件，无法排除它提供了 X ⇒ **测不了**
 *
 * 「测不了」既不进通过分子，也不进失败的数。把它算成通过是本仓库反复踩过的坑
 * （见 `AGENTS.md`「量具读不到输入时不许沉默」）；把它算成失败同样有害，
 * 因为目录外器件是合法的（`d10/d11/d12` 就在用），会让闸门对所有用目录外件的板子常红，
 * 然后第二天有人加 `|| true`，闸门报废。
 *
 * 用法：
 *   node scripts/brief-check.js out/<run-dir>          # 查一个交付目录
 *   node scripts/brief-check.js out/<run-dir> --json   # 机读输出
 *   node scripts/brief-check.js designs/<d>.json       # 查一个设计文件
 *   node scripts/brief-check.js --selftest             # 自证：闸门会红
 *
 * 退出码：0 = 想法的每一条都在板上找到证据
 *         1 = 至少一条「确实没做到」（已排除测不了）
 *         2 = 没法测（没有 _idea、没有 Netlist.json、参数错、目录读不到）
 *
 * 环境变量 `BRIEF_CHECK_STRICT_UNMEASURABLE=1`：把「测不了」也判成 1。
 * 默认关，理由见上；CI 想收紧时显式打开，而不是让默认值兼职。
 */

const fs = require('fs');
const path = require('path');
const REQ = require('./requirements');

const ROOT = path.resolve(__dirname, '..');

/** 从 Netlist.json 取「交付物里真实存在的位号 -> 料号」。 */
function netlistPlaced(netlist) {
  const out = new Map(); // des -> lcsc
  const comps = (netlist && netlist.components) || {};
  const items = Array.isArray(comps) ? comps.entries() : Object.entries(comps);
  for (const [, v] of items) {
    if (!v || typeof v !== 'object') continue;
    const props = v.props || {};
    const des = props.Designator || v.designator || v.ref;
    const lcsc = props['Supplier Part'] || v.supplierId || v.lcsc || null;
    if (des) out.set(String(des), lcsc ? String(lcsc) : null);
  }
  return out;
}

/** 交付物里每个器件对外的「型号/值」文本，用于「用户点名的型号就在板上」判据。 */
function netlistValues(netlist) {
  const out = [];
  const comps = (netlist && netlist.components) || {};
  const items = Array.isArray(comps) ? comps.entries() : Object.entries(comps);
  for (const [, v] of items) {
    if (!v || typeof v !== 'object') continue;
    const p = v.props || {};
    for (const k of ['Value', 'Name', 'DeviceName', 'LCSC Part Name', 'Manufacturer Part']) {
      if (p[k]) out.push(String(p[k]));
    }
  }
  return out;
}

/** 交付物里每个器件的 {des, value, name}，用于判断「目录外器件有没有可能提供某功能」。 */
function netlistParts(netlist) {
  const out = [];
  const comps = (netlist && netlist.components) || {};
  const items = Array.isArray(comps) ? comps.entries() : Object.entries(comps);
  for (const [, v] of items) {
    if (!v || typeof v !== 'object') continue;
    const p = v.props || {};
    const des = p.Designator || v.designator || null;
    if (!des) continue;
    out.push({
      des: String(des),
      lcsc: p['Supplier Part'] ? String(p['Supplier Part']) : null,
      value: p.Value != null ? String(p.Value) : null,
      name: p.Name != null ? String(p.Name) : null,
      device: p.DeviceName != null ? String(p.DeviceName) : null,
    });
  }
  return out;
}

/**
 * 一个**目录外**器件有没有可能提供了某个功能？
 *
 * ## 为什么要问这个（2026-12-05 对抗性审查，实测）
 *
 * 第一版的口径是「板上有任何目录外器件 ⇒ 所有 feature 缺失都归『测不了』」。
 * 实测后果：一块板的 BOM 里只要有一颗目录外的 `100nF`，整块板的功能判定就全部降级 ——
 * 而 100nF 显然不可能提供「显示屏」或「按键输入」。
 * 一个 100nF 让闸门失明的代价，比它避免的假绿更大。
 *
 * ## 位号前缀是可靠信号
 *
 * 第二版只看 name/value 是否含功能词，于是 `Y1 = 12MHz` 被判成「无源件不可能承载功能」——
 * 而 Y 正是**晶振**，FEATURES 里恰好有「晶振」这条。value 只写频率，不含"晶振"二字。
 * 位号前缀在 EDA 里是强约定（Y=晶振、SW=按键、DS=显示、K=继电器），
 * 比名字更可靠。所以 FEATURES 每条都带 `prefixes`，这里用它。
 *
 * @param {object} part   {des, lcsc, value, name, device}
 * @param {object} feature  FEATURES 里的一条（带 re 与 prefixes）
 * @returns {'serves'|'cannot'|'unknown'}
 */
function unknownPartStance(part, feature) {
  const text = [part.value, part.name, part.device].filter(Boolean).join(' ');
  const prefix = String(part.des || '').toUpperCase().replace(/\d+$/, '');

  // 1) 名字自己说了它是什么
  if (text && feature.re.test(text)) return 'serves';
  // 2) 位号前缀能承载该功能（Y→晶振、SW→按键、DS→显示…）
  if ((feature.prefixes || []).includes(prefix)) return 'serves';
  // 3) 无源/分立件（R/C/L/F/D）不可能承载功能类需求。
  //    注意 L 与 D 在个别 feature 的 prefixes 里（DC-DC 要 L、太阳能要 D），
  //    但那一步已经在上面 return 了，走到这里说明该 feature 不需要它们。
  if (/^[RCLFD]$/.test(prefix)) return 'cannot';
  // 4) 其余（U / J / SW / Q / 无位号…）说不清 ⇒ 测不了
  return 'unknown';
}

/** 读一个 run 目录或一个设计文件，产出可判定的输入。 */
function loadTarget(target) {
  const p = path.resolve(target);
  if (!fs.existsSync(p)) return { error: `路径不存在: ${target}` };
  const st = fs.statSync(p);

  if (st.isDirectory()) {
    const snapP = path.join(p, '_design.snapshot.json');
    const nlP = path.join(p, 'Netlist.json');
    if (!fs.existsSync(snapP)) return { error: `${target} 缺 _design.snapshot.json（没有「原计划」可比）` };
    if (!fs.existsSync(nlP)) return { error: `${target} 缺 Netlist.json（没有「交付物」可比）` };
    let snap, nl;
    try {
      snap = JSON.parse(stripBom(fs.readFileSync(snapP, 'utf8')));
      nl = JSON.parse(stripBom(fs.readFileSync(nlP, 'utf8')));
    } catch (e) {
      return { error: `${target} 解析失败: ${e.message}` };
    }
    return { kind: 'run', label: path.basename(p), idea: snap._idea || '', placed: netlistPlaced(nl), snap, values: netlistValues(nl), parts: netlistParts(nl) };
  }

  let d;
  try {
    d = JSON.parse(stripBom(fs.readFileSync(p, 'utf8')));
  } catch (e) {
    return { error: `解析失败: ${e.message}` };
  }
  if (!d || !Array.isArray(d.components)) return { error: `${target} 不是设计文件（components 不是数组）` };
  const placed = new Map();
  for (const c of d.components) placed.set(String(c.des), c.lcsc ? String(c.lcsc) : null);
  return { kind: 'design', label: path.basename(p), idea: d._idea || '', placed, design: d,
           values: d.components.map((c) => c.value).filter(Boolean),
           // 设计文件里没有 EDA 的 Name/DeviceName，只能给 des + value。
           // 够用：判「目录外件能否承载功能」靠的就是位号与值（见 unknownPartStance）。
           parts: d.components.map((c) => ({
             des: String(c.des), lcsc: c.lcsc ? String(c.lcsc) : null, value: c.value != null ? String(c.value) : null,
           })) };
}

function stripBom(t) {
  return t.charCodeAt(0) === 0xFEFF ? t.slice(1) : t;
}

/** 从 Netlist 取「位号 -> {lcsc, value}」，比 netlistPlaced 多带 value。 */
function netlistDetail(netlist) {
  const out = new Map();
  const comps = (netlist && netlist.components) || {};
  const items = Array.isArray(comps) ? comps.entries() : Object.entries(comps);
  for (const [, v] of items) {
    if (!v || typeof v !== 'object') continue;
    const p = v.props || {};
    const des = p.Designator || v.designator || v.ref;
    if (!des) continue;
    out.set(String(des), {
      lcsc: p['Supplier Part'] ? String(p['Supplier Part']) : (v.supplierId ? String(v.supplierId) : null),
      value: p.Value != null ? String(p.Value) : (p.Name != null ? String(p.Name) : null),
    });
  }
  return out;
}

/**
 * 把 value 文本归一成「基准单位下的数值」，只做**无损**等价，绝不跨物理量折算。
 *
 * 动机（实测）：不归一的话，一块板会报出 14 条值差异，其中 13 条是**同物异名**：
 *   `1k` -> `1kΩ`、`10k` -> `10kΩ`、`5.1k` -> `5.1kΩ`（只是 EDA 补了单位符）
 *   `100R` -> `100Ω`（R 是电阻的行业简写）
 *   `LED-Green` -> `KT-0805G`、`PTT` -> `Switch3x4x2`、`ESP32-S3-WROOM-1-N16` -> `2.4GHz`
 * 而真正危险的那一条 `2.2nF` -> `2.2pF`（差 1000 倍）被淹没在 13 条噪声里。
 * 一个 14 行里只有 1 行有意义的警告，等于没有警告 —— 这正是 `AGENTS.md`
 * 「闸门必须能失败」的反面：闸门响了但没人看。
 *
 * 归一规则（第一版按字符串前缀比对，把 100R 与 100Ω 误报成冲突 —— 归一不足会造成假红，
 * 假红比漏报更快毁掉闸门，所以改成按基准单位折算）：
 *   电阻： '' 或 R -> Ω×1 ；K -> ×1e3 ；M -> ×1e6 ；MEG -> ×1e6
 *   电容： F -> ×1 ；M/MF -> ×1e-3 ；U/UF -> ×1e-6 ；N/NF -> ×1e-9 ；P/PF -> ×1e-12
 *   电感： H -> ×1 ；MH -> ×1e-3 ；UH -> ×1e-6 ；NH -> ×1e-9
 *   1k / 1kΩ / 1K / 1 k / 1000  ->  同为 1000Ω  ✅ 不报
 *   100R / 100Ω / 100           ->  同为 100Ω   ✅ 不报
 *   2.2nF / 2.2pF               ->  2.2e-9 vs 2.2e-12 ❌ 必须报
 *   自由文本（LED-Green / SPK-2P / MPU6050-YJLTY）-> null（不可比，跳过不报）
 *
 * @returns {{key:string}|null} null = 不是「数值+单位」，无法比对
 */
const UNIT_TABLE = [
  // [正则, 物理量, 倍率]
  [/^(MEG)$/, 'OHM', 1e6],
  [/^(K|KΩ|KR)$/, 'OHM', 1e3],
  [/^(M)$/, 'OHM', 1e6],
  [/^(R)?$/, 'OHM', 1],
  [/^(F)$/, 'F', 1],
  [/^(M|MF)$/, 'F', 1e-3],
  [/^(U|UF|Μ|ΜF)$/, 'F', 1e-6],
  [/^(N|NF)$/, 'F', 1e-9],
  [/^(P|PF)$/, 'F', 1e-12],
  [/^(H)$/, 'H', 1],
  [/^(MH)$/, 'H', 1e-3],
  [/^(UH|ΜH)$/, 'H', 1e-6],
  [/^(NH)$/, 'H', 1e-9],
];

function parseValue(text) {
  if (text == null) return null;
  let t = String(text).trim().toUpperCase().replace(/\s+/g, '');
  if (!t) return null;
  // 单位符号归一：Ω / OHM / 欧 一律去掉（1kΩ 与 1k 是同一个东西）
  t = t.replace(/Ω|OHM|欧/g, '');
  // 纯数值 + 可选后缀：1K / 4.7K / 100N / 2.2NF / 10U / 100R / 100
  const m = /^([\d.]+)([A-ZΜ]*)$/.exec(t);
  if (!m) return null; // 自由文本，不可比
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  const suffix = m[2];
  for (const [re, qty, mult] of UNIT_TABLE) {
    if (!re.test(suffix)) continue;
    const base = num * mult;
    // 用 6 位有效数字做键，避免浮点尾差（2.2e-9 vs 2.2000000000000003e-9）
    const key = `${qty}:${Number(base.toPrecision(6))}`;
    return { key, qty, base, raw: t };
  }
  return null; // 后缀不认识 -> 不可比，不报（宁可漏报也不假红）
}

/** 两个 value 文本是否「可比且确实不同」。不可比时返回 false（不报）。 */
function valuesConflict(a, b) {
  const pa = parseValue(a);
  const pb = parseValue(b);
  if (!pa || !pb) return false; // 任一侧是自由文本/未知单位 -> 无法判断 -> 不报
  if (pa.qty !== pb.qty) return false; // 物理量不同（电阻 vs 电容）本就不可比
  return pa.key !== pb.key;
}

/**
 * 设计(创作源) vs 交付物 的漂移比对。
 *
 * 回答的是另一个问题：**流水线有没有偷偷改掉作者写的东西**。
 * 与 brief-check 主体的分工：
 *   - 主体问「板是不是用户要的那块」（想法 vs 交付）
 *   - 这里问「板是不是作者写的那块」（designs/*.json vs 交付）
 *
 * 实测为什么需要它（2026-12-05；分母 = out/ 下 161 个带 _design.snapshot.json 的 run）：
 *   - 交付网表 vs 构建快照：137/137 位号+料号**完全一致**（这段是严密的）
 *   - 构建快照 vs `designs/<name>.json`：9 个不一致，其中 9/9 是
 *     「同一位号、换了料号」（例 C7 `C1651` → `C3850164`）
 *   - 再往下看更糟：`designs/` 写 `2.2nF`，交付网表写 `2.2pF`（差 1000 倍），
 *     而**没有任何闸门会因此变红** —— 因为交付期从来没有读过 designs/。
 *
 * 判据分级（刻意的）：
 *   - 换料号 / 少了位号 / 多了位号  ⇒ **硬失败**（exit 1）
 *   - 同料号但 value 文本不同      ⇒ **警告**，不改退出码。
 *     原因：Netlist 的 Value 是 EDA 自己按库里的 Name 填的，
 *     写成 "2.54-2P ZZDK-R" vs "SPK-2P" 这种同物异名是常态，
 *     把它判成失败会让闸门常红然后被 `|| true` 掉。
 *     但它必须**被打印出来**，因为 2.2nF→2.2pF 这类差别是人眼一眼能认的。
 *
 * @returns {{substituted: object[], missing: object[], extra: object[], valueDiff: object[]}}
 */
function diffAgainstDesign(runNetlist, design) {
  const got = netlistDetail(runNetlist);
  const want = new Map();
  for (const c of design.components || []) {
    want.set(String(c.des), { lcsc: c.lcsc ? String(c.lcsc) : null, value: c.value != null ? String(c.value) : null });
  }
  const substituted = [];
  const valueDiff = [];
  for (const [des, w] of want) {
    const g = got.get(des);
    if (!g) { continue; } // 由 missing 桶负责
    if (w.lcsc && g.lcsc && w.lcsc !== g.lcsc) {
      substituted.push({ des, designLcsc: w.lcsc, builtLcsc: g.lcsc, designValue: w.value, builtValue: g.value });
    } else if (valuesConflict(w.value, g.value)) {
      // 只有「两边都是数值+单位，且归一后仍不同」才报。
      // 同物异名（1k vs 1kΩ）与自由文本（LED-Green vs KT-0805G）都不报，
      // 否则一块板 14 条警告里 13 条是噪声，真正危险的 2.2nF→2.2pF 会被淹掉。
      valueDiff.push({ des, lcsc: w.lcsc || g.lcsc, designValue: w.value, builtValue: g.value });
    }
  }
  const missing = [...want.keys()].filter((d) => !got.has(d)).map((d) => ({ des: d, ...want.get(d) }));
  const extra = [...got.keys()].filter((d) => !want.has(d)).map((d) => ({ des: d, ...got.get(d) }));
  return { substituted, missing, extra, valueDiff };
}

/**
 * 主判定。
 *
 * 四桶（比第一版多一桶）：
 *   onBoard      板上找到证据
 *   missing      **确实**没做到
 *   unmeasurable 测不了（只有"可能承载该功能"的目录外器件存在时）
 *   warnings     soft 条目：概念词推出的器件需求，缺失只提醒不判失败
 *
 * @returns {{items: object[], missing: object[], unmeasurable: object[], warnings: object[],
 *            measured: number, unknownCount: number, unknownCouldServe: number}}
 */
function evaluate(idea, placed, values = [], parts = []) {
  const lcscList = [...placed.values()].filter(Boolean);
  const desigOf = (lcsc) => {
    for (const [des, l] of placed) if (l === lcsc) return des;
    return null;
  };
  const all = REQ.buildBriefChecklist(idea, { placedLcsc: lcscList, designatorOf: desigOf, placedValues: values });

  const catalog = REQ.loadCatalog();
  const knownLcsc = new Set(catalog.parts.map((p) => String(p.lcsc)));
  const unknownParts = parts.filter((p) => p.lcsc && !knownLcsc.has(String(p.lcsc)));

  // feature label -> FEATURES 正则，供 unknownPartStance 判断「目录外件能不能提供它」
  const featById = new Map(REQ.FEATURES.map((f) => [f.need, f]));

  const missing = [];
  const unmeasurable = [];
  const warnings = [];
  let unknownCouldServe = 0;
  for (const it of all) {
    if (it.onBoard) continue;
    // soft：概念词（ESD/保护）推出的器件需求，缺失只提醒
    if (it.soft) { warnings.push({ ...it, reason: '概念词推出的器件需求，用户可用别的器件满足' }); continue; }
    if (it.kind !== 'feature') { missing.push(it); continue; }

    // feature：只有当存在「可能承载该功能」的目录外器件时才说不清
    const feat = featById.get(it.label);
    const stances = unknownParts.map((p) => unknownPartStance(p, feat));

    // ★ 2026-12-05 对抗性审查修正（假红，实测）：
    //   第一版只问「目录外件会不会提供」，没问「它**明确**提供了吗」。
    //   实测：想法「做一个带 OLED 显示的记录仪」，板上 U9 的 Name 就是
    //   `OLED 0.96 I2C`（目录外件），却被判「显示屏缺失」。
    //   一个器件自报提供了该功能，就是提供了 —— 它在我们目录里还是目录外，
    //   与「板上有没有这件事」无关。这条与 partServes 同口径，只是数据源不同。
    if (stances.includes('serves')) {
      const who = unknownParts.filter((p, i) => stances[i] === 'serves').map((p) => p.des);
      it.onBoard = true;
      it.evidence = ['目录外器件 ' + who.slice(0, 3).join(',') + ' 自报提供该功能'];
      it.viaUnknownPart = true;
      continue;
    }

    if (stances.includes('unknown')) {
      const who = unknownParts.filter((p, i) => stances[i] === 'unknown').map((p) => p.des);
      unknownCouldServe++;
      unmeasurable.push({ ...it, reason: `板上目录外器件 ${who.slice(0, 3).join(',')} 可能承载该功能` });
    } else {
      missing.push(it);
    }
  }

  // ★ 2026-12-05 对抗性审查修正（假红，实测）：「一个需求只该扣一次分」。
  //
  //   KEYWORDS 映射出的 part 条目回答的是「**我们编译器**打算装哪颗料」，
  //   而 feature 条目回答「**用户**要什么能力」。两者会撞车：
  //   想法「做一个带 OLED 显示的记录仪」既产生 feature「显示屏」，
  //   又产生 part「0.96 寸 OLED 显示屏 (C5248080)」。
  //   当板上有一块目录外 OLED 把 feature 满足掉之后，再因为「没装 C5248080」
  //   判一次失败，就是同一个需求扣两次分 —— 用户要的是显示屏，他拿到了。
  //
  //   规则：part 条目若被某条**已满足**的 feature 覆盖（按 role/name 匹配同一正则），
  //   降级为 soft 警告。反过来，若那条 feature 本身没满足，part 保持硬缺失
  //   （B1 的「5.1k 上拉」没有对应 feature，仍然是硬失败）。
  const servedFeatures = new Set(all.filter((i) => i.kind === 'feature' && i.onBoard).map((i) => i.label));
  if (servedFeatures.size > 0) {
    for (const it of [...missing]) {
      if (it.kind !== 'part') continue;
      const covered = REQ.FEATURES.find((f) => servedFeatures.has(f.need) && f.re.test(it.label));
      if (!covered) continue;
      missing.splice(missing.indexOf(it), 1);
      warnings.push({
        ...it,
        reason: `「${covered.need}」这条能力已由板上其它器件满足，未装我们目录里的这颗料不算缺陷`,
      });
    }
  }

  return {
    items: all, missing, unmeasurable, warnings,
    measured: all.length, unknownCount: unknownParts.length, unknownCouldServe,
  };
}

function report(label, ev, asJson) {
  if (asJson) {
    console.log(JSON.stringify({
      target: label,
      measured: ev.measured,
      unknownParts: ev.unknownCount,
      unknownCouldServe: ev.unknownCouldServe,
      onBoard: ev.items.filter((i) => i.onBoard).length,
      missing: ev.missing,
      unmeasurable: ev.unmeasurable,
      warnings: ev.warnings,
    }, null, 1));
    return;
  }
  const ok = ev.items.filter((i) => i.onBoard).length;
  console.log('想法 → 板上 核对');
  console.log('='.repeat(64));
  console.log(`${label}  条目 ${ev.measured} 条：板上找到 ${ok} / 未做到 ${ev.missing.length}` +
    ` / 测不了 ${ev.unmeasurable.length} / 仅警告 ${ev.warnings.length}`);
  if (ev.unknownCount) {
    console.log(`  目录外器件 ${ev.unknownCount} 个，其中 ${ev.unknownCouldServe} 个可能承载功能（只有它们才让判定变成「测不了」）`);
  }
  for (const i of ev.items) {
    if (i.onBoard) continue;
    const isWarn = ev.warnings.includes(i);
    const tag = isWarn ? 'warn' : (ev.missing.includes(i) ? 'FAIL' : 'SKIP');
    const kindCn = i.kind === 'feature' ? '功能' : i.kind === 'rail' ? '电压轨'
      : i.kind === 'named-model' ? '型号' : '器件';
    console.log(`  [${tag}] ${kindCn} ${i.label}` + (i.why ? `  — ${i.why}` : ''));
  }
  console.log('='.repeat(64));
  if (ev.missing.length === 0 && ev.unmeasurable.length === 0) console.log('结论: PASS 想法的每一条都在板上找到证据');
  else if (ev.missing.length === 0) console.log('结论: 未能完全判定（只有测不了的条目，没有确证的缺失）');
  else console.log(`结论: FAIL ${ev.missing.length} 条确实没做到`);
}

// ---------------------------------------------------------------------------
// 自证：闸门必须能红。只在好样本上跑一遍不算验证。
// ---------------------------------------------------------------------------
function selftest() {
  // --- 第一部分：想法 -> 板上（主体判据）---
  const cases = [
    {
      name: '红：想法要 CAN，板上没有',
      idea: '做一个 CAN 总线温湿度节点',
      placed: new Map([['U1', 'C86346']]),
      wantExit: 1,
    },
    {
      name: '绿：想法要温湿度，板上有 SHT30',
      idea: '做一个温湿度采集板',
      placed: new Map([['U1', 'C86346']]),
      wantExit: 0,
    },
    {
      // 纯「测不了」用例：想法只含功能词（不点名任何目录内料号），
      // 板上又只有目录外器件 ⇒ 既证明不了做到，也证不了没做到。
      // 用「无线通信」是因为 KEYWORDS 里没有对应词条，不会额外产生「点名器件」条目；
      // 若换成「CAN 总线」，CAN 同时命中 KEYWORDS(C1544356) ⇒ 会多出确证的缺失项，
      // 优先级按设计应落到 1，那样就不是纯测不了用例了（第一版就是这么写错的）。
      name: '测不了：想法要无线通信，板上只有目录外件',
      idea: '做一个支持无线通信的板子',
      placed: new Map([['U9', 'C99999999']]),
      // parts 必须给：新口径按「位号 + 值」判断目录外件能否承载功能。
      // 位号 U（IC/模组）说不出它能做什么 ⇒ 测不了；若位号是 C 且值是 100nF，
      // 就应当判 missing 而不是测不了（见 C1）。
      parts: [{ des: 'U9', lcsc: 'C99999999', value: '模组', name: '模组' }],
      wantExit: 2,
    },
    {
      name: '红：点名了 22P 排针，板上只有 8P（别名等价仍在，故应为绿）',
      idea: '用 22P 排针引出信号',
      placed: new Map([['H1', 'C9900192758']]),
      wantExit: 0,
    },
    {
      name: '红：点名 OLED，板上没有',
      idea: '做一个带 OLED 显示的温湿度记录仪',
      placed: new Map([['U1', 'C86346']]),
      wantExit: 1,
    },

    // ---- 以下 5 条是 2026-12-05 对抗性审查抓到的真实缺陷，作为回归钉子 ----
    // 每一条都曾经给出错误答案。它们钉的不是「实现能跑」，而是「实现不撒谎」。
    {
      // 缺陷 A1（假红）：「开关电源」里的「开关」曾被当成按键输入。
      // 期望只剩 DC-DC 变换一条缺失（AMS1117 是线性，确实不是开关型），
      // 不该多出「按键输入」。
      name: 'A1 开关电源 ≠ 按键输入（只该缺 DC-DC，不该缺按键）',
      idea: '做一个 5V 转 3.3V 的开关电源模块',
      placed: new Map([['U1', 'C6186']]),
      wantExit: 1,
      wantMissing: ['DC-DC 变换'],
    },
    {
      // 缺陷 A2（假红）：裸 `驱动` 曾把 LED 驱动当成电机驱动。
      name: 'A2 LED 驱动 ≠ 电机驱动',
      idea: '做一个 LED 驱动板，恒流输出',
      placed: new Map([['U1', 'C2297']]),
      wantExit: 0,
    },
    {
      // 缺陷 B1（假绿，最严重）：namedHits 曾做成全局豁免 ——
      // 板上只有 USBLC6，却给「电阻 5.1k」「TVS 5V」都作保。
      // 现在 USBLC6 只为自己那条 named-model 负责；TVS 是 soft 只警告；
      // 但「电阻 5.1k」怎么算？它来自 `/上拉/`（硬），板上没有 → 必须判缺失。
      name: 'B1 一个 USBLC6 不许给别的条目作保',
      idea: '用 USBLC6 做 ESD 保护，和 5.1k 上拉',
      placed: new Map([['U1', 'C7519']]),
      wantExit: 1,
    },
    {
      // 缺陷 B2（假绿）：同一型号曾给多个条目作保。
      name: 'B2 板上只有一个型号，其余点名型号必须各自判缺',
      idea: '用 USBLC6 做 ESD，用 TPS54360 做降压',
      placed: new Map([['U1', 'C7519']]),
      wantExit: 1,
    },
    {
      // 缺陷 C1：一颗目录外 100nF 曾把整块板的功能判定全部降级成「测不了」。
      // 现在无源件（R/C/L/F/D/Y）不可能承载功能 ⇒ 应判 missing（exit 1），不是 2。
      name: 'C1 一颗目录外 100nF 不许让整板判定失明',
      idea: '做一个带 OLED 显示的温湿度记录仪',
      placed: new Map([['U1', 'C86346'], ['C9', 'C99999999']]),
      values: ['SHT30', '100nF'],
      parts: [{ des: 'C9', lcsc: 'C99999999', value: '100nF', name: '100nF' }],
      wantExit: 1,
    },
    {
      // 缺陷 E1（假绿）：U 位号没有区分度 —— 任何 IC 都是 U。
      // 第二版把 U 放进「无线通信」的 prefixes，于是 U9=模组 被判「提供了无线通信」，
      // 而那块板是空的。位号前缀只在**排他**时才配当证据。
      name: 'E1 U 位号不等于提供了无线通信',
      idea: '做一个支持无线通信的板子',
      placed: new Map([['U9', 'C99999999']]),
      parts: [{ des: 'U9', lcsc: 'C99999999', value: '模组', name: '模组' }],
      wantExit: 2,
    },
    {
      // 缺陷 E2（假绿）：「RTC 晶振」是**晶振**，不是要 RTC 芯片 + 备电。
      // 实测 out/Crystal_RTC_Clock 上只有两颗晶体，曾被判「RTC 已满足」。
      name: 'E2 RTC 晶振 ≠ 要 RTC 芯片',
      idea: '双时钟电路：12MHz 主晶振，32.768kHz RTC 晶振，负载电容匹配',
      placed: new Map([['Y1', 'C9002'], ['Y2', 'C32346'], ['C1', 'C1548']]),
      values: ['12MHz', '32.768kHz', '15pF'],
      parts: [
        { des: 'Y1', lcsc: 'C9002', value: '12MHz', name: '12MHz' },
        { des: 'Y2', lcsc: 'C32346', value: '32.768kHz', name: '32.768kHz' },
        { des: 'C1', lcsc: 'C1548', value: '15pF', name: '15pF' },
      ],
      wantExit: 0,
    },
    {
      // 反面：真要 RTC 芯片时，只有晶振必须判缺
      name: 'E3 要 RTC 芯片时，只有晶振必须判缺',
      idea: '做一个 RTC 电路，带备电电池',
      placed: new Map([['Y1', 'C9002'], ['C1', 'C1548']]),
      values: ['12MHz', '15pF'],
      parts: [
        { des: 'Y1', lcsc: 'C9002', value: '12MHz', name: '12MHz' },
        { des: 'C1', lcsc: 'C1548', value: '15pF', name: '15pF' },
      ],
      wantExit: 1,
    },
  ];
  let bad = 0;
  let total = 0;
  for (const c of cases) {
    total++;
    const ev = evaluate(c.idea, c.placed, c.values || [], c.parts || []);
    const code = ev.missing.length > 0 ? 1 : (ev.unmeasurable.length > 0 ? 2 : 0);
    const ok = code === c.wantExit;
    // 可选：精确断言缺的是哪几条（比只对退出码更严）
    let detail = '';
    let detailOk = true;
    if (c.wantMissing) {
      const gotLabels = ev.missing.map((m) => m.label).sort();
      const wantLabels = [...c.wantMissing].sort();
      detailOk = JSON.stringify(gotLabels) === JSON.stringify(wantLabels);
      detail = `  缺失=[${gotLabels.join(',')}]`;
    }
    if (!ok || !detailOk) bad++;
    console.log(`${ok && detailOk ? 'PASS' : 'FAIL'}  ${c.name}  期望 exit ${c.wantExit}，实得 ${code}` +
      `（缺 ${ev.missing.length} / 测不了 ${ev.unmeasurable.length} / 警告 ${ev.warnings.length}）${detail}`);
  }

  // --- 第二部分：设计 -> 交付（漂移判据）---
  // 这一组用真实语料里抓到过的那次换料做夹具：designs 写 C3850164/2.2nF，
  // 交付网表是 C1651/2.2pF —— 料号和值都变了。
  const designFixture = {
    components: [
      { des: 'C7', lcsc: 'C3850164', value: '2.2nF' },
      { des: 'H1', lcsc: 'C49023793', value: 'SPK-2P' },
      { des: 'R1', lcsc: 'C11702', value: '1k' },
    ],
  };
  const mkNetlist = (rows) => ({
    components: Object.fromEntries(rows.map(([des, lcsc, value], i) => [
      'k' + i, { props: { Designator: des, 'Supplier Part': lcsc, Value: value } },
    ])),
  });
  const driftCases = [
    {
      name: '红：换料号 C3850164 -> C1651',
      nl: mkNetlist([['C7', 'C1651', '2.2pF'], ['H1', 'C49023793', 'SPK-2P'], ['R1', 'C11702', '1k']]),
      want: { sub: 1, miss: 0, extra: 0, valDiff: 0 },
    },
    {
      name: '绿：料号一致，value 是自由文本同物异名（不可比，不报）',
      nl: mkNetlist([['C7', 'C3850164', '2.2nF'], ['H1', 'C49023793', '2.54-2P ZZDK-R'], ['R1', 'C11702', '1k']]),
      want: { sub: 0, miss: 0, extra: 0, valDiff: 0 },
    },
    {
      // 归一的关键用例：R1 写 1k，EDA 填 1kΩ —— 同一个东西，不许报
      name: '绿：单位符差异 1k vs 1kΩ（归一后等价，不报）',
      nl: mkNetlist([['C7', 'C3850164', '2.2nF'], ['H1', 'C49023793', 'SPK-2P'], ['R1', 'C11702', '1kΩ']]),
      want: { sub: 0, miss: 0, extra: 0, valDiff: 0 },
    },
    {
      // 第一版按字符串前缀比对时，这条被误报成冲突（100R vs 100Ω）→ 假红。
      // 假红比漏报更快毁掉闸门，所以按基准单位折算。
      // 注意夹具要跟着改：默认夹具的 R1 是 1k(=1000Ω)，拿 100R(=100Ω) 去比是**真不同**，
      // 那测的就不是归一了。所以这条单独给 design 覆盖。
      name: '绿：行业简写 100R vs 100Ω（折算后等价，不报）',
      design: { components: [{ des: 'R1', lcsc: 'C11702', value: '100R' }] },
      nl: mkNetlist([['R1', 'C11702', '100Ω']]),
      want: { sub: 0, miss: 0, extra: 0, valDiff: 0 },
    },
    {
      // 归一不许过度：nF 与 pF 差 1000 倍，必须报出来
      name: '黄：同料号但 2.2nF vs 2.2pF（必须报值差）',
      nl: mkNetlist([['C7', 'C3850164', '2.2pF'], ['H1', 'C49023793', 'SPK-2P'], ['R1', 'C11702', '1k']]),
      want: { sub: 0, miss: 0, extra: 0, valDiff: 1 },
    },
    {
      name: '红：少了一个位号',
      nl: mkNetlist([['C7', 'C3850164', '2.2nF'], ['H1', 'C49023793', 'SPK-2P']]),
      want: { sub: 0, miss: 1, extra: 0, valDiff: 0 },
    },
    {
      name: '红：多了一个位号',
      nl: mkNetlist([['C7', 'C3850164', '2.2nF'], ['H1', 'C49023793', 'SPK-2P'], ['R1', 'C11702', '1k'], ['X9', 'C1', 'v']]),
      want: { sub: 0, miss: 0, extra: 1, valDiff: 0 },
    },
  ];
  console.log('\n设计 -> 交付 漂移比对');
  for (const c of driftCases) {
    total++;
    const d = diffAgainstDesign(c.nl, c.design || designFixture);
    const ok = d.substituted.length === c.want.sub && d.missing.length === c.want.miss &&
      d.extra.length === c.want.extra && d.valueDiff.length === c.want.valDiff;
    if (!ok) bad++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.name}  实得 换料${d.substituted.length}/缺${d.missing.length}` +
      `/多${d.extra.length}/值差${d.valueDiff.length}`);
  }

  console.log(bad === 0 ? `\nselftest PASS：${total} 类判定都按预期落位` : `\nselftest FAIL：${bad}/${total} 例不符`);
  return bad === 0 ? 0 : 1;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) {
    process.exit(selftest());
  }
  const asJson = args.includes('--json');
  const vsDesign = args.includes('--vs-design');
  const targets = args.filter((a) => !a.startsWith('-'));

  if (targets.length === 0) {
    console.error('用法: node scripts/brief-check.js <out/run-dir | designs/x.json> [--json] [--vs-design]');
    console.error('      node scripts/brief-check.js --selftest');
    console.error('      --vs-design  额外比对 designs/<name>.json（创作源）与交付网表，查静默换料');
    process.exit(2);
  }

  // 按 name 索引 designs/，供 --vs-design 用
  let designByName = null;
  const getDesignByName = () => {
    if (designByName) return designByName;
    designByName = new Map();
    const dir = path.join(ROOT, 'designs');
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json') || f.startsWith('_catalog')) continue;
      try {
        const d = JSON.parse(stripBom(fs.readFileSync(path.join(dir, f), 'utf8')));
        if (d && d.name && Array.isArray(d.components)) designByName.set(String(d.name), d);
      } catch (_) { /* 坏文件不是本闸门的职责，audit-design 会报 */ }
    }
    return designByName;
  };

  let rc = 0;
  let measuredAny = false;
  for (const t of targets) {
    const ld = loadTarget(t);
    if (ld.error) {
      // 「读不到输入」既不是通过也不是失败 —— 归 2
      console.error(`[无法测量] ${ld.error}`);
      rc = 2;
      continue;
    }
    if (!ld.idea) {
      // 没有 _idea 就没有「原计划」，判不了。不许沉默通过。
      console.error(`[无法测量] ${t} 没有 _idea（没有想法就没有可比的原计划）`);
      rc = 2;
      continue;
    }
    measuredAny = true;
    const ev = evaluate(ld.idea, ld.placed, ld.values || [], ld.parts || []);
    report(ld.label, ev, asJson);

    if (ev.missing.length > 0) rc = Math.max(rc, 1);
    else if (ev.unmeasurable.length > 0) rc = Math.max(rc, 2);
    if (process.env.BRIEF_CHECK_STRICT_UNMEASURABLE === '1' && ev.unmeasurable.length > 0) rc = Math.max(rc, 1);

    // ---- 设计(创作源) -> 交付物 漂移 ----
    if (vsDesign && ld.kind === 'run') {
      const name = ld.snap && ld.snap.name;
      const design = name ? getDesignByName().get(String(name)) : null;
      if (!design) {
        console.error(`[无法测量] ${ld.label} 在 designs/ 里找不到 name=${name} 的创作源，漂移无法比对`);
        rc = Math.max(rc, 2);
      } else {
        const nlP = path.join(path.resolve(t), 'Netlist.json');
        const nl = JSON.parse(stripBom(fs.readFileSync(nlP, 'utf8')));
        const dr = diffAgainstDesign(nl, design);
        if (asJson) {
          console.log(JSON.stringify({ drift: { target: ld.label, design: name, ...dr } }, null, 1));
        } else {
          console.log(`\n设计 -> 交付 漂移（创作源 designs/${name}.json）`);
          console.log('-'.repeat(64));
          const hard = dr.substituted.length + dr.missing.length + dr.extra.length;
          console.log(`换料 ${dr.substituted.length} / 缺位号 ${dr.missing.length} / 多位号 ${dr.extra.length}` +
            ` / 值文本不同 ${dr.valueDiff.length}（后者仅警告）`);
          for (const s of dr.substituted) {
            console.log(`  [FAIL] ${s.des} 换料 ${s.designLcsc} -> ${s.builtLcsc}  ` +
              `值 ${s.designValue || '?'} -> ${s.builtValue || '?'}`);
          }
          for (const m of dr.missing) console.log(`  [FAIL] ${m.des} 创作源有、交付物没有（${m.lcsc}）`);
          for (const e of dr.extra) console.log(`  [FAIL] ${e.des} 交付物有、创作源没有（${e.lcsc}）`);
          for (const v of dr.valueDiff) {
            console.log(`  [warn] ${v.des}(${v.lcsc}) 值文本不同 ${v.designValue} -> ${v.builtValue}`);
          }
          if (hard === 0) console.log('  PASS 交付物与创作源逐位号、逐料号一致');
        }
        if (dr.substituted.length + dr.missing.length + dr.extra.length > 0) rc = Math.max(rc, 1);
      }
    }
  }

  if (!measuredAny && rc === 0) rc = 2;
  process.exit(rc);
}

if (require.main === module) main();

module.exports = { evaluate, netlistPlaced, netlistDetail, netlistValues, netlistParts, loadTarget, diffAgainstDesign, unknownPartStance, parseValue, valuesConflict };


