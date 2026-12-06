/**
 * `git ls-files` 的唯一入口。
 *
 * ## 为什么值得单独一个文件
 *
 * 三个闸门（`syntax-gate` / `dev-path-scan` / `doc-refs`）都要枚举「哪些文件属于
 * 这个仓库」，而三处都直接 `execFileSync('git', ...)`，没有一个处理 `git` 不存在
 * 的情况。
 *
 * 实测（把 `git` 从 PATH 里去掉）：三个闸门**全部崩成退出码 1**，而且打印的是
 * 一段 `node:internal/child_process` 的栈。问题在于：在这几个闸门的约定里，
 * **退出码 1 的含义是「发现了失败」**。于是 CI 上看到一个红的闸门，没人能分清：
 *
 *   - 我的改动真的有语法错误 / 真的引入了本机路径 / 真的写坏了引用？
 *   - 还是这台 runner 上根本没有 git？
 *
 * 这两种情况的**处置完全相反**，却共用一个退出码。这比「检查器沉默」更糟 ——
 * 它不是不说，而是说了反话。
 *
 * 退出码 2 已经约定给「环境问题」。所以这里把所有「git 跑不起来」的情况
 * 统一归到 2，并且说清是哪一种。
 *
 * ## 注意
 *
 * 它直接 `process.exit(2)`。这是刻意的：这几个闸门都是命令行脚本，不是库；
 * 「连文件都枚举不出来」时不应该继续跑下去给出半个结论。`smoke.mjs` 会 import
 * `dev-path-scan.mjs` 的导出，那些导出在这个前提下同样不可信，所以整条链一起
 * 退 2 是对的。
 */

import { execFileSync } from 'node:child_process'

/** 环境问题（不是「发现了失败」）的退出码。 */
export const ENV_EXIT = 2

/**
 * git 可执行文件名。默认就是 `git`（走 PATH）。
 *
 * 为什么要留一个 seam：这段 `bail() → exit 2` 的分支**没有任何测试能打到**，
 * 而它的存在理由恰恰是一件真实发生过的事故（把 git 从 PATH 去掉后三个闸门
 * 全部崩成退出码 1，「没装 git」被报成「你的代码有问题」）。
 * 一段没有测试保护的事故修复，下一次重构时最容易被删掉，而删掉它的那次改动
 * 在 CI 上是全绿的 —— 因为没有任何用例覆盖它。
 *
 * 所以允许用 `PCB_AUTO_GIT` 指到一个不存在的可执行文件来制造"缺失"，
 * 与 `PCB_AUTO_PWSH` / `PCB_AUTO_PYTHON` / `PCB_AUTO_NODE` 同一惯例。
 *
 * **不要用改 PATH 的办法测这条分支。** 在 Windows 上删掉 PATH 会把 pwsh / python /
 * node 一起弄丢，测试就红在一个跟 git 毫无关系的地方 —— 那时你分不清是
 * "git 缺失没被正确处理"还是"测试自己不可移植"。
 */
const GIT = process.env.PCB_AUTO_GIT || 'git'

const GIT_HINT = [
  '',
  '这个闸门需要 git：它靠 `git ls-files` 决定「哪些文件属于这个仓库」。',
  '枚举不出文件，就不可能给出有意义的结论，所以退出 2，而不是 1。',
  '（退出码 1 的含义是「发现了失败」—— 那是一个**结果**，和这里不是一回事。）',
  '',
  '处置：装上 git 并让它出现在 PATH 上，或在一个含 .git 的工作树里运行。',
  'Windows 上常见原因：Git for Windows 装了但 PATH 里没有；',
  '或者刚改过 PATH 而当前 shell 会话还没刷新。',
  '',
].join('\n')

function bail(why, detail) {
  process.stderr.write(`\n[env] ${why}\n`)
  if (detail) process.stderr.write(`[env] ${detail}\n`)
  process.stderr.write(GIT_HINT)
  process.exit(ENV_EXIT)
}

