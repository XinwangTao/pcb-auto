"""给 antenna-keepout-geometry 闸门加「禁区高度」判据 —— 基于实测反例。

## 为什么要加

上一轮我把 `y1 = cy ∓ back` 当成可推导的安全条件，因为它复现了 8 个手工配置（8/8）。
但那 8 个配置的禁区高度全在 **8–15 mil**（外带一个坏档位 240）。
公式之所以在那里成立，是因为那些模组的焊盘线几乎贴着板边，
`[板边, cy-back]` 恰好是一条窄缝。

`esp32-usbc` 的模组离板边远，同一公式给出 **224 mil** 的带子 —— 那不是窄缝，
而是整段天线区加模组本体下方，里面本就有走线与铺铜。
实测后果（同一次 build-board，1084.1s）：

| 读数 | 无禁区 211552 | 有 224mil 禁区 231232 |
|---|---|---|
| DRC 叶子 | 4 | **125** |
| fabcheck 阻断 | 1 | **2**（多出 `antenna.keepout.copper`，带内 152 个铜图元） |

## 判据

把「已实测安全」与「已实测有害」两头的数都写进闸门，让**下一次**有人想加禁区时
先撞到这条线，而不是靠记得。

- 安全：8 / 8 / 10 / 10 / 10 / 15 / 15 mil（7 个配置，均在真实产物的 why 字段有实证）
- 已知有害：**240 mil**（`mic-esp32s3-v5` 的 why：DRC 叶子 62 vs 10mil 版 33）
- 本仓库实测有害：**224 mil**（本次：DRC 叶子 125 vs 无禁区 4）
- 未知档：98 mil（`AI_闭环步进驱动板_58pha76`，只有 1 份产物，未做 A/B）

所以：高度 > 64 mil 的禁区，必须在设计文件里带 `_whyHeightVerified`
（说明做过 A/B 并给出前后叶子数），否则退 1。
阈值取 64 而非贴着 15，是为了不把那个 98 mil 的历史配置直接判红 ——
它没有 A/B 证据，但也没有证据说它有害。对「证据不足」用「要求补证据」，不用「判坏」。
"""
import io

P = 'test/antenna-keepout-geometry.mjs'
s = io.open(P, encoding='utf-8').read()

ANCHOR = """  // ④ allowDesignators 必须含模组
  const allow = (K.allowDesignators || []).map(String);"""
assert s.count(ANCHOR) == 1, '锚点不唯一: %d' % s.count(ANCHOR)

NEW = """  // ④ 禁区高度必须在实测安全范围内（或带 A/B 证据）
  //
  // 这条判据来自一次**失败**：我给 esp32-usbc 加了 224 mil 高的禁区，
  // DRC 叶子从 4 涨到 125（31×），fabcheck 阻断从 1 涨到 2。
  //
  // 实测两头的数：
  //   安全 8/8/10/10/10/15/15 mil —— 7 个配置，真实产物 why 字段有实证
  //   有害 240 mil —— mic-esp32s3-v5 的 why：DRC 叶子 62 vs 10mil 版 33
  //   有害 224 mil —— 本次：DRC 叶子 125 vs 无禁区 4
  //   未知 98 mil —— AI_闭环步进驱动板_58pha76，1 份产物，无 A/B
  //
  // 阈值 64 mil：不把那个 98 mil 的历史配置直接判红（无证据说它有害），
  // 而是要求「高度超过 64 就给 A/B 证据」。对证据不足用「要求补证据」，
  // 不用「判坏」—— 后者会让闸门变成猜。
  const bandH = K.y1 - K.y0;
  const HEIGHT_SAFE_MAX = 64;
  if (bandH > HEIGHT_SAFE_MAX) {
    const verified = Boolean(K._whyHeightVerified);
    if (!verified) {
      bad(`${design} 禁区高度`, `${bandH} mil > ${HEIGHT_SAFE_MAX} mil，且无 _whyHeightVerified`
        + ' —— 实测反例：224 mil 带子让 DRC 叶子从 4 涨到 125、fabcheck 阻断 +1。'
        + ' 高带子会把走线/铺铜圈进 NO_WIRES/NO_POURS 区域。'
        + ' 要么收窄到板边窄缝（实测安全值 8–15 mil），要么做 A/B 并在设计里写 _whyHeightVerified');
    } else {
      console.log(`  ${C.yellow}注意${C.reset} ${design} 禁区高 ${bandH} mil（> ${HEIGHT_SAFE_MAX}）`
        + ` 带 A/B 证据: ${String(K._whyHeightVerified).slice(0, 90)}`);
    }
  }

  // ⑤ allowDesignators 必须含模组
  const allow = (K.allowDesignators || []).map(String);"""

s = s.replace(ANCHOR, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已加「禁区高度」判据（阈值 64 mil，超限需 A/B 证据）')
