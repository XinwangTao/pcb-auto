/**
 * DeepSeek Harness 插件：把 pcb-auto 的全部 13 个操作暴露成 Cordis 工具。
 *
 * 架构：本文件是**薄壳**。真正的实现在 `${root}/core/ops.mjs`，同一份代码同时驱动
 *   - DSH 插件（本文件）
 *   - MCP 服务器（mcp/server.mjs）
 *   - 通用 CLI（cli/pcb.mjs）
 * 一层实现，三种外壳。不复制逻辑，因为复制出来的两个版本一定会漂移。
 *
 * 为什么运行时动态 import 而不是打包进来：这样插件永远跑在仓库**当前**的代码上。
 * 如果把它打进来，用户升级了仓库但插件用的还是旧副本 —— 那就出现了「文档说 A、插件做 B」。
 *
 * ⚠️ 为什么**不 import 任何 `@deepseek-ai/*` 包**（2026-12-01 修，别改回去）
 * -------------------------------------------------------------------------
 * 本文件以前写 `import { defineTool } from '@deepseek-ai/dsh-tools'` 和
 * `import z from '@deepseek-ai/schemastery'`。`test/plugin-harness.mjs` 用加载器钩子
 * （`test/dsh-stubs/`）把这两个包换成本地桩，所以**测试一直是绿的**。
 * 但在真实 DSH 里以 `link:` 方式安装时，Node 从**插件的真实路径**解析裸模块名，
 * 那两个包只存在于 dsh 安装内部 ⇒ apply 阶段直接抛
 *   `ERR_MODULE_NOT_FOUND: Cannot find package '@deepseek-ai/dsh-tools'`
 * ⇒ **5 个工具一个都没挂上，而插件页仍显示「已启用」**（实测：`fiberPhase: null`
 * + `install_bundle` 的 warnings 里点名这条）。这是「测试用桩掩盖了真实部署缺陷」的典型。
 *
 * 现在照本仓库里两个**正在工作**的插件（`model-workflow`、`agent-team`）的形状写：
 * `ctx.tools.register({ name, description, parameters, output, execute })` 纯对象，
 * parameters 用标准 JSON Schema。零 `@deepseek-ai/*` 依赖 ⇒ 装到哪种宿主里都能自己跑起来。
 *
 * @module @pcb-auto/dsh-plugin
 */

import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { locateRoot } from './locate-root.mjs'

export const name = 'pcb-auto'

/** 只需要工具注册表这一个服务。 */
export const inject = ['tools']

/**
 * ⚠️ 为什么**不 export Config**（2026-12-01 修，别改回去）
 * --------------------------------------------------------
 * 原写法是 `export const Config = z.object({ root, timeoutMs })`，`z` 来自
 * `@deepseek-ai/schemastery`。两条独立的问题：
 *   1. 那个包在 `link:` 安装下解析不到（见文件头）→ import 阶段就 ERR_MODULE_NOT_FOUND；
 *   2. 就算换成一个**纯 JSON Schema 对象**也不行 —— 实测 `install_bundle` 报
 *      `TypeError: Cannot read properties of undefined (reading 'validate')`：
 *      DSH 会拿 Config 当 schemastery schema 调 `.validate()`，普通对象没有这个方法。
 * 所以这里**不导出 Config**，与同仓里正在工作的 `model-workflow` / `agent-team` 一致。
 * 代价：设置页里不再有这两个字段的图形化输入。而它们本来就都是「通常不用填」的可选项
 * （root 靠自动探测，timeoutMs 有默认值），需要时用环境变量 `PCB_AUTO_ROOT` 覆盖即可。
 */

const DEFAULT_TIMEOUT = 45 * 60 * 1000

