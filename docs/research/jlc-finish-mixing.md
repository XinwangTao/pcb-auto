# 嘉立创（JLCPCB）能否在同一块板上混用多种表面处理？

> 查证日期：2026-12-18（Asia/Shanghai）。来源全部为嘉立创 / JLCPCB 官方页面或官方账号回复；检索页与第三方厂商文章只作旁证。
> 结论先写：**嘉立创标准打样（含免费档）一块板只能选一种表面处理，整板统一施工；不支持「这块沉金、那块喷锡、另一块 OSP」的分区混做。** 阻焊油墨同样是整板一个颜色。所谓「局部不同」只有一种合法形态：开窗处露出整板统一选的金属，未开窗处被阻焊覆盖——这不是混工艺，而是同一工艺 + 图形开窗。

## 1. 官方证据

| # | 来源（官方） | 关键原文 | 说明 |
|---|---|---|---|
| E1 | [嘉立创 PCB、FPC 及 SMT 工艺加工能力总览](https://www.jlc.com/portal/vtechnology.html) | 表面处理列为整板工艺参数：有铅喷锡 / 无铅喷锡 / 沉金 / OSP（另有沉银、沉锡等按工厂/层数开放） | 能力表按「整板订单」给工艺范围；下单页表面处理是**单选**（选一个 finish） |
| E2 | [JLCPCB Gold Fingers（官方帮助，更新于 2026-11-10）](https://jlcpcb.com/help/article/jlcpcb-gold-fingers) | “Basically, only when ENIG is chosen, the fingers for your PCB will be with gold, if you choose HASL surface treatment, then it will be covered with tin.” | 金手指是不是金，取决于**整板**选的表面处理：选 ENIG 才镀金，选 HASL 就整板（含金手指）覆锡。不存在「金手指单独镀金、其余喷锡」的下单选项 |
| E3 | [嘉立创官方问答：金手指的板子，除了金手指镀金，其他焊盘可以选择不镀金吗？](https://m.jlc.com/portal/q1i31312.html)（2021-09-07） | 用户设想「先喷锡，金手指高温红胶带保护，喷完锡，金手指做镀金处理」；**官方工作人员回复：「嘉立创满足不了以上您说的工艺」**。另一条官方回复：「嘉立创工艺满足不了裸铜工艺，采用的是 N 款合拼作业加工，表面不上阻焊油，外露出来的铜皮，导线或焊盘要么喷锡，要么沉金。对了，目前不做镀金工艺，做沉金工艺。」 | 直接否定「局部喷锡 + 金手指镀金」；并说明生产是**多款合拼作业**：同一拼版上的板子共享同一道表面处理，所以外露铜要么整板喷锡、要么整板沉金。这是「整板单一工艺」的工艺根因 |
| E4 | [嘉立创公告：PCB 免费打样规则调整，OSP 全面替换有铅/无铅喷锡](https://www.jlc.com/portal/q33i62511.html)（2026-08-07） | 免费打样统一改为 OSP；6 层及以上主推 OSP，沉金为加价项 | 免费档的工艺是**整档整板**统一；想换工艺只能整单改选（如改沉金），不能局部改 |

> 说明：E1 / E4 是整页公告，页面导航较长，本文只引用与表面处理相关的部分；E2 的英文原文为官方帮助页正文；E3 的官方回复来自嘉立创官网问答页的「精选留言」中带「官方工作人员」标识的回复。检索页、第三方厂商博客（如 fastturnpcbs 的选择性表面处理介绍）**不属于**嘉立创官方口径，仅用于说明「行业里确有选择性混做这种工艺，但不是嘉立创标准打样的能力」。

## 2. 逐项回答「能不能混」

| 组合（同一块板上） | 嘉立创标准打样 | 依据 |
|---|---|---|
| 部分区域沉金 ENIG + 部分区域喷锡 HASL | **不能** | E2：选 HASL 时连金手指都覆锡；E3：官方明说局部保护再镀金做不了 |
| 沉金 + OSP（分区） | **不能** | E1：表面处理是整板单选；E3：外露铜要么喷锡要么沉金，整板统一 |
| 喷锡 + OSP（分区） | **不能** | 同上；E4：免费档整档切到 OSP |
| 金手指镀硬金 + 其余沉金 | **标准打样不能**（官方问答明确目前不做镀金/镀硬金工艺，做沉金；金手指在 ENIG 下也是沉金） | E3、E2 |
| 同一工艺内开窗/不开窗（阻焊覆盖 vs 金属露出） | **能** | 这是图形，不是换工艺：整板仍是同一种表面处理 |
| 同一块板不同阻焊颜色 | **不能**（整板一个阻焊色；多色丝印/多色阻焊属于定制工艺） | E1 能力表为整板参数；本仓库 charm 的 `--mask` 也是整板一个色 |
| 沉金 + 金手指斜边（enabled ENIG + gold fingers） | **能**（同一 ENIG 工艺内的附加结构） | E2：金手指镀金仅在 ENIG 时成立 |

## 3. 对 pcb-auto 渲染的含义

1. **真实可下单的 charm 只有「整板单一 finish」**：`--finish-scheme solid --finish enig|hasl|osp|silver|tin`。`finish_render.py v1.2.0` 把这条写进 `--finish-policy jlc-standard`：配 `mixed` / `auto` / `--zones-file` 直接退 2（`BAD_ARGS`），不会生成一张看起来可下单的假图。
2. **混合工艺只作为「假如能混」的示意**：`--finish-scheme mixed`（`auto` 的别名）按 `core/render/finish_zones.py` 的通用策略给开窗金属分区上不同工艺。它默认走 `--finish-policy hypothetical`：三张拟真预览右下角打水印 `MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺`，`finish.json` 写 `feasibility: "not_fabricable_jlc_standard"`，并多写 `zones.json` / `preview_zones.png` 说明每个区域用了什么。
3. **想要「局部金属色不同」的合法近似**：只有同一种 finish + 图形开窗。例如整板 ENIG，只在想要金线的地方开窗；其余区域要么被阻焊盖住（不露出金属），要么也是同一层金。想要「金线 + 银白线」的真实成品，只能做两块板或用丝印白油近似（丝印是白色油墨，不是金属，但视觉上可接近银白）。
4. **改工艺是整单的事**：同一个 `design.json` 不改任何几何，只换 `--finish` 就得到整板另一种表面处理的预览；五选一（enig / hasl / osp / silver / tin），其中嘉立创标准打样常规开放的是喷锡 / 沉金 / OSP（E1、E4），沉银 / 沉锡渲染器支持但下单前需确认工厂是否开放（本仓库 `fabcheck` 只判 DFM，不代表该工艺可下单）。

## 4. 复现 / 复核入口

- `python core/render/finish_render.py --list-finishes` → 看到 `schemes: ["solid","auto","mixed"]` 与 `policies: ["hypothetical","jlc-standard"]`。
- `python core/render/finish_render.py --design D.json --out-dir OUT --finish enig --finish-scheme mixed --finish-policy jlc-standard` → 期望退 2 并打印原因。
- `node cli/pcb.mjs charm img.png --out OUT --finish-scheme mixed --finish-policy jlc-standard` → 期望 `BAD_ARGS`（exit 2）。
- 官方链接若后续改版失效，以 E2 / E3 的原文与日期为准；本次查证未保存截图（页面为动态渲染，文字已逐条摘录在上表）。
