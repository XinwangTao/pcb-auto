# Agent 入口 · 怎么把 pcb-auto 接进你的客户端

操作只在一处实现（[`core/ops.mjs`](../core/ops.mjs)），下面全是薄壳 —— 所以不存在「文档说 A、插件做 B」。
每个入口给一条**可自己跑**的验证命令；判据是退出码，不是「看起来装好了」。**操作集合以 `node cli/pcb.mjs list` 为准**（它会演进）。

| 接入方式 | 适合谁 | 入口 | 验证（期望退出码） |
|---|---|---|---|
| **CLI** | 任何能执行命令的 Agent / 人（最兜底） | [`cli/pcb.mjs`](../cli/pcb.mjs) | `node cli/pcb.mjs list` → **0** |
| **MCP 服务器** | 任何 MCP 客户端（Cursor / Zed / Codex CLI / VS Code / Claude Desktop…） | [`mcp/server.mjs`](../mcp/server.mjs)、[`.mcp.json`](../.mcp.json) | 下方 A → **0** |
| **DSH 插件** | DeepSeek Harness | [`plugin/`](../plugin/)（Cordis bundle） | `node test/plugin-harness.mjs` → **0** |
| **Claude Code 插件** | Claude Code | [`.claude-plugin/`](../.claude-plugin/) | `claude plugin validate .claude-plugin/marketplace.json` → **0** |
| **Skill 包** | 支持 Agent Skills 的客户端 | [`.agents/skills/pcb-auto/SKILL.md`](../.agents/skills/pcb-auto/SKILL.md) | 下方 B → **0** |
| **llms.txt** | 只要能读文件的模型 | [`llms.txt`](../llms.txt) | 下方 C → **0** |

```bash
# A. MCP：stdio 握手。stdout 应含 "serverInfo":{"name":"pcb-auto"
'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}' | node mcp/server.mjs

# B. Skill 包：frontmatter 里必须有 name: pcb-auto 与非空 description
node -e "const t=require('node:fs').readFileSync('.agents/skills/pcb-auto/SKILL.md','utf8');process.exit(/^name: pcb-auto$/m.test(t)&&/^description: /m.test(t)?0:1)"

# C. llms.txt：机器入口文件必须有 Operations 段
node -e "process.exit(require('node:fs').readFileSync('llms.txt','utf8').includes('## Operations')?0:1)"
```

**共同前提**：Node ≥ 18.17（`AbortSignal.any`）；`build` 另需 Windows + 嘉立创 EDA Pro 4.1.111；
`census` 需 Python 3；`verify` 需 `pwsh` 7 + Python 3。完整矩阵见 [`docs/SUPPORT.md`](SUPPORT.md) 与 [`docs/REPRODUCE.md`](REPRODUCE.md)。
**接上之后先自检**：`node cli/pcb.mjs doctor` → **0** 就绪（只读、秒级；`1` = 有阻塞项，看 `blockers`；`2` = 没能测）。

**退出码三态**（所有入口一致）：`0` 通过 / `1` 判定为否（**这是结果，不是错误**）/ `2` 调用错误或没能测量。
「能不能下单」只认 `fabcheck` 的退出码，不是 `_run.json.ok`。

**更多客户端的配置片段**：`node install/install.mjs --list` → **0**（19 个客户端；默认只打印不写盘）。

**边界**：只支持嘉立创 EDA 一家；`build` 仅 Windows；**没有任何一块板被真正制造过**（全部是文件层面的「可打样」判断）。
