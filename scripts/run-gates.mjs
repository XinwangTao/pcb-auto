#!/usr/bin/env node
// run-gates.mjs —— 把整条闸门链**全部跑完**再下结论。
//
// ── 这个文件解决什么问题（真实的、严重的）──────────────────────────
// 闸门原来是串在 package.json 里的一条 `&&` 链：
//
//     node test/syntax-gate.mjs && node test/dev-path-scan.mjs && node test/doc-refs.mjs && …
//
// `&&` 的语义是「前一条成功才跑下一条」。而 `dev-path-scan` 排在**第 2 位**并且是红的
// （986 处功能级开发者路径，集中在 video/ 与 d7d8-args-*.json）。于是：
//
//   **第 3 到第 43 条闸门，一共 41 条，从来没有被 `npm test` 执行过。**
//
// 这比「有一条闸门红」严重得多。红至少是一个信号；而 41 条闸门长期不跑，
// 是**看上去有 43 道防线、实际只有 2 道**。任何一份写着「闸门全绿」的结论
// 都是假的 —— 不是因为绿灯说谎，而是因为根本没走到。
//
// 判据本身没问题（`&&` 就是那个语义）；**用 `&&` 当闸门编排器**才是问题。
// 闸门编排需要的是「全跑 + 汇总」，不是「短路」。
//
// ── 退出码契约（与仓库其它闸门一致）────────────────────────────────
//   0 = 全部通过
//   1 = **发现了失败**（至少一条闸门判 1）
//   2 = 环境问题（至少一条闸门判 2，且没有判 1 的）
// 这个区分必须保住：CI 上看到红，要能立刻分清「代码坏了」还是「这台机器缺东西」。
//
// 用法：
//   node scripts/run-gates.mjs               # 全跑
//   node scripts/run-gates.mjs --fail-fast   # 遇错即停（调试用，会截断，别用来下结论）
//   node scripts/run-gates.mjs --only doc-   # 只跑名字含 doc- 的
//   node scripts/run-gates.mjs --list        # 只列清单
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_INPUTS,
  MANIFEST_SCHEMA_VERSION,
  aggregate,
  decideGateVerdict,
  diffManifests,
  snapshotInputs,
} from '../test/_manifest-decide.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const NODE = process.execPath;

/**
 * 闸门清单。每条是完整 argv（不含 node）。
 *
 * ⚠ 加新闸门就加在这里，**不要**再往 package.json 里塞 `&&` 链 ——
 *   那正是本文件要修的那个问题。`test` 与 `gates` 都指向本文件，
 *   所以「加了一条闸门」和「它真的会被执行」是同一件事。
 */
