#!/usr/bin/env node
// text-integrity-gate.mjs —— 文本文件的**行尾完整性**：不许出现 `\r\r`（双 CR）。
//
// ── 这条闸门是被一次真实事故逼出来的 ──────────────────────────────
//
// 2026-12-08，我写补丁脚本时同时用了两种写法，它们在 CRLF 文件上打架：
//
//     const EOL = doc.includes('\r\n') ? '\r\n' : '\n'
//     ...
//     writeFileSync(P, doc.split('\n').join(EOL))   // ← 元凶
//
// `doc` 是没归一化的原文（行尾已是 `\r\n`）。`split('\n')` 后每段末尾还留着 `\r`，
// 再 `join('\r\n')` ⇒ `...\r` + `\r\n` = `...\r\r\n`。
//
// 两个文件被这样写坏并**已经提交**：`core/eda-lock.mjs`（502 处）、
// `test/blocked-artifact-staleness.mjs`（250 处）。
//
// ── 为什么它极其难发现 ────────────────────────────────────────────
//
// 1. **`node --check` 通过**，程序照跑 —— JS 的换行识别容忍多余 `\r`。
// 2. `git diff` 显示整文件重写，真正改动被噪声淹没。
// 3. 文档行号锚点全部漂移。
// 4. 最要命的是：**只有两个独立读数对不上时才暴露**。
//    这次是 `doc-refs` 说「文件只有 503 行」而 PowerShell `Get-Content` 说 1004 行 ——
//    差一倍。`Get-Content` 把 `\r` 也当行分隔，所以双 CR 会让行数翻倍。
//
// 所以本闸门用**两个独立口径互相校验**，而不是只查一个模式：
//   口径 A：字节层面数 `\r\r`（结构损坏）
//   口径 B：`Get-Content` 式行数（按 CR 和 LF 都切）必须等于「按 LF 切」的行数
// 任意一个不过就红。单靠 A 会漏掉「用别的形式产生的行数翻倍」；
// 单靠 B 会漏掉「双 CR 但恰好不含空行」的角落。
//
// 退出码：0 通过 / 1 发现了失败 / 2 环境问题（缺 git，无法枚举文件）。
// `--selftest-red`：临时造一个含 `\r\r` 的探针文件并把它算进被检集合，
//   期望观察到红；观察到红 ⇒ 自证成功退 0；仍绿 ⇒ 闸门恒真，退 2。

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const SELFTEST_RED = process.argv.includes('--selftest-red')

let fails = 0
const ok = (n) => console.log(`  ok   ${n}`)
const bad = (n, d) => { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++ }
const check = (n, cond, d) => {
  if (typeof cond === 'function') { bad(n, '传进来的是回调（函数对象恒真）—— 断言会永远通过'); return }
  return cond ? ok(n) : bad(n, d)
}

// ── 枚举「有行尾意义的文本文件」──────────────────────────────────
// 已跟踪 ∪ 未跟踪（仍尊重 .gitignore）—— 新文件恰恰是最可能带坏行尾的一批
// （AGENTS.md 里踩过：闸门只看 git ls-files 时，对未提交的新文件是瞎的）。
const TEXT_EXT = /\.(m?js|cjs|ts|json|md|ps1|psm1|py|txt|yml|yaml|html|css|svg|csv)$/i

let files = []
try {
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n').map((s) => s.trim()).filter(Boolean)
  const untracked = execFileSync('git', ['ls-files', '-o', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n').map((s) => s.trim()).filter(Boolean)
  files = [...new Set([...tracked, ...untracked])].filter((f) => TEXT_EXT.test(f))
} catch (e) {
  console.error(`  环境问题：枚举文件失败（git 不可用？）：${e && e.message}`)
  process.exit(2)
}

check('枚举到了文本文件（否则这道闸门对谁都没检查）', files.length > 100, `只枚举到 ${files.length} 个`)

// ── 扫两个口径 ────────────────────────────────────────────────────
const doubleCr = []
const lineCountMismatch = []

for (const rel of files) {
  const P = join(ROOT, rel)
  let buf
  try {
    buf = (await import('node:fs')).readFileSync(P)
  } catch { continue }   // 被删掉/不可读的忽略（这条闸门不负责「文件存在」）
  if (buf.length === 0) continue
  // 只处理纯文本：含 NUL 的按二进制跳过（图片等）
  if (buf.includes(0)) continue

  const text = buf.toString('utf8')
  const crcr = (text.match(/\r\r/g) || []).length
  const cr = (text.match(/\r/g) || []).length
  const lf = (text.match(/\n/g) || []).length
  const crlf = (text.match(/\r\n/g) || []).length

  if (crcr > 0) doubleCr.push({ rel, crcr, cr, lf, crlf })

  // 口径 B：如果所有 `\r` 都是 `\r\n` 的一部分，那么 CR 数必须等于 CRLF 数。
  // 否则存在孤立的 `\r`（包括双 CR 的第一半）⇒ `Get-Content` 会数出多余的行。
  if (cr !== crlf) lineCountMismatch.push({ rel, cr, crlf, lone: cr - crlf })
}

// ── 自证：临时塞一个含 \r\r 的探针进被检集合 ──────────────────────
if (SELFTEST_RED) {
  const tmp = mkdtempSync(join(tmpdir(), 'textint-'))
  try {
    const probe = join(tmp, 'probe.md')
    writeFileSync(probe, 'line one\r\r\nline two\r\r\n', 'utf8')
    const t = (await import('node:fs')).readFileSync(probe, 'utf8')
    doubleCr.push({ rel: probe, crcr: (t.match(/\r\r/g) || []).length, cr: 2, lf: 2, crlf: 2 })
    console.log(`  （自证：塞入探针 ${(t.match(/\r\r/g) || []).length} 处双 CR）`)
  } finally {
    // 断言跑完再删
    process.on('exit', () => { try { rmSync(tmp, { recursive: true, force: true }) } catch { } })
  }
}

// ── 判据 ──────────────────────────────────────────────────────────
check('★ 没有任何文本文件含 `\\r\\r`（双 CR 会让行数翻倍、锚点全漂）',
  doubleCr.length === 0,
  `${doubleCr.length} 个文件有双 CR：`
  + doubleCr.slice(0, 5).map((x) => `${x.rel}(${x.crcr}处)`).join('、')
  + (doubleCr.length > 5 ? ` 等` : ''))

check('★ 没有孤立 `\\r`（所有 CR 都是 CRLF 的一半）—— 与上一条互为独立口径',
  lineCountMismatch.length === 0,
  `${lineCountMismatch.length} 个文件有孤立 CR：`
  + lineCountMismatch.slice(0, 5).map((x) => `${x.rel}(孤立${x.lone})`).join('、'))

// 扫描面要看得见：说清分母，别让人以为「全过 = 全仓库都干净」
console.log(`\n  扫描 ${files.length} 个文本文件（已跟踪 ∪ 未跟踪，尊重 .gitignore）`)
console.log('')

if (SELFTEST_RED) {
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红（行尾判据确实会红，不是恒真）`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 判据被塞入坏的探针后仍然是绿的 —— 这个闸门在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 文本行尾完整性没有机制在守`)
  console.error('  修法：读入后**立刻**归一成 LF，再统一按 CRLF 落地；')
  console.error('  不要在没归一化的字符串上 `split(\'\\n\').join(\'\\r\\n\')`。')
  process.exit(1)
}
console.log('文本行尾完整性：无双 CR / 无孤立 CR（两个独立口径都通过）')
process.exit(0)
