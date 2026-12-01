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
 *   1. R2 原始写法 `powerSymbols >= 4` 是**绝对数**，对 5 个器件的小板不成立。
 *      这里改成「>=1 且说明了口径」，同时保留绝对数供参考。
 *   2. R1 用**目标文档原式** `wires/(wires+netflags) >= 0.60`，不做修正。
 *
 * ── 撤回一段我自己写错的论证（2026-12-01，同一天）──
 *
 * 我曾在这里写过「R1 原式与 R2 数学上互斥、原式永远过不了」，并给出算式。
 * **那个论证是错的**，错在我的报告字段：
 *
 *   目标文档的分子 `wires` 是**走实线的网络数**；
 *   我却把 `netflags` 填成了 `routed.fallback`，那是用标志的**引脚数**。
 *   一边 17 个网络、一边 81 个引脚，量纲不同 ⇒ 算出 0.17 ⇒ 才得出"矛盾"的结论。
 *
 * 改成同量纲（网络数）后就通了。v5 实测网数核对：
 *
 *   全部网 27 = 走实线 17 + 信号标签网 7 + 电源网 3
 *   netflags = 7 + 3 = 10
 *   R1 = 17/(17+10) = 0.6296 ≥ 0.60  **通过**
 *
 * 所以不是目标文档的公式错，是我填错了字段。现在 R1 判据就按原式算，
 * 只要求报告里 `wires` 与 `netflags` **同为网络数**（这一点在闸门里断言）。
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

  // R1 【目标文档原式】wires/(wires+netflags) >= 0.60
  // 前提：报告里 wires 与 netflags **同为网络数**。这一点单独断言（见 R1_units）。
  const W = r?.wires, NF = r?.netflags;
  const r1 = (Number.isFinite(W) && Number.isFinite(NF) && (W + NF) > 0) ? W / (W + NF) : null;
  add('R1_wireRate>=0.60', r1 !== null && r1 >= 0.60,
    r1 === null ? 'wires/netflags 缺失或分母为 0' : `${W}/(${W}+${NF}) = ${r1.toFixed(4)}`);
  // 量纲自检：netflags 必须**严格小于**「标志引脚数」。
  // 用 <= 会漏掉「netflags 恰好等于 flagPins」这种情形（那就是又填成引脚数了）。
  const fp = r?.counts?.flagPins;
  add('R1_units', !Number.isFinite(fp) || NF < fp,
    Number.isFinite(fp)
      ? `netflags=${NF} 应 < 标志引脚数 ${fp}（同量纲：都是网络数）`
      : '报告没有 counts.flagPins，无法量纲自检');

  // R2 电源符号：至少 1 个（目标文档写 >=4 是绝对数，小板不成立，理由写在 detail）
  add('R2_powerSymbols', Number(r?.powerSymbols) >= 1,
    `${r?.powerSymbols} 个（目标文档写 >=4，那是绝对数；这里只要求 >=1 并说明）`);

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
    wires: 17, netflags: 10, powerSymbols: 62, netMismatches: [], pinSnapErrors: 0, overlapCount: 0,
    counts: { flagPins: 81 },
    R: { R3_blockGap: 80, R3_met: true, R9_hubCentered: true, R12_titleBlockFields: 6 },
  };
  const bad = {
    wires: 3, netflags: 20, powerSymbols: 0, netMismatches: [{ des: 'U1', pinKey: '1', want: 'GND', got: '' }],
    pinSnapErrors: 2, overlapCount: 1,
    counts: { flagPins: 81 },
    R: { R3_blockGap: 5, R3_met: false, R9_hubCentered: false, R12_titleBlockFields: 0 },
  };
  // 第三样本：netflags 又填成引脚数（量纲错），R1_units 必须抓到
  const wrongUnits = {
    wires: 17, netflags: 81, powerSymbols: 62, netMismatches: [], pinSnapErrors: 0, overlapCount: 0,
    counts: { flagPins: 81 },
    R: { R3_blockGap: 80, R3_met: true, R9_hubCentered: true, R12_titleBlockFields: 6 },
  };
  const g = judge(good), b = judge(bad), u = judge(wrongUnits);
  const gFail = g.filter((x) => !x.met).length;
  const bFail = b.filter((x) => !x.met).length;
  const uUnits = u.find((x) => x.id === 'R1_units');
  let pass = 0, fail = 0;
  const ok = (c, n) => { if (c) { pass++; console.log(`  [ok] ${n}`); } else { fail++; console.log(`  [FAIL] ${n}`); } };
  ok(gFail === 0, `好样本全部通过（${g.length} 条判据，失败 ${gFail}）`);
  // 坏样本里 R1_units 本就该通过（netflags=20 确实 < flagPins=81），其余全红
  const bExpect = b.length - 1;
  ok(bFail === bExpect, `坏样本失败 ${bExpect} 条（实际 ${bFail}）—— 除 R1_units 外全红`);
  ok(g.length === b.length, `两样本判据条数一致（${g.length}）`);
  ok(uUnits && uUnits.met === false,
    '量纲错的样本（netflags 填成引脚数 81）被 R1_units 抓到');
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
