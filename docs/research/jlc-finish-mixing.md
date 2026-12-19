# 嘉立创（JLCPCB）能否在同一块板上混用多种表面处理？——查证记录

> 查证日期：2026-12-18（Asia/Shanghai）。证据来自嘉立创 / JLCPCB 官方页面；**本次查证只读到网页文字，没有保存截图**，页面以后可能改版。
> 重要边界：本文只回答「嘉立创标准打样下，表面处理是不是整板选一种」这一件事。**它不核验**：某个工艺在你的层数 / 厚度 / 颜色 / 加急档位是否开放、价格多少、是否可下单。本仓库的 `fabcheck` 也只做 Gerber/DFM 检查，不核验工厂能力；三者不要混为一谈。

## 1. 结论（限本文证据范围；区分「直接引文」与「项目推论」）

- **依据本次已查官方页面，本项目保守采用「整板单一表面处理」约束**（项目推论）：没有找到任何嘉立创官方页面/官方回复列举或说明可以在同一块板上按区域分配 ENIG / HASL / OSP。**「未找到官方支持说明」不等于穷尽嘉立创所有服务能力**，也不证明行业里只有一种合法做法；如要确认，请直接向嘉立创客服咨询你的具体设计。
- **直接引文支持的场景**：官方帮助写明金手指是否镀金取决于整板选的表面处理（选 ENIG 才是金，选 HASL 会被锡覆盖）；2021 年官方问答里工作人员直接回复做不了「先喷锡、金手指保护后再镀金」，并称生产采用「N 款合拼作业」、外露铜要么喷锡要么沉金。这些直接支持「金手指 + 其余喷锡」这类做法在官方口径下不可行；将两者推广到所有工艺组合属于**项目推论**。
- 因此，在本仓库里：**整板单一 finish 是「符合本项目所依据的标准打样约束」的预览形态；混合 finish 只能当示意**。`--finish-policy jlc-standard` 这个开关检查的是「本项目的单一表面处理约束」，不是「工厂已确认这个工艺可下单」。

## 2. 官方来源与原文

