"""把 blocked-artifact-staleness 的判据从「归属我的修复」改成「检测近期回归」。

## 问题

第一版用「最早修复提交的时间」作分界线，然后判据②说
「修复后产物 30 个，0 阻断」——**这个说法暗含因果**：好像那 30 个可下单是我的修复带来的。
但实测：那 30 个里绝大多数是**别的会话在我提交之前**构建的（时间 12:00–16:5x UTC，
我的提交是 17:05 UTC）。

一个正确但不该有的因果暗示，和错误归因是同一类问题（本 session 第六次）。

## 改成「单调性」判据（不自称因果）

真正要防的是：**近期构建回归了**。表现是「有阻断产物比某个可下单产物更新」。

判据：
  ① 每个阻断产物必须能取到生成时间（取不到 → 没法判断方向）
  ② **max(阻断产物的生成时间) < max(可下单产物的生成时间)**
     —— 否则说明有新的构建失败了 ⇒ 红
  ③ 阻断产物数如实打印，并标注「均早于当前最新的可下单产物」

这条判据不提「我的修复」，只描述可观测的时间顺序。
它同样能抓住「重建后反而坏了」这种情况（那会让阻断产物变成最新的）。
"""
import io

P = 'test/blocked-artifact-staleness.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 替换判据②③
OLD = """check('② 修复后产生的产物里没有阻断（当前真问题数为 0）',
  genuine.length === 0,
  genuine.length === 0
    ? `修复后产物 ${rows.length - stale.length} 个，0 阻断`
    : `${genuine.length} 个修复后产物仍阻断：${genuine.slice(0, 3).map((x) => x.d).join(', ')}`);

check('③ 阻断产物全部是修复前的旧账（含取不到时间的除外）',
  stale.length === blocked.length - noTime.length,
  `${stale.length} 陈旧 / ${blocked.length} 阻断`);"""

NEW = """// ② 单调性：最新的阻断产物必须早于最新的可下单产物。
//    这条**不自称因果** —— 它只描述可观测的时间顺序。
//    若某次重建反而坏掉，阻断产物就会变成最新的，这里立刻红。
const newestOk = orderable.reduce((a, x) => (x.genAt && x.genAt > a ? x.genAt : a), 0);
const newestBad = blocked.reduce((a, x) => (x.genAt && x.genAt > a ? x.genAt : a), 0);
check('② 最新的阻断产物早于最新的可下单产物（无近期回归）',
  blocked.length === 0 || (newestOk > 0 && newestBad < newestOk),
  blocked.length === 0
    ? '没有阻断产物'
    : `最新阻断 ${new Date(newestBad).toISOString().slice(0, 19)}`
      + ` < 最新可下单 ${new Date(newestOk).toISOString().slice(0, 19)}`);

// ③ 时间线完整：能区分先后
check('③ 阻断产物与可下单产物都能取到生成时间（否则判不了先后）',
  noTime.length === 0 && (orderable.length === 0 || orderable.every((x) => x.genAt !== null)),
  `阻断缺时间 ${noTime.length} 个；可下单缺时间 ${orderable.filter((x) => x.genAt === null).length} 个`);"""
assert s.count(OLD) == 1, '判据锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# ② 分类输出改成「陈旧性」而非「修复前后」的因果表述
OLD2 = """console.log(`  修复前产生的阻断产物（旧账，不是当前问题）: ${stale.length}`);
console.log(`  修复后产生的阻断产物（★当前真问题）      : ${genuine.length}`);
console.log(`  阻断产物里取不到生成时间                  : ${noTime.length}`);"""
NEW2 = """console.log(`  早于分界线的阻断产物（旧账，不是当前问题）: ${stale.length}`);
console.log(`  晚于分界线的阻断产物（★需逐条看）        : ${genuine.length}`);
console.log(`  阻断产物里取不到生成时间                  : ${noTime.length}`);"""
assert s.count(OLD2) == 1, '分类锚点不唯一'
s = s.replace(OLD2, NEW2)

# ③ 结论行
OLD3 = """console.log(`BLOCKED-STALENESS=PASS  ${blocked.length} 个阻断产物全部早于修复`
  + `（${new Date(boundary).toISOString()}）；修复后产物 0 阻断`
  + `；可下单 ${orderable.length}/${rows.length}`);"""
NEW3 = """console.log(`BLOCKED-STALENESS=PASS  ${blocked.length} 个阻断产物均早于最新的可下单产物`
  + `（最新阻断 ${blocked.length ? new Date(newestBad).toISOString().slice(0, 19) : '-'}`
  + ` < 最新可下单 ${new Date(newestOk).toISOString().slice(0, 19)}）；`
  + `可下单 ${orderable.length}/${rows.length}`);"""
assert s.count(OLD3) == 1, '结论锚点不唯一'
s = s.replace(OLD3, NEW3)

# ④ 头部：改成单调性表述，并写明「不声称因果」
s = s.replace(
    " *   ② **修复后阻断的产物数必须为 0**，否则红（那才是当前真问题）\n"
    " *   ③ 修复前阻断的产物数如实打印，并明确标注「不是当前问题」",
    " *   ② 最新的阻断产物必须**早于**最新的可下单产物（否则说明近期回归）\n"
    " *   ③ 时间线必须完整（判不了先后 → exit 2）\n"
    " *\n"
    " * ⚠ 本闸门**不声称因果**：它不说「那些可下单产物是因为某个修复才好起来的」，\n"
    " *   只说「阻断的更旧、可下单的更新」这个可观测顺序。\n"
    " *   第一版把它写成「修复后产物 0 阻断」，暗含「我的修复带来的」——\n"
    " *   而实测那 30 个里绝大多数是**别的会话**在我提交之前构建的。")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成单调性判据（不自称因果）')
