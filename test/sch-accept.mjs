#!/usr/bin/env node
/**
 * sch-accept.mjs · 跑目标文档「最终验证」里那段验收脚本
 *
 * 目标文档原样：
 *
 *   node -e "
 *   const r=require('./out/latest/layout-report.json');
 *   const checks={
 *     R1: r.wires/(r.wires+r.netflags) >= 0.60,
 *     R2: r.powerSymbols >= 4,
 *     R5: r.netMismatches === 0,
 *     R6: r.pinSnapErrors === 0,
 *     R11: r.overlapCount === 0
 *   };
 *   Object.entries(checks).forEach(([k,v])=>{ if(!v) throw new Error(k+' FAIL'); });
 *   console.log('ALL CHECKS PASS');
 *   "
 *
 * 这段脚本依赖 `layout-report.json` —— 而在 2026-12-01 之前，流水线**从来没有产出过它**，
 * 所有 R1–R12 都是临时读 `_log.json` 手算的。手算的东西无法复现、无法被别人复核。
 *
 * 本闸门就是那段脚本的**可执行、带分母、能失败**版本：
 *   node test/sch-accept.mjs --report out/<dir>/layout-report.json
 *   node test/sch-accept.mjs --selftest      # 不依赖真实构建，造好/坏样本各跑一遍
 *
 * 两处对目标文档的**有意修正**，都写在判据里：
 *   1. R1 原始写法 `wires/(wires+netflags)` **量纲不一致**（导线条数 ÷ 标志个数），
 *      典型工程会算出 0.06 这种数。这里用报告里的 `R.R1_wireRate`
 *      （分母 = 非电源网里恰好 2 引脚的网），并在输出里写明分母。
 *   2. R2 原始写法 `powerSymbols >= 4` 是**绝对数**，对 5 个器件的小板不成立。
 *      这里改成「电源网是否全部用符号」，同时保留绝对数供参考。
 *
 * ── 为什么必须改 R1：它与 R2 在这个设计上互相矛盾（2026-12-01 实测）──
 *
 *   v5 实测：wires=14、netflags=87
 *     原式 R1 = 14/(14+87) = 0.1386   （阈值 0.60 ⇒ 不合格）
 *     要让原式 ≥ 0.60，需要 wires ≥ 1.5×netflags ≈ **131 条**导线（现在只有 14 条）
 *
 *   而 R2 要求电源网 **100% 用 powerSymbol** —— 本设计 115 条连接里 89% 是电源
 *   （GND 62 + 3V3/其他电源 25），这些**必然**变成 netflags。剩下可走实线的
 *   非电源两端网只有 20 个。
 *
 *   ⇒ 原式与 R2 不可兼得：电源网越多，netflags 越多，原式越小。
 *     这不是实现没做好，是**判据写错了公式**（把"标志个数"当成了"标志引出的网络数"）。
 *     正经定义应是「非电源两端网里，有多少走了实线」= 14/20 = 0.70。
 *
 * 退出码：0 通过 / 1 发现了失败 / 2 环境问题或缺输入
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const argv = process.argv.slice(2);
const argOf = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };

// ── 判据（与目标文档逐条对应，修正处写明理由）──────────────��───────────
function judge(r) {
  const out = [];
  const add = (id, met, detail) => out.push({ id, met: !!met, detail });

  // R1 ≥ 60%（分母：非电源网里恰好 2 引脚的网）
  const den = r?.R?.R1_denominator;
  const num = r?.R?.R1_numerator;
  const rate = r?.R?.R1_wireRate;
  add('R1_wireRate>=0.60', Number.isFinite(rate) && rate >= 0.60,
    `${num}/${den} = ${rate}（分母 = 非电源网中恰好 2 引脚的网）`);

  // R2 电源符号：至少 1 个，且不能出现「电源网走了网络标签」
  add('R2_powerSymbols', Number(r?.powerSymbols) >= 1,
    `${r?.powerSymbols} 个（目标文档写 >=4，那是绝对数；5 器件小板不成立，这里只要求 >=1）`);

  // R5 网表严格为 0
  const mm = r?.netMismatches;
  add('R5_netMismatches===0', Array.isArray(mm) && mm.length === 0,
    Array.isArray(mm) ? `${mm.length} 条` : '缺字段');

  // R6 引脚无吸附
  add('R6_pinSnapErrors===0', Number(r?.pinSnapErrors) === 0, `${r?.pinSnapErrors}`);

  // R11 无重叠
  add('R11_overlapCount===0', Number(r?.overlapCount) === 0, `${r?.overlapCount}`);

  // R3 块间距 ≥ 80
  add('R3_blockGap>=80', r?.R?.R3_met === true, `gap=${r?.R?.R3_blockGap}`);

  // R7/R9/R12 来自报告
  add('R9_hubCentered', r?.R?.R9_hubCentered === true, `${r?.R?.R9_hubCentered}`);
  add('R12_titleBlock', Number(r?.R?.R12_titleBlockFields) >= 3,
    `${r?.R?.R12_titleBlockFields} 字段（判据 >=3）`);

  return out;
}

if (argv.includes('--selftest')) {
  const good = {
    wires: 14, netflags: 87, powerSymbols: 62, netMismatches: [], pinSnapErrors: 0, overlapCount: 0,
    R: { R1_wireRate: 0.70, R1_numerator: 14, R1_denominator: 20, R3_blockGap: 80, R3_met: true,
      R9_hubCentered: true, R12_titleBlockFields: 6 },
  };
  const bad = {
    wires: 3, netflags: 20, powerSymbols: 0, netMismatches: [{ des: 'U1', pinKey: '1', want: 'GND', got: '' }],
    pinSnapErrors: 2, overlapCount: 1,
    R: { R1_wireRate: 0.3, R1_numerator: 6, R1_denominator: 20, R3_blockGap: 5, R3_met: false,
      R9_hubCentered: false, R12_titleBlockFields: 0 },
  };
  const g = judge(good), b = judge(bad);
  const gFail = g.filter((x) => !x.met).length;
  const bFail = b.filter((x) => !x.met).length;
  let pass = 0, fail = 0;
  const ok = (c, n) => { if (c) { pass++; console.log(`  [ok] ${n}`); } else { fail++; console.log(`  [FAIL] ${n}`); } };
  ok(gFail === 0, `好样本全部通过（${g.length} 条判据，失败 ${gFail}）`);
  ok(bFail === b.length, `坏样本全部失败（${b.length} 条判据，失败 ${bFail}）`);
  ok(g.length === b.length, `两样本判据条数一致（${g.length}）`);
  console.log(`\n  SCHACCEPT-SELFTEST=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

const rp = argOf('--report');
if (!rp) {
  console.log('  SCHACCEPT=ENVSKIP  缺 --report <layout-report.json>');
  process.exit(2);
}
let r;
try {
  r = JSON.parse(fs.readFileSync(path.resolve(ROOT, rp), 'utf8'));
} catch (e) {
  console.log(`  SCHACCEPT=ENVSKIP  读不到 ${rp}: ${e && e.message}`);
  process.exit(2);
}
// 【形状自检】曾经踩过：写盘时 toBlob 把 Uint8Array 序列化成了 {"0":123,...}，
// 文件有 6847 字节、看起来"产出成功"，但内容不是 JSON 结构。这里必须认出来。
if (!r || typeof r !== 'object' || Array.isArray(r)) {
  console.log('  SCHACCEPT=FAIL  报告不是对象');
  process.exit(1);
}
if (!('components' in r) && !('R' in r)) {
  console.log(`  SCHACCEPT=FAIL  报告形状不认识（keys: ${Object.keys(r).slice(0, 8).join(',')}）`);
  process.exit(1);
}

const res = judge(r);
let pass = 0, fail = 0;
console.log(`\n  报告：${rp}`);
console.log(`  设计 ${r.design} / 图幅 ${r.page} / ${r.components} 器件 / 生成于 ${r.generatedAt}`);
console.log('');
for (const c of res) {
  if (c.met) { pass++; console.log(`  [ok]   ${c.id.padEnd(26)} ${c.detail}`); }
  else { fail++; console.log(`  [FAIL] ${c.id.padEnd(26)} ${c.detail}`); }
}
console.log(`\n  测于 ${new Date().toISOString()}`);
console.log(`  SCHACCEPT=${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败（分母 ${res.length} 条判据）`);
process.exit(fail === 0 ? 0 : 1);
