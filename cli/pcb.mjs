#!/usr/bin/env node
/**
 * pcb-auto · 通用 CLI
 *
 * 任何一个能执行 shell 的 Agent 都能用这个，不需要 MCP、不需要插件、不需要 SDK。
 * 输出默认是单行 JSON（stdout），日志走 stderr —— 这样 `pcb fabcheck | jq` 永远可用。
 *
 * 用法：
 *   pcb list
 *   pcb describe build
 *   pcb doctor
 *   pcb fabcheck out/d1
 *   pcb census --settle 180
 *   pcb idea-to-design "做一个 SHT30 温湿度采集板" --dry
 *   pcb build designs/d1.json
 *   pcb verify --skipCensus
 *   pcb --version
 *
 * 退出码语义（稳定契约，可被脚本依赖）：
 *   0  成功 / 可下单 / 判定通过
 *   1  判定结果为「否」（不可下单、流水线失败、校验失败、有阻塞项）—— **这是结果，不是错误**
 *   2  调用错误（参数缺失、路径不存在、环境不对）
 *
 * exit 2 的输出是**结构化信封**（`{ok:false, error:{code,message,detail}, nextAction}`），
 * `error.code` 是稳定枚举：BAD_ARGS / UNKNOWN_OP / MISSING_INPUT / ENV_MISSING / NOT_A_DIR
 * （另有 TIMEOUT / ABORTED / MEASUREMENT_FAILED 三个「没能测」的细分）。
 * 别去正则匹配中文散文 —— 散文一改，脚本就静默失效。
 */

import { ERROR_CODES, OPS, VERSION, dispatch, hasOp, invocationError, listContracts, opContract, ROOT } from '../core/ops.mjs'

const argv = process.argv.slice(2)

/** 极简参数解析：--key=value / --key value / --flag，外加按声明顺序绑定的位置参数。 */
function parseArgs(argvList, spec) {
  const out = {}
  const positional = []
  // 不认识的 `--flag` 必须单独收集，**绝不能**当成位置参数。
  //
  // 以前它是 `positional.push(a)`：于是 `pcb build x --dry` 里的 `--dry` 会被
  // 下面那段「按声明顺序填空」的逻辑吃掉，变成 build 的下一个参数的**值**。
  // 实测后果：`--dry` 落进 `allowPartial`，成了真值 → 静默打开 allowPartial。
  // 用户以为自己要了一次试跑，实际拿到的是十分钟真构建 + 语义被改过。
  // 一个拼错的开关不该同时「被忽略」和「改变行为」，更不该不报错。
  const unknown = []
  for (let i = 0; i < argvList.length; i++) {
    const a = argvList[i]
    if (!a.startsWith('--')) { positional.push(a); continue }
    let key = a.slice(2)
    let val
    const eq = key.indexOf('=')
    if (eq >= 0) { val = key.slice(eq + 1); key = key.slice(0, eq) }
    const def = spec[key]
    if (!def) { unknown.push(a); continue }
    if (def.type === 'boolean') {
      out[key] = val === undefined ? true : !/^(false|0|no)$/i.test(val)
    } else if (def.type === 'integer') {
      out[key] = Number(val === undefined ? argvList[++i] : val)
    } else {
      out[key] = val === undefined ? argvList[++i] : val
    }
  }
  // 位置参数按声明顺序填进还没给值的键：`pcb fabcheck out/d1` 等价于 `--dir out/d1`
  const order = Object.keys(spec)
  let k = 0
  for (const p of positional) {
    while (k < order.length && out[order[k]] !== undefined) k++
    if (k >= order.length) break
    const key = order[k]
    /*
     * `string[]` 类型的参数**吃掉剩下的所有位置参数**。
     *
     * 不这样做的后果（实测 2026-12-08）：`resolve-parts C14663 C86346` 里
     * `lcsc` 吃掉 C14663，C86346 继续按顺序填进**下一个键**（`dryRun`），
     * 于是第二个料号被静默丢掉，而 `dryRun` 变成字符串 `"C86346"`（真值 ⇒ 还进了预演模式）。
     * 用户以为解析了两个，实际只解析一个，且行为被悄悄改了 ——
     * 与这个函数上面那段注释里 `--dry` 落进 `allowPartial` 是**同一个 bug 形状**。
     *
     * 数组键只能写在参数表末尾才符合这个规则；`resolve-parts` 的两个参数
     * 顺序是 lcsc, dryRun —— dryRun 是 boolean 且用户会用 `--dryRun` 显式给，
     * 不会靠位置参数，所以这里安全。
     */
    if (spec[key].type === 'string[]') {
      out[key] = positional.slice(positional.indexOf(p))
      return { out, unknown }
    }
    out[key] = spec[key].type === 'integer' ? Number(p) : spec[key].type === 'boolean' ? p === 'true' : p
    k++
  }
  return { out, unknown: unknown.concat(positional.slice(order.length)) }
}

