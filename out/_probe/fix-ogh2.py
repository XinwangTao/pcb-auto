"""修判据③b：「改动后 0 条 obsSrc」不是「0 条违规」，是**没有样本**。

## 问题

```
ok  ③b 改动后的产物里不许再有废弃标签 contour
    改动后产物 0 条 obsSrc，0 条废弃标签
```

`0 条 obsSrc` ⇒ 这条判据**一条都没检查**，却打印成绿色的 `ok`。
这是本仓库反复记的「空集合 + 通过」形状：
`dirs: 0` 不是「全部通过」，是「没有样本」。

## 修法

- `postFix.length === 0` ⇒ 打 `⚠ 无样本`，并**明确写出这条判据当前不构成证据**
- 有样本时才是真判据
- 总结行里区分两种情况
"""
import io

P = 'test/obstacle-geometry-honesty.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """check(`③b 改动后（> ${SRC_FIX_AT}）的产物里不许再有废弃标签 ${[...DEPRECATED_SET].join('/')}`,
  deprecatedHits.length === 0,
  deprecatedHits.length === 0
    ? `改动后产物 ${postFix.length} 条 obsSrc，0 条废弃标签`
    : `${deprecatedHits.length} 条：${deprecatedHits.slice(0, 3).map((h) => `${h.dir.slice(-18)}(${h.genAt})`).join(' | ')}`);"""

NEW = """// ★ `0 条违规` 和 `0 条样本` 必须分开说。
//   实测跑第一版时 postFix.length 就是 0（还没有改动后的产物），
//   而代码把它打印成绿色的 `ok 0 条废弃标签` —— 那是「一条都没检查」，
//   正是本仓库反复记的「空集合 + 通过」。dirs:0 不是全部通过，是没有样本。
if (postFix.length === 0) {
  console.log(`  ${C.yellow}⚠${C.reset}   ③b 改动后（> ${SRC_FIX_AT}）的产物不许有废弃标签`
    + `  ${C.yellow}—— 无样本：还没有晚于修复点的产物，这条判据当前不构成证据${C.reset}`);
} else {
  check(`③b 改动后（> ${SRC_FIX_AT}）的产物里不许再有废弃标签 ${[...DEPRECATED_SET].join('/')}`,
    deprecatedHits.length === 0,
    deprecatedHits.length === 0
      ? `改动后产物 ${postFix.length} 条 obsSrc，0 条废弃标签`
      : `${deprecatedHits.length} 条：${deprecatedHits.slice(0, 3).map((h) => `${h.dir.slice(-18)}(${h.genAt})`).join(' | ')}`);
}"""
assert s.count(OLD) == 1, '锚点1 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 总结行区分「有样本」与「无样本」
OLD2 = """console.log(`OBSTACLE-GEOMETRY-HONESTY=PASS  6 条几何路径全部有诚实 src；`
  + `历史 ${withSrc} 条 obsSrc 落在闭集内（伪几何 ${pseudo} 条 = 改前产物）`);"""
NEW2 = """console.log(`OBSTACLE-GEOMETRY-HONESTY=PASS  6 条几何路径全部有诚实 src；`
  + `历史 ${withSrc} 条 obsSrc 落在闭集内（伪几何 ${pseudo} 条 = 改前产物）`
  + (postFix.length === 0
    ? `；${C.yellow}③b 无样本（改动后尚无产物）${C.reset}`
    : `；改动后 ${postFix.length} 条 obsSrc 无废弃标签`));"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修：无样本单独报，不冒充 0 违规')
