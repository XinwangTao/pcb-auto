"""修 coppervoids-built：owner 判据必须比对**当前设计声明**，不能只看产物自洽。

## 缺口（注入② 暴露的，是真的闸门缺陷）

原判据③：
```js
if (it.owner && it.ownerCheck && it.ownerCheck !== 'inside') { ownerBad++; ... }
```
`it` 来自**产物遥测**。所以它只验证「产物自己说自己 owner 在内部」——
如果设计声明的 owner 改成了 U99，而产物遥测里还是 U4/inside，闸门**照样绿**。

这正是本仓库反复记的形状：**用旧证据验证新输入**。

## 修法

判据③ 改成两条：
  ③a 产物遥测里 `ownerCheck` 必须是 `inside`（产物自洽）
  ③b **设计当前声明的 owner** 必须与产物遥测记录的 owner 一致
      —— 不一致说明设计改了但没重建，产物不能代表当前设计

③b 让「改了设计没重建」这件事变红，而不是让它静默通过。
"""
import io

P = 'test/coppervoids-built.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """    // ③ owner 校验
    if (it.owner && it.ownerCheck && it.ownerCheck !== 'inside') {
      ownerBad++;
      badDetail.push(`${r.name} #${it.i}: owner ${it.owner} ownerCheck=${it.ownerCheck}`);
    }"""

NEW = """    // ③a owner 校验（产物自洽）
    if (it.owner && it.ownerCheck && it.ownerCheck !== 'inside') {
      ownerBad++;
      badDetail.push(`${r.name} #${it.i}: owner ${it.owner} ownerCheck=${it.ownerCheck}`);
    }
    // ③b 设计当前声明的 owner 必须与产物遥测记录的一致。
    //
    // 为什么必须单列：`it` 来自**产物遥测**，所以 ③a 只能验证「产物自己说
    // owner 在内部」。如果设计里的 owner 改成 U99 而产物没重建，③a 照样绿
    // —— 用旧证据验证新输入。反向证明的注入② 就是这么暴露这条缺口的。
    const declV = declVoids[it.i];
    const declOwner = declV && declV.owner != null ? String(declV.owner) : null;
    const artOwner = it.owner != null ? String(it.owner) : null;
    if (declOwner !== artOwner) {
      ownerBad++;
      badDetail.push(`${r.name} #${it.i}: 设计声明 owner=${declOwner || '(无)'}`
        + ` 但产物记录 owner=${artOwner || '(无)'} —— 设计改了没重建？`);
    }"""
assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 判据③ 的名称与说明也要更新
OLD2 = """check('③ 声明了 owner 的，盒子必须在 owner 占位内',
  ownerBad === 0,
  ownerBad === 0 ? '全部 inside' : `${ownerBad} 条不在 owner 内`);"""
NEW2 = """check('③ 声明了 owner 的，盒子必须在 owner 占位内，且设计声明与产物一致',
  ownerBad === 0,
  ownerBad === 0 ? '全部 inside 且声明一致' : badDetail.filter((x) => /owner/i.test(x)).slice(0, 3).join(' | '));"""
assert s.count(OLD2) == 1, '锚点2 不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已加判据③b：设计声明的 owner 必须与产物遥测一致')
