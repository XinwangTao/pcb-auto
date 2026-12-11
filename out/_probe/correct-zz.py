"""修正 drc-zero-zero 闸门的结论 —— 我上一轮的因果推断又错了。

## 上一轮我说了什么

> 「同一块板，一次说『0 违规、可下单』，另一次说『351 个叶子』。**板子没变** ——
>  变的是 DRC 有没有真的跑。」

## 这一轮的取证推翻了它（三处独立证据）

**① 没有一份 0/0 带 `drcFalseNegative` 事件。**
而 `drcLeafCount` 事件写的是 `{"passed":true,"leaves":0,"total":0,"usable":true}`
—— `passed` 本来就 true（假阴性救援路径只在 `drcPassed !== true` 时才走），
verbose 树是**空数组 `[]`**。而 `pipeline3.js` L8595-8596 明确写着：

> 空数组 `[]` 要算「读懂了」：数组存在但为空 = API 明确回答「0 条违规」，这是真证据。

所以 0/0 在流水线的语义里是「API 明确回答零违规」，**不是**「没测量」。

**② 同名设计在不同日期不是同一块板。** 实测：

| run | 叶子 | Gerber 字节 | sha12 | PnP 字节 |
|---|---|---|---|---|
| 55p9fk4 20261205-162709 | 188/376 | 99799 | 54db8ad3be07 | 23382 |
| 55p9fk4 20261205-164642 | 0/0 | 175664 | af9b75ceae5c | 23514 |
| 13pc12u 20261206-135639 | 0/0 | 64671 | 429004db15e5 | **2412** |
| 13pc12u 20261207-233329 | 4/8 | 64675 | 33e5862cc1c7 | **6006** |

55p9fk4 两份 Gerber 大小差 **43.2%**；13pc12u 两份 PnP 是 2412 vs 6006 字节。
**设计 JSON 在演化**，早期 run 是更小的板。拿这些做 A/B 是无稽之谈。

**③ 因此「同设计两种读数」这 8 个对照全部无效** —— 它们比的是不同的板。

## 所以闸门该怎么改

保留**事实**，删掉**推断**：

保留：
  · 四态分布（`leaves=0 且 total>0` 是 0 份 —— 这是事实）
  · 0/0 + `drcPassed=true` 的份数（176 份 —— 这是事实）
  · 四态划分不变量（防量具自己坏）

删掉：
  · 「0/0 = 没测量」这个断言（未证明，且与 L8595 的设计意图冲突）
  · 「同设计两种读数」作为因果证据（样本不可比）
  · 按此把它当成「违反契约第 3 条」（未证明）

改成如实记录**真正未解决的问题**：
  —— 空数组 `[]` 是否等于「API 明确回答零违规」，是一个**设计假设**，
     不是已验证的事实。要验证需要：在一块**已知有违规**的板上（如 188 叶子那份），
     让 verbose check 返回，看它会不会给 `[]`。若会给，则该假设不成立。
     这需要 EDA，本轮锁被占用，未验。
"""
import io

P = 'test/drc-zero-zero.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 替换文件头注释里的因果断言
OLD_HEAD_START = "/**\n * DRC「0/0」闸门 —— 区分「真的没有违规」与「DRC 一条都没检查」。"
OLD_HEAD_END = " * 用法: node test/drc-zero-zero.mjs"
i = s.index(OLD_HEAD_START)
j = s.index(OLD_HEAD_END)

