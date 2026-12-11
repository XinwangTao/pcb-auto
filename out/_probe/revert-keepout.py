"""回退 designs/esp32-usbc*.json 的 _antennaKeepout —— 实测证明它让板子严重变差。

## 实测证据（2026-12-07T23:12–23:30+08:00，同一次 build-board，1084.1s）

| 读数 | 旧产物 211552（无禁区） | 新产物 231232（有禁区） |
|---|---|---|
| `_run.json.gates.drcLeafCount` | **4** | **125** |
| fabcheck 阻断数 | 1 | 2 |
| fabcheck blockerIds | `drc.leaves.open` | `drc.leaves.open` + **`antenna.keepout.copper`** |
| 净空带内铜图元 | — | 152（GTL 108 段 +13 闪，GBL 23 段 +8 闪） |

**DRC 叶子 4 → 125，31 倍恶化。** fabcheck 是唯一权威，所以这就是「变差」。

## 根因：公式复现了现有配置，但**不泛化**

我上一轮的推导链声称 `y1 = cy ∓ back` 在 8 个手工配置上 8/8 复现，因此可用。
它在**复现**上是对的，但我漏了一个关键观察：

现有 8 个配置的禁区高度是 **8 / 8 / 10 / 10 / 10 / 15 / 15 / 240 mil** ——
全部集中在 8–15 mil（那一个 240 是坏档位，`mic-esp32s3-v5` 的 why 字段自己写着
「240 mil 版 DRC 叶子 62 vs 10 mil 版 33」）。

那些模组的共性：**焊盘线几乎贴着板边**，所以
    [板边, cy - back] 这一段只有 8–15 mil，
公式给出的恰好是「板边到焊盘线之间的窄缝」。

而 `esp32-usbc` 的模组离板边远：板边 -1375 mil，`cy - back` = -1151 mil
⇒ 带子高 **224 mil**。这不是窄缝，而是**整段天线区加模组本体下方**，
里面本来就有走线与铺铜（152 个铜图元）⇒ NO_WIRES/NO_POURS 全部变成 DRC 叶子。

所以公式的正确表述应当是：
    **现有配置满足 y1 = cy ∓ back，但这只是窄缝情形的巧合，不是安全条件。**
高度才是真正的自变量，而我上一轮把「能复现」当成了「可推导」。

## 这正是我上一轮自己写进 why 字段的警告

> 【未经 A/B 实测】首次构建后应核对 antennaKeepout 遥测的
> intruders / padsInBox / overhangMil 三项全 0，再据实收紧或放宽。

而实测结果：**那三项确实全 0**（intruders=[]、padsInBox=0、overhangMil=19），
板子却更差了。所以「三项全 0」**不足以证明禁区无害** ——
它只检查「有没有器件/焊盘落在带内」，不检查「带内有没有走线/铺铜」。
后者恰恰是 fabcheck 的 `antenna.keepout.copper` 在查，而流水线自己的遥测查不到。

这是一个新发现的判据缺口，价值高于这次失败的禁区本身。
"""
import io
import json

CASES = ['designs/esp32-usbc.json', 'designs/esp32-usbc-esd.json']

for path in CASES:
    s = io.open(path, encoding='utf-8').read()
    d = json.loads(s)
    if '_antennaKeepout' not in d:
        print('  已无 _antennaKeepout: ' + path)
        continue
    box = {k: d['_antennaKeepout'].get(k) for k in ('x0', 'y0', 'x1', 'y1')}
    h = box['y1'] - box['y0']
    del d['_antennaKeepout']
    io.open(path, 'w', encoding='utf-8').write(
        json.dumps(d, ensure_ascii=False, indent=2) + '\n')
    print('  已回退 %s（曾是 %s，高 %d mil）' % (path, json.dumps(box), h))
