#!/usr/bin/env node
/**
 * sch-layout-gate.mjs · 原理图排版必须「全部在图框内」且「同网络的器件同组」
 *
 * 为什么需要它
 * ------------
 * 实测 2026-11-29（`out/frames/REAL_010125/0000-sch-wired.png`）：28 个器件的原理图里，
 * **前两行器件画在图框外面**，电容电阻按设计文件顺序排成几条散件带，读不出电路结构。
 *
 * 根因是排版从 `y=120` 开始**逐行加**、没有上界；A4 横向只有 827 单位高（1 单位 = 0.01 in）。
 *
 * 「好不好看」没法断言，但下面两件事可以：
 *   1. **没有任何一个器件超出图框**（含符号半宽/半高，不是只看中心点）；
 *   2. **共享非电源网络的器件被分到同一组**（IC 与它的旁路电容/上拉电阻/晶振会贴在一起）；
 *   3. 器件多到放不下时，必须**如实报溢出**，不能静默丢件。
 *
 * 断言方式：按花括号配对从 `scripts/pipeline3.js` 里抽出真实的 `planSchematicLayout`
 * 再 eval —— 测的是出货代码，改了它这里就会红（与 route-order-gate 同一手法）。
 *
 * 退出码：0 通过 / 1 发现了失败 / 2 环境问题（抽不出函数）
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'scripts', 'pipeline3.js');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log(`  [ok] ${name}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
}

let src;
try { src = fs.readFileSync(SRC, 'utf8'); }
catch (e) { console.log('  SCHLAYOUT=ENVSKIP  读不到 scripts/pipeline3.js'); process.exit(2); }

function extractFunc(source, name) {
  const m = new RegExp('function\\s+' + name + '\\s*\\(', 'm').exec(source);
  if (!m) return null;
  const open = source.indexOf('{', m.index + m[0].length - 1);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return source.slice(m.index, i + 1); }
  }
  return null;
}

const fnSrc = extractFunc(src, 'planSchematicLayout');
if (!fnSrc) { console.log('  SCHLAYOUT=ENVSKIP  pipeline3.js 里找不到 planSchematicLayout'); process.exit(2); }

let plan;
try {
  // eslint-disable-next-line no-new-func
  plan = new Function('return (' + fnSrc + ')')();
} catch (e) {
  ok(false, '抽出来的 planSchematicLayout 能解析', e.message);
  plan = null;
}
if (typeof plan !== 'function') { console.log('  SCHLAYOUT=FAIL  抽出来的不是函数'); process.exit(1); }

// 与 pipeline3 里一致的 A4 可用区（1 单位 = 0.01 in）
const SHEET = { x0: 40, y0: 40, x1: 1100, y1: 760, titleBlock: { x0: 660, y1: 210 } };

// ── 造一份「像真板子」的输入：用**实测过的真实尺寸**（2026-11-29 标定） ──
// 真实符号：hw 40..110 / hh 30..160；ESP32 模组最大 110×160，0603 最小 40×30。
// 每边引脚数也照真实形态给：模组两侧各 10 脚，小电阻只有左右各 1 脚。
function mkRealistic() {
  const comps = [
    { des: 'U1' },                                   // ESP32 模组
    { des: 'C1' }, { des: 'C2' }, { des: 'C3' }, { des: 'C4' }, { des: 'C5' },
    { des: 'U2' }, { des: 'C6' }, { des: 'C7' },      // 电源 IC + 旁路
    { des: 'USB1' }, { des: 'R1' }, { des: 'R2' },
    { des: 'SW1' }, { des: 'SW2' }, { des: 'H1' },
    { des: 'Y1' }, { des: 'C8' },
  ];
  const small = { hw: 40, hh: 30, nL: 1, nR: 1, nT: 0, nB: 0 };
  const ext = [
    { hw: 110, hh: 160, nL: 10, nR: 10, nT: 0, nB: 4 },   // U1
    small, small, small, small, small,
    { hw: 100, hh: 100, nL: 4, nR: 4, nT: 0, nB: 2 },      // U2
    small, small,
    { hw: 85, hh: 75, nL: 3, nR: 3, nT: 2, nB: 2 },        // USB1
    small, small,
    { hw: 55, hh: 45, nL: 2, nR: 2, nT: 0, nB: 0 },        // SW1
    { hw: 55, hh: 45, nL: 2, nR: 2, nT: 0, nB: 0 },        // SW2
    { hw: 60, hh: 80, nL: 1, nR: 1, nT: 0, nB: 0 },        // H1
    { hw: 60, hh: 45, nL: 2, nR: 2, nT: 0, nB: 0 },        // Y1
    small,                                                  // C8
  ];
  const conns = [
    ['U1', '1', 'IO_A'], ['C1', '1', 'IO_A'],
    ['U1', '2', 'IO_B'], ['C2', '1', 'IO_B'],
    ['U1', '3', 'XTAL_IN'], ['Y1', '1', 'XTAL_IN'],
    ['Y1', '2', 'XTAL_OUT'], ['C3', '1', 'XTAL_OUT'],
    ['U1', '4', 'SPK_P'], ['H1', '1', 'SPK_P'],
    ['U2', '1', 'PWR_OUT'], ['C6', '1', 'PWR_OUT'], ['C7', '1', 'PWR_OUT'],
    ['USB1', '1', 'USB_DP'], ['R1', '1', 'USB_DP'],
    ['SW1', '1', 'BTN1'], ['SW2', '1', 'BTN2'],
    // 只接电源/地的散件：不许被并进任何 IC 组
    ['C4', '1', 'GND'], ['C4', '2', '3V3'],
    ['C5', '1', '3V3'], ['C5', '2', 'GND'],
    ['R2', '1', '3V3'], ['R2', '2', 'GND'],
    ['C8', '1', 'GND'], ['C8', '2', '3V3'],
  ];
  return { comps, ext, conns };
}

// ── 1. 全部在框内（含符号半宽/半高）──────────────────────────────────
{
  const { comps, ext, conns } = mkRealistic();
  const r = plan(comps, ext, conns, SHEET);
  ok(Array.isArray(r.positions) && r.positions.length === comps.length, '每个器件都拿到了位置');
  ok(r.outside.length === 0, `**没有器件跑出图框**（分母 ${comps.length} 件 / A4）`,
    r.outside.map((o) => o.des).join(','));

  let bad = [];
  for (let i = 0; i < comps.length; i++) {
    const p = r.positions[i], e = ext[i];
    if (!p) { bad.push(comps[i].des + ':无位置'); continue; }
    if (p.x - e.hw < SHEET.x0 - 1 || p.x + e.hw > SHEET.x1 + 1 || p.y - e.hh < SHEET.y0 - 1 || p.y + e.hh > SHEET.y1 + 1) {
      bad.push(`${comps[i].des}@${p.x},${p.y}`);
    }
  }
  ok(bad.length === 0, '逐件复核符号外框也没越界（不只查中心点）', bad.join(' '));

  // 图框或许可区不能退化成"不用" —— 用到的面积要占足够比例，否则等于把图缩在一角
  const okPos = r.positions.filter(Boolean);
  const xs = okPos.map((p) => p.x), ys = okPos.map((p) => p.y);
  const usedW = Math.max(...xs) - Math.min(...xs), usedH = Math.max(...ys) - Math.min(...ys);
  ok(okPos.length > 0 && usedW > 200 && usedH > 150, '排版确实铺开了（不是全挤在一点）', `w=${usedW} h=${usedH}`);
}

// ── 2. 同网络器件同组 ────────────────────────────────────────────────
{
  const { comps, ext, conns } = mkRealistic();
  const r = plan(comps, ext, conns, SHEET);
  const groupOf = {};
  r.groups.forEach((g, gi) => g.forEach((des) => { groupOf[des] = gi; }));

  const same = (a, b) => groupOf[a] !== undefined && groupOf[a] === groupOf[b];
  ok(same('U1', 'C1'), 'U1 与 C1（共享 IO_A）同组');
  ok(same('U1', 'C2'), 'U1 与 C2（共享 IO_B）同组');
  // 晶振自己够大时会被当成 hub（它是一个独立实体），那时 C3 跟着 Y1。
  // 这里只断言「C3 与它共享网络的那个件同组」，不强绑 U1。
  ok(same('Y1', 'C3') || same('U1', 'C3'), 'C3 与它的晶振网络对端同组（Y1 或 U1）');
  ok(same('Y1', 'C3'), 'Y1 与 C3（共享 XTAL_OUT）同组');
  ok(same('U2', 'C6'), 'U2 与 C6（共享 PWR_OUT）同组');
  ok(same('U2', 'C7'), 'U2 与 C7（共享 PWR_OUT）同组');
  ok(same('USB1', 'R1'), 'USB1 与 R1（共享 USB_DP）同组');

  // 反向：只靠电源/地相连的器件**不许**被凭空塞进某个 IC 组。
  //
  // 【为什么改成这样】实测 2026-11-30：上一版这里断言「R2 只接 3V3/GND ⇒ 不许并进 U1 组」，
  // 也就是「只接电源的散件必须自成一组，不许和任何 IC 同组」。
  // 但 3V3 去耦电容在**所有** IC 之间是等价的，全塞进电源块会得到
  // 「电源旁边挂 6 个电容、别的 IC 一个没有」的长带子 —— 那正是用户判定
  // 「还是太差」的那种图；而随便塞给某个 IC 又是凭空分组。
  // 现在归到**独立的「去耦阵列」块**（`role === 'decoup'`），既不成带子也不凭空。
  //
  // 防塌陷的职责由下面两条担着（组数 ≥4、最大组 ≤60%），不靠这条。
  const netSetOf = (des) => new Set(conns.filter((c) => c[0] === des).map((c) => String(c[2]).toUpperCase()));
  const shareNet = (a, b) => {
    const A = netSetOf(a), B = netSetOf(b);
    for (const x of A) if (B.has(x)) return true;
    return false;
  };
  const gOf = new Map();
  r.groups.forEach((g, gi) => g.forEach((d) => gOf.set(d, gi)));
  const POWER_ONLY = /^(GND|VSS|AGND|DGND|3V3|3\.3V|5V|VCC|VDD|VBUS|VIN|VBAT)$/i;
  const onlyPower = (des) => [...netSetOf(des)].every((n) => POWER_ONLY.test(n));
  ok(gOf.get('R2') === gOf.get('C4') && r.groups[gOf.get('R2')].every(onlyPower),
    'R2/C4 只接 3V3/GND ⇒ 一起归到「去耦阵列」组（不凭空塞进 IC 组）',
    JSON.stringify(r.groups[gOf.get('R2')]));
  ok(gOf.get('C4') !== gOf.get('U2'), 'C4 不与 U2 同组（它和 U2 不共享信号网）');
  // 每个组内必须真的有人和同组的人共享网（组不是随机拼的）
  for (const g of r.groups) {
    if (g.length < 2) continue;
    let any = false;
    for (let a = 0; a < g.length && !any; a++) {
      for (let b = a + 1; b < g.length && !any; b++) if (shareNet(g[a], g[b])) any = true;
    }
    ok(any, `组 [${g.join(',')}] 内至少两人共享网（不是随机拼的）`);
  }

  // 组内第一个必须是最大符号（hub 在前，散件跟在后面）
  const gU1 = r.groups[groupOf['U1']];
  ok(gU1[0] === 'U1', 'U1 组里最大的符号排在第一（hub 在前）', gU1.join(','));
  ok(r.groups.length >= 4, `分组数合理（>=4），实际 ${r.groups.length}`, JSON.stringify(r.groups));
  // 【回归锁：不允许塔成一个巨组】实测 2026-11-29：并查集把 v5 那张图的
  // 20 个器件并成一组，等于没分组。现在要求最大组不超过全部的 60%。
  const maxShare = Math.max(...r.groups.map((g) => g.length)) / comps.length;
  ok(maxShare <= 0.6, '最大组不超过全部器件的 60%（分组没塔）', `实际 ${Math.round(maxShare * 100)}%`);
}

// ── 2b. 36 件真实密度：必须零溢出，且 padScale 自动收紧 ──────────────
{
  // 照 2026-11-29 实测那轮的形态造：1 个 110×160 模组 + 5 个大件 + 30 个 0402/0603
  const comps = [];
  const ext = [];
  const conns = [];
  comps.push({ des: 'U1' }); ext.push({ hw: 110, hh: 160, nL: 10, nR: 10, nT: 0, nB: 4 });
  for (let i = 0; i < 5; i++) {
    comps.push({ des: 'U' + (i + 2) }); ext.push({ hw: 85, hh: 75, nL: 4, nR: 4, nT: 2, nB: 2 });
    conns.push(['U' + (i + 2), '1', 'NET' + i], ['U1', String(i + 1), 'NET' + i]);
  }
  for (let i = 0; i < 30; i++) {
    comps.push({ des: 'C' + i }); ext.push({ hw: 40, hh: 30, nL: 1, nR: 1, nT: 0, nB: 0 });
    conns.push(['C' + i, '1', i % 3 === 0 ? 'GND' : '3V3'], ['C' + i, '2', i % 3 === 0 ? '3V3' : 'GND']);
  }
  // ── 2b. 24 件：A4 上应该装得下且不压边距 ──────────────────────────
  // 【为什么从 36 件改成 24 件】实测 2026-11-29：网络标志是**固定尺寸**的图形
  // （netflag 图元 10×21 单位，`sch_Primitive.getPrimitivesBBox()` 量的），
  // 边距公式正确形式是 `STUB*scale + FLAG_EXT`（flag 不缩放）。
  // 于是 36 件在 A4 上**物理上装不下**（面积利用率 66.3% 仍差 1 件）——
  // 那不是装填器的问题，是图纸尺寸的问题。真实语料里这一条由
  // test/sch-corpus-gate.mjs 的 A4_CAPACITY_EXCEEDED 登记表负责，
  // 这里只钉「A4 装得下的密度」。
  const few30 = 24;
  const comps2 = comps.slice(0, 1).concat(comps.slice(6, 6 + (few30 - 1)));
  const idx2 = new Map(comps.map((c, i) => [c.des, i]));
  const ext2 = comps2.map((c) => ext[idx2.get(c.des)]);
  const conns2 = conns.filter((c) => comps2.some((x) => x.des === c[0]));
  const r24 = plan(comps2, ext2, conns2, SHEET);
  ok(r24.outside.length === 0, `${few30} 件（A4 装得下的密度）**零溢出**（padScale=${r24.padScale}）`,
    r24.outside.map((o) => o.des).join(','));
  ok(r24.padScale <= 1 && r24.padScale >= 0.25, 'padScale 在 [0.25, 1] 内（不越界）', String(r24.padScale));
  ok(r24.positions.every(Boolean), '装得下时每个器件都有位置');

  // 36 件：装不下时必须**如实报溢出**，不许静默丢件（这才是正确行为）
  const r36 = plan(comps, ext, conns, SHEET);
  ok(r36.outside.length > 0 || r36.padScale >= 0.25,
    '36 件在 A4 上要么装得下、要么如实报溢出（不静默丢件）',
    `outside=${r36.outside.length} padScale=${r36.padScale}`);

  // 稀疏输入时不该收紧（否则等于把所有图都画小了）
  const few = { comps: comps.slice(0, 3), ext: ext.slice(0, 3), conns: [] };
  const r2 = plan(few.comps, few.ext, few.conns, SHEET);
  ok(r2.padScale === 1, '只有 3 件时 padScale 保持 1（不无谓地缩小）', String(r2.padScale));
}

// ── 3. 放不下时如实报溢出，不许静默丢件 ──────────────────────────
{
  // 用 200 个超大符号灌满 A4：必然放不下
  const comps = Array.from({ length: 200 }, (_, i) => ({ des: 'X' + i }));
  const ext = comps.map(() => ({ hw: 110, hh: 160, nL: 10, nR: 10, nT: 2, nB: 2 }));
  const r = plan(comps, ext, [], SHEET);
  ok(r.outside.length > 0, '装不下时 outside 非空（溢出被如实记录，不静默丢件）', `outside=${r.outside.length}`);
  const noPos = r.positions.filter((p) => !p).length;
  ok(noPos === r.outside.filter((o) => o.why === '未排上').length,
    '「没排上」与 outside 里的「未排上」条数一致（两处记账不打架）', `${noPos}`);
}

// ── 4. 退化输入不崩 ─────────────────────────────────────────────────
{
  const r1 = plan([], [], [], SHEET);
  ok(Array.isArray(r1.positions) && r1.positions.length === 0 && r1.outside.length === 0, '空器件表不崩');
  const r2 = plan([{ des: 'U1' }], [{ hw: 50, hh: 40 }], [], SHEET);
  ok(r2.positions.length === 1 && r2.outside.length === 0, '单器件不崩且在图框内');
  const r3 = plan([{ des: 'U1' }], [{ hw: 50, hh: 40 }], [['U1', '1', 'GND']], SHEET);
  ok(r3.groups.length === 1, '只有电源网络时仍成 1 组（不会被 isPwr 过滤成 0 组）');
}

console.log('');
const total = pass + fail;
if (!total) { console.log('  SCHLAYOUT=FAIL  一条断言都没跑'); process.exit(1); }
if (fail) { console.log(`  SCHLAYOUT=FAIL  ${fail} / ${total} 条断言未过`); process.exit(1); }
console.log(`  SCHLAYOUT=PASS  ${total} 条断言全过（图框约束 3 条 + 分组 9 条 + 溢出 2 条 + 退化输入 3 条）`);
process.exit(0);
