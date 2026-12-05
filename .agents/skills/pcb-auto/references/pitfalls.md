# 已踩过的坑（现象 / 根因 / 怎么避免 / 出处）

> 只收**仓库里已经记录过**的坑。每条都给得出出处文件；不要在这里加没有观测支撑的新说法。

## 1. 把 `_run.json.ok` 当成「能下单」

- 现象：自述全绿，Gerber 里铜几乎为零；或自述失败，产物其实可下单。
- 根因：`ok` 回答「流水线自己跑完了没有」，`fabcheck` 回答「这批文件能不能送打样」。两个问题。
- 避免：永远只看 `fabcheck` 退出码。一次测量里两者在危险方向分歧 0 次 —— 那是一次测量，不是保证。
- 出处：`AGENTS.md` §三条不许；`README.md` §已知限制；`docs/ARCHITECTURE.md` §6。

## 2. 正则数 `"id"` 当阻断数

- 现象：干净板子上数出「十几条阻断」。
- 根因：`fabcheck` 输出里 `id` 出现在 `blockers` / `warnings` / `notes` / `passes` **4 个数组**，
  每个条目恰好一个 `id`；正则数到的是四者之和，与阻断数没有固定倍数。
- 避免：JSON 解析后取 `blockers` 数组（`ConvertFrom-Json` → `Select-Object -ExpandProperty blockers`）。
- 出处：`AGENTS.md` §已知的坑；`docs/FAILURES.md` 第 14 条；`docs/REPRODUCE.md` §读 fabcheck 的正确姿势。

## 3. 把 `census` 的旧快照当成现在的测量

- 现象：全新克隆、没有任何产物，却报出「N 个目录 / 大多数可下单」。
- 根因：量具没写新报告时，实现去读了磁盘上随仓库发布的旧报告，并盖上当前时间。
- 避免：先看 `source`（`live` / `snapshot` / `none`）与 `refreshed`；`snapshot` 的 `at` 是那份文件的 mtime。
- 出处：`AGENTS.md` §已知的坑；`llms.txt` §Published measurements；`test/smoke.mjs` 第 8 组。

## 4. `dirs: 0` / `0/0` 读成「全部通过」

- 现象：把「没有样本」当成 100%。
- 根因：分母为 0 时通过率没有定义；实现给了 `emptyNote`，但读的人只看了 `dirs`/`blocked`。
- 避免：`dirs: 0` 一律读成「没有样本」；`census` 输出里找 `emptyNote`。
- 出处：`AGENTS.md` §已知的坑；`docs/ARCHITECTURE.md` §12。

## 5. settle 窗口短于一次尝试，测到的是上一次的残留

- 现象：「在飞」判定失效，统计里混进正在重建的目录。
- 根因：一次尝试可能 400 秒，而常见 settle 是 180 秒。
- 避免：引用计数前写清 settle 与时刻；要「现在」就跑 `--settle` 更大的值并看 `inFlight`。
- 出处：`AGENTS.md` §已知的坑。

## 6. 以为「再试一次会更好」

- 现象：同一设计重跑，DRC 更差：1 个 DRC 组变 2 个，SMD 违规从 1 涨到 46。
- 根因：重试阶梯 `smart-fit → expand-1.25x → retry → retry2` 靠放大板框，实测常让结果更差。
- 避免：失败就如实报告并停止；不要把重试当成功率工具。
- 出处：`llms.txt` §Honest limitations；`README.md` §已知限制；`docs/FAILURES.md` 第 11 条。

## 7. 用更大的板框重试，DRC 一模一样（no-op）

- 现象：面积 +56%，DRC 直方图逐位相同。
- 根因：`_placement` 钉死器件坐标时 `outlineFit` 走 `explicitFixed` 分支 —— 只放大板框、器件一个不动，
  几何上不可能改变任何一条违规。
- 避免：看到 `_placement` 就不要指望扩板；先松坐标或改布局约束。
- 出处：`docs/FAILURES.md` 第 26 条；`docs/ARCHITECTURE.md` §10。

## 8. 在 `scripts/*.js` 里写 `import` / `export`

- 现象：整条流水线同时失效，报错指向跟根因无关的地方。
- 根因：根 `package.json` 故意没有 `"type": "module"`，`scripts/` 下全是 CommonJS/invoke 函数体。
- 避免：要 ESM 就用 `.mjs`；改完跑 `node test/syntax-gate.mjs`。
- 出处：`AGENTS.md` §三条不许 第 1 条。

## 9. 用 `node --check` 检查 `.js`

- 现象：一半 `.js` 假红（`await is only valid in async functions`）。
- 根因：很多 `.js` 不是模块，是交给 EDA 的 `invoke` 函数体，本来就以顶层 `await` 开头。
- 避免：用 `node test/syntax-gate.mjs`（按每个文件的真实执行形式解析）。
- 出处：`AGENTS.md` §改文件的规矩；`test/syntax-gate.mjs` 头部注释。

## 10. `2>&1 | Out-String` 把日志并进 JSON

- 现象：一次 6/6 产物齐全的成功构建被判成 `NON_JSON` 并整轮重跑。
- 根因：stderr 并进 stdout，`ConvertFrom-Json` 失败；中文控制台编码还会把问题伪装成「输出不是 JSON」。
- 避免：stdout / stderr 分开取，强制 UTF-8；解析失败时不要静默退回空集合。
- 出处：`docs/FAILURES.md` 第 21 条；`README.md` §在新机器上部署。

## 11. 把唯一副本放进 `out/`

- 现象：跑着跑着产物没了。
- 根因：`run-overnight.ps1` 每 3 轮调一次 `scripts/cleanup.ps1`（保留最新 40 个 + 每个设计名最新 1 个）。
- 避免：要留的证据放 `examples/` 或 `out/_probe/`，别放 `out/<run>`。
- 出处：`AGENTS.md` §已知的坑；`docs/REPRODUCE.md` §6。

## 12. 引用别处文档里的「发布通过率」

- 现象：同一仓库的 `README.md` 与 `llms.txt` 各自给了一份「已沉淀目录数 / 可下单数」，
  分母不同（80 vs 56），时刻也不同；随着语料变化两边都会漂。
- 根因：分母会随 settle 窗口、时刻、在飞目录变化 —— 两句都「带时刻」，但描述的不是同一批语料。
- 避免：不引用任何写死在文档里的通过率；用 `node cli/pcb.mjs census --settle 180` 现算，
  并同时给出 `dirs` / `fabOk` / `blocked` / `source` / `at`。
- 出处：`README.md` §实测数字；`llms.txt` §Published measurements；`AGENTS.md` §三条不许 第 3 条。
