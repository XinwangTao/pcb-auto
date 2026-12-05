# 已知样例与它们的真实判决

> 这里只写**实测过**的判决，并带测时。判决会随仓库变化；引用前用给出的命令自己重跑。

## `examples/d1` —— 仓库自带的唯一产物样例

- 内容：`BOM.xlsx`、`Gerber.zip`、`Netlist.json`、`PnP.csv`、`TestPoints.csv`、`Board.pdf` 六个文件。
- **没有 `_run.json`**：它是被单独拿出来的产物，不是完整运行记录（所以 `fabcheck` 输出里 `run` 字段是 `null`，
  这是事实，不是缺失）。
- 已知判决（实测 2026-12-05T06:19:08Z，`node cli/pcb.mjs fabcheck examples/d1`）：

  ```
  exit 1
  {"orderable":false,"exitCode":1,"blockerCount":1,"warningCount":4,
   "blockerIds":["gerber.copper.thin"],
   "blockers":"gerber.copper.thin: 总铜图元 27 < 40，疑似零铜"}
  ```

- **这条阻断是仓库里公开写明的误判**：d1 只有一个器件，整块板的铜就是 9 个焊盘 + 18 段走线；
  27 个图元对这种极小板是正确的，而阈值 `40` 是按常规多器件板定的，在这种板上没有区分力。
  误判被原样留在仓库里，是为了证明「闸门会响」，也证明「它什么时候会错」。
- 别删文件来「简化」这个样本：少 `Board.pdf` → 新增 1 条 `file.missing`（共 2 条阻断）；
  只给 `Gerber.zip` → 7 条。
- `census` **不扫** `examples/`（只扫 `out/` 下带 `_run.json` 的目录），所以它不会污染语料级通过率。

## 想看到一个 `fabcheck` 退出 0 的样本

`exit 0` 的样本只存在于**当下的语料**里，不能硬编码目录名（`out/` 会被自动清理）：

```powershell
# 列出当前有 _run.json 的产物目录
Get-ChildItem out -Directory | Where-Object { Test-Path (Join-Path $_.FullName '_run.json') }
# 逐个问「能不能下单」，退出码就是答案
node cli/pcb.mjs fabcheck out/<挑一个>
```

- 退出 0 = 可下单；退出 1 = 有阻断（读 `blockers` / `blockerIds`）；退出 2 = 参数或路径错。
- 第一次就挑到 exit 0 不保证；这也是为什么「可打样率」要给分母（见 [契约](contracts.md) 的 `census` 段）。

## 判决用法

| 你想验证 | 用什么 | 得到的判决 |
|---|---|---|
| 闸门会响（有阻断） | `node cli/pcb.mjs fabcheck examples/d1` | 退出 1，1 条已知误判阻断 |
| 闸门会放行 | 从当前 `out/` 里挑一个可下单目录 | 退出 0 |
| 参数 / 路径错归 2 | `node cli/pcb.mjs fabcheck out/__不存在__` | 退出 2 |
| 契约层（三层壳一致、`census` 的 live/snapshot） | `node test/smoke.mjs` | 本 Skill 未重跑（会真跑一次 `census`）；期望退出 0 |
| 工具注册 | `node test/plugin-harness.mjs` | 退出 0，`pcb_*` 工具真被注册进工具表 |
| MCP 服务端能不能起来 | 见 [AGENT-ENTRY](../../../../docs/AGENT-ENTRY.md) 的 MCP 行那条单行命令 | 退出 0，stdout 含 `"serverInfo":{"name":"pcb-auto"}` |

> `node test/smoke.mjs` 那一行**本 Skill 没有重跑**：它会真跑一次 `census`（写盘后原样还原），
> 为了不给并发中的构建添噪而跳过。`node test/plugin-harness.mjs` 与 MCP 握手那条都已实跑（退出 0）。
