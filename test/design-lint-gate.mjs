#!/usr/bin/env node
// design-lint-gate.mjs —— 「构建前校验」这条防线必须真的会拦。
//
// ── 为什么需要这道闸门 ────────────────────────────────────────────
//
// 在接入 design-lint 之前，`core/ops.mjs` 的 build 在 spawn 前**只检查文件存在**。
// 于是：料号不存在、引脚名写错、位号重复、网络只连一个脚、拿一份 --free 起点去构建
// —— 全都要等流水线跑完（实测 90–300 秒，最坏 590 秒 × 4 档重试）才发现。
//
// 现在的行为是毫秒级拦住。这道闸门钉住三件事：
//
//   ① 六类结构错误逐类必须被拒（不是「大概会拒」，是逐类点名判据）
//   ② 真实设计必须**不被误伤**（37+ 个 designs/*.json 全过 —— 假红会让这道闸失效）
//   ③ 三态不许兼职：读不到文件 = 退 2（没量成），不是退 1（发现问题）
//
// ② 尤其重要：本仓库记过多次「一条会因为别人干活而随机变红的断言，比没有断言更糟」。
// 我第一版就造了 27 个假红 —— 目录里 `GND: ["3","6"]` 是数组，我没展平，
// 于是所有用数字引脚号的设计都被判「引脚不存在」。这道闸门第 ② 条就是防我复发。
//
// 退出码：0 通过 / 1 发现了失败 / 2 环境问题。
// `--selftest-red`：取反「坏设计必须被拒」，期望观察到红。

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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

const LINT = join(ROOT, 'scripts', 'design-lint.js')

/** 跑 lint，返回 { code, out }。永不抛（崩了也归到 code=2）。 */
function runLint(file, extra = []) {
  try {
    const out = execFileSync(process.execPath, [LINT, file, ...extra], { cwd: ROOT, encoding: 'utf8', timeout: 60000 })
    return { code: 0, out: String(out) }
  } catch (e) {
    const out = String((e && e.stdout) || '') + String((e && e.stderr) || '')
    return { code: (e && e.status) == null ? 2 : e.status, out }
  }
}

console.log('\n=== 构建前 lint 闸门 ===\n')

const tmp = mkdtempSync(join(tmpdir(), 'dlint-'))
const write = (name, obj) => {
  const p = join(tmp, name)
  writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8')
  return p
}
const base = { name: 't', boardWidthMil: 1000, boardHeightMil: 800 }

