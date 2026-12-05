# v1.3.0 发布证据 · 测试报告

范围见 `baseline.md`：`acceptanceScope=delivery-engineering`，`deferredScope=live-eda-build`。
本表每一行的读数都是本机真实跑出来的；跑不出来的行写 `not-run` 并写明原因 —— 不把「没测」记成「通过」。
所有读数测于 2026-12-05T14:30:03+08:00 起（Asia/Shanghai），Node v24.19.0 / pwsh 7.7.0 / Windows。

| ID | 状态 | 证据（命令与读数） | 边界 |
|---|---|---|---|
| T1 | pass | `node test/syntax-gate.mjs` → `SYNTAX=PASS 573 个有可检语法的文件全部通过（19 个警告）`，另 1459 个文件无可检语法未解析；耗时 77.3 s。交付前又对最终版新文件单独复跑 `node test/syntax-gate.mjs tools/release-check.mjs` → `SYNTAX=PASS 1 个有可检语法的文件全部通过`（14:47） | 分母 573 = 真被解析的文件数；1459 个 .md/.json/.csv 未解析，不算通过 |
| T2 | pass | `node test/doc-links.mjs` → `DOC-LINKS=PASS 98 个本地链接全部指向存在的文件（93 个已跟踪 md）`；`node test/doc-refs.mjs` → `DOCREFS=PASS 发布文档 121 处引用有效（16 处核对了内容锚点）`；`node test/doc-anchors.mjs` → `DOC-ANCHORS=PASS 26 个符号全部覆盖，409 处引用无一越界`；三条退出码均 0。14:35 首测为 81 链接 / 84 md，14:45 复测 98 / 93 —— 分母随并行切片新增文档增长，测于 2026-12-05T14:45:00+08:00 | 只覆盖已跟踪 md；未跟踪的临时笔记不参与；两个分母都给了时刻 |
| T3 | not-run | 本机测量时刻 `Test-Path test/cli-contract.mjs` = False（2026-12-05T14:33:00+08:00），该文件由契约切片新建、当时尚未落盘 | 依赖并行切片；集成后由 Lead 在最终树上复跑，改报告要重算哈希 |
| T4 | pass | `node test/plugin-harness.mjs` → `PLUGIN=PASS 10 项全过`；耗时 55.4 s | 用加载器钩子替换 DSH 专有 import，被测的 plugin/index.js 一字未改 |
| T5 | pass | `node test/mutants.mjs` → `MUTANTS=PASS 16/16 命中 · 覆盖判据 15 / 共 72（20.8%）· 未命中 0`；耗时 4.7 s | 20.8% 的分母是 fabcheck 的 72 个注册判据；覆盖只统计真的在突变输出里出现的 id |
| T6 | not-run | `verify-delivery.ps1` 会重新生成 out/_probe/fab-census.json 与 out/交付说明.html（已发布证据），这两个路径不在本切片写范围内，故本机不跑 | 集成后由 Lead 复跑；本切片不许改写别处证据来换一个绿色读数 |
| T7 | not-run | `node cli/pcb.mjs census --settle 180` 会改写 out/_probe/fab-census.json，且本次任务明确禁止运行 census（EDA 与证据副作用） | 本版不测；复算命令留给交付方 |
| E1 | pass | 真实仓库负样本：给 `baseline.md` 追加 1 个空格字节 → `node tools/release-check.mjs` 退出 1 且打出 `FAIL [SHA256] baseline.md: 磁盘=4bb38195…，manifest=4da34340…`；还原后 `--compute` 重新打印 `4da34340…`，与 manifest 相同。`--root` 夹具：result=pass / independentReview=pending → 退出 1，**唯一**不符是 `[VERDICT] manifest.independentReview`；改成 pass → `RELEASE-CHECK=PASS`，退出 0。测于 2026-12-05T14:33–14:35+08:00 | 夹具是在本机临时目录合成的（含合成 CHANGELOG），只验证判定逻辑；真实仓库的字节级负样本另有记录 |
| N1 | pass | `node cli/pcb.mjs nosuchop` → stderr「未知操作：nosuchop」+ 用法，EXIT=2（2.0 s）；`node cli/pcb.mjs fabcheck`（无参数）→ stdout `{"ok":false,"exitCode":2,"error":{"code":"BAD_ARGS",...}}`，EXIT=2（0.7 s） | 退出码 2 = 调用错误；不许退 0 或 1 |
| D1 | not-run | deferred：现场 EDA 构建（`node cli/pcb.mjs build designs/d1.json`，需 lceda-pro 与 2–20 分钟）不在本版范围，deferredUntil: follow-up | 本版不含现场 EDA 构建验收 |

## 复跑命令