const GATES = [
  // ── 静态与文档 ────────────────────────────────────────────────
  ['test/syntax-gate.mjs'],
  ['test/dev-path-scan.mjs'],
  ['test/doc-refs.mjs'],
  ['test/doc-anchors.mjs'],
  ['test/doc-links.mjs'],
  ['test/brief-check.mjs'],
  ['test/capability-gate.mjs'],
  // vendor 漂移与 review 契约：vendor/ 是**看得见的上游代码**（不是黑盒依赖），
  // 所以它必须有闸门钉住「清单 sha256 变了」与「review 的退出码/确定性/只读承诺」。
  // 这两道是 v1.4.0 加的，加在这里 = 「加了一条闸门」和「它真的会被执行」是同一件事。
  ['test/vendor-drift.mjs'],
  ['test/review-gate.mjs'],
  // 布板质量代理量具（Near Field Notes Note 74 的读数）：不带它，`place-audit` 就是
  // 一个没人验过的手算脚本 —— 而它的全部价值在于「别人能复算同一个数」。
  ['test/place-audit-gate.mjs'],
  ['test/numbers-consistency.mjs'],
  ['test/numbers-consistency-adversarial.mjs'],
  ['test/tz-consistency.mjs'],
  // ── 布局 / 原理图 ────────────────────────────────────────────
  ['test/placement-rules.mjs'],
  ['test/acoustic-voids-gate.mjs'],
  ['test/log-timeline-gate.mjs'],
  ['test/console-encoding-gate.mjs'],
  ['test/relayout-formfactor-gate.mjs'],
  ['test/sch-layout-gate.mjs'],
  ['test/sch-corpus-gate.mjs'],
  ['test/sch-wire-route-gate.mjs'],
  ['test/sch-flag-anchor-gate.mjs'],
  ['test/sch-gap-gate.mjs'],
  ['test/sch-paper-gate.mjs'],
  ['test/sch-accept.mjs', '--selftest'],
  ['test/sch-nc-audit.mjs', '--selftest'],
  ['test/sch-quality-gate.mjs'],
  // 净空引脚修复的**决策**必须可回归（副作用跑不了测试，决策必须钉住）。
  // 只治 got:""、短路不碰、只在本修复时才补标志、且必须发生在 pcbImport 之前。
  // 见 docs/FAILURES.md #33。
  ['test/sch-pin-repair-gate.mjs'],
  // 布线器标志避让只能是「按设计开启」的开关，不能悄悄变成全局默认 ——
  // 它在 d14b/A2 上实测改善长绿线，但在 v5/A3/A4 上会降低实线率。见 docs/FAILURES.md #35。
  ['test/sch-avoidflags-gate.mjs'],
  // ── 布线 / DRC ───────────────────────────────────────────────
  ['test/route-order-gate.mjs'],
  ['test/sizes-accuracy-gate.mjs'],
  ['test/drc-verdict-gate.mjs'],
  ['test/fabcheck-drc-scope-gate.mjs'],
  ['test/fabcheck-selftest.mjs'],
  // 「fabcheck 说了什么」不许在读取端被丢掉。
  //
  // 守的是一个真 bug（2026-12-11 修）：`blockers` 这个字段有两种形状 ——
  // `scripts/fabcheck.js --json` 给 `[{id,msg,fix}]`，而 `core/ops.mjs` 的 op 信封
  // 把它 join 成**字符串**（数组叫 `blockerIds`）。`boardVerdict` 读信封却写
  // `Array.isArray(j.blockers)` ⇒ 6 条真阻断全丢，reasons 里只剩一句
  // 「退出码 1 但未给出阻断原因」—— 假指控 fabcheck，而缺陷在读取端。
  //
  // 四层断言：A 字段形状（bug 的前提）/ B 归一化纯函数（三形状都收、拒绝拿
  // blockerIds 冒充原因）/ C 端到端 reasons（每条都能对上一个 code）/ D 反证
  // （把读取端换回 Array.isArray 必须红）。已证会红：4 条 FAIL。
  ['test/fabcheck-blocker-reason-gate.mjs'],
  // 板类声明（`board-manifest.json`）的**语义**契约，不只是 schema 形状。
  //
  // 它守的是 fabcheck 自己的新能力：装饰板 / 结构件可以「按板类不需要」某些产物。
  // 而任何能**降低阻断**的声明都有同一种腐化方式 —— 变成一块橡皮擦（谁想通过就写个
  // decorative）。所以每个抑制场景都成对断言：带声明 → exit 0，**同一份产物拿掉声明**
  // → 原阻断必须回来。没有这道闸门，「判据认了这份声明」和「声明是真的」就分不开。
  ['test/board-class-gate.mjs'],
  ['test/via-restore-accounting.mjs'],
  ['test/epvia-size-gate.mjs'],
  ['test/stitch-crossnet-accounting.mjs'],
  ['test/runall-exitcode-gate.mjs'],
  ['test/runall-fabcheck-on-fail.mjs'],
  ['test/rundir-space-gate.mjs'],
  // 自愈阶梯的「单调最优棘轮」（core/monotonic-ladder.mjs）：它决定「历史最优快照是哪一份」。
  // 它**不产出新的通过/不通过**，所以坏了不会让任何下游闸门变红 —— 只是把更差的一次
  // 选成最优，产物依然是块板。这正是最难被发现、也最贵（白跑 2–20 分钟构建）的坏法。
  // 穷举 + 固定 seed 属性测试 + 语料里真实发生过的坏形状，逐条钉住文件头的不变式。
  ['test/monotonic-ladder-gate.mjs'],
  // 棘轮**真的被 run-all.ps1 调用**、而且结果被消费（不是只多打一行日志）。
  // 静态锚点找调用点/消费点/降级分支 + 真跑 CLI 验退出码契约 + 可选 pwsh 语法门。
  // 没有它，「接线被删掉」和「接线在」在其它闸门的读数上完全一样。
  ['test/monotonic-ladder-wire-gate.mjs'],
  // ── 交付 / 接口 ──────────────────────────────────────────────
  ['test/smoke.mjs'],
  ['test/plugin-harness.mjs'],
  ['test/cli-contract.mjs'],
  // 新操作 `charm`（一张角色图 → PCB 挂件）的入口契约。
  //
  // cli-contract 只钉住「charm 出现在操作集合里、access 是 write」，它不回答：
  //   · 参数键名是不是 kebab-case（写成 goldDense 时 CLI 会退 2 说「不认识的参数」）；
  //   · 干跑会不会偷偷落盘（`--dry-run` 的全部价值就是零写盘）；
  //   · 显式 `PCB_CHARM_DIR` 指向坏路径时会不会**静默回退**到 vendor 里的副本；
  //   · `core/charm.mjs` 为避开循环依赖抄的那份 `LOCAL_CODES` 有没有和
  //     `core/ops.mjs` 的 `ERROR_CODES` 漂开 —— 后者漂开时不会有任何程序报错，
  //     只是 CLI / MCP 按 `code` 分支开始失灵。
  // 默认（不带 --e2e）零网络、不写盘、不需要 uv / 技能目录，所以可以进 npm test。
  ['test/charm-gate.mjs'],
  ['test/mutants.mjs'],
  // ── 本轮新增能力（器件库 / 安装孔 / 外壳）────────────────────
  ['scripts/_catalog-verify.mjs'],
  ['test/catalog-index.test.mjs'],
  ['test/catalog-verify-selftest.mjs'],
  ['test/mounting-holes.test.mjs'],
  ['test/enclosure-verify-selftest.mjs'],
  // build-board 的参数/路径解析。这是唯一覆盖「绝对路径 vs 相对路径」的闸门：
  // 同一函数里 join 与 resolve 并存过，导致 core/ops.mjs 的 build-board op
  // （传绝对路径）必然红在「设计文件不存在」，而人手敲相对路径却是好的。
  // 该闸门已被反向证明会红（把 resolve 改回 join 即红）。
  ['test/build-board-args.mjs'],
  // EDA 单客户端互斥。**这条是「两个会话不同时驱动 EDA」的唯一机械保证。**
  //
  // EDA 专业版是单客户端程序：两个进程同时驱动它 → 导出挂死 + EDA 未响应。
  // 互斥靠仓库根的 `.pipeline.lock`，而它原先有四个洞（见 docs/EDA-LOCK-AUDIT.md）：
  //   ① 持锁期间从不刷新 mtime，而陈旧阈值 90 分钟 < 最坏构建 ≈118 分钟
  //      ⇒ 第二个 run-all 会把**活锁**判死并接管；
  //   ② 陈旧锁清理是「先判后删」，两个等待者可同时判陈旧 ⇒ 两个持有者；
  //   ③ 放锁不校验所有权，A 崩溃→B 接管→A 的 finally 删掉 B 的锁；
  //   ④ run-all 内部调 verify-drc.js 等，若它们也抢锁会与父进程自我死锁。
  //
  // 这道闸门分四层验：结构（保护还在不在）/ 行为（隔离目录里真跑一遍）/
  // 模块（core/eda-lock.mjs 自证）/ 判据一致（两处实现不许漂移）。
  // **已反向证明**：把五项保护逐个删掉，闸门 5/5 全部变红。
  ['test/eda-lock-gate.mjs'],
  // 锁**文件格式**契约。`.pipeline.lock` 有 5 个独立消费方（跨语言、跨进程）：
  // 首行必须是 pid=、必须是逐行 key=value。同时验证陈旧判据三条分支
  // （新格式看心跳 / 老格式看 mtime / 缺 pid 的坏锁终判陈旧），
  // 以及 goal 要求的六项可观测字段。带 --selftest-red 自证会红。
  ['test/eda-lock-format-gate.mjs'],
  // 锁**单例性**：起 5 个真子进程并发抢，断言恰 1 个成功。
  //
  // 为什么必须用真进程：同一进程里的 Promise.all 共享事件循环与同一个 pid，
  // 测出来的是「代码里有没有 await 竞态」，而事故形态是**两个独立进程**
  // 同时驱动 EDA。这条只在进程层面成立才有意义。
  // 同时验证崩溃接管（强杀持锁者 → 能接管且留痕 took_over_from）
  // 与「活锁存在时第二个必须明确失败」。带 --selftest-red 自证会红。
  ['test/eda-lock-singleton-gate.mjs'],

  // 文本行尾完整性：不许有双 CR（\r\r）。
  //
  // 2026-12-08 实测：补丁脚本在 CRLF 文件上做 split('\n').join('\r\n')
  // 产生了双 CR，写坏两个文件并**已经提交**。node --check 通过、程序照跑 ——
  // 只有「两个独立读数对不上」才暴露：doc-refs 说 503 行，
  // PowerShell Get-Content 说 1004 行（它把单 CR 也当行分隔，双 CR 使行数翻倍）。
  // 所以这条闸门用两个独立口径（双 CR 处数 / 孤立 CR 数）互相校验。
  // 带 --selftest-red 自证会红。
  ['test/text-integrity-gate.mjs'],

  // 普查不许覆盖「已发布的证据快照」。
  //
  // `out/_probe/fab-census.json` 是入库文件：随仓库发布的冻结测量，也是
  // docs/MEASUREMENTS.md / README.md 等 8 个入口的唯一数字真源。
  // 而 fab-census.py 原先把输出路径写死成它 ⇒ **每次普查都覆盖证据**。
  // 实测（2026-12-07 夜，同一份未改文档，28 分钟四个相反结论）：
  //   21:07 快照 237 → PASS ／ 21:16 被覆盖成 243 → FAIL 9/16
  //   21:41 还原 237 → PASS ／ 23:1x 又被覆盖成 253 → 再次 FAIL
  // 闸门拿「新的一次测量」去比「旧文档里记的测量」，而文档一个字没改。
  // **这不是「文档有错」，是「锚点被换掉了」** —— 这种红最难查，因为人会先去改文档。
  // 现在：默认写 out/fab-census.last.json（不入库），发布必须显式 --out。
  // **已反向证明**：把默认路径改回证据路径（事故原状），闸门变红（3/3）。
  ['test/census-snapshot-gate.mjs'],
  // 普查**发布**闸门：`census publish` 是唯一能把「一次测量」提升成「入库证据」的动作，
  // 它先跑 validateForPublish 做五条校验，不过就拒。
  //
  // 在加这条闸门之前，那五条**一条测试都没有** —— 而「没有测试的校验」和「没有校验」
  // 在实际效果上是同一件事：它可能因为字段名拼错、条件写反、或被后来的人顺手放宽
  // 而完全空转，且没有任何东西会红。
  //
  // 五条规则各造一个「恰好只违反它」的样本，断言 ① 被拒 ② **拒的理由点名那一条**。
  // ② 比 ① 重要：若只是被别的规则顺手拦下，删掉那条规则测试仍然全绿。
  //
  // 顺带钉住 measurement_id 的三条不变量（可重算 / 只绑内容 / 戳记字段不进 id）
  // 与「拒绝时不许留半成品证据文件」「篡改可检出」。带 --selftest-red 自证会红。
  ['test/census-publish-gate.mjs'],
  // 引脚推导 / 未验证闸门。
  //
  // 守的是：`audit-design.js` 的「引脚号必须真实存在」检查，对**目录里没有 pins
  // 的器件**此前从不执行、且不报错。实测 847 个元件条目里 437 个（52%）属于这类。
  //
  // 三条出路逐条钉住：① 目录补了 pins → 真跑；② 两脚无源件 / 排针 → 可确定性推导，
  // 真跑且**必须说明依据**（静默推导 = 静默跳过）；③ 推导不出（IC）→ 必须报
  // [UNVERIFIED] 且明说「不是通过」。
  //
  // 同时钉住「IC 一律返回 null」—— 给 IC 造假引脚表是假通过，比不查更危险。
  // 带 --selftest-red 自证会红。
  ['test/pin-derive-gate.mjs'],
  // 构建前 lint 闸门。
  //
  // 守的是：`core/ops.mjs` 的 build 在 spawn 之前**只检查文件存在**。接入 design-lint 前，
  // 料号不存在 / 引脚名写错 / 位号重复 / 网络只连一个脚 / 拿 --free 起点去构建，
  // 全都要等流水线跑完（90–300 秒，最坏 590s × 4 档）才发现。
  //
  // 逐条钉住：① 六类结构错误逐类被拒且理由点名该类；② **真实设计不被误伤**
  // （假红会让这道闸失效 —— 我第一版因未展平 `GND:["3","6"]` 造了 27 个假红）；
  // ③ 读不到文件退 2（没量成）不是退 1；④ 引脚表未知默认挡住但 --allow-unverified 可放行；
  // ⑤ build 真的在 spawn 前拦住（耗时断言 < 10s，比「runDir 为空」这种自述更硬）。
  // 带 --selftest-red 自证会红。
  ['test/design-lint-gate.mjs'],
  // 修法命令可达性闸门。
  //
  // 被我自己逼出来的：我在 design-lint / audit-design 的「未验证」提示里让人跑
  // `node cli/pcb.mjs resolve-parts ...` —— **那个命令当时不存在**（UNKNOWN_OP）。
  // 这比不提示更糟：读者照着做会怀疑整个工具。本仓库记过「指向错的东西最难查」。
  //
  // 判据：① 源码里印出的每个 `cli/pcb.mjs <op>` 都必须真实存在
  // （OPS 表 ∪ 维护性子命令，且后者要**真的执行一次**验证，不能凭名单放过）；
  // ② 说「未验证」的地方必须给出可执行下一步；③ 反向证明扫描逻辑能认出假命令。
  ['test/remediation-command-gate.mjs'],
  // 板级放行结论闸门。
  //
  // 守的是六条不变式，每一条单独删掉都**不会**让任何程序报错，只会让结论悄悄变好：
  //   ① 六态优先级顺序（BLOCKED 压过 HOLD_FOR_HUMAN_ECO）
  //   ② **只能降级、永不升级**（穷举 72 种证据组合 + 加法顺序无关）—— 这是与
  //      「fabcheck 是唯一可下单权威」共存的前提
  //   ③ 规则 A：必需层未执行 ⇒ 最高 CONDITIONAL。**pcb-auto 至今没有电气仿真/降额/
  //      爬电/板级自证**，这条让它在结论上不可见地消失变得不可能
  //   ④ 失败闭合：没显式说 fabcheck 可下单 ⇒ 当不可下单
  //   ⑤ 自证未产出（击杀率 null/NaN）⇒ UNVERIFIED_CHECKER，不是通过
  //   ⑥ 四通道不合并：reasons 只装确定性阻断原因；模型意见不能升成也不能推翻 BLOCKED
  // 另钉住证据包：原子写（失败不留半成品）/ 拒绝覆盖 / 篡改与多加文件都能被发现 / 证书写明未覆盖范围。
  // 带 --selftest-red 自证会红。
  ['test/board-verdict-gate.mjs'],
  // 检查器变异击杀率。
  //
  // 比 --selftest-red 更强：后者只证明「某一条判据没写死」，前者回答「N 个已知缺陷里抓到几个」。
  // 每个变异必须声明「应当被哪条判据抓到」——退 1 但理由不符记为「理由不符」（比漏杀更隐蔽，
  // 因为它看起来杀掉了，而真正该抓它的那条判据可能已经坏了）。
  // 下限硬编码、无关闭开关；另断言语料条数下限（否则「100% 击杀」可能来自一条语料）。
  ['test/mutation-kill-gate.mjs'],
  // 板级结论**仲裁器源码**的变异击杀率（与上一条互补，不重复）。
  //
  // 上一道变异的是**输入**（设计 JSON），检查器固定。它留下一个盲区：
  // 仲裁器源码可以被改坏而闸门全绿 —— 最危险的形状只差一个片段，
  // 删掉 `|| notRun.length` 就能让「必需层未执行」再也压不住 CONDITIONAL，
  // 结论被**升级**，而没有任何数据被改过。
  //
  // 做法：把 core/board-verdict.mjs 镜像进临时目录、只改一处、跑**真闸门**
  // （board-verdict-gate.mjs，走它原本的 ROOT/core 布局，不加 --module 开关 ——
  // 加了就能靠「指向假模块」伪造击杀）。要求退 1 且 FAIL 行命中该抓它的那条断言。
  // 已证可失败：加上它之前，「层错误不算阻断」这个变异体让老闸门全绿（漏杀 1/11），
  // 补上「证据层自身出错 ⇒ BLOCKED」断言后才 11/11。
  // 下限硬编码、无关闭开关；语料条数下限防「100% 击杀」来自两三条语料。
  ['test/board-verdict-mutation-gate.mjs'],
  // 板级结论仲裁的结构不变式：**穷举**证明「只能降级，不能升级 fabcheck 结论」。
  //
  // 上一道（mutation-gate）变异的是源码文本，回答「改坏一处还能不能被抓住」；
  // 这一道变异的是**输入**，回答「输入空间里有没有任何一个点能拿到不该拿的结论」。
  // 两者互补：前者防改动，后者防逻辑漏洞。
  //
  // 为什么必须穷举而不是挑样本：`arbitrate()` 是纯函数（无 IO），
  // 7 维笛卡尔积共 384 个组合，全部跑完不到 1 秒。之前只验了 8 块真实板，
  // 那只证明「存在符合的样本」，证明不了「不存在反例」。
  //
  // 三条不变式：I1 fabcheck 不可下单（false/undefined）⇒ 不得优于 BLOCKED；
  // I2 有 notRun ⇒ 不得 VERIFIED；I3 自证未达标/null ⇒ 不得 VERIFIED/CONDITIONAL。
  // 另断言 VERIFIED 可达但**只**在那一个全干净的组合下可达。
  //
  // 闸门自证：内置 selftest() 复制源码注入 3 个变异再穷举，3 个必须全被杀。
  ['test/board-verdict-invariant-exhaustive.mjs'],
  // fabcheck-matrix-decide 是纯函数单测（毫秒级、不碰 out/），先跑它：
  // 退出码语义（0/1/2 三态）错了的话，下面那张矩阵的结论根本不可信。
  ['test/fabcheck-matrix-decide.mjs'],
  // 15 板型的可下单性回归矩阵。**曾经不在这张清单里**，于是 48 道闸门全绿的同时
  // 它是红的（「一个不被跑的检查不是检查」）。
  // 接进来的同时加了声明式基线 docs/FABCHECK-MATRIX-BASELINE.json：
  // 只对「不在基线里」的失败退 1；「没产物」归 2 而不是 1（全新 clone 的正确状态）。
  // 基线每修好一条必须缩小一条，矩阵发现「声明过但没失败」会提示。
  ['test/fabcheck-matrix.mjs'],
  // 天线覆盖：带天线模组的设计必须有 _placement（或在基线里声明）。
  // 填的是「天线朝外」这条规则的盲区 —— 那个判据（_enclosure-verify）只在
  // **有外壳产物**的目录上跑，于是「还没 build 的新设计」它一个字都不说。
  // 实测 2026-12-07T21:53+08:00：18 个带模组设计里 9 个没有 _placement。
  ['test/antenna-coverage.mjs'],
  // 布线难度代理量具（scripts/place-mst.mjs）。antenna-placement 现在用它报
  // 「这次挪动让布线变难了多少」，那个数是**决策依据** —— 量具错了结论就错，
  // 而错的量具不报错，只给出一个看起来合理的数字。
  // 含实测复现层：能精确复现 core/place-audit.mjs 的 mstLengthMm（差 0.0000mm）。
  ['test/place-mst.test.mjs'],
  // 槽禁布区遥测：pipeline3.js 7.4 承诺「必须记 found/created/…，不许写一句
  // 『已加禁布区』就算完」。它记了，但 239/239 产物都是 created=0 —— 那段代码
  // 在整个语料上**一次都没成功创建过禁布区**，而没人读这个数。
  // 这是 esp32-usbc 不可下单的唯一阻断（Clearance Error | Slot Region to Track）的根因。
  // 本闸门只读 _log.json 遥测，不跑 EDA（毫秒级）。
  ['test/slot-keepout-telemetry.mjs'],
  // 闸门的闸门：验证上面那几道「扫目录」的闸门在坏输入下**真的退 2**，
  // 而不是退化成「空集合 + 通过」。仓库契约写了这条，但此前从未被验证过 ——
  // 一句没被验证的承诺，和一句没有的承诺，区别只是前者更让人放心地忽略。
  // 配套反向证明 out/_probe/prove-gates-degrade.py：4 处注入全部被抓到
  // （含「永远退 2 的废闸门」，这条靠「正常态必须 PASS」的对照断言抓到）。
  ['test/gates-degrade-safely.mjs'],
  // 布线代价否决线：antenna-placement 选朝向时，若 MST 涨幅超阈值（默认 25%）
  // 默认**不写盘**并要求人确认。此前那个数字只是打印，不参与任何判断 ——
  // 于是「天线修好了」成立，代价没人管。
  // 该测试判的不只是退出码，还判替代建议的**方向**（更省布 / 不多挪器件），
  // 因为写这段时连错两次：退出码都是 1，但建议是反的。
  ['test/antenna-placement-veto.test.mjs'],
  // 天线禁区几何一致性：_placement 与 _antennaKeepout 是各存一份的配置，
  // 改了一个忘了改另一个，禁区就会飘到错位置 —— 而**不会报错**（照样 built:true）。
  // 判据全部由 _placement + 模组几何推出（无需产物）：y1=cy∓back、y0=板边、
  // x 中心对齐、allowDesignators 含模组。公式在 8 个手工配置上 8/8 复现。
  ['test/antenna-keepout-geometry.mjs'],
  // 锁可重入性：`build-board.mjs` 自己会等 .pipeline.lock，但不认识
  // PCB_AUTO_EDA_LOCK_TOKEN。于是照 AGENTS.md 的推荐形态
  //   eda-lock run -- node scripts/build-board.mjs ...
  // 去跑它 → 父进程持锁、子进程等锁 → **自己等自己** 900 秒后放弃（实测 exit=2，15 分钟）。
  // 而报错是「别的会话在跑同一仓库」—— 会把人引向「并发冲突」这个错误归因。
  // 本闸门判的是「误包时是否 1 秒内报错退出」，不是猜哪些文件在等锁。
  // 「输入被中途换掉 ⇒ 退 2；没换 ⇒ 闸门自己的结论一分不改」。
  //
  // 动机是真实的、反复发生的：2026-12-07 夜，同一份**一个字都没改**的文档
  // 在 28 分钟内给出四个相反结论（21:07 PASS → 21:16 FAIL → 21:41 PASS → 23:1x FAIL），
  // 因为它的输入 out/_probe/fab-census.json 每轮普查都被覆盖。
  // 红的不是「内容错了」，是「量的时候对象在动」—— 报成「发现了失败」(1) 是归因错误，
  // 会让读者去改**正确的**文档。正确说法是「这一次没量成」(2)。
  //
  // 这道闸门自己必须是**双向**的，否则它就成了一张免罪符：
  //   A 改输入 + 自述 0 → 必须 2；B 不改 + 自述 0 → 必须 0（防免罪符）；
  //   C 不改 + 自述 1 → 必须 1（真失败不被掩盖）；D 改输入 + 自述 1 → 必须 2。
  // 13 条断言把这四象限全测了，夹具用 out/_manifest-probe.json（不碰任何发布证据）。
  ['test/gates-manifest-gate.mjs'],
  // A/B 可比性：用产物做前后对比前，先排除「路由没跑完」的样本。
  // 我本轮就栽在这里 —— 把一次 routeState=TIMEOUT 的 125 叶子归因给「天线禁区」，
  // 而同一禁区配置另一次构建是 4 叶子（completed）。实测：completed 的叶子中位数 0，
  // 非 completed 是 105。拿叶子数做 A/B 前必须先过滤，否则会得出方向完全
  // 错误、却数字确凿的结论。
  ['test/ab-comparability.mjs'],
  // DRC「0/0」闸门：把「零违规」与「零测量」两种可能摊开，并标注未验证的设计假设。
  // 事实（2026-12-07，分母 247 份产物）：leaves=0 且 total>0 = **0 份**；
  // leaves=0 且 total=0（空树）= 176 份（71.3%），这些 fabcheck 全判「可下单」。
  // 流水线（pipeline3.js L8595）把空数组解释为「API 明确回答 0 条违规」——
  // **这是设计假设，尚未验证**。若空数组也可能来自「检查没跑」，这 176 份都要重看。
  // 验证方法：在已知有违规的板上做 verbose check，看它会不会给 []（需 EDA）。
  //
  // ⚠ 本闸门第一版曾断言「0/0 = 没测量」，用「同设计两种读数」当因果证据。
  //   该推断已被推翻：同名设计在不同日期的 Gerber/PnP 差异巨大（55p9fk4 Gerber
  //   差 43.2%、13pc12u PnP 差 2.5 倍），跨 run 比的是不同的板。
  ['test/drc-zero-zero.mjs'],
  // 槽孔禁布区「结构性失效」：pipeline3.js 7.4 用 pcb_PrimitiveFill(12) 找槽，
  // 而槽是**焊盘孔**（代码自己 L4684 记着）。实测 248 份产物里 found 恒 0、
  // created 恒 0，而 103 份板上确实有槽 —— 这不是「这次没找到」，是**永远找不到**。
  // 这个 0 看上去像「板上没槽」，于是机制失效会被读成「无需处理」。
  // 代码在 L4693 有意停在「只普查、不建禁布区」，理由是罩偏会堵死 GND 通道 ——
  // 本闸门要求这个「已量清、待决定」的状态可见且带数据，不许退化成一行 found: 0。
  ['test/slot-keepout-structural.mjs'],
  // 槽禁区几何：声明的 _copperVoids(kind='slot') 必须与钻孔文件的 G85 槽段逐条吻合
  // （容差 2.5 mil），且盒内 0 焊盘。几何来自 Drill_PTH_Through.DRL，不是猜的：
  // 两条交叉验证 —— 长度关系（遥测 len = G85 段长 + 直径）与坐标变换
  // （pcb_mil = drill_mm × 39.3700787，不翻转），四段全部对上。
  ['test/slot-void-geometry.mjs'],
  // `_copperVoids` 有效性：built > 0 只证明对象被创建，不证明布线器绕开了。
  // 实测（2026-12-08，分母 249 份产物）：74 份有禁区，58 份（78.4%）0 叶子 0 被穿；
  // 1 份（1.4%）禁区被走线穿过 —— esp32-usbc 的 4 条窄槽禁区，叶子 4→7、净效果更差。
  // 所以机制多数有效但不是保证；本闸门盯「建了却被穿过」这类不报错的失败。
  ['test/coppervoids-effectiveness.mjs'],
  // 槽孔朝向：pipeline 的槽矩形朝向 vs 钻孔 G85 实际朝向。
  // 实测（2026-12-08，分母 12 个产物 / 24 条槽）：**24 条全部朝向相反，零例外**。
  // 根因 pipeline3.js L6564 `horiz = |rot mod 180| < 45` 把 rot=180 判成长轴沿 X，
  // 而钻孔 G85 在同一槽上是 Δx=0（长轴沿 Y）。
  // 后果：clearance 按旋转 90° 的矩形推走线 ⇒ 修 4 条变 9 条 ⇒ 整轮撤回 ⇒
  // esp32-usbc 的 4 个 Slot Region 叶子永远消不掉（fabcheck 唯一阻断）。
  // 本闸门不改 pipeline3.js（另一会话持有），只让这个事实持续可见。
  ['test/slot-orientation.mjs'],
  // DRC「Slot Region」同一性：那个障碍物是槽，还是不镀铜的定位柱？
  // 实测（2026-12-08，分母 45 个产物 / 105 条 slotGeoCmp 障碍物）：
  // **44 条（41.9%）实为 NPTH 定位柱**（0.6mm 圆孔），中心距 0.17–0.20 mil。
  // 这解开了 esp32-usbc 十四轮的 fabcheck 阻断：DRC 报的「Slot Region」不是槽。
  // 而 pipeline3.js 的 NPTH 普查只遍历焊盘（定位柱不是焊盘）⇒ npthCount 恒 0，
  // 这个 0 被读成「板上没有 NPTH」，把答案藏了 13 轮。
  ['test/drc-slot-is-npth.mjs'],
  // 阻断产物的新旧分布：不许把修复前的旧账当现值。
  // cleanup.ps1 保留「最新 40 + 每设计最新 1」，后者可能比任何修复都旧，
  // 所以「最近 40 个里有几个可下单」必然混入旧账，**不是通过率**。
  // 判据是**时间顺序单调性**（最新阻断必须早于最新可下单），不自称因果 ——
  // 一旦某次重建反而坏掉，阻断产物会变成最新的，立刻红。
  ['test/blocked-artifact-staleness.mjs'],
  // 反例覆盖率：每个判据都必须有「会红」的反例自测（目标第 1 条的原话）。
  // 本轮补之前实测：`_enclosure-verify.mjs` 的 35 条 chk 断言里 **14 条没有反例**，
  // 包括 `base 宽/高/厚 = 规划值` 这四条**结构性尺寸**判据 ——
  // 它们失效时外壳尺寸错了、打出来装不上，而套件照样全绿。
  // 收紧匹配规则后还暴露出一个真缺口：base 的网格类 5 项（水密/非流形/边界/退化/单连通）
  // 从来没被喂过坏值（只有 lid 有），而 base 是承重件。已补。
  ['test/negative-coverage.mjs'],
  // 零样本行为：闸门在「out/ 里 0 个产物目录」时必须正确表达「没测成」。
  // 真的**去跑**，不靠「源码里有没有 process.exit(2)」这种文本证据 ——
  // 本 session 反复踩到「文本存在 ≠ 行为成立」。
  // 两类判定：依赖 out/ 产物的必须退 2/1 或明说没样本；
  // 自带样本（designs/ · 构造场景 · fixtures 快照）的允许退 0，但必须点名来源。
  // AGENTS.md 记载过真实事故：没有任何产物的全新克隆里报出「56 个目录 / 53 可下单」。
  ['test/zero-sample-behaviour.mjs'],
  // NPTH 定位柱禁布区的「推广性」：那条修复不能只在一个设计上成立。
  // 判据④ 特别重要 —— 产物板尺寸必须等于设计声明板尺寸，否则从该产物读出的
  // PCB 坐标不可直接搬（实测：旧产物走了 expand-1.25x，1875×1500 vs 声明 1500×1200，
  // 盒错位 238 mil）。这把「同名设计 ≠ 同块板」固化成断言。
  ['test/npth-void-generalization.mjs'],
  // 绝对坐标 × 板尺寸：expand-1.25x 重试阶梯会改变板尺寸，而设计里的
  // _placement / _antennaKeepout / _copperVoids 是**绝对 PCB 坐标**，不会跟着变。
  // 实测 8 个声明绝对坐标的设计里 2 个已失效（1 个报错、1 个静默通过）。
  // 最阴险的是它可能不报错：explicitPlacement 会报 moved=15 maxErrMil=0，
  // 因为它是按原坐标摆的 —— 但板变宽 438 mil，所有器件相对位置都变了。
  ['test/absolute-coord-board-size.mjs'],
  // 天线悬出量自洽性：旧公式 `bMinY - bb.minY` 硬编码底边，只在净空盒贴下边时正确。
  // 贴上边的设计会被算出 -608 mil 判成「埋入」——一个假失败（实测 esp32-usbc-esd）。
  // 这条闸门不看代码，只从遥测记录的数字按贴边方向独立重算，看能不能自洽。
  ['test/antenna-overhang-consistency.mjs'],
  // 孤儿产物：设计文件已不存在的产物，不许算进「失败」的分母。
  // 实测 2026-12-07T19:16:39Z：out/ 有设计名的产物 288 个，其中 27 个是孤儿
  // （涉及 18 个已不存在的设计名，含 3 个测试产物）—— 它们的失败**不可修**，
  // 混进分母会让通过率永远有一个够不到的天花板，而读的人不知道。
  ['test/orphan-artifacts.mjs'],
  // 禁布区「声明 → 建成」一致性：声明了 3 条、遥测说 built 3 还不够 ——
  // 盒子可能建在错位置、可能压住焊盘封死出线、可能罩的是一块空气。
  // 实测收益（Mic_V3 第 24 轮）：Slot Region to Track 10 → 3 → 0，DRC 叶子 33 → 18 → 7。
  ['test/coppervoids-built.mjs'],
  // DRC 叶子不稳定性：叶子数是随机变量，不是设计的属性。
  // 实测同一设计两次构建，「SMD Pad to Track」都是 7 条但**位置集合完全不相交**；
  // 极差中位 4、最大 351（58pha76 的 62 次构建落在 0~351）。
  // ⇒ 任何「叶子从 N 降到 M」的改善声明，若 M 落在该设计的波动范围内，就不能归因。
  // 可执行的检查：node test/drc-leaf-variance.mjs --check-claim <设计> <旧> <新>
  ['test/drc-leaf-variance.mjs'],
  // 禁布区「布线器承认」：叶子数是噪声大的下游结果（Mic_V5 处理/对照叶子分布重叠），
  // 但「布线器把某处报成 Slot Region 障碍」是当场行为，有坐标可核对。
  // 实测 Mic_V5 @1300x3700：有盒 0/52 次撞上、无盒 6/6 次撞上（坐标匹配声明盒子）。
  ['test/void-blocked-router.mjs'],
  // DRC 叶子按类型分解：总叶子里含**恒定**成分（如 SMD Pad to Track 恒为 7），
  // 它把处理组和对照组的下界都抬高，永远拉不开差距 —— 按总数判会得出「重叠」的错结论。
  // 实测（Mic_V3/Mic_V5/Mic_V6a_V4）：波动成分归零率 3/3 组有盒更高，按总数只有 1/3 组能分开。
  ['test/leaf-type-breakdown.mjs'],
  // 障碍物几何来源的诚实标签：外接盒冒充轮廓不许再叫 `contour`。
  // 实测历史 210 条 obsSrc 里 147 条（70%）是 contour —— 那个不劳而获的默认值；
  // 另 60 条（28.6%）明标 bbox。改后六个几何路径各有诚实标签，contour 进已废弃集合。
  ['test/obstacle-geometry-honesty.mjs'],
  // POLYGON 顶点解析：坐标错位会产生可识别指纹（box[0]===box[1] && box[2]===box[3]）。
  // 实测 padKind=POLYGON 54/54 命中该指纹（100%），TRACK 0/14、OBSTACLE 0/3。
  // 假的大盒子让布线器以为整片都是铜 ⇒ 放弃修复 ⇒ SMD Pad to Track 恒定 7。
  ['test/polygon-vertex-parse.mjs'],
  // 产物规范化顺序：fix-artifacts 原来在「自述通过」之后，而失败分支在此之前
  // continue —— 于是 ok=false 轮次的 PnP 全是 EDA 原版（UTF-16LE+TAB+"21.935mm"），
  // 贴片机读不了。实测 ok=false 97/99=98.0% 原始格式 vs ok=true 13/170=7.6%。
  ['test/artifact-normalize-order.mjs'],
  // 钻孔语义：过孔盖油不开窗，插件孔必须开窗。EDA 导出把两者混在一个文件里
  // （PTH_Through 的 99 孔里有 93 个是 Via 的过孔），导致
  //   · 声明 194 孔 / 唯一 101 孔（孔数计费翻倍、不去重的厂二次钻孔）
  //   · 插件焊盘孔 99 个 vs GBS 阻焊开窗 6 个（凭空多出 93 个元件引脚）
  ['test/drill-semantics.mjs'],
  // 短路严重度：cur=0 是铜层重叠（通电即死），0<cur<need 只是间距余量。
  // fabcheck 把两者都归成同一条阻断 drc.leaves.open。
  // 实测（分母 372 条去重违规点 / 61 个产物）：短路 186 = 50.0%，
  // 含至少一条短路的产物 48/61 = 78.7%。
  ['test/short-circuit-severity.mjs'],
  // 净距规划的线宽：走廊/dogleg 的 NEED 必须用**实际线宽**的半宽。
  // 旧代码写死 HALF=3.25（=6.5mil/2），但 thinHopeless 分支跳过了缩窄，
  // 走线仍是 10/12mil ⇒ NEED 少算 1.75~2.75 mil ⇒ 走廊「通过检查」但实际仍违规（假安全）。
  // 实测语料 410/411 = 99.8% 的配对都按旧值算过。
  ['test/need-halfwidth.mjs'],
  // 结构性无解：clearanceSkipTooShort 的「几何不允许」混着两件事 ——
  // 长度不够（能换走廊修）与**端点贴着障碍物**（dogleg 平移不改变端点 ⇒ 结构上无解）。
  // 实测（分母 215 条 / 44 个产物）：后者 167 = 77.7%，含它的产物 43/43 = 100%。
  ['test/structural-infeasibility.mjs'],
  // 可打样率：目标标准 #2 的全库可判定版本。此前没有任何闸门把
  // 「fabcheck exit 0 的比例」钉在全库上 —— 单板构建只知道一块板行不行，
  // §9.x 各闸门各盯一个缺陷，没人回答「现在全库是多少」。
  // 基线（2026-12-08T08:02:18+08:00，settle 180s，分母 276）：195 = 70.7% 可下单，
  // 危险方向分歧（自述通过但实际阻断）0 例。
  ['test/fab-ok-rate.mjs'],
  // 叶子类型回归：目标点名的「头号阻断 Slot Region to Track」有没有被修掉，
  // 此前没有闸门能回答 —— 单次构建只知「这块板还有几条叶子」，
  // 不知「这个类型在当前代码下还产生吗」。
  // 按产物 mtime 分新旧；新语料 < 3 个产物时明确标「证据弱」。
  // 实测（分母 79 个产物 / 3753 条叶子）：Slot Region 总 159 条、新 0 条，
  // 但新语料只有 1 个产物 ⇒ 证据弱，不等于已修复。
  ['test/leaf-type-regression.mjs'],
  // 成功分支的闸门读数不许为 null（「产物格式」假阴性）。
  // 实测：Crystal_RTC_Clock 重跑产物完美（ok=true/leaf=0/fabcheck exit=0/14 Gerber 8 层齐），
  // 但 run-all 报 exit 2「没能测量（这些闸门没有读数：产物格式）」——
  // $script:LastFmtBad 的唯一初始化点在**失败分支**，成功分支读到 $null。
  // 这是「读不到输入却报通过」的镜像：读得到输入却报没读到。
  ['test/fmt-null-gate.mjs'],

  // ── 量具与探针 ────────────────────────────────────────────────
  //
  // **它们不判定好坏，只把「未知 / 退化 / 成本」变成带分母的读数。**
  // 没有它们，讨论「性能与可复现性」就只能是感觉：同一句话在有人量过和没人量过之间，
  // 区别不是「更可信」，而是「是不是一个可反驳的主张」。
  //
  // 这三条都**全程离线**：只读 out/ 历史产物与设计，不启动 EDA、不跑构建。
  //
  // 确定性探针：把「同一设计多次运行结果不完全一致」这句文档措辞变成带分母的读数
  // （受控配对 = 同设计内容 + 同 pipeline3.js sha；不变键一致率）。
  // **主入口不进 CI**：它是探针，exit 1 是**读数**（当前语料 A 组一致率 78.22% =
  // 确实不完全一致），不是异常；把一条「结论为否」的探针挂进全量闸门，只会让套件
  // 长期红着，而长期红着的闸门只会教人忽略它。这里注册 --selftest（约 0.1 s），
  // 钉住它**自己的判据代码**（一致→0 / 不一致→1 / 跨版本→证据不足 / 缺键→不一致）。
  // 要读数就手动跑：`node test/determinism-probe.mjs`（约 0.5 s，写 out/_probe/determinism/）。
  ['test/determinism-probe.mjs', '--selftest'],
  // 判定层召回回放：量的是「被判『自评失败』的产物里，今天有多少其实能下单」——
  // 每一份都是已经跑完的 2–20 分钟构建被判定层白扔。三组计数（真阴 / 假阴 / 读不出）
  // 互斥，读不出的绝不并进前两组。
  // **主入口不进 CI**：实测两次 49.8 s / 62.0 s（跨过 60 s 口径，且波动大），
  // 并且它的 exit 1 同样是**结论**（假阴性率超基线阈值），不是回归。
  // 这里注册 --selftest（约 0.4 s），钉住三类归类。
  // 要读数就手动跑：`node test/judgment-recall.mjs`（约 50–62 s）。
  ['test/judgment-recall.mjs', '--selftest'],
  // 成本档位量具：回答「这块板落在哪一档、哪一档靠什么机制够不到」。
  // 它**永不用 1 表示「太贵」**（1 在本仓库留给「结论是否」），主入口退 0 且只要约 2.7 s，
  // 所以直接注册主入口。`--no-write` 是不让它往 out/_probe/cost/ 落盘：
  // 闸门只负责「量得出来」，读数文件由人显式跑时生成。
  ['test/cost-tier.mjs', '--no-write'],
];

