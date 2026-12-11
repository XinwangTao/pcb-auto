// 对抗核查：三条功能几何判据在真实产物上会不会红？
//
// 目标标准 #1 要求：
//   ① 连接器开口开在实际腔口朝向的墙上
//   ② 模组天线贴板边或悬出
//   ③ 外壳螺柱与安装孔同轴
//   且「每条判据都必须有会红的反例自测」。
//
// 自测（enclosure-verify-selftest 70 条反例）已经证明 ①③ 的判据会红。
// 本脚本要回答的是**另一个问题**：这些判据在**真实产物**上是否也在正常工作，
// 而不是只在合成样本上工作。
//
// 做法：对每个有 antennaKeepout / 天线模组的真实产物，跑一次判据，收集判定结果。
// 若全部「通过」而无一条「判定为问题」，就说明判据可能对真实语料是瞎的
// —— 那是「一个在读不到输入时保持沉默的检查」的变体。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';

// ── ② 天线：从产物遥测看天线判定的实际分布 ──
const antennaEvents = new Map();
const dirsWithAntenna = [];
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  const ents = lg.entries || [];
  let hit = false;
  for (const e of ents) {
    if (!e || !e.s) continue;
    if (!/antenna|keepout/i.test(e.s)) continue;
    hit = true;
    antennaEvents.set(e.s, (antennaEvents.get(e.s) || 0) + 1);
    // 带 overhang / bad 判定的
    if (e.v && (e.v.overhang !== undefined || e.v.bad !== undefined || e.v.state)) {
      const key = `${e.s}|${JSON.stringify(e.v.state || e.v.overhang || e.v.bad)}`;
      antennaEvents.set(key, (antennaEvents.get(key) || 0) + 1);
    }
  }
  if (hit) dirsWithAntenna.push(d);
}

console.log('=== ②  antenna 相关遥测（真实产物）===');
console.log(`  含 antenna/keepout 事件的产物: ${dirsWithAntenna.length}`);
console.log('');
if (antennaEvents.size === 0) {
  console.log('  ⚠ 真实产物里**没有任何** antenna 遥测 —— 判据在真实语料上是瞎的');
} else {
  for (const [k, v] of [...antennaEvents.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14)) {
    console.log(`    ${String(k).slice(0, 70).padEnd(72)} ${v}`);
  }
}

// ── 天线悬出/埋入的真实判定分布 ──
console.log('');
console.log('=== 天线悬出/埋入判定（来自 antenna-overhang-consistency 读的同一批数据）===');
const stateAgg = new Map();
let nWithState = 0;
for (const d of dirsWithAntenna) {
  const full = join(OUT, d);
  const lp = join(full, '_log.json');
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  for (const e of (lg.entries || [])) {
    if (!e || !e.v || typeof e.v !== 'object') continue;
    for (const k of Object.keys(e.v)) {
      if (/overhang|antState|antennaState|flush|embedded/i.test(k)) {
        nWithState++;
        const sig = `${k}=${JSON.stringify(e.v[k])}`;
        stateAgg.set(sig, (stateAgg.get(sig) || 0) + 1);
      }
    }
  }
}
console.log(`  带悬出/埋入字段的记录: ${nWithState}`);
for (const [k, v] of [...stateAgg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
  console.log(`    ${k.slice(0, 70).padEnd(72)} ${v}`);
}
if (nWithState === 0) {
  console.log('  ⚠ 没有悬出/埋入字段 —— 这条判据只跑设计文件，不落遥测');
  console.log('     （antenna-overhang-consistency 是按设计 JSON + 产物重算，不走日志）');
}

// ── ①③ 外壳/安装孔：有没有真实外壳产物 ──
console.log('');
console.log('=== ①③ 外壳判据的真实产物 ===');
let nStep = 0;
let nEncl = 0;
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const files = readdirSync(full);
  if (files.some((f) => /Board\.step$/i.test(f))) nStep++;
  if (files.some((f) => /enclos|shell|\.3mf$|\.glb$/i.test(f))) {
    nEncl++;
    console.log(`    外壳产物: ${d}  [${files.filter((f) => /enclos|shell|\.3mf$|\.glb$/i.test(f)).join(', ')}]`);
  }
}
console.log(`  有 Board.step 的产物: ${nStep}`);
console.log(`  有外壳文件的产物: ${nEncl}`);
if (nEncl === 0) {
  console.log('');
  console.log('  ⚠ **没有真实的外壳产物** —— ①③ 两条判据只在合成样本上被验证过。');
  console.log('    这意味着「外壳螺柱与安装孔同轴」这条**从未在真实产物上跑过**。');
  console.log('    selftest 说有 70 条反例被抓，那些是构造的样本，不是跑出来的板子。');
}
