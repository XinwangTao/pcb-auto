#!/usr/bin/env node
/**
 * 钻孔文件语义闸门 —— 过孔不许冒充「插件焊盘孔」。
 *
 * ── 缺陷（实测确认，两层）──────────────────────────────────────────
 *
 * **第一层：重复。** EDA 导出三个钻孔文件：
 *
 * | 文件 | 孔数 | 直径 |
 * |---|---|---|
 * | `Drill_PTH_Through.DRL` | 99（含 4 槽） | 0.29972 / 0.3048 / 0.8 / 0.90002 |
 * | `Drill_PTH_Through_Via.DRL` | 93 | 0.29972 / 0.3048 |
 * | `Drill_NPTH_Through.DRL` | 2 | 0.6 |
 *
 * Via 的 93 孔 **100% 出现在 PTH 里**（93/93），直径全一致。
 * 三文件合计 194 孔记录 / 唯一坐标 101 / 93 组重复。
 * ⇒ 孔数计费翻倍，不去重的厂**在同一位置钻两遍**。
 *
 * **第二层：语义。** 删掉 Via 文件后 fabcheck 立刻换成另一个告警：
 * ```
 * drill.tht.mismatch: 插件焊盘孔 99 个，但 GBS 底层阻焊开窗只有 6 个
 * ```
 * 因为**过孔盖油不开窗**。把它算成「插件焊盘孔」= 凭空多出 93 个元件引脚。
 *
 * 逐孔 + 逐开窗核对证明：
 * - 过孔（PTH ∩ Via）直径 0.29972/0.3048mm，**93 个，不对应任何开窗**
 * - 插件孔（PTH − Via）直径 0.8mm×4（槽）+ 0.90002mm×2，**6 个，与 GBS 6 开窗一一对应**
 *
 * ⇒ 正确修法是**从 PTH 里删掉那 93 个过孔**（保留 Via 文件），
 *   让 PTH 只剩 6 个插件孔。结果两个告警同时消失。
 *
 * ── 判据 ───────────────────────────────────────────────────────────
 *
 *   ① 静态：`fix-artifacts.js` 必须有 `dropRedundantDrill` 且已接入主流程
 *   ② 静态：方向必须是「从 PTH 删过孔」，不是「删 Via 文件」
 *      （代码里不许出现 `entries.filter((e) => e !== viaE)` 这种删文件的写法）
 *   ③ 静态：必须有直径双判据（要删的 <= 0.5mm，剩下的 > 0.5mm）
 *   ④ 运行时（若指定产物目录）：declared == unique（无重复）
 *      且 PTH 孔数 == GBS 开窗数（无「过孔冒充插件孔」）
 *   ⑤ 报出分母与比例
 *
 * ── 退出码 ─────────────────────────────────────────────────────────
 *   0 通过 / 1 发现违反 / 2 环境问题或没有样本
 *
 * 用法:
 *   node test/drill-semantics.mjs
 *   node test/drill-semantics.mjs --artifact out/<某产物>     # 额外做运行时核对
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.PCB_AUTO_DS_ROOT || join(HERE, '..'));
const FIXER = join(ROOT, 'scripts', 'fix-artifacts.js');

// 直径分界：过孔 <= 0.5mm，插件孔 > 0.5mm。
// 实测过孔 0.29972 / 0.3048mm，插件孔 0.8 / 0.90002mm。
const VIA_MAX_MM = 0.5;

if (!existsSync(FIXER)) {
  console.error('环境问题：缺 scripts/fix-artifacts.js —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const check = (name, cond, detail) => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`); fails++; }
};

const src = readFileSync(FIXER, 'utf8');
const code = src.split('\n').filter((ln) => !ln.trim().startsWith('//')).join('\n');

console.log('钻孔文件语义闸门 —— 过孔不许冒充「插件焊盘孔」');
console.log('='.repeat(88));
console.log(`  扫描时刻：${new Date().toISOString()}`);
console.log('');

// ── ① 函数存在且已接入 ──────────────────────────────────────────────
// ★ 判据① 必须区分「定义了」和「调用了」。
//   第一版写 `const wired = /dropRedundantDrill\(dir\)/.test(code)` ——
//   而函数签名 `function dropRedundantDrill(dir)` **本身就含** `dropRedundantDrill(dir)`，
//   所以只定义不调用时 wired 也为 true ⇒ 判据永远通过 ⇒ **它是假判据**。
//   这正是「一个永真的判据不是判据」。
//
//   修法：调用行必须不以 `function ` 开头（`code` 已去掉注释，所以只剩代码行）。
const hasFn = /function dropRedundantDrill\(dir\)/.test(code);
const callLines = code.split('\n').filter((l) => /dropRedundantDrill\(dir\)/.test(l)
  && !/^\s*function\s/.test(l));
const wired = callLines.length > 0;
check('① fix-artifacts.js 有 dropRedundantDrill 且已接入主流程（调用点非定义行）',
  hasFn && wired,
  hasFn && wired
    ? `函数已定义；调用点 ${callLines.length} 处：${callLines.map((l) => l.trim()).join(' | ').slice(0, 80)}`
    : `定义=${hasFn} 非定义行的调用=${callLines.length}`);

// ── ② 方向正确：改写 PTH，不是删 Via 文件 ───────────────────────────
// 反例写法：把整个条目从 entries 里过滤掉
const deletesFile = /entries\s*\.\s*filter\(\s*\(e\)\s*=>\s*e\s*!==\s*viaE\s*\)/.test(code);
// 正例写法：改写 pthE 的数据并标记 changed
const rewritesPth = /pthE\.changed\s*=\s*true/.test(code) && /pthE\.data\s*=/.test(code);
check('② 方向是从 PTH 删过孔（改写内容），不是删 Via 文件',
  rewritesPth && !deletesFile,
  rewritesPth && !deletesFile
    ? '改写 pthE.data 并标记 changed；无删条目写法'
    : `改写PTH=${rewritesPth} 删文件写法=${deletesFile}`);

// ── ③ 直径双判据 ────────────────────────────────────────────────────
const hasViaMax = /const VIA_MAX_MM\s*=\s*0\.5;/.test(code);
const hasBigCheck = /pth\.tools\.get\(m\.tool\)\s*\)?\s*\?\?\s*0\)\s*>\s*VIA_MAX_MM/.test(code)
  || />\s*VIA_MAX_MM/.test(code);
const hasSmallCheck = /<=\s*VIA_MAX_MM/.test(code);
check('③ 有直径双判据（要删的 <= 0.5mm；剩下的 > 0.5mm）',
  hasViaMax && hasBigCheck && hasSmallCheck,
  hasViaMax && hasBigCheck && hasSmallCheck
    ? `VIA_MAX_MM=${VIA_MAX_MM}；双向检查都在`
    : `VIA_MAX_MM=${hasViaMax} 大孔检查=${hasBigCheck} 小孔检查=${hasSmallCheck}`);

// ── ④ 运行时核对（可选，需 --artifact）─────────────────────────────
const argi = process.argv.indexOf('--artifact');
if (argi >= 0 && process.argv[argi + 1]) {
  const dir = resolve(process.argv[argi + 1]);
  const zp = join(dir, 'Gerber.zip');
  if (!existsSync(zp)) {
    console.error(`环境问题：${zp} 不存在 —— 没测成`);
    process.exit(2);
  }

  // 最小 zip 读取（与 fix-artifacts 用同一份数据形状）
  function readZipEntries(b) {
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) {
      if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return null;
    const n = b.readUInt16LE(eocd + 10);
    let off = b.readUInt32LE(eocd + 16);
    const out = [];
    for (let k = 0; k < n; k++) {
      const method = b.readUInt16LE(off + 10);
      const csize = b.readUInt32LE(off + 20);
      const nameLen = b.readUInt16LE(off + 28);
      const extraLen = b.readUInt16LE(off + 30);
      const cmtLen = b.readUInt16LE(off + 32);
      const localOff = b.readUInt32LE(off + 42);
      const name = b.slice(off + 46, off + 46 + nameLen).toString('utf8');
      const lNameLen = b.readUInt16LE(localOff + 26);
      const lExtraLen = b.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const rawData = b.slice(dataStart, dataStart + csize);
      const data = method === 0 ? rawData : zlib.inflateRawSync(rawData);
      out.push({ name, data });
      off += 46 + nameLen + extraLen + cmtLen;
    }
    return out;
  }

  function parseDrill(txt) {
    const tools = new Map(); const marks = []; let cur = null;
    for (const raw of txt.split(/\r?\n/)) {
      const l = raw.trim(); if (!l) continue;
      let m = /^T0*(\d+)C([\d.]+)/.exec(l);
      if (m) { tools.set(+m[1], parseFloat(m[2])); continue; }
      m = /^T0*(\d+)$/.exec(l);
      if (m) { cur = +m[1]; continue; }
      m = /^X(-?[\d.]+)Y(-?[\d.]+)G85X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
      if (m) { marks.push({ x: +m[1], y: +m[2], tool: cur, slot: true }); continue; }
      m = /^X(-?[\d.]+)Y(-?[\d.]+)/.exec(l);
      if (m) marks.push({ x: +m[1], y: +m[2], tool: cur, slot: false });
    }
    return { tools, marks };
  }

  const entries = readZipEntries(readFileSync(zp));
  if (!entries) { console.error('Gerber.zip 解析失败 —— 没测成'); process.exit(2); }

  const drills = entries.filter((e) => /\.DRL$/i.test(e.name));
  if (!drills.length) { console.error('没有 .DRL 文件 —— 没测成'); process.exit(2); }

  let all = [];
  const perFile = [];
  for (const d of drills) {
    const { tools, marks } = parseDrill(d.data.toString('utf8'));
    perFile.push({ name: d.name, holes: marks.length, marks, tools });
    all = all.concat(marks.map((m) => ({ ...m, dia: tools.get(m.tool), file: d.name })));
  }
  const uniq = new Set(all.map((m) => `${m.x.toFixed(5)},${m.y.toFixed(5)},${(m.dia ?? -1).toFixed(5)}`));

  console.log('');
  console.log(`  ④ 运行时核对（分母 = ${drills.length} 个钻孔文件，${all.length} 条孔记录）`);
  for (const f of perFile) console.log(`       ${f.name}: ${f.holes} 孔`);

  check('④a 无重复孔（声明 == 唯一）',
    all.length === uniq.size,
    `${all.length} 声明 / ${uniq.size} 唯一（重复 ${all.length - uniq.size}）`);

  // PTH 孔数 vs GBS 开窗数
  const gbs = entries.find((e) => /GBS/i.test(e.name));
  const pth = perFile.find((f) => /PTH_Through/i.test(f.name) && !/Via/i.test(f.name));
  if (gbs && pth) {
    const gbsTxt = gbs.data.toString('utf8');
    const flashes = (gbsTxt.match(/D03\*/g) || []).length;
    // 插件孔 = PTH 里直径 > VIA_MAX_MM 的
    const realPth = pth.marks.filter((m) => (pth.tools.get(m.tool) ?? 0) > VIA_MAX_MM);
    check('④b PTH 里的「插件焊盘孔」数量 == GBS 阻焊开窗数（过孔不冒充插件孔）',
      realPth.length === flashes,
      `PTH 大孔 ${realPth.length} / GBS 开窗 ${flashes}`
      + `（PTH 总 ${pth.holes} 孔，其中小过孔 ${pth.holes - realPth.length} 个）`);
  } else {
    console.log(`  ${C.yellow}⚠${C.reset}   ④b 缺 GBS 或 PTH 文件 —— 这条判据不构成证据`);
  }
} else {
  console.log(`  ${C.dim}(跳过运行时核对；加 --artifact out/<产物> 可核对实际产物)${C.reset}`);
}

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    过孔盖油不开窗，插件孔必须开窗。把两者混在一个文件里，');
console.log('    厂会以为有 99 个元件引脚要插（实际只有 6 个），');
console.log('    同时按 194 孔计费、在同一位置钻两遍。');
console.log('    这不是「设计对不对」，是「拿去生产会直接失败或算错钱」。');
console.log('');

if (fails) {
  console.error(`✗ ${fails} 项不过`);
  process.exit(1);
}
console.log('DRILL-SEMANTICS=PASS  过孔与插件孔分离；无重复声明');
process.exit(0);
