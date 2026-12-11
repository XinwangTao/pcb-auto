"""修 void-blocked-router 的计数口径：pairsWithControl 数的是「构建」不是「设计」。

## 问题

代码里：
```js
for (const w of withBox) {
  const peers = noBox.filter((r) => r.W === w.W && r.H === w.H);
  ...
  if (observed) pairsWithControl++;
}
```
它按**每个有盒构建**循环，所以 `pairsWithControl` 是「有对照支撑的构建数」，
而打印时写成「N 个设计有对照」—— 口径错了。

实测输出 `54 个设计有对照`，但语料里只有 6 个设计声明了 _copperVoids。
**这个数字读起来明显不对，正是口径错的表现。**

## 修法

分两个计数：
  · `groupsWithControl` —— 按 (设计, 板框) 分组数（这才是「几个可比的对照块」）
  · `runsWithControl`   —— 有盒构建里有多少次属于有对照的分组（分母意义）

打印时两个都给，并写清各自含义。
"""
import io

P = 'test/void-blocked-router.mjs'
s = io.open(P, encoding='utf-8').read()

# 计数变量改名并分开
s = s.replace(
    "let pairsWithControl = 0;\nlet pairsWithoutControl = 0;",
    "let groupsWithControl = 0;      // (设计, 板框) 分组数 —— 「几个可比的对照块」\n"
    "let groupsWithoutControl = 0;   // 有盒但没有同板框无盒peer的分组\n"
    "let runsWithControl = 0;        // 有盒构建中，属于有对照分组的那几次\n"
    "let totalWithBoxRuns = 0;")

s = s.replace(
    """  for (const w of withBox) {
    const peers = noBox.filter((r) => r.W === w.W && r.H === w.H);
    if (!peers.length) continue;
    const observed = peers.some((r) => r.hits.some((h) => hitBox(h, w.boxes)));
    if (observed) pairsWithControl++;
    else pairsWithoutControl++;
  }""",
    """  totalWithBoxRuns += withBox.length;
  // 按 (板框) 分组算，不是按构建算 —— 否则「几组对照」会被误报成「几个设计」
  const sizes = new Set(withBox.map((r) => `${r.W}x${r.H}`));
  for (const size of sizes) {
    const wbSize = withBox.filter((r) => `${r.W}x${r.H}` === size);
    const nbSize = noBox.filter((r) => `${r.W}x${r.H}` === size);
    if (!nbSize.length) { groupsWithoutControl++; continue; }
    const observed = nbSize.some((r) => r.hits.some((h) => hitBox(h, wbSize[0].boxes)));
    if (observed) {
      groupsWithControl++;
      runsWithControl += wbSize.length;
    } else {
      groupsWithoutControl++;
    }
  }""")

# 打印文案
s = s.replace(
    """check('② 存在「无盒」对照，且对照里确实观察到撞上',
  pairsWithControl > 0,
  pairsWithControl > 0
    ? `${pairsWithControl} 个设计有对照且观察到撞上`
    : `${C.yellow}没有对照样本 —— 判据① 目前只是一个「没观察到」${C.reset}`);

if (pairsWithoutControl > 0) {
  console.log(`  ${C.yellow}⚠${C.reset}   ${pairsWithoutControl} 个设计有无盒构建但没观察到撞上 `
    + `—— 那些设计上判据① 没有对照支撑`);
}""",
    """check('② 存在同板框的「无盒」对照，且对照里确实观察到布线器撞上',
  groupsWithControl > 0,
  groupsWithControl > 0
    ? `${groupsWithControl} 个（设计 × 板框）对照块成立，覆盖 ${runsWithControl}/${totalWithBoxRuns} 次有盒构建`
    : `${C.yellow}没有对照样本 —— 判据① 目前只是一个「没观察到」${C.reset}`);

if (groupsWithoutControl > 0) {
  console.log(`  ${C.yellow}⚠${C.reset}   ${groupsWithoutControl} 个（设计 × 板框）分组有盒但无同板框无盒对照 `
    + `—— 那些分组上判据① 没有对照支撑`);
}""")

# 总结行
s = s.replace(
    """console.log(`VOID-BLOCKED-ROUTER=PASS  有盒构建 0 次撞上`
  + `（${pairsWithControl} 个设计有「无盒时撞上」的对照）`);""",
    """console.log(`VOID-BLOCKED-ROUTER=PASS  有盒构建 0 次撞上`
  + `（${groupsWithControl} 个（设计 × 板框）对照块成立，`
  + `覆盖 ${runsWithControl}/${totalWithBoxRuns} 次有盒构建）`);""")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修计数口径：分组数 / 构建数 分开')