function usage() {
  const lines = [
    'pcb-auto · 自然语言想法 → 可下单 PCB',
    '',
    '用法： pcb <操作> [参数…] [--human]',
    '       pcb list [--json]',
    '       pcb describe <操作> [--human]',
    '       pcb doctor [--human]',
    '       pcb --version',
    '',
    '操作：',
  ]
  for (const [name, op] of Object.entries(OPS)) {
    const a = op.access
    lines.push(`  ${name.padEnd(16)} ${op.summary}`)
    lines.push(`      ${`[${a.effect}${a.needsEda ? ' · 需要 EDA' : ''}]`.padEnd(22)} 依赖：${a.needs.join(', ')}`)
    for (const [k, v] of Object.entries(op.args)) {
      lines.push(`      --${(k + (v.required ? '*' : '')).padEnd(14)} ${v.description || v.type}`)
    }
  }
  lines.push('', `仓库根：${ROOT}`, '(可用环境变量 PCB_AUTO_ROOT 覆盖)',
    `版本：${VERSION}（唯一真源：package.json）`, '',
    '退出码：0 通过 / 1 判定为否（结果，非错误）/ 2 调用错误')
  return lines.join('\n')
}

/** 单个操作的完整契约（给人看）。 */
function humanDescribe(c) {
  const lines = [
    `${c.name} —— ${c.summary}`,
    `  ${c.summaryEn}`,
    '',
    `  副作用：${c.access.effect}    需要 EDA：${c.access.needsEda ? '是' : '否'}    幂等：${c.access.idempotent ? '是' : '否'}`,
    `  运行时依赖：${c.access.needs.join(', ') || '（无）'}`,
    '',
    '  参数（* = 必填）：',
  ]
  const args = Object.entries(c.args)
  if (!args.length) lines.push('    （无参数）')
  for (const [k, v] of args) {
    lines.push(`    --${(k + (v.required ? '*' : '')).padEnd(14)} ${String(v.type).padEnd(8)} ${v.description}`)
  }
  lines.push('', '  退出码：')
  for (const [code, meaning] of Object.entries(c.access.exitCodes)) lines.push(`    ${code}  ${meaning}`)
  lines.push('', '  可直接复制的示例：', `    ${c.example}`)
  return lines.join('\n')
}

