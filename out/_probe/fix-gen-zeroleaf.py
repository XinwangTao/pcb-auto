"""修 npth-void-generalization：`drcLeaves` 事件在「零叶子」时根本不发出。

## 问题（一个真的会让闸门给出反结论的坑）

`020725` 那份产物是三处复核都确认 `leaves=0`、`fabcheck exit 0` 的，
但它的 `_log.json` 里**没有 `drcLeaves` 事件** —— 因为流水线只在
「有叶子」时才发这条遥测。

于是我的索引逻辑（`hasDrcTelemetry = 有 drcLeaves 事件`）把它排除了，
退回到旧的 `090912`（2 条叶子）⇒ 闸门报「USBC_Power_ESD=2」。

**这正是本 session §9.12 记的错误形状的镜像**：
上一轮是「用旧产物当现值」，这一轮差点变成「用旧证据否定新结果」。

## 修法

判据不能是「有没有 drcLeaves 事件」，而要是「**有没有可判定的 DRC 结论**」。
可判定的来源有两个：
  ① `_run.json` 的 `gates.drcLeafCount`（数字，0 也有效）
  ② `_log.json` 里的 `drcLeaves` 事件（有叶子时才有）

优先用 ① —— 它在零叶子时仍然存在（实测 020725: `drcPassed=true, drcLeafCount=0`）。

## 为什么这不算放宽

判据本身没变（Slot Region 叶子必须为 0）。变的只是**怎么读到这个数**。
旧写法要求一条「只在有叶子时才发」的遥测来证明「没有叶子」——
那是个永远无法满足的条件。
"""
import io

P = 'test/npth-void-generalization.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 索引：可判定 = _run.json 里有 drcLeafCount 数字，或有 drcLeaves 事件
OLD1 = """  // 必须真的有 DRC 叶子遥测，否则不算候选。
  //
  // 实测踩过：一次被静态电气审计拒绝的构建留下
  // `USBC_Power_ESD-20261208-020644/`（只有 _design.snapshot.json +
  // _gates.independent.json，没有 _log.json）。按目录名取最新就会取到它，
  // 于是分母变成 0。**不能用一次没跑完的构建顶掉上一次的成功证据**
  // —— docs/ENCLOSURE.md §9.12 记的就是这个错误形状。
  let hasDrcTelemetry = false;
  try {
    const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
    hasDrcTelemetry = (lg.entries || []).some((e) => e && e.s === 'drcLeaves' && e.v);
  } catch { hasDrcTelemetry = false; }
  if (!hasDrcTelemetry) continue;"""

NEW1 = """  // 候选条件：**有没有可判定的 DRC 结论**，而不是「有没有 drcLeaves 事件」。
  //
  // 实测踩过两个相反方向的坑：
  //   · 一次被静态审计拒绝的构建留下 `…-020644/`（无 _log.json）——
  //     按目录名取最新就会取到它，分母变 0。失败的构建不能顶替证据。
  //   · 修好后取到 `…-020725/`，它有 _log.json 但**没有 drcLeaves 事件**，
  //     因为流水线只在「有叶子」时才发这条遥测。结果又退回旧产物
  //     ⇒ 差点用旧证据否定新结果。
  //
  // 所以判据改为：`_run.json` 里有 `gates.drcLeafCount` 数字（0 也有效），
  // 或有 `drcLeaves` 事件。两者任一即可判定。
  let drcLeafCount = null;
  try {
    const rj = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
    const n = rj && rj.gates ? rj.gates.drcLeafCount : undefined;
    if (Number.isFinite(n)) drcLeafCount = n;
  } catch { /* 无 _run.json */ }
  if (drcLeafCount === null) {
    // 退回事件（老产物可能没有 _run.json.gates.drcLeafCount）
    try {
      const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
      const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves' && e.v);
      if (dl && dl.v) {
        drcLeafCount = Object.values(dl.v.byType || {}).reduce((a, c) => a + Number(c), 0);
      }
    } catch { /* 仍然没有 */ }
  }
  if (drcLeafCount === null) continue;"""
assert s.count(OLD1) == 1, '索引锚点 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② 叶子统计：优先用 _run.json 的 drcLeafCount + _log 的 byType
OLD2 = """  // ③ Slot Region 叶子
  let slotLeaves = 0;
  let otherLeaves = 0;
  let hasLog = false;
  try {
    const lg = JSON.parse(readFileSync(join(OUT, dir, '_log.json'), 'utf8'));
    const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
    if (dl && dl.v && dl.v.byType) {
      hasLog = true;
      for (const [k, v] of Object.entries(dl.v.byType)) {
        if (/Slot Region/.test(k)) slotLeaves += Number(v);
        else otherLeaves += Number(v);
      }
    }
  } catch { /* hasLog=false */ }"""

NEW2 = """  // ③ Slot Region 叶子。
  //
  // 关键：`drcLeaves` 事件只在**有叶子**时发出。所以「没有该事件」必须读成
  // 「叶子为 0」，不能读成「读不到」—— 后者会让闸门退回旧产物，
  // 用旧证据否定新结果（实测踩过）。
  // 依据：`_run.json.gates.drcLeafCount === 0` 是流水线自己的结论。
  let slotLeaves = 0;
  let otherLeaves = 0;
  let hasLog = false;
  try {
    const rj = JSON.parse(readFileSync(join(OUT, dir, '_run.json'), 'utf8'));
    const n = rj && rj.gates ? rj.gates.drcLeafCount : undefined;
    if (Number.isFinite(n)) hasLog = true;
  } catch { /* 无 _run.json */ }
  try {
    const lg = JSON.parse(readFileSync(join(OUT, dir, '_log.json'), 'utf8'));
    const dl = (lg.entries || []).find((e) => e && e.s === 'drcLeaves');
    if (dl && dl.v && dl.v.byType) {
      hasLog = true;
      for (const [k, v] of Object.entries(dl.v.byType)) {
        if (/Slot Region/.test(k)) slotLeaves += Number(v);
        else otherLeaves += Number(v);
      }
    }
  } catch { /* 无 _log.json；若 _run.json 已给出结论则仍可判定 */ }"""
assert s.count(OLD2) == 1, '叶子锚点 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成「可判定」而非「有 drcLeaves 事件」')