```bash
node test/syntax-gate.mjs
node test/doc-links.mjs
node test/doc-refs.mjs
node test/doc-anchors.mjs
node test/plugin-harness.mjs
node test/mutants.mjs
node cli/pcb.mjs nosuchop            # 期望退出 2
node cli/pcb.mjs fabcheck            # 无参数，期望退出 2 且 error.code=BAD_ARGS
node tools/release-check.mjs --compute
node tools/release-check.mjs
```

## 实测读数

- T1：`SYNTAX=PASS 573 个有可检语法的文件全部通过（19 个警告）`／`另 1459 个文件没有可检语法（.md/.json/.csv…），未解析`；`注：151 个 .js 是 invoke 函数体，node --check 对它们必然假红`。耗时 77.3 s。
- T2：`DOC-LINKS=PASS 98 个本地链接全部指向存在的文件（93 个已跟踪 md）`；
  `DOCREFS=PASS 发布文档 121 处引用有效（16 处核对了内容锚点）`；
  `DOC-ANCHORS=PASS 26 个符号全部覆盖，409 处引用无一越界`。
  同两条命令在 14:35 的首测是 `81 个本地链接 / 84 个已跟踪 md` —— 分母变大是因为并行切片
  又新增了文档，不是闸门口径变了；两个读数各自带时刻，都不是「永久成立」的数字。
- T4：`PLUGIN=PASS 10 项全过`（55.4 s）。
- T5：`MUTANTS=PASS 16/16 命中 · 覆盖判据 15 / 共 72（20.8%）· 未命中 0`（4.7 s）。
- N1：`unknown op` 打印「未知操作：nosuchop」后 EXIT=2；`fabcheck` 无参数返回
  `{"ok":false,"exitCode":2,"error":{"code":"BAD_ARGS","message":"必须给 dir（产物目录）"}}` 后 EXIT=2。
- E1：真实仓库哈希负样本 —— `baseline.md` 追加 1 个空格后
  `FAIL [SHA256] baseline.md: 磁盘=4bb38195483e…，manifest=4da343405e96…`，
  `RELEASE-CHECK=FAIL 4 项不符`，EXIT=1；还原后 `--compute` 重新打印
  `baseline.md 4da343405e963000d4745b3b233927c55db0b87552d2b71ad4a47258ae4ecfc2`，
  与 manifest 一致（证明「改一字节 → 红 → 改回来」三步都真实发生）。
  `--root` 夹具（合成环境）—— result=pass / independentReview=pending：
  `RELEASE-CHECK=FAIL 1 项不符`，唯一一条是 `[VERDICT] manifest.independentReview="pending"`；
  把该字段改成 pass 后 `RELEASE-CHECK=PASS 1 个证据目录中的 v1.3.0 结构与哈希全部一致，结论均为 pass`，
  EXIT=0。
- E1 退出码三态（2026-12-05T14:41:00+08:00 实测）：正常跑 → `RELEASE-CHECK=FAIL 3 项不符`，退出 1
  （结论）；`node tools/release-check.mjs --nope` → `[env] 不认识的参数：--nope`，退出 2；
  `PCB_AUTO_GIT=definitely-not-git node tools/release-check.mjs` → `[env] 找不到 git 可执行文件`，
  退出 2；`--root` 夹具全绿 → `RELEASE-CHECK=PASS`，退出 0。三种退出码各有唯一含义。

## 独立复核

`pending`：由 Lead 指定的独立复核者**只读**复跑本报告点名的命令，逐条对照读数与边界，
确认「范围内的用例都真的跑过、没跑的都写明了原因」之后，才把 `manifest.json` 的
`independentReview` 改为 `pass`。复核者不改证据文件；若要改，必须重算三份 md 的 SHA256
并重新审阅（见 docs/releases/README.md）。

## 未验证 / 延期

- T3 契约层：`test/cli-contract.mjs` 在测量时刻还不存在（并行切片在飞）。集成后复跑。
- T6 交付一致性、T7 DFM 普查：两者都会改写 `out/` 下已发布证据，本切片**没有**这两个路径的
  写权限，也不许为了一个绿色读数去改别人的证据；集成后由 Lead 复跑。
- D1 现场 EDA 构建：`deferredScope=live-eda-build`，`deferredUntil=follow-up`。本版不主张
  任何板可以被构建或制造；本仓库至今没有任何板被制造过。
- 本报告在集成前仍是「切片读数」：工作树里同时有其它切片的在飞改动，上面 573 / 1459 两个
  文件数会随那些改动变化，所以每个读数都钉了测于时刻。
- `manifest.json` 的 `result` 保持 `pending`：T3/T6/T7 要等集成后复跑，全绿才能改成 `pass`；
  `independentReview` 由独立复核者改。两个字段都不是本切片能替它们签字的。
- `CHANGELOG.md` 的 `## [v1.3.0]` 段不在本切片写范围内（由 Lead 在集成提交时补）；
  缺它时 `node tools/release-check.mjs` 会以 `FAIL [CHANGELOG]` 退出 1 —— 这是闸门在正常工作。
