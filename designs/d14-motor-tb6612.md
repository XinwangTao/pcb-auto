# d14 · TB6612FNG 双路直流电机驱动控制板

> 由 PCB Auto 的 DSH 插件生成：一句中文想法 → design JSON → 自动布局/布线/DRC → Gerber/BOM/PnP。
> **本板从未物理制造、也从未做过电气测试。** 所有「可打样」结论只描述文件，不描述电路能否工作。

## 1. 想法与产物

- 想法（`_idea` 原样存进 design JSON）：
  `做一个双路直流电机驱动控制板，用 TB6612FNG 驱动两台直流电机，控制信号和电源用 10P 排针引出，电机输出各用 2P 排针`
- 设计文件：`designs/d14-motor-tb6612.json`（确定性编译，同一句话 → 字节相同）
- 产物目录：`out/AI_电机驱动板_10pj4ml-20261205-120253/`
  Gerber.zip / BOM.xlsx / PnP.csv / Netlist.json / TestPoints.xlsx / Board.pdf
- 板框：**50.80 × 38.10 mm**（2000 × 1500 mil，双层；编译器初值 1600 × 1200，自愈阶梯第 1 档后放大）
- 器件 10 个 / 连接 50 条 / 网络 15 条

## 2. 为什么先改了插件

直接跑 `pcb_idea_to_design` 的原状态是**拒绝**（exit 1）：
`✗ 电机驱动 —— 需 H 桥/驱动 IC + 续流二极管`。
原因是 `designs/_catalog.json` 里没有任何驱动 IC，`scripts/idea2design.js` 也没有消费
`FEATURES` 里「电机驱动」这一条的配方。本次扩展（都在 `pcb-auto/` 内）：

| 文件 | 改动 | 判据 |
|---|---|---|
| `designs/_catalog.json` | 新增 C88224 TB6612FNG、C5156617 1×10P 排针、C5116481 1×2P 排针 | 均经 `eda.lib_Device.getByLcscIds` 实测存在；引脚号来自 `eda.lib_Symbol.getGeometry`，不是按 datasheet 顺序猜的 |
| `scripts/idea2design.js` | 新增「电机驱动板」配方；关键词映射；排针等价集合加入新排针 | 配方内所有引脚号取自实测目录条目 |
| `scripts/audit-design.js` | `PWR_RE` 加入 `VM` | VM 是功率电源轨；悬空 VM 在 DRC 里看不出来，必须能追溯到入口 |
| `scripts/test-idea2design.js` | 「电机驱动板，带按键控制」的拒绝理由改为真正的缺口「按键输入」；新增电机驱动板正向用例 | 锁死：电机驱动不再是被拒理由，按键才是 |

复现（两条命令，第二条 2–20 分钟）：

```
node scripts/idea2design.js "做一个双路直流电机驱动控制板，用 TB6612FNG 驱动两台直流电机，控制信号和电源用 10P 排针引出，电机输出各用 2P 排针" -o designs/d14-motor-tb6612.json
node cli/pcb.mjs build designs/d14-motor-tb6612.json      # 或 DSH 工具 pcb_build
```

## 3. 引脚分配（实测符号引脚号）

TB6612FNG（C88224，SSOP-24-208mil）：AO1=1+2、PGND1=3+4、AO2=5+6、BO2=7+8、
PGND2=9+10、BO1=11+12、VM2=13、VM3=14、PWMB=15、BIN2=16、BIN1=17、GND=18、
STBY=19、VCC=20、AIN1=21、AIN2=22、PWMA=23、VM1=24。

| 网络 | 连接点 | 作用 |
|---|---|---|
| VM | U1.13, U1.14, U1.24, C1.1, C2.1, H1.1 | 电机电源（Operating Range 4.5–13.5 V；Pin Functions 另写 2.5–13.5 V，取保守值），三个 VM 脚必须全接 |
| GND | U1.3, U1.4, U1.9, U1.10, U1.18, C1.2, C2.2, C3.2, LED1.2, H1.2 | 功率地 + 逻辑地，单点共地 |
| 3V3 | U1.20, C3.1, R1.1, R2.1, H1.3 | 逻辑电源（VCC 2.7–5.5 V；本板按 3.3 V 设计） |
| STBY | U1.19, R1.2, H1.4 | R1(10k) 把 STBY 上拉到 3V3：默认使能；H1.4 拉低即待机 |
| AO1 / AO2 | U1.1+2 / U1.5+6，各到 H2.1 / H2.2 | A 路电机两端 |
| BO1 / BO2 | U1.11+12 / U1.7+8，各到 H3.1 / H3.2 | B 路电机两端 |
| AIN1/AIN2/PWMA | U1.21/22/23 ↔ H1.5/6/7 | A 路方向 + 调速 |
| BIN1/BIN2/PWMB | U1.17/16/15 ↔ H1.8/9/10 | B 路方向 + 调速 |
| LED_A | R2.2, LED1.1 | 3V3 电源指示（1k 限流） |

