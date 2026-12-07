#!/usr/bin/env node
// apply-all.mjs —— 给 15 个真实产物目录批量应用安装孔 + 外壳。
//
// 用途：本轮新增的两个能力（NPTH 安装孔注入、3D 外壳生成）需要在
// 所有既有板型上落地，让「15/15 可打样」的产物里真的带上这两样东西。
//
// 判据（每个目录都要满足）：
//   1. fabcheck exit 0（唯一权威）
//   2. 注入后 fabcheck 仍 exit 0（改了产物就要重新验证）
//   3. NPTH 文件存在且孔数 = 既有孔 + 4
//   4. 无重名 zip 条目
//   5. 外壳 proof.json 存在、两个部件水密、自证闸门 PASS
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

const DESIGNS = [
  'xtal-12m', 'button-led', 'imu-mpu6050', 'i2s-mic', 'i2s-amp',
  'esp32-speaker', 'esp32-imu', 'esp32-button', 'esp32-mic',
  'usbc-port', 'esp32-usbc', 'esp32-usbc-esd',
  'osc-60m', 'osc-ldo', 'osc-20m',
];

const outRoot = join(ROOT, 'out');

function findRunDir(designName) {
  const designPath = join(ROOT, 'designs', designName + '.json');
  if (!existsSync(designPath)) return null;
  const want = JSON.parse(readFileSync(designPath, 'utf8'));
  const names = new Set([want.name, want.friendly].filter(Boolean));
  let best = null, bestM = 0;
  for (const d of readdirSync(outRoot)) {
    if (d.startsWith('_')) continue;
    const sub = join(outRoot, d);
    const snap = join(sub, '_design.snapshot.json');
    const rj = join(sub, '_run.json');
    if (!existsSync(snap) || !existsSync(rj)) continue;
    let s;
    try { s = JSON.parse(readFileSync(snap, 'utf8')); } catch { continue; }
    if (!names.has(s.name)) continue;
    const m = Date.parse(JSON.parse(readFileSync(rj, 'utf8')).generatedAt || 0) || 0;
    if (m >= bestM) { bestM = m; best = sub; }
  }
  return best;
}

function sh(cmd, args, timeout = 300000) {
  try {
    return { code: 0, out: execFileSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024, stdio: 'pipe' }) };
  } catch (e) {
    return { code: e.status ?? -1, out: (e.stdout || '') + (e.stderr || '') };
  }
}

const results = [];
let bad = 0;

console.log('批量应用安装孔 + 外壳');
console.log('='.repeat(80));

