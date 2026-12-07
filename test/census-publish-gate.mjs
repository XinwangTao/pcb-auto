#!/usr/bin/env node
// census-publish-gate.mjs —— `census publish` 的**签发校验**：五条规则逐条必须能拒。
//
// ── 为什么这道闸门必须存在 ────────────────────────────────────────
//
// `census publish` 是唯一能把「一次测量」提升成「入库证据」的动作。
// 它先跑 `validateForPublish()` 做五条校验，不过就拒绝。
//
// 但在此之前，这五条**一条测试都没有**。而「没有任何测试的校验」和
// 「没有校验」在实际效果上是同一件事 —— 它可能因为一个字段名拼错、
// 一个条件写反、或者被后来的人「顺手放宽」而完全空转，而**没有任何东西会红**。
//
// 本仓库对这类事情有明确的判据（AGENTS.md）：
// 「量具要能失败。只在好样本上跑一遍不算验证。故意把生成器改坏，看断言会不会红。」
// 所以这里对五条规则各造一个**恰好只违反那一条**的样本，断言
//   ① 它被拒（ok=false）
//   ② 拒的理由点名了**那一条**（不是别的规则顺手拦下的）
//
// ② 比 ① 重要得多：如果 ① 靠的是别的规则顺手拦下，那么当那条规则被删掉时，
// 测试仍然全绿 —— 又是一次「断言被旁处满足」。
//
// ── 还有两条不变量（它们保证「发布是幂等且可核对的」）────────────────
//   · `measurement_id` 只绑内容：同一份测量重复发布，id 必须相同
//   · 两个戳记字段（published_at / measurement_id）**不进** id 的计算，
//     否则「加戳记」会改变「被戳记描述的内容」，id 永远不可重算
//
// 退出码：0 通过 / 1 发现了失败 / 2 环境问题（模块加载不了）。
// `--selftest-red`：把「坏样本必须被拒」这条判据取反，期望观察到红。

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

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

let m
try {
  m = await import(pathToFileURL(join(ROOT, 'core', 'census-publish.mjs')).href)
} catch (e) {
  console.error(`  环境问题：import core/census-publish.mjs 失败（${e && e.message}）`)
  process.exit(2)
}

for (const need of ['validateForPublish', 'measurementId', 'canonicalJson', 'STAMP_FIELDS', 'publishCensus', 'verifyPublished']) {
  if (typeof m[need] === 'undefined') {
    console.error(`  环境问题：core/census-publish.mjs 没有导出 ${need} —— 契约变了`)
    process.exit(2)
  }
}

const tmpRoots = []
const newRoot = () => { const d = mkdtempSync(join(tmpdir(), 'censpub-')); tmpRoots.push(d); return d }

// ── 一个好样本（能通过全部五条）────────────────────────────────────
const good = {
  measured_at: '2026-12-08T05:00:00+08:00',
  settle_s: 180,
  dirs_timed_out: 0,
  reproduce: 'node cli/pcb.mjs census --settle 180',
  all: { n: 3, fab_ok: 2, fab_blocked: 1, fab_error: 0 },
  blocker_ids: { 'drc.leaves.open': 1 },
  rows: [
    { dir: 'out/A-20260101-000000', exitCode: 0 },
    { dir: 'out/B-20260101-000000', exitCode: 0 },
    { dir: 'out/C-20260101-000000', exitCode: 1 },
  ],
}
const clone = (o) => JSON.parse(JSON.stringify(o))

console.log('\n=== census publish 签发校验 ===\n')

// ── 0. 基准：好样本必须通过（否则下面「坏样本被拒」可能是「全都拒」）──
{
  const r = m.validateForPublish(good)
  check('基准：一个五条都满足的样本必须通过（否则下面全是假红）',
    r.ok === true, `被拒了：${(r.problems || []).join('；')}`)
}

