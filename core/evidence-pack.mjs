/**
 * 证据包：把一次板级裁定固化成可复核、可追溯、不可悄悄改动的一组文件。
 *
 * 思路吸收自 BoardProof（Apache-2.0）的 L8，但它那边是 Python + 自己的 schema；
 * 这里按 pcb-auto 的契约重写，并且**只做它真正需要做的那三件事**：
 *
 *   ① **原子**：先写临时目录，全部成功后再整体改名。任一步失败 ⇒ 一个文件都不留。
 *      理由：半成品证据包比没有证据包更糟 —— 它看起来像一份完整结论。
 *   ② **可复核**：每个产物记 SHA-256。清单能发现「内容被改过」。
 *      **明确不能**防「整体重新生成」——那不是哈希能解决的问题，必须写进证书里，
 *      否则读者会以为它有签名级的保证。
 *   ③ **自述边界**：证书里必须写清「这个结论**没有**覆盖什么」。
 *      一块板的结论最危险的地方不是它说了什么，而是读者以为它还说了别的。
 *
 * @module pcb-auto/evidence-pack
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'

/** 证据包格式版本。**改结构就加这个数字**，读者据此判断能不能解析。 */
export const PACK_SCHEMA_VERSION = 1

/** 清单文件名（其他工具/人按这个名字找）。 */
export const MANIFEST_NAME = 'evidence_manifest.json'
export const VERDICT_NAME = 'verdict.json'
export const CERT_NAME = 'VERDICT_CERTIFICATE.md'

/** 对文件内容算 sha256，返回前 16 位十六进制（够用且便于人眼比对）。 */
function sha256_16(buf) {
  return createHash('sha256').update(buf).digest('hex').slice(0, 16).toUpperCase()
}

/** 递归列出目录下所有文件（相对路径，排序后返回，保证清单稳定）。 */
function listFiles(root, base = root, acc = []) {
  for (const name of readdirSync(root).sort()) {
    const p = join(root, name)
    const st = statSync(p)
    if (st.isDirectory()) listFiles(p, base, acc)
    else acc.push(relative(base, p).split('\\').join('/'))
  }
  return acc.sort()
}

/**
 * 生成证书正文。
 *
 * 写法上有两条硬规矩：
 *   · **不能只写结论**。必须同时写「依据」与「没覆盖什么」。
 *   · **不许出现无法复算的数字**。任何计数都带分母或来源文件。
 *
 * @param {object} a
 * @param {object} a.decision  arbitrate() 的返回值
 * @param {object} a.evidence  原始证据摘要（会被写进 verdict.json）
 * @param {object} a.inputs    输入清单（路径 + 哈希），用于说明「这份结论对应哪些文件」
 * @param {string} a.at        ISO 时刻
 */
