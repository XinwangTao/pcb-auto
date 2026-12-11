"""修 pipeline3.js L6563-6564：槽长轴朝向判反了 180°。

## 证据（202 条样本，零例外）

`out/_probe/verify-inversion-hypothesis.mjs` 把 `slotGeoCmp.nearest[].rot`
与钻孔文件 `Drill_PTH_Through.DRL` 的 G85 槽段逐条对照：

| rot | mod 180 | 钻孔水平 | 钻孔竖直 |
|---|---|---|---|
| 0 | 0 | 0 | 16 |
| 180 | 0 | 0 | 36 |
| 90 | 90 | 150 | 0 |

- 代码当前写法（`|rot mod 180| < 45` ⇒ 水平）：正确 **0 / 202**
- 反过来（`>= 45` ⇒ 水平）：正确 **202 / 202**

## 物理原因

槽长轴在封装**本地坐标系**里沿 **Y**，不是 X。所以：
  rot = 0 / 180 ⇒ 长轴仍沿 Y ⇒ 竖直
  rot = 90     ⇒ 长轴转到 X ⇒ 水平

原注释写的「rot 接近 0/180 时长轴沿 X」是错的，把本地轴假设成了 X。

## 后果

`horiz` 决定 `holeBox` 与 clearance 用的矩形。旋转 90° 后 clearance 推离的是
**错误方向的边缘**，真槽边上仍然违规。实测日志：

    clearanceRound:    {"round":0,"violations":4,"fixed":4}
    clearanceReverted: {"from":4,"to":9,...,"why":"这一轮 clearance 越修越多，整轮撤回"}

修 4 条 → 变 9 条 → 整轮撤回 → 最终仍是 4 个叶子，成为 esp32-usbc 的 fabcheck 唯一阻断。

## 改动范围

这是 1 个比较符 + 1 行注释。`horiz` 的全部消费者（共 6 处：L6565 算 holeBox、
L6579 存入对象、L6650 与 L6805 记日志、L6783-6784 算 clearance 矩形）**都不需要改**
—— 它们都是「用 horiz 决定长轴方向」，方向对了它们就都对。已确认没有代码在
补偿这个错误（若有人在别处按错的 horiz 反着用，改这里会让两处都错；grep 过，没有）。

## 为什么现在能改

前两轮 `scripts/pipeline3.js` 一直被另一条会话持有（未提交的 `M`）。
本轮实测：工作区里该文件干净（不在 `git status` 的 `M` 列表里）、
`.pipeline.lock` 不存在、最近提交是 `2d9b1d1`。
仍按「一个文件一个写者」执行：改前备份 + 改后立刻只提交这一个文件。
"""
import io

P = 'scripts/pipeline3.js'
s = io.open(P, encoding='utf-8').read()

OLD_COMMENT = "      // 槽孔只有两个朝向：rot 接近 0/180 时长轴沿 X，接近 90/270 时沿 Y。"
NEW_COMMENT = (
    "      // 槽孔只有两个朝向：rot 接近 0/180 时长轴沿 **Y**，接近 90/270 时沿 X。\n"
    "      // 【2026-12-08 修正】原注释写反了（说 0/180 沿 X），代码也跟着反了。\n"
    "      //   实测 202 条样本（slotGeoCmp.nearest[].rot vs 钻孔 Drill_PTH_Through.DRL 的 G85 段）：\n"
    "      //     rot=0   → 钻孔竖直 16 / 水平 0\n"
    "      //     rot=180 → 钻孔竖直 36 / 水平 0\n"
    "      //     rot=90  → 钻孔水平 150 / 竖直 0\n"
    "      //   旧写法（|rot mod 180| < 45 ⇒ 水平）正确 0/202；反过来正确 202/202。\n"
    "      //   物理原因：槽长轴在封装**本地坐标系**里沿 Y。rot=0/180 保持 Y（竖直），\n"
    "      //   rot=90 把长轴转到 X（水平）。\n"
    "      //   后果（改前）：horiz 决定 clearance 用的矩形，旋转 90° 后推离的是错误方向的边缘，\n"
    "      //   日志实测 clearanceRound{fixed:4} → clearanceReverted{from:4,to:9,\"越修越多，整轮撤回\"}\n"
    "      //   ⇒ esp32-usbc 的 4 个 Slot Region 叶子永远消不掉（fabcheck 唯一阻断）。"
)
assert s.count(OLD_COMMENT) == 1, '注释锚点不唯一: %d' % s.count(OLD_COMMENT)
s = s.replace(OLD_COMMENT, NEW_COMMENT)

OLD_PRED = "      const horiz = Math.abs(((rot % 180) + 180) % 180) < 45;"
NEW_PRED = "      const horiz = Math.abs(((rot % 180) + 180) % 180) >= 45;"
assert s.count(OLD_PRED) == 1, '谓词锚点不唯一: %d' % s.count(OLD_PRED)
s = s.replace(OLD_PRED, NEW_PRED)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改 L6563-6564')

# 回读验证
back = io.open(P, encoding='utf-8').read()
assert 'const horiz = Math.abs(((rot % 180) + 180) % 180) >= 45;' in back, '回读未见新谓词'
assert '< 45;' not in back.split('const horiz')[1].split('\n')[0], '旧谓词仍在'
print('  回读：新谓词在位、旧谓词已除')
