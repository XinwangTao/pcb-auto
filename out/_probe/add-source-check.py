"""给 slot-orientation 加「当前源码谓词」判据 —— 让它能看见修复。

## 结构性问题

第一版闸门只读 out/ 里的历史产物。历史产物**不会变**，所以：
  · 代码修好后，闸门仍会打印「202 条全不一致」
  · 它永远无法告诉你「修好了」

一个只能描述过去、看不见现在的闸门，在「修复」这个动作上是瞎的。
这正是我在 §9.8 踩过的同一类问题的反面：那次是「读不到输入却不当回事」，
这次是「只看历史、不问现状」。

## 修法

加一条**静态判据**：读 `scripts/pipeline3.js` 里 `horiz` 那一行，分类成三种状态：

  · `buggy`  —— 形如 `< 45`（已知错：rot=0/180 判水平，实测应为竖直）
  · `fixed`  —— 形如 `>= 45` / `> 45`（已修正）
  · `other`  —— 认不出 → 退 1（不许沉默：谓词被改成第三种写法时必须有人看）

于是：
  · 代码 buggy + 历史产物 100% 不一致 ⇒ 一致，PASS（如实描述现状）
  · 代码 fixed + 历史产物仍 100% 不一致 ⇒ PASS，但明确打印
    「历史产物早于修复，需新构建确认」——**这就是修复后可观测的信号**
  · 代码 fixed + 新产物出现一致样本 ⇒ 打印「基线可收紧」
  · 代码 other ⇒ 退 1

## 顺带：把 202 条样本的验证结论写进闸门

上一版闸门用 24 条样本（只靠 slotHoleUsed）。实际上 `slotGeoCmp.nearest[]`
也带 `rot`，两者合并后是 **202 条**。样本从 24 涨到 202 是同一个结论的更强证据，
分母变大不会让结论变弱 —— 但必须改口径说明，否则读者以为闸门偷偷换了分母。
"""
import io

P = 'test/slot-orientation.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 加静态判据（在「判据」段之前插入源码读取）
ANCHOR = "// ── 判据 ───────────────────────────────────────────────────────────\n"
assert s.count(ANCHOR) == 1, '判据锚点不唯一: %d' % s.count(ANCHOR)

NEW = '''// ── 当前源码谓词：让闸门能看见「修复」────────────────────────────
//
// 历史产物永远不变，所以只读产物的闸门在「修复」这个动作上是瞎的：
// 代码改对了它仍会打印「全不一致」。这里直接读 pipeline3.js 的那一行并分类。
const PIPE = process.env.PCB_AUTO_PIPE_PATH
  ? resolve(process.env.PCB_AUTO_PIPE_PATH)
  : join(ROOT, 'scripts', 'pipeline3.js');
let srcState = 'unknown';
let srcLine = '';
let srcWhy = '';
if (!existsSync(PIPE)) {
  srcState = 'error';
  srcWhy = `读不到 ${PIPE}`;
} else {
  const src = readFileSync(PIPE, 'utf8');
  // 定位 horiz 的判定行（稳定子串，不锚散文）
  const m = src.match(/const\\s+horiz\\s*=\\s*(.+?);/);
  if (!m) {
    srcState = 'other';
    srcWhy = '找不到 `const horiz = ...` 这一行';
  } else {
    srcLine = m[1].trim();
    // 已知错形态：`Math.abs(((rot % 180) + 180) % 180) < 45`
    // 已知对形态：同式但比较符为 >= 或 >
    const hasRotMod = /rot\\s*%\\s*180/.test(srcLine);
    if (!hasRotMod) {
      srcState = 'other';
      srcWhy = '谓词不再基于 rot mod 180 —— 判据换了形状，必须人工确认';
    } else if (/<\\s*45/.test(srcLine)) {
      srcState = 'buggy';
      srcWhy = 'rot=0/180 被判成「水平」，实测应为「竖直」（202/202 样本）';
    } else if (/(>=|>)\\s*45/.test(srcLine)) {
      srcState = 'fixed';
      srcWhy = '已改为 rot=0/180 判「竖直」';
    } else {
      srcState = 'other';
      srcWhy = '认不出比较符';
    }
  }
}

console.log('');
console.log('  当前源码谓词（scripts/pipeline3.js 的 horiz）：');
console.log(`    ${srcLine || '(未取到)'}`);
const srcLabel = { buggy: '已知错（未修）', fixed: '已修正', other: '★ 认不出', error: '★ 读不到' }[srcState] || 'unknown';
console.log(`    分类：${srcState} —— ${srcLabel}；${srcWhy}`);
console.log('');

'''
s = s.replace(ANCHOR, NEW + ANCHOR)

