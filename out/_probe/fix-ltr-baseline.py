r"""把 leaf-type-regression 升级成「声明式基线」闸门。

## 缺陷（本轮实测暴露）

原闸门注册时不带 `--type`，于是它**只报告、不判定**任何具体类型。
结果：目标点名的「头号阻断」`Slot Region to Track` 在当前代码下**仍然复现 2 条**
（Mic_V4-20261208-094323），而注册的闸门照样 PASS。

**一个只打印数字、不设判据的闸门，等于没有闸门。**

## 修法：声明式基线（仓库已有模式，参 docs/*-BASELINE.json）

读 `docs/LEAF-TYPES-BASELINE.json`：

| 分类 | 语义 | 违反时 |
|---|---|---|
| `mustBeZero` | 当前代码下必须为 0 的类型 | **红**（真回归） |
| `knownOpen` | 已知未修，必须带 `why` + `trackedIn` | 只报告，不判红 |

三条防退化的守卫：

1. **`mustBeZero` 不许为空** —— 否则闸门是空的（空集 + 通过 = 判据失效）
2. **两类的并集必须覆盖新语料里出现的所有类型**
   —— 出现未分类类型 ⇒ 红（不许「没列进去就当没看见」）
3. **先打印清单再验证** —— 读的人必须看见「哪些是已知未修」

## 为什么 knownOpen 不判红

目标第一条**确认未关闭**是事实。判红会让 `npm test` 永久红，
而仓库规矩明确：「一个一半文件都红的闸门，只会教人忽略它」。

但 knownOpen 也不能变成万能挡箭牌 —— 所以它**必须带 `why` 与 `trackedIn`**，
且闸门每次运行都把它们打印出来。**承认未修，但要求它被记账。**

## 为什么这比「宣布修好」诚实

§9.33 曾经只能报「新语料 0 条，但证据弱」。
现在有了第二个新语料产物，实测证明它**仍然复现**。
这正是「证据弱」这个警告存在的价值 —— 它阻止了我上一轮把「未复现」当成「已修复」。
"""
import hashlib
import io

P = 'test/leaf-type-regression.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# ── A. 读基线 ──
OLD_A = """// 新语料产物数低于这个值 ⇒ 证据弱，不许读成「已修复」
const MIN_NEW_DIRS = 3;"""
NEW_A = """// 新语料产物数低于这个值 ⇒ 证据弱，不许读成「已修复」
const MIN_NEW_DIRS = 3;

// 声明式基线：哪些类型必须为 0、哪些已知未修。
// 没有它，本闸门只打印数字不设判据 —— 那是没有闸门。
const BASELINE = join(ROOT, 'docs', 'LEAF-TYPES-BASELINE.json');"""
assert s.count(OLD_A) == 1, 'A %d' % s.count(OLD_A)
s = s.replace(OLD_A, NEW_A)

# ── B. 在 ④ 之后加基线判定 ──
OLD_B = """console.log('');
console.log('  为什么这条闸门重要：');
console.log('    单次构建只告诉你「这块板还有几条叶子」，不能回答');
console.log('    「**这个叶子类型在当前代码下还产生吗**」。');
console.log('    而没有新旧分界，历史产物会永远冒充当前状态。');
console.log('');"""