/** 把结果渲染成给人看的一行或几行。 */
function human(opName, r) {
  switch (opName) {
    case 'idea-to-design':
      return r.ok
        ? `设计 ${r.complexity}：${r.components} 器件 / ${r.connections} 连接 / ${r.nets} 网络` +
          (r.path ? `\n  已写入 ${r.path}` : '\n  (dry，未写盘)') + `\n  网络 ${r.netsList}\n  ${r.parts}`
        : `编译被拒绝（exit ${r.exitCode}）：\n${r.error?.message || r.reason || ''}`
    case 'charm': {
      // 回执由 core/charm.mjs 产出：`dir` / `stages` / `outputs` / `fabcheck`。
      // 所有字段都可能缺席（例如 --gerber=false 时没有 outputs.gerberZip），所以每条都先判类型：
      // 人读输出里出现 `undefined` 比少一行更糟 —— 它让人以为「有个值叫 undefined」。
      // dry-run 是**另一种信封**（plan，不是结果），单独先处理。
      if (r.plan && typeof r.plan === 'object') {
        const cmds = Array.isArray(r.plan.commands) ? r.plan.commands : []
        return `DRY-RUN  计划已生成，未执行、未写盘` +
          `\n  技能目录 ${r.plan.charmDir || '(未定)'}` +
          `\n  输出目录 ${r.plan.out || '(未定)'}` +
          `\n  将执行 ${cmds.length} 条命令` +
          (cmds.length ? '\n' + cmds.map((c) => `    ${c}`).join('\n') : '')
      }
      // exit 2 是「没能测」（缺 uv / 技能目录找不到 / 图片不存在 / 超时取消 /
      // 适配层补包失败 / fabcheck 自己退 2 或输出不可解析 / 要求 --push 但灌板失败）：
      // 这时没有可下单结论可报，唯一的有效信息是 error.message 与 nextAction。
      // 以前这里会退化成「FAIL / Gerber 未出 / (未找到产物目录)」——把「没量成」说成「产出了但不合格」。
      if (r.exitCode === 2) {
        const msg = r.error && typeof r.error === 'object' && r.error.message ? r.error.message : '未知原因'
        // push 失败属于 2，但此时产物已落盘（不回滚）—— 把目录说出来，人才知道不用重跑 design。
        const where = typeof r.dir === 'string' && r.dir ? `\n  产物目录 ${r.dir}（已保留，不回滚）` : ''
        return `没能测（exit 2）：${msg}` + where + (r.nextAction ? `\n  下一步：${r.nextAction}` : '')
      }
      const stages = Array.isArray(r.stages) ? r.stages : []
      const failed = stages.filter((s) => s && s.ok === false).map((s) => s.name || '?')
      const fc = r.fabcheck && typeof r.fabcheck === 'object' ? r.fabcheck : null
      const outputs = r.outputs && typeof r.outputs === 'object' ? r.outputs : {}
      const lines = [
        `${r.ok ? 'PASS' : 'FAIL'}  挂件` +
          (stages.length ? `  阶段 ${stages.length - failed.length}/${stages.length} 通过` : '') +
          (failed.length ? `（红：${failed.join(', ')}）` : ''),
      ]
      // 成品尺寸与金区：只在信封真的带了这些读数时才打印（没有分母的百分比不许出现）。
      const board = r.board && typeof r.board === 'object' ? r.board : null
      const size = r.size && typeof r.size === 'object' ? r.size : null
      const geometry = []
      for (const s of [board, size]) {
        if (!s) continue
        if (Number.isFinite(s.widthMM) && Number.isFinite(s.heightMM)) geometry.push(`${s.widthMM}×${s.heightMM} mm`)
        if (Number.isFinite(s.areaMM2)) geometry.push(`板 ${s.areaMM2} mm²`)
        if (Number.isFinite(s.goldMM2)) geometry.push(`沉金 ${s.goldMM2} mm²`)
        if (Number.isFinite(s.goldPct)) geometry.push(`金区 ${s.goldPct}%`)
      }
      if (geometry.length) lines.push(`  成品 ${geometry.join(' / ')}`)
      if (fc) {
        lines.push(`  fabcheck ${fc.orderable ? '可下单' : `有阻断 ${fc.blockerCount ?? '?'} 条`}` +
          (Number.isFinite(fc.warningCount) ? ` / ${fc.warningCount} 警告` : '') +
          '（以退出码为权威）')
      } else {
        lines.push('  fabcheck 未跑（未要求 --gerber / --fabcheck）')
      }
      // 「没有可下单结论」时 charm 会在 notes 里说明原因 —— 那是人读输出最该看到的一句。
      if (Array.isArray(r.notes)) {
        for (const n of r.notes) if (typeof n === 'string' && n) lines.push(`  注：${n}`)
      }
      // 预处理读数：只在信封真的带了对象时才打印。缺字段就少打那一段，
      // 不允许出现「`预处理 undefined`」—— 那比少一行更糟，它让人以为空格子本身就意味着什么。
      const pre = r.preprocess && typeof r.preprocess === 'object' ? r.preprocess : null
      if (pre) {
        const parts = []
        if (Array.isArray(pre.subjectBbox) && pre.subjectBbox.length === 4
          && pre.subjectBbox.every((n) => Number.isFinite(n))) {
          parts.push(`主体 bbox ${pre.subjectBbox.join(',')}`)
        }
        if (Number.isFinite(pre.whitenedPx)) parts.push(`涂白 ${pre.whitenedPx} px`)
        if (parts.length) lines.push(`  预处理 ${parts.join(' / ')}`)
      }
      // 挂孔：`tab-xy` 钉住时报 xy，否则报上游的 mode（auto/left/right/none）。
      const tab = r.tab && typeof r.tab === 'object' ? r.tab : null
      if (tab) {
        const at = typeof tab.xy === 'string' && tab.xy
          ? `${tab.xy} mm（--tab-xy 钉住）`
          : (typeof tab.mode === 'string' && tab.mode ? tab.mode : '')
        if (at) lines.push(`  挂孔 ${at}`)
      }
      // 提醒：这是「结果没坏、但有一处不像你想的那样」的唯一出口。
      // 本文件（cli/pcb.mjs）全程不用 ANSI 颜色（NO_COLOR / 重定向友好），
      // 所以警告色在文本层就是 `⚠` 这个记号本身 —— 与 build-board 那段同一写法。
      if (Array.isArray(r.warnings)) {
        for (const w of r.warnings) {
          if (!w || typeof w !== 'object') continue
          const id = typeof w.id === 'string' && w.id ? w.id : ''
          const msg = typeof w.msg === 'string' && w.msg ? w.msg : ''
          if (!id && !msg) continue
          lines.push(`  ⚠ ${id ? `${id}：` : ''}${msg}`)
        }
      }
      lines.push(`  Gerber ${outputs.gerberZip ? `已出 ${outputs.gerberZip}` : '未出'}`)
      lines.push(`  → ${typeof r.dir === 'string' && r.dir ? r.dir : '(未找到产物目录)'}`)
      if (!r.ok && r.reason) lines.push(`\n${r.reason}`)
      return lines.join('\n')
    }
    case 'build':
      return `${r.ok ? 'PASS' : 'FAIL'}  ${r.designName || '?'}  ${r.elapsedSec ?? '?'}s` +
        `\n  DRC ${r.drcPassed ? '通过' : '未通过'}（${r.drcViolations} 条）  导出 ${r.exportsOk}/${r.exportsTotal}` +
        `\n  → ${r.runDir || '(未找到产物目录)'}` + (r.ok ? '' : `\n\n${r.detail || ''}`)
    case 'build-board': {
      // 阶段表是这个 op 的主要信息：哪个阶段红了比「整体 FAIL」有用得多。
      const st = Array.isArray(r.stages) ? r.stages : null
      const failed = Array.isArray(r.failedStages) ? r.failedStages : []
      return `${r.ok ? 'PASS' : 'FAIL'}  ${r.designName || '?'}  ${r.elapsedSec ?? '?'}s` +
        (st
          ? `\n  阶段 ${st.filter((s) => s.ok).length}/${st.length} 通过` +
            (failed.length ? `（红：${failed.join(', ')}）` : '')
          : `\n  ⚠ ${r.stagesNote || '阶段结果未知'}`) +
        `\n  安装孔注入 ${r.mountingHolesInjected ? '是' : '否'}   外壳 ${r.enclosureBuilt ? '已出' : '未出'}` +
        (r.fabcheck ? `\n  fabcheck 读数 ${JSON.stringify(r.fabcheck.readings)}（最差 ${r.fabcheck.worst}，` +
          '以退出码为权威）' : '') +
        `\n  → ${r.runDir || '(未找到产物目录)'}` +
        (r.ok ? '' : `\n\n${r.detail || ''}`)
    }
    case 'fabcheck':
      return r.orderable
        ? `可下单  ${r.dir}（0 阻断 / ${r.warn ?? r.warningCount} 警告）`
        : `不可下单  ${r.dir}（${r.blockerCount} 阻断 / ${r.warningCount} 警告）\n${(r.blockers || r.raw || '')}`
    case 'census':
      return `普查（${r.at}）：${r.dirs} 目录 → 可打样 ${r.fabOk} / 有阻断 ${r.blocked} / 解析错 ${r.parseErrors}` +
        (r.inFlight ? `（在飞跳过 ${r.inFlight}）` : '') +
        (r.selfOkTrue ? `\n  自述 ok=true：${r.selfOkTrueOk}/${r.selfOkTrue}` : '') +
        (r.blockerIds ? `\n  阻断类型：${r.blockerIds}` : '')
    case 'verify':
      return `${r.verdict}  PASS ${r.pass} / INFO ${r.info} / WARN ${r.warn} / FAIL ${r.fail} / ERROR ${r.errorCount}` +
        (r.failures ? `\n${r.failures}` : '')
    case 'doctor':
      return `${r.ok ? 'DOCTOR=OK  全部就绪' : `DOCTOR=${r.exitCode === 2 ? 'UNMEASURED（没能测）' : 'BLOCKED（有阻塞项）'}`}` +
        `\n  ${r.okCount ?? 0} 项通过 / ${r.warnCount ?? 0} 个提醒 / ${r.blockerCount ?? 0} 个阻塞项` +
        (r.blockers ? `\n\n阻塞项：\n  ${r.blockers.split('\n').join('\n  ')}` : '') +
        (r.warns ? `\n\n提醒：\n  ${r.warns.split('\n').join('\n  ')}` : '') +
        (r.error ? `\n\n${r.error.message}` : '')
    default:
      return JSON.stringify(r, null, 2)
  }
}