try {
  // ── ① 六类结构错误逐类必须被拒 ─────────────────────────────────
  // 每类断言「退 1」+「理由里点名该类」
  const CASES = [
    {
      label: '位号重复',
      design: { ...base, components: [{ des: 'R1', lcsc: 'C11702' }, { des: 'R1', lcsc: 'C11702' }], connections: [['R1', '1', 'A'], ['R1', '2', 'B']] },
      expect: /位号重复/,
    },
    {
      label: '引脚名不存在',
      design: { ...base, components: [{ des: 'R1', lcsc: 'C11702' }], connections: [['R1', '9', 'A'], ['R1', '2', 'B']] },
      expect: /引脚「9」不存在/,
    },
    {
      label: '网络只连一个引脚（半截网络）',
      design: { ...base, components: [{ des: 'R1', lcsc: 'C11702' }], connections: [['R1', '1', 'ONLY'], ['R1', '2', 'GND']] },
      expect: /只连了 1 个引脚/,
    },
    {
      label: '引用不存在的位号',
      design: { ...base, components: [{ des: 'R1', lcsc: 'C11702' }], connections: [['R1', '1', 'A'], ['R9', '2', 'A']] },
      expect: /不存在的位号 R9/,
    },
    {
      label: '--free 起点（_incomplete）',
      design: { ...base, components: [], connections: [], _incomplete: true, _todo: ['补主器件'] },
      expect: /起点（_incomplete: true）/,
    },
    {
      label: 'components 为空',
      design: { ...base, components: [], connections: [] },
      expect: /components 为空/,
    },
  ]

  for (const c of CASES) {
    const p = write('c-' + Math.random().toString(36).slice(2) + '.json', c.design)
    const r = runLint(p)
    // ★ 这条在 --selftest-red 下被故意取反
    const rejected = r.code === 1
    check(`★ 拒绝：${c.label}`, SELFTEST_RED ? !rejected : rejected, `exit=${r.code}（期望 1）`)
    if (rejected) {
      check(`  └ 且理由点名了这一类（不是被别的判据顺手拦下）`, c.expect.test(r.out),
        `输出里没有该指纹：${r.out.slice(0, 120)}`)
    }
  }

  // ── ② 真实设计不许被误伤 ───────────────────────────────────────
  // 这是本道闸门最重要的一条：假红会让「构建前校验」变成噪音。
  {
    const files = readdirSync(join(ROOT, 'designs'))
      .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
      .map((f) => join(ROOT, 'designs', f))
    check('designs/ 下有真实设计可查（否则这条断言对谁都没检查）', files.length > 10, `只有 ${files.length} 个`)

    const red = []
    for (const f of files) {
      const r = runLint(f)
      if (r.code !== 0) red.push(`${f.split(/[\\/]/).pop()}(exit=${r.code})`)
    }
    /*
     * 允许极少数历史设计带已知缺陷，但**必须为 0 或全在显式白名单里**。
     * 不写「允许少量」这种含糊判据 —— 那是让假红慢慢长回来的入口。
     */
    check('★ 真实设计全部通过 lint（假红会让构建前校验变成噪音，最后没人看）',
      red.length === 0,
      `${red.length}/${files.length} 个真实设计被判红：${red.slice(0, 6).join('、')}`)
  }

  // ── ③ 三态：读不到文件必须是 2，不是 1 ─────────────────────────
  {
    const missing = join(tmp, 'does-not-exist.json')
    const r = runLint(missing)
    check('★ 设计文件不存在 ⇒ 退 2（没量成），不是退 1（发现问题）',
      r.code === 2, `exit=${r.code}`)

    const broken = join(tmp, 'broken.json')
    writeFileSync(broken, '{ not json', 'utf8')
    const r2 = runLint(broken)
    check('★ 文件不是合法 JSON ⇒ 退 2（没量成，不是设计的错）', r2.code === 2, `exit=${r2.code}`)
  }

  // ── ④ 未验证项：不许「默默通过」，也不许「一律拒绝」────────────
  {
    const p = write('unknown.json', {
      ...base,
      components: [{ des: 'U1', lcsc: 'C_NOT_A_REAL_PART_9999' }],
      connections: [['U1', '1', 'A'], ['U1', '2', 'A']],
    })
    const r = runLint(p)
    check('★ 引脚表未知的料号默认挡住构建（exit 1）', r.code === 1, `exit=${r.code}`)
    check('   └ 且标成 [UNVERIFIED] 并点名料号（不是笼统的「有错」）',
      /\[UNVERIFIED\]/.test(r.out) && r.out.includes('C_NOT_A_REAL_PART_9999'),
      r.out.slice(0, 160))
    const r2 = runLint(p, ['--allow-unverified'])
    check('★ --allow-unverified 可放行（用户有权强行构建），但仍打印警告',
      r2.code === 0 && /UNVERIFIED/.test(r2.out),
      `exit=${r2.code}`)
  }

  // ── ⑤ build 真的会在 spawn 前拦住 ──────────────────────────────
  // 上面测的是 lint 本身；这一条测接线有没有断。
  {
    const p = write('for-build.json', { ...base, components: [], connections: [] })
    const t0 = Date.now()
    let code = 0
    let out = ''
    try {
      out = execFileSync(process.execPath, [join(ROOT, 'cli', 'pcb.mjs'), 'build', p],
        { cwd: ROOT, encoding: 'utf8', timeout: 60000 })
    } catch (e) {
      out = String((e && e.stdout) || '') + String((e && e.stderr) || '')
      code = (e && e.status) == null ? 2 : e.status
    }
    const dur = Date.now() - t0
    check('★ build 拿坏设计 ⇒ 退 2（没开工，不是「跑失败了」）', code === 2, `exit=${code}`)
    /*
     * 耗时断言：一次真构建最短也要 90 秒量级。如果 10 秒内返回，说明根本没 spawn。
     * 这条比「看 runDir 是否为空」更硬 —— runDir 是自述，耗时是行为。
     */
    check('★ 且真的没有拉起流水线（耗时 < 10s；真构建最短 90s 量级）', dur < 10000, `${dur}ms`)
    check('   └ 并且说清了「省下 2–20 分钟」而不是含糊报错', /lint/.test(out), out.slice(0, 120))
  }
} finally {
  try { rmSync(tmp, { recursive: true, force: true }) } catch { }
}

console.log('')
if (SELFTEST_RED) {
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红（拦阻判据确实会红，不是恒真）`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 判据被取反后仍然是绿的 —— 这个闸门在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 构建前校验可能形同虚设`)
  process.exit(1)
}
console.log('构建前 lint 闸门：六类结构错误逐类被拒 / 真实设计不被误伤 / 读不到退 2 / build 真在 spawn 前拦住')
process.exit(0)
