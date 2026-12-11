"""缩小 ABS-COORD-BASELINE：15pl29e 已相符，登记项过期。

## 为什么必须删

第 73 道闸门有防腐烂判据③：登记了但现已相符 ⇒ 提示缩小基线。
本轮 15pl29e 重新构建后产物 1750×1375 = 声明 1750×1375，**已相符**。

留着它会让下一次真正的坐标失效被「哦这个我知道」掩盖。
**声明式基线的价值全在于「它只包含还没解决的东西」。**

参数化基线由闸门自己提示，这里照做并记录原因。
"""
import io
import json

P = 'docs/ABS-COORD-BASELINE.json'
j = json.loads(io.open(P, encoding='utf-8').read())

assert 'AI_ESP32_C3_最小系统_15pl29e' in j['known'], '基线里没有 15pl29e？'

removed = j['known'].pop('AI_ESP32_C3_最小系统_15pl29e')

# 更新注释里的分母
j['_comment'] = [
    '声明式基线：这些设计的产物板尺寸与声明板尺寸不一致，导致 _placement / _antennaKeepout / _copperVoids 的绝对坐标失效。',
    '为什么用基线而不是直接修：根因在重试阶梯 expand-1.25x —— 它改变板尺寸，却没有任何代码去变换绝对坐标。',
    '修它要动 pipeline3.js 的重试规划（expand 时同步变换所有坐标），风险高、需要多次构建验证，不在本版范围。',
    '本条基线的作用：让已知的失效**不淹没新出现的失效**，同时在项修好后提示缩小基线。',
    '测量：2026-12-08T03:10+08:00，分母 = designs/ 里声明了绝对坐标的 8 个设计。',
    '2026-12-08T03:05 移除 AI_ESP32_C3_最小系统_15pl29e —— 重新构建后产物 1750×1375 = 声明，板尺寸已相符。',
    '  注意：那次构建通过的原因不是 expand 修好了，而是它这次走了 smart-fit 没走 expand（见 docs/ENCLOSURE.md §9.18）。',
    '  所以这条设计随时可能再次走进 expand 分支 —— 闸门会继续盯它。',
]

io.open(P, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2) + '\n')
print(f'  已移除 15pl29e 的登记（原原因: {removed["why"][:50]}...）')
print(f'  剩余登记: {list(j["known"].keys())}')

back = json.loads(io.open(P, encoding='utf-8').read())
assert len(back['known']) == 1