/**
 * 跑一条 `git` 命令，按行（或按 NUL）返回。
 *
 * @param {string[]} args        git 的参数，例如 `['ls-files','-z']`
 * @param {object}   [opts]
 * @param {string}   [opts.root] 工作目录；不给就用当前目录
 * @param {boolean}  [opts.nul]  true = 输出以 NUL 分隔（文件名里有空格/换行也能安全切）
 * @param {number}   [opts.maxBuffer]
 * @returns {string[]}
 */
export function gitLines(args, opts = {}) {
  const { root, nul = false, maxBuffer = 64 << 20 } = opts
  let out
  try {
    out = execFileSync(GIT, args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      bail('找不到 git 可执行文件（spawnSync git ENOENT）。')
    }
    // git 存在但命令失败：最常见的是「不在 git 工作树里」。
    const err = e && e.stderr ? String(e.stderr).trim().split('\n')[0] : ''
    bail(
      `git ${args[0]} 执行失败（退出码 ${e && e.status}）。`,
      err || (e && e.message ? String(e.message).split('\n')[0] : ''),
    )
  }
  return out.split(nul ? '\0' : '\n').filter(Boolean)
}

/* ───────────────────── 检查范围：工作树 vs 推送后的仓库 ───────────────────── */

/**
 * 闸门要检查「哪些文件属于这个仓库」时，有两个**都成立**但不同的集合：
 *
 *   full    已跟踪 ∪ 未跟踪（`-o --exclude-standard`，仍尊重 .gitignore）
 *   tracked 只已跟踪 —— 也就是别人 clone 之后真正拿到的那批
 *
 * 默认必须是 `full`。理由写在 `dev-path-scan` / `syntax-gate` 各自的注释里，
 * 一句话：**新写的文件恰恰是最可能出问题的一批**，只看已跟踪等于对新文件瞎掉。
 *
 * 但 `full` 在一个**脏工作树**上会红，而那个红不构成对仓库的主张：里面混着
 * 别人的在飞中间产物（视频渲染帧、一次性探针），它们本来就不会被推送。
 * 结果是「本地红、CI 绿」，人分不清是「我改坏了」还是「工作树里有别人的 WIP」。
 *
 * 所以留一个**显式、带读数**的开关：`PCB_AUTO_GATE_SCOPE=tracked`。
 * 它做两件事，缺一不可：
 *
 *   1. 只检查已跟踪文件（= 复现 CI 在干净 clone 上的行为）；
 *   2. **打印被跳过的未跟踪文件数量**。
 *
 * 第 2 条是这条开关不算作弊的全部理由：范围收窄这件事必须**出现在输出里**，
 * 而不是把未跟踪文件静默地当成通过。一个不说明自己少看了多少东西的检查，
 * 和一个说谎的检查没有区别。
 *
 * 不认识的值一律退 2（环境问题），**不要**静默退回 `full` 或 `tracked`：
 * 打错一个字的开关，比没有开关更危险。
 */
const SCOPE_ENV = 'PCB_AUTO_GATE_SCOPE'

let _scopeChecked = null

/**
 * @returns {'full'|'tracked'}
 */
export function gateScope() {
  if (_scopeChecked) return _scopeChecked
  const raw = process.env[SCOPE_ENV]
  if (raw === undefined || raw === '') {
    _scopeChecked = 'full'
    return _scopeChecked
  }
  const v = String(raw).trim().toLowerCase()
  if (v !== 'full' && v !== 'tracked') {
    process.stderr.write(
      `\n[env] ${SCOPE_ENV}=${JSON.stringify(raw)} 不认识；只接受 full | tracked。\n` +
        `[env] 不会猜你的意思 —— 猜错的检查范围比没有检查范围更难发现。\n\n`,
    )
    process.exit(ENV_EXIT)
  }
  _scopeChecked = v
  return v
}

