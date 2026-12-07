# 五个修复补丁：结论、合并状态、还差什么

这一轮针对 `mic-esp32s3-v5.json` 审出的 8 个问题，派了 5 个独立 Agent 分别核证与出补丁。
每条都要求"有数据表/页面 URL 支撑，否则说没核实"，并且**允许推翻我最初的判断**——其中两条确实推翻了。

| 文件 | 领域 | 结论 | 合并进 v6a |
|---|---|---|---|
| `power.json` / `.md` | 3V3 供电 | **推翻了原判断**：不是峰值电流不够，而是缺一颗数据表强制要求的 10 µF + AMS1117 的热限 | ✅ 1 颗电容 |
| `i2c.json` / `.md` | I2C 上拉 | **原判断成立**：`C2912107` 是裸 MPU-6050 die，必须外置上拉；10 kΩ 够 | ✅ 2 颗电阻 |
| `usb.json` / `.md` | USB ESD | 加 `USBLC6-2SC6` 一颗钳位三条线；拒绝 TVS/保险丝/串阻（各有数字理由） | ✅ 1 颗 |
| `minor.json` / `.md` | LED / 按键 | R1 1 kΩ→100 Ω；三个按键加上拉；**不加**硬件防抖 | ✅ 1 改 + 3 颗 |
| `battery.json` / `.md` | 电池 + 充电 | **推翻了前提**：AMS1117 在 1S 上不能稳压，必须换降压升压 | ❌ 见 `BATTERY-PLAN.md` |

## 合并结果

`merge_v6a.py` 产出 **`mic-esp32s3-v6a-usb.json`**：28 → **35 个器件**，115 → **133 条连接**，29 个网络。
脚本自带断言（退化为非零即失败）：

- 没有引脚被接两次；没有连到不存在的器件；**没有单脚网**；
- USB 重连必须让 ESD 阵列真正串在中间：`USB_DP={U1.14,U6.1}`、`USB_DP_CONN={A6,B6,U6.6}`、
  `USB_DN={U1.13,U6.3}`、`USB_DN_CONN={A7,B7,U6.4}` —— 只改一半触点会留下**绕过钳位的直通路径**，
  而 DRC 不会报错，所以这条必须由断言守；
- 每个"声称加了"的器件存在且值正确（C11=10µF / R6,R7=10k / U6=USBLC6-2SC6 / R1=100R / R12-14=10k）。

跑出来：

```
components: 28 -> 35
connections: 115 -> 133
nets: 29
3V3 members: 23
all assertions passed
```

流水线的**静态电气审计**也过了（引脚合法性 / 网络完整性 / 电源来源 / IC 接地）——

```
[pcb-auto] 静态电气审计通过（引脚合法性 / 网络完整性 / 电源来源 / IC 接地）
```

## 但 EDA 侧构建没跑成：环境问题，不是设计问题

```
[pcb-auto] 尝试 [smart-fit] 板框 1300x3700 mil
[pcb-auto] 信封错误：{"code":"EXECUTION_ERROR","message":"createProject failed after 5 attempts"}
[pcb-auto] 尝试 [expand-1.25x] 板框 1625x3700 mil
[pcb-auto] 信封错误：{"code":"EXECUTION_ERROR","message":"createProject failed after 5 attempts"}
→ exit=2
```

按本仓 `AGENTS.md` 的退出码契约，**2 = 环境问题**（0 通过 / 1 发现失败 / 2 没能测量）。
它失败在 `createProject` 这一步——**连工程都没建起来，设计 JSON 还没被导入**，所以这不是 v6a 的
DRC 结论，也不能读成"v6a 有问题"。LCEDA Pro 那个实例 11:59 起就没有重启过（已 7.5 小时，
期间跑过多次流水线），本仓 `2026-11-25-LCEDA进程泄漏拖垮无人值守` 记过同类症状。

**下一步**：重启 LCEDA Pro 后重跑

```powershell
cd pcb-auto
.\run-all.ps1 -Design designs\mic-esp32s3-v6a-usb.json
```

判可下单性只看 `fabcheck` 的退出码，**不看 `_run.json.ok`**（本仓 `AGENTS.md` 三条不许之二）。

## 两条值得单独记住的副产物

1. **`C2912107` 是裸 MPU-6050 die（QFN-24 4×4 + EP），不是 GY-521 那种模块。** 依据：LCSC 官方
   EDA 库记录（`package: QFN-24_L4.0-W4.0-P0.50-BL-EP2.7`、25 个焊盘、脚名逐条）＋ 原厂
   `PS-MPU-6000A-00 Rev 3.4` 引脚表逐脚一致；包围盒实测 189×205 mil。所以"板上没有 I2C 上拉"
   是**真缺陷**而不是视觉误判。
2. **本板 SCL=GPIO8、SDA=GPIO9，与 Arduino `esp32s3` 默认的 SDA=8/SCL=9 正好相反。** 写固件时
   必须 `Wire.begin(9, 8)`，否则总线不上。这条已同步到 `esp32s3-mic-sim/README.md`。

## 已知未核实（不要当成已完成）

- `TPS63031` 的 SON-10 引脚序号（TI 的 HTML 阅读器是 JS，PDF 抓不到）→ 电池版**阻塞在这一步**；
- 电芯尺寸与壳体机械（需内宽 ≥36 mm）；
- 各补丁里的立创商品页对 `C2832146` / `C2875567` / `C2912107` 均 404（属 LCEDA 私有库），
  投产前需换可订购编号；
- 走线长度、真实板厚/层叠对 I2C 上升时间的影响（补丁用估算 Cb≈21 pF）；
- 电芯保护板（TP4056 不管放电侧保护）。
