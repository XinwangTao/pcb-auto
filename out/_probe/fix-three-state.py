"""修 slot-orientation 的两处：
① timeout 写成字符串（execFileSync 会抛错）
② `catch { return null }` 把「读失败」和「没有钻孔文件」混成一个 null
   —— 这正是 AGENTS.md 禁止的「catch {} 退回空集合」形状：
   读失败被我写成了「这个产物没有钻孔文件」，于是 12 个产物全部计入
   「无钻孔文件」，闸门报「什么都没核到」时看不出真因。

改成区分三种结果：'no-file'（确实没有该文件）/ 'ok'（读到了）/ 'error'（读失败，
必须让闸门报红或退 2，不能静默当成没有）。
"""
import io

p = 'test/slot-orientation.mjs'
s = io.open(p, encoding='utf-8').read()

# ① timeout 字符串
s = s.replace("{ encoding: 'utf8', timeout: '120000' }", "{ encoding: 'utf8', timeout: 120000 }")

# ② drillSlots：返回 {status, slots}
OLD_START = "/** 从 Gerber.zip 的 Drill_PTH_Through.DRL 读 G85 槽（mil 包围盒 + 朝向）。 */"
OLD_END = "const dirs = readdirSync(OUT).filter((d) => {"
i = s.index(OLD_START)
j = s.index(OLD_END)

NEW = '''/**
 * 从 Gerber.zip 的 Drill_PTH_Through.DRL 读 G85 槽（mil 包围盒 + 朝向）。
 *
 * 返回 `{ status, slots }`，status 必须是三态之一：
 *   'ok'      —— 读到了（slots 可能为空数组，那是「文件在但没有 G85 槽」）
 *   'no-file' —— 产物里确实没有 Drill_PTH_Through.DRL
 *   'error'   —— 读失败（python 挂了 / zip 损坏 / 超时）
 *
 * **不能把 'error' 归成 'no-file'。** 第一版就是 `catch { return null }`，
 * 结果 12 个产物全被算成「无钻孔文件」，闸门打印「一条可对照的槽都没有」
 * 而真因是 execFileSync 的 timeout 被写成了字符串 '120000' ——
 * 一个必抛的参数错，被我自己的 catch 吞成了「数据不存在」。
 * 这是 AGENTS.md 明确禁止的「catch {} 退回空集合」形状。
 */
function drillSlots(zip) {
  let names;
  try {
    names = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
for n in z.namelist(): print(n)
`], { encoding: 'utf8', timeout: 120000 }).split(/\\r?\\n/).map((x) => x.trim()).filter(Boolean);
  } catch (e) {
    return { status: 'error', slots: [], why: '列 zip 内容失败: ' + String(e && e.message).split('\\n')[0].slice(0, 100) };
  }
  if (!names.includes('Drill_PTH_Through.DRL')) return { status: 'no-file', slots: [] };

  let drill;
  try {
    drill = execFileSync(PY, ['-c', `
import zipfile
z = zipfile.ZipFile(${JSON.stringify(zip)})
print(z.read('Drill_PTH_Through.DRL').decode('utf-8','replace'))
`], { encoding: 'utf8', timeout: 120000, maxBuffer: 20 * 1024 * 1024 })
      .replace(/\\r\\n/g, '\\n').replace(/\\r/g, '\\n');
  } catch (e) {
    return { status: 'error', slots: [], why: '读钻孔文件失败: ' + String(e && e.message).split('\\n')[0].slice(0, 100) };
  }

  const tools = new Map();
  for (const m of drill.matchAll(/^T(\\d+)C([\\d.]+)/gm)) tools.set(m[1], Number(m[2]));
  const slots = [];
  let tool = null;
  for (const line of drill.split('\\n')) {
    const tl = line.match(/^T(\\d+)\\s*$/);
    if (tl) { tool = tl[1]; continue; }
    const g = line.match(/X(-?\\d+(?:\\.\\d+)?)Y(-?\\d+(?:\\.\\d+)?)G85X(-?\\d+(?:\\.\\d+)?)Y(-?\\d+(?:\\.\\d+)?)/);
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
}

'''

s = s[:i] + NEW + s[j:]

# ③ 采集处适配三态
OLD_COL = """  rows.push({ dir: d, name, used, drill: existsSync(join(OUT, d, 'Gerber.zip'))
    ? drillSlots(join(OUT, d, 'Gerber.zip')) : null });"""
NEW_COL = """  const zip = join(OUT, d, 'Gerber.zip');
  const geo = existsSync(zip) ? drillSlots(zip) : { status: 'no-file', slots: [] };
  rows.push({ dir: d, name, used, geo });"""
assert s.count(OLD_COL) == 1, '采集锚点不唯一'
s = s.replace(OLD_COL, NEW_COL)

# ④ 统计段适配
OLD_STAT = """let comparable = 0, agree = 0, mismatched = 0, noDrill = 0, noMatch = 0;
const agreeList = [];
const mismatchList = [];

for (const r of rows) {
  if (!r.drill || !r.drill.length) { noDrill++; continue; }
  for (const u of r.used) {"""
NEW_STAT = """let comparable = 0, agree = 0, mismatched = 0, noDrill = 0, noMatch = 0, readErr = 0;
const agreeList = [];
const mismatchList = [];
const readErrList = [];

for (const r of rows) {
  if (r.geo.status === 'error') { readErr++; readErrList.push({ dir: r.dir, why: r.geo.why }); continue; }
  if (r.geo.status === 'no-file' || !r.geo.slots.length) { noDrill++; continue; }
  if (!r.drill) r.drill = r.geo.slots;
  for (const u of r.used) {"""
assert s.count(OLD_STAT) == 1, '统计锚点不唯一'
s = s.replace(OLD_STAT, NEW_STAT)

# ⑤ 输出补 readErr
s = s.replace(
    "console.log(`    未对照：无钻孔文件 ${noDrill} 个产物、中心匹配失败 ${noMatch} 条`);",
    "console.log(`    未对照：无钻孔文件 ${noDrill} 个产物、中心匹配失败 ${noMatch} 条`);\n"
    "if (readErr) {\n"
    "  console.log(`  ${C.red}读取失败 ${readErr} 个产物${C.reset}（不是「没有钻孔文件」，是真读不出来）：`);\n"
    "  for (const x of readErrList.slice(0, 6)) console.log(`    ${x.dir.slice(0, 46).padEnd(48)} ${x.why}`);\n"
    "}")

# ⑥ 读失败必须让闸门红（不能当成「没核到」就完事）
s = s.replace(
    "// ── 判据 ───────────────────────────────────────────────────────────",
    "// ── 判据 ───────────────────────────────────────────────────────────\n"
    "// ⓪ 读失败不许静默 —— 「读不出来」与「数据不存在」是两件事\n"
    "check('⓪ 没有产物读失败（读不出来 ≠ 数据不存在）', readErr === 0,\n"
    "  readErr === 0 ? '' : `${readErr} 个产物读取失败：${readErrList.slice(0, 2).map((x) => x.dir).join(', ')}`);\n")

io.open(p, 'w', encoding='utf-8').write(s)
print('  已修：三态返回 + timeout 数字 + 读失败要报红')
