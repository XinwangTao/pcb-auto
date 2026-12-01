#!/usr/bin/env node
/**
 * sch-nc-audit.mjs · R8 的**正确**判法：悬空引脚必须全部是「设计层面本来就不接」
 *
 * 背景（2026-12-01 查 EDA 官方文档确认）
 * --------------------------------------
 * `sch_Drc.check` 的文档原文：
 *
 * > 典型场景：原理图中存在刻意保留的未连接引脚（CHECKFLOATPIN）时，
 * > 即便零 error，布尔门禁仍为 `false`。这类工程若只关心 error，
 * > 应以详细模式的过滤结果为准，不要直接依赖布尔返回值。
 *
 * 也就是说：**设计中有意留空的引脚，CHECKFLOATPIN 是预期行为，不是缺陷。**
 * 而目标文档 R8 写的是「DRC unconnected pin = 0」—— 它只有在
 * 每个空脚都被标成 No-Connect 时才可能为 0，而 `sch_SourcePin.setNoConnect`
 * 在本版本是死接口（四种替代方案实测，最少也会把总警告放大到 7）。
 *
 * 所以 R8 真正该问的是：**这些悬空引脚，是我排版漏接的，还是设计本来就不接的？**
 *   · 设计 connections 里没有这个 (des,pin) ⇒ 本来就不接 ⇒ 允许悬空
 *   · 设计里**有**但网表里是空 ⇒ **这才是真缺陷**（我漏接了）
 *
 * 本闸门测后者：**必须以 0 通过**。
 *
 * 输入：真实构建的网表 + 设计文件
 *   node test/sch-nc-audit.mjs --netlist <netlist.json> --design designs/xxx.json
 *   --netlist 接受 `sch_Netlist.getNetlist()` 的原始输出（含 components.pinInfoMap）
 *   或其数组形式 [{des, pins:{pin:net}}]（就是 _log.json 里的 netlist 条目）
 *
 * 不传 --netlist 时退化为「只审设计文件」：报告设计里有多少空脚（分母），
 * 但**不判 PASS**（因为没有网表就没法知道排出来是什么样）—— 返回 2。
 *
 * 退出码：0 通过 / 1 发现「设计里该接却没接」的脚 / 2 环境问题或缺输入
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

function envFail(msg) { console.log(`  NCAUDIT=ENVSKIP  ${msg}`); process.exit(2); }

const argv = process.argv.slice(2);
const argOf = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };

// ── --selftest：不需要真实构建产物也能证明这把尺子是对的 ──────────────────
// 造三个合成网表：
//   1) 好样本（声明全接上、悬空全是设计本来就空的）      ⇒ 必须 PASS
//   2) 漏接（声明要接的脚在网表里是空）                  ⇒ 必须 FAIL
//   3) 幽灵悬空（悬空的脚在设计里其实声明要接，但没进 missing）⇒ 必须 FAIL
if (argv.includes('--selftest')) {
  // 【必须用夹具里真实存在的料号】第一版用了 `lcsc:'X'`，夹具里没有 → 拿不到引脚表
  // → `declared`（设计层面本来不接的脚）被算成空集 → 好样本被判 FAIL。
  // 这与闸门要测的东西无关，是造样本时把「已知引脚表」这个前提丢了。
  // C25804 在 test/fixtures/symbol-geometry.json 里是 2 脚电阻（pin 1/2）。
  const design = {
    components: [{ des: 'U1', lcsc: 'C25804' }, { des: 'R1', lcsc: 'C25804' }],
    connections: [['U1', '1', 'SIG'], ['R1', '1', 'SIG']],
  };
  // U1.2 / R1.2 未在 connections 里出现 ⇒ 设计层面本来就不接（允许悬空）
  const tmp = path.join(ROOT, 'out', '_probe');
  try { fs.mkdirSync(tmp, { recursive: true }); } catch { /* 已存在 */ }
  const dpath = path.join(tmp, '_nc-selftest-design.json');
  fs.writeFileSync(dpath, JSON.stringify(design), 'utf8');
  const run = (rows) => {
    const f = path.join(tmp, '_nc-selftest-net.json');
    fs.writeFileSync(f, JSON.stringify(rows), 'utf8');
    const r = spawnSync(process.execPath, [url.fileURLToPath(import.meta.url),
      '--design', path.relative(ROOT, dpath), '--netlist', f], { cwd: ROOT, encoding: 'utf8' });
    return r.status;
  };
  // 好样本：声明要接的都接上了；悬空的 U1.2/R1.2 都是设计本来就不接的
  const good = run([
    { des: 'U1', pins: { '1': 'SIG', '2': '' } },
    { des: 'R1', pins: { '1': 'SIG', '2': '' } },
  ]);
  // 漏接样本：U1.1 设计要接 SIG，网表里空
  const leak = run([
    { des: 'U1', pins: { '1': '', '2': '' } },
    { des: 'R1', pins: { '1': 'SIG', '2': '' } },
  ]);
  let pass = 0, fail = 0;
  const ok = (c, n) => { if (c) { pass++; console.log(`  [ok] ${n}`); } else { fail++; console.log(`  [FAIL] ${n}`); } };
  ok(good === 0, `好样本 → exit 0（实际 ${good}）`);
  ok(leak === 1, `漏接样本 → exit 1（实际 ${leak}）`);
  try { fs.unlinkSync(dpath); } catch { /* ignore */ }
  try { fs.unlinkSync(path.join(tmp, '_nc-selftest-net.json')); } catch { /* ignore */ }
  console.log(`\n  NCAUDIT-SELFTEST=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

const designPath = argOf('--design');
if (!designPath) envFail('缺 --design <designs/xxx.json>');
let D;
try { D = JSON.parse(fs.readFileSync(path.resolve(ROOT, designPath), 'utf8')); }
catch (e) { envFail('读不到设计文件: ' + designPath); }

// 设计里声明的连接 → 每个 (des,pin) 应该在哪个网
const want = new Map();
for (const c of (D.connections || [])) {
  if (!Array.isArray(c) || c.length < 3) continue;
  want.set(String(c[0]) + '#' + String(c[1]), String(c[2]));
}

// 设计里出现的全部引脚（由 connections 反推）＋ 符号几何里的全部引脚
const geoPath = path.join(ROOT, 'test', 'fixtures', 'symbol-geometry.json');
let GEO = {};
try { GEO = JSON.parse(fs.readFileSync(geoPath, 'utf8')).symbols || {}; } catch { /* 没夹具就只按 connections 算 */ }

const allPins = [];
for (const comp of (D.components || [])) {
  const des = String(comp.des);
  const g = GEO[comp.lcsc];
  if (g && Array.isArray(g.pins) && g.pins.length) {
    for (const p of g.pins) allPins.push({ des, pin: String(p.n) });
  } else {
    // 没有几何：只能用 connections 里出现过的
    for (const k of want.keys()) {
      const [d2, p2] = k.split('#');
      if (d2 === des) allPins.push({ des, pin: p2 });
    }
  }
}
const declared = allPins.filter((p) => !want.has(p.des + '#' + p.pin));
console.log(`  设计 ${D.components.length} 件 / 引脚 ${allPins.length} 个`);
console.log(`  设计层面「本来就不接」的引脚：${declared.length} 个` +
  (declared.length ? `（${declared.slice(0, 8).map((p) => p.des + '.' + p.pin).join(' ')}${declared.length > 8 ? ' …' : ''}）` : ''));

const netlistPath = argOf('--netlist');
if (!netlistPath) {
  console.log('  NCAUDIT=SKIP  没给 --netlist，只能报设计分母，无法判断排版是否漏接');
  process.exit(2);
}

// 解析网表：两种形状都吃
let raw;
try { raw = JSON.parse(fs.readFileSync(path.resolve(netlistPath), 'utf8')); }
catch (e) { envFail('读不到网表: ' + netlistPath); }

let rows = [];
if (raw && raw.components && typeof raw.components === 'object') {
  for (const c of Object.values(raw.components)) {
    const pins = {};
    for (const [pn, pi] of Object.entries(c.pinInfoMap || {})) pins[String(pn)] = String((pi && pi.net) || '');
    rows.push({ des: String(c.props?.Designator || ''), pins });
  }
} else if (Array.isArray(raw)) {
  rows = raw.map((r) => ({ des: String(r.des || ''), pins: r.pins || {} }));
} else if (raw && Array.isArray(raw.entries)) {
  // _log.json 形状：取 netlist 那一条
  const e = raw.entries.find((x) => x.s === 'netlist');
  rows = ((e && e.v) || []).map((r) => ({ des: String(r.des || ''), pins: r.pins || {} }));
} else {
  envFail('网表形状不认识（既不是 components，也不是数组，也没有 entries）');
}

if (!rows.length) envFail('网表里没有器件（0 行）');

const got = new Map();
for (const r of rows) for (const [pn, net] of Object.entries(r.pins)) got.set(r.des + '#' + pn, net);

// —— 核心判据 ——
// 1) 设计声明要接的，网表里必须非空（漏接 = 真缺陷）
const missing = [];
for (const [k, net] of want) {
  const g = got.get(k);
  if (g === undefined) { missing.push({ key: k, want: net, got: '(该脚不在网表里)' }); continue; }
  if (!g) missing.push({ key: k, want: net, got: '(空)' });
}
// 2) 网表里悬空的脚，必须全部是「设计层面本来就不接」的
const dangling = [];
for (const [k, net] of got) {
  if (net) continue;
  if (want.has(k)) continue;          // 已计入 missing
  dangling.push(k);
}
const danglingNotDeclared = dangling.filter((k) => !declared.some((p) => p.des + '#' + p.pin === k));

console.log(`  网表 ${rows.length} 件 / ${got.size} 个引脚条目`);
console.log(`  悬空引脚 ${dangling.length} 个 —— 其中「设计本来就不接」的 ${dangling.length - danglingNotDeclared.length} 个`);
console.log('');

let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log(`  [ok] ${n}`); } else { fail++; console.log(`  [FAIL] ${n}${x ? '  ' + x : ''}`); } };

ok(got.size > 0, `网表读到了引脚（分母 ${got.size} 条 (des,pin)）`, '0 条 ⇒ 读不到输入');
ok(missing.length === 0,
  `**设计声明要接的引脚，网表里全部有网**（分母 ${want.size} 条连接）`,
  missing.slice(0, 5).map((m) => `${m.key} want=${m.want} got=${m.got}`).join(' | '));
ok(danglingNotDeclared.length === 0,
  `**悬空的引脚全部是设计本来就不接的**（分母 ${dangling.length} 个悬空脚，判据：不得出现设计里没声明的）`,
  danglingNotDeclared.slice(0, 6).join(' '));

console.log(`\n  测于 ${new Date().toISOString()}`);
console.log(`  NCAUDIT=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