NEW_HEAD = '''/**
 * DRC「0/0」闸门 —— 把「零违规」与「零测量」这两种读数摊开，并如实标注未解决的部分。
 *
 * ── 这个文件经历过一次结论反转，必须记录 ────────────────────────────
 *
 * **第一版（错）**：我看到 `leaves=0 且 total=0` 有 176 份（71.3%）、
 * 且 fabcheck 全判可下单，就断言「这些产物 DRC 一条都没查过」，
 * 并用「同一设计一次 0/0、一次 351 叶子」当因果证据，说是「板子没变，是测量没跑」。
 *
 * **取证后（现版）**：那个因果推断不成立，三处独立证据：
 *
 * ① **没有一份 0/0 带 `drcFalseNegative` 事件**，而 `drcLeafCount` 事件写的是
 *    `{passed:true, leaves:0, total:0, usable:true}` —— `passed` 本来就 true，
 *    verbose 树是**空数组 `[]`**。`pipeline3.js` L8595-8596 明确写着
 *    「空数组要算读懂了：数组存在但为空 = API 明确回答 0 条违规，这是真证据」。
 *    所以 0/0 在流水线语义里是「明确回答零违规」，不是「没测量」。
 *
 * ② **同名设计在不同日期不是同一块板**。实测：
 *      | run | 叶子 | Gerber 字节 | PnP 字节 |
 *      |---|---|---|---|
 *      | 55p9fk4 20261205-162709 | 188/376 | 99799 | 23382 |
 *      | 55p9fk4 20261205-164642 | 0/0 | 175664 | 23514 |
 *      | 13pc12u 20261206-135639 | 0/0 | 64671 | **2412** |
 *      | 13pc12u 20261207-233329 | 4/8 | 64675 | **6006** |
 *    Gerber 差 43.2%、PnP 差 2.5 倍 —— 设计 JSON 在演化，早期 run 是更小的板。
 *    拿这些做 A/B 是无稽之谈。
 *
 * ③ 因此原先那 8 个「同设计两种读数」的对照**全部无效**，它们比的是不同的板。
 *
 * ── 现版保留什么、删掉什么 ──────────────────────────────────────────
 *
 * 保留（都是**事实**）：
 *   · 四态分布（`leaves=0 且 total>0` 是 0 份）
 *   · 0/0 + drcPassed=true 的份数（176 份）
 *   · 四态划分不变量（防量具自己坏 —— 这条抓到过我一次分类塌陷）
 *
 * 删掉（都是**推断**）：
 *   · 「0/0 = 没测量」（未证明，且与 L8595 的设计意图冲突）
 *   · 「同设计两种读数」作为因果证据（样本不可比）
 *
 * ── 真正剩下的未解决问题（如实记录，不冒充结论）────────────────────
 *
 * 空数组 `[]` 是否等于「API 明确回答零违规」，是一个**设计假设**，不是已验证的事实。
 * 验证方法：在一块**已知有违规**的板上（如 188 叶子那份产物），让 verbose check 返回，
 * 看它会不会给出 `[]`。若会给，则该假设不成立，176 份「可下单」需要重新审视。
 * **本轮未验 —— EDA 锁被另一会话占用。**
 *
 * 用法: node test/drc-zero-zero.mjs
'''

s = s[:i] + NEW_HEAD + s[j:]

# ② 删掉「同设计两种读数」作为因果证据的段落，改成「不可比」说明
OLD_START2 = "// ── 因果证据：同一设计既有 0/0 又有 leaves>0 ────────────────────────"
OLD_END2 = "// ── 可疑样本：0/0 + drcPassed=true + fabcheck 可下单 ────────────────"
i2 = s.index(OLD_START2)
j2 = s.index(OLD_END2)

NEW2 = """// ── 为什么**不**用「同设计两种读数」当因果证据 ──────────────────────
//
// 第一版我统计出 8 个设计「既有 0/0、又有 leaves>0」，并把它当作
// 「0/0 不可信」的因果地基。**那个地基是错的**：实测同名设计在不同日期的
// Gerber/PnP 差异巨大（55p9fk4 两份 Gerber 差 43.2%；13pc12u 两份 PnP
// 是 2412 vs 6006 字节），说明设计 JSON 在演化，早期 run 是更小的板。
//
// 所以「同设计名」≠「同一块板」，跨 run 对比不成立。这里只**报出**这类设计
// 的数量供人参考，**不**据此下任何结论。
const byName = new Map();
for (const r of rows) {
  if (!byName.has(r.name)) byName.set(r.name, []);
  byName.get(r.name).push(r);
}
const multiReading = [];
for (const [name, list] of byName) {
  const a = list.filter((r) => r.leaves === 0 && r.total === 0).length;
  const b = list.filter((r) => r.leaves > 0).length;
  if (a && b) multiReading.push({ name, a, b });
}
if (multiReading.length) {
  console.log(`  参考（**不是证据**）：${multiReading.length} 个设计名下既有 0/0 又有 leaves>0。`);
  console.log('  这些**不能**用来证明 0/0 不可信 —— 实测同名设计在不同日期的');
  console.log('  Gerber/PnP 差异巨大（设计 JSON 在演化），跨 run 比的是不同的板。');
  for (const m of multiReading.slice(0, 5)) {
    console.log(`    ${m.name.padEnd(42)} 0/0 ${String(m.a).padStart(2)} 份 · 有叶子 ${String(m.b).padStart(2)} 份`);
  }
  console.log('');
}

"""
s = s[:i2] + NEW2 + s[j2:]

# ③ 删掉「地基消失 ⇒ exit 2」那段（地基已不作为证据）
OLD3_START = "if (smoking.length === 0) {"
OLD3_END = "// ── 可疑样本：0/0 + drcPassed=true + fabcheck 可下单 ────────────────"
if OLD3_START in s and OLD3_END in s:
    a = s.index(OLD3_START)
    b = s.index(OLD3_END)
    s = s[:a] + s[b:]

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修正结论：保留事实、删掉推断')