/** 打印 exit 2 的信封：stdout 一行 JSON（给脚本），stderr 一句人话（给人）。 */
function failWith(envelope, stderrNote) {
  if (stderrNote) process.stderr.write(stderrNote.endsWith('\n') ? stderrNote : stderrNote + '\n')
  process.stdout.write(JSON.stringify(envelope) + '\n')
  process.exit(2)
}

/** 合法操作名列表（错误信息里点名用）。 */
const legalOps = () => Object.keys(OPS).join(' / ')

const opName = argv.find((a) => !a.startsWith('-'))

// ── census 的子命令：publish / verify-published ────────────────────
// 这两个必须是**显式动作**：普查默认只写一次测量（out/fab-census.last.json），
// 不会碰入库的发布证据。要让读数成为证据，只有这一条路，且会被校验拦一次。
if (opName === 'census' && (argv.includes('publish') || argv.includes('verify-published'))) {
  const { publishCensus, verifyPublished, EVIDENCE_PATH } = await import('../core/census-publish.mjs')
  const val = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined }
  const human = argv.includes('--human')

  if (argv.includes('verify-published')) {
    const r = verifyPublished({ root: ROOT, path: val('from') })
    if (human) {
      process.stdout.write(
        (r.ok
          ? `✓ 发布证据可核对：id=${r.id}  n=${r.n}  发布时刻 ${r.publishedAt}`
          : `✗ 发布证据不可核对：${r.reason}`) + '\n',
      )
    } else {
      process.stdout.write(JSON.stringify(r) + '\n')
    }
    // 核对不上 = **发现了失败**（1），不是环境问题：证据文件的内容与戳记矛盾，
    // 那是一个确凿的问题，不是「没量成」。
    process.exit(r.ok ? 0 : 1)
  }

  const r = publishCensus({ root: ROOT, from: val('from'), dryRun: argv.includes('--dry-run') })
  if (human) {
    if (r.ok) {
      const c = r.counts || {}
      process.stdout.write(
        `✓ ${r.reason}\n` +
        `  measurement_id ${r.id}   n=${c.n} 可打样 ${c.fabOk} / 有阻断 ${c.blocked}\n` +
        `  as-of ${c.measuredAt}\n` +
        `  ${r.dryRun ? '（--dry-run，未写盘）' : '已写入 ' + r.to}\n`,
      )
    } else {
      process.stdout.write(`✗ ${r.reason}\n`)
      for (const p of r.problems || []) process.stdout.write(`    - ${p}\n`)
    }
  } else {
    process.stdout.write(JSON.stringify(r) + '\n')
  }
  // 发布失败 = 环境/输入问题（2），不是「结论为否」。测量不完整不是板的错。
  process.exit(r.ok ? 0 : 2)
}


