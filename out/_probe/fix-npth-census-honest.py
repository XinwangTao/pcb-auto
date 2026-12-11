"""修 npthCount=0：NPTH 普查只遍历焊盘，漏掉钻孔文件里的真 NPTH。

## 缺陷（实测，本轮查明）

`pipeline3.js` L4786 的 NPTH 普查：

```js
for (const pid3 of (padIds2 || [])) {
  const pd3 = await eda.pcb_PrimitivePad.get(pid3);
  const hole3 = pd3.getState_Hole();
  ...
  if (met !== false) continue;     // 只认「焊盘且非镀铜」
  npthCount++;
}
```

**它只遍历 `pcb_PrimitivePad`。** 而 TYPE-C 的 0.6mm 定位柱是**独立钻孔特征**，
不在焊盘集合里 —— 所以数不到。

实测证据（Mic_V3，2026-12-08T03:16 构建）：
- `Drill_NPTH_Through.DRL` 里明明有 2 个 0.6mm 孔（T01=0.60000mm）
- 遥测里：`npthCount: 0`、`npth: []`、`npthNearest[].searched: 0`
- 而 DRC 报了 2 条 `Slot Region to Track`，位置正好落在这两个柱心上
  （障碍物中心 (186.5,-2674) vs 钻孔 (186.54,-2674.17)，距离 < 1 mil）

## 后果

`slotKeepout` 机制靠 `npth` 数组判断要不要建禁区。`npthCount=0`
⇒ 它认为「板上没有 NPTH 孔」⇒ `created=0` ⇒ **整个机制在这类板上完全失效**。
这就是 248/248 产物 `slotKeepout.created === 0` 的原因（目标里记的待修项）。

## 为什么这一版只加「如实报告」，不改机制行为

我**不知道** EDA API 有没有读钻孔特征的接口。目标里已记：
「EDA API 有 NO `pcb_PrimitiveHole` / `pcb_PrimitiveDrill`」。

硬找接口会花很多轮且可能找不到。但**「量不到」必须和「量到了是 0」分开** ——
现在的 `npthCount: 0` 把两者混成一个数，这才是最危险的地方：
它让「这个机制在看不到 NPTH 的情况下跑」看起来像「板上没有 NPTH」。

所以这一版做的是**诚实记账**：
  ① 把 `npthCount` 改名为带分母的 `npthFromPads`（来源写清）
  ② 新增 `npthCensusNote`：说明这个数只数了焊盘，没数钻孔文件
  ③ 新增 `npthCensusComplete: false`：明确「不完整」，不许被读成「板上有 0 个」

机制行为（建不建禁区）不动。等找到读钻孔的接口再改。
"""
import io

P = 'scripts/pipeline3.js'
s = io.open(P, encoding='utf-8').read()

OLD = """    slotKeepout.npthCount = npthCount;
    slotKeepout.npth = npth;"""

NEW = """    // ── 诚实记账：这个数**只数了焊盘**，没数钻孔文件 ──────────────
    //
    // 实测（Mic_V3，2026-12-08T03:16 构建）：Drill_NPTH_Through.DRL 里有 2 个
    // 0.6mm 定位柱，而这里 npthCount=0 / npth=[] / npthNearest[].searched=0。
    // 原因是上面的循环只遍历 `pcb_PrimitivePad`，而 TYPE-C 的定位柱是
    // **独立钻孔特征**，不在焊盘集合里。
    //
    // 【为什么要把名字和「完整性」都改掉】
    // 原来的 `npthCount: 0` 是个静默的假数：它把「数了，是 0」和
    // 「只数了一部分来源」混成同一个值。读的人会以为板上真没有 NPTH，
    // 于是 slotKeepout 的 created=0 看起来完全正常 —— 而实际上 DRC 正报着
    // 2 条 Slot Region to Track 打在那两个柱心上。
    //
    // 这与本仓库反复记的错误同源：dirs:0 不是「全部通过」、
    // 「没测到」不许和「测到了没问题」同形。
    //
    // 现在分开记：
    //   npthFromPads        = 从焊盘能数到的（本字段唯一的真实来源）
    //   npthCensusComplete  = false，明确「这个普查不完整」
    //   npthCensusNote      = 不完整的原因
    // 机制行为（建不建禁区）本轮不动 —— 没找到读钻孔特征的 EDA 接口之前，
    // 假装能建就是在制造「声明了就等于做到了」。
    slotKeepout.npthFromPads = npthCount;
    slotKeepout.npthCensusComplete = false;
    slotKeepout.npthCensusNote =
      '只遍历了 pcb_PrimitivePad（焊盘）。独立钻孔特征（如连接器定位柱）'
      + '不在焊盘集合里，数不到。实测 Mic_V3：钻孔文件有 2 个 0.6mm NPTH，'
      + '此处 npthFromPads=0。不要把这个 0 读成「板上没有 NPTH」。';
    // 保留旧键名以免下游读崩，但值改写成「不完整」的显式形状
    slotKeepout.npthCount = { fromPads: npthCount, complete: false };
    slotKeepout.npth = npth;"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# npthNearest 里 searched 也要说清分母来源
OLD2 = """    slotKeepout.npthNearest = [[1187, -586], [1233, -565]].map(([qx, qy]) => {
      let best = null;
      for (const at of npthAll) {
        const dx = at[0] - qx, dy = at[1] - qy;
        const dist = Math.round(Math.sqrt(dx * dx + dy * dy) * 10) / 10;
        if (!best || dist < best.dist) best = { dist, at };
      }
      return { query: [qx, qy], searched: npthAll.length, nearest: best };
    });"""

NEW2 = """    slotKeepout.npthNearest = [[1187, -586], [1233, -565]].map(([qx, qy]) => {
      let best = null;
      for (const at of npthAll) {
        const dx = at[0] - qx, dy = at[1] - qy;
        const dist = Math.round(Math.sqrt(dx * dx + dy * dy) * 10) / 10;
        if (!best || dist < best.dist) best = { dist, at };
      }
      // searchedFrom 写明这个分母从哪来 —— npthAll 只含焊盘来的 NPTH。
      // nearest:null 的含义是「在**已知的那部分**里没找到」，不是「板上没有」。
      return { query: [qx, qy], searched: npthAll.length,
        searchedFrom: 'pads-only', nearest: best };
    });"""

assert s.count(OLD2) == 1, '锚点2 不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：npthCount → npthFromPads + npthCensusComplete:false + 说明')
