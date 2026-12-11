// 用 slotGeoCmp 遥测里的 rot 值，逐条验证「horiz 应该反过来」这个假设。
//
// 假设 H：槽长轴在封装本地坐标系里沿 **Y**（不是 X），因此
//   rot ≈ 0/180  ⇒ 长轴沿 Y ⇒ 竖直
//   rot ≈ 90/270 ⇒ 长轴沿 X ⇒ 水平
// 而代码 L6564 写的是 `horiz = |rot mod 180| < 45`（rot≈0/180 ⇒ 水平），正好相反。
//
// 判据：对每一条有 rot 的遥测，比较
//   (a) 代码的判定  = |rot mod 180| < 45
//   (b) 假设 H 的判定 = |rot mod 180| >= 45
//   vs 钻孔权威朝向
// 若 (b) 在**每一条**上都与钻孔一致、且 (a) 在每一条上都相反，则 H 成立。
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const MIL = 39.3700787;
const PY = 'C:\\Users\\UserX\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe';

function drillSlots(zip) {
  try {
    const names = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
for n in z.namelist(): print(n)
`], { encoding: 'utf8', timeout: 120000 }).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (!names.includes('Drill_PTH_Through.DRL')) return { status: 'no-file', slots: [] };
    const drill = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
print(z.read('Drill_PTH_Through.DRL').decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 20 * 1024 * 1024 })
      .replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const tools = new Map();
    for (const m of drill.matchAll(/^T(\d+)C([\d.]+)/gm)) tools.set(m[1], Number(m[2]));
    const slots = [];
    let tool = null;
    for (const line of drill.split('\n')) {
      const tl = line.match(/^T(\d+)\s*$/);
      if (tl) { tool = tl[1]; continue; }
      const g = line.match(/X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)G85X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)/);
      if (!g) continue;
      const dia = tools.get(tool) ?? 0.8;
      const xs = [Number(g[1]), Number(g[3])], ys = [Number(g[2]), Number(g[4])];
      const w = (Math.max(...xs) - Math.min(...xs) + dia) * MIL;
      const h = (Math.max(...ys) - Math.min(...ys) + dia) * MIL;
      slots.push({
        center: [(xs[0] + xs[1]) / 2 * MIL, (ys[0] + ys[1]) / 2 * MIL],
        w, h, horiz: w > h,
      });
    }
    return { status: 'ok', slots };
  } catch (e) {
    return { status: 'error', slots: [], why: String(e && e.message).slice(0, 80) };
  }
}

const dirs = readdirSync('out').filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join('out', d)).isDirectory(); }
  catch { return false; }
});

// 从 slotGeoCmp 的 nearest[] 里取 rot
const samples = [];
for (const d of dirs) {
  const lp = join('out', d, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ent = lg.entries || [];
  const cps = ent.filter((e) => e && e.s === 'slotGeoCmp').map((e) => e.v);
  if (!cps.length) continue;
  const geo = existsSync(join('out', d, 'Gerber.zip'))
    ? drillSlots(join('out', d, 'Gerber.zip')) : { status: 'no-file', slots: [] };
  if (geo.status !== 'ok' || !geo.slots.length) continue;
  for (const cp of cps) {
    for (const near of (cp.nearest || [])) {
      if (!Number.isFinite(near.rot)) continue;
      const xy = near.xy || [];
      let best = null;
      for (const s of geo.slots) {
        const dd = Math.hypot(s.center[0] - xy[0], s.center[1] - xy[1]);
        if (!best || dd < best.d) best = { s, d: dd };
      }
      if (!best || best.d > 15) continue;
      const rot = Number(near.rot);
      const rotMod = Math.abs(((rot % 180) + 180) % 180);
      samples.push({
        dir: d, num: near.num, xy, rot, rotMod,
        codeHoriz: rotMod < 45,        // 代码当前写法
        hypotHoriz: rotMod >= 45,      // 假设 H
        drillHoriz: best.s.horiz,
        dist: best.d,
        holeD: near.holeD, holeLen: near.holeLen,
      });
    }
  }
}

console.log(`可对照样本（带 rot + 钻孔）: ${samples.length}`);
if (!samples.length) { console.log('没有样本'); process.exit(2); }

console.log('');
const pad = (s, n) => String(s).padEnd(n);
console.log(pad('rot', 7) + pad('rotMod', 8) + pad('代码判定', 10) + pad('假设H', 8)
  + pad('钻孔权威', 10) + pad('代码对?', 9) + '假设H对?');
console.log('-'.repeat(70));
let codeRight = 0, hypotRight = 0;
for (const s of samples) {
  const cOk = s.codeHoriz === s.drillHoriz;
  const hOk = s.hypotHoriz === s.drillHoriz;
  if (cOk) codeRight++;
  if (hOk) hypotRight++;
  console.log(pad(s.rot, 7) + pad(s.rotMod, 8)
    + pad(s.codeHoriz ? '水平' : '竖直', 10)
    + pad(s.hypotHoriz ? '水平' : '竖直', 8)
    + pad(s.drillHoriz ? '水平' : '竖直', 10)
    + pad(cOk ? '✓' : '✗', 9) + (hOk ? '✓' : '✗'));
}

console.log('');
console.log(`代码当前写法正确：${codeRight} / ${samples.length}`);
console.log(`假设 H（反过来）正确：${hypotRight} / ${samples.length}`);
console.log('');

// 关键：rot 与钻孔朝向的联合分布
console.log('rot 取值 → 钻孔朝向 的联合分布：');
const m = new Map();
for (const s of samples) {
  const k = `rot=${s.rot} (mod180=${s.rotMod})`;
  if (!m.has(k)) m.set(k, { total: 0, horiz: 0, vert: 0 });
  const v = m.get(k);
  v.total++;
  if (s.drillHoriz) v.horiz++; else v.vert++;
}
for (const [k, v] of [...m.entries()].sort()) {
  console.log(`  ${k.padEnd(28)} 共 ${String(v.total).padStart(2)}  钻孔水平 ${v.horiz} / 竖直 ${v.vert}`);
}

console.log('');
if (hypotRight === samples.length && codeRight === 0) {
  console.log('★★ 结论：假设 H 在全部样本上成立，代码当前写法在全部样本上相反。');
  console.log('   ⇒ 正确判据是 `horiz = Math.abs(((rot % 180) + 180) % 180) >= 45`');
  console.log('     （等价表述：槽长轴在封装本地坐标系里沿 Y，不是 X）');
} else if (hypotRight === samples.length) {
  console.log('假设 H 全部正确，但代码在部分样本上也对 —— 说明两类 rot 都存在，需细查。');
} else {
  console.log(`假设 H 只在 ${hypotRight}/${samples.length} 上成立 —— 不是简单的「反一下」，需要另找判据。`);
}