| # | 来源 | 原文 / 要点 | 证据强度 |
|---|---|---|---|
| E1 | [JLCPCB Help · Gold Fingers](https://jlcpcb.com/help/article/jlcpcb-gold-fingers)（帮助页，更新于 2026-11-10） | “Basically, only when ENIG is chosen, the fingers for your PCB will be with gold, if you choose HASL surface treatment, then it will be covered with tin.”（英文为页面正文摘录） | **直接原文**：金手指是否为金取决于整板选的表面处理；没有「金手指单独镀金、其余覆锡」的选项 |
| E2 | [嘉立创官方问答 · 金手指的板子，除了金手指镀金，其他焊盘可以选择不镀金吗？](https://m.jlc.com/portal/q1i31312.html)（2021-09-07） | 用户设想「先喷锡，金手指高温红胶带保护，喷完锡，金手指做镀金处理」；工作人员回复：**「嘉立创满足不了以上您说的工艺」**。同页官方回复另称：嘉立创采用「N 款合拼作业」，不上阻焊油时外露的铜皮/导线/焊盘「要么喷锡，要么沉金」；「目前不做镀金工艺，做沉金工艺」。 | **直接原文（2021 年口径）**：否定局部喷锡 + 金手指镀金，并给出合拼作业的原因。时效性需注意 |
| E3 | [嘉立创公告 · PCB 免费打样规则调整（q33i62511）](https://www.jlc.com/portal/q33i62511.html)（2026-08-07） | 页面为活动规则公告；标题与要点涉及「免费打样 OSP 全面替换有铅/无铅喷锡」。 | **要点转述**（非逐字）：说明免费档的表面处理是整档统一切换；具体条款以页面为准 |
| E4 | [嘉立创公告 · 6 层板 OSP 上线（q7i61353）](https://www.jlc.com/portal/q7i61353.html)（2026-05-29） | 要点：6 层板开放 OSP；更高层数的喷锡支持范围以公告为准。 | **要点转述**（非逐字） |
| E5 | [嘉立创 · 工艺流程 / 工艺能力总览](https://www.jlc.com/portal/vtechnology.html) | 页面按流程介绍工艺能力；本次读取未发现「同一块板分区域选不同表面处理」的选项或说明。 | **辅助**：动态页面，仅用于「未见支持」的反证检索，不作为逐字依据 |

旁证（不是嘉立创官方口径，只说明「选择性表面处理」在其他厂商/工艺里确实存在）：如 fastturnpcbs 等第三方博客介绍 selective / mixed surface finish（局部沉金 + 其余留白/喷锡）。这**不改变**嘉立创标准打样下整单一种工艺的结论，也说明如果你真要成品「金线 + 银线」，可能要走其他厂商或特殊工艺咨询，而不是在嘉立创标准打样下单页里选。

## 3. 逐项核对

| 同一块板上的组合 | 本项目依据已查页面采取的判断（推论） | 依据 |
|---|---|---|
| 部分 ENIG + 部分 HASL | 官方无此选项；金手指随整板工艺走；官方回复做不了局部保护后单独镀金 | E1、E2 |
| ENIG + OSP 分区 / HASL + OSP 分区 | 未见任何官方支持说明；表面处理按整单选一种；外露铜要么喷锡要么沉金 | E1、E2、E3（要点） |
| 金手指镀硬金 + 其余沉金 | 2021 年官方回复称目前不做镀金、做沉金；金手指在 ENIG 下也是沉金 | E2（时效性注意） |
| 整板一种表面处理 + 图形开窗（有的地方露金属、有的地方被阻焊盖住） | **这是图形，不是混工艺**：整板仍是同一种表面处理 | E1 的行为与该模型一致 |
| 同一块板两种阻焊颜色 / 两种丝印颜色 | 不在本次查证范围（没有查）；本仓库 `--mask` 整板一色只是本仓库行为 | 未作为证据引用 |

## 4. 对 pcb-auto 的含义（不要把「策略通过」读成「可下单」）

1. `--finish-scheme solid --finish enig|hasl|osp|silver|tin`：整板单一表面处理的拟真预览。`--finish-policy jlc-standard` 是**本项目的单一表面处理约束检查**：它只接受 solid 且不带 `--zones-file`；混合 / 显式分区直接退 2 / `BAD_ARGS`。回执写 `finishPolicyConformance: "pass"`、`manufacturerCapability: "unverified"`——**工厂是否开放该工艺、该层数档位，请以下单页为准**；`fabcheck` 退 0 也只代表 Gerber/DFM 通过。
2. `--finish-scheme mixed`（`auto` 的别名）或 `--finish-scheme solid --zones-file ...`：只要最终**分配**给金属的工艺集合多于一种，就是「混合示意」：三张拟真预览加说明条（中文字体可用时中文，否则 ASCII 文案，回执 `annotation` 记录实际文字/语言/位置），`finish.json` 写 `feasibility: "not_fabricable_jlc_standard"`、`previewRepresentation: "mixed-preview"`，并输出 `preview_zones.png` / `zones.json` 说明每个区域用了什么。
3. 想要「金线 + 银白线」的观感而不做混合：整板 ENIG 时，银白可以用丝印白油近似（白油是油墨不是金属）；或者整板 HASL，金手指/金线用亮金色丝印近似——两者都不是金属镀层。**本仓库没有证据表明可以在嘉立创标准打样的一块板上同时得到两种金属表面处理。**
4. 本仓库的渲染器支持五种工艺 + flat 用于对比观感；`silver` / `tin` 是否在嘉立创某档位开放，本次**没有查证**，不要根据 `--list-finishes` 的存在推断可下单。

## 5. 复现 / 复核入口

- `python core/render/finish_render.py --list-finishes` → `schemes: ["solid","auto","mixed"]`、`policies: ["hypothetical","jlc-standard"]`、`zonePolicy`、`zonePolicyVersion`。
- `python core/render/finish_render.py --design D.json --out-dir OUT --finish enig --finish-scheme mixed --finish-policy jlc-standard` → 期望退 2；stderr 说明这是本项目的约束、工厂能力以下单页为准。
- `node cli/pcb.mjs charm img.png --out OUT --finish-scheme mixed --finish-policy jlc-standard --dry-run` → 期望 `BAD_ARGS`（exit 2）。
- 回执字段见 [docs/finish-rendering.md §11](../finish-rendering.md)。