/** 每个操作怎么渲染给模型看。渲染是**展示**，不是判定 —— 判定看 exitCode。 */
const RENDER = {
  'idea-to-design': (_a, v) => [{
    type: 'text',
    text: v.ok
      ? `设计 ${v.complexity}：${v.components} 器件 / ${v.connections} 连接 / ${v.nets} 网络`
        + (v.path ? `\n  → ${v.path}` : '\n  (dry，未写盘)') + `\n  网络：${v.netsList}\n  ${v.parts}`
      : `编译被拒绝（exit ${v.exitCode}）：\n${v.error?.message || v.reason || ''}`,
  }],
  build: (_a, v) => [{
    type: 'text',
    text: `${v.ok ? 'PASS' : 'FAIL'}  ${v.designName || '?'}  ${v.elapsedSec ?? '?'}s  策略=${v.strategy || '?'}\n`
      + `  DRC ${v.drcPassed ? '通过' : '未通过'}（${v.drcViolations} 条）  导出 ${v.exportsOk}/${v.exportsTotal}\n`
      + `  → ${v.runDir || '(未找到产物目录)'}`
      + (v.ok ? '' : `\n\n${String(v.error?.message || v.detail || '').slice(-900)}`)
      + '\n\n注意：这里的 ok 是**流水线自述**，不是可下单。要判断能不能下单请调 pcb_fabcheck。',
  }],
  fabcheck: (_a, v) => [{
    type: 'text',
    text: v.orderable
      ? `可下单  ${v.dir}（0 阻断 / ${v.warningCount} 警告）`
      : `不可下单  ${v.dir}（${v.blockerCount} 阻断 / ${v.warningCount} 警告）\n  `
        + (v.blockers || v.raw || '').split('\n').slice(0, 12).join('\n  '),
  }],
  census: (_a, v) => [{
    type: 'text',
    text: `普查（${v.at}）：${v.dirs} 目录 → 可打样 ${v.fabOk} / 有阻断 ${v.blocked} / 解析错 ${v.parseErrors}`
      + (v.inFlight ? `（在飞跳过 ${v.inFlight}）` : '')
      + (v.selfOkTrue ? `\n  自述 ok=true：${v.selfOkTrueOk}/${v.selfOkTrue}` : '')
      + (v.blockerIds ? `\n  阻断类型：${v.blockerIds}` : '')
      + `\n  分母是这个时刻已沉淀的目录；settle 窗口不同分母会变，引用时必须带上时刻。`,
  }],
  verify: (_a, v) => [{
    type: 'text',
    text: `${v.verdict}  PASS ${v.pass} / INFO ${v.info} / WARN ${v.warn} / FAIL ${v.fail} / ERROR ${v.errorCount}`
      + (v.failures ? `\n${v.failures}` : ''),
  }],
  doctor: (_a, v) => [{
    type: 'text',
    text: (v.ok ? 'DOCTOR=OK  全部就绪' : `DOCTOR=${v.exitCode === 2 ? 'UNMEASURED（没能测）' : 'BLOCKED（有阻塞项）'}`)
      + `\n  ${v.okCount ?? 0} 项通过 / ${v.warnCount ?? 0} 个提醒 / ${v.blockerCount ?? 0} 个阻塞项`
      + (v.blockers ? `\n\n阻塞项：\n  ${v.blockers.split('\n').join('\n  ')}` : '')
      + (v.warns ? `\n\n提醒：\n  ${v.warns.split('\n').join('\n  ')}` : '')
      + (v.error ? `\n\n${v.error.message}` : '')
      + '\n\n退出码：0 就绪 / 1 有阻塞项（结论为否）/ 2 没能测（自检器自己没跑起来）。',
  }],
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {any} config
 */
export async function apply(ctx, config = {}) {
  const { root, how } = locateRoot(config)
  const corePath = join(root, 'core', 'ops.mjs')

  // 动态 import：插件跟着仓库代码走，不是一个会过期的副本。
  const core = await import(pathToFileURL(corePath).href)
  const { OPS, VERSION, dispatch, toJsonSchema } = core

  if (process.env.PCB_AUTO_VERBOSE) {
    process.stderr.write(`[pcb-auto] 仓库根 = ${root}（来源：${how}）版本 = ${VERSION}\n`)
  }

  /*
   * 参数 schema 只写一份：core 的 toJsonSchema（MCP 服务器也转发它）。
   *
   * 先在**注册之前**把所有工具的参数 schema 算完，任何一个失败就整体失败。
   * 为什么不能 catch 住然后 `console.warn` 跳过这个工具：那会把「工具没挂上」变成
   * 静默事实 —— 插件页照样显示「已启用」，模型却看不到这个工具，用户只会觉得
   * 「模型不会用 pcb-auto」。要么整体成功，要么大声失败（本仓库硬规矩）。
   *
   * 失败还必须**点名 op**：真实事故的报错是
   * `tools.37.function.parameters/properties/lcsc/type: invalid JSON Schema`，
   * `tools.37` 只是数组下标，光看它不知道是 12 个工具里的哪一个。
   */
  const planned = []
  for (const [opName, op] of Object.entries(OPS)) {
    const toolName = `pcb_${opName.replace(/-/g, '_')}`
    let parameters
    try {
      parameters = toJsonSchema(op.args)
    } catch (e) {
      const err = new Error(
        `pcb-auto: 工具 ${toolName}（op=${opName}）的参数 schema 生成失败 —— 插件整体不注册，`
        + `因为一份非法 schema 会让模型 API 拒掉整个 tools 数组：${e && e.message}`,
        { cause: e },
      )
      err.opName = opName
      err.toolName = toolName
      throw err
    }
    planned.push({ opName, op, toolName, parameters })
  }

  // 到这里全部 schema 都已合法：一次性注册，不会留下「注册了一半」的中间态。
  for (const { opName, op, toolName, parameters } of planned) {
    ctx.tools.register({
      name: toolName,
      description: `${op.summary}\n\n${op.summaryEn}\n\n`
        + '判定规则：exitCode 0 = 通过，1 = 结论为「否」（这是**结果**不是错误），2 = 调用参数有问题。'
        + `\n副作用：${op.access.effect}；需要 EDA：${op.access.needsEda ? '是' : '否'}；幂等：${op.access.idempotent ? '是' : '否'}。`,
      parameters,
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            ok: { type: 'boolean', description: '本次操作是否全部成功（这是自述字段；「能不能下单」看 fabcheck 的退出码）' },
            exitCode: { type: 'integer', description: '退出码：0 通过 / 1 结论为「否」（结果，不是错误）/ 2 没能测或参数错' },
            at: { type: 'string', description: '本次测量的时刻（ISO 8601）' },
          },
        },
        render: RENDER[opName] || ((_a, v) => [{ type: 'text', text: JSON.stringify(v, null, 2) }]),
      },
      async execute(args, exec) {
        return dispatch(opName, args || {}, {
          root,
          signal: exec && exec.signal,
          timeoutMs: config.timeoutMs || DEFAULT_TIMEOUT,
        })
      },
    })
  }
}