// 「看帮助 / 看版本」和「调用错误」是两件事。
// 以前 `pcb --help` 退出 2 —— 理由是「没给操作名」。但在脚本和 CI 里
// `pcb --help || exit 1`、`pcb --help >/dev/null || fail` 都把它当成坏掉了，
// 而它其实完全成功了。所以：要帮助 = 成功；什么都不给 = 调用错误。
const wantsHelp = argv.includes('--help') || argv.includes('-h') || opName === 'help'
const wantsVersion = argv.includes('--version') || argv.includes('-V') || opName === 'version'

if (wantsVersion) {
  // 版本号只有一个真源（package.json）—— 这里不写死任何数字。
  console.log(VERSION)
  process.exit(0)
}

if (wantsHelp || !opName) {
  console.log(usage())
  process.exit(wantsHelp ? 0 : 2)
}

// 全局开关先摘掉，再交给各分支，否则 --human 会被当成位置参数
const GLOBAL_FLAGS = new Set(['--human', '--json'])

/*
 * ── `eda-lock`：EDA 单客户端互斥的观察面与命令行（基础设施，不是「操作」）──
 *
 * 为什么不做成一个 op：`OPS` 表里的 9 个操作都是「对一块板做什么」，
 * 它们的条数是 `cli-contract` / `plugin-harness` / 文档共同钉住的契约。
 * `eda-lock` 是**维护性命令**（看谁在驱动 EDA、抢/放锁），把它塞进 OPS 会让
 * 操作数从 9 变 10，牵动十几处文档与三道闸门 —— 换来的只是「看起来一致」。
 *
 * 它存在的理由很具体：本机有**两条会话共用同一份仓库**，而 EDA 是单客户端。
 * 在它之前，第二个会话只能靠 `Get-Content .pipeline.lock` 自己猜；
 * 现在它能问一句「谁在驱动 EDA、多久了、在做什么」，然后遵守。
 */