const argv = process.argv.slice(2);
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
const failFast = argv.includes('--fail-fast');
/*
 * 额外要盯的输入（可重复）。**只能追加，不能替换**默认集 ——
 * 这是有意的：如果允许「缩小监视集」，那就能用一句参数把这道保护关掉，
 * 而关掉它的命令看起来完全无害。默认集必须始终在看着。
 *
 * 它存在是为了让测试能确定性地制造一次「输入变了」：
 *   node scripts/run-gates.mjs --only <某闸门> --manifest-watch <该闸门会写的文件>
 */
const watchExtra = argv.reduce((acc, a, i) => (a === '--manifest-watch' && argv[i + 1] ? acc.concat(argv[i + 1]) : acc), []);
const WATCHED = [...DEFAULT_INPUTS, ...watchExtra];

/*
 * **每道闸门额外要盯的输入。** 默认集兜底，这里是「这道闸门的输入不止默认那几个」的部分。
 *
 * 为什么必须按闸门声明、而不是把所有东西塞进一个全局集：
 * 闸门的「输入」是**各自不同**的 —— `syntax-gate` 的输入是源码树（含 out/_probe/ 下
 * 一批 .py 量具），`cli-contract` 只关心 cli/ 与 core/。用一套全局集去套所有闸门
 * 只有两种结局：要么漏（.py 漂移看不见，于是把那道真红归因错），要么噪声
 * （每个闸门都被无关文件的改动判成没量成，信号很快没人信）。
 *
 * 键 = GATES 里的脚本相对路径。值是监视项，支持 `dir/*.ext`。
 */
