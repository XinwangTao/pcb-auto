#!/usr/bin/env node
/**
 * 发布门禁：校验一个**已经写好**的发布证据包，不改写任何东西、不发布。
 *
 * ## 它回答什么
 *
 * 「这个版本的证据包，能不能作为发布依据」。机器只核对**结构、结论一致性、哈希、
 * 与 git 跟踪状态**；「这些测试做得够不够」由独立复核者读原始证据判断 ——
 * 所以本脚本永远不生成证据，只校验证据（生成器会把没验过的东西批量写成 pass）。
 *
 * 退出码契约（与 `test/` 下三个闸门一致，一个码只有一个含义）：
 *   0  全部检查项通过
 *   1  **有检查项不符**（这是结论：不该发）
 *   2  环境问题，没能测量：读不到 git / 读不到 package.json / 参数错
 * 这两种不同的 1 绝不能混用 —— 处置完全相反（修证据 vs 修环境）。
 *
 * ## 为什么每条失败都要单独打印
 *
 * 只打印第一处就退出，会让人「修一条、再跑、再发现一条」。发布门禁应该是
 * **一次跑完给出完整清单**，否则一顿操作之后仍然不知道离可发布差几条。
 *
 * ## 用法
 *
 *   node tools/release-check.mjs                 # 校验证据目录里版本最高的那一版
 *   node tools/release-check.mjs --version v1.3.0
 *   node tools/release-check.mjs --compute       # 只重算三份 md 的 sha256（填 manifest 用）
 *   node tools/release-check.mjs --root <dir>    # 换仓库根（夹具/测试用）
 *
 * @module pcb-auto/tools/release-check
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const EVIDENCE_DIR = 'docs/releases/evidence'
/** 三份需要冻结哈希的 markdown。manifest.json 自己不进哈希表（它装着这份表）。 */
const EVIDENCE_FILES = ['baseline.md', 'test-cases.md', 'test-report.md']
const MANIFEST = 'manifest.json'
const HEX64 = /^[0-9a-f]{64}$/
const TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/
const ID_RE = /^[A-Z][A-Z0-9]{0,7}$/
/** `test-report.md` 必须具备的四节。锚在 `##` 开头的稳定子串上，不锚整句散文。 */
const REPORT_SECTIONS = ['## 复跑命令', '## 实测读数', '## 独立复核', '## 未验证']
const MIN_EVIDENCE_CHARS = 30

/** 环境问题（没能测量）。与「发现了不符」严格分开。 */
class EnvProblem extends Error {}

const bail = (msg) => {
  throw new EnvProblem(msg)
}

/* ────────────────────────── 参数 ────────────────────────── */

let versionArg = null
let rootArg = null
let compute = false
let help = false
let ROOT = SCRIPT_ROOT

/**
 * 解析参数。**必须放在函数里、在 main 的 try 里被调用**：
 * 模块顶层直接 throw 会变成未捕获异常（Node 打栈、退出码 1），而这里的退出码 1
 * 含义是「证据不通过」—— 「参数打错」和「证据有问题」共用 1 会让人去修错的东西。
 */
function parseCli() {
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--compute') compute = true
    else if (a === '--help' || a === '-h') help = true
    else if (a === '--version') versionArg = argv[++i]
    else if (a.startsWith('--version=')) versionArg = a.slice('--version='.length)
    else if (a === '--root') rootArg = argv[++i]
    else if (a.startsWith('--root=')) rootArg = a.slice('--root='.length)
    else bail(`不认识的参数：${a}（用法见 --help）`)
  }
}

function usage() {
  return [
    'release-check · 发布证据包机械门禁',
    '',
    '用法： node tools/release-check.mjs [--version vX.Y.Z] [--root <dir>]',
    '       node tools/release-check.mjs --compute [--version vX.Y.Z] [--root <dir>]',
    '',
    '  --version  指定要校验的版本 tag；缺省 = docs/releases/evidence/ 下版本最高的目录',
    '  --compute  只重算三份 md 的 sha256 并打印（不判定，退出 0）',
    '  --root     换仓库根（夹具/测试用，缺省 = 本脚本上一级）',
    '',
    '退出码：0 通过 / 1 有检查项不符（结论：不该发）/ 2 环境问题（没能测量）',
  ].join('\n')
}

/* ────────────────────────── 读取与哈希 ────────────────────────── */

function readText(rel) {
  try {
    return readFileSync(join(ROOT, rel), 'utf8')
  } catch (e) {
    bail(`读不到 ${rel}：${e.code || e.message}`)
  }
}