if (opName === 'eda-lock') {
  const sub = argv.slice(argv.indexOf(opName) + 1).filter((a) => !GLOBAL_FLAGS.has(a))
  const action = sub[0] || 'status'
  const flag = (name) => {
    const i = sub.indexOf('--' + name)
    return i >= 0 ? sub[i + 1] : undefined
  }
  const { readLock, acquire, release, heartbeat, status } = await import('../core/eda-lock.mjs')

  const emit = (obj, humanText) => {
    if (argv.includes('--human') && humanText) console.log(humanText)
    else console.log(JSON.stringify(obj, null, 2))
  }

  if (action === 'status') {
    const s = status(ROOT)
    const l = readLock(ROOT)
    emit({ ok: true, root: ROOT, ...s, lock: l && { ...l, raw: undefined } }, s.text)
    // status 是只读的，**任何状态都退 0** —— 「有人在跑」不是错误。
    process.exit(0)
  }

  if (action === 'acquire') {
    const waitMin = Number(flag('wait-min') ?? 90)
    const r = await acquire({
      root: ROOT,
      label: flag('label') || 'cli',
      design: flag('design') || '',
      cmd: process.argv.join(' '),
      expectMin: flag('expect-min') ? Number(flag('expect-min')) : undefined,
      waitMs: Number.isFinite(waitMin) ? waitMin * 60 * 1000 : undefined,
      // 由外部驱动时不需要自动心跳（持有者自己负责）
    })
    if (!r.ok) {
      console.error(`✗ 抢不到 EDA 锁：${r.reason}`)
      if (r.holder) {
        const mins = r.holder.startEpoch ? Math.round((Date.now() - r.holder.startEpoch) / 60000) : null
        console.error(`  持有者：pid=${r.holder.pid}${mins != null ? `，已持有 ${mins} 分钟` : ''}` +
          `${r.holder.label ? `，label=${r.holder.label}` : ''}${r.holder.design ? `，design=${r.holder.design}` : ''}`)
      }
      // 抢不到锁 = 这台机器上此刻轮不到我驱动 EDA，属于**环境问题**（2），
      // 不是「我的代码有错」（1）。两者处置完全不同，不能共用一个码。
      process.exit(2)
    }
    emit({ ok: true, acquired: true, pid: process.pid, tookOverFrom: r.tookOverFrom, waitedMs: r.waitedMs },
      `✓ 已获得 EDA 锁（pid=${process.pid}${r.tookOverFrom ? `，接管自 pid=${r.tookOverFrom}` : ''}，等待 ${Math.round(r.waitedMs / 1000)}s）`)
    process.exit(0)
  }

  if (action === 'release') {
    const r = release({ root: ROOT, force: sub.includes('--force') })
    if (!r.released) {
      console.error(`✗ ${r.reason}`)
      // 放锁失败多半是「锁已经不是我的了」—— 报 2，不要谎报成功。
      process.exit(2)
    }
    emit({ ok: true, released: true, reason: r.reason }, `✓ ${r.reason}`)
    process.exit(0)
  }

  /*
   * `run`：**推荐的集成形态**（语义同 Unix `flock`）。
   *
   * 为什么不能只有 `acquire`/`release` 两个命令：`acquire` 记的是**那个 CLI 进程**的 pid，
   * 而 CLI 跑完就退出了 —— 于是锁立刻变成「死 pid」。下一个 `release` 又会被所有权校验
   * 拦住（正确地拦住，但等于这把锁清不掉）。实测踩过一次：
   * `eda-lock acquire --label t --wait-min 0.05` 留下 pid=27100 的死锁，随后
   * `release` 拒绝（调用方 pid 已不同），`release --force` 才是出口。
   *
   * `run` 把「抢锁 → 跑命令 → 心跳 → 放锁」收在一个**存活的**进程里，
   * 于是 pid 全程有效、心跳全程新鲜、`finally` 一定放锁。这是给 pwsh 用的正确原语：
   *     node cli/pcb.mjs eda-lock run --label run-all -- pwsh -File run-all.ps1 -Design X
   */
  if (action === 'run') {
    const sep = sub.indexOf('--')
    const cmdv = sep >= 0 ? sub.slice(sep + 1) : []
    if (!cmdv.length) {
      console.error('用法：pcb eda-lock run [--label X] [--design Y] [--expect-min N] [--wait-min N] -- <命令> [参数...]')
      process.exit(2)
    }
    const waitMin = Number(flag('wait-min') ?? 90)
    const got = await acquire({
      root: ROOT,
      label: flag('label') || 'eda-lock-run',
      design: flag('design') || '',
      cmd: cmdv.join(' '),
      expectMin: flag('expect-min') ? Number(flag('expect-min')) : undefined,
      waitMs: Number.isFinite(waitMin) ? waitMin * 60 * 1000 : undefined,
    })
    if (!got.ok) {
      console.error(`✗ 抢不到 EDA 锁，未启动命令：${got.reason}`)
      process.exit(2)
    }
    // 心跳：每 15 秒一次，直到命令结束。**这是「活锁不被误判陈旧」的唯一保证。**
    const hbTimer = setInterval(() => {
      const h = heartbeat({ root: ROOT })
      if (!h.updated) {
        // 锁被别人接管了 —— 这是严重情况，必须说出来而不是静默继续跑 EDA。
        console.error(`✗ 心跳失败，EDA 锁可能已被接管：${h.reason}`)
      }
    }, 15000)
    hbTimer.unref?.()

    /*
     * ⚠ 必须用**异步** spawn，不能用 spawnSync。
     *
     * 这是实测抓到的真 bug：第一版用 `spawnSync`，它会把 Node 的事件循环**整个阻塞**掉，
     * 于是上面那个 `setInterval` 永远不会触发 —— heartbeat 停在启动那一刻。
     * 实测证据（2026-12-07T22:57:13+08:00 起的 pid=38336，`cmd=node scripts\build-board.mjs`）：
     * 进程活着，连续采样 heartbeat 三次都是同一个值，纹丝不动。
     *
     * 后果很致命：任何超过 15 分钟的 `eda-lock run` 会被 `assess()` 判成「心跳停 ⇒ 卡死」，
     * 另一个会话就能合法接管 —— **又变成两个进程同时驱动 EDA**。
     * 也就是说：一个用 spawnSync 实现的「安全包装」会比不用它更危险，
     * 因为它让锁看起来在工作，实际只在启动瞬间是真的。
     *
     * 异步 spawn 让事件循环保持可用，定时器才会真跑。
     */
    const { spawn } = await import('node:child_process')
    let code = 2
    try {
      code = await new Promise((resolve) => {
        const child = spawn(cmdv[0], cmdv.slice(1), {
          stdio: 'inherit',
          shell: process.platform === 'win32',
        })
        // 让 Ctrl+C 直接传给子进程，而不是先杀掉本包装进程（否则子进程成孤儿继续驱动 EDA）
        const fwd = (sig) => { try { child.kill(sig) } catch { /* 子进程可能已退出 */ } }
        process.on('SIGINT', () => fwd('SIGINT'))
        process.on('SIGTERM', () => fwd('SIGTERM'))
        child.on('error', (e) => {
          console.error(`✗ 启动命令失败：${e && e.message}`)
          resolve(2)
        })
        child.on('exit', (c, sig) => {
          if (c != null) return resolve(c)
          // 被信号杀掉：这不是「命令失败」（1），也不是「跑不起来」（2）…
          // 但它确实没正常结束。按「没量成」归 2，并在 stderr 说清原因。
          console.error(`✗ 命令被信号中断（${sig}）—— 未正常结束`)
          resolve(2)
        })
      })
    } finally {
      clearInterval(hbTimer)
      const rel = release({ root: ROOT })
      if (!rel.released) console.error(`✗ 放锁失败：${rel.reason}`)
    }
    process.exit(code)
  }

  if (action === 'heartbeat') {
    const r = heartbeat({ root: ROOT })
    if (!r.updated) {
      console.error(`✗ ${r.reason}`)
      process.exit(2)
    }
    emit({ ok: true, heartbeat: true }, '✓ 心跳已更新')
    process.exit(0)
  }

  console.error(`未知的 eda-lock 子命令：${action}`)
  console.error('用法：pcb eda-lock status | acquire [--label X] [--design Y] [--wait-min N] | release | heartbeat')
  process.exit(2)
}

