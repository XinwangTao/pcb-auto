#!/usr/bin/env node
/*
 * pin-derive.js —— 给「目录里有条目但没有引脚表」的器件**推导**引脚集合。
 *
 * ============================================================
 * 为什么需要它（这是一个真实的能力缺口，不是洁癖）
 * ============================================================
 *
 * `scripts/audit-design.js` 有一条检查：「引脚号必须在器件真实引脚集合内」。
 * 它靠 `designs/_catalog.json` 的 `pins` 字段。实测（2026-12-08）：
 *
 *   全部设计里的元件条目          847
 *     料号在目录且有 pins         410
 *     料号在目录但**无 pins**     437   ← 52%
 *     料号不在目录                  0
 *
 * 也就是说：**引脚合法性检查对一半的元件从来没跑过**，而且不报错、不提示。
 * 437 个条目只涉及 7 个料号，全是两脚无源件与排针：
 *
 *   C14663  电容 100nF      152 次
 *   C440198 电容 10uF       83 次
 *   C11702  电阻 1k         81 次
 *   C25905  电阻 5.1k       74 次
 *   C9900192758 排针 8P     40 次
 *   C2827625 TVS 二极管 5V   6 次
 *   C20610231 排针 22P       1 次
 *
 * 这些器件的引脚**不需要 EDA 也能确定**：
 *   · 0402/0603/0805 的电阻/电容/电感/TVS/二极管 —— 物理上就是 2 个焊盘
 *   · 排针 NP —— 就是 1..N
 *
 * 实测这些料号在设计里实际用到的 pinKey 与推导结果完全一致
 * （阻容 = 1,2；8P 排针 = 1..8；22P 排针 = 1..22）。
 *
 * ============================================================
 * 为什么不直接把 pins 写进 _catalog.json
 * ============================================================
 *
 * `_catalog.json` 是**人工核实过的事实源**，被多个脚本与闸门读。往里塞推导值是
 * 多一个写者，而且会把「核过的」和「推出来的」混成一堆，以后分不清。
 * 所以推导发生在**读的时候**，并且每条都带 `basis` 说明依据 ——
 * 调用方可以选择「接受推导」还是「坚持未验证」。
 *
 * ============================================================
 * 边界（推导不出来就诚实返回 null）
 * ============================================================
 *
 * 只认三种有确定性答案的形态：两脚无源件、排针、二极管/TVS。
 * IC 一律返回 null —— IC 的引脚映射**不能猜**，猜错比不查更糟（会让一块
 * 真正接错引脚的板子通过检查）。IC 必须走 `resolve-parts` 从 EDA 现场取。
 */

/** 两脚无源件：电阻 / 电容 / 电感 / 磁珠 / 保险丝 / TVS / 二极管 —— 物理上都是 2 个焊盘。 */
const TWO_PIN = new RegExp([
  'resistor', 'res', '电阻',
  'capacitor', 'cap', '电容',
  'inductor', '电感', '磁珠', 'bead',
  'fuse', '保险丝',
  'tvs', 'esd', 'diode', '二极管',
  'led', '发光二极管',
].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i')

/** 排针 / 连接器：引脚数 = 1..N，N 从角色或标签里的「NP」取。 */
const HEADER = /排针|header|connector|连接器|座|pin\s*header/i

/**
 * 从 catalog 条目推导引脚表。
 *
 * @param {{lcsc?:string, role?:string, tags?:string[]}} meta
 * @returns {{pins: Record<string,string>, basis: string}|null}
 *   `pins` 是「引脚名 → 引脚号」。推导不出来返回 null（**不猜**）。
 */
function derivePins(meta) {
  if (!meta) return null;
  const role = String(meta.role || '');
  const tags = Array.isArray(meta.tags) ? meta.tags.map(String) : [];
  const hay = role + ' ' + tags.join(' ');

  /*
   * ① 排针：必须能取出明确脚数。取不到就返回 null ——
   *    默认一个「大概是 8 脚」比不查更危险。
   *    注意先判排针：排针的 role 里也可能出现别的词，但「排针」是它的主身份。
   */
  if (HEADER.test(hay)) {
    // 「排针 8P」「22P」「8p」，也接受「8 针」「8pin」
    const m = role.match(/(\d{1,3})\s*[Pp]\b/) || role.match(/(\d{1,3})\s*(?:针|pin)/i);
    if (!m) return null;
    const n = Number(m[1]);
    if (!Number.isFinite(n) || n < 1 || n > 200) return null;
    const pins = {};
    for (let i = 1; i <= n; i++) pins[String(i)] = String(i);
    return { pins, basis: `排针：脚数 ${n} 取自角色「${role}」`, klass: 'header' };
  }

  /*
   * ② 两脚无源件。**不解析容阻值**，只给引脚 —— 引脚数与数值无关。
   *    二极管方向（A/K）不能从角色可靠判断，所以统一用 1/2，与设计里的 pinKey 一致
   *    （实测设计里这些料号用的就是 1、2）。
   */
  if (TWO_PIN.test(hay)) {
    return { pins: { 1: '1', 2: '2' }, basis: `两脚无源件（角色「${role}」）—— 物理上恒为 2 个焊盘`, klass: 'passive' };
  }

  // ③ IC / 模块 / 其它：**不猜**。
  return null;
}

module.exports = { derivePins, TWO_PIN, HEADER };

// 直接跑时自检：把目录里缺 pins 的条目逐个列出推导结果。
if (require.main === module) {
  const fs = require('fs');
  const path = require('path');
  const ROOT = path.resolve(__dirname, '..');
  const CAT = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs', '_catalog.json'), 'utf8'));
  const lack = CAT.parts.filter((p) => !p.pins || !Object.keys(p.pins).length);
  console.log(`目录里共 ${CAT.parts.length} 个器件，其中 ${lack.length} 个没有引脚表：`);
  let ok = 0; let no = 0;
  for (const p of lack) {
    const r = derivePins(p);
    if (r) { ok++; console.log(`  ✓ ${p.lcsc}  ${String(p.role).slice(0, 26).padEnd(28)} → ${Object.keys(r.pins).length} 脚  （${r.basis}）`); }
    else { no++; console.log(`  · ${p.lcsc}  ${String(p.role).slice(0, 26).padEnd(28)} → 推导不出（不猜）`); }
  }
  console.log(`\n可推导 ${ok} 个 / 不可推导 ${no} 个。不可推导的必须走 resolve-parts 从 EDA 取。`);
  process.exit(0);
}