const GATE_WATCH = {
  // syntax-gate 扫的是全树源码（含未跟踪文件 —— 它被要求这样做，否则对新文件是瞎的）。
  // 实测依据（2026-12-08 00:11）：out/_probe/ 下两个一次性的 .py 补丁脚本刚被写坏时，
  // syntax-gate 立刻红在这两个文件上；它们被删掉之后又转绿。
  // 也就是说这道闸门的结论**确实依赖**那批 .py 的当下内容 —— 它必须被监视，
  // 否则一次「恰好在坏的瞬间跑到」会被报成「仓库里有语法错误」（真失败，1），
  // 而实际是「量的时候对象在动」（没量成，2）。
  'test/syntax-gate.mjs': ['out/_probe/*.py'],
  // 锁的两道闸门读的是模块源码，并在**临时目录**里跑真实 acquire ——
  // 它们的输入就是那个模块。刻意**不**监视仓库根 .pipeline.lock：
  // 别的会话正常持锁会让它们被误判成「输入变没量成」，而它们根本不碰那把锁。
  'test/eda-lock-format-gate.mjs': ['core/eda-lock.mjs'],
  'test/eda-lock-singleton-gate.mjs': ['core/eda-lock.mjs'],
  // 文本行尾完整性闸门扫**全树**文本文件，输入面就是所有文本文件。
  // 它纯读、不写任何被检文件，所以监视范围宽是安全的；
  // 「根本没扫到文件」由它自己的第一条断言（枚举到 >100 个）兜住。
  'test/text-integrity-gate.mjs': ['docs/*.md', 'core/*.mjs', 'cli/*.mjs', 'test/*.mjs'],
  'test/census-publish-gate.mjs': ['core/census-publish.mjs'],
  'test/pin-derive-gate.mjs': ['scripts/pin-derive.js', 'scripts/audit-design.js', 'designs/_catalog.json'],
  'test/design-lint-gate.mjs': ['scripts/design-lint.js', 'scripts/pin-derive.js', 'designs/_catalog.json', 'core/ops.mjs'],
  'test/remediation-command-gate.mjs': ['core/ops.mjs', 'cli/pcb.mjs', 'scripts/design-lint.js', 'scripts/audit-design.js'],
  'test/board-verdict-gate.mjs': ['core/board-verdict.mjs', 'core/board-layers.mjs', 'core/evidence-pack.mjs'],
  // 变异击杀率闸门的输入面 = 被变异的源码 + 它镜像进临时目录的支撑件 + 被它当判据跑的那道闸门。
  // 若运行中途有人改了其中任何一个，这一轮量的就不是同一个对象 ⇒ 记 ENV_INPUT_CHANGED(2)，
  // 不能记 1：漏杀与「源码在量的时候被改了」的处置完全相反。
  'test/board-verdict-mutation-gate.mjs': [
    'core/board-verdict.mjs', 'core/board-layers.mjs', 'core/evidence-pack.mjs',
    'test/board-verdict-gate.mjs',
  ],
  'test/mutation-kill-gate.mjs': ['scripts/design-lint.js', 'scripts/pin-derive.js', 'designs/_catalog.json'],
  // charm 闸门的读数直接依赖这四个文件：参数表 / 本地错误码镜像（charm.mjs）、
  // 错误码真源（ops.mjs）、CLI 的 kebab 参数解析（pcb.mjs），以及那张固定输入图。
  // 其中任何一个在运行中被改写，这一轮量的就不是同一个对象 ⇒ 记 ENV_INPUT_CHANGED(2)，
  // 不能记 1：那会让读者去改「正确的」代码。
  'test/charm-gate.mjs': ['core/charm.mjs', 'core/ops.mjs', 'cli/pcb.mjs', 'test/fixtures/charm-face.png'],
};