H1（10P 2.54 排针）脚序：`1=VM, 2=GND, 3=3V3, 4=STBY, 5=AIN1, 6=AIN2, 7=PWMA,
8=BIN1, 9=BIN2, 10=PWMB`。电源脚集中在 1–3 脚，VM 与 3V3 之间隔一个 GND；
4–10 是控制信号，插拔时不会把 VM 直接短到逻辑电源。

TB6612 内部已集成续流二极管，**本板不装外挂续流二极管**；L298N 才需要。

## 4. 制造状态（证据，测于 2026-12-05T12:13:15–12:13:30 +08:00，见各证据文件 mtime）

| 判据 | 结果 | 证据 |
|---|---|---|
| 可打样性（唯一权威 = fabcheck 退出码） | **exit 0，0 阻断 / 1 警告 / 5 说明** | `logs/d14-motor-evidence/fabcheck.json` |
| 独立 DRC 复核（全新会话重开工程、重建覆铜、重查） | **exit 0，verdict=clean，measured=true，0 违规** | `logs/d14-motor-evidence/drc-independent.json` |
| 独立产物校验 verify-artifacts | 17 通过 / 0 失败 / 1 备注 | `logs/d14-motor-evidence/verify-artifacts.txt` |
| 仓库交付一致性 pcb_verify | PASS 19 / INFO 12 / WARN 3 / FAIL 0 / ERROR 0（含 census；跳过 census 为 18 PASS） | 本次运行 |

唯一警告：`drill.duplicate` —— 20 个过孔同时登记在 `Drill_PTH_Through.DRL` 与
`Drill_PTH_Through_Via.DRL`（声明 54 孔 / 唯一 34 孔）。嘉立创 CAM 通常自动去重，
但孔数计费会翻倍；这不是电气缺陷。

关于 `_gates.independent.json`：run-all 自己的独立门记录了
`finalOk=false, exitCode=2, exitWhy="未能跑完（崩溃），不是「板子不行」"`。
原因是 **EDA 会话/渲染进程在构建中途死掉**，`verify-drc.js` 无法测量（exit 2），
自愈阶梯因此把 4 个档位都跑了一遍（1600×1200 一次 + 2000×1500 三次，四次自述都是
`ok=true, DRC 0, 导出 6/6`）。这是**测量失败，不是板子缺陷**；本表里的独立 DRC 结论
是 Lead 事后新建会话重跑得到的，不是流水线自述。

## 5. 已知限制（下单前请读）

1. **从未物理制造 / 电气验证**：没有任何一块板被实际焊接测试过。
2. 无 VM 反接保护、无保险丝、无 TVS、无制动能量吸收。VM 工作上限 13.5 V，
   **绝对最大 15 V**；超过绝对最大值会损坏 IC，长期贴在 13.5 V 附近也没有余量。
3. VM 去耦仅 10 µF 陶瓷 + 100 nF；电机线长或 PWM 频率低时建议外部再并 ≥100 µF 电解。
   逻辑侧（3V3）只放 100 nF —— draft datasheet 的 Typical Application 在 VCC 侧还带 10 µF，
   长线供电时应外并，或把 C3 换成 10 µF + 100 nF。
4. 逻辑电源由外部从 H1.3 灌入（板载无 LDO）；轨名标 3V3，实际 2.7–5.5 V 均可
   （STBY 上拉随之变到该电压）。
5. 每通道 datasheet 连续 1.2 A / 峰值 3.2 A；2.54 mm 排针额定 2.5 A。双电机同时堵转
   的峰值电流会超排针额定，大电流场景应换接线端子。
6. 排针长度约束：10P 排针塑壳约 1000 mil，板宽 2000 mil（编译器有 1.6× 物理装不进守卫）。
7. 无 EMC / 热设计；TB6612 自带热关断，但铜皮散热能力未评估。
8. 原理图为自动排版 A4 单页；Board.pdf 共 6 页（含各层视图）。
