#!/usr/bin/env node
/**
 * brief-check.mjs —— `scripts/brief-check.js` 的闸门封装
 *
 * ## 为什么需要这一层
 *
 * `scripts/brief-check.js --selftest` 已经会自证（13 类判定都落位），但仓库对
 * `test/` 下的闸门有更强的契约（见 AGENTS.md）：
 *   - `0` = 通过
 *   - `1` = **发现了失败**
 *   - `2` = 环境问题（缺 node / 缺输入）
 * 直接把 `--selftest` 的退出码透传是不行的：`--selftest` 失败时给的是 1，
 * 「跑不起来」时它也可能给 1（例如 requirements.js 抛错），两者处置完全相反。
 *
 * ## 本闸门钉住的三件事
 *
 * 1. **自证会红**：`--selftest` 里既有绿样本也有红样本，红样本必须真红。
 * 2. **编译行为未被污染**：`scripts/requirements.js` 是从 `idea2design.js` 抽出来的，
 *    抽取前后 `idea2design.js` 对同一批想法的输出必须逐字节一致。
 *    这里用「抽取后的实现」跑几条代表想法，与夹具里的 sha256 对齐 ——
 *    夹具在 `test/_brief-baseline.json`，由 `_scratch/baseline-compile.mjs` 生成。
 * 3. **「测不了」不许算通过**：构造一个只含目录外器件的输入，要求退出码是 2，不是 0。
 *
 * 用法：node test/brief-check.mjs
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const SCRIPT = join(ROOT, 'scripts', 'brief-check.js')

/** 跑子进程，把「跑不起来」和「跑起来但不合格」分开。 */
function runNode(args) {
  try {
    const out = execFileSync(process.execPath, args, {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024,
    })
    return { ok: true, code: 0, out }
  } catch (e) {
    // e.status 为 null / undefined 表示确实没跑起来（spawn 失败 / 被信号杀）
    if (e.status === null || e.status === undefined) {
      return { ok: false, env: true, err: String(e.message || e) }
    }
    return { ok: true, code: e.status, out: String(e.stdout || ''), err: String(e.stderr || '') }
  }
}

const fails = []
const notes = []

// ---------- 0. 入口存在 ----------
if (!existsSync(SCRIPT)) {
  console.error(`[ENV] 找不到 ${SCRIPT}`)
  process.exit(2)
}

// ---------- 1. 自证：13 类判定都要落位 ----------
{
  const r = runNode([SCRIPT, '--selftest'])
  if (r.env) { console.error('[ENV] 自证跑不起来: ' + r.err); process.exit(2) }
  const passLines = (r.out.match(/^PASS {2}/gm) || []).length
  const failLines = (r.out.match(/^FAIL {2}/gm) || []).length
  if (r.code !== 0) {
    fails.push(`自证未通过（exit ${r.code}）：${failLines} 类判定落位错误`)
    for (const line of r.out.split('\n')) if (line.startsWith('FAIL  ')) fails.push('  ' + line.slice(6))
  } else {
    notes.push(`自证 ${passLines} 类判定全部按预期落位`)
  }
}

// ---------- 2. 退出码契约：「测不了」必须是 2，不是 0 ----------
{
  // 构造一个只有目录外器件的临时 run 目录：想法有、网表有、但料号全不在目录里。
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'brief-check-gate-'))
  try {
    writeFileSync(join(dir, '_design.snapshot.json'), JSON.stringify({
      name: 'gate-fixture', _idea: '做一个支持无线通信的板子',
      components: [{ des: 'U9', lcsc: 'C00000000' }],
    }), 'utf8')
    writeFileSync(join(dir, 'Netlist.json'), JSON.stringify({
      components: {
        k0: { props: { Designator: 'U9', 'Supplier Part': 'C00000000', Value: 'X' } },
      },
    }), 'utf8')
    const r = runNode([SCRIPT, dir])
    if (r.env) { console.error('[ENV] 夹具跑不起来'); process.exit(2) }
    if (r.code !== 2) {
      fails.push(`「测不了」应得 exit 2，实得 ${r.code}（把测不了算成通过是最危险的退让）`)
    } else {
      notes.push('测不了 -> exit 2 契约成立')
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---------- 3. 编译行为未被共享模块改掉 ----------
{
  const basePath = join(HERE, '_brief-baseline.json')
  if (!existsSync(basePath)) {
    console.error('[ENV] 缺 test/_brief-baseline.json（用 _scratch/baseline-compile.mjs 生成）')
    process.exit(2)
  }
  const base = JSON.parse(readFileSync(basePath, 'utf8'))
  let checked = 0
  for (const [idea, wantSha] of Object.entries(base.ideas)) {
    const r = runNode([join(ROOT, 'scripts', 'idea2design.js'), idea, '--dry'])
    // 编译失败也是一种行为，按失败记录 sha
    const payload = r.code === 0 ? r.out : `FAIL:${r.code}:${r.err}`
    const got = createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 16)
    checked++
    if (got !== wantSha) {
      fails.push(`编译行为变了：${idea.slice(0, 40)}…  期望 ${wantSha} 实得 ${got}`)
    }
  }
  if (checked === 0) fails.push('基线夹具里没有任何想法，等于没测')
  else if (!fails.length) notes.push(`编译行为与基线一致（${checked} 条想法）`)
}

// ---------- 汇总 ----------
console.log('brief-check 闸门')
console.log('='.repeat(64))
for (const n of notes) console.log('  ok   ' + n)
for (const f of fails) console.log('  FAIL ' + f)
console.log('='.repeat(64))
if (fails.length) {
  console.log(`结论: FAIL ${fails.length} 项`)
  process.exit(1)
}
console.log('结论: PASS')
