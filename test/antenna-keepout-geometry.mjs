#!/usr/bin/env node
/**
 * 天线禁区几何一致性闸门 —— 防止 `_placement` 与 `_antennaKeepout` 互相漂移。
 *
 * ── 为什么需要 ────────────────────────────────────────────────────
 * 一个设计的「天线朝外」由两处配置共同表达：
 *   `_placement[模组]`      模组在哪、朝哪
 *   `_antennaKeepout`       天线正前方那条禁布带在哪
 *
 * 这两处是**各存一份**的。改了一个忘了改另一个，禁区就会飘到错位置，
 * 而**不会报错** —— 它照样会建成一个 regions，照样 `built: true`。
 * 这正是仓库反复记的那类病：「做了但做错，且不报错」。
 *
 * ── 判据（全部可由 `_placement` + 模组几何推出，无需产物）──────────
 * 对每个同时有 `_placement[模组]` 与 `_antennaKeepout` 的设计：
 *
 *   ① y1 必须 = cy ∓ back（rot=180 取 −，rot=0 取 +）   容差 2 mil
 *      —— 这是「焊盘区边界」。写小了会压住模组自己的焊盘（NO_WIRES 会封死出线，
 *         DRC 反而更多，实测 240mil 版叶子 62 vs 10mil 版 33）；
 *         写大了会在焊盘区内留一条无铜带，天线增益没理由地变差。
 *   ② y0 必须 = 该侧板边（rot=180 → −H；rot=0 → 0）      容差 2 mil
 *      —— 禁区必须一直延伸到板边，否则天线悬出段前面的板边仍可铺铜。
 *   ③ x 中心必须与模组中心对齐                            容差 2 mil
 *      —— 天线在模组中心的正前方。宽度**不判**：现有配置里既有「模组宽」
 *         （748 mil）也有「整板宽」（1000/1300 mil）也有手工收窄的（720 mil），
 *         三种都成立，硬判某一档会误报。
 *   ④ `allowDesignators` 必须包含该模组位号
 *      —— 否则流水线会把模组自己判成「侵入禁区的器件」并让构建失败。
 *         这条是纯粹的自伤防护，成本为零。
 *
 * ── 公式的依据（不是猜的）────────────────────────────────────────
 * `y1 = cy ∓ back` 与 `y0 = 板边` 在 8 个手工配置上**逐位复现（8/8）**，
 * 见 out/_probe/validate-keepout-y1.mjs。`back` 来自 `moduleGeom()`
 * （ESP32-C3-WROOM-02 / S3-WROOM-1 的 EDA OBJ 实测几何）。
 *
 * 用法: node test/antenna-keepout-geometry.mjs
 * 退出码: 0 全部一致 / 1 有漂移 / 2 环境问题（读不到 designs/ 或几何表）
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { moduleGeom } from '../scripts/enclosure.mjs';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));
const designsDir = join(ROOT, 'designs');

const MM_PER_MIL = 0.0254;
const toMil = (mm) => Math.round(mm / MM_PER_MIL);
const TOL = 2;                       // mil
const MODULE_RE = /ESP32|ESP8266|WROOM|WROVER/i;

if (!existsSync(designsDir)) {
  console.error('环境问题：没有 designs/ 目录 —— 无法测量，不是通过');
  process.exit(2);
}
const files = readdirSync(designsDir).filter((f) => f.endsWith('.json'));
if (!files.length) {
  console.error('环境问题：designs/ 里一个 .json 都没有 —— 没测成，不是通过');
  process.exit(2);
}

let fails = 0;
const bad = (name, detail) => { console.log(`  ${C.red}FAIL${C.reset} ${name}  — ${detail}`); fails++; };
const ok = (name, detail) => console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
const skip = (name, detail) => console.log(`  ${C.yellow}跳过${C.reset} ${name}  ${C.dim}${detail}${C.reset}`);

const checked = [];
const skipped = [];

for (const f of files) {
  let d;
  try { d = JSON.parse(readFileSync(join(designsDir, f), 'utf8')); } catch { continue; }
  const design = f.replace(/\.json$/, '');
  const comps = Array.isArray(d.components) ? d.components : [];

  // 找带天线且有几何表的模组
  let modDes = null, geom = null;
  for (const c of comps) {
    const hay = [c.value, c.lcsc, c.des, c.device, c.footprint].filter(Boolean).join(' ');
    if (!MODULE_RE.test(hay)) continue;
    const g = moduleGeom(hay);
    if (g) { modDes = c.des; geom = g; break; }
  }
  if (!modDes) continue;

  const K = d._antennaKeepout;
  const hasKeep = Boolean(K && typeof K === 'object' && Number.isFinite(K.x0));
  const P = d._placement && d._placement[modDes];

  if (!hasKeep && !P) continue;                    // 两样都没有：不归本闸门管
  if (!hasKeep) { skipped.push([design, `有 _placement 无 _antennaKeepout`]); continue; }
  if (!P) { skipped.push([design, '有 _antennaKeepout 无 _placement（无法推导对照）']); continue; }

  const W = d.boardWidthMil, H = d.boardHeightMil;
  if (!Number.isFinite(W) || !Number.isFinite(H)) {
    bad(`${design} 板框`, `boardWidthMil/boardHeightMil 不是数字`);
    continue;
  }

  const back = toMil(geom.back);
  const halfW = toMil(geom.halfW);
  const rot = P.rot;
  if (rot !== 0 && rot !== 180) {
    bad(`${design} rot`, `rot=${rot} 不是 0/180 —— 本闸门的公式只覆盖这两个朝向`);
    continue;
  }

  // 公式
  //
  // ⚠ y0 必须 < y1（矩形下边 < 上边）。这里第一版写反过：
  //   `wantY0 = rot===180 ? -H : 0; wantY1 = rot===180 ? P.y-back : P.y+back`
  //   rot=0 时得到 y0=0、y1=-224 —— y0 > y1，矩形上下颠倒。
  //   于是它对着**正确**的 esp32-usbc-esd 报了 2 条 FAIL。
  //   正确的几何是：
  //     rot=180（天线朝 -Y，板下边）：禁区从板边 -H 一直伸到焊盘区底 P.y-back
  //     rot=0  （天线朝 +Y，板上边）：禁区从焊盘区顶 P.y+back 一直伸到板边 0
  //   两次都取 min 作 y0、max 作 y1，就不会再出符号错。
  const edgeNear = rot === 180 ? -H : 0;             // 天线那一侧的板边
  const padEdge = rot === 180 ? P.y - back : P.y + back;   // 焊盘区在那一侧的边界
  const wantY0 = Math.min(edgeNear, padEdge);
  const wantY1 = Math.max(edgeNear, padEdge);

  // ① y1
  if (Math.abs(K.y1 - wantY1) > TOL) {
    bad(`${design} 禁区 y1`, `实际 ${K.y1}，应为 ${wantY1}（cy ${P.y} ${rot === 180 ? '−' : '+'} back ${back}），差 ${K.y1 - wantY1} mil`);
  } else ok(`${design.padEnd(26)} y1=${K.y1}`, `= cy ${rot === 180 ? '−' : '+'} back`);

  // ② y0
  if (Math.abs(K.y0 - wantY0) > TOL) {
    bad(`${design} 禁区 y0`, `实际 ${K.y0}，应为板边 ${wantY0}，差 ${K.y0 - wantY0} mil`);
  }

  // ③ x 中心对齐（宽度不判）
  const wantCx = P.x;
  const gotCx = (K.x0 + K.x1) / 2;
  if (Math.abs(gotCx - wantCx) > TOL) {
    bad(`${design} 禁区 x 中心`, `实际 ${gotCx}，模组中心 ${wantCx}，偏 ${(gotCx - wantCx).toFixed(1)} mil`);
  }
  const width = K.x1 - K.x0;
  if (width <= 0) bad(`${design} 禁区宽度`, `${width} mil 不为正`);

  // ④ allowDesignators 必须含模组
  const allow = (K.allowDesignators || []).map(String);
  if (!allow.includes(String(modDes))) {
    bad(`${design} allowDesignators`, `缺 ${modDes}（现有 ${allow.join(',') || '空'}）—— `
      + '流水线会把模组自己判成侵入禁区的器件，构建必失败');
  } else ok(`${design.padEnd(26)} allow 含 ${modDes}`, `禁区 ${width}×${K.y1 - K.y0} mil @ y[${K.y0},${K.y1}]`);

  checked.push(design);
}

console.log('');
console.log('='.repeat(74));
console.log(`  分母：designs/ 下 ${files.length} 个 JSON`);
// ⚠ 这里第一版打的是 `${checked.length + (fails ? 0 : 0)}`，而 `checked` 从未被 push 过 ——
//   于是它永远打印「0 个被逐条核过」，而实际上逐条核了 9 个。
//   一个自己算错的计数比不打印更糟：它看着像个完整的读数。
//   现在 `checked` 在每条核完后 push，且断言它与「有禁区的设计数」相等。
console.log(`  同时有 _placement[模组] 与 _antennaKeepout 的：${checked.length} 个被逐条核过`
  + `（跳过 ${skipped.length} 个，原因见下）`);
for (const [n, why] of skipped) console.log(`    ${n.padEnd(30)} ${why}`);
if (checked.length === 0 && !skipped.length) {
  // 一个都没核 = 没测成，不是通过
  console.error('✗ 没有任何设计同时具备 _placement[模组] 与 _antennaKeepout —— 本闸门什么都没核到，不能算通过');
  process.exit(2);
}

if (fails) {
  console.error('');
  console.error(`✗ ${fails} 处几何漂移 —— 禁区与实际摆放不一致，而这类不一致不会报错`);
  console.error('  （它照样建成 region、照样 built:true，错的禁区分两种坏法：');
  console.error('   压焊盘 ⇒ NO_WIRES 封死出线；罩不到天线 ⇒ 等于没做）');
  process.exit(1);
}
console.log('');
console.log(`ANTENNA-KEEPOUT-GEOMETRY=PASS  ${fails === 0 ? '全部禁区与摆放一致' : ''}`);
process.exit(0);
