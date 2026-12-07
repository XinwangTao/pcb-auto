#!/usr/bin/env node
/**
 * antenna-placement 的「布线代价否决线」· 端到端单测
 *
 * ── 为什么用真实产物而不是 mock ────────────────────────────────────
 * 这条否决线的输入是「四个朝向各自的 MST」，而四个朝向的几何关系（哪堵墙撞谁、
 * 位移多少）只有真实板子才有。mock 出来的是我自己想象的几何，验不出真实行为。
 *
 * ── 被测的三件事 ────────────────────────────────────────────────────
 *   ① 代价在阈值内 → 放行（exit 0），不许误拦
 *   ② 代价超阈值 → 拦下（exit 1），且**不写盘**
 *   ③ 拦下时的「替代建议」必须真的更省布，且不许建议「要挪更多器件」的方案
 *
 * ③ 是这条测的重点：我在写这段时**连错两次**（见脚本内注释），
 * 两次都会给出「看起来合理但反了」的建议，而退出码都是 1 —— 只判退出码抓不到。
 *
 * 用法: node test/antenna-placement-veto.test.mjs
 * 退出码: 0 全过 / 1 断言失败 / 2 没有可用的产物目录（没测成，不是通过）
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const DESIGN = join(ROOT, 'designs', 'esp32-usbc.json');

let fails = 0;
const ok = (n, c, d) => {
  if (c) console.log(`  ${C.green}ok${C.reset}   ${n}${d ? C.dim + '  ' + d + C.reset : ''}`);
  else { console.log(`  ${C.red}FAIL${C.reset} ${n}${d ? '  — ' + d : ''}`); fails++; }
};

// ── 找一份 esp32-usbc 的产物 ────────────────────────────────────────
//
// ⚠ 不能按 `designs/esp32-usbc.json` 的**文件名**去匹配目录，也不能硬编码
//   name === 'esp32-usbc'。实测：该设计文件里的 `name` 字段是
//   `AI_ESP32_C3_最小系统_13pc12u`（文件名与设计名不一致），产物目录当然也叫这个。
//   第一版按 'esp32-usbc' 找，得到「out/ 里没有产物」—— 那是**我的匹配逻辑错**，
//   不是真的没有产物。这里改成：先读设计文件的 name，再用它精确匹配 snapshot。
//   这也是仓库既有闸门（fabcheck-matrix）踩过并写进注释的同一个坑。
const designName = JSON.parse(readFileSync(DESIGN, 'utf8')).name;
if (!designName) {
  console.error('环境问题：designs/esp32-usbc.json 没有 name 字段 —— 无法定位产物');
  process.exit(2);
}

function findRun() {
  const out = join(ROOT, 'out');
  if (!existsSync(out)) return null;
  let best = null;
  for (const d of readdirSync(out)) {
    if (d.startsWith('_') || d === 'latest') continue;
    const p = join(out, d);
    try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
    const snap = join(p, '_design.snapshot.json');
    const pnp = join(p, 'PnP.csv');
    if (!existsSync(snap) || !existsSync(pnp)) continue;
    let name;
    try { name = JSON.parse(readFileSync(snap, 'utf8')).name; } catch { continue; }
    if (name !== designName) continue;
    const mt = statSync(p).mtimeMs;
    if (!best || mt > best.mt) best = { dir: p, mt };
  }
  return best ? best.dir : null;
}

const runDir = findRun();
if (!runDir) {
  console.error(`环境问题：out/ 里没有 name=${designName} 的产物（含 PnP.csv）—— 没测成，不是通过`);
  process.exit(2);
}

function run(extraArgs) {
  const r = spawnSync(process.execPath,
    [join(ROOT, 'scripts', 'antenna-placement.mjs'), DESIGN, runDir, ...extraArgs],
    { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

console.log('antenna-placement 布线代价否决线');
console.log('='.repeat(72));
console.log(`  产物: ${runDir.replace(ROOT + '\\', '').replace(ROOT + '/', '')}`);
console.log('');

// ── ① 默认阈值（25%）下必须放行 ─────────────────────────────────────
{
  const { code, out } = run([]);
  ok('① 默认阈值下放行（exit 0）', code === 0, `exit=${code}`);
  ok('① 且打印了布线代价', /布线代价 MST 总长/.test(out));
  ok('① 且没有被否决', !/默认不写盘/.test(out));
}

// ── ② 阈值压到 -1 → 必须拦下 ────────────────────────────────────────
{
  const { code, out } = run(['--max-mst-increase', '-1']);
  ok('② 超阈值时拦下（exit 1）', code === 1, `exit=${code}`);
  ok('② 且明确说了「默认不写盘」', /默认不写盘/.test(out));
  ok('② 且给出了三种处置', /换朝向重跑/.test(out) && /--accept-route-cost/.test(out));
}

// ── ③ 替代建议必须真的更省布，且不许建议「多挪器件」的方案 ──────────
{
  const { out } = run(['--max-mst-increase', '-1']);
  const m = out.match(/更省布的板内候选：rot=(\d+)[^（]*（([+-]?\d+(?:\.\d+)?)%，位移 ([\d.]+)mm，挪 (\d+) 件/);
  const assumedBase = out.match(/布线代价 MST 总长 [\d.]+ → [\d.]+（([+-]?\d+(?:\.\d+)?)%）/);
  const basePct = assumedBase ? Number(assumedBase[1]) : null;

  if (m) {
    const altPct = Number(m[2]);
    const altMoved = Number(m[4]);
    ok('③ 建议的候选确实比当前更省布', basePct !== null && altPct < basePct,
      `当前 ${basePct}% vs 建议 ${altPct}%`);
    // 当前选中的方案挪几件？从「需挪 N 个挡路件」里取
    const baseMovedM = out.match(/需挪 (\d+) 个挡路件/);
    const baseMoved = baseMovedM ? Number(baseMovedM[1]) : null;
    ok('③ 建议的候选不比当前挪更多器件', baseMoved === null || altMoved <= baseMoved,
      `当前挪 ${baseMoved} 件 vs 建议挪 ${altMoved} 件`);
  } else {
    // 没有建议时，必须老实说没有 —— 不许静默省略
    ok('③ 没有更优候选时明确说明', /没有「同样不撞或少撞、且比这个更省布」的板内候选/.test(out));
    // 而且必须解释「有更省布但要挪更多件」的那类为什么不作为建议
    ok('③ 并解释了为何不推荐「挪更多件」的方案',
      !/有 \d+ 个更省布但要多挪器件的朝向/.test(out) || /不是等价交换/.test(out));
  }
}

// ── ④ 显式接受代价 → 放行，且留下警告 ───────────────────────────────
{
  const { code, out } = run(['--max-mst-increase', '-1', '--accept-route-cost']);
  ok('④ --accept-route-cost 时放行（exit 0）', code === 0, `exit=${code}`);
  ok('④ 且留下「已接受」警告', /已接受/.test(out));
}

console.log('');
if (fails) {
  console.error(`✗ ${fails} 项不过 —— 否决线不可信（它要么误拦、要么放过了代价暴涨、要么给出反向建议）`);
  process.exit(1);
}
console.log('ANTENNA-VETO=PASS  阈值内放行 / 超阈值拦下 / 替代建议方向正确 / 显式可接受');
process.exit(0);
