#!/usr/bin/env node
/*
 * design-lint.js —— 任意设计 JSON 的**构建前**校验。
 *
 * ============================================================
 * 为什么需要它
 * ============================================================
 *
 * `core/ops.mjs` 的 build 在 spawn 之前**只检查文件存在**（existsSync）。
 * 设计 JSON 写错要等 2–20 分钟的流水线跑完才发现；料号不存在、引脚名写错、
 * 网络没闭合，全都一样。用户（或 AI）高度自定义时，这类错会变成常态。
 *
 * 更糟的是：`scripts/audit-design.js` 那些**图论电气**检查（电源追溯、接地、
 * 半截网络）在 `run-all.ps1` 里已经接好了，但它挂在流水线启动**之后**。
 * 也就是说，一个连引脚名都写错的设计，要先烧掉一次 invoke 才被拒。
 *
 * design-lint 把「结构层面能不能跑」的检查全部提前到毫秒级。
 *
 * ============================================================
 * 三类判据，三种结局（不许混）
 * ============================================================
 *
 *   结构错（schema / 重复位号 / 网络只连一个引脚 / 未声明不用的空器件）
 *       ⇒ **退 1**，明确说改哪一行
 *   引用不存在（lcsc 在目录外 / pinKey 不在器件引脚表里）
 *       ⇒ 见下面「两条出路」——这是本次改造的核心
 *   能跑但没有样本（设计文件不存在 / components 为空）
 *       ⇒ **退 2**（没量成，不是失败）
 *
 * ============================================================
 * 「引脚表不认识」≠「设计错了」——这是最重要的一条
 * ============================================================
 *
 * 用户想用一颗目录里没有的器件（BME680）。引脚表我们不知道。
 * **不能**因此拒绝他 —— 那正是要消除的限制。
 * 但也**不能**默默放行 —— 那会让一块接错引脚的板子看起来通过了检查。
 *
 * 出路是：现场用 EDA 解析（`resolve-parts`），或者推导（两脚无源件/排针）。
 * 两者都做不到时，报 **[UNVERIFIED]** 并**退 1**（因为构建前必须补齐），
 * 同时给出可复制的下一步命令。**退 1 而不是 0**：构建要花 20 分钟，
 * 在不知道引脚的情况下花掉它是错的；而用户只要跑一条命令就能解决。
 *
 * `--allow-unverified` 可以强行放行（给确实要在无引脚表情况下构建的场景），
 * 但会把每一项写成醒目警告，并且**不改变** fabcheck 的结论。
 *
 * 退出码：0 可构建 / 1 有问题（含未验证）/ 2 环境问题（读不到文件、模块缺失）。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

let derivePins;
try {
  ({ derivePins } = require('./pin-derive.js'));
} catch (e) {
  console.error(`环境问题：加载 pin-derive.js 失败（${e && e.message}）`);
  process.exit(2);
}

// ── 载入目录（含运行时叠加层，与 audit-design.js 同一套来源与优先级）──────
let byLcsc;
let catCount = 0;
let autoCount = 0;
try {
  const CAT = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs', '_catalog.json'), 'utf8'));
  byLcsc = new Map(CAT.parts.map((p) => [String(p.lcsc), p]));
  catCount = CAT.parts.length;
  try {
    const aj = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs', '_catalog.auto.json'), 'utf8'));
    const parts = Array.isArray(aj.parts) ? aj.parts : [];
    for (const p of parts) {
      if (!p || !p.lcsc) continue;
      const prev = byLcsc.get(String(p.lcsc)) || {};
      byLcsc.set(String(p.lcsc), { ...prev, ...p, _autoResolved: true });
    }
    autoCount = parts.length;
  } catch (_) { autoCount = 0; }
} catch (e) {
  console.error(`环境问题：读不到 designs/_catalog.json（${e && e.message}）`);
  process.exit(2);
}

/** 与 audit-design.js 的 pinsOf 同口径：叠加层 > 目录 > 推导 > 无。 */
function pinsOf(lcsc) {
  const m = lcsc ? byLcsc.get(String(lcsc)) : null;
  if (!m) return { pins: null, source: 'none', klass: null, basis: null };
  if (m.pins && Object.keys(m.pins).length) {
    const d = derivePins(m);
    return { pins: m.pins, source: m._autoResolved ? 'auto' : 'catalog', klass: d ? d.klass : null, basis: null };
  }
  const d = derivePins(m);
  if (d) return { pins: d.pins, source: 'derived', klass: d.klass || null, basis: d.basis };
  return { pins: null, source: 'none', klass: null, basis: null };
}

