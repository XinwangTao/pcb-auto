r"""更新叶子类型基线：新产物 Mic_V4-104825 的实测数字。

## 变化

修复失败分支后重跑 Mic_V4（2026-12-08T10:48），得到新产物：

```
ESP32S3_Wireless_Mic_V4-20261208-104825   ok=false   leaf=3
byType: {
  "Clearance Error | SMD Pad to Track": 1,
  "Clearance Error | Slot Region to Track": 2      ← 仍在，目标第一条未关闭
}
```

对比修复前的 `-094323`（leaf=6，4 种类型）：
`Track to Track` 与 `Track to Via` 这次没有出现 —— **但那是布线器每次运行结果不同的抖动，
不是「修好了」**。两次都是 unpinned 的自愈阶梯，走的板尺寸档位也未必相同。

## 为什么这对基线重要

基线里的 `knownOpen` 要写**实测数字**，且必须注明「这是某一次运行的读数」。
把 `Track to Track` / `Track to Via` 从 baseline 删掉会是错的：
它们在上一次运行里出现过，仍属已知未修，只是这次没复现。

**「这次没出现」不等于「不会出现」** —— 这正是 §9.33 「证据弱」那条教训的延伸。

## 同时记录一个关键验证

`artifactsFormat` 从 `null` 变成 `false`：

| 产物 | artifactsFormat | 语义 |
|---|---|---|
| Mic_V4-094323（修复前） | `null` | 没测到 |
| Mic_V4-104825（修复后） | `false` | 测了，不过 |

从「没测到」变成「测了不过」——**这是真相，不是退步**。
`exit 2`（没能测量）变成 `exit 1`（测过且不通过），语义正确了。
"""
import io
import json

P = 'docs/LEAF-TYPES-BASELINE.json'
j = json.load(io.open(P, encoding='utf-8'))

# 更新 as-of 与分母
j['_asOf'] = '2026-12-08T11:1x+08:00'
j['_denominator'] = ('2 个新语料产物（Mic_V3-073410 / Mic_V4-104825）/ 82 个带 drcLeaves 的产物。'
                     '注意：Mic_V4 有两次新语料产物（-094323 与 -104825），'
                     '它们分别在不同板尺寸档位上运行，叶子构成不同 —— 这是布线器抖动，不是修复。')

# 更新 Slot Region 的证据（改为最新产物）
for x in j['knownOpen']:
    if x['type'] == 'Clearance Error | Slot Region to Track':
        x['why'] = (
            '**目标「已知待修」第一条，实测确认未关闭，两次独立构建都复现**。'
            '(a) 2026-12-08T09:43 重跑 designs/mic-esp32s3-v4.json → '
            'Mic_V4-20261208-094323，此类型 2 条（总 6 条叶子）；'
            '(b) 2026-12-08T10:48 修复失败分支后重跑同一设计 → '
            'Mic_V4-20261208-104825，此类型**仍 2 条**（总 3 条叶子）。'
            '目标原文「leaf 2/4」与此吻合。')
        x['measuredAt'] = '2026-12-08T11:10+08:00'
        x['evidence'] = ('out/ESP32S3_Wireless_Mic_V4-20261208-094323/_log.json 与 '
                         'out/ESP32S3_Wireless_Mic_V4-20261208-104825/_log.json 的 drcLeaves.byType')
    elif x['type'] == 'Clearance Error | Track to Via':
        x['why'] = ('Mic_V4-094323 上有 2 条；**同设计重跑到 -104825 时未出现** —— '
                    '这是布线器每次运行的抖动，不是修复。仍属已知未修。')
        x['measuredAt'] = '2026-12-08T11:10+08:00'
        x['evidence'] = 'out/ESP32S3_Wireless_Mic_V4-20261208-094323/_log.json'
    elif x['type'] == 'Clearance Error | Track to Track':
        x['why'] = ('Mic_V4-094323 上有 1 条；**同设计重跑到 -104825 时未出现** —— '
                    '抖动，不是修复。§9.30 已证净距类里一部分是结构性无解。')
        x['measuredAt'] = '2026-12-08T11:10+08:00'
        x['evidence'] = 'out/ESP32S3_Wireless_Mic_V4-20261208-094323/_log.json'
    elif x['type'] == 'Clearance Error | SMD Pad to Track':
        x['why'] = ('Mic_V3-073410 有 6 条、Mic_V4 两次产物各有 1 条（-094323 与 -104825 都复现）。'
                    '§9.28 已证 186 条 DRC 违规里 50.0% 是真短路。**唯一两次都复现的 SMD 类**。')
        x['measuredAt'] = '2026-12-08T11:10+08:00'
        x['evidence'] = ('out/ESP32S3_Wireless_Mic_V3-20261208-073410/_log.json、'
                         'Mic_V4-094323、Mic_V4-104825')

j['_jitterNote'] = (
    '布线器每次运行结果不同：Mic_V4 同一设计两次构建的叶子构成不同（-094323: 6 条 4 类；'
    '-104825: 3 条 2 类）。所以「某类型这次没出现」**不许读成已修**。'
    '判定「是否已修」必须看多次构建的并集，而不是一次投影。')

io.open(P, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2) + '\n')
print('  ✓ 基线已更新（含抖动说明）')
j2 = json.load(io.open(P, encoding='utf-8'))
print(f"  mustBeZero {len(j2['mustBeZero'])} / knownOpen {len(j2['knownOpen'])}")
