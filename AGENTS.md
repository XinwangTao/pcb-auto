# AGENTS.md · 给在这里干活的 AI 的契约

> 这份文件是给**在你之后进来的模型**读的。不是给人看的介绍，是硬约束。
> 如果你只读一段，读「三条不许」。

## 三条不许

1. **不许在 `scripts/*.js` 下面加 `import`/`export`。**
   仓库根的 `package.json` 故意**没有** `"type": "module"`，所以 `scripts/` 下的 `.js` 全是
   CommonJS。加一行 ESM 语法会让整条流水线同时失效，而且报错信息会指向一个跟根因无关的地方。
   （文件数别记：它会变。要数就跑 `git ls-files 'scripts/**' | wc -l`。）
   需要 ESM 就用 `.mjs` 扩展名（`core/`、`cli/`、`mcp/`、`plugin/`、`install/` 都是这么做的）。

2. **不许把「能不能下单」判成 `_run.json.ok`。**
   唯一的权威是 `fabcheck` 的退出码（0 可下单 / 1 阻断 / 2 调用错误）。
   `_run.json.ok` 回答的是「流水线自己跑完了没有」，这是另一个问题。
   实测（2026-12-07T18:50:05+08:00 / `census --settle 180` / 分母 237 个产物目录）危险方向分歧 0 / 150、
   悲观方向分歧 24 / 87 —— 但那是一次测量，不是保证。**现值一律去 `docs/MEASUREMENTS.md` 看，
   别抄这一行的数字。**

3. **不许写没有分母的数字。**
   任何一个百分比、任何一个「通过率」，必须同时给出：
   - 分母是什么（哪个集合）
   - 这个分母为什么可以变（settle 窗口 / 时刻 / 是否含在飞目录）
   - 测于何时（ISO 8601）

   同一个 `out\` 语料在 settle 0 / 180 / 实时扫描下会给出三个**都成立**的目录数。
   写「56 个目录」（2026-11 的旧读数）而不写时刻和窗口，这个数字就没有意义。

## 改文件的规矩

| 规则 | 原因 |
|---|---|
| 一个文件只有一个写者 | 两个 agent 并发写同一路径会互相覆盖，而且**不会报错** |
| 改前记 `sha256_12`，改后打印落地的那一行 | `.lastgood` / `.bak` **不是备份**，是陷阱 |
| 语法闸门：跑 `node test/syntax-gate.mjs`（它按每个文件的**真实执行形式**解析）| `.js` 用 `node --check` 是错的：186 个受跟踪 .js 里 94 个是 invoke 函数体，必然假红 —— 详见下一行 |
| 为什么 `.js` 不能用 `node --check` | 它们不是模块，是 `invoke` 交给 EDA 的**函数体**，本来就以顶层 `await` 开头。`node --check` 按 CommonJS 模块解析，必然报 `await is only valid in async functions`。**92 个文件假红。** 一个一半文件都红的闸门，只会教人忽略它 |
| 闸门必须能失败 | `test/syntax-gate.mjs` 自己要被证明会红：注入真语法错误 / ESM-in-CJS / 无效转义 / 坏 .ps1 四类，四类都要抓到 |
| 幂等断言：`count(anchor) == 1` 再替换 | 同一个锚点出现两次时，替换会改错地方而且静默成功 |
| PowerShell 里 `+` 必须在行尾才能续行 | 行首的 `+` 会报「表达式中缺少右括号」，跟真实错误毫无关系 |
| 量具要能**失败** | 只在好样本上跑一遍不算验证。故意把生成器改坏，看断言会不会红 |

## 环境事实（本机实测，不要重新猜）

```
Node          E:\APP\nodejs24\node.exe        (Node 24)
ffmpeg        C:\ffmpeg\bin\
Python        C:\Users\UserX\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe
Obsidian 库   D:\Users\陶鑫旺\Documents\Obsidian Vault
TEMP（写工具） D:\Users\陶鑫旺\AppData\Local\Temp
TEMP（shell）  F:\cache\temp          ← 两个不一样，别混
```

`web_search` 在本机**一定失败**（缺 `DEEPSEEK_API_KEY`）。不要先撞一次再降级。
直接走 `web_fetch https://cn.bing.com/search?q=<编码>&format=rss`。
域名必须是 `cn.bing.com`；`www.bing.com` 会跨域跳转失败。

