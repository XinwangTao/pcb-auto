#!/usr/bin/env node
/**
 * pcb-auto · 发布资产打包器（零第三方依赖：只用 Node 内置 + 系统 tar 做自检）
 *
 * 产出：
 *   dist/pcb-auto-<version>.tgz   发布包（tar.gz，根目录 = 仓库根，没有 package/ 外壳）
 *   dist/SHA256SUMS.txt           同目录校验和 + 版本行 + 文件数 + 生成时刻
 *
 * 为什么不用 `npm pack`：它的文件清单来自根 package.json 的 `files`，而那份清单会把
 * test/ designs/ api/ 这类**源码快照**一起装进去。发布包只该装「跑得起来的东西」。
 *
 * 白名单（见 RELEASE_DIRS / RELEASE_ROOT_FILES / RUNTIME_FILES）：
 *   - 适配层：core/ cli/ mcp/ plugin/ install/ tools/ .claude-plugin/
 *   - 文档与样例：docs/（只有 *.md，不含 docs/media/ 的 4 MB 片子）、examples/
 *   - 根文件：package.json capabilities.json llms.txt README* LICENSE NOTICE AGENTS CLAUDE GEMINI CHANGELOG
 *   - 运行必需（**不是源码快照**，缺了对应 op 会直接 ENOENT）：
 *       run-all.ps1 + verify-delivery.ps1        core/ops.mjs 里 build/verify 的入口
 *       scripts 下的 .js/.mjs/.ps1/.py           run-all.ps1 只调度它们，流水线实现在这里
 *       designs/_catalog.json                    scripts/idea2design.js:20 硬读
 *       out/_probe/fab-census.py                 core/ops.mjs:569 census 的量具
 *       out/_probe/fab-census.json               census 的「随仓库发布的快照」（缺了报不了 source）
 *
 * 明确不进包：test/ designs 的数据文件 out/<产物目录> video/ api/ node_modules/
 *              scripts 里的 .lastgood/.bak/.pre-xxx/_args 等状态副本
 *
 * 用法：
 *   node tools/pack-release.mjs                 # 输出到 dist/
 *   node tools/pack-release.mjs --out <dir>     # 换输出目录
 *   SOURCE_DATE_EPOCH=<秒> ...                  # 固定 tar mtime（默认 0 = 1970-01-01T00:00:00Z）
 *
 * 退出码：0 打好 / 1 白名单或自检失败（例如系统 tar 读不回来）/ 2 环境或参数问题
 */

import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import {
  existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_SLUG = 'XinwangTao/pcb-auto'

const fail = (code, message) => {
  console.error(`[pack-release] ${message}`)
  process.exit(code)
}

// ── 参数 ──────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2)
if (argv.includes('-h') || argv.includes('--help')) {
  console.log('usage: node tools/pack-release.mjs [--out <dir>]')
  process.exit(0)
}
let outDir = join(ROOT, 'dist')
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out') {
    outDir = argv[i + 1] || ''
    i++
    if (!outDir) fail(2, '--out needs a directory')
  } else if (argv[i].startsWith('--out=')) {
    outDir = argv[i].slice('--out='.length)
  } else {
    fail(2, `unknown argument: ${argv[i]}`)
  }
}
if (!isAbsolute(outDir)) outDir = resolve(ROOT, outDir)

// ── 版本 ──────────────────────────────────────────────────────────────────────
const pkgPath = join(ROOT, 'package.json')
if (!existsSync(pkgPath)) fail(2, `missing ${pkgPath}`)
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
const version = String(pkg.version || '').trim()
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  fail(1, `package.json version is not a semver release version: "${version}"`)
}