export function renderCertificate({ decision, evidence, inputs, at }) {
  const L = []
  L.push('# 板级放行结论文书')
  L.push('')
  L.push(`- 生成时刻：\`${at}\``)
  L.push(`- 证据包格式：v${PACK_SCHEMA_VERSION}`)
  L.push(`- 结论：**${decision.verdict}**`)
  L.push('')
  L.push('## 结论的含义')
  L.push('')
  const MEAN = {
    ENV_NOT_READY: '环境前置未就绪，未给结论。这不是「板子合格」，也不是「板子不合格」——是不该看这份结果。',
    UNVERIFIED_CHECKER: '检查器自身未能证明它会发现问题，因此它报的「通过」不可信。',
    BLOCKED: '存在确定性硬伤，禁止打样。灰区项或其它层的通过**不能**覆盖它。',
    HOLD_FOR_HUMAN_ECO: '没有硬伤，但有需要人工处理的改版事项（自动修复越界）。',
    CONDITIONAL: '无硬伤，但仍有必需层未执行或灰区项待签核 —— 最高只能带条件放行。',
    VERIFIED: '环境就绪、无硬伤、必需层全部执行、无灰区项。**这仍不等于有人审过电路。**',
  }
  L.push(MEAN[decision.verdict] || '（未知结论，见 verdict.json）')
  L.push('')
  L.push(`说明：${decision.explanation}`)
  L.push('')

  // 四个通道分别列出。**不许合并成「原因」一栏** —— 混在一起读者无法决定下一步。
  const channel = (title, items, empty) => {
    L.push(`## ${title}（${items.length} 项）`)
    L.push('')
    if (!items.length) L.push(empty)
    else for (const x of items) L.push(`- ${x}`)
    L.push('')
  }
  channel('确定性阻断原因', decision.reasons, '无。')
  channel('需人工改版（HOLD_FOR_HUMAN_ECO）', decision.humanEco, '无。')
  channel('灰区项（待签核，不阻断）', decision.conditionals, '无。')
  channel('必需但未执行的层', decision.notRun, '无 —— 所有必需层都真的执行了。')

  L.push('## 输入')
  L.push('')
  if (!inputs || !inputs.length) L.push('（未记录输入 —— 这份结论无法复核到具体文件）')
  else {
    L.push('| 文件 | sha256_16 | 字节 |')
    L.push('|---|---|---|')
    for (const i of inputs) L.push(`| \`${i.path}\` | ${i.sha256_16 || '—'} | ${i.bytes ?? '—'} |`)
  }
  L.push('')

  L.push('## 这份结论**没有**覆盖什么')
  L.push('')
  /*
   * 这一段是整套东西里最容易被删掉、也最不该删的。
   * 读者最可能犯的错不是不信结论，而是**信过了头**。
   */
  L.push('- **没有做电气仿真**（工作点/瞬态）。因此「电路按设计工作」没有被验证过。')
  L.push('- **没有做器件降额核算**。因此「长期可靠性」没有被验证过。')
  L.push('- **没有做安规爬电/间隙核验**（按用户 spec 的阈值）。因此「安全间距」没有被验证过。')
  L.push('- **没有做 EMC 评估**。')
  L.push('- **没有任何一块板被真的制造或下单**。所有「可下单」都是判据，不是事实。')
  L.push('- `review` 是静态规则评审、`place-audit` 是代理量，两者都不改变 `fabcheck` 的退出码。')
  L.push('')
  L.push('## 这份证据包的完整性边界')
  L.push('')
  L.push(`清单 \`${MANIFEST_NAME}\` 记录了每个产物的 SHA-256，可以发现**内容被改动**。`)
  L.push('它**不能**防止整体重新生成，**没有**数字签名 —— 不要把它当签名级保证。')
  L.push('')

  return L.join('\n')
}

/**
 * 写证据包。
 *
 * **原子性**：所有内容先写进 `<packDir>.tmp-<pid>`，全部成功后再 `rename` 到 `packDir`。
 * 任一步抛错就删掉临时目录并返回 `{ok:false}`，目标目录**一个文件都不留**。
 *
 * 为什么不用「先删目标再写」：写一半失败时，读者会看到一个残缺目录，
 * 而残缺目录与完整目录在外观上没有区别。原子改名让「有」就是完整、「没有」就是没有。
 *
 * @param {object} opt
 * @param {string} opt.dir      目标证据包目录
 * @param {object} opt.decision arbitrate() 的返回值
 * @param {object} opt.evidence 证据摘要
 * @param {{path:string}[]} [opt.inputs] 输入文件清单（会算哈希）
 * @param {Date}   [opt.now]
 * @returns {{ok:boolean, dir?:string, files?:string[], manifestSha256_16?:string, error?:string}}
 */