function readBytes(rel) {
  try {
    return readFileSync(join(ROOT, rel))
  } catch (e) {
    bail(`读不到 ${rel}：${e.code || e.message}`)
  }
}

const sha256 = (rel) => createHash('sha256').update(readBytes(rel)).digest('hex')

function parseJson(rel) {
  const text = readText(rel)
  try {
    return { value: JSON.parse(text) }
  } catch (e) {
    // 内容坏掉不是环境问题：它能被修好，所以归「不符」而不是「没能测量」。
    return { error: `不是合法 JSON：${e.message}` }
  }
}

/* ────────────────────────── 版本 ────────────────────────── */

function evidenceTags() {
  const dir = join(ROOT, EVIDENCE_DIR)
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && TAG_RE.test(d.name))
      .map((d) => d.name)
  } catch (e) {
    bail(`读不到 ${EVIDENCE_DIR}/：${e.code || e.message}`)
  }
}

function semverOf(tag) {
  const m = TAG_RE.exec(tag)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function cmpTag(a, b) {
  const x = semverOf(a)
  const y = semverOf(b)
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

function resolveTag() {
  if (versionArg !== null) {
    if (!TAG_RE.test(versionArg)) bail(`--version 必须是完整发布 tag（形如 v1.3.0），收到 ${JSON.stringify(versionArg)}`)
    return versionArg
  }
  const tags = evidenceTags()
  if (!tags.length) bail(`${EVIDENCE_DIR}/ 下没有任何 vX.Y.Z 目录 —— 没有可校验的版本（这不是通过，是没样本）`)
  tags.sort(cmpTag)
  return tags[tags.length - 1]
}

/* ────────────────────────── git ────────────────────────── */

const GIT = process.env.PCB_AUTO_GIT || 'git'

function gitRaw(args) {
  try {
    return execFileSync(GIT, ['-C', ROOT, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 << 20,
    })
  } catch (e) {
    if (e && e.code === 'ENOENT') bail('找不到 git 可执行文件 —— 这道门禁靠 git 判断证据是否被跟踪')
    return null
  }
}

function requireRepo() {
  if (gitRaw(['rev-parse', '--show-toplevel']) === null) {
    bail('这里不是 git 工作树（git rev-parse 失败）—— 无法判断证据是否被跟踪')
  }
}

function isTracked(rel) {
  const posix = rel.split(sep).join('/')
  try {
    execFileSync(GIT, ['-C', ROOT, 'ls-files', '--error-unmatch', '--', posix], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return true
  } catch (e) {
    if (e && e.code === 'ENOENT') bail('找不到 git 可执行文件 —— 这道门禁靠 git 判断证据是否被跟踪')
    return false // 非零退出 = 这条路径不在索引里（未跟踪，或忘了 git add）
  }
}

/* ────────────────────────── 表格解析 ────────────────────────── */

/**
 * 解析 markdown 表格行。只认第一列是 `ID` 形状的行，表头与分隔行自然被跳过。
 * 不做 markdown 全文解析 —— 证据表的形状是固定的，过度通用反而更容易被误导。
 */
function tableRows(text) {
  const rows = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line.startsWith('|') || !line.endsWith('|')) continue
    const cells = line.slice(1, -1).split('|').map((c) => c.trim())
    // `| ID | 状态 | … |` 这是表头，不是用例行 —— 少了这一条，表头会被当成 ID=ID 的一条用例。
    if (!cells.length || cells[0] === 'ID' || !ID_RE.test(cells[0])) continue
    rows.push(cells)
  }
  return rows
}

const charLen = (s) => [...s].length

/* ────────────────────────── 判定 ────────────────────────── */

const failures = []
const warnings = []

function ok(code, msg) {
  console.log(`  ok     [${code}] ${msg}`)
}
function fail(code, msg) {
  failures.push({ code, msg })
  console.log(`  FAIL   [${code}] ${msg}`)
}
function warn(code, msg) {
  warnings.push({ code, msg })
  console.log(`  WARN   [${code}] ${msg}`)
}

/** `--compute`：只算哈希。缺文件属环境问题（还没写完就谈不上判定）。 */
function runCompute(tag) {
  const dirRel = `${EVIDENCE_DIR}/${tag}`
  console.log(`# ${tag}  ${dirRel}`)
  for (const name of EVIDENCE_FILES) {
    const rel = `${dirRel}/${name}`
    if (!existsSync(join(ROOT, rel))) bail(`--compute 读不到 ${rel} —— 先把三份 md 写完`)
    console.log(`${name.padEnd(14)} ${sha256(rel)}`)
  }
  console.log('')
  console.log('# 把上面三行填进 manifest.json 的 sha256；改过任何 md 都要重算。')
}

function checkVersion(tag) {
  const expected = tag.slice(1)
  const sources = [
    'package.json',
    '.claude-plugin/plugin.json',
    'plugin/package.json', // 若不存在则跳过（brief 允许）
  ]
  const versions = {}

  const pkg = parseJson('package.json') // 读不到 → 环境问题
  if (pkg.error) fail('VERSION', `package.json ${pkg.error}`)
  else versions['package.json'] = pkg.value && pkg.value.version

  const plugin = parseJson('.claude-plugin/plugin.json')
  if (plugin.error) fail('VERSION', `.claude-plugin/plugin.json ${plugin.error}`)
  else versions['.claude-plugin/plugin.json'] = plugin.value && plugin.value.version

  if (existsSync(join(ROOT, 'plugin/package.json'))) {
    const p = parseJson('plugin/package.json')
    if (p.error) fail('VERSION', `plugin/package.json ${p.error}`)
    else versions['plugin/package.json'] = p.value && p.value.version
  } else {
    console.log('  skip   [VERSION] plugin/package.json 不存在 —— 跳过这一处（不是通过）')
  }

  const citation = readText('CITATION.cff')
  const cff = /^version:\s*["']?([^"'\s]+)["']?\s*$/m.exec(citation)
  if (!cff) fail('VERSION', 'CITATION.cff 里找不到 `version:` 行')
  else versions['CITATION.cff'] = cff[1]

  for (const [file, value] of Object.entries(versions)) {
    if (value === expected) ok('VERSION', `${file}=${value} == ${tag}`)
    else fail('VERSION', `${file}=${JSON.stringify(value)}，期望 ${expected}（来自 ${tag}）`)
  }

  const manifestRel = `${EVIDENCE_DIR}/${tag}/${MANIFEST}`
  if (existsSync(join(ROOT, manifestRel))) {
    const m = parseJson(manifestRel)
    if (!m.error && m.value && m.value.version === tag) ok('VERSION', `manifest.json version=${tag}`)
    else if (!m.error) fail('VERSION', `manifest.json version=${JSON.stringify(m.value && m.value.version)}，期望 ${tag}`)
  }
}

function checkChangelog(tag) {
  const text = readText('CHANGELOG.md')
  const re = new RegExp(`^##\\s*\\[${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`, 'm')
  if (re.test(text)) ok('CHANGELOG', `CHANGELOG.md 有 ## [${tag}] 段`)
  else fail('CHANGELOG', `CHANGELOG.md 没有 ## [${tag}] 段 —— 发布说明与版本号脱节`)
}

function checkManifestShape(tag, manifest) {
  const dirRel = `${EVIDENCE_DIR}/${tag}`
  if (!manifest) return

  if (manifest.schemaVersion !== 1) fail('MANIFEST', `schemaVersion=${JSON.stringify(manifest.schemaVersion)}，本仓库只认 1`)
  else ok('MANIFEST', 'schemaVersion=1')

  for (const key of ['acceptanceScope', 'deferredScope', 'deferredUntil']) {
    if (typeof manifest[key] === 'string' && manifest[key].trim()) ok('MANIFEST', `${key}=${manifest[key]}`)
    else fail('MANIFEST', `缺字段或类型不对：${key}（应为非空字符串）`)
  }

  const scope = manifest.acceptanceScope
  if (typeof scope === 'string' && !/^[a-z0-9][a-z0-9-]*$/.test(scope)) {
    fail('MANIFEST', `acceptanceScope=${JSON.stringify(scope)} 不是 kebab-case 标识`)
  }
  const deferred = manifest.deferredScope
  if (typeof deferred === 'string' && !/^[a-z0-9][a-z0-9-]*$/.test(deferred)) {
    fail('MANIFEST', `deferredScope=${JSON.stringify(deferred)} 不是 kebab-case 标识`)
  }

  const sha = manifest.sha256
  if (!sha || typeof sha !== 'object' || Array.isArray(sha)) {
    fail('SHA256', 'manifest.sha256 缺失或不是对象')
    return
  }
  const keys = Object.keys(sha).sort()
  const want = [...EVIDENCE_FILES].sort()
  if (keys.join(',') !== want.join(',')) {
    fail('SHA256', `manifest.sha256 的键必须恰好是 ${want.join(' / ')}，实际 ${keys.join(' / ') || '（空）'}`)
  }
  for (const name of EVIDENCE_FILES) {
    const declared = sha[name]
    if (!HEX64.test(String(declared))) {
      fail('SHA256', `${name}: manifest 里的哈希不是 64 位小写十六进制（${JSON.stringify(declared)}）`)
      continue
    }
    const rel = `${dirRel}/${name}`
    if (!existsSync(join(ROOT, rel))) {
      fail('SHA256', `${name}: 磁盘上不存在，无法核对哈希`)
      continue
    }
    const actual = sha256(rel)
    if (actual === declared) ok('SHA256', `${name} == ${actual}`)
    else fail('SHA256', `${name}: 磁盘=${actual}，manifest=${declared} —— 改过报告就必须重算哈希并重新审阅`)
  }
}

function checkEvidencePresent(tag) {
  const dir = join(ROOT, EVIDENCE_DIR, tag)
  if (!existsSync(dir)) {
    fail('EVIDENCE', `${EVIDENCE_DIR}/${tag}/ 不存在 —— 没有证据包`)
    return false
  }
  ok('EVIDENCE', `${EVIDENCE_DIR}/${tag}/ 存在`)
  let complete = true
  for (const name of [...EVIDENCE_FILES, MANIFEST]) {
    const rel = `${EVIDENCE_DIR}/${tag}/${name}`
    if (!existsSync(join(ROOT, rel))) {
      fail('EVIDENCE', `缺文件：${name}`)
      complete = false
      continue
    }
    let size = 0
    try {
      size = readBytes(rel).length
    } catch {
      /* readBytes 已经 bail */
    }
    if (size === 0) {
      fail('EVIDENCE', `${name} 是空文件（0 字节）`)
      complete = false
    } else ok('EVIDENCE', `${name}（${size} 字节）`)
  }
  return complete
}

function checkCases(tag) {
  const dirRel = `${EVIDENCE_DIR}/${tag}`
  const casesText = readText(`${dirRel}/test-cases.md`)
  const reportText = readText(`${dirRel}/test-report.md`)

  const cases = tableRows(casesText)
  const report = tableRows(reportText)

  if (!cases.length) {
    fail('CASES', 'test-cases.md 里没有用例行（0 行不是「全部通过」，是没有样本）')
    return
  }
  if (!report.length) {
    fail('CASES', 'test-report.md 里没有用例行（0 行不是「全部通过」，是没有样本）')
    return
  }
  ok('CASES', `test-cases.md ${cases.length} 行 / test-report.md ${report.length} 行`)

  const seen = new Set()
  const deferred = new Set()
  for (const cells of cases) {
    const id = cells[0]
    if (seen.has(id)) fail('CASES', `test-cases.md 里用例 ID 重复：${id}`)
    seen.add(id)
    // 延期声明：判据列（第 4 列）出现 `deferred` 标记。规则写进 docs/releases/README.md。
    if (cells.length >= 4 && /deferred/i.test(cells[3])) deferred.add(id)
  }

  const reported = new Set()
  for (const cells of report) {
    const id = cells[0]
    if (reported.has(id)) fail('CASES', `test-report.md 里用例 ID 重复：${id}`)
    reported.add(id)
    if (cells.length < 3) {
      fail('CASES', `${id}: 行不是 \`ID | 状态 | 证据\` 三列（实际 ${cells.length} 列）`)
      continue
    }
    const status = cells[1].toLowerCase()
    const evidence = cells[2] || ''
    const allowed = ['pass', 'not-run', 'not-applicable', 'fail']
    if (!allowed.includes(status)) {
      fail('CASES', `${id}: 状态 ${JSON.stringify(cells[1])} 不在 pass / not-run / not-applicable / fail 里`)
    }
    if (charLen(evidence) < MIN_EVIDENCE_CHARS) {
      fail('CASES', `${id}: 证据只有 ${charLen(evidence)} 字符（至少 ${MIN_EVIDENCE_CHARS}，要能让人复跑核对）`)
    }
    if (deferred.has(id)) {
      // 延期项：只能是 not-run（没做）或 fail（做了但没过、且已声明延期）。
      // 写成 pass 会把「没验过」记成「验过」，这是最坏的一种作弊。
      if (status === 'pass' || status === 'not-applicable') {
        fail('CASES', `${id} 已在 test-cases.md 声明 deferred，报告却写成 ${status} —— 延期项必须是 not-run`)
      } else if (status === 'fail') {
        warn('CASES', `${id} 是延期项且报告为 fail —— 允许，但必须在「未验证 / 延期」里写明`)
      }
    } else if (status === 'fail') {
      fail('CASES', `${id}: fail 且没有被延期声明覆盖 —— 不允许发布`)
    }
  }

  const missingInReport = [...seen].filter((id) => !reported.has(id))
  const extraInReport = [...reported].filter((id) => !seen.has(id))
  for (const id of missingInReport) fail('CASES', `${id} 在 test-cases.md 里有、test-report.md 里没有 —— 少报不算通过`)
  for (const id of extraInReport) fail('CASES', `${id} 在 test-report.md 里有、test-cases.md 里没有 —— 报告出现了未声明的用例`)

  const plain = reportText
  for (const section of REPORT_SECTIONS) {
    if (plain.includes(section)) ok('CASES', `test-report.md 有「${section}」节`)
    else fail('CASES', `test-report.md 缺「${section}」节`)
  }
}

function checkVerdict(manifest) {
  if (!manifest) return
  const result = manifest.result
  const review = manifest.independentReview
  if (result === 'pass') ok('VERDICT', 'manifest.result=pass')
  else fail('VERDICT', `manifest.result=${JSON.stringify(result)} —— 只有两个结论都是 pass 才允许发布`)
  if (review === 'pass') ok('VERDICT', 'manifest.independentReview=pass')
  else fail('VERDICT', `manifest.independentReview=${JSON.stringify(review)} —— 需要独立复核者只读复跑后改成 pass`)
}

function checkTracked(tag) {
  for (const name of [...EVIDENCE_FILES, MANIFEST]) {
    const rel = `${EVIDENCE_DIR}/${tag}/${name}`
    if (!existsSync(join(ROOT, rel))) {
      fail('TRACKED', `${rel} 不存在，谈不上被 git 跟踪`)
      continue
    }
    if (isTracked(rel)) ok('TRACKED', `${rel} 已被 git 跟踪`)
    else fail('TRACKED', `${rel} 未被 git 跟踪 —— 先 git add，否则别人 clone 下来没有这份证据`)
  }
}

/* ────────────────────────── 主流程 ────────────────────────── */

function main() {
  parseCli()
  if (help) {
    console.log(usage())
    return 0
  }
  ROOT = rootArg ? resolve(rootArg) : SCRIPT_ROOT
  if (!existsSync(ROOT)) bail(`--root 指向的目录不存在：${ROOT}`)

  const tag = resolveTag()
  const dirRel = `${EVIDENCE_DIR}/${tag}`

  if (compute) {
    runCompute(tag)
    return 0
  }

  const tags = evidenceTags()
  if (tags.length > 1 && versionArg === null) {
    console.log(`  info   [VERSION] 证据目录 ${tags.length} 个，本次校验版本最高者 ${tag}（--version 可指定）`)
  }
  console.log(`release-check: 仓库=${ROOT}`)
  console.log(`release-check: 版本=${tag}  证据目录=${dirRel}`)
  console.log('')

  requireRepo()
  checkVersion(tag)
  checkChangelog(tag)
  const complete = checkEvidencePresent(tag)

  let manifest = null
  const manifestRel = `${dirRel}/${MANIFEST}`
  if (existsSync(join(ROOT, manifestRel))) {
    const parsed = parseJson(manifestRel)
    if (parsed.error) fail('MANIFEST', `${MANIFEST} ${parsed.error}`)
    else if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
      fail('MANIFEST', `${MANIFEST} 不是一个 JSON 对象`)
    } else manifest = parsed.value
  }
  checkManifestShape(tag, manifest)
  checkVerdict(manifest)
  if (complete) checkCases(tag)
  else fail('CASES', '证据文件不齐，用例表无法核对')
  checkTracked(tag)

  console.log('')
  if (warnings.length) {
    console.log(`  ${warnings.length} 条警告（不拦发布，但要在报告里说明）：`)
    for (const w of warnings) console.log(`    - [${w.code}] ${w.msg}`)
    console.log('')
  }
  if (failures.length) {
    console.log(`RELEASE-CHECK=FAIL  ${failures.length} 项不符（这是结论：不该发；逐条看上面的 FAIL）`)
    console.log(`先修第一条：[${failures[0].code}] —— 版本/证据不齐时，后面的哈希与结论检查会跟着失去意义。`)
    return 1
  }
  console.log(`RELEASE-CHECK=PASS  ${tags.length} 个证据目录中的 ${tag} 结构与哈希全部一致，结论均为 pass`)
  return 0
}

try {
  process.exit(main())
} catch (e) {
  if (e instanceof EnvProblem) {
    process.stderr.write(`\n[env] ${e.message}\n`)
    process.stderr.write('[env] 退出码 2 = 没能测量（不是「证据不通过」）。先把环境/输入修好再跑。\n')
    process.exit(2)
  }
  process.stderr.write(`\n[error] 内部错误，本次结论不成立：${e && e.stack ? e.stack : e}\n`)
  process.exit(2)
}