// ── 白名单 ────────────────────────────────────────────────────────────────────
const RELEASE_ROOT_FILES = [
  'package.json', 'capabilities.json', 'llms.txt',
  'README.md', 'README.en.md', 'LICENSE', 'NOTICE.md',
  'AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'CHANGELOG.md',
  // 发布包**故意不含 test/**（只装运行时）。这条区别必须写在包里，
  // 否则解包的人会拿 npm test 去跑，看到 MODULE_NOT_FOUND 以为装坏了。
  'INSTALL-NOTE.md',
]
// 整目录收录（只排除状态副本/缓存，见 EXCLUDE）
const RELEASE_DIRS = [
  'core', 'cli', 'mcp', 'plugin', 'install', 'tools', '.claude-plugin',
]
// 目录但只收特定扩展名
const DIR_EXT_FILTER = {
  scripts: new Set(['.js', '.mjs', '.ps1', '.py']),
  docs: new Set(['.md']),
  examples: null, // null = 全收
}
const OPTIONAL_DIRS = ['.agents'] // 目前仓库里没有；出现就自动收录，不因缺失而失败
// 运行必需文件：任何一条缺失都让打包失败，否则会产出一个「装得上、跑不了」的包
const RUNTIME_FILES = [
  'run-all.ps1',
  'verify-delivery.ps1',
  'designs/_catalog.json',
  'out/_probe/fab-census.py',
  'out/_probe/fab-census.json',
]
// 装完必须存在的最小可运行面（自检用）
const MUST_HAVE = [
  'package.json',
  'cli/pcb.mjs',
  'mcp/server.mjs',
  'core/ops.mjs',
  'scripts/fabcheck.js',
  'scripts/idea2design.js',
  'install/install.mjs',
]

const EXCLUDE = [
  /(^|\/)node_modules(\/|$)/,
  /(^|\/)__pycache__(\/|$)/,
  /(^|\/)\.patchwork(\/|$)/,
  /(^|\/)\.git(\/|$)/,
  /(^|\/)\.DS_Store$/,
  /\.pyc$/,
  /\.pyo$/,
  /\.lastgood$/,
  /\.bak(?:[-.].*)?$/,
  /\.pre-[0-9A-Fa-f]{6,}(?:[-.].*)?$/,
  /\.shot$/,
  /\.orig$/,
  /\.rej$/,
  /\.diff$/,
  /\.log$/,
  /~$/,
  // 发布工程师自己的工具：只服务于「怎么发这一版」，不是运行时依赖。
  // 买包的人拿到 `release-check.mjs` 也没有证据目录与 CHANGELOG 语义可用，
  // 拿 `pack-release.mjs` 只会让他们以为可以自己重打一个「官方」包。
  /^tools\/(?:release-check|pack-release)\.mjs$/,
]
const isExcluded = (rel) => EXCLUDE.some((re) => re.test(rel))

const files = new Map() // rel(posix, no leading ./) -> absolute path
const warnings = []

function addFile(absPath) {
  const rel = relative(ROOT, absPath).split(sep).join('/')
  if (!rel || rel.startsWith('../') || isExcluded(rel)) return
  files.set(rel, absPath)
}

function walk(dirAbs) {
  for (const dirent of readdirSync(dirAbs, { withFileTypes: true })) {
    const childAbs = join(dirAbs, dirent.name)
    const childRel = relative(ROOT, childAbs).split(sep).join('/')
    if (isExcluded(childRel)) continue
    if (dirent.isDirectory()) walk(childAbs)
    else if (dirent.isFile()) addFile(childAbs)
  }
}

function walkFiltered(dirAbs, extSet) {
  for (const dirent of readdirSync(dirAbs, { withFileTypes: true })) {
    const childAbs = join(dirAbs, dirent.name)
    const childRel = relative(ROOT, childAbs).split(sep).join('/')
    if (isExcluded(childRel)) continue
    if (dirent.isDirectory()) {
      // 只对 examples 递归；scripts/docs 只看根层（子目录是 __pycache__/.patchwork/gs 这类）
      if (extSet === null) walkFiltered(childAbs, extSet)
      continue
    }
    if (!dirent.isFile()) continue
    const dot = dirent.name.lastIndexOf('.')
    const ext = dot >= 0 ? dirent.name.slice(dot).toLowerCase() : ''
    if (extSet === null || extSet.has(ext)) addFile(childAbs)
  }
}

