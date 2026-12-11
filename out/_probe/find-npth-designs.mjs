// 找出：有 NPTH 定位柱（0.6mm 左右圆孔）且仍有 Slot Region 叶子的设计。
// 目的：选一个和 esp32-usbc 不同的设计做构建，验证 NPTH 禁布区修复能否推广。
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MIL = 39.3700787;
const PY = process.env.PCB_AUTO_PYTHON || 'python';

const dirs = readdirSync('out').filter((d) => {
  try {
    return !d.startsWith('_') && d !== 'latest' && statSync(join('out', d)).isDirectory();
  } catch { return false; }
});

const rows = [];
for (const d of dirs) {
  const zip = join('out', d, 'Gerber.zip');
  const lp = join('out', d, '_log.json');
  if (!existsSync(zip) || !existsSync(lp)) continue;

  // 取 design 名
  let name = d;
  try {
    const s = JSON.parse(readFileSync(join('out', d, '_design.snapshot.json'), 'utf8'));
    if (s && s.name) name = s.name;
  } catch { /* 目录名兜底 */ }

  // Slot Region 叶子数
  let slotLeaves = 0;
  let otherLeaves = 0;
  try {
    const lg = JSON.parse(readFileSync(lp, 'utf8'));
    const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
    if (dl && dl.v && dl.v.byType) {
      for (const [k, v] of Object.entries(dl.v.byType)) {
        if (/Slot Region/.test(k)) slotLeaves += Number(v);
        else otherLeaves += Number(v);
      }
    }
  } catch { continue; }

  // NPTH 里的小圆孔（0.3–1.5mm）——定位柱
  let posts = 0;
  let npthTotal = 0;
  try {
    const out = execFileSync(PY, ['-c', `
import zipfile, re, sys
z = zipfile.ZipFile(sys.argv[1])
try:
    d = z.read('Drill_NPTH_Through.DRL').decode('utf-8','replace')
except KeyError:
    print('0 0'); raise SystemExit
tools = {}
for m in re.finditer(r'^T(\\d+)C([\\d.]+)', d, re.M):
    tools[m.group(1)] = float(m.group(2))
cur = None
small = 0
total = 0
for line in d.splitlines():
    t = re.match(r'^T(\\d+)\\s*$', line)
    if t:
        cur = t.group(1); continue
    if 'G85' in line: continue
    if re.match(r'^X[-\\d.]+Y[-\\d.]+\\s*$', line):
        dia = tools.get(cur)
        if dia is None: continue
        total += 1
        if 0.3 <= dia <= 1.5: small += 1
print(small, total)
`, zip], { encoding: 'utf8', timeout: 120000 }).trim().split(/\s+/);
    posts = Number(out[0]) || 0;
    npthTotal = Number(out[1]) || 0;
  } catch { /* 读不到 NPTH */ }

  rows.push({ d, name, slotLeaves, otherLeaves, posts, npthTotal });
}

// 按设计聚合（每个设计只看最新一份）
const byDesign = new Map();
for (const r of rows) {
  const prev = byDesign.get(r.name);
  if (!prev || r.d.localeCompare(prev.d) > 0) byDesign.set(r.name, r);
}

console.log(`扫描 ${rows.length} 个带 Gerber.zip + _log.json 的产物，聚合到 ${byDesign.size} 个设计`);
console.log(`时刻 ${new Date().toISOString()}\n`);

const withPosts = [...byDesign.values()].filter((r) => r.posts > 0);
console.log(`有 NPTH 小圆孔（0.3–1.5mm，疑似定位柱）的设计：${withPosts.length} / ${byDesign.size}`);
console.log('');
console.log('设计名'.padEnd(34) + 'NPTH柱'.padEnd(9) + 'NPTH总'.padEnd(9) + 'Slot叶子'.padEnd(11) + '其它叶子');
console.log('-'.repeat(92));
for (const r of withPosts.sort((a, b) => b.slotLeaves - a.slotLeaves || b.posts - a.posts)) {
  const flag = r.slotLeaves > 0 ? ' ★' : '';
  console.log(r.name.slice(0, 32).padEnd(34)
    + String(r.posts).padEnd(9) + String(r.npthTotal).padEnd(9)
    + String(r.slotLeaves).padEnd(11) + String(r.otherLeaves) + flag);
}

console.log('');
const bug = withPosts.filter((r) => r.slotLeaves > 0);
console.log(`有 NPTH 柱且仍有 Slot Region 叶子的设计：${bug.length}`);
if (bug.length) {
  console.log('候选（按叶子数降序）：');
  for (const r of bug) console.log(`  ${r.name}  slot叶子=${r.slotLeaves}  柱=${r.posts}`);
}
