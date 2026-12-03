/**
 * 文档链接闸门：已跟踪的 markdown 里，每个本地链接都必须指向真实存在的文件/目录。
 *
 * ## 为什么需要它（2026-12-03 的真实事故）
 *
 * README 里引用了 12 个 `docs/media/*` 与两份文档，它们**从未入库**。
 * 本地看得见（因为文件在磁盘上），GitHub 上点开全是 404 —— 而且没有任何闸门会红：
 * `doc-refs` 只查 `file:line "anchor"`，不查 `](path)`；`syntax-gate` 不管链接。
 * 随后又发生一次反向事故：按要求删掉多余视频后，`video/reel/README.md` 里
 * 还留着指向已删文件的链接。两次都是同一种形状：**文档说的文件不存在，而没人量。**
 *
 * ## 判据
 *
 * - 只看**已跟踪**的 `.md`（`git ls-files`）—— 工作区里的临时笔记不参与；
 * - 跳过 http(s) / mailto / 纯锚点 `#…`；
 * - 跳过**代码块与行内代码**里的内容（那里经常出现 `](…)` 的示例或正则，
 *   把它们算成断链只会训练人忽略这道闸门）；做法是把非换行字符替换成空格，
 *   从而**保留原始偏移**，行号仍然准确；
 * - 链接目标必须 `existsSync`（目录也算存在）。
 *
 * 退出码：0 = 全部存在；1 = 有断链（这是**结论**，不是异常）；2 = 环境问题（没有 git / 不是仓库）。
 *
 * 用法：
 *   node test/doc-links.mjs
 *   node test/doc-links.mjs --selftest    # 证明它会对断链变红、对代码里的示例保持沉默
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

/** 把代码块 / 行内代码抹成空格，但保留换行与长度（行号不变）。 */
function blankCode(text) {
  return text
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/~~~[\s\S]*?~~~/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length))
}

/** 这行一共多少字符处是第几行。 */
function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++
  return line
}

/**
 * 检查一段文本里的本地链接。
 * @param {string} text
 * @param {string} baseDir 相对链接的解析基准
 * @param {(p:string)=>boolean} exists 注入存在性判定（自检用）
 * @returns {{checked:number, missing:{target:string,line:number}[]}}
 */
export function checkText(text, baseDir, exists = existsSync) {
  const masked = blankCode(text)
  const missing = []
  let checked = 0
  const re = /\]\(([^)\s]+)\)/g
  let m
  while ((m = re.exec(masked)) !== null) {
    let target = m[1].trim()
    if (!target) continue
    if (/^(https?:|mailto:|data:|tel:)/i.test(target)) continue
    if (target.startsWith('#')) continue
    // 去掉锚点与查询串，只校验文件部分
    target = target.split('#')[0].split('?')[0]
    if (!target) continue
    if (target.includes('<') || target.includes('>') || target.includes('{')) continue
    try { target = decodeURIComponent(target) } catch { /* 保留原样 */ }
    checked++
    const abs = isAbsolute(target) ? target : resolve(baseDir, target)
    if (!exists(abs)) missing.push({ target, line: lineAt(masked, m.index) })
  }
  return { checked, missing }
}

function trackedMarkdown() {
  let out
  try {
    out = execFileSync('git', ['ls-files', '-z', '*.md'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch (e) {
    console.error('[doc-links] 环境问题：找不到 git 或这里不是 git 仓库 —— 这道闸门无法判断（退 2）')
    process.exit(2)
  }
  return out.split('\0').filter(Boolean)
}

function selftest() {
  const results = []
  const check = (name, ok, detail) => {
    results.push({ name, ok, detail })
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
  }

  const good = [
    '# t',
    '[readme](README.md)',
    '![img](docs/media/poster-9x16.png)',
    '[dir](plugin/)',
    '[web](https://example.com/x)',
    '[anchor](#somewhere)',
  ].join('\n')
  const g = checkText(good, ROOT)
  check('好样本：存在的文件/目录/外链/锚点都不报', g.missing.length === 0 && g.checked === 3,
    `checked=${g.checked} missing=${JSON.stringify(g.missing)}`)

  const bad = [
    '# t',
    '[gone](docs/media/__nope__.mp4)',
    'normal [ok](README.md)',
  ].join('\n')
  const b = checkText(bad, ROOT)
  check('坏样本：指向不存在文件必须报，且行号正确', b.missing.length === 1 && b.missing[0].line === 2,
    JSON.stringify(b.missing))

  const inCode = [
    '# t',
    '```',
    '[fake](definitely/not/here.md)',
    '```',
    '示例：`[fake](also/not/here.md)`',
  ].join('\n')
  const c = checkText(inCode, ROOT)
  check('代码块与行内代码里的示例不报（否则会训练人忽略闸门）', c.missing.length === 0 && c.checked === 0,
    `checked=${c.checked} missing=${JSON.stringify(c.missing)}`)

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${failed.length ? 'FAIL' : 'PASS'}  ${results.length - failed.length}/${results.length} 条自检通过`)
  process.exit(failed.length ? 1 : 0)
}

function main() {
  if (process.argv.includes('--selftest')) return selftest()

  const docs = trackedMarkdown()
  let checked = 0
  const missing = []
  for (const rel of docs) {
    const abs = join(ROOT, rel)
    let text
    try { text = readFileSync(abs, 'utf8') } catch { continue }
    const r = checkText(text, dirname(abs))
    checked += r.checked
    for (const item of r.missing) missing.push({ doc: rel, ...item })
  }

  for (const m of missing) console.log(`  ✗ ${m.doc}:${m.line} → ${m.target}`)
  if (missing.length) {
    console.log(`\n  DOC-LINKS=FAIL  ${missing.length} 个本地链接指向不存在的文件（共查 ${checked} 个 / ${docs.length} 个 md）`)
    console.log('  修法：要么把文件补进仓库，要么改链接；不要在文档里引用只在本地存在的路径。')
    process.exit(1)
  }
  console.log(`  DOC-LINKS=PASS  ${checked} 个本地链接全部指向存在的文件（${docs.length} 个已跟踪 md）`)
  if (checked === 0) {
    console.log('  注意：0 个链接 = 没有样本，不是「全部正确」。')
  }
}

main()
