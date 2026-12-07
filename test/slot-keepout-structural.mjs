#!/usr/bin/env node
/**
 * 槽孔禁布区「结构性失效」闸门 —— 区分「这次没找到」与「这个机制永远找不到」。
 *
 * ── 背景 ─────────────────────────────────────────────────────────────
 * `scripts/pipeline3.js` 7.4 节的 `slotKeepout` 想做的事：把板上的槽罩成禁布区，
 * 让布线器一开始就绕开，从而消掉 `Clearance Error | Slot Region to Track`。
 * 这是 `esp32-usbc` 那块板 fabcheck 唯一剩余的阻断（4 个叶子，全是这个类型）。
 *
 * ── 实测（2026-12-07，分母 = out/ 里带 slotKeepout 遥测的 248 份产物）──
 *
 *   | 读数 | 份数 |
 *   |---|---|
 *   | `slotKeepout.found > 0` | **0 / 248** |
 *   | `slotKeepout.created > 0` | **0 / 248** |
 *   | `slotCount > 0`（板上有槽） | **103 / 248** |
 *   | `found === 0` 且 `slotCount > 0` | **103 / 248** |
 *
 * `found` 恒为 0，即使板上确实有 4 条槽。这不是「这次没找到」，是**永远找不到**。
 *
 * ── 根因：查的不是同一个东西 ────────────────────────────────────────
 * 代码 L4633 用 `eda.pcb_PrimitiveFill.getAllPrimitiveId(12)` 找槽 —— 找的是**填充**。
 * 而 `pipeline3.js` L4684-4690 自己写着（有 API 证据）：
 *   > 槽孔是焊盘孔，不是填充图元 …… 封装自带的槽（USB-C 壳体 GND 长圆孔）
 *   > 住在**焊盘**上，上面那段按 pcb_PrimitiveFill(12) 找槽，对它们必然 found:0
 *   > —— 查的不是同一个东西。
 *
 * 所以 `found === 0` 是**必然结果**，与板上有没有槽无关。
 * 更糟的是：这个 0 看上去像「板上没槽」，于是机制失效会被读成「无需处理」。
 *
 * ── 代码为什么停在这里（不是忘了）──────────────────────────────────
 * L4693 原话：
 *   > 所以这里**只普查、不建禁布区**：先量清楚有几条槽、在什么位置、多大、什么网。
 *   > 直接罩禁布区风险更大 —— GND 壳体脚要靠铺铜或走线连通，罩偏了会把通道堵死，
 *   > 而那块板可能是现在唯一能通过的。先测量，拿到数据再决定。
 *
 * 这个理由是对的。所以本闸门**不**催促去建禁布区，它只要求：
 * 这个「已量清、待决定」的状态必须**可见且带数据**，不能退化成一行 `found: 0`。
 *
 * ── 本轮为什么没有直接改设计文件 ────────────────────────────────────
 * 另一条可行路径是声明式 `_copperVoids`（实测 73/73 声明即建成，机制是活的）。
 * 我试着从 `slots[]` 遥测推它的几何：`at`/`rot=180`/`d=31.496`/`len` 都精确，
 * 只缺「len 沿 X 还是沿 Y」。用 DRC 叶子的 `cur`（实测间距）去判别两种假设：
 *
 *   | 假设 | 4 个叶子平均 |dist − cur| |
 *   |---|---|
 *   | len 沿 X | **26.3 mil** |
 *   | len 沿 Y | 37.5 mil |
 *
 * 两种都不吻合（DRC 叶子坐标的语义未能确定），**所以没有写**。
 * 按本轮确立的规矩：几何对不上就不写进设计文件 —— 猜错的盒子会把 GND 通道堵死，
 * 正是不写它的理由（与 L4693 的原话一致）。
 *
 * ── 判据 ─────────────────────────────────────────────────────────────
 *   ① `found` 在所有产物上恒为 0 → 确认结构性失效（不是偶发）
 *   ② `slotCount > 0` 的份数 > 0 → 确认板上有槽，两者构成矛盾
 *   ③ 若哪天 `created > 0` 出现 → 机制被修好了，本闸门应提示收紧
 *   ④ 读不到遥测 → exit 2（没测成，不是通过）
 *
 * 用法: node test/slot-keepout-structural.mjs
 * 退出码: 0 结论与实测一致 / 1 出现与「结构性失效」矛盾的读数 / 2 环境问题
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const OUT = join(ROOT, 'out');

if (!existsSync(OUT)) {
  console.error('环境问题：没有 out/ 目录 —— 无法测量，不是通过');
  process.exit(2);
}

const rows = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const p = join(OUT, d);
  try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
  const lp = join(p, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ev = (lg.entries || []).find((e) => e && e.s === 'slotKeepout');
  if (!ev || !ev.v) continue;
  const v = ev.v;
  rows.push({
    dir: d,
    found: Number(v.found) || 0,
    created: Number(v.created) || 0,
    slotCount: Number(v.slotCount) || 0,
    censusEmpty: v.censusEmpty,
  });
}

if (!rows.length) {
  console.error('✗ 没有任何产物带 slotKeepout 遥测 —— 这不可能（实测 248 份有），'
    + '说明遥测字段或扫描逻辑变了。不能当成通过。');
  process.exit(2);
}

let fails = 0;
const bad = (n, d) => { console.log(`  ${C.red}FAIL${C.reset} ${n}${d ? '  — ' + d : ''}`); fails++; };
const ok = (n, d) => console.log(`  ${C.green}ok${C.reset}   ${n}${d ? C.dim + '  ' + d + C.reset : ''}`);

// ⚠ `ok()` 只打印、不参与判定。断言一律走 `check()`。
//   我第一版把三条断言写成 `ok('…', cond, …)` —— 条件为假时它照样打印绿字、
//   `fails` 不变、闸门照常 PASS。反向证明注入 ①②③ 全没变红就是这个原因。
//   一个无法失败的断言比没有断言更糟：它让人以为那里被守着。
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };

console.log('槽孔禁布区「结构性失效」闸门');
console.log('='.repeat(80));
console.log(`  分母：out/ 里带 slotKeepout 遥测的产物 = ${rows.length}`);
console.log('  受 cleanup.ps1（保留最新 40 + 每设计最新 1）影响；扫描时刻 2026-12-07（Asia/Shanghai）');
console.log('');

const foundPos = rows.filter((r) => r.found > 0);
const createdPos = rows.filter((r) => r.created > 0);
const withSlots = rows.filter((r) => r.slotCount > 0);
const contradiction = rows.filter((r) => r.found === 0 && r.slotCount > 0);
const pct = (n) => (n * 100 / rows.length).toFixed(1) + '%';

console.log('  读数：');
console.log(`    found > 0（找到了填充）          ${String(foundPos.length).padStart(4)} / ${rows.length}  (${pct(foundPos.length)})`);
console.log(`    created > 0（禁布区建成）        ${String(createdPos.length).padStart(4)} / ${rows.length}  (${pct(createdPos.length)})`);
console.log(`    slotCount > 0（板上有槽）        ${String(withSlots.length).padStart(4)} / ${rows.length}  (${pct(withSlots.length)})`);
console.log(`    found=0 且 slotCount>0（矛盾）   ${String(contradiction.length).padStart(4)} / ${rows.length}  (${pct(contradiction.length)})`);
console.log('');

// ① found 恒为 0 ⇒ 结构性
check('① found 在所有产物上恒为 0 —— 结构性失效，不是偶发', foundPos.length === 0,
  foundPos.length === 0
    ? `${rows.length}/${rows.length}`
    : `${foundPos.length} 份出现 > 0 —— 说明机制并非结构性失效，本闸门的结论需重写`);

// ② 板上有槽 ⇒ 与 found=0 构成矛盾
check('② 板上有槽的产物 > 0 —— 与 found=0 构成矛盾（查错了对象）', withSlots.length > 0,
  withSlots.length > 0
    ? `${withSlots.length} 份有槽，${contradiction.length} 份同时 found=0`
    : '无法证明「found=0 与有槽矛盾」，本闸门的核心推断失去依据');

// ③ created>0 说明已修好
check('③ created 恒为 0 —— 禁布区从未建成（与 L4693「只普查、不建」一致）',
  createdPos.length === 0,
  createdPos.length === 0 ? '' : `created > 0 出现 ${createdPos.length} 份 —— 机制可能已被修好，`
    + '请收紧本闸门并更新 docs/SLOT-KEEPOUT-BASELINE.json');

// ④ 根因必须在源码里仍然成立（否则本闸门的解释是过期的）
//
// `PCB_AUTO_PIPE_PATH` 只给**反向证明**用：它指向一份临时副本，于是注入
// 不必去碰 `scripts/pipeline3.js` —— 那个文件由另一条会话持有。
// 我第一版直接往共享文件里注入再还原，等于跟另一个写者抢同一个文件；
// 若它在我的读与写之间改了一行，我的还原会把那行抹掉**且不报错**。
// 这次运气好没出事，但那是运气，不是方法。
const pipePath = process.env.PCB_AUTO_PIPE_PATH
  ? resolve(process.env.PCB_AUTO_PIPE_PATH)
  : join(ROOT, 'scripts', 'pipeline3.js');
if (!existsSync(pipePath)) {
  console.error(`环境问题：读不到 ${pipePath} —— 无法核对根因，没测成`);
  process.exit(2);
}
const pipe = readFileSync(pipePath, 'utf8');
const usesFill = /pcb_PrimitiveFill\.getAllPrimitiveId\(12\)/.test(pipe);
const knowsPads = /槽孔是焊盘孔，不是填充图元/.test(pipe);
const deferred = /只普查、不建禁布区/.test(pipe);
check('④ 根因在源码里仍成立（用 Fill 找槽 + 已知槽是 Pad）', usesFill && knowsPads,
  `用Fill=${usesFill} 已知是Pad=${knowsPads}`);
check('④ 「只普查不建」的推迟决定仍在代码里（附理由）', deferred,
  deferred ? '' : '推迟决定的注释被删了 —— 那就没人知道为什么停在这里');

console.log('');
console.log('  结论：`found: 0` 是**必然结果**，与板上有没有槽无关。');
console.log('  它看上去像「板上没槽」，于是机制失效会被读成「无需处理」——');
console.log('  这正是 AGENTS.md 反复警告的「读不到输入时保持沉默」。');
console.log(`  受影响的板：${withSlots.length} 份产物有槽、0 份有禁布保护。`);
console.log('');
if (fails) {
  console.error(`✗ ${fails} 项不过 —— 上面那份「结构性失效」的结论站不住`);
  process.exit(1);
}
console.log(`SLOT-KEEPOUT-STRUCTURAL=PASS  ${rows.length} 份产物：found 恒 0、`
  + `${withSlots.length} 份有槽、created 恒 0；根因与推迟决定均仍在源码中`);
process.exit(0);
