# 这个发布包里有什么、没有什么

你是从 GitHub Release 下载的 `.tgz`。这份文件说明它和 `git clone` 下来的仓库**有什么不同** ——
因为两者的差别会让不少命令「看起来坏了」，其实没有。

## 一句话

**想用 CLI / MCP / 插件 → 这个包够了。**
**想自己跑闸门、复算数字、验证发布证据 → 请 `git clone`。**

## 这个包**故意不含** `test/`

发布包走白名单（`tools/pack-release.mjs`），只装「跑得起来所需」的运行时文件：
`core/ cli/ mcp/ plugin/ install/ .claude-plugin/`、`.agents/`（Skill 包）、`scripts/`（`.js/.mjs/.ps1/.py`）、
`docs/`（只有 `.md`）、`examples/`、`designs/_catalog.json`、根目录的若干文件
（`package.json` / `README*` / `AGENTS.md` / `LICENSE` / `NOTICE.md` / `CHANGELOG.md` /
`INSTALL-NOTE.md` 等），外加 `out/_probe/` 的量具与快照、`run-all.ps1` / `verify-delivery.ps1`。

**`tools/` 目录在包里是空的**：`release-check.mjs` 与 `pack-release.mjs` 被**故意排除**
（它们要有证据目录、git 历史与打包上下文才有意义，装给终端用户没用）。
所以 `npm run release-check` / `npm run pack:release` 在这个包里跑不了 —— 下面一起列出。

`test/` 是**源码快照**的一部分，不进包。所以下面这些脚本在这个包里会报 `MODULE_NOT_FOUND`
—— **这不是装坏了**：

```
npm test                     # 48 道闸门
npm run test:ci
npm run mutants
npm run doc-links
npm run doc-anchors
npm run release-check        # tools/release-check.mjs 不在包里
npm run pack:release         # tools/pack-release.mjs 不在包里
npm run fabcheck-selftest
npm run via-restore
npm run epvia-size-gate
npm run stitch-crossnet
npm run runall-fabcheck
```

## 这个包里**能用**的命令

```bash
node cli/pcb.mjs list                 # 全部 op 及其契约（effect / needsEda / exitCodes）；别记个数
node cli/pcb.mjs describe build       # 单个 op 的完整契约
node cli/pcb.mjs doctor               # 这台机器能不能跑（退出 0 就绪 / 1 有阻塞项 / 2 没能测）
node cli/pcb.mjs idea-to-design "做一个 SHT30 温湿度采集板，I2C 经排针引出" --dry
node cli/pcb.mjs fabcheck examples/d1 # 能不能下单的唯一权威（退出码，不是 _run.json.ok）
node cli/pcb.mjs review examples/d1   # 静态评审（只读；需要 Python ≥3.10，见下）
npm run install-clients               # 列出 19 个客户端；默认只打印不写盘
```

`review` 是唯一需要 Python 的操作：它 spawn `vendor/kicad-happy/` 里 vendored 的
kicad-happy 分析脚本（Python ≥3.10，纯标准库，不用 `pip install`）。
没装 Python 不影响 `build` / `fabcheck` / `census` / `verify` —— 那些失败时请先看 `doctor`。
`review` 的 stage 依赖与边界见仓库里的 `.agents/skills/pcb-auto/references/REVIEW.md`。

注意 `doctor` 在**没跑过 `npm install`** 的包里会报一条阻塞：缺 `acorn` / `eslint-scope`。
那是 devDependencies，只有跑闸门才需要；`doctor` 报得对，不是误报。

## 要验证的话

```bash
git clone https://github.com/XinwangTao/pcb-auto.git && cd pcb-auto
npm install
npm test                              # 48 道闸门
node tools/release-check.mjs          # 发布证据包的哈希与结论对账
```

## 这个包里的数字从哪来

`docs/MEASUREMENTS.md` 是**全部实测数字的唯一权威页**（每个数都带分母 + settle 窗口 +
as-of + 复算命令）。包里 `out/` 只有 `_probe/`（census 的量具与入库快照），**没有产物目录** —— 所以那些数字是
**随源码入库的那次测量的读数**，不是你本机的读数。要拿本机的数，得自己跑 `census`。

**本仓库至今没有任何一块板被真正制造过。** 所有「可下单」都是文件级判定。
详见 `NOTICE.md` 与 `docs/STATUS.md` 的已知限制。