function watchedFor(gatePath) {
  const extra = GATE_WATCH[gatePath] || [];
  // 去重但保序：默认集在前（它们是「共同输入」），闸门自己的在后
  return [...new Set([...WATCHED, ...extra])];
}

/*
 * --append-gate <路径>：把一道**不在清单里**的脚本也跑一遍。**测试专用。**
 *
 * 为什么需要它：验证「输入被改写 ⇒ 2」这条判据时，必须有一道能被精确控制
 * 「何时改写、自述什么退出码」的**夹具**闸门。夹具不能进 GATES ——
 * 一道可以按环境变量返回任意退出码的「闸门」如果进了清单，就等于给计数加了
 * 一个可被人随意操纵的项。
 *
 * 与 --manifest-watch 同一套原则：**只能追加，不能移除**。
 * 任何能减少被检查范围的参数，都会变成「一句话关掉这道保护」的开关。
 */
const appendGates = argv.reduce((acc, a, i) => (a === '--append-gate' && argv[i + 1] ? acc.concat([[argv[i + 1]]]) : acc), []);
const selected = only
  ? GATES.filter((g) => g.join(' ').includes(only)).concat(appendGates)
  : GATES.concat(appendGates);

if (argv.includes('--list')) {
  for (const [i, g] of selected.entries()) console.log(`${String(i + 1).padStart(2)}. node ${g.join(' ')}`);
  console.log(`\n共 ${selected.length} 条`);
  process.exit(0);
}
if (!selected.length) {
  console.error(`--only ${only} 没有匹配到任何闸门（清单共 ${GATES.length} 条）`);
  process.exit(2);
}