for (const rel of RELEASE_ROOT_FILES) {
  const abs = join(ROOT, rel)
  if (!existsSync(abs)) fail(1, `missing required root file: ${rel}`)
  addFile(abs)
}
for (const rel of RELEASE_DIRS) {
  const abs = join(ROOT, rel)
  if (!existsSync(abs)) fail(1, `missing required directory: ${rel}`)
  walk(abs)
}
for (const [rel, extSet] of Object.entries(DIR_EXT_FILTER)) {
  const abs = join(ROOT, rel)
  if (!existsSync(abs)) fail(1, `missing required directory: ${rel}`)
  walkFiltered(abs, extSet)
}
for (const rel of OPTIONAL_DIRS) {
  const abs = join(ROOT, rel)
  if (existsSync(abs)) walk(abs)
  else warnings.push(`${rel}/ 不存在，跳过（可选）`)
}
for (const rel of RUNTIME_FILES) {
  const abs = join(ROOT, rel)
  if (!existsSync(abs)) fail(1, `missing runtime file: ${rel} (the released package would fail at runtime)`)
  addFile(abs)
}

// 空目录/未生成文件不会被 tar 收录；这里只收录普通文件
const entries = [...files.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
if (entries.length === 0) fail(1, 'whitelist produced an empty package')
for (const must of MUST_HAVE) {
  if (!files.has(must)) fail(1, `self-check failed: package is missing ${must}`)
}
if (files.has('dist') || entries.some((p) => p.startsWith('dist/'))) {
  fail(1, 'self-check failed: dist/ leaked into the package')
}

// ── 版本一致性提醒（不阻断：根 package.json 是唯一权威，其余由发布负责人对齐）──
const sideVersions = [
  ['plugin/package.json', 'plugin'],
  ['.claude-plugin/plugin.json', 'claude-plugin'],
]
for (const [rel] of sideVersions) {
  if (!files.has(rel)) continue
  try {
    const j = JSON.parse(readFileSync(join(ROOT, rel), 'utf8'))
    if (String(j.version) !== version) {
      warnings.push(`${rel} version=${j.version} != package.json version=${version}`)
    }
  } catch (e) {
    warnings.push(`${rel} unreadable: ${e.message}`)
  }
}

// ── 确定性 tar（ustar）────────────────────────────────────────────────────────
const SOURCE_DATE_EPOCH = Number(process.env.SOURCE_DATE_EPOCH || 0)
const MTIME = Number.isFinite(SOURCE_DATE_EPOCH) && SOURCE_DATE_EPOCH > 0 ? SOURCE_DATE_EPOCH : 0

function writeOctal(buf, offset, width, value) {
  const oct = Math.floor(value).toString(8)
  if (oct.length > width - 1) throw new Error(`tar: numeric field overflow at ${offset}`)
  buf.write(`${'0'.repeat(width - 1 - oct.length)}${oct}\0`, offset, width, 'ascii')
}

function ustarHeader(name, size, mode) {
  const buf = Buffer.alloc(512)
  let base = name
  let prefix = ''
  if (Buffer.byteLength(name) > 100) {
    let idx = name.lastIndexOf('/')
    let found = false
    while (idx > 0) {
      const candidatePrefix = name.slice(0, idx)
      const candidateBase = name.slice(idx + 1)
      if (Buffer.byteLength(candidatePrefix) <= 155 && Buffer.byteLength(candidateBase) <= 100) {
        prefix = candidatePrefix
        base = candidateBase
        found = true
        break
      }
      idx = name.lastIndexOf('/', idx - 1)
    }
    if (!found) throw new Error(`tar: path too long for ustar: ${name}`)
  }
  buf.write(base, 0, 100, 'utf8')
  writeOctal(buf, 100, 8, mode)
  writeOctal(buf, 108, 8, 0) // uid
  writeOctal(buf, 116, 8, 0) // gid
  writeOctal(buf, 124, 12, size)
  writeOctal(buf, 136, 12, MTIME)
  buf.write('        ', 148, 8, 'ascii') // checksum: spaces while summing
  buf.write('0', 156, 1, 'ascii') // typeflag: regular file
  buf.write('ustar', 257, 5, 'ascii')
  buf.write('00', 263, 2, 'ascii')
  buf.write(prefix, 345, 155, 'utf8')
  let checksum = 0
  for (let i = 0; i < 512; i++) checksum += buf[i]
  buf.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  return buf
}

const chunks = []
let totalBytes = 0
for (const rel of entries) {
  const abs = files.get(rel)
  const st = statSync(abs)
  if (!st.isFile()) fail(1, `not a regular file: ${rel}`)
  const mode = rel.endsWith('.sh') ? 0o755 : 0o644
  chunks.push(ustarHeader(rel, st.size, mode))
  const body = readFileSync(abs)
  totalBytes += body.length
  chunks.push(body)
  const pad = (512 - (body.length % 512)) % 512
  if (pad) chunks.push(Buffer.alloc(pad))
}
chunks.push(Buffer.alloc(1024)) // end-of-archive
const tarBytes = Buffer.concat(chunks)
const gzBytes = gzipSync(tarBytes, { level: 9 })

const assetName = `pcb-auto-${version}.tgz`
const assetPath = join(outDir, assetName)
const sumsPath = join(outDir, 'SHA256SUMS.txt')
const sha256 = createHash('sha256').update(gzBytes).digest('hex')

mkdirSync(outDir, { recursive: true })
// 清掉旧版本的发布资产，避免 dist/ 里同时躺着两个版本让安装脚本挑错
for (const name of readdirSync(outDir)) {
  if (/^pcb-auto-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.tgz$/.test(name) && name !== assetName) {
    rmSync(join(outDir, name), { force: true })
    warnings.push(`removed stale release asset dist/${name}`)
  }
}
writeFileSync(assetPath, gzBytes)

// ── 自检：用系统 tar 把刚写的包读回来（这一关必须能失败）──────────────────────
function tarBinary() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows'
  const winTar = join(sysRoot, 'System32', 'tar.exe')
  if (existsSync(winTar)) return winTar
  return 'tar'
}
const listing = spawnSync(tarBinary(), ['-tzf', assetPath], { encoding: 'utf8' })
if (listing.error) {
  fail(2, `system tar is unavailable, cannot self-check the archive: ${listing.error.message}`)
}
if (listing.status !== 0) {
  fail(1, `self-check failed: system tar cannot read ${assetName} (exit ${listing.status})\n${(listing.stderr || '').trim()}`)
}
const listed = (listing.stdout || '').split(/\r?\n/).filter(Boolean).map((line) => line.replace(/\/$/, ''))
const listedSet = new Set(listed)
if (listedSet.size !== entries.length) {
  fail(1, `self-check failed: tar lists ${listedSet.size} entries, whitelist says ${entries.length}`)
}
for (const must of MUST_HAVE) {
  if (!listedSet.has(must)) fail(1, `self-check failed: tar listing is missing ${must}`)
}
for (const rel of entries) {
  if (!listedSet.has(rel)) fail(1, `self-check failed: tar listing is missing ${rel}`)
}