## 目录职责

```
core/ops.mjs        ★ 唯一实现。全部操作都在这（含只读自检 doctor）。改行为只改这里
cli/pcb.mjs         薄壳：通用 CLI（零依赖）
mcp/server.mjs      薄壳：MCP stdio 服务器（零依赖）
plugin/             薄壳：DSH Cordis bundle（运行时 import core）
install/install.mjs 通用安装器：19 个客户端配置，默认只打印不写盘
scripts/            流水线本体（CommonJS；条数会变，别记数）
designs/            设计 JSON（条数会变，别记数）
out/                产物目录（条数会变；当前值看 docs/MEASUREMENTS.md）+ out/_probe/ 量具
docs/               导航见 docs/README.md；平台矩阵 SUPPORT.md、对比 WHY.md、数字 MEASUREMENTS.md
llms.txt            机器可读入口
```

**不要在 `cli/` `mcp/` `plugin/` 里复制业务逻辑。** 它们是适配层，从 `core/ops.mjs` 转发。
复制出来的两份实现一定会漂移，然后就会出现「文档说 A、插件做 B」。

## 跑之前先看有没有人在跑

```powershell
node cli/pcb.mjs eda-lock status          # 谁在驱动 EDA、多久了、在做什么
node cli/pcb.mjs eda-lock status --human  # 同一件事，一句话
```