const t0 = Date.now();
const results = [];

console.log(`闸门链：${selected.length} 条${only ? `（--only ${only}）` : ''}`);
console.log('='.repeat(78));

for (const [i, g] of selected.entries()) {
  const label = g.join(' ');
  const scriptPath = join(ROOT, g[0]);
  // 脚本不存在 ⇒ 环境问题（2），不是「发现失败」（1）。
  // 不这样的话 node 会报 Cannot find module 并退 1，
  // 于是「清单里写错了文件名」会被报成「代码有 bug」—— 处置完全相反。
  if (!existsSync(scriptPath)) {
    const ms = 0;
    results.push({ label, code: 2, verdict: 'ENV', ms });
    console.log(`${String(i + 1).padStart(2)}/${selected.length} ENV   ${'    0.0'}s  ${label}`);
    console.log(`      ⚠ 文件不存在：${g[0]}（清单与实际不符，按环境问题记，不按失败记）`);
    if (failFast) break;
    continue;
  }
  const s = Date.now();
  // 跑之前取一次输入快照：用来判断「这道闸门量的时候，对象有没有在动」。
  const gateWatched = watchedFor(g[0]);
  const snapBefore = snapshotInputs({ root: ROOT, paths: gateWatched });
  const r = spawnSync(NODE, g.map((p) => (p.startsWith('-') ? p : join(ROOT, p))), {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 900000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ms = Date.now() - s;
  const snapAfter = snapshotInputs({ root: ROOT, paths: gateWatched });
  const changedInputs = snapBefore.ok && snapAfter.ok
    ? diffManifests(snapBefore.manifest, snapAfter.manifest)
    : [];
  // 退出码语义由各闸门自己保证：0 通过 / 1 发现失败 / 2 环境问题。
  // 这里**不做转换**，也不把非 0/1/2 猜成某种含义 —— 猜会把「被信号杀掉」
  // 说成「代码有问题」。
  const code = r.status === null ? -1 : r.status;
  const d = decideGateVerdict({ gateCode: code, changedInputs });
  // **保留 d.verdict 原样**（含独立的 ENV_INPUT_CHANGED），不要折成 ENV ——
  // 「输入在动」与「机器缺东西」处置不同，混成一个词就没人知道该做什么。
  const verdict = d.verdict;
  results.push({
    label, code, verdict, ms,
    // 保留闸门自己的码与不可采信的原因，供汇总与排查用
    gateCode: d.gateCode, inputChanged: d.changed, why: d.reason,
  });

  // 显示用的短标签：ENV_INPUT_CHANGED 太长会破坏对齐，用 ENV* 并在下面单独解释。
  const tag = (verdict === 'ENV_INPUT_CHANGED' ? 'ENV*' : verdict).padEnd(5);
  console.log(`${String(i + 1).padStart(2)}/${selected.length} ${tag} ${(ms / 1000).toFixed(1).padStart(6)}s  ${label}`);

  if (d.verdict === 'ENV_INPUT_CHANGED') {
    // 这条必须**单独**打出来：它和「环境缺东西」处置完全不同 ——
    // 一个是「去备环境」，一个是「等没人动它再量一次」。
    console.log('      ⚠ 输入在运行期间被改写，本次结论不可采信：');
    for (const c of d.changed) console.log('        ' + c.path + '  ' + String(c.before) + ' → ' + String(c.after));
    console.log('      处置：等那条并行写入停下来再重跑本闸门。不要因此去改文档/锚点。');
  }
  if (verdict === 'ENV_INPUT_CHANGED') {
    /*
     * 输入漂移时不 dump 闸门输出：那份输出是它在**当时那份输入**上的结论，
     * 而我们已经判定它不可采信。把 25 行无关警告打出来只会淹没真正的原因
     * （"哪个文件变了"），让人去追 WARN 而不是等一次干净的窗口。
     */
  } else if (verdict !== 'PASS') {
    // 输出有界：只打最后 25 行。全文在需要时用 --only 单独跑。
    const txt = `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n');
    const tail = txt.slice(-25);
    if (tail.length && tail[0] !== '') {
      console.log('      ┌── 末 25 行输出 ──');
      for (const l of tail) console.log('      │ ' + l.slice(0, 200));
    }
    if (code === -1) console.log('      ⚠ 进程未正常退出（超时或被信号终止），这不是「代码有问题」也不是「通过」');
    if (failFast) {
      console.log('\n--fail-fast：已停在第一个非 PASS');
      break;
    }
  }
}

/*
 * 汇总交给 _manifest-decide 的 aggregate：优先级是
 *   真失败（输入没变却 FAIL/CRASH） > 没量成（ENV / 输入被改写 / 没跑到） > 通过
 *
 * 为什么真失败优先：一个「输入没变却确实失败」的闸门是可复现的真实缺陷，
 * 不该因为另一道闸门的输入漂移被整体盖成「没量成」。
 */
const unrun = selected.length - results.length;
const agg = aggregate(results, unrun);
const { passed: pass, gateCount, fail, env, crash, inputChanged } = agg;

console.log('='.repeat(78));
console.log(`通过 ${pass} / 跑了 ${results.length} / 清单 ${selected.length}`);
// 注意：这里都是**数字**（来自 aggregate），不是数组。用 .length 会得到 undefined
// 并让下面的 `if (...length)` 恒假 —— 实测就是这样把一道 FAIL 报成了 PASS。
const pick = (v) => results.filter((r) => r.verdict === v);
if (fail) {
  console.log(`\n✗ 发现失败 ${fail} 条（输入未变却确实失败 ⇒ 可信的失败）：`);
  for (const r of pick('FAIL')) console.log('    ' + r.label);
}
if (env) {
  console.log(`\n⚠ 环境问题 ${env} 条（不是代码失败，是这台机器缺东西 ⇒ 去备环境）：`);
  for (const r of pick('ENV')) console.log('    ' + r.label);
}
if (inputChanged) {
  console.log(`\n⚠ 输入被中途改写 ${inputChanged} 条（不是失败、也不是机器缺东西 ⇒ 等它别动再量一次）：`);
  for (const r of pick('ENV_INPUT_CHANGED')) {
    console.log('    ' + r.label);
    for (const c of r.inputChanged || []) console.log(`        ${c.path}  ${c.before} → ${c.after}`);
  }
}
if (crash) {
  console.log(`\n✗ 异常退出 ${crash} 条（超时/信号，既不是通过也不是代码失败）：`);
  for (const r of pick('CRASH')) console.log('    ' + r.label);
}
if (unrun > 0) {
  console.log(`\n⚠ 有 ${unrun} 条**没跑**（--fail-fast 截断）。这个数字不是通过。`);
}
console.log(`耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// 0/1/2 三分：只报一种含义，别让退出码兼职。
// 优先级与判据一致（见 test/_manifest-decide.mjs 的 aggregate）：
//   真失败（输入未变却 FAIL/CRASH） > 没量成（ENV / 输入被改写 / 没跑到） > 通过
if (fail || crash) {
  console.log(`\n${agg.verdict}`);
  console.log(`  ${agg.why}`);
  process.exit(1);
}
if (env || inputChanged || unrun > 0) {
  console.log(`\n${agg.verdict}`);
  console.log(`  ${agg.why}`);
  process.exit(2);
}
console.log(`\n${agg.verdict}`);
console.log(`  ${agg.why}`);
process.exit(0);