// ── 校验和文件 ────────────────────────────────────────────────────────────────
const generated = new Date().toISOString()
const sums = [
  '# pcb-auto release checksums',
  `# version: ${version}`,
  `# tag: v${version}`,
  `# generated: ${generated}`,
  `# files: ${entries.length}`,
  `# bytes: ${gzBytes.length}`,
  `${sha256}  ${assetName}`,
  '',
].join('\n')
writeFileSync(sumsPath, sums, 'utf8')

// ── 汇总 ──────────────────────────────────────────────────────────────────────
const groups = new Map()
for (const rel of entries) {
  const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '(root)'
  groups.set(top, (groups.get(top) || 0) + 1)
}
const groupText = [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, n]) => `${k}=${n}`).join(' ')
console.log(`[pack-release] pcb-auto ${version} (tag v${version})`)
console.log(`[pack-release]   entries: ${entries.length} files, ${totalBytes} bytes uncompressed`)
console.log(`[pack-release]   groups:  ${groupText}`)
console.log(`[pack-release]   asset:   ${assetPath} (${gzBytes.length} bytes)`)
console.log(`[pack-release]   sha256:  ${sha256}`)
console.log(`[pack-release]   sums:    ${sumsPath}`)
console.log(`[pack-release]   as-of:   ${generated}`)
for (const w of warnings) console.log(`[pack-release]   WARN ${w}`)
console.log(`[pack-release] OK — 自检：系统 tar 读回 ${listedSet.size}/${entries.length} 条，package.json + 6 个 op 入口齐全`)
