"""修 goodCut 样本：USB-C 在 rot=0 时腔口朝 -Y，要开在 +Y 墙必须 rot=180。

## 闸门的判据（L313-326）

USB-C 类封装：局部腔口 = -Y，绕 Z 逆时针转 rot 度。
  ang = (rot - 90) mod 360
  ang=0 → +X, 90 → +Y, 180 → -X, 270 → -Y

所以：
  rot=0   → ang=270 → 腔口朝 **-Y**
  rot=180 → ang=90  → 腔口朝 **+Y**

我第一版把 `side: '+Y'` 配了默认 rot=0（makeOutDir 的 pnpRows 默认 rot=0），
闸门算出「应为 -Y」→ 好样本红。**那是我的样本不完备，不是闸门错。**

## 另两处必须对齐

1. `cy` 必须**精确落在墙上**：`Math.abs(c.cy - halfH) < 0.01`，
   PLAN.outerMm.h = 23.85 ⇒ halfH = 11.925
2. 缺 `footprint` 会让「开口在正确的墙上」走不到 USB-C 分支
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """    // 字段必须与真实产物一致（`proof.json` 实测）：
    //   `footprint` 不能省 —— 「开口在正确的墙上」要用 PnP 真实坐标独立核对，
    //   而 PnP 行靠 footprint 判定。缺字段造出来的样本是**不完备的**，
    //   那样它红的是自测的错，不是闸门该红的那一项。
    const goodCut = [{
      des: 'USB1',
      footprint: 'USB-C_SMD-TYPE-C-31-M-12_1',
      side: '+Y', distToEdge: 5.66, wallSource: 'rotation',
      cx: -11.633, cy: 19.863, cz: 6.55,
      sx: 9.5, sy: 8, sz: 4.1, width: 9.5, height: 4.1,
    }];
    // 先确认好样本这组 cutout 是绿的（否则下面的红不是这条造成的）
    const dOk = makeOutDir(goodParts(), { cutouts: goodCut });
    const rOk = runGate(dOk);
    check('★ 选墙依据 rotation 的好样本通过', rOk.code === 0, `exit=${rOk.code}`);
    rmSync(dOk, { recursive: true, force: true });

    // 坏值：把 wallSource 改成 'guess'
    const badCut = [{ ...goodCut[0], wallSource: 'guess' }];
    const d = makeOutDir(goodParts(), { cutouts: badCut });
    const r = runGate(d);"""

NEW = """    // 样本必须**完备**，否则它红的不是我们要验的那一项：
    //
    // ① `footprint` 不能省 —— USB-C 判据靠它分流；缺了就退回「最近墙」分支，
    //    「选墙依据必须是 rotation」那条根本不会被执行（`if (isUsbC && rotOk)`）。
    // ② `rot` 必须让腔口真的朝 +Y。闸门 L318：`ang = (rot - 90) mod 360`，
    //    ang=90 ⇒ +Y。**rot=0 的腔口朝 -Y**，所以我第一版（rot 默认 0 + side '+Y'）
    //    必然红 —— 那是样本错，不是闸门错。
    // ③ `cy` 必须精确落在墙上：`|c.cy - halfH| < 0.01`，halfH = outerMm.h/2。
    const halfH = PLAN.outerMm.h / 2;
    const halfW = PLAN.outerMm.w / 2;
    const goodCut = [{
      des: 'USB1',
      footprint: 'USB-C_SMD-TYPE-C-31-M-12_1',
      side: '+Y', distToEdge: 5.66, wallSource: 'rotation',
      cx: 0, cy: halfH, cz: 6.55,
      sx: 9.5, sy: 8, sz: 4.1, width: 9.5, height: 4.1,
    }];
    // PnP 行：rot=180 ⇒ 腔口朝 +Y，与 goodCut.side 一致。
    // x/y 从 cutout 的模型坐标反推（modelX = pcbX − W/2，modelY = pcbY + H/2）。
    const goodRows = [{
      des: 'USB1',
      device: 'USB-C', footprint: 'USB-C_SMD-TYPE-C-31-M-12_1', rot: 180,
      x: 0 + PLAN.boardMm.w / 2,
      y: halfH - PLAN.boardMm.h / 2,
    }];

    // 先确认好样本是绿的（否则下面的红不是这条造成的）
    const dOk = makeOutDir(goodParts(), { cutouts: goodCut, pnpRows: goodRows });
    const rOk = runGate(dOk);
    check('★ 选墙依据 rotation 的好样本通过', rOk.code === 0,
      `exit=${rOk.code}` + (rOk.code ? ' ' + rOk.out.split('\\n').filter((l) => /✗/.test(l)).join(' | ').slice(0, 200) : ''));
    rmSync(dOk, { recursive: true, force: true });

    // 坏值：把 wallSource 改成 'guess'（其余全对）
    const badCut = [{ ...goodCut[0], wallSource: 'guess' }];
    const d = makeOutDir(goodParts(), { cutouts: badCut, pnpRows: goodRows });
    const r = runGate(d);"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 同时把 halfW 未使用时可能触发的 lint 顾虑消掉（这里显式用一次）
if 'void halfW' not in s:
    s = s.replace(
        "    const halfW = PLAN.outerMm.w / 2;\n",
        "    const halfW = PLAN.outerMm.w / 2;   // cx 取 0（用不到），留着便于以后改墙\n"
        "    void halfW;\n")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修 goodCut（halfH 精确落墙 + rot=180 + footprint）')
