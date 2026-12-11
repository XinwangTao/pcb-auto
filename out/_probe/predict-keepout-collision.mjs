// 离线预测：给 esp32-usbc / esp32-usbc-esd 补上 _antennaKeepout 后，
// 那条带子会不会压住焊盘或撞到别的器件？
//
// 为什么必须先预测：pipeline3.js 对「净空带里有焊盘」是 errors.push（会让构建失败），
// 对「别的器件侵入」也是 errors.push。所以写进去如果压到东西，构建会**明确失败**。
// 可见的失败好过静默无保护，但在动手之前应该先知道概率有多大。
//
// 方法：用 PnP 的器件中心 + antenna-placement.mjs 的封装尺寸表算器件占位矩形，
// 与推导出的禁区带求交。这是**近似**（真实焊盘比封装体小一点点），
// 所以判「重叠」时留余量，并且把结果说成「疑似」而不是定论。
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { moduleGeom } from '../../scripts/enclosure.mjs';
import { readPnp } from '../../scripts/pnp-io.mjs';

const MM_PER_MIL = 0.0254;
const toMil = (mm) => Math.round(mm / MM_PER_MIL);

// 与 scripts/antenna-placement.mjs 一致的封装尺寸表（那里不导出，这里抄一份并注明）
const SIZE = [
  [/C0?603|R0?603/i, 1.6, 0.8],
  [/C0?805|R0?805/i, 2.0, 1.25],
  [/C0?402|R0?402/i, 1.0, 0.5],
  [/C1206/i, 3.2, 1.6],
  [/SOT-23/i, 2.9, 1.3],
  [/SOIC-?8/i, 4.9, 3.9],
  [/QFN/i, 4.0, 4.0],
  [/SMD,2[0-9]x1[0-9]mm/i, 20, 18],
];
const sizeOf = (fp) => {
  for (const [re, w, h] of SIZE) if (re.test(fp)) return { w, h };
  return null;
};

const DESIGNS = [
  ['esp32-usbc', 'designs/esp32-usbc.json'],
  ['esp32-usbc-esd', 'designs/esp32-usbc-esd.json'],
];

// 找产物（按 _design.snapshot.json 的 name 精确匹配设计文件的 name 字段）
function findRun(designName) {
  if (!existsSync('out')) return null;
  let best = null;
  for (const d of readdirSync('out')) {
    if (d.startsWith('_') || d === 'latest') continue;
    const p = join('out', d);
    try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
    const snap = join(p, '_design.snapshot.json');
    if (!existsSync(snap) || !existsSync(join(p, 'PnP.csv'))) continue;
    let name;
    try { name = JSON.parse(readFileSync(snap, 'utf8')).name; } catch { continue; }
    if (name !== designName) continue;
    const mt = statSync(p).mtimeMs;
    if (!best || mt > best.mt) best = { dir: p, mt };
  }
  return best ? best.dir : null;
}

for (const [tag, path] of DESIGNS) {
  console.log('='.repeat(78));
  console.log(tag);
  let d;
  try { d = JSON.parse(readFileSync(path, 'utf8')); } catch { console.log('  读不到设计文件'); continue; }

  if (d._antennaKeepout) { console.log('  已有 _antennaKeepout，跳过'); continue; }

  const comps = d.components || [];
  let modDes = null, geom = null;
  for (const c of comps) {
    const hay = [c.value, c.lcsc, c.des].filter(Boolean).join(' ');
    if (/ESP32|ESP8266|WROOM|WROVER/i.test(hay) && moduleGeom(hay)) {
      modDes = c.des; geom = moduleGeom(hay); break;
    }
  }
  if (!geom) { console.log('  找不到模组几何，跳过'); continue; }

  const P = d._placement && modDes ? d._placement[modDes] : null;
  if (!P) { console.log(`  没有 ${modDes} 的 _placement，无法推导`); continue; }

  const W = d.boardWidthMil, H = d.boardHeightMil;
  const back = toMil(geom.back), halfW = toMil(geom.halfW);
  const rot = P.rot;

  let K;
  if (rot === 180) K = { x0: P.x - halfW, x1: P.x + halfW, y0: -H, y1: P.y - back };
  else if (rot === 0) K = { x0: P.x - halfW, x1: P.x + halfW, y0: P.y + back, y1: 0 };
  else { console.log(`  rot=${rot} 不在 0/180，本脚本不处理`); continue; }

  console.log(`  模组 ${modDes} rot=${rot} @(${P.x},${P.y})  back=${back} halfW=${halfW}`);
  console.log(`  板 ${W}×${H}`);
  console.log(`  推导禁区 [${K.x0}, ${K.y0}, ${K.x1}, ${K.y1}]  宽 ${K.x1 - K.x0} 高 ${K.y1 - K.y0} mil`);

  // 看产物里的实际 PnP（更可信的真实位置）
  const run = findRun(d.name);
  let pnp = null;
  if (run) {
    const r = readPnp(run);
    if (r.ok) pnp = r.rows;
    console.log(`  产物: ${run}  PnP ${pnp ? pnp.length + ' 行' : '读不到'}`);
  } else {
    console.log('  没有产物 —— 无法用真实 PnP 复核，只能用 _placement 里的坐标');
  }

  // 用 _placement 全表 + PnP 两种来源分别算重叠
  const sources = [];
  if (d._placement) {
    sources.push(['_placement', Object.entries(d._placement)
      .filter(([des]) => des !== modDes)
      .map(([des, v]) => ({ des, x: v.x, y: v.y, fp: '' }))]);
  }
  if (pnp) {
    sources.push(['PnP', pnp.filter((r) => r.des !== modDes)
      .map((r) => ({ des: r.des, x: toMil(r.x), y: toMil(r.y), fp: r.footprint || '' }))]);
  }

  for (const [label, parts] of sources) {
    const hits = [];
    const unknown = [];
    for (const p of parts) {
      const s = sizeOf(p.fp);
      if (!s) { unknown.push(p.des); continue; }
      const w = toMil(s.w), h = toMil(s.h);
      const r = { x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - h / 2, y1: p.y + h / 2 };
      // 矩形与禁区带求交（留 1 mil 容差）
      const ov = r.x0 < K.x1 - 1 && r.x1 > K.x0 + 1 && r.y0 < K.y1 - 1 && r.y1 > K.y0 + 1;
      if (ov) hits.push(`${p.des}(${p.fp || '?'}) @(${p.x},${p.y})`);
    }
    console.log(`  [${label}] ${parts.length} 个器件：疑似侵入 ${hits.length} 个`
      + (unknown.length ? `，封装未知 ${unknown.length} 个（无法判定）` : ''));
    for (const h of hits.slice(0, 6)) console.log('      ' + h);
    if (unknown.length) console.log('      未知封装: ' + unknown.slice(0, 8).join(', '));
  }
  console.log('');
}