`eda-lock status` **任何状态都退 0**——「有人在跑」不是错误。它的输出里 `state` 三档：
`none`（没人在跑）/ `live`（有人持有）/**`stale`（陈旧锁，可安全接管）**。

`.pipeline.lock` 在**仓库根**，不是 `out\` 里。字段 `pid=` / `start=` / `design=`，
新增 `heartbeat=` / `label=` / `host=` / `took_over_from=`（**只加不改**，因为已有 5 个
独立消费方按 key=value 逐行解析：`out/_probe/fab-census.py`、`core/ops.mjs`、
`run-overnight.ps1`、`test/runall-exitcode-gate.mjs`、`verify-delivery.ps1`）。

### 要驱动 EDA 就跑在锁内，不要自己判

```powershell
node cli/pcb.mjs eda-lock run --label <你是谁> -- pwsh -NoProfile -File .\run-all.ps1 -Design designs\X.json
```

`run` 把「抢锁 → 跑命令 → 每 15 秒心跳 → `finally` 放锁」收在**一个存活的进程**里。
这是正确形态：`acquire` 记的是那个 CLI 的 pid，而 CLI 跑完就退出——锁立刻变成死 pid。

**不要只用 `acquire` / `release` 两个命令驱动长任务。** 实测踩过：一次性
`eda-lock acquire` 留下的锁，随后 `release` 会被所有权校验正确拒绝（调用方 pid 已不同），
只能 `release --force` 收拾。

**`run` 必须用异步 `spawn`，绝不能用 `spawnSync`。** 这是血换来的：第一版用
`spawnSync`，它把 Node 事件循环**整个阻塞**，`setInterval` 心跳永不触发，heartbeat
停在启动那一刻。实测（2026-12-07T22:57:13+08:00，pid=38336）进程活着、heartbeat
连续采样三次纹丝不动。后果：任何超过 15 分钟的 `run` 会被判「卡死」并被接管
——**又变成两个进程同时驱动 EDA**。一个用 `spawnSync` 实现的「安全包装」比不用更危险，
因为它让锁看起来在工作，实际只在启动瞬间是真的。已固化为闸门断言
（`test/eda-lock-gate.mjs` ⑤ + `test/eda-lock-spawnsync-proof.mjs` 运行时复现 tick=0）。

### 实测过的两个现场（不是推演，是跑出来的）

**① 第二个会话想去驱动 EDA，被立刻挡住。** 2026-12-08T03:00，并行会话持锁跑 `run-all.ps1`
（label `r22-15pl29e`），我在另一个会话里执行：

```powershell
node cli/pcb.mjs eda-lock run --label lead-final-check --wait-min 0 -- pwsh ...
# ✗ 抢不到 EDA 锁，未启动命令：等待 EDA 锁超时（等了 0 秒）：pid=42104 存活，心跳 13s 前
# 退出码 2
```

退出码 2 = 「没量成」，不是「失败」。**命令根本没有启动**，所以不可能出现两个进程同时驱动 EDA。
摘要里直接给出 pid 与「心跳 13s 前」——凭这一句就能判断「它是活的，该等」还是「它卡死了」。

**② 持锁者被强杀后，锁能被接管且留下出处。** 同一天实测：

```
A（pid=15352）持锁 → Stop-Process -Force 强杀（模拟崩溃，不留 finally）
  status: 陈旧锁（可安全接管）：… 持有者 pid=15352 已不存在
B acquire: ✓ 已获得 EDA 锁（pid=34460，接管自 pid=15352，等待 0s）
  锁文件新增字段：took_over_from=15352
```

这两条合起来才是「单客户端互斥」的完整语义：**活着就等，死了就接管，接管留痕。**

### 四条硬规则（改 `run-all.ps1` 的锁函数前必读）

1. **持锁期间必须有心跳。** 陈旧阈值是 90 分钟，而一次 `run-all` 最坏 ≈118 分钟
   （4 档 `healPlans` × 每档最多 3 次 × 590s invoke）。没有心跳，第二个 `run-all` 会在
   第一个**还活着**时把锁判死、删掉、接管 ⇒ 两个进程同时驱动 EDA。这是用户明确要求
   消除的那件事的**代码级根因**，不是理论分支。
2. **接管必须原子。** 先 `Move-Item` 抢占再删（rename 只有一个能成功）。旧代码
   「先判 `$stale` 再 `Remove-Item`」会让两个等待者都判陈旧、都删、都建 ⇒ 两个持有者。
3. **放锁必须校验所有权。** 旧实现是 `Test-Path` 就删：A 崩溃 → B 接管 →
   A 的 `finally` 醒来删掉 **B 的锁** ⇒ 第三个进程又能抢到。
4. **必须可重入**（`PCB_AUTO_EDA_LOCK_TOKEN`）。`run-all.ps1:1248` 内部会调
   `scripts/verify-drc.js`，而它也能驱动 EDA。若给它加「无条件抢锁」，
   它会和父进程**自我死锁**。持锁后写令牌，子进程看到令牌指向活锁就复用、不再抢。

这四条由 `test/eda-lock-gate.mjs` 逐条钉住，**已反向证明**：删掉任一条，闸门变红（5/5）。

### 哪些入口持锁、哪些仍在绕开（逐条状态见 `docs/STATUS.md`）

锁目前仍是 **opt-in**。**已持锁**：`run-all.ps1`、`scripts/run.ps1`（最危险那条：
能把任意脚本送进 EDA）、`scripts/eda-parts.mjs`。公共件是 `scripts/eda-lock.ps1`
（点源使用，可重入，判据与 `core/eda-lock.mjs` / `run-all.ps1` 同一套）。

**仍在绕开、没有改造的 11 个**：`scripts/verify-drc.js`、`scripts/audit-run.ps1`、
`scripts/d7d8-*.ps1`、`scripts/record-*.ps1`、`out/film-eda/**` 下 12 个 `run-*.ps1` 等。
所以**手工直调这些脚本前，自己先 `eda-lock run`**：

```powershell
node cli/pcb.mjs eda-lock run --label my-diag -- node scripts/verify-drc.js <projectUuid>
```

给剩下这些改造成持锁是**未完成**的工作（要处理与 `run-all` 的可重入，否则死锁 ——
已实测踩过：白等 900 秒，而报错是「别的会话在跑同一仓库」这句看起来完全合理的话）。

**绝对不要用 `os.kill(pid, 0)` 探测进程存活。** Windows CPython 里那是
`TerminateProcess(handle, 0)`，会把持有锁的进程**真的杀掉**（退出码 0，看起来像正常退出）。
只比时间戳。（Node 的 `process.kill(pid, 0)` 是安全的纯检查——`core/eda-lock.mjs` 用的是它。）

## 验收 = 自己重跑，不是读别人的结论

- `complete` 不是通过。子 agent 的 `STATUS={"status":"ok"}` 也只是自述。
- 交付一致性用 `verify-delivery.ps1`（9 组判据，退出码 0 通过 / 1 判据没过 / 2 没能测量）。
- 产物可打样性用 `node cli/pcb.mjs census --settle 180` 自己重算。
  它写 `out/fab-census.last.json`（一次测量），**不会**覆盖入库的发布证据
  `out/_probe/fab-census.json`。要让新读数成为证据，必须显式
  `node cli/pcb.mjs census publish`（会先校验完整性，不过就拒绝）。
  核对某份证据是不是原来那份：`node cli/pcb.mjs census verify-published`
  （重算 `measurement_id`，不需要信任发布者）。
  **为什么分开**：2026-12-07 夜，同一份一个字都没改的文档在 28 分钟内给出四个相反结论
  （21:07 PASS → 21:16 FAIL → 21:41 PASS → 23:1x FAIL），因为每次普查都覆盖了那份证据。
  红的不是「内容错了」，是「量的时候对象在动」—— 两者的处置完全相反。
- 闸门只锚在**稳定子串**上，不要锚整句散文 —— 散文一改，闸门就自腐。
- **「输入在运行期间被改写」报 2，不报 1。** `scripts/run-gates.mjs` 在每道闸门前后
  各取一次输入哈希快照（默认集 + 每道闸门自己声明的 `GATE_WATCH`，如 `syntax-gate`
  盯 `out/_probe/*.py`），两次不同 ⇒ 该闸门记 `ENV_INPUT_CHANGED`、整轮退 2，
  并**点名哪个文件变了**。
  为什么不能报 1：红的可能不是「内容错了」而是「量的时候对象在动」，而人看到 1 会去改文档。
  **免罪符防护**：输入没变时闸门自己的结论一分不改（0/1/2 原样），
  且「真失败」优先于「没量成」。四象限由 `test/gates-manifest-gate.mjs` 两向钉住
  （改输入必得 2 / 不改必不误伤 / 真失败不被掩盖）。
- 一个在读不到输入时**保持沉默**的检查，不是检查。

## 已知的坑（都踩过，别再踩）

- `fabcheck.js` 的输出里 `"id"` 这个键出现在 **4 个数组**（blockers/warnings/notes/passes），
  而且**每个结果条目恰好一个 `id`**。所以正则数 `"id"` 数到的是**四个数组的总和**，
  不是阻断数 —— 两者之间没有固定倍数（分母是 0 时倍数根本不存在）。
  实测（2026-11-26）：`out/AI_RP2040_系统-20261125-033939` 是 20 条结果 / 0 条阻断 / `"id"` 20 次；
  `examples/d1` 是 1 条阻断 / `"id"` 22 次。干净板子上它会报出「十几条阻断」。
  要 `ConvertFrom-Json` 后取 `@($j.blockers)`。
- `fabcheck.js --quiet` 只打一行摘要，**不是 JSON**，别拿去 parse。
- `--selftest` 需要一个位置参数（好样本目录），不给会崩。
- `out\` 会被自动清理（`run-overnight.ps1` 每 3 轮跑一次 `scripts\cleanup.ps1`，
  策略：保留最新 40 个 + 每个设计名最新 1 个）。所以**不要把唯一副本放进 `out\`**。
- 判定「在飞」的 settle 窗口如果比一次尝试还短，你测到的是**上一次**的残留。
  一次尝试可能 400 秒，而常见 settle 是 180 秒 —— 这是个真实的测量 bug。
- 重试阶梯 `smart-fit → expand-1.25x → retry → retry2` **会让结果变差**。
  有设计第 1 次 1 个 DRC 组，第 4 次变成 2 个组、SMD 违规从 1 涨到 46。
  不要以为「再试一次会更好」。
- **量具读不到输入时不许沉默**。`census` 的输出里有 `source` 字段：
  `live` = 刚刚真扫过；`snapshot` = 脚本没写新报告，读到的是磁盘上的旧数据。
  曾经因为 `fab-census.py` 写死开发者路径 + `ops.mjs` 不看退出码就读旧报告，
  在一个**没有任何产物**的全新克隆里报出「56 个目录 / 53 可下单」（这是 2026-11 的旧读数，现值见 `docs/MEASUREMENTS.md`）。
  这类错不报错、只给出一个看起来正常的数字，是最难发现的。`test/smoke.mjs` 第 8 组钉着它。
- `dirs: 0` 不是「全部通过」，是**没有样本**。`0/0` 读成 100% 是同一类错误的另一种形状。
- **闸门的退出码只有一个含义，别让它兼职。** `test/` 下三个闸门约定：
  `0` = 通过，`1` = **发现了失败**，`2` = 环境问题（缺 git / python / pwsh）。
  这条契约曾经被违反过：三个闸门都直接 `execFileSync('git', ...)`，
  把 `git` 从 PATH 里去掉之后**全部崩成退出码 1**，打印的还是
  `node:internal/child_process` 的栈。于是 CI 上看到一个红的闸门，
  没人分得清「我的代码有语法错误」和「这台 runner 没装 git」——
  而这两种情况的处置完全相反。

  所以：**任何枚举文件、调外部命令的测试，必须把「跑不起来」归到 2。**
  统一入口是 `test/_git.mjs` 的 `gitLines()`，别再自己 `execFileSync('git')`。
  同理，解析器里**不要写 `catch {}` 退回空集合** —— 空集合会让下游报出
  一份「全都坏了」的结论，而真正的原因是没有输入（`doc-refs.mjs` 踩过）。
- **别把「没检」写进「通过」的分母。** `syntax-gate` 以前打印
  「共 N 个文件全部通过」，而 N 里有一多半是 `.md` / `.json` / `.csv` ——
  它们没有可检语法，不是通过，是没检。现在它分开说：
  「解析了 M 个有可检语法的文件」+「另 K 个没有可检语法，未解析 —— 不算通过」。
  任何读数是「全部通过」的地方，都要能回答「这里面有几个是真的被检查过的」。
- **闸门必须扫「未跟踪」文件，否则它对新文件是瞎的。** 这条闸门本身踩过：
  `dev-path-scan` 只看 `git ls-files`（已跟踪），于是在 `scripts/tool-paths.ps1`
  还**未提交**的时候对它报 PASS —— 而那个文件里正好写着两条作者机器路径。
  换句话说：**闸门对它本该检查的那个文件一直亮绿灯，只因为那个文件还没 commit。**
  三个闸门现在都是「已跟踪 ∪ 未跟踪（`-o --exclude-standard`，仍尊重 .gitignore）」。
  新文件恰恰是最可能引入本机路径、语法错误、坏引用的一批。
- **tool 参数 schema 不是「内部声明」，它会原样发给模型 API。** 2026-12-09 实测：
  `toJsonSchema` 把声明糖 `'string[]'` 写进 JSON Schema 的 `type` 字段，模型 API 回
  `400 tools.37.function.parameters/properties/lcsc/type: invalid JSON Schema`
  并拒掉**整个 tools 数组** ⇒ 后果不是「pcb 工具不可用」，而是**整个 DSH 会话每次请求都 400**，
  连「把它改好」的那个会话都起不来。`tools.37` 只是数组下标，光看它不知道是 12 个工具里的哪个。
  现在的形态是三层：`toJsonSchema` 对非法声明直接抛错并点名参数（不透传、不猜类型），
  `plugin/index.js` 先把 12 个 schema 全算完再整体注册（失败带 op 名，绝不 warn 后跳过），
  `test/plugin-harness.mjs` 有一条「parameters / output.schema 必须是合法 JSON Schema」的闸门。
  **别为了「兼容」把透传或猜类型加回来** —— 那等于把一次 400 装进一次「函数成功返回」的外观里。

## 如果你要加一个平台的支持

**大概率不用写代码。** 先看 `docs/SUPPORT.md`：

- 客户端符合 MCP → 零改动
- 客户端能执行 shell → 零改动
- 客户端有自己的插件格式 → 在 `plugin/` 旁边加一个 ~100 行的薄壳，从 `core/ops.mjs` 转发

薄壳的四条规矩：不复制逻辑 / 非零退出码是数据不是异常 / 输出有界 / 服从取消信号。
