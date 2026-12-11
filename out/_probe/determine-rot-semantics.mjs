// 判明正确的 horiz 判据 —— 不能只做「反一下」。
//
// 已知（上轮普查，24/24 反向）：
//   pipeline 判定（|rot mod 180| < 45 ⇒ horiz）与实际全部相反。
//
// 但「反一下就对了」是危险的推断：24 个样本可能全来自同一类封装。
// 需要独立验证：
//   ① 每个槽的 rot 值分布（0/180 与 90/270 两组是否都有）
//   ② 用 padBox（焊盘铜的真实外接盒）作为**第三方独立证据**：
//      若 padBox 的形状与钻孔一致，则 padBox 可以作为不依赖 rot 的判据
//   ③ 从 API 类型定义查 getState_Rotation 的语义
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const MIL = 39.3700787;
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';

// ── ① rot 分布 + 逐条明细 ────────────────────────────────────────
const dirs = readdirSync('out').filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join('out', d)).isDirectory(); }
  catch { return false; }
});

const detail = [];
for (const d of dirs) {
  const lp = join('out', d, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ent = lg.entries || [];
  const used = ent.filter((e) => e && e.s === 'slotHoleUsed').map((e) => e.v);
  if (!used.length) continue;
  // 也找 slotPadGeometry 相关的遥测（如果有 padBox）
  const geoEv = ent.filter((e) => e && /slotPad|slotGeo/i.test(String(e.s)));
  detail.push({ dir: d, used, geoEv });
}

console.log(`带 slotHoleUsed 的产物：${detail.length}`);
console.log('');
console.log('逐条明细（rot 不在 slotHoleUsed 里，但 horiz 是它的判定结果）：');
for (const r of detail) {
  for (const u of r.used) {
    const hb = u.holeBox || [];
    const w = hb[2] - hb[0], h = hb[3] - hb[1];
    console.log(`  ${r.dir.slice(0, 40).padEnd(42)} slotNum=${u.slotNum} `
      + `slotXY=${JSON.stringify(u.slotXY)} hole=${JSON.stringify(u.hole)} `
      + `horiz=${u.horiz} holeBox=${w}×${h}`);
  }
}

// ── ② 找 padBox 是否被记录 ────────────────────────────────────────
console.log('');
console.log('='.repeat(80));
console.log('padBox（焊盘铜真实外接盒）是否可作独立证据：');
console.log('='.repeat(80));
const geoEvents = new Map();
for (const r of detail) {
  for (const e of r.geoEv) {
    if (!geoEvents.has(e.s)) geoEvents.set(e.s, []);
    geoEvents.get(e.s).push({ dir: r.dir, v: e.v });
  }
}
for (const [name, list] of geoEvents) {
  console.log(`  ${name}: ${list.length} 条`);
  console.log(`    样例: ${JSON.stringify(list[0].v).slice(0, 500)}`);
}
if (!geoEvents.size) console.log('  （没有任何 slotPad/slotGeo 遥测 —— padBox 只在内存里，未落日志）');

// ── ③ 查 API 类型定义里 getState_Rotation 的语义 ──────────────────
console.log('');
console.log('='.repeat(82));
console.log('API 类型定义：getState_Rotation 的语义');
console.log('='.repeat(82));
const CANDIDATES = [
  'E:\\APP\\lceda-pro\\resources\\app.asar.unpacked\\api-types.d.ts',
  'E:\\APP\\lceda-pro\\resources\\api-types.d.ts',
];
let apiPath = null;
for (const c of CANDIDATES) if (existsSync(c)) { apiPath = c; break; }

if (!apiPath) {
  // 找一下
  try {
    const out = execFileSync('pwsh', ['-NoProfile', '-Command',
      "Get-ChildItem -Path 'E:\\APP\\lceda-pro' -Filter 'api-types.d.ts' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 3 -ExpandProperty FullName"],
      { encoding: 'utf8', timeout: 120000 }).trim();
    if (out) { apiPath = out.split(/\r?\n/)[0].trim(); }
  } catch { /* ignore */ }
}

if (!apiPath) {
  console.log('  找不到 api-types.d.ts —— 需要另找语义依据');
} else {
  console.log('  文件:', apiPath);
  const t = readFileSync(apiPath, 'utf8').replace(/\r\n/g, '\n');
  // 找 PadHole / SLOT 相关定义
  for (const kw of ['TPCB_PrimitivePadHole', 'EPCB_PrimitivePadHoleType', 'getState_Hole', 'getState_Rotation']) {
    const i = t.indexOf(kw);
    if (i < 0) { console.log(`  ${kw}: 未找到`); continue; }
    const start = t.lastIndexOf('\n', Math.max(0, i - 600));
    const seg = t.slice(Math.max(0, start), i + 900);
    console.log(`\n  ── ${kw} (偏移 ${i}) ──`);
    console.log(seg.split('\n').filter((l) => l.trim()).map((l) => '    ' + l.trim().slice(0, 140)).join('\n'));
  }
}