// ── 1. 五条规则：每条各造一个「只违反它」的样本 ─────────────────────
// 关键：断言「拒的理由点名那一条」，而不只是「被拒了」。
const CASES = [
  {
    rule: '① 样本数必须 > 0',
    why: 'dirs:0 不是「全部通过」，是没有样本；0/0 读成 100% 是同一类错误的另一种形状',
    make: () => { const s = clone(good); s.all.n = 0; s.rows = []; return s },
    expect: /样本数/,
  },
  {
    rule: '② 必须有带时区的 as-of',
    why: '没有 as-of 的数字不可引用；没有时区的 as-of 在不同机器上是不同时刻',
    make: () => { const s = clone(good); s.measured_at = '2026-12-08 05:00:00'; return s },
    expect: /measured_at/,
  },
  {
    rule: '③ 不许有超时样本',
    why: '超时 = 没量成。带上它发布，会让「可打样率」的分母里混进没量到的样本',
    make: () => { const s = clone(good); s.dirs_timed_out = 2; return s },
    expect: /超时/,
  },
  {
    rule: '④ rows 条数必须等于 all.n',
    why: '汇总与明细对不上时，谁都说不清哪个是对的',
    make: () => { const s = clone(good); s.rows = s.rows.slice(0, 2); return s },
    expect: /rows/,
  },
  {
    rule: '⑤ 必须有可复算命令',
    why: '一份不能复现的读数只是故事',
    make: () => { const s = clone(good); delete s.reproduce; return s },
    expect: /reproduce/,
  },
]

for (const c of CASES) {
  const sample = c.make()
  const r = m.validateForPublish(sample)
  // ★ 这条在 --selftest-red 下被故意取反
  const rejected = r.ok === false
  const rejectsAsExpected = SELFTEST_RED ? !rejected : rejected
  check(`★ 拒收：${c.rule}`, rejectsAsExpected,
    rejected ? '期望被拒，但它通过了' : '被拒了，但原因不是这一条')

  if (rejected) {
    const joined = (r.problems || []).join('；')
    check(`  └ 且理由点名「${c.rule}」这条规则（不是被别的规则顺手拦下）`,
      c.expect.test(joined), `理由里没有该规则的指纹：${joined}`)
    check(`  └ 且说明为什么不能这样发布（${c.why.slice(0, 20)}…）`,
      joined.length > 10, '理由是空的')
  }
}

// ── 2. measurement_id 的三条不变量 ─────────────────────────────────
{
  const id1 = m.measurementId(good)
  const id2 = m.measurementId(clone(good))
  check('★ measurement_id 可重算：同一份内容两次算出同一个 id（否则它只是随机数）',
    typeof id1 === 'string' && id1.length === 12 && id1 === id2,
    `id1=${id1} id2=${id2}`)

  // 内容变一点，id 必须变 —— 否则 id 不绑内容
  const changed = clone(good)
  changed.all.fab_ok = 99
  check('★ 改一个数字之后 id 会变（证明 id 绑在内容上，不是绑在文件名/时间上）',
    m.measurementId(changed) !== id1,
    `改 fab_ok 后 id 仍是 ${id1}`)

  // 戳记字段不进 id —— 否则「加戳记」会改变被戳记描述的内容，id 永不可重算
  const stamped = clone(good)
  stamped.published_at = '2026-12-08T06:00:00+08:00'
  stamped.measurement_id = 'ABCDEF123456'
  check('★ 两个戳记字段（published_at / measurement_id）不进 id 计算',
    m.measurementId(stamped) === id1,
    `加了戳记后 id 变了：${m.measurementId(stamped)} != ${id1}`)
  check('STAMP_FIELDS 就是那两个字段（多一个会让 id 永远不可重算）',
    JSON.stringify([...m.STAMP_FIELDS].sort()) === JSON.stringify(['measurement_id', 'published_at']),
    JSON.stringify(m.STAMP_FIELDS))

  // canonicalJson：键序不影响结果 —— 否则两个序列化顺序不同的同一份内容会算出两个 id
  const a = { z: 1, a: 2, m: { y: 3, b: 4 } }
  const b = { m: { b: 4, y: 3 }, a: 2, z: 1 }
  check('★ canonicalJson 对键序不敏感（两个序列化顺序不同的同一份内容必须同 id）',
    m.canonicalJson(a) === m.canonicalJson(b),
    `${m.canonicalJson(a)} != ${m.canonicalJson(b)}`)
}