for (const name of DESIGNS) {
  const dir = findRunDir(name);
  if (!dir) {
    console.log(`  ${name.padEnd(16)} 无产物 ✗`);
    results.push({ name, ok: false, why: 'no-output' });
    bad++;
    continue;
  }

  // 1. 注入前 fabcheck
  const before = sh(process.execPath, [join(ROOT, 'scripts', 'fabcheck.js'), dir, '--quiet']);

  // 2. 注入安装孔（合并模式）
  const mh = sh(process.execPath, [join(ROOT, 'scripts', 'mounting-holes.mjs'), dir]);

  // 3. 注入后 fabcheck
  const after = sh(process.execPath, [join(ROOT, 'scripts', 'fabcheck.js'), dir, '--quiet']);

  // 4. NPTH 自证
  const npth = sh('python', ['-c', `
import sys, zipfile, re, json
z = zipfile.ZipFile(sys.argv[1])
names = z.namelist()
dup = [n for n in set(names) if names.count(n) > 1]
if 'Drill_NPTH_Through.DRL' not in names:
    print(json.dumps({'ok': False, 'why': 'no-npth'})); sys.exit(0)
t = z.read('Drill_NPTH_Through.DRL').decode('utf-8', 'replace')

# ⚠ 必须按**刀号**分组数孔，不能只数所有 X..Y.. 行。
#   EDA 自己会写既有定位孔（TYPE-C 的 Ø0.6 等），那些不是我们的安装孔。
#   第一版直接数所有孔 ⇒ 把 2 个既有定位孔当成「2 个安装孔」，
#   于是一块根本没放安装孔的板被判成「2 孔不稳定紧固」，错误地报红。
MOUNT_DIA = 3.2
tool_dia = {}
cur = None
mount_holes = []
# ⚠ 这段是 JS 模板字符串里的 Python 源码，反斜杠要写两个。
#   踩过的坑：写 split 的单引号换行转义时 JS 把它变成**真换行**，
#   Python 就变成未闭合字符串 ⇒ 整个脚本 SyntaxError，
#   而外层是 try/catch 静默兜底 ⇒ 报告 holes=0，
#   看起来像「一块板都没放孔」。静默回退 + 看起来正常的数字是最难查的一类。
for line in t.split('\\n'):
    s = line.strip()
    m = re.match(r'^T(\\d+)C([\\d.]+)$', s)
    if m:
        tool_dia[int(m.group(1))] = float(m.group(2)); continue
    m = re.match(r'^T(\\d+)$', s)
    if m:
        cur = int(m.group(1)); continue
    m = re.match(r'^X(-?[\\d.]+)Y(-?[\\d.]+)$', s)
    if m and cur is not None and abs(tool_dia.get(cur, -1) - MOUNT_DIA) < 1e-6:
        mount_holes.append((m.group(1), m.group(2)))

tools = re.findall(r'^T\\d+C[\\d.]+\\s*$', t, re.M)
xs = set(h[0] for h in mount_holes)
ys = set(h[1] for h in mount_holes)
print(json.dumps({'ok': True, 'dup': dup,
                  'holes': len(mount_holes),          # 只数安装孔
                  'allHoles': len(re.findall(r'^X-?[\\d.]+Y-?[\\d.]+\\s*$', t, re.M)),
                  'tools': tools,
                  'distinctX': len(xs), 'distinctY': len(ys),
                  'nonPlated': ';TYPE=NON_PLATED' in t}))
`, join(dir, 'Gerber.zip')]);
  // 没有 NPTH 文件不是失败 —— 该板整板不放安装孔（冲突过多或共线），
  // 是 `planWithKeepout` 的合法结论。把它当成 holes=0 的合格结果。
  //
  // ⚠ 但**解析失败**不等于 holes=0。这里必须把两者分开：
  //   解析器坏掉时静默给 0，会让人以为「所有板都没放孔」看起来很正常。
  //   仓库契约：一个读不到输入的检查保持沉默时，它就不是检查。
  let npthInfo = { holes: 0, distinctX: 0, distinctY: 0, nonPlated: true, dup: [] };
  if (npth.code !== 0) {
    console.error(`✗ ${name}: 读 NPTH 失败（python exit=${npth.code}）: ${(npth.out || '').slice(0, 200)}`);
    npthInfo = { holes: -1, distinctX: 0, distinctY: 0, nonPlated: false, dup: [], why: 'npth-read-failed' };
  } else {
    try { npthInfo = JSON.parse(npth.out.trim().split('\n').pop()); } catch (e) {
      console.error(`✗ ${name}: NPTH 报告解析失败: ${(npth.out || '').slice(0, 200)}`);
      npthInfo = { holes: -1, distinctX: 0, distinctY: 0, nonPlated: false, dup: [], why: 'npth-parse-failed' };
    }
  }

  // 5. 外壳
  const enc = sh(process.execPath, [join(ROOT, 'scripts', 'enclosure.mjs'), dir]);
  const encV = sh(process.execPath, [join(ROOT, 'scripts', '_enclosure-verify.mjs'), dir, '--quiet']);

  // 判定：孔是**可选**的，但要满足「要么稳定紧固，要么明确跳过」。
  //
  // 为什么不再要求 holes >= 4：加了禁布判定后，很多板的四角被元件占住
  // （排针/晶振/连接器贴边），实测只有 19/124 块能放满四角。
  // 硬要求 4 会逼着代码往元件上打孔 —— 那才是错的。
  // 正确的门槛是 `isStableMount`：≥2 个且不共线。
  // 3 个孔是稳定的；2 个同侧孔不是（板子会绕那条边转）。
  const stable = npthInfo.holes >= 2 && (npthInfo.distinctX || 0) >= 2 && (npthInfo.distinctY || 0) >= 2;
  const skippedClean = npthInfo.holes === 0;   // 明确整板不放，也是合格结果

  // ★ 注入器自己的退出码必须入判（审计抓到的真洞）。
  //   原来这一行里**没有** `mh.code`：整份文件里 `mh` 只被赋值过、从未被读过。
  //   于是「注入失败」和「规划不放孔」在报表上不可区分 —— 都打 ✓。
  //   实测可复现：把 Gerber.zip 设成只读，mounting-holes 退 1（Traceback），
  //   fabcheck 仍 0，本脚本照样打印 "✓ … APPLY-ALL=PASS"。
  //   这违反本仓库契约：一个读不到输入时保持沉默的检查，不是检查。
  const injectOk = mh.code === 0;
  if (!injectOk) {
    console.error(`  ✗ ${name}: 安装孔注入器退出 ${mh.code}（不是「规划不放孔」，是注入真的失败）`
      + `\n      ${String(mh.out || '').trim().split('\n').slice(-3).join(' / ').slice(0, 300)}`);
  }

  const ok = before.code === 0 && after.code === 0 && injectOk && (stable || skippedClean)
    && (npthInfo.nonPlated !== false) && (npthInfo.dup || []).length === 0
    && enc.code === 0 && encV.code === 0;
  if (!ok) bad++;

  results.push({
    name, dir: dir.replace(ROOT + '\\', ''),
    fabBefore: before.code, fabAfter: after.code,
    holes: npthInfo.holes, tools: (npthInfo.tools || []).length,
    nonPlated: npthInfo.nonPlated, dup: (npthInfo.dup || []).length,
    enc: enc.code, encVerify: encV.code, ok,
  });

  console.log(`  ${name.padEnd(16)} fab=${before.code}→${after.code}  NPTH孔=${npthInfo.holes ?? '?'} `
    + `刀=${(npthInfo.tools || []).length} NON_PLATED=${npthInfo.nonPlated ? 'Y' : 'N'} `
    + `重名=${(npthInfo.dup || []).length}  外壳=${encV.code === 0 ? 'PASS' : 'FAIL'}  ${ok ? '✓' : '✗'}`);
}

console.log('='.repeat(80));
const pass = results.filter((r) => r.ok).length;
console.log(`全部通过: ${pass} / ${DESIGNS.length}`);

const holesTotal = results.reduce((a, r) => a + (r.holes || 0), 0);
console.log(`安装孔总数: ${holesTotal}（15 块板；每块 0~4 个 M3 孔，按禁布判定保留）`);

if (bad) {
  console.error(`\n✗ ${bad} 个板型不合格`);
  for (const r of results.filter((x) => !x.ok)) console.error('    ' + r.name + ' ' + JSON.stringify(r));
  process.exit(1);
}
console.log('\nAPPLY-ALL=PASS');
process.exit(0);