/* 引脚名归一：目录里 key 是引脚**名**（SDA/PIN1/…），也允许直接写数字。 */
const normPin = (s) => String(s == null ? '' : s).trim();

/**
 * 把一个器件的 pins 对象展平成「所有合法引脚标识」的集合。
 *
 * 必须与 `audit-design.js:188` 的 `expandPins` **同口径**，否则同一块板
 * 一处判通过、一处判错。实测踩过：目录里 `GND: ["3","6"]` 是数组，
 * 我第一版只取 `Object.values().map(String)`，数组被 stringify 成 `"3,6"`，
 * 于是 U1 的 3 脚被判「不存在」——27 个真实设计全红，全是这一个 bug 造成的假红。
 */
function expandPinIds(pinsObj) {
  const out = [];
  for (const v of Object.values(pinsObj || {})) {
    if (Array.isArray(v)) out.push(...v.map(String));
    else if (v !== null && v !== undefined && v !== '') out.push(String(v));
  }
  return out;
}

/** 合法引脚标识 = 引脚名 + 引脚号（用户两种写法都得认）。 */
function validPinSet(pinsObj) {
  const s = new Set();
  for (const k of Object.keys(pinsObj || {})) s.add(normPin(k));
  for (const v of expandPinIds(pinsObj)) s.add(normPin(v));
  return s;
}

/**
 * 校验一份设计。返回 { fails, unverified, notes }。
 *   fails      结构/引用错误 —— 必须改设计
 *   unverified 我们不知道的器件引脚 —— 必须补料表（或显式接受）
 */