NEW_B = """// ── ⑤ 声明式基线：mustBeZero / knownOpen ────────────────────────────
console.log('');
if (!existsSync(BASELINE)) {
  console.error('环境问题：缺 docs/LEAF-TYPES-BASELINE.json —— 没有基线就没法判定，不是通过');
  process.exit(2);
}
let BL;
try {
  BL = JSON.parse(readFileSync(BASELINE, 'utf8'));
} catch (e) {
  console.error('环境问题：基线解析失败: ' + e.message);
  process.exit(2);
}
const mustZero = Array.isArray(BL.mustBeZero) ? BL.mustBeZero : [];
const knownOpen = Array.isArray(BL.knownOpen) ? BL.knownOpen : [];

// 守卫①：mustBeZero 不许为空
check('⑤a 基线里 mustBeZero 不许为空（否则本闸门是空集 + 通过）',
  mustZero.length > 0,
  `${mustZero.length} 个类型必须在当前代码下为 0`);

// 守卫②：knownOpen 每一项必须带 why 与 trackedIn（不许当万能挡箭牌）
const badEntries = knownOpen.filter((x) => !x || !x.type || !x.why || !x.trackedIn);
check('⑤b knownOpen 的每一项都必须带 why 与 trackedIn（承认未修，但要记账）',
  badEntries.length === 0,
  badEntries.length === 0
    ? `${knownOpen.length} 个已知未修类型全部有出处`
    : `${badEntries.length} 项缺 why/trackedIn`);

// 先打印清单，再验证（读的人必须先看见「哪些是已知未修」）
console.log('');
console.log(`  ⑤ 基线清单（docs/LEAF-TYPES-BASELINE.json，${BL._asOf || '无 as-of'}）`);
console.log(`     必须在当前代码下为 0（${mustZero.length} 个）:`);
for (const x of mustZero) console.log(`       - ${x.type}`);
console.log(`     已知未修（${knownOpen.length} 个）:`);
const newTypeSet = typeNew;
for (const x of knownOpen) {
  const n = newTypeSet.get(x.type) || 0;
  const tag = n > 0 ? `${C.red}新语料 ${n} 条${C.reset}` : `${C.green}新语料 0 条${C.reset}`;
  console.log(`       - ${x.type}  ${tag}`);
  console.log(`         why: ${String(x.why).slice(0, 100)}`);
  console.log(`         出处: ${x.trackedIn}`);
}

// 守卫③：mustBeZero 里任一类型在新语料出现 ⇒ 红
const violated = mustZero.filter((x) => (typeNew.get(x.type) || 0) > 0);
check('⑤c mustBeZero 里的类型在当前代码下必须为 0',
  violated.length === 0,
  violated.length === 0
    ? `${mustZero.length} 个全部为 0`
    : `${violated.length} 个仍有叶子：${violated.map((x) => `${x.type}=${typeNew.get(x.type)}`).join(', ')}`);

// 守卫④：新语料里出现的所有类型必须被两类之一覆盖
const declared = new Set([...mustZero.map((x) => x.type), ...knownOpen.map((x) => x.type)]);
const undeclared = [...typeNew.keys()].filter((k) => (typeNew.get(k) || 0) > 0 && !declared.has(k));
check('⑤d 新语料里出现的所有类型必须已被基线分类（不许「没列进去就当没看见」）',
  undeclared.length === 0,
  undeclared.length === 0
    ? `${typeNew.size} 个新语料类型全部已分类`
    : `未分类 ${undeclared.length} 个：${undeclared.join(', ')}`);

console.log('');
console.log('  为什么这条闸门重要：');
console.log('    单次构建只告诉你「这块板还有几条叶子」，不能回答');
console.log('    「**这个叶子类型在当前代码下还产生吗**」。');
console.log('    而没有新旧分界，历史产物会永远冒充当前状态。');
console.log('    没有声明式基线，本闸门只打印数字不设判据 —— 那等于没有闸门。');
console.log('');"""

assert s.count(OLD_B) == 1, 'B %d' % s.count(OLD_B)
s = s.replace(OLD_B, NEW_B)

# ── C. 摘要行带出 must-0 / known-open 计数 ──
OLD_C = """console.log(`LEAF-TYPE-REGRESSION=PASS  ${dirs} 个产物 / ${tot} 条叶子；`"""
NEW_C = """const knownOpenHot = knownOpen.filter((x) => (typeNew.get(x.type) || 0) > 0);
console.log(`LEAF-TYPE-REGRESSION=PASS  ${dirs} 个产物 / ${tot} 条叶子；`
  + `mustBeZero ${mustZero.length} 个全为 0；`
  + `已知未修 ${knownOpenHot.length} 个仍在复现（${knownOpenHot.map((x) => x.type.replace(/^Clearance Error \\| /, '')).join(', ') || '无'}）；`"""
assert s.count(OLD_C) == 1, 'C %d' % s.count(OLD_C)
s = s.replace(OLD_C, NEW_C)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 已接声明式基线 + 四条守卫')
