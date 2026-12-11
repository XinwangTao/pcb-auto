"""修 npthCount=0 的静默：保留数值，但把「普查不完整」说清楚。

## 缺陷（实测，本轮查明）

`pipeline3.js` L4786 的 NPTH 普查只遍历 `pcb_PrimitivePad`：

```js
for (const pid3 of (padIds2 || [])) {
  const pd3 = await eda.pcb_PrimitivePad.get(pid3);
  ...
  if (met !== false) continue;     // 只认「焊盘且非镀铜」
  npthCount++;
}
```

而 TYPE-C 的 0.6mm 定位柱是**独立钻孔特征**，不在焊盘集合里 —— 数不到。

实测（Mic_V3，2026-12-08T03:16 构建）：
- `Drill_NPTH_Through.DRL` 有 2 个 0.6mm 孔（T01=0.60000mm）
- 遥测：`npthCount: 0`、`npth: []`、`npthNearest[].searched: 0`
- 而 DRC 报了 2 条 `Slot Region to Track`，正好落在这两个柱心上
  （障碍物中心 (186.5,-2674) vs 钻孔 (186.54,-2674.17)，距离 < 1 mil）

## 为什么这个 0 是「静默的假数」

它把两件事混成同一个值：
  · 「数了焊盘，焊盘里没有非镀铜孔」
  · 「板上没有 NPTH 孔」

读的人会以为板上真没有 NPTH，于是 `slotKeepout.created=0` 看起来完全正常 ——
而 DRC 正报着 2 条违规打在那两个柱心上。

## 修法：不改数值类型，只加「完整性」标记

**保留 `npthCount` 作为 number**（不破坏任何下游），同时新增：
  · `npthFromPads`      —— 名字诚实版，同一个数
  · `npthCensusComplete` —— false，明确这个普查不完整
  · `npthCensusNote`    —— 不完整的原因

机制行为（建不建禁区）本轮**不动**：目标里已记 EDA API 没有
`pcb_PrimitiveHole` / `pcb_PrimitiveDrill`，没找到读钻孔特征的接口之前，
假装能建就是在制造「声明了就等于做到了」。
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
    // 原因：上面的循环只遍历 `pcb_PrimitivePad`，而 TYPE-C 的定位柱是
    // **独立钻孔特征**，不在焊盘集合里。
    //
    // 【为什么必须把「不完整」显式写出来】
    // 原来的 `npthCount: 0` 是个静默的假数，它把两件事混成同一个值：
    //   ① 「数了焊盘，焊盘里没有非镀铜孔」
    //   ② 「板上没有 NPTH 孔」
    // 读的人会以为板上真没有 NPTH，于是 slotKeepout 的 created=0 看起来
    // 完全正常 —— 而 DRC 正报着 2 条 Slot Region to Track 打在那两个柱心上。
    //
    // 与本仓库反复记的错误同源：dirs:0 不是「全部通过」、
    // 「没测到」不许和「测到了没问题」同形。
    //
    // 【为什么不改 npthCount 的类型】
    // 它是 number，可能有下游按数字读。改成对象是不必要的破坏性变更。
    // 保留数值，另加三个字段把话说清。
    //
    // 机制行为（建不建禁区）本轮**不动**：目标里已记 EDA API 没有
    // pcb_PrimitiveHole / pcb_PrimitiveDrill，没找到读钻孔特征的接口之前，
    // 假装能建就是在制造「声明了就等于做到了」。
    slotKeepout.npthCount = npthCount;              // 保持 number，向后兼容
    slotKeepout.npthFromPads = npthCount;           // 名字诚实的同一个数
    slotKeepout.npthCensusComplete = false;         // ★ 明确：这个普查不完整
    slotKeepout.npthCensusNote =
      '只遍历了 pcb_PrimitivePad（焊盘）。独立钻孔特征（如连接器定位柱）'
      + '不在焊盘集合里，数不到。实测 Mic_V3：钻孔文件有 2 个 0.6mm NPTH，'
      + '此处 npthCount=0。**不要把这个 0 读成「板上没有 NPTH」**。';
    slotKeepout.npth = npth;"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# npthNearest 的 searched 也标明来源
OLD2 = """      return { query: [qx, qy], searched: npthAll.length, nearest: best };"""
NEW2 = """      // searchedFrom 写明分母从哪来 —— npthAll 只含**焊盘来的** NPTH。
      // nearest:null 的含义是「在已知的那部分里没找到」，不是「板上没有」。
      return { query: [qx, qy], searched: npthAll.length,
        searchedFrom: 'pads-only', nearest: best };"""
assert s.count(OLD2) == 1, '锚点2 不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：npthCount 保持 number，新增 npthFromPads / npthCensusComplete / npthCensusNote')
print('       npthNearest[].searchedFrom = "pads-only"')
