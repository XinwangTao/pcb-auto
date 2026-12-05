# 闸门（跑哪些 / 怎么证明它们会红）

## 退出码三态（`test/` 下通用契约）

| 码 | 含义 | 处置 |
|---|---|---|
| `0` | 通过 | — |
| `1` | **发现了失败**（这是一个结论） | 去修被测对象 |
| `2` | **没能测量**（缺 git / python / pwsh、输入为空、JSON 坏） | 去修输入或环境 |

`2` 与 `1` 的处置完全相反，**不许合并**。任何枚举文件、调外部命令的测试，都必须把「跑不起来」归到 2；
统一入口是 `test/_git.mjs` 的 `gitLines()`，不要自己 `execFileSync('git', ...)`。

## 全量入口：`npm test`

- 执行 `package.json` 的 `scripts.test`（一串 `&&`）。**闸门数量会变，不要记数**，要复算：
  `node -e "console.log(require('./package.json').scripts.test.split('&&').length)"`。
- 本机完整跑要装测试依赖：`npm install`（`acorn` + `eslint-scope`）。
  **只 clone 不 install 会让契约闸门 `scripts/staticcheck.js` 静默跳过** —— 那是「闸门关了但没有一处会红」。
- 跑之前先看有没有人在跑：`Get-Content .pipeline.lock`（存在 = 有人在构建，EDA session 只有一份）。
- **不要**为验证文档改动而跑全量 `npm test`：它含 EDA / 长跑相关闸门。改文档就只跑下面的文档闸门。

## 分组

### 秒级、零 EDA（ubuntu CI 也跑这一组）

| 闸门 | 证明什么 |
|---|---|
| `test/syntax-gate.mjs` | 每个文件按**它真实的执行形式**能解析（`.js` 先 CommonJS、再包成 invoke 函数体、再 ESM） |
| `test/dev-path-scan.mjs` | 功能级文件里没有开发者本机痕迹，且豁免表没有失效条目 |
| `test/doc-refs.mjs` | 发布文档里每个 `文件:行号` 还能指到非空行，且 FAILURES 的分类表与口径对账一致 |
| `test/doc-links.mjs` | 已跟踪 md 里的每个本地链接都指向真实存在的文件 / 目录 |
| `test/doc-anchors.mjs` | `docs/FAILURES.md` 对 `pipeline3.js` 的行号引用「指得对」，不只是「指得到」 |
| `test/capability-gate.mjs` | `not_verified` / `not_implemented` 的能力不许出现在无人值守依赖链上 |
| `test/smoke.mjs` | 三层外壳把参数送到同一个实现、退出码语义一致、`census` 的 `live` / `snapshot` 分辨 |
| `test/plugin-harness.mjs` | `plugin/index.js` 被 `apply()` 后真往工具表里放下 `pcb_*` 工具 + 打包完整性 |
| `test/mutants.mjs` | `fabcheck` 的每条判据都能被一个具体故障点亮 |
| `node install/install.mjs --list` | 安装器自描述可跑（CI 也跑它） |

### 需要 `pwsh` 7 / `python` 3 或较长

- `gates.yml` 的口径：有 **7 道闸门要 pwsh 7**（`run-all.ps1` 退出码三态、控制台编码、
  `runall-fabcheck` 的嵌入执行、`rundir`，以及两个 PowerShell 侧自检）。
- `census` / `verify` 相关需要 Python 3；`build` 相关需要 Windows + 嘉立创 EDA。
- 这一组在本地跑等于「动真的流水线」，别为了改文档去跑。

## 怎么证明一道闸门**真的会红**

只在好样本上跑一遍不叫验证。仓库里已有三种可复算的证明方式：

1. **`--selftest`**（自带坏样本）：`node test/doc-links.mjs --selftest`、
   `node test/sch-accept.mjs --selftest`、`node test/sch-nc-audit.mjs --selftest`。
2. **定向变异 + 阴性对照**：`test/placement-rules.mjs` 给每条判据配一次「改坏」与一次「不该报」。
3. **逐条注入缺陷**：`test/mutants.mjs` 拿随仓库版本化的干净小板，逐条注入并断言对应判据出现在输出里
   （样板在 `test/mutants/base/`，不放 `out/` —— `out/` 会被清理）。
4. **自己动手**：把被测对象改坏 → 确认闸门变红 → 改回 → 确认变绿；两次都要看到。改前记 `sha256_12`。

`test/syntax-gate.mjs` 的四类注入（真语法错误 / ESM-in-CJS / 无效转义 / 坏 `.ps1`）写在
`AGENTS.md` §改文件的规矩 里，是「闸门必须能失败」的原始例子。

## 别踩的三种「假绿」

- **把「没检」写进「通过」。** `syntax-gate` 分开报「解析了 M 个有可检语法的文件」和
  「另 K 个没有可检语法、未解析 —— 不算通过」。读到「全部通过」时，要能回答「这里面几个是真的被检查过的」。
- **闸门对未跟踪文件是瞎的。** 三个闸门现在都扫「已跟踪 ∪ 未跟踪」（`--exclude-standard` 仍尊重 `.gitignore`）。
  新文件恰恰最可能带本机路径、语法错误、坏引用。
- **零样本判通过。** `dirs: 0`、`0 处引用`、`0 个文件被解析` 都是「没有样本」，不是通过；
  `census` 的 `emptyNote`、`doc-refs` 的 `noSample`、`syntax-gate` 的 `NO-SAMPLE` 都是为这件事存在。

## CI 两个 workflow（`.github/workflows/`）

- `smoke.yml`：`ubuntu-latest` + `windows-latest` 的契约层（上面秒级那一组）+ 一个「空仓库上 `census`
  不许编造成绩单」的 job（要求 `source:"live"`、`dirs:0`、带 `emptyNote`、不许改写已发布的报告）。
- `gates.yml`：`windows-latest` 全量 `npm test`（20 分钟超时），并且**先断言 `doctor` 只因「没有 EDA」一条阻塞**。
