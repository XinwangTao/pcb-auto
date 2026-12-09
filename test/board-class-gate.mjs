#!/usr/bin/env node
/**
 * board-class-gate.mjs —— 钉住 `schemas/board-manifest.schema.json` 的**语义**（不只是形状）
 *
 * ## 这条闸门防的是什么
 *
 * 2026-12-09 实测：一块 0 器件、10 个合法 Gerber、GKO 闭合、68.00×77.88mm 的
 * 装饰性 PCB 艺术板跑 `fabcheck` 拿到 **7 条阻断 / exit 1**：
 *
 *   5× file.missing（BOM.xlsx / PnP.csv / Netlist.json / Board.pdf / TestPoints）
 *   1× drill.empty（1 个 NPTH 文件、0 个孔 —— 装饰板物理上就该是 0 孔）
 *   1× netlist.parse（Bug：缺文件时把 `undefined` 喂给 JSON.parse）
 *
 * 前 6 条是「这块板本来就不需要」，第 7 条是**假话**（缺文件被说成有但坏了）。
 * 于是引进了 `board-manifest.json`：让「按板类不需要」成为一条**可审计的声明**，
 * 而不是看起来像漏检。但任何「声明能降低阻断」的机制都有同一种腐化方式：
 * 变成一块橡皮擦 —— 谁想通过，就写个 decorative 声明。
 *
 * 所以本闸门只认一种通过方式：**声明被事实核对过、且抑制在结论里可见**。
 * 下面每条断言都对应契约里的一条，而且是**成对**写的（抑制生效 / 拿掉声明阻断回来）。
 *
 * ## 为什么必须有「拿掉声明」的反证
 *
 * 「抑制永远生效」与「抑制从来没生效、只是那条例外本来就不触发」在只看一次的输出上
 * 长得一模一样。所以每个抑制场景都跑两遍：带 manifest 的 exit 0，**同一份产物**
 * 去掉 manifest 后必须回到 exit 1 且原阻断 id 重新出现。**一个恒真的判据不是判据。**
 *
 * 出口：
 *   0 = 全部断言通过
 *   1 = 契约被破坏（这是**结论**，不是环境问题）
 *   2 = 缺输入 / 跑不起 fabcheck（没量成，不算通过也不算失败）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';

// 直接用 fabcheck 自己的 ZIP 读/写实现，而不是在测试里复制一份：
// 伪产物必须与闸门用的**同一把尺子**一致，否则会出现「测试注入的故障判据根本没看见」。
import fabModule from '../scripts/fabcheck.js';

const { readZip, writeZipStored } = fabModule;

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FAB = path.join(ROOT, 'scripts', 'fabcheck.js');
const SCHEMA = path.join(ROOT, 'schemas', 'board-manifest.schema.json');
// PASS 的好样本：8 层 Gerber 齐、BOM/PnP/Netlist/TestPoints/Board.pdf 齐、12 个真孔。
// 用它当底片，就能只改**一个变量**去构造每个场景。
const BASE = path.join(ROOT, 'test', 'mutants', 'base');

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log(`  [ok] ${name}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ' + extra : ''}`); }
};

for (const p of [BASE, FAB, SCHEMA]) {
  if (!fs.existsSync(p)) { console.log(`  BOARDC=ENVSKIP  缺 ${path.relative(ROOT, p)}`); process.exit(2); }
}

const tmpRoots = [];
function mkDir(label) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `board-class-${label}-`));
  for (const f of fs.readdirSync(BASE)) fs.copyFileSync(path.join(BASE, f), path.join(d, f));
  tmpRoots.push(d);
  return d;
}
const writeManifest = (dir, obj) => fs.writeFileSync(path.join(dir, 'board-manifest.json'), JSON.stringify(obj, null, 2), 'utf8');
const dropManifest = (dir) => fs.rmSync(path.join(dir, 'board-manifest.json'), { force: true });

/** 改 Gerber.zip 里的条目。fn(name, data) 返回新 Buffer 表示替换，返回 null 表示删除，
 *  返回 undefined 表示原样保留。 */
