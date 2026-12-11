// 验证「0/0 = 没测量」这个判断 —— 不能靠一个字段组合就下结论。
//
// 需要排除的替代解释：
//   ① 这块板真的没有 DRC 违规，所以 total=0（总数=0 因为没东西可查）
//   ② drcTotalCount 这个键的语义不是「检查了多少条」而是别的
//   ③ 0/0 的产物其实在别的字段里记录了 DRC 结果（比如 drcPassed 之外的）
//
// 判据：
//   · 如果 0/0 = 「真干净」，那么同一设计在别的 run 里也应当是 0/0 或很小
//   · 如果 0/0 = 「没测量」，那么应该有 run 在同一设计上给出 leaves>0（说明有东西可查）
//   · 关键反证：找到一个设计，同时存在 0/0 的 run 和 leaves=4/8 的 run
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rows = [];
for (const d of readdirSync('out')) {
  if (d.startsWith('_') || d === 'latest') continue;
  const p = join('out', d);
  try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
  const snap = join(p, '_design.snapshot.json');
  const rp = join(p, '_run.json');
  if (!existsSync(snap) || !existsSync(rp)) continue;
  let name;
  try { name = JSON.parse(readFileSync(snap, 'utf8')).name; } catch { continue; }
  let j;
  try { j = JSON.parse(readFileSync(rp, 'utf8')); } catch { continue; }
  const g = j.gates || {};
  if (g.drcLeafCount === undefined && g.drcTotalCount === undefined) continue;
  rows.push({
    name,
    d,
    leaves: Number.isFinite(g.drcLeafCount) ? g.drcLeafCount : null,
    total: Number.isFinite(g.drcTotalCount) ? g.drcTotalCount : null,
    drcPassed: g.drcPassed,
    routeState: String(g.routeState),
  });
}

// 按设计分组，找「同一设计既有 0/0 又有 leaves>0」的
const byName = new Map();
for (const r of rows) {
  if (!byName.has(r.name)) byName.set(r.name, []);
  byName.get(r.name).push(r);
}

const smoking = [];
for (const [name, list] of byName) {
  const zz = list.filter((r) => r.leaves === 0 && r.total === 0);
  const pos = list.filter((r) => r.leaves > 0);
  if (zz.length && pos.length) smoking.push({ name, zz: zz.length, pos: pos.length, leaves: [...new Set(pos.map((r) => r.leaves))], list });
}

console.log(`分母：带 drc 计数的产物 ${rows.length}，覆盖 ${byName.size} 个设计`);
console.log('');
console.log(`★ 同一设计「既有 0/0、又有 leaves>0」的设计数：${smoking.length}`);
console.log('   （这是「0/0 = 没测量」的直接证据：同一块板，有的 run 说 0/0，');
console.log('    有的 run 说测出 2/4 个叶子 —— 板子没变，是测量有没有跑的问题）');
console.log('');
for (const s of smoking.slice(0, 10)) {
  console.log(`  ${s.name}`);
  console.log(`    0/0 的 run: ${s.zz} 份   测出叶子的 run: ${s.pos} 份，叶子数 {${s.leaves.join(',')}}`);
  // 打印该设计的完整时间线（看是否 0/0 集中在前段 = 早期版本还没量 DRC）
  const list = [...s.list].sort((a, b) => (a.d < b.d ? -1 : 1));
  for (const r of list.slice(0, 8)) {
    const ts = r.d.match(/(\d{8}-\d{6})$/);
    console.log(`      ${(ts ? ts[1] : r.d.slice(-15)).padEnd(16)} leaves=${String(r.leaves).padStart(4)} total=${String(r.total).padStart(4)} drcPassed=${r.drcPassed}`);
  }
  console.log('');
}
