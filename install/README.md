# pcb-auto 安装

装到 `~/.pcb-auto`（Windows `%USERPROFILE%\.pcb-auto`），可用 `-InstallDir` / `--install-dir` 改。

## 一键安装

```powershell
# Windows（PowerShell 5.1 与 7 都行）
pwsh -NoProfile -File install/install.ps1
```

```bash
# macOS / Linux
bash install/install.sh
```

两条命令都从最新 GitHub Release 取 `SHA256SUMS.txt` 与 `pcb-auto-<version>.tgz`。`--version 1.3.0` 钉版本，`--from <目录|tgz>` 用本地发布资产（离线/内网）。网络兜底：`PCB_AUTO_GITHUB_PROXY=https://.../`（支持 `{url}` 占位；只保可用性，摘要始终以 SHA256SUMS.txt 为准）。

## 先体检再装

`install.ps1 -Check` / `install.sh --check` 只读不写：打印目标目录、发现的版本、SHA256 是否匹配、归档结构、node 版本，然后退出。

## 校验和与版本对账

- `node tools/pack-release.mjs` 生成 `dist/pcb-auto-<version>.tgz` 与 `dist/SHA256SUMS.txt`（`<sha256>  <文件名>`，带 `# version:` 行与生成时刻）。
- 安装顺序固定：**取 SHA256SUMS.txt → 算 SHA256 比对 → 才解包替换**。哈希不符退 1，已装内容一个字节不动。
- 装完再对账：`package.json` 的 version 必须等于 SHA256SUMS 的版本，且 `node cli/pcb.mjs list` 必须退出 0 并返回 `ok:true`；任一不合退 1，不宣称成功。
- 退出码：`0` 装好 / `1` 校验或版本不符 / `2` 环境问题（无 node、无网络、参数错）。
- `PCB_AUTO_PRESERVE=1`：保留已存在的本地文件；`package.json` 例外（发布元数据，不刷新会让版本对账说谎）。

## PATH

默认**不动** PATH，只打印该加的那一行。`-AddToPath` / `--add-to-path` 才加，且只加用户级（Windows 用户 PATH；`~/.bashrc`、`~/.zshrc`），从不碰机器级 PATH。

## 19 个客户端的接入配置

```bash
node install/install.mjs --list    # 19 个客户端 + 验证等级
node install/install.mjs           # 打印各家的 MCP/插件片段（默认不写盘）
node install/install.mjs --write   # 只写项目内配置，写前备份
```

## 跨平台能力边界（op × EDA）

| op | 需要 EDA？ | 还需要 | 哪能跑 |
|---|---|---|---|
| `idea-to-design` | 否 | Node ≥18.17 | 任何系统 |
| `fabcheck` | 否 | Node ≥18.17 | 任何系统 |
| `census` | 否 | Python 3 | 任何系统 |
| `verify` | 否 | pwsh 7 + Python 3 | 装了 pwsh 的系统 |
| `doctor` | 否 | Node ≥18.17 | 任何系统（EDA/WMIC 相关项会如实报缺失） |
| `build` | **是** | pwsh 7 + LCEDA Pro 4.1.111 | **仅 Windows** |

**装得上 ≠ 能画板。** 安装脚本只证明「包能跑」，不证明 `build` 能跑；`build` 在无 EDA 的机器上退 2（没能运行），不是退 1（跑完但没全绿）。发布包不带 `node_modules`：在安装目录跑一次 `npm install` 只装 `acorn`/`eslint-scope` 两个开发依赖，`doctor` 的契约闸门项才会变绿（不装则该两项报 blocker，其余 op 不受影响）。

## 包里有什么（白名单）

`core/ cli/ mcp/ plugin/ install/ tools/ .claude-plugin/ docs/*.md examples/` + 根文档 + `package.json` `capabilities.json` `llms.txt`。`test/`、`designs/` 语料、`out/<产物>`、`video/`、`api/`、`node_modules/` 不进包。

`scripts/` 与根 `run-all.ps1`/`verify-delivery.ps1` 是**运行必需**、不是源码快照：`build` 由 `run-all.ps1` 调度，`idea-to-design`/`fabcheck` 直接调 `scripts/` 里的实现，缺了对应 op 会 ENOENT。同理按单文件纳入 `designs/_catalog.json`（`idea2design.js` 的器件目录）与 `out/_probe/fab-census.py`（`census` 的量具）。
