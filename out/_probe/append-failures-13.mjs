// 追加 FAILURES.md 第十三节：槽禁布区从未生效（带实测数字与根因）。
// 用脚本追加而不是手写整篇，避免碰到别人正在编辑的段落。
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';

const P = 'docs/FAILURES.md';
copyFileSync(P, 'out/_probe/FAILURES.before-13.md');
const old = readFileSync(P, 'utf8');

const SECTION = `
## 十三、2026-12-07 22:16：槽禁布区**从未成功创建过一次** —— 而流水线自己记下了这件事

### 一句话

\`scripts/pipeline3.js\` 7.4 节的「把板上的槽覆成禁布区，让布线器一开始就绕开」
在整个语料上 **created 恒为 0**；它只查 MULTI 层**填充**，而这批板的槽是
**焊盘级 SLOT 孔**。于是布线器不知道槽在哪，把 GND 走线画到槽旁，
DRC 报 \`Clearance Error | Slot Region to Track\` —— 这是 \`esp32-usbc\` 现在
不可下单的**唯一**阻断，也是本仓库「能不能下单」的头号问题。

### 实测（分母写清）

2026-12-07T22:16:00+08:00，分母 = \`out/\` 下带 \`slotKeepout\` 遥测的产物目录
**239 个**（该集合会随 \`out/\` 清理与在飞构建而变；复算命令见末）。

| 读数 | 值 |
|---|---|
| 产物的 \`_log.json\` 里有 \`slotKeepout\` 事件 | 239 / 239 |
| **\`created > 0\`（禁布区真的被建过）** | **0 / 239** |
| 板上有 SLOT 孔（\`holeTypes.SLOT > 0\`） | 101 / 239 |
| 有槽孔 且 \`created === 0\` | 101 / 239 |
| 有槽孔 且 \`created === 0\` 且 DRC 报了槽违规 | **34 / 239**（涉及 **10 个设计**） |

结论要读准：**不是「个别板运气不好」，是整条 keepout 路径是死的。**
239 次里一次都没成功，概率上不可能是偶发。

### 根因（读源码确认，不是猜）

7.4 的普查只有一句：

\`\`\`js
const slotFillIds = await eda.pcb_PrimitiveFill.getAllPrimitiveId(12);   // 只要 MULTI 层填充
slotKeepout.found = (slotFillIds || []).length;
\`\`\`

而这批板的槽是**焊盘级 SLOT 孔**：同一份遥测里 \`holeTypes = {ROUND:14, SLOT:4}\`
（USB-C 的两对槽形脚）。它们不是 \`PrimitiveFill\`，所以 \`found = 0\`。

\`found = 0\` 对「板上有几个 MULTI 层填充」是**正确答案**，
对「板上有几个槽」是**错误答案** —— 而后续所有保护都建立在这一个数上。

### 第二个缺陷：它记了，但没人读

7.4 的注释明确承诺「必须记 found/created/failed/areas，不许写一句
『已加禁布区』就算完」。它确实记了，还额外记了 \`censusEmpty\`（6 个层计数全 0）
与 \`fillCensus\`。**239/239 产物都带着这条「我没找到槽」的记录继续交付。**

一个被记录、又被无视的失败，效果和没记录一样。这条正是 AGENTS.md
「一个在读不到输入时保持沉默的检查，不是检查」的镜像：
**一个记录了失败但无人读取的检查，同样不是检查。**

### 为什么它不是「新回归」

按产物时间排序可以看出：\`AI_ESP32_C3_最小系统_13pc12u\` 最早的产物
（\`20261206-135639\`）\`created\` 同样是 0、同样没建禁布区，但它 DRC 是 **0 违规、可下单**。
也就是说**缺陷一直在，只是 12-07 那轮布线改动之后才变得致命**。

所以 \`docs/FAILURES.md\` 十二节记的「一块原本可下单的板型没了可下单性」，
与本节是同一件事的两面：十二节看到的是**症状**（leaf 从 0 变 2/4），
本节给出的是**根因**（保护从未生效，需要它的时刻到了）。

### 处置

- **没修**。修点在 \`scripts/pipeline3.js\` 的 7.4，而该文件由**另一条会话**持有写权
  （12-07 当天换过 6 个 sha256_12）。集成者不改别人正在写的文件 —— 会互相覆盖且不报错。
- 修法方向（未验证）：把焊盘级 SLOT 孔也纳入禁布区。API 侧
  \`eda.pcb_PrimitiveRegion.create(layer, polygon, ruleType)\` 是现成的；
  缺的是**从 SLOT 焊盘反推出槽的矩形几何**。注意 7.4 原有的面积上限
  （\`sArea > 640000\` 就跳过）是为「别把整板变成禁区」设的，新路径同样需要。
- **已接闸门**：\`test/slot-keepout-telemetry.mjs\`。它读 \`_log.json\` 的遥测
  （不跑 EDA，毫秒级），对「板上有槽孔但一个禁布区都没建」的设计逐个判，
  不在 \`docs/SLOT-KEEPOUT-BASELINE.json\` 里就退 1。
  当前基线 16 个设计 / 101 个产物，全部带原因与追踪位置。
  修好之后闸门会提示缩小基线（防止基线自腐成免罪符）。

### 怎么自己复算

\`\`\`powershell
node test/slot-keepout-telemetry.mjs          # 期望：豁免 16 / 未声明 0
node out/_probe/slot-triple.mjs               # 三重条件的完整清点与产物名单
\`\`\`

反向证明（证明这道闸门会红）：\`python out/_probe/prove-slot-gate.py\`
—— 四处注入（删基线 / 只删一个设计 / 模拟已修 / 模拟无槽）全部按预期。
`;

const marker = '\n## 十三、2026-12-07 22:16';
if (old.includes(marker)) {
  console.error('  已存在第十三节，停止（幂等守卫）');
  process.exit(1);
}
writeFileSync(P, old.replace(/\s*$/, '\n') + SECTION, 'utf8');
console.log('  已追加第十三节（' + SECTION.split('\n').length + ' 行）');