function mutateZip(dir, fn) {
  const p = path.join(dir, 'Gerber.zip');
  const z = readZip(fs.readFileSync(p));
  const out = [];
  for (const [name, data] of z) {
    const next = fn(name, data);
    if (next === null) continue;
    out.push({ name, data: next === undefined ? data : next });
  }
  fs.writeFileSync(p, writeZipStored(out));
}

function runFab(dir) {
  const r = spawnSync(process.execPath, [FAB, dir, '--raw'], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
  let j = null;
  try { j = JSON.parse(r.stdout); } catch (_) { }
  return { code: r.status == null ? -1 : r.status, json: j, stderr: String(r.stderr || '').slice(0, 400) };
}
const ids = (j, k) => ((j && j[k]) || []).map((x) => x && x.id).filter(Boolean);
const has = (j, k, id) => ids(j, k).includes(id);

/* ────────────────────────── 0. 形状：schema 与实现不许漂移 ────────────────────────── */
console.log('\n=== 0. schema 与实现的一致性（形状的真源 vs 语义的真源）===\n');
{
  let schema = null;
  try { schema = JSON.parse(fs.readFileSync(SCHEMA, 'utf8')); } catch (e) { ok(false, '0.1 schema 是合法 JSON', e.message); }
  ok(!!schema, '0.1 schemas/board-manifest.schema.json 是合法 JSON');
  if (schema) {
    const p = schema.properties || {};
    ok(JSON.stringify(schema.required) === JSON.stringify(['schemaVersion']),
      '0.2 只有 schemaVersion 必填（boardClass 缺省 active / 数组缺省 []）', JSON.stringify(schema.required));
    ok(p.schemaVersion && p.schemaVersion.const === 1, '0.3 schemaVersion 是 const 1（不是 enum、不猜未来版本）');
    ok(JSON.stringify(p.boardClass && p.boardClass.enum) === JSON.stringify(fabModule.BOARD_CLASSES),
      '0.4 boardClass 的取值集合与 fabcheck 的 BOARD_CLASSES 逐字相同', JSON.stringify(p.boardClass && p.boardClass.enum));
    ok(JSON.stringify(p.declaredAbsent && p.declaredAbsent.items && p.declaredAbsent.items.enum) === JSON.stringify(fabModule.DECLARABLE_ABSENT),
      '0.5 declaredAbsent 的取值集合与 fabcheck 的 DECLARABLE_ABSENT 逐字相同');
    ok(JSON.stringify(p.emptyLayers && p.emptyLayers.items && p.emptyLayers.items.enum) === JSON.stringify(fabModule.EMPTY_LAYER_EXTS),
      '0.6 emptyLayers 的取值集合与 fabcheck 的 EMPTY_LAYER_EXTS 逐字相同');
    ok(schema.additionalProperties === false, '0.7 未知字段被 schema 拒绝（拼错字段名不许静默无效果）');
    ok(JSON.stringify(p.rationale && p.rationale.pattern) === JSON.stringify('\\S')
      && p.rationale && p.rationale.minLength === 1, '0.8 rationale 不允许空白字符串');
    const allOf = JSON.stringify(schema.allOf || []);
    ok(/minItems/.test(allOf) && /rationale/.test(allOf), '0.9 「有声明 ⇒ rationale 必填」写进了 schema（不只写在文档里）');
    ok(/"emptyLayers":\{"maxItems":0\}/.test(allOf.replace(/\s+/g, '')) || /maxItems/.test(allOf),
      '0.10 active / decorative 的 emptyLayers 必须为空也在 schema 里（不只靠 fabcheck 运行时）');
  }
}

/* ────────────────────────── 1. 没有 manifest：行为与引入前等价 ────────────────────────── */
console.log('\n=== 1. 无 board-manifest.json ⇒ 行为与引入前等价（active / 空声明 / 原阻断不动）===\n');
{
  const d = mkDir('default');
  const r = runFab(d);
  ok(r.code === 0, '1.1 好样本无 manifest 仍 exit 0（夹具自洽，否则下面全是空转）', `exit=${r.code} ${r.stderr}`);
  ok(r.json && r.json.verdict === 'PASS', '1.2 无 manifest 时 verdict 仍是 PASS');
  ok(ids(r.json, 'blockers').length === 0, '1.3 无 manifest 时没有凭空多出阻断');
  const bm = r.json && r.json.facts && r.json.facts.boardManifest;
  ok(bm && bm.boardClass === 'active' && bm.source === 'default' && bm.sha256_12 === null
    && Array.isArray(bm.declaredAbsent) && bm.declaredAbsent.length === 0,
    '1.4 facts.boardManifest = {active, [], default, null}（纯增量；默认板类可查）', JSON.stringify(bm));
  ok(/（active：无 board-manifest\.json，按默认板类）/.test(r.json.summary.line),
    '1.5 summary.line 点明板类与来源（PASS 也点）', r.json.summary.line);
  ok(!ids(r.json, 'notes').some((x) => /^(manifest|declared)\./.test(x)),
    '1.6 无 manifest 时不产生任何 manifest.* / declared.* 记录');

  // 1.7 一组「今天就会红」的样本，钉住**原有的 blocker 序列**（这是等价性的对照锚）
  const cases = [];
  {
    const x = mkDir('no-tp'); fs.rmSync(path.join(x, 'TestPoints.xlsx'), { force: true });
    cases.push([x, ['file.missing'], '缺 TestPoints']);
  }
  {
    const x = mkDir('silk-empty');
    mutateZip(x, (n) => (/\.GTO$/i.test(n) ? Buffer.from('%FSLAX45Y45*%\n%MOMM*%\nM02*\n', 'utf8') : undefined));
    cases.push([x, ['gerber.silk.top.empty'], 'GTO 抽空']);
  }
  for (const [dir, want, why] of cases) {
    const rr = runFab(dir);
    const got = ids(rr.json, 'blockers');
    ok(rr.code === 1 && JSON.stringify(got) === JSON.stringify(want),
      `1.7 无 manifest 时「${why}」的 blocker 序列与引入前一致：${JSON.stringify(want)}`, `exit=${rr.code} got=${JSON.stringify(got)}`);
  }
}

/* ────────────────────────── 2. netlist.parse 的假话已修 ────────────────────────── */
console.log('\n=== 2. 缺 Netlist.json 不再被说成「有但坏了」===\n');
{
  const d = mkDir('no-netlist');
  fs.rmSync(path.join(d, 'Netlist.json'), { force: true });
  const r = runFab(d);
  ok(r.code === 1, '2.1 缺 Netlist.json ⇒ exit 1（缺文件是真阻断）', `exit=${r.code}`);
  ok(has(r.json, 'blockers', 'file.missing'), '2.2 阻断里点名 file.missing');
  ok(!has(r.json, 'blockers', 'netlist.parse'),
    '2.3 **不再**同时报 netlist.parse（把「没有」说成「有但坏了」会把人引去查导出，而不是查板类）');
  const nl = r.json && r.json.facts && r.json.facts.netlist;
  ok(nl && nl.present === false && nl.components === null,
    '2.4 facts.netlist 明写 present=false（「没读到」不许伪装成 0 个器件）', JSON.stringify(nl));
}

/* ────────────────────────── 3. declaredAbsent：抑制 + 可见 + 反证 ────────────────────────── */
console.log('\n=== 3. declaredAbsent：只能抑制对应阻断、必须留可见记录、拿掉声明阻断回来 ===\n');
{
  // 3A decorative：0 器件板（删掉 5 个装配/图纸产物，并把钢网层抽空）
  const mkDecorative = () => {
    const d = mkDir('decorative');
    for (const f of ['BOM.xlsx', 'PnP.csv', 'Netlist.json', 'Board.pdf', 'TestPoints.xlsx']) {
      fs.rmSync(path.join(d, f), { force: true });
    }
    // 装饰板没有贴片器件 ⇒ GTP 本来就该是 0 图元。不抽空它，steel_paste 的声明会
    // 与事实矛盾（GTP 还有 11 个图元），那是**正确的** stale，不是这条用例要测的东西。
    mutateZip(d, (n) => (/\.GTP$/i.test(n) ? Buffer.from('%FSLAX45Y45*%\n%MOMM*%\nM02*\n', 'utf8') : undefined));
    return d;
  };
  const declared = ['bom', 'pnp', 'netlist', 'board_pdf', 'testpoints', 'steel_paste'];
  {
    const d = mkDecorative();
    const before = runFab(d);
    const beforeIds = ids(before.json, 'blockers');
    ok(before.code === 1, '3.1 [反证基线] 同一份产物没有 manifest 时 exit 1', `exit=${before.code}`);
    ok(JSON.stringify(beforeIds) === JSON.stringify(['file.missing', 'file.missing', 'file.missing', 'file.missing', 'file.missing']),
      '3.2 [反证基线] 5 条 file.missing（BOM/PnP/Netlist/Board.pdf/TestPoints 各一）', JSON.stringify(beforeIds));

    writeManifest(d, {
      schemaVersion: 1, boardClass: 'decorative', declaredAbsent: declared,
      rationale: '闸门自证用的合成装饰板：0 器件，不需要装配表/网表/图纸/测试点',
    });
    const after = runFab(d);
    ok(after.code === 0, '3.3 声明后 exit 0（抑制生效）', `exit=${after.code} ${JSON.stringify(ids(after.json, 'blockers'))}`);
    ok(ids(after.json, 'blockers').length === 0, '3.4 声明后 0 阻断');
    for (const n of declared) {
      ok(has(after.json, 'notes', `declared.absent.${n}`),
        `3.5 抑制在结论里**可见**：notes 有 declared.absent.${n}（不许静默消失）`);
    }
    ok(ids(after.json, 'notes').some((x) => x === 'declared.absent.bom'),
      '3.6 declared.* 记在 notes 而不是 passes —— 声明的缺失绝不算「通过项」');
    ok(!ids(after.json, 'passes').some((x) => /declared/.test(x)),
      '3.7 passes 里没有任何 declared.* 条目（「不存在」不许进通过集）');
    ok(/（decorative：按声明缺失 bom,pnp,netlist,board_pdf,testpoints,steel_paste）/.test(after.json.summary.line),
      '3.8 summary.line 点明板类 + 按声明缺了什么', after.json.summary.line);
    const bm = after.json.facts.boardManifest;
    ok(bm && bm.boardClass === 'decorative' && bm.source === 'board-manifest.json'
      && JSON.stringify(bm.declaredAbsent) === JSON.stringify(declared) && /^[0-9a-f]{12}$/.test(bm.sha256_12 || ''),
      '3.9 facts.boardManifest 带上板类/声明/来源/声明文件 sha256_12', JSON.stringify(bm));

    // 反证：拿掉 manifest，5 条阻断必须逐条回来
    dropManifest(d);
    const gone = runFab(d);
    ok(gone.code === 1, '3.10 [反证] 拿掉 manifest ⇒ exit 1 回来', `exit=${gone.code}`);
    ok(JSON.stringify(ids(gone.json, 'blockers')) === JSON.stringify(beforeIds),
      '3.11 [反证] blocker 序列逐项回到与 3.2 完全一致（抑制不是恒真）');
    ok(!ids(gone.json, 'notes').some((x) => /^declared\./.test(x)),
      '3.12 [反证] 声明记录随声明一起消失（没有声明却留痕 = 假进展）');
  }

  // 3B decorative 但目录里真有非空器件表 ⇒ 不许洗白
  {
    const d = mkDir('decorative-with-bom');
    writeManifest(d, {
      schemaVersion: 1, boardClass: 'decorative', declaredAbsent: ['board_pdf'],
      rationale: '试图用 decorative 掩盖有器件的板',
    });
    const r = runFab(d);
    ok(r.code === 1, '3.13 decorative 板里真有非空 BOM/PnP/Netlist ⇒ exit 1（换板类救不了有器件的烂板）', `exit=${r.code}`);
    ok(has(r.json, 'blockers', 'manifest.class.contradiction'), '3.14 阻断点名 manifest.class.contradiction');
    ok(/非空器件表/.test((r.json.blockers.find((b) => b.id === 'manifest.class.contradiction') || {}).msg || ''),
      '3.15 阻断消息说清「有非空器件表」，不是一句含糊的「矛盾」');
  }

  // 3C 声明与事实不一致（声明缺 BOM，但 BOM 就在那）⇒ stale + 阻断保留
  {
    const d = mkDir('stale-bom');
    writeManifest(d, {
      schemaVersion: 1, boardClass: 'decorative', declaredAbsent: ['bom'],
      rationale: '合成样本：声明缺失但文件其实在（用来钉双向核对）',
    });
    const r = runFab(d);
    ok(has(r.json, 'notes', 'manifest.declaration.stale'),
      '3.16 声明缺失 BOM 但目录里真有非空 BOM ⇒ note manifest.declaration.stale（双向核对）');
    ok(!has(r.json, 'notes', 'declared.absent.bom'),
      '3.17 不一致的声明不产生 declared.absent.bom（不许既留痕又说抑制成功）');
  }
}

/* ────────────────────────── 4. drill.empty：装饰板的 0 孔是板类属性 ────────────────────────── */
console.log('\n=== 4. drill：NPTH 文件仍须存在并被解析，只是 0 孔可合法 ===\n');
{
  // 把 base 的钻带全换成「1 个 NPTH 文件、0 个孔」，并去掉装配/图纸产物
  // （0 孔装饰板的完整形态；否则 decorative 会先撞上「有非空器件表」的矛盾阻断）
  const mkZeroHole = (label) => {
    const d = mkDir(label);
    for (const f of ['BOM.xlsx', 'PnP.csv', 'Netlist.json', 'Board.pdf', 'TestPoints.xlsx']) {
      fs.rmSync(path.join(d, f), { force: true });
    }
    mutateZip(d, (n) => (/\.(DRL|NC|DRR)$/i.test(n) ? null : undefined));
    // 上面一条把所有钻孔条目删掉；再插入一个空的 NPTH 文件（Excellon 头 + 结束，无孔）
    const z = readZip(fs.readFileSync(path.join(d, 'Gerber.zip')));
    const out = [...z].map(([name, data]) => ({ name, data }));
    out.push({ name: 'Gerber_NPTH.DRL', data: Buffer.from('M48\nMETRIC,LZ,000.000\nM30\n', 'utf8') });
    fs.writeFileSync(path.join(d, 'Gerber.zip'), writeZipStored(out));
    return d;
  };
  {
    const d = mkZeroHole('drill-nomanifest');
    const before = runFab(d);
    const beforeIds = ids(before.json, 'blockers');
    ok(before.code === 1 && has(before.json, 'blockers', 'drill.empty'),
      '4.1 [反证基线] 1 个 NPTH 文件 + 0 孔、无声明 ⇒ exit 1 / drill.empty', `exit=${before.code}`);
    ok(before.json.facts.drill && before.json.facts.drill.declared === 0,
      '4.2 [基线] facts.drill.declared=0（0 孔是读数，不是「没读」）', JSON.stringify(before.json.facts.drill && before.json.facts.drill.declared));

    writeManifest(d, {
      schemaVersion: 1, boardClass: 'decorative',
      declaredAbsent: ['bom', 'pnp', 'netlist', 'board_pdf', 'testpoints', 'drill'],
      rationale: '装饰板：无贴片无网表；挂环是铣切不是钻孔，钻孔文件存在但 0 孔是物理正确',
    });
    const after = runFab(d);
    ok(after.code === 0, '4.3 声明 drill 缺失后 exit 0', `exit=${after.code} ${JSON.stringify(ids(after.json, 'blockers'))}`);
    ok(has(after.json, 'notes', 'declared.absent.drill'), '4.4 抑制留痕 declared.absent.drill');
    ok(after.json.facts.drill && after.json.facts.drill.files && after.json.facts.drill.files.length === 1,
      '4.5 钻孔文件**仍被解析**（facts.drill.files 有 1 个）—— 声明只解释 0 孔，不是不看文件');

    dropManifest(d);
    const gone = runFab(d);
    ok(gone.code === 1 && JSON.stringify(ids(gone.json, 'blockers')) === JSON.stringify(beforeIds),
      '4.6 [反证] 拿掉声明 ⇒ 阻断序列逐项回到 4.1 的基线', `exit=${gone.code} got=${JSON.stringify(ids(gone.json, 'blockers'))}`);
  }
  // 4B 声明缺 drill 但真有孔 ⇒ stale，且不许把有孔的板说成「按声明不需要」
  {
    const d = mkDir('drill-with-holes');
    writeManifest(d, {
      schemaVersion: 1, boardClass: 'decorative', declaredAbsent: ['drill'],
      rationale: '合成样本：声明缺 drill 但基底有 12 个真孔',
    });
    const r = runFab(d);
    ok(has(r.json, 'notes', 'manifest.declaration.stale'),
      '4.7 声明缺 drill 但钻孔里真有 12 个孔 ⇒ note manifest.declaration.stale（声明不能盖过事实）');
    ok(!has(r.json, 'notes', 'declared.absent.drill'), '4.8 不一致声明不产生 declared.absent.drill');
  }
}

/* ────────────────────────── 5. steel_paste：GTP/GBP 空层 ────────────────────────── */
console.log('\n=== 5. steel_paste：钢网空层降为「按声明不需要」的可见记录 ===\n');
{
  const mkEmptyGtp = () => {
    const d = mkDir('gtp-empty');
    mutateZip(d, (n) => (/\.GTP$/i.test(n) ? Buffer.from('%FSLAX45Y45*%\n%MOMM*%\nM02*\n', 'utf8') : undefined));
    return d;
  };
  {
    const d = mkEmptyGtp();
    const before = runFab(d);
    ok(before.code === 0, '5.1 [基线] GTP 抽空本身不是阻断（钢网空层是 note 不是 blocker）', `exit=${before.code}`);
    ok(ids(before.json, 'notes').filter((x) => x === 'gerber.layer.empty').length >= 1,
      '5.2 [基线] 但 notes 里有 gerber.layer.empty —— 空层在今天确实被记下来了');
    ok(!has(before.json, 'notes', 'declared.absent.steel_paste'), '5.3 [基线] 无声明时没有 declared.absent.steel_paste');

    writeManifest(d, {
      schemaVersion: 1, boardClass: 'decorative', declaredAbsent: ['steel_paste'],
      rationale: '装饰板没有贴片器件，钢网层为空是板类固有属性',
    });
    const after = runFab(d);
    ok(has(after.json, 'notes', 'declared.absent.steel_paste'), '5.4 声明后记为 declared.absent.steel_paste（可见，不是删掉）');
    ok(/钢网层|steel_paste/.test(JSON.stringify(after.json.notes.find((n) => n.id === 'declared.absent.steel_paste'))),
      '5.5 该记录的 evidence 指向 steel_paste（机器可读）');
  }
  // 5B 声明 steel_paste 但 GTP 真有图元 ⇒ stale
  {
    const d = mkDir('gtp-nonempty');
    writeManifest(d, {
      schemaVersion: 1, boardClass: 'decorative', declaredAbsent: ['steel_paste'],
      rationale: '合成样本：声明钢网空层但基底 GTP 有 11 个图元',
    });
    const r = runFab(d);
    ok(has(r.json, 'notes', 'manifest.declaration.stale'),
      '5.6 声明 steel_paste 缺失但 GTP 真有图元 ⇒ note manifest.declaration.stale');
  }
}

/* ────────────────────────── 6. structural：只降空层，不放过外形 ────────────────────────── */
console.log('\n=== 6. structural：emptyLayers 只降对应层的 empty 类，GKO/尺寸照样要求 ===\n');
{
  const mkEmptyGto = () => {
    const d = mkDir('structural');
    mutateZip(d, (n) => (/\.GTO$/i.test(n) ? Buffer.from('%FSLAX45Y45*%\n%MOMM*%\nM02*\n', 'utf8') : undefined));
    return d;
  };
  {
    const d = mkEmptyGto();
    const before = runFab(d);
    ok(before.code === 1 && has(before.json, 'blockers', 'gerber.silk.top.empty'),
      '6.1 [反证基线] GTO 空且无声明 ⇒ exit 1 / gerber.silk.top.empty', `exit=${before.code}`);

    writeManifest(d, {
      schemaVersion: 1, boardClass: 'structural', emptyLayers: ['GTO'],
      rationale: '结构件只做外形与安装孔，没有丝印',
    });
    const after = runFab(d);
    ok(after.code === 0, '6.2 structural + emptyLayers[GTO] ⇒ exit 0（对该层降为 note）', `exit=${after.code} ${JSON.stringify(ids(after.json, 'blockers'))}`);
    ok(has(after.json, 'notes', 'declared.empty.GTO'), '6.3 降级留痕 notes.declared.empty.GTO');
    ok(/（structural：按声明空层 GTO）/.test(after.json.summary.line), '6.4 summary.line 点明 structural + 声明空层', after.json.summary.line);

    dropManifest(d);
    const gone = runFab(d);
    ok(gone.code === 1 && has(gone.json, 'blockers', 'gerber.silk.top.empty'),
      '6.5 [反证] 拿掉声明 ⇒ gerber.silk.top.empty 回来', `exit=${gone.code}`);
  }
  // 6B structural 也只降「列进 emptyLayers 的层」：GTO 抽空但只声明 GBS ⇒ 阻断保留
  {
    const d = mkEmptyGto();
    writeManifest(d, {
      schemaVersion: 1, boardClass: 'structural', emptyLayers: ['GBS'],
      rationale: '合成样本：声明了别的层，GTO 空却没声明',
    });
    const r = runFab(d);
    ok(r.code === 1 && has(r.json, 'blockers', 'gerber.silk.top.empty'),
      '6.6 emptyLayers 只对**列进去的层**生效：声明 GBS 不能救 GTO 的 silk.top.empty', `exit=${r.code}`);
    ok(has(r.json, 'notes', 'manifest.declaration.stale'),
      '6.7 反向核对：声明 GBS 为空但实测有 8 个图元 ⇒ manifest.declaration.stale');
  }
  // 6C structural 也必须能测外形与尺寸：GKO 整层删掉 ⇒ 照样阻断（「只要求外形」≠「可以没有外形」）
  {
    const d = mkDir('structural-no-gko');
    mutateZip(d, (n) => (/\.GKO$/i.test(n) ? null : undefined));
    writeManifest(d, {
      schemaVersion: 1, boardClass: 'structural',
      emptyLayers: ['GTL', 'GBL', 'GTS', 'GBS', 'GTO', 'GBO', 'GTP', 'GBP'],
      rationale: '合成样本：所有电气层都声明为空，用来钉住「外形仍必须有」',
    });
    const r = runFab(d);
    ok(r.code === 1, '6.8 全层声明为空但 GKO 缺失 ⇒ 仍 exit 1（structural 不是免检牌）', `exit=${r.code}`);
    ok(has(r.json, 'blockers', 'gerber.layer.missing'), '6.9 阻断点名 gerber.layer.missing（GKO 是必需层）');
    ok(r.json.facts.board === null || r.json.facts.board === undefined,
      '6.10 没有板框 ⇒ facts.board 不得是一个编出来的尺寸');
  }
}

/* ────────────────────────── 7. 非法 manifest：fail closed ────────────────────────── */
console.log('\n=== 7. 非法 manifest ⇒ manifest.invalid（不猜，且整份声明作废）===\n');
{
  const bad = [
    ['schemaVersion=2', { schemaVersion: 2, boardClass: 'decorative', rationale: 'x' }],
    ['boardClass 非法值', { schemaVersion: 1, boardClass: 'art', rationale: 'x' }],
    ['未知字段（拼错）', { schemaVersion: 1, boardClass: 'decorative', declareAbsent: ['bom'], rationale: 'x' }],
    ['declaredAbsent 含契约外取值', { schemaVersion: 1, boardClass: 'decorative', declaredAbsent: ['schematic'], rationale: 'x' }],
    ['declaredAbsent 不是数组', { schemaVersion: 1, boardClass: 'decorative', declaredAbsent: 'bom', rationale: 'x' }],
    ['active + declaredAbsent', { schemaVersion: 1, boardClass: 'active', declaredAbsent: ['bom'], rationale: 'x' }],
    ['decorative + emptyLayers', { schemaVersion: 1, boardClass: 'decorative', emptyLayers: ['GTP'], rationale: 'x' }],
    ['有声明但无 rationale', { schemaVersion: 1, boardClass: 'decorative', declaredAbsent: ['bom'] }],
    ['rationale 是空白', { schemaVersion: 1, boardClass: 'decorative', declaredAbsent: ['bom'], rationale: '   ' }],
  ];
  for (const [why, obj] of bad) {
    const d = mkDir('bad');
    // 用 0 器件板当底片，保证「声明本来能救它」，这样断言才不是空转
    for (const f of ['BOM.xlsx', 'PnP.csv', 'Netlist.json', 'Board.pdf', 'TestPoints.xlsx']) {
      fs.rmSync(path.join(d, f), { force: true });
    }
    writeManifest(d, obj);
    const r = runFab(d);
    const wantId = why === 'active + declaredAbsent' || why === 'decorative + emptyLayers'
      ? 'manifest.class.contradiction'
      : (why === '有声明但无 rationale' || why === 'rationale 是空白' ? 'manifest.rationale.missing' : 'manifest.invalid');
    ok(r.code === 1 && has(r.json, 'blockers', wantId),
      `7.x ${why} ⇒ exit 1 / ${wantId}`, `exit=${r.code} got=${JSON.stringify(ids(r.json, 'blockers'))}`);
  }
  // 7B 坏 manifest 时必须**整份作废**：declaredAbsent 里的 bom 不许偷偷生效
  {
    const d = mkDir('bad-void');
    for (const f of ['BOM.xlsx', 'PnP.csv', 'Netlist.json', 'Board.pdf', 'TestPoints.xlsx']) {
      fs.rmSync(path.join(d, f), { force: true });
    }
    writeManifest(d, { schemaVersion: 1, boardClass: 'decorative', declaredAbsent: ['bom', 'schematic'], rationale: 'x' });
    const r = runFab(d);
    ok(r.code === 1 && has(r.json, 'blockers', 'file.missing'),
      '7.11 含一个非法取值 ⇒ 整份声明作废，bom 的 file.missing 阻断保留（不保留半份声明）', `exit=${r.code}`);
    ok(!has(r.json, 'notes', 'declared.absent.bom'), '7.12 作废的声明不产生任何 declared.absent 记录');
  }
  // 7C JSON 语法坏掉也一样（读不出契约就不许猜）
  {
    const d = mkDir('bad-json');
    fs.writeFileSync(path.join(d, 'board-manifest.json'), '{ "schemaVersion": 1, ', 'utf8');
    const r = runFab(d);
    ok(r.code === 1 && has(r.json, 'blockers', 'manifest.invalid'), '7.13 manifest 不是合法 JSON ⇒ manifest.invalid');
  }
}

/* ────────────────────────── 8. 退出码语义不变 ────────────────────────── */
console.log('\n=== 8. 退出码 0 / 1 / 2 语义不变 ===\n');
{
  const good = mkDir('exit0');
  ok(runFab(good).code === 0, '8.1 可下单 ⇒ 0');
  const blocked = mkDir('exit1');
  writeManifest(blocked, { schemaVersion: 1, boardClass: 'active', declaredAbsent: ['bom'], rationale: 'x' });
  ok(runFab(blocked).code === 1, '8.2 有阻断 ⇒ 1（板类矛盾也是阻断，不是调用错误）');
  const missing = path.join(os.tmpdir(), `board-class-not-here-${process.pid}`);
  const r2 = spawnSync(process.execPath, [FAB, missing, '--raw'], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
  ok(r2.status === 2, '8.3 目录不存在 ⇒ 2（没量成，不是「不能下单」）', `exit=${r2.status}`);
}

/* ────────────────────────────────── 汇总 ────────────────────────────────── */
for (const d of tmpRoots) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { } }

console.log('');
const total = pass + fail;
if (!total) { console.log('  BOARDC=FAIL  一条断言都没跑（空集不能算通过）'); process.exit(1); }
if (fail) { console.log(`  BOARDC=FAIL  ${fail} / ${total} 条断言未过`); process.exit(1); }
console.log(`  BOARDC=PASS  ${total} 条断言全过（含每个抑制场景的「拿掉声明 ⇒ 阻断回来」反证）`);
process.exit(0);