if (opName === 'list') {
  // `list` 不接受任何参数（--human / --json 是全局开关，无副作用）。
  // 以前它直接忽略，于是 `pcb list --whatever` 退出 0 ——
  // 唯一一个「未知开关不报错」的例外。例外会让规则变成建议。
  const extraList = argv.slice(argv.indexOf(opName) + 1).filter((a) => !GLOBAL_FLAGS.has(a))
  if (extraList.length) {
    failWith(
      invocationError('BAD_ARGS', `list 不接受参数：${extraList.join(' ')}`,
        { op: 'list', unknownArgs: extraList },
        'list 只列操作；要看单个操作的完整契约用 pcb describe <操作>'),
      `list 不接受参数，但收到：${extraList.join(' ')}`,
    )
  }
  // 表驱动：list 与 describe 都从 opContract 取，不存在两份定义。
  console.log(JSON.stringify({ ok: true, root: ROOT, version: VERSION, ops: listContracts() }, null, 2))
  process.exit(0)
}

if (opName === 'describe') {
  const rest = argv.slice(argv.indexOf(opName) + 1).filter((a) => !GLOBAL_FLAGS.has(a))
  const humanMode = argv.includes('--human')
  if (!rest.length) {
    failWith(
      invocationError('BAD_ARGS', 'describe 需要操作名', { op: 'describe', available: Object.keys(OPS) },
        `用法：pcb describe <操作>，合法操作：${legalOps()}`),
      `describe 需要操作名。合法操作：${legalOps()}`,
    )
  }
  if (rest.length > 1) {
    failWith(
      invocationError('BAD_ARGS', `describe 只接受一个操作名：${rest.join(' ')}`,
        { op: 'describe', received: rest },
        '一次看一个：pcb describe <操作>'),
      `describe 只接受一个操作名，收到：${rest.join(' ')}`,
    )
  }
  // 未知操作 ⇒ exit 2 + 列出合法 op。**大小写敏感**：
  // `describe Build` 不是 `build`，不能「顺手」匹配 —— 否则调用方的拼写错误
  // 会被静默修好，而真正的契约（操作名是稳定枚举）就没人遵守了。
  const contract = opContract(rest[0])
  if (!contract) {
    failWith(
      invocationError('UNKNOWN_OP', `未知操作：${rest[0]}`,
        { op: rest[0], available: Object.keys(OPS) },
        `合法操作：${legalOps()}（操作名区分大小写，例如 build 不是 Build）`),
      `未知操作：${rest[0]}\n合法操作：${legalOps()}`,
    )
  }
  console.log(humanMode ? humanDescribe(contract) : JSON.stringify(contract, null, 2))
  process.exit(0)
}

