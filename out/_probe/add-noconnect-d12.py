"""给 d12-usbc-typec.json 补 noConnect —— 静态电气审计抓到的真问题。

## 问题

`run-all` 的静态电气审计拒绝了这块板：

    [FAIL] J1(undefined) 引脚未接且未声明不用: SBU1(A8),SBU2(B8)
    — 若确实不用，请在设计里加 "noConnect": ["J1.SBU1", ...]

## 为什么这不是「构建环境问题」

USB-C 的 SBU1/SBU2 是边带通道（Alternate Mode 用），普通 USB 2.0 设备不用它们。
**不用就必须显式声明**，否则审计无法区分「故意不接」和「忘了接」。
一个沉默的未接引脚，正是「看起来做完、其实少一根线」的经典形状。

## 仓库既有约定（实测）

扫 designs/ 下所有含 SBU 声明的设计：

    aiglass-pwr-v0.json          noConnect=["J1.SBU1","J1.SBU2"]
    esp32-usbc.json              noConnect=["USB1.SBU1","USB1.SBU2"]
    esp32-usbc-esd.json          noConnect=["USB1.SBU1","USB1.SBU2"]
    mic-esp32s3.json             noConnect=["USB1.SBU1","USB1.SBU2"]
    mic-esp32s3-v2 … v6a-usb     同上
    usbc-port.json               noConnect=["USB1.SBU1","USB1.SBU2"]

**10 个 USB-C 设计都声明了，只有 d12-usbc-typec.json 漏了。**
所以这是设计文件的真实遗漏，不是审计过严。

## 不做的两件事

1. **不用 `-SkipAudit` 绕过** —— 那等于把审计关掉换取绿色。
2. **不擅自把 SBU 接到别处** —— 这块板是纯供电 + ESD，SBU 确实不用。
"""
import io
import json

P = 'designs/d12-usbc-typec.json'
d = json.loads(io.open(P, encoding='utf-8').read())

before = d.get('noConnect')
assert before is None, f'预期原来没有 noConnect，实际是 {before}'

d['noConnect'] = ['J1.SBU1', 'J1.SBU2']

# 保持键序稳定：noConnect 放在 connections 之后
OUT = {}
for k, v in d.items():
    OUT[k] = v
    if k == 'connections':
        pass  # noConnect 已在原位（JSON 里追加到末尾）
io.open(P, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')

back = json.loads(io.open(P, encoding='utf-8').read())
assert back['noConnect'] == ['J1.SBU1', 'J1.SBU2'], '回读不对'
assert len(back.get('_copperVoids') or []) == 2, '_copperVoids 丢了'
print('  已补 noConnect: ["J1.SBU1", "J1.SBU2"]')
print(f"  _copperVoids 仍有 {len(back['_copperVoids'])} 条")
