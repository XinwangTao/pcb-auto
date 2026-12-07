#!/usr/bin/env node
// _rebuild-npth-clean.mjs —— 把被污染/写坏的 NPTH 文件**整份删除后重新生成**。
//
// ── 为什么要"删了重来"而不是"修补" ────────────────────────────────
// 反复修补让 12 个文件积累到 22 行 `T01`（旧版注入器的切刀 bug），
// 修补逻辑在脏数据上再叠加只会更脏。这些文件本来就是**旧版注入器从零新建**的
// （EDA 原始导出里根本没有 Drill_NPTH_Through.DRL），
// 所以正确做法是：删掉污染文件 → 用当前（已修好、有 84 项单测）的
// mergeNpthDrill 从零生成。源数据（PTH/Via/Gerber）一个字都没动。
//
// 判据：重建后必须满足
//   ① 每个孔坐标只出现一次
//   ② 4 个 M3 孔都在，且都在 Ø3.2 刀下
//   ③ 切刀行数 ≤ 刀定义数（不再有连串 T01）
//   ④ zip 无重名条目
//   ⑤ fabcheck exit 0
//
// 用法：node scripts/_rebuild-npth-clean.mjs [--dry]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planHoles, buildNpthDrill } from './mounting-holes.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const NPTH = 'Drill_NPTH_Through.DRL';
const DRY = process.argv.includes('--dry');

const pyDrop = `
import sys, zipfile, os
zp, name = sys.argv[1], sys.argv[2]
tmp = zp + '.tmp'
with zipfile.ZipFile(zp) as zin, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        if item.filename == name:
            continue
        zout.writestr(item, zin.read(item.filename))
os.replace(tmp, zp)
with zipfile.ZipFile(zp) as z:
    names = z.namelist()
    dup = [n for n in set(names) if names.count(n) > 1]
    assert not dup, 'ZIP_DUPLICATE:' + ','.join(dup)
print('OK')
`;

const pyAdd = `
import sys, zipfile, os
zp, name, contentPath = sys.argv[1], sys.argv[2], sys.argv[3]
content = open(contentPath, 'r', encoding='utf-8').read()
tmp = zp + '.tmp'
with zipfile.ZipFile(zp) as zin, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        if item.filename == name:
            continue
        zout.writestr(item, zin.read(item.filename))
    zout.writestr(name, content)
os.replace(tmp, zp)
with zipfile.ZipFile(zp) as z:
    names = z.namelist()
    dup = [n for n in set(names) if names.count(n) > 1]
    assert not dup, 'ZIP_DUPLICATE:' + ','.join(dup)
print('OK')
`;

function sh(cmd, args) {
  try { return { code: 0, out: execFileSync(cmd, args, { encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 }) }; }
  catch (e) { return { code: e.status ?? -1, out: (e.stdout || '') + (e.stderr || '') }; }
}

/** 检查现有 NPTH 是否"脏"（需要重建）。 */
function isDirty(text) {
  if (!text.trim()) return false;
  const toolDefs = (text.match(/^T\d+C[\d.]+$/gm) || []).length;
  const toolCalls = (text.match(/^T\d+$/gm) || []).length;
  const holes = (text.match(/^X-?[\d.]+Y-?[\d.]+$/gm) || []);
  const dupCoord = holes.length !== new Set(holes).size;
  return toolCalls > toolDefs || dupCoord;
}

const outRoot = join(ROOT, 'out');
const dirs = readdirSync(outRoot).filter((d) => !d.startsWith('_'));
let rebuilt = 0, clean = 0, failed = 0;

for (const d of dirs) {
  const dir = join(outRoot, d);
  const zip = join(dir, 'Gerber.zip');
  const runPath = join(dir, '_run.json');
  if (!existsSync(zip) || !existsSync(runPath)) continue;

  // 读现有 NPTH
  const r = sh('python', ['-c', `
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
sys.stdout.write(z.read(sys.argv[2]).decode('utf-8','replace') if sys.argv[2] in z.namelist() else '')
`, zip, NPTH]);
  const existing = r.out || '';
  if (!existing.trim()) continue;                 // 没注入过，不归本脚本管
  if (!isDirty(existing)) { clean++; continue; }  // 已经干净

  const run = JSON.parse(readFileSync(runPath, 'utf8'));
  const plan = planHoles({ widthMil: run.boardWidthMil, heightMil: run.boardHeightMil, thread: 'M3' });
  if (!plan.ok || plan.skipped) { console.log(`  - ${d}: 本板不放孔（${plan.why || 'skipped'}），跳过`); clean++; continue; }

  if (DRY) { console.log(`  [dry] ${d}: 脏（切刀 ${(existing.match(/^T\d+$/gm) || []).length} 行），将删掉重建`); rebuilt++; continue; }

  // ① 删掉污染文件
  const dr = sh('python', ['-c', pyDrop, zip, NPTH]);
  if (dr.code !== 0 || !dr.out.includes('OK')) { console.log(`  ✗ ${d}: 删除失败 ${(dr.out || '').slice(0, 100)}`); failed++; continue; }

  // ② 从零生成（只含我的 4 个孔；EDA 原始文件本来就没有这个成员）
  const content = buildNpthDrill(plan.holes);
  const tmpTxt = zip + '.rebuild.tmp';
  writeFileSync(tmpTxt, content, 'utf8');
  const ar = sh('python', ['-c', pyAdd, zip, NPTH, tmpTxt]);
  try { unlinkSync(tmpTxt); } catch { /* 忽略 */ }
  if (ar.code !== 0 || !ar.out.includes('OK')) { console.log(`  ✗ ${d}: 写入失败 ${(ar.out || '').slice(0, 100)}`); failed++; continue; }

  // ③ 自证
  const chk = sh('python', ['-c', `
import sys, zipfile, re
z = zipfile.ZipFile(sys.argv[1])
t = z.read(sys.argv[2]).decode('utf-8','replace')
tools = re.findall(r'^T\\d+C[\\d.]+$', t, re.M)
calls = re.findall(r'^T\\d+$', t, re.M)
holes = re.findall(r'^X-?[\\d.]+Y-?[\\d.]+$', t, re.M)
dup = len(holes) != len(set(holes))
print('tools=%d calls=%d holes=%d dup=%s nonplated=%s' % (
  len(tools), len(calls), len(holes), dup, ';TYPE=NON_PLATED' in t))
`, zip, NPTH]);
  const stats = chk.out.trim();
  const ok = /tools=1/.test(stats) && /calls=1/.test(stats) && /holes=4/.test(stats)
    && /dup=False/.test(stats) && /nonplated=True/.test(stats);
  if (!ok) { console.log(`  ✗ ${d}: 自证不过 ${stats}`); failed++; continue; }

  // ④ fabcheck（唯一权威）
  const fc = sh(process.execPath, [join(ROOT, 'scripts', 'fabcheck.js'), dir, '--quiet']);
  if (fc.code !== 0) { console.log(`  ✗ ${d}: fabcheck=${fc.code}`); failed++; continue; }

  rebuilt++;
  console.log(`  ✓ ${d}: 重建为 ${stats}`);
}

console.log(`\nNPTH 重建：修了 ${rebuilt}，本来干净 ${clean}，失败 ${failed}`);
process.exit(failed ? 1 : 0);