function lintDesign(d) {
  const fails = [];
  const unverified = [];
  const notes = [];

  // ── ① schema ──────────────────────────────────────────────
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    fails.push('顶层不是一个 JSON 对象');
    return { fails, unverified, notes };
  }
  if (!Array.isArray(d.components)) {
    fails.push(`components 必须是数组（实为 ${d.components === null ? 'null' : typeof d.components}）`);
    return { fails, unverified, notes };
  }
  if (!Array.isArray(d.connections)) {
    fails.push(`connections 必须是数组（实为 ${d.connections === null ? 'null' : typeof d.connections}）`);
  }

  /*
   * 起点模式（--free 产出的骨架）：明确拒绝构建。
   * 这不是惩罚，是「它确实还不是一块板」。让它能构建才是危险的：
   * 20 分钟后会得到一块空板，而 fabcheck 可能通过（没有东西可阻断）。
   */
  if (d._incomplete) {
    fails.push('这是一份起点（_incomplete: true），不是可构建的设计。按 _todo 补齐：'
      + ((d._todo || []).map((t) => `\n      · ${t}`).join('') || '（没有 _todo，请手工补齐 components 与 connections）'));
  }

  if (!d.components.length) {
    fails.push('components 为空 —— 一块没有器件的板不能构建（也不是「全部通过」）');
  }

  // ── ② 位号：重复 / 缺失 / 空料号 ───────────────────────────
  const desSeen = new Map();
  const comps = [];
  for (let i = 0; i < d.components.length; i++) {
    const c = d.components[i] || {};
    const des = String(c.des == null ? '' : c.des).trim();
    if (!des) { fails.push(`components[${i}] 缺 des（位号）`); continue; }
    if (desSeen.has(des)) {
      fails.push(`位号重复：${des}（components[${desSeen.get(des)}] 与 components[${i}]）——全网表会串在一起`);
    } else desSeen.set(des, i);
    const lcsc = String(c.lcsc == null ? '' : c.lcsc).trim();
    if (!lcsc) fails.push(`${des} 缺 lcsc（没有料号就无法在 EDA 里解析器件）`);
    comps.push({ des, lcsc, raw: c });
  }

  // ── ③ 引脚表可用性（核心：unknown ≠ wrong）─────────────────
  const pinSource = new Map();   // des -> {source, pins, klass}
  for (const { des, lcsc } of comps) {
    if (!lcsc) continue;
    const p = pinsOf(lcsc);
    pinSource.set(des, p);
    if (p.source === 'none') {
      if (byLcsc.has(lcsc)) {
        unverified.push(`${des}(${lcsc})：在目录里但没有引脚表、也推导不出（多半是 IC）`
          + ` —— 引脚名无法校验。修：node cli/pcb.mjs resolve-parts ${lcsc}`);
      } else {
        unverified.push(`${des}(${lcsc})：料号不在 designs/_catalog.json（也不在叠加层）`
          + ` —— 无法校验引脚，也无法确认这个料号真实存在。修：node cli/pcb.mjs resolve-parts ${lcsc}`);
      }
    } else if (p.source === 'derived') {
      notes.push(`${des}(${lcsc}) 引脚表由角色推导：${p.basis}`);
    }
  }

  // ── ④ connections：形状 / 闭合 / 引脚名 / 悬空 ──────────────
  const pinUsed = new Map();       // des -> Set(pin)
  const netPins = new Map();       // net -> [{des,pin}]
  const conns = Array.isArray(d.connections) ? d.connections : [];
  for (let i = 0; i < conns.length; i++) {
    const e = conns[i];
    if (!Array.isArray(e) || e.length < 3) {
      fails.push(`connections[${i}] 形状错：应为 [位号, 引脚, 网络] 三元组，实为 ${JSON.stringify(e)?.slice(0, 60)}`);
      continue;
    }
    const [desRaw, pinRaw, netRaw] = e;
    const des = normPin(desRaw);
    const pin = normPin(pinRaw);
    const net = normPin(netRaw);
    if (!net) { fails.push(`connections[${i}] 的网名为空（${des}.${pin} 没有归到任何网）`); continue; }
    if (!desSeen.has(des)) {
      fails.push(`connections[${i}] 引用了不存在的位号 ${des}（components 里没有它）`);
      continue;
    }
    if (!pin) { fails.push(`connections[${i}] 的引脚为空（${des} 接到 ${net} 但没说哪个脚）`); continue; }
    if (!pinUsed.has(des)) pinUsed.set(des, new Set());
    pinUsed.get(des).add(pin);
    if (!netPins.has(net)) netPins.set(net, []);
    netPins.get(net).push({ des, pin });

    // 引脚名是否在该器件的引脚表里（表未知时跳过 —— 已在 ③ 记为 unverified）
    const ps = pinSource.get(des);
    if (ps && ps.pins) {
      const valid = validPinSet(ps.pins);
      if (!valid.has(pin)) {
        fails.push(`${des}(${ps.source === 'derived' ? '引脚表为推导' : '目录引脚表'}) 的引脚「${pin}」不存在；`
          + `该器件实际引脚: ${Object.keys(ps.pins).join(',')}`);
      }
    }
  }

  // ── ⑤ 网络只连一个引脚（半截网络）─────────────────────────────
  for (const [net, pins] of netPins) {
    if (pins.length === 1) {
      fails.push(`网络「${net}」只连了 1 个引脚（${pins[0].des}.${pins[0].pin}）—— 这条线没有对端，等于悬空`);
    }
  }

  // ── ⑥ 完全没接线的器件 ────────────────────────────────────
  const noConnect = new Set(
    [].concat(d.noConnect || []).map((x) => (typeof x === 'string' ? x : `${x.des}.${x.pin}`)),
  );
  for (const { des } of comps) {
    const used = pinUsed.get(des);
    if (!used || used.size === 0) {
      // 只有「一个脚都没接、也没在 noConnect 里出现过」才算错
      const anyNc = [...noConnect].some((k) => k.startsWith(des + '.'));
      if (!anyNc) fails.push(`${des} 一个引脚都没接（若确实不用，请在 noConnect 里声明）`);
    }
  }

  // ── ⑦ 板框 ────────────────────────────────────────────────
  for (const k of ['boardWidthMil', 'boardHeightMil']) {
    const v = d[k];
    if (v == null) { notes.push(`缺 ${k}，将用默认板框`); continue; }
    if (!Number.isFinite(Number(v)) || Number(v) <= 0) fails.push(`${k} = ${JSON.stringify(v)}（必须是正数，单位 mil）`);
  }

  return { fails, unverified, notes };
}

