"""在 doc-refs 头部补上 drift/gone 与 --fix 的说明（文档要跟得上实现）。"""
import io

P = 'test/doc-refs.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """ * ## 用法
 *
 *   node test/doc-refs.mjs        # 退出码 0 = 发布文档全部指得准；1 = 有烂引用
"""

NEW = """ * ## 两级判决（drift / gone 分开）
 *
 * 锚点不符时，现在会在目标文件里**再搜一次锚点文本**，分成两种：
 *
 * - **行号漂移（drift）**：锚点还在文件里，只是行号错了。
 *   2026-12-08 实测 `docs/FAILURES.md` 16 处全红，但 16 处锚点**全部还在**，
 *   只是被别的提交推移了 +2 行。这种情况机械可修，且修完能自验。
 * - **锚点消失（gone）**：锚点内容在文件里彻底找不到。
 *   这说明文档在描述一段**不存在的代码** —— 严重得多，
 *   是「自查记录」退化成「编造证据」的信号，必须人工重写该条。
 *
 * 旧版一律说「锚点已不在这一行」，读者无法分辨该改文档还是该紧张。
 * **把「可修的小事」和「严重的事」分开报**，否则人只会看到一片红然后忽略它。
 *
 * ## --fix（验证式，不猜）
 *
 *   node test/doc-refs.mjs --fix
 *
 * 只修 `drift`，且必须**修完能自验**：
 *
 * 1. 候选位移 `delta` = 锚点命中行 − spec 首个数字。
 * 2. 要求 spec 里**每一个**数字 + delta 后所在行都含锚点
 *    （只对齐第一个数字会修出「绿灯的错引用」—— 锚点只跟首个数字比，见 anchorOk）。
 * 3. 恰好一个可行 delta 才改；零个或多个都跳过并打印原因。
 * 4. 改写后**重跑整条闸门**，用它的退出码当结论 —— 不许「我改了就算好」。
 *
 * `gone` 永远不会被 `--fix` 碰（那需要人判断该引用该删还是该重写）。
 * 反向证明见 `out/_probe/prove-docrefs.py`（4 处注入：drift / gone / 修 drift / 不碰 gone）。
 *
 * ## 用法
 *
 *   node test/doc-refs.mjs        # 退出码 0 = 发布文档全部指得准；1 = 有烂引用
 *   node test/doc-refs.mjs --fix  # 修行号漂移，修完自动重跑
"""

assert s.count(OLD) == 1, '用法锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已补头部说明')