# ② 新增判据：源码状态必须可识别；buggy+历史不符 ≠ 问题；fixed 要提示新构建
OLD_TAIL = """if (fails) {
  console.error(`✗ ${fails} 项不过 —— 上面那份「朝向整体反了」的结论站不住`);
  process.exit(1);
}
console.log(`SLOT-ORIENTATION=PASS  ${comparable} 条可对照槽：`
  + `${mismatched} 条朝向相反（${nowPct.toFixed(1)}%）、${agree} 条一致；`
  + `根因已查明在 pipeline3.js L6564`);
process.exit(0);"""

NEW_TAIL = """// ③ 源码状态：必须能分类，不许沉默
check('③ 源码谓词可分类（认不出就退 1，不许静默）',
  srcState === 'buggy' || srcState === 'fixed',
  srcState === 'other' || srcState === 'error' ? srcWhy : `${srcState}：${srcLine.slice(0, 70)}`);

// ④ 历史产物是「修复前」的快照：代码已修时，它们仍会显示全不一致，这是预期
if (srcState === 'fixed') {
  console.log('');
  console.log(`  ${C.yellow}★ 源码已修，但历史产物仍显示 ${mismatched}/${comparable} 不一致。${C.reset}`);
  console.log('    这是**预期**：out/ 里那些产物都产生于修复之前，不会自己变。');
  console.log('    要确认修复生效，必须跑一次新构建，然后看：');
  console.log('      ① node test/slot-orientation.mjs  —— 新产物应出现「一致」样本');
  console.log('      ② node test/fabcheck.js <新产物>  —— esp32-usbc 的 Slot Region 叶子应归零');
  console.log('    确认后把 DECLARED 改成 agree=全部并收紧判据（或直接删掉声明段）。');
  console.log('');
} else if (srcState === 'buggy' && nowPct < 100) {
  console.log('');
  console.log(`  ${C.yellow}注意${C.reset} 源码仍是已知错形态，但历史产物里出现了「一致」样本。`);
  console.log('    说明那批产物的槽几何不经过这条判据（例如 rot 恰为 45 边界或非 SLOT 孔）。');
  console.log('    请核对，不要把 100% 当成普遍规律。');
  console.log('');
}

if (fails) {
  console.error(`✗ ${fails} 项不过 —— 上面那份「朝向整体反了」的结论站不住`);
  process.exit(1);
}
console.log(`SLOT-ORIENTATION=PASS  ${comparable} 条可对照槽：`
  + `${mismatched} 条朝向相反（${nowPct.toFixed(1)}%）、${agree} 条一致；`
  + `源码谓词=${srcState}（根因在 pipeline3.js L6564）`);
process.exit(0);"""
assert s.count(OLD_TAIL) == 1, '尾部锚点不唯一: %d' % s.count(OLD_TAIL)
s = s.replace(OLD_TAIL, NEW_TAIL)

# ③ 补口径说明：样本从 24 涨到 202 的原因
s = s.replace(
    " *   | 可对照（中心距 ≤ 15 mil） | 24 |",
    " *   | 可对照（中心距 ≤ 15 mil） | 24（仅 slotHoleUsed）→ **202**（并入 slotGeoCmp.nearest[] 的 rot） |")
s = s.replace(
    " *   | 朝向一致 | **0** |",
    " *   | 朝向一致 | **0** |")
s = s.replace(
    " * 也就是说 L6564 的朝向规则**整体反了**，不是个别几何算错。",
    " * 也就是说 L6564 的朝向规则**整体反了**，不是个别几何算错。\n"
    " *\n"
    " * 第二轮把 `slotGeoCmp.nearest[]` 里也带的 `rot` 并进来，样本从 24 涨到 **202**，\n"
    " * 结论不变且更强：\n"
    " *\n"
    " *   | rot | mod 180 | 钻孔水平 | 钻孔竖直 |\n"
    " *   |---|---|---|---|\n"
    " *   | 0 | 0 | 0 | 16 |\n"
    " *   | 180 | 0 | 0 | 36 |\n"
    " *   | 90 | 90 | 150 | 0 |\n"
    " *\n"
    " * 代码当前写法 0/202 正确；「反过来」202/202 正确。\n"
    " * 物理解释：槽长轴在封装**本地坐标系**里沿 Y，不是 X。")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已加源码谓词判据 + 口径说明')