export function writeEvidencePack(opt = {}) {
  const { dir, decision, evidence } = opt
  if (!dir) return { ok: false, error: '必须给 dir' }
  if (!decision || !decision.verdict) return { ok: false, error: '必须给 decision（且要有 verdict）' }

  const at = (opt.now instanceof Date ? opt.now : new Date()).toISOString()
  const tmp = `${dir}.tmp-${process.pid}`

  try {
    // 目标已存在 ⇒ 拒绝覆盖。证据包是「一次裁定的快照」，覆盖就失去了可追溯性。
    if (existsSync(dir)) {
      return { ok: false, error: `证据包目录已存在：${dir} —— 拒绝覆盖（换一个目录名，或先手工删除）` }
    }
    if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true })
    mkdirSync(tmp, { recursive: true })

    // ── 输入清单（先算，因为它要进 verdict.json）─────────────────
    const inputs = []
    for (const i of (opt.inputs || [])) {
      const p = i && i.path
      if (!p || !existsSync(p)) { inputs.push({ path: String(p || '?'), missing: true }); continue }
      const buf = readFileSync(p)
      inputs.push({ path: basename(p), sha256_16: sha256_16(buf), bytes: buf.length })
    }

    // ── verdict.json ────────────────────────────────────────────
    const verdictDoc = {
      schema_version: PACK_SCHEMA_VERSION,
      at,
      verdict: decision.verdict,
      explanation: decision.explanation,
      // 四通道原样落盘，顺序与命名与证书一致
      reasons: decision.reasons,
      human_eco: decision.humanEco,
      conditionals: decision.conditionals,
      not_run: decision.notRun,
      evidence: evidence || {},
      inputs,
    }
    writeFileSync(join(tmp, VERDICT_NAME), JSON.stringify(verdictDoc, null, 2) + '\n', 'utf8')

    // ── 证书 ────────────────────────────────────────────────────
    writeFileSync(join(tmp, CERT_NAME), renderCertificate({ decision, evidence, inputs, at }) + '\n', 'utf8')

    // ── 清单（最后写：它要对上面所有文件算哈希）───────────────────
    const files = listFiles(tmp)
    const entries = files.map((rel) => {
      const buf = readFileSync(join(tmp, rel))
      return { path: rel, sha256: sha256_16(buf), bytes: buf.length }
    })
    const manifest = {
      schema_version: PACK_SCHEMA_VERSION,
      at,
      verdict: decision.verdict,
      // 清单自己不在清单里（否则自指）。这一点必须写明，否则读者会以为漏了。
      note: '本清单不包含自身：清单不能对自身内容署名（自指哈希无解）。',
      files: entries,
    }
    const manifestText = JSON.stringify(manifest, null, 2) + '\n'
    writeFileSync(join(tmp, MANIFEST_NAME), manifestText, 'utf8')

    // ── 原子改名 ────────────────────────────────────────────────
    renameSync(tmp, dir)

    return {
      ok: true,
      dir,
      files: [...entries.map((e) => e.path), MANIFEST_NAME].sort(),
      manifestSha256_16: sha256_16(Buffer.from(manifestText, 'utf8')),
    }
  } catch (e) {
    // 失败闭合：临时目录清掉，目标**不存在**（不是「存在但残缺」）
    try { if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true }) } catch { /* 尽力清理 */ }
    return { ok: false, error: `写证据包失败：${(e && e.message) || e}` }
  }
}

/**
 * 校验一份证据包：逐个文件重算 SHA-256 与清单比对。
 *
 * 这是「可复核」的实证部分 —— 只写清单不校验，清单就只是个装饰。
 *
 * @param {string} dir
 * @returns {{ok:boolean, checked?:number, mismatches?:{path:string, want:string|null, got:string|null}[],
 *            missing?:string[], extra?:string[], error?:string}}
 */
export function verifyEvidencePack(dir) {
  if (!dir || !existsSync(dir)) return { ok: false, error: `证据包目录不存在：${dir}` }
  const manifestPath = join(dir, MANIFEST_NAME)
  if (!existsSync(manifestPath)) return { ok: false, error: `缺 ${MANIFEST_NAME}` }

  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''))
  } catch (e) {
    return { ok: false, error: `${MANIFEST_NAME} 不是合法 JSON：${e && e.message}` }
  }
  if (!manifest || !Array.isArray(manifest.files)) {
    return { ok: false, error: `${MANIFEST_NAME} 结构不认识（files 不是数组）` }
  }

  const mismatches = []
  const seen = new Set()
  for (const f of manifest.files) {
    const rel = String(f.path || '')
    seen.add(rel)
    const p = join(dir, rel)
    if (!existsSync(p)) { mismatches.push({ path: rel, want: f.sha256, got: null }); continue }
    const got = sha256_16(readFileSync(p))
    if (got !== f.sha256) mismatches.push({ path: rel, want: f.sha256, got })
  }

  // 清单之外多出来的文件也要报 —— 只查「清单里的还在」会让**添加**逃过检查
  const extra = []
  for (const rel of listFiles(dir)) {
    if (rel === MANIFEST_NAME) continue   // 清单自身不入清单（自指无解）
    if (!seen.has(rel)) extra.push(rel)
  }

  return {
    ok: mismatches.length === 0 && extra.length === 0,
    checked: manifest.files.length,
    mismatches,
    extra,
    verdict: manifest.verdict,
  }
}