// ── 3. publishCensus 的原子性与拒绝路径 ────────────────────────────
{
  // 好样本：发布后证据文件存在、含戳记、且 verifyPublished 能自证
  const root = newRoot()
  // `from` 是**相对 root 的路径**，不是对象 —— 契约如此（CLI 传 `--from out/xxx.json`）。
  const measRel = join('out', 'fab-census.last.json')
  mkdirSync(join(root, 'out'), { recursive: true })
  writeFileSync(join(root, measRel), JSON.stringify(good), 'utf8')
  const r = m.publishCensus({ root, from: measRel, now: new Date('2026-12-08T05:30:00+08:00') })
  check('publishCensus 对好样本成功', r.ok === true, (r.problems || []).join('；'))

  const evPath = join(root, 'out', '_probe', 'fab-census.json')
  let written = null
  try { written = JSON.parse(readFileSync(evPath, 'utf8')) } catch { }
  check('发布后证据文件存在且可解析', written !== null)
  check('证据含 published_at 戳记', typeof (written || {}).published_at === 'string',
    JSON.stringify((written || {}).published_at))
  check('证据含 measurement_id 戳记', typeof (written || {}).measurement_id === 'string',
    JSON.stringify((written || {}).measurement_id))
  check('证据的 measurement_id 可以当场重算核对（anyone can recompute）',
    written && written.measurement_id === m.measurementId(written),
    `文件写的是 ${written && written.measurement_id}，重算是 ${written && m.measurementId(written)}`)

  const v = m.verifyPublished({ root })
  check('verifyPublished 对刚发布的证据自证通过', v.ok === true, JSON.stringify(v).slice(0, 160))

  // 坏样本：必须拒绝，且**不许**留下半成品文件
  const root2 = newRoot()
  const badSample = clone(good); badSample.all.n = 0; badSample.rows = []
  mkdirSync(join(root2, 'out'), { recursive: true })
  writeFileSync(join(root2, measRel), JSON.stringify(badSample), 'utf8')
  const r2 = m.publishCensus({ root: root2, from: measRel })
  check('publishCensus 对坏样本拒绝（ok=false）', r2.ok === false, JSON.stringify(r2).slice(0, 120))
  const evPath2 = join(root2, 'out', '_probe', 'fab-census.json')
  let exists2 = true
  try { readFileSync(evPath2); } catch { exists2 = false }
  check('★ 拒绝时**不许**留下半成品证据文件（否则等于把坏数据发布了）',
    exists2 === false, '被拒了但证据文件仍然被写出来了')

  // 篡改检测：改一个数字后 verifyPublished 必须发现
  const tampered = clone(written)
  tampered.all.n = 999
  const root3 = newRoot()
  // 手工写一份「id 与内容不匹配」的证据
  const dir3 = join(root3, 'out', '_probe')
  try {
    mkdirSync(dir3, { recursive: true })
    writeFileSync(join(dir3, 'fab-census.json'), JSON.stringify(tampered), 'utf8')
  } catch (e) {
    bad('准备篡改样本', String(e && e.message))
  }
  const v3 = m.verifyPublished({ root: root3 })
  check('★ verifyPublished 能发现「内容被改但 id 没跟着改」（篡改检测不是空转）',
    v3.ok === false, `没发现篡改：${JSON.stringify(v3).slice(0, 160)}`)
}

for (const d of tmpRoots) { try { rmSync(d, { recursive: true, force: true }) } catch { } }

console.log('')
if (SELFTEST_RED) {
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红（签发校验确实会拒，不是恒真）`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 判据被取反后仍然是绿的 —— 这个闸门在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 「发布前必须校验」这条没有机制在守`)
  process.exit(1)
}
console.log('普查发布闸门：五条签发规则逐条能拒 / id 可重算且只绑内容 / 拒绝不留半成品 / 篡改可检出')
process.exit(0)