/**
 * 取未跟踪文件清单；在 `tracked` 范围下返回空数组，但**先把数量喊出来**。
 *
 * @param {string[]} args `git ls-files -o --exclude-standard ...`
 * @param {object}   [opts] 透传 `gitLines`
 * @returns {string[]}
 */
export function untrackedFileLines(args, opts = {}) {
  const all = gitLines(args, opts)
  if (gateScope() === 'full') return all
  if (all.length) {
    const list = all.filter(Boolean)
    process.stderr.write(
      `\n[scope] ${SCOPE_ENV}=tracked —— 本闸门本次只检查已跟踪文件。\n` +
        `[scope] 另有 ${list.length} 个未跟踪文件**未参与检查**（它们是否存在取决于工作树，` +
        `推送后不构成对仓库的主张）。\n` +
        `[scope] 想完整检查（含未跟踪）：不设 ${SCOPE_ENV} 再跑一次。\n\n`,
    )
  }
  return []
}

/* ───────────────────── 可选探测：允许失败的 git 查询 ───────────────────── */

/**
 * 跑一条 **允许失败** 的 git 查询，返回 `{ok, out}` 而不是退出。
 *
 * ## 为什么不直接用 `gitLines`
 *
 * `gitLines` 的约定是「查不出来 = 环境问题 = 退 2」。这对 `ls-files` 是对的：
 * 枚举不出文件就不可能给出任何有意义的结论。
 *
 * 但有一类查询**失败是正常结果**，最典型的是「解析某个提交是否存在」：
 *   - 在**浅克隆**里（`actions/checkout` 默认 `fetch-depth: 1`），只有一个提交，
 *     `git log -1 <别的sha>` 必然失败 —— 这是 runner 的正常状态，不是环境坏了；
 *   - 引用了一个**不存在或被改写**的 sha —— 这才是真问题，但也要由调用方
 *     带着上下文去报，而不是在这里统一退 2。
 *
 * 所以这里把结果交回调用方。**约定：`ok:false` 绝不允许被静默当成「通过」** ——
 * 调用方必须显式决定「这算问题」还是「这算没法测并说出来」。
 *
 * @param {string[]} args
 * @param {object}   [opts] 透传 `root` / `maxBuffer`
 * @returns {{ok: boolean, out: string, err: string}}
 */
export function gitProbe(args, opts = {}) {
  const { root, maxBuffer = 16 << 20 } = opts
  try {
    const out = execFileSync(GIT, args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { ok: true, out, err: '' }
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      bail('找不到 git 可执行文件（spawnSync git ENOENT）。')
    }
    const err = e && e.stderr ? String(e.stderr).trim().split('\n')[0] : ''
    return { ok: false, out: '', err: err || String(e && e.message).split('\n')[0] || '' }
  }
}

/**
 * 这个仓库是不是**浅克隆**。
 *
 * 用来区分两件完全不同的事：
 *   「查不到提交 X」是因为浅克隆（正常，只能说没法测）
 *   「查不到提交 X」是因为那个 sha 根本不存在（真问题）
 *
 * 不区分的话，要么在 CI 上必假红（`actions/checkout` 默认 depth=1），
 * 要么只能干脆不检查 —— 前者训练人忽略 CI，后者等于没这道闸门。
 *
 * @returns {boolean|null} null = 问不出来
 */
export function gitIsShallow() {
  const r = gitProbe(['rev-parse', '--is-shallow-repository'])
  if (!r.ok) return null
  const v = r.out.trim()
  if (v === 'true') return true
  if (v === 'false') return false
  return null
}

/**
 * 某个提交的提交时刻（毫秒）。取不到返回 `null`，由调用方决定怎么处置。
 *
 * @param {string} sha
 * @returns {number|null}
 */
export function gitCommitTimeMs(sha) {
  const r = gitProbe(['log', '-1', '--format=%cI', sha])
  if (!r.ok) return null
  const t = Date.parse(r.out.trim())
  return Number.isNaN(t) ? null : t
}
