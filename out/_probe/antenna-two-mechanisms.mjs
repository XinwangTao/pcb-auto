// 两种「天线保护」机制的覆盖交叉表：
//   A. 设计文件的 _antennaKeepout —— 流水线级：建禁布区(5/6/7) + 读回 bbox 复核
//      侵入件/焊盘/悬出量，不合格就 errors.push ⇒ 整轮失败
//   B. _placement 的模组贴边摆放 —— 让天线端真的贴到/悬出板边
//
// 两者不是替代关系：
//   B 决定「模组在哪」；A 决定「模组天线前面那片区域不许有走线/填充/铺铜」。
//   只有 B 没有 A ⇒ 天线位置对，但布线器仍可能把走线画到天线正前方。
//   只有 A 没有 B ⇒ 有禁区，但模组可能埋在板内（overhang<=0 会报错）。
//
// 实测目的是把「18 个带天线模组的设计」逐个归类，看缺口在哪一格。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { moduleGeom } from '../../scripts/enclosure.mjs';

const MODULE_RE = /ESP32|ESP8266|WROOM|WROVER/i;
const files = readdirSync('designs').filter((f) => f.endsWith('.json'));

const rows = [];
for (const f of files) {
  let d;
  try { d = JSON.parse(readFileSync(join('designs', f), 'utf8')); } catch { continue; }
  const comps = Array.isArray(d.components) ? d.components : [];
  const mods = [];
  for (const c of comps) {
    const hay = [c.value, c.lcsc, c.des, c.device, c.footprint].filter(Boolean).join(' ');
    if (!MODULE_RE.test(hay)) continue;
    mods.push({ des: c.des, geom: Boolean(moduleGeom(hay)) });
  }
  if (!mods.length) continue;

  const design = f.replace(/\.json$/, '');
  const place = d._placement && typeof d._placement === 'object' ? d._placement : null;
  const modDes = mods.map((m) => m.des);
  const hasPlace = place ? modDes.every((x) => Object.prototype.hasOwnProperty.call(place, x)) : false;

  const K = d._antennaKeepout;
  // ⚠ 必须用 Boolean() 包一层。
  //   K 不存在时这个表达式是 undefined，而 undefined === false 是 false ——
  //   于是下面用 === false 过滤的格子永远为空，打出
  //   「两者都没 = 0 个」这种看起来合理、实际完全错的结论。
  //   这正是本仓库反复警告的那类错：量具不报错，只给一个假数字。
  const hasKeep = Boolean(K && typeof K === 'object' && Number.isFinite(K.x0));
  const keepH = hasKeep ? K.y1 - K.y0 : null;
  const keepW = hasKeep ? K.x1 - K.x0 : null;

  rows.push({
    design,
    board: `${d.boardWidthMil}×${d.boardHeightMil}`,
    modDes,
    hasPlace,
    hasKeep,
    keepBox: hasKeep ? [K.x0, K.y0, K.x1, K.y1] : null,
    keepWH: hasKeep ? `${Math.round(keepW)}×${Math.round(keepH)}` : null,
    allow: hasKeep ? (K.allowDesignators || []).join(',') : null,
  });
}

console.log(`带天线模组的设计：${rows.length}（分母 designs/ 下 ${files.length} 个 JSON）`);
console.log('');
console.log('┌─ 交叉表 ────────────────────────────────────────────────┐');
const cell = (p, k) => rows.filter((r) => r.hasPlace === p && r.hasKeep === k);
for (const [p, k] of [[true, true], [true, false], [false, true], [false, false]]) {
  const n = cell(p, k).length;
  const tag = p && k ? '★ 完整（摆放+禁区）' : (p ? '⚠ 只修了摆放，天线前方无禁区' : (k ? '⚠ 只有禁区，模组可能埋板内' : '✗ 两者都没'));
  console.log(`  _placement=${String(p).padEnd(5)} _antennaKeepout=${String(k).padEnd(5)}  ${String(n).padStart(2)} 个   ${tag}`);
}
console.log('└─────────────────────────────────────────────────────────┘');
console.log('');

for (const [p, k] of [[true, true], [true, false], [false, true], [false, false]]) {
  const list = cell(p, k);
  if (!list.length) continue;
  console.log(`── _placement=${p} / _antennaKeepout=${k}  (${list.length}) ──`);
  for (const r of list) {
    console.log(`  ${r.design.padEnd(30)} 板 ${r.board.padEnd(12)} 模组 ${r.modDes.join(',')}`
      + (r.hasKeep ? `  禁区 ${r.keepWH} mil  允许 ${r.allow || '(未列)'}` : ''));
  }
  console.log('');
}