// ── CLI ───────────────────────────────────────────────────────
function main() {
  const argv = process.argv.slice(2);
  const files = argv.filter((a) => !a.startsWith('-'));
  const allowUnverified = argv.includes('--allow-unverified');
  const asJson = argv.includes('--json');

  if (!files.length) {
    console.error('用法: node scripts/design-lint.js <design.json> [--allow-unverified] [--json]');
    process.exit(2);
  }

  let anyFail = 0;
  let anyUnverified = 0;
  let anyEnv = 0;
  const report = [];

  for (const f of files) {
    const p = path.isAbsolute(f) ? f : path.join(ROOT, f);
    let d;
    try {
      let txt = fs.readFileSync(p, 'utf8');
      if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);   // BOM：PS 会剥、Node 不剥
      d = JSON.parse(txt);
    } catch (e) {
      // 读不到 / 解析不了 = 没量成，不是「设计错了」
      console.error(`✗ ${f} 无法读取或不是合法 JSON：${e && e.message}`);
      anyEnv++;
      continue;
    }

    const r = lintDesign(d);
    report.push({ file: f, ...r });
    anyFail += r.fails.length;
    anyUnverified += r.unverified.length;

    if (!asJson) {
      const mark = r.fails.length ? 'FAIL' : (r.unverified.length ? 'UNVERIFIED' : 'PASS');
      console.log(`${mark} ${f}  ${(d.components || []).length}器件/${(d.connections || []).length}连接`);
      for (const x of r.fails) console.log(`     [FAIL] ${x}`);
      for (const x of r.unverified) console.log(`     [UNVERIFIED] ${x}`);
      for (const x of r.notes) console.log(`     [note] ${x}`);
    }
  }

  if (asJson) {
    console.log(JSON.stringify({ ok: anyFail === 0 && (allowUnverified || anyUnverified === 0), fails: anyFail, unverified: anyUnverified, report }, null, 2));
  } else {
    console.log('');
    if (anyUnverified && !allowUnverified) {
      console.log(`⚠ ${anyUnverified} 项未能验证（不是通过）。补齐引脚表：node cli/pcb.mjs resolve-parts <LCSC...>`);
      console.log('  确实要在无引脚表的情况下构建：加 --allow-unverified（会把这些写成警告，且不改变 fabcheck 的结论）');
    }
    if (anyFail) console.log(`✗ ${anyFail} 个结构/引用问题 —— 构建会在 20 分钟后才失败，先改这里`);
    else if (anyUnverified && !allowUnverified) console.log('✗ 有未验证项 —— 构建前必须先补齐（或用 --allow-unverified 显式接受）');
    else console.log('✓ design-lint 通过');
  }

  if (anyEnv) process.exit(2);                                  // 没量成
  if (anyFail) process.exit(1);                                  // 有错
  if (anyUnverified && !allowUnverified) process.exit(1);         // 未验证 = 不许构建
  process.exit(0);
}

if (require.main === module) main();

module.exports = { lintDesign, pinsOf };