if (!hasOp(opName)) {
  // 必须用 own property 判断：`OPS['constructor']` / `OPS['toString']` 会从
  // Object.prototype 上取到函数 —— 那些名字不是操作，不能退 0。
  failWith(
    invocationError('UNKNOWN_OP', `未知操作：${opName}`,
      { op: opName, available: Object.keys(OPS) },
      `用 pcb list 看全部操作，pcb describe <操作> 看单个契约`),
    `未知操作：${opName}\n\n${usage()}`,
  )
}

const rest = argv.slice(argv.indexOf(opName) + 1).filter((a) => !GLOBAL_FLAGS.has(a))
const { out, unknown } = parseArgs(rest, OPS[opName].args)
if (unknown.length) {
  // 调用错误 ⇒ 退出码 2，和不存在的操作同等对待。
  //
  // 这里以前是 `[warn] 忽略了不认识的参数` 然后**继续跑**。对一个要跑 2–20 分钟、
  // 要写盘、要占 EDA 进程的操作来说，这是最坏的一种「宽容」：用户以为传了个
  // 开关，实际什么都没发生，而命令已经开工了。别把「我没看懂你的参数」降级成警告。
  const mine = Object.keys(OPS[opName].args)
  const msg = []
  msg.push(`不认识的参数：${unknown.join(' ')}`)
  // 这些开关在别的操作里存在 —— 直接说明，比让用户去翻 --help 快。
  for (const u of unknown) {
    const k = u.replace(/^--/, '').split('=')[0]
    const owners = Object.entries(OPS).filter(([n, o]) => n !== opName && o.args[k]).map(([n]) => n)
    if (owners.length) msg.push(`  ${u} 是 ${owners.join(' / ')} 的参数，${opName} 不支持`)
  }
  msg.push(`  ${opName} 支持的参数：${mine.length ? mine.map((k) => '--' + k).join(' ') : '（无，只接受位置参数）'}`)
  process.stderr.write(msg.join('\n') + '\n')
  // 旧字段 `unknownArgs` 保留：已有闸门（test/smoke.mjs）按它断言「--dry 没被吞掉」。
  process.stdout.write(JSON.stringify({
    ...invocationError('BAD_ARGS', `不认识的参数：${unknown.join(' ')}`,
      { op: opName, unknownArgs: unknown, acceptedArgs: mine },
      `去掉这些参数，或改用支持它们的操作；pcb describe ${opName} 看完整契约`),
    unknownArgs: unknown,
  }) + '\n')
  process.exit(2)
}

const wantHuman = argv.includes('--human')

try {
  const result = await dispatch(opName, out, { root: ROOT })
  if (wantHuman) process.stdout.write(human(opName, result) + '\n')
  else process.stdout.write(JSON.stringify(result) + '\n')
  const code = Number.isInteger(result.exitCode) ? result.exitCode : (result.ok === false ? 1 : 0)
  process.exit(code)
} catch (e) {
  // 操作自身抛错 = 「没能测」（exit 2），不是「结论为否」。
  // 带稳定 code 的（UNKNOWN_OP 等）原样透传；其余归 MEASUREMENT_FAILED。
  const known = e && typeof e.code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CODES, e.code)
  const envelope = invocationError(
    known ? e.code : 'MEASUREMENT_FAILED',
    String(e && e.message ? e.message : e),
    known ? { op: opName } : { op: opName, stack: String(e && e.stack ? e.stack : '').split('\n').slice(0, 5).join('\n') },
    known ? `用 pcb describe ${opName} 核对参数` : '这是操作自身抛错，不是判据没过；带着这条消息报 issue',
  )
  process.stderr.write(`[error] ${e && e.message ? e.message : e}\n`)
  process.stdout.write(JSON.stringify(envelope) + '\n')
  process.exit(2)
}
