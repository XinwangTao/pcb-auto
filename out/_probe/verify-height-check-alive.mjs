// 核实「禁区高度」判据真的被执行了 —— 而不是加了一段死代码。
// 上一轮我加的三条自指断言就是这么变成废件的，这次先证明它活着。
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

// ① 找出所有带 _antennaKeepout 的设计及其高度
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const rows = [];
for (const f of readdirSync('designs')) {
  if (!f.endsWith('.json')) continue;
  let d;
  try { d = JSON.parse(readFileSync(join('designs', f), 'utf8')); } catch { continue; }
  const K = d._antennaKeepout;
  if (!K || !Number.isFinite(K.y0)) continue;
  rows.push({ f, h: K.y1 - K.y0, w: K.x1 - K.x0, verified: Boolean(K._whyHeightVerified) });
}
console.log('带 _antennaKeepout 的设计与高度：');
for (const r of rows.sort((a, b) => b.h - a.h)) {
  console.log(`  ${String(r.h).padStart(4)} mil (宽 ${String(r.w).padStart(4)}) `
    + `${r.f}${r.verified ? '  [有A/B]' : ''}${r.h > 64 ? '  ← 超 64' : ''}`);
}

// ② 确认闸门代码里真有这条判据
const gate = readFileSync('test/antenna-keepout-geometry.mjs', 'utf8');
const has = /HEIGHT_SAFE_MAX/.test(gate) && /bandH/.test(gate);
console.log('');
console.log('闸门里有高度判据:', has);

// ③ 实测：把阈值临时压到极小，超限的那个必须报出来
const anyOver = rows.find((r) => r.h > 8);
console.log('存在高度 > 8 的设计:', Boolean(anyOver), anyOver ? anyOver.f : '');

// ④ 直接跑闸门，看 98 mil 那个有没有被扫到
const r = spawnSync(process.execPath, ['test/antenna-keepout-geometry.mjs'], { encoding: 'utf8', timeout: 120000 });
const out = (r.stdout || '') + (r.stderr || '');
console.log('');
console.log('闸门输出里提到 58pha76（98mil 那个）:', /58pha76/.test(out));
console.log('闸门输出里提到「注意」:', /注意/.test(out));
console.log('闸门 exit:', r.status);
if (/58pha76/.test(out)) {
  console.log('  相关行:', out.split('\n').filter((l) => /58pha76/.test(l)).map((l) => l.trim()).join(' | '));
}
