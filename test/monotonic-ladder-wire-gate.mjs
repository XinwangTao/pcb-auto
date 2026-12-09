#!/usr/bin/env node
// monotonic-ladder-wire-gate.mjs —— 证明 `run-all.ps1` **真的会调用**择优棘轮。
//
// ── 这道闸门守的是什么 ────────────────────────────────────────────
//
// 一个模块写得再好，只要没人调用，它就只是一份文档。更隐蔽的坏法是「调用了，
// 但结果没人用」（日志里多一行、决定还是按老规矩做）—— 静态看有调用点，
// 行为上完全是旧的。所以这里钉三件事：
//
//   ① **静态**：`run-all.ps1` 的择优位置（`$fill = $v.outlineFillRatio` 之后、
//      「小板不值当」之前）确实调了 `core/monotonic-ladder.mjs --pick --ledger`，
//      而且用的是 `& $nodeVerify`（不是硬编码 node，也不是另一个作用域里看不见的变量）；
//      调用结果 `bestIndex` 被**消费**（映射回 $ladderSnapshots 并写 $best*）。
//      锚点用字符串定位，**不写行号** —— 行号会漂，锚点不会。
//   ② **动态**：造合成 ledger 真跑一遍 CLI，断言输出 `{bestIndex,...}` 与退出码契约
//      （0 = 算出来了 / 2 = 输入非法；1 在本仓库留给「结论是否」，这里绝不能用）。
//      这条同时钉住「CLI 没有被 junction 路径 etc. 静默干成 no-op」——
//      实测踩过一次：exit 0 但不输出，静态断言完全看不出来。
//   ③ **降级**：模块调用失败必须有明确分支退回**旧的面积比较 + Yellow 警告**，
//      且不得 fail-open 成通过（不碰 $finalOk、$best* 只在拿到有效结果时写）。
//
// 退出码：0 通过 / 1 契约被破坏 / 2 环境问题（读不到 run-all.ps1 或模块）。

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const RUNALL = join(ROOT, 'run-all.ps1')
const MODULE = join(ROOT, 'core', 'monotonic-ladder.mjs')

let fails = 0
const ok = (n) => console.log(`  ok   ${n}`)
const bad = (n, d) => { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++ }
const check = (n, cond, d) => {
  if (typeof cond === 'function') { bad(n, '传进来的是回调（函数对象恒真）—— 断言会永远通过'); return }
  return cond ? ok(n) : bad(n, d)
}

if (!existsSync(RUNALL)) { console.error(`  环境问题：找不到 ${RUNALL}`); process.exit(2) }
if (!existsSync(MODULE)) { console.error(`  环境问题：找不到 ${MODULE}`); process.exit(2) }

let src
try { src = readFileSync(RUNALL, 'utf8') } catch (e) {
  console.error(`  环境问题：读不到 run-all.ps1（${(e && e.message) || e}）`)
  process.exit(2)
}

console.log('\n=== 择优棘轮接线闸门 ===\n')

// ── ① 静态：调用点存在、形态正确、位置在「候选方案择优」附近 ─────────
const ANCHOR_FILL = '$fill = $v.outlineFillRatio'
const ANCHOR_NEXT = '# 小板不值当'
const CALL_PATTERN = "& $nodeVerify (Join-Path $Root 'core\\monotonic-ladder.mjs') --pick --ledger"
const iFill = src.indexOf(ANCHOR_FILL)
// 用**完整调用串**定位调用点：文件里还有几处注释提到模块名，用文件名定位会锚到注释上
const iCall = src.indexOf(CALL_PATTERN)
const iName = src.indexOf('monotonic-ladder.mjs')
const iNext = src.indexOf(ANCHOR_NEXT, iFill < 0 ? 0 : iFill)

check('定位锚点：择优段存在（$fill = $v.outlineFillRatio → 「小板不值当」之间）',
  iFill >= 0 && iNext > iFill, `iFill=${iFill} iNext=${iNext}`)
check('★ run-all.ps1 里存在对 core/monotonic-ladder.mjs 的调用点', iName >= 0, '找不到模块名 —— 接线被删了？')
check('★ 调用点位于「候选方案择优」段内（不是文件别处的注释）',
  iCall > iFill && (iNext < 0 || iCall < iNext), `iCall=${iCall} 区间=(${iFill}, ${iNext})`)
check(`★ 调用形态是 ${CALL_PATTERN} 的等价串（用 $nodeVerify，不硬编码 node）`,
  iCall >= 0, '调用形态不对 —— 换变量/换写法会让本闸门失效，请同步更新锚点')
check('★ CLI 两个参数都在调用行上（--pick / --ledger）',
  /--pick\b/.test(src.slice(iCall, iCall + 200)) && /--ledger\b/.test(src.slice(iCall, iCall + 200)),
  '调用行附近找不到 --pick/--ledger')

// 结果必须被消费：bestIndex → $ladderSnapshots[$pickIndex] → $best*
{
  const iUse = src.indexOf('$ladderSnapshots[$pickIndex]')
  const iBest = src.indexOf('$bestRaw = $snap.raw', iUse < 0 ? 0 : iUse)
  check('★ 调用结果被消费（bestIndex → $ladderSnapshots[$pickIndex] → $bestRaw/$bestV）',
    iUse > iCall && iBest > iUse, `iUse=${iUse} iBest=${iBest}`)
  check('   └ 写 $best* 之前有 `$null -ne $pickIndex` 守卫（不会用空结果覆盖历史最优）',
    /\$null -ne \$pickIndex\) \{[\s\S]{0,600}?\$bestRaw = \$snap\.raw/.test(src),
    '没看到守卫 —— 空/越界结果可能直接覆盖 $best*')
}

// 旧的面积判据必须降级成 fallback（还在，但不再是唯一判据）
{
  const OLD = 'if ($null -eq $bestRaw -or $curArea -lt $bestArea)'
  const n = src.split(OLD).length - 1
  const iOld = src.indexOf(OLD)
  check('★ 旧面积判据仍作为降级路径保留（面积美学不立刻消失）', n === 1, `出现 ${n} 次（应恰好 1 次）`)
  check('★ 旧面积判据降到了模块调用之后（不再是唯一判据）', iOld > iCall, `iOld=${iOld} iCall=${iCall}`)
}

// ── ①b 判别力边界：append 在「完全通过」之后 —— 这条决定棘轮现在能看见什么 ──
//
// 这是**如实标注收益**的一条断言，不是风格检查：attempt 只要还追加在
// `if (-not $fabReOk) { ... continue }` 之后，棘轮就只能看见「已经全过的尝试」，
// 而「重试后变差」的反例全是失败尝试。把它前移是正确方向，但必须同时改这里和
// 模块头的「当前接线的判别力边界」一节 —— 让它悄悄变掉，读者就会高估这条接线。
{
  const FAB_GATE = 'if (-not $fabReOk)'
  const APPEND = '$ladderAttempts +='
  const iGate = src.indexOf(FAB_GATE)
  const iAppend = src.indexOf(APPEND, iGate < 0 ? 0 : iGate)
  const between = iGate >= 0 && iAppend > iGate ? src.slice(iGate, iAppend) : ''
  check('★ attempt 追加点在 `if (-not $fabReOk)` 的 `continue` 之后（只有已完全通过的尝试进 ledger）',
    iGate >= 0 && iAppend > iGate && iAppend < iNext && /continue/.test(between),
    `iGate=${iGate} iAppend=${iAppend} iNext=${iNext}`)
  check('   └ 这个「判别力边界」在模块头注释里有记录（前移 append 时要同步改注释与本断言）',
    readFileSync(MODULE, 'utf8').includes('当前接线的判别力边界'),
    '模块头没有这一节 —— 别让读者以为「重试再也不会变差」已经兑现')
}

// ── ② 降级路径：模块失败 ⇒ 旧面积比较 + Yellow 警告，且不 fail-open ──
{
  // 从调用点往后截一段，覆盖「调用 → catch → 降级 → 面积比较」
  const region = src.slice(Math.max(0, iCall - 100), iCall + 3000)
  check('★ 降级分支存在：catch 里打 Yellow 警告并说明退回面积比较',
    /catch\s*\{[\s\S]{0,400}?择优模块不可用[\s\S]{0,200}?'Yellow'/.test(region),
    '没看到 catch → 「择优模块不可用」→ Yellow')
  check('★ 降级后确实退回旧的面积比较（catch 之后 1500 字符内出现 $curArea -lt $bestArea）',
    /catch\s*\{[\s\S]{0,1500}?\$curArea -lt \$bestArea/.test(region),
    'catch 之后看不到面积比较 —— 降级路径可能直接跳过择优')
  check('★ 降级不会 fail-open 成通过（该段不碰 $finalOk）', !region.includes('$finalOk'),
    '降级段出现了 $finalOk —— 择优失败不许影响「通过/不通过」的判定')
  check('   └ 越界/非法 bestIndex 会被置空后再落回面积比较',
    /\$pickIndex = \$null/.test(region), '没看到把无效 bestIndex 置空的分支')
  check('★ 未验证声明在注释里（本接线未经真实 EDA 构建验证）',
    src.includes('本接线未经真实 EDA 构建验证'), '缺少这句声明 —— 审阅者会误以为它跑过真构建')
}

// ── ③ 动态：真跑 CLI，断言输出与退出码契约 ─────────────────────────
const TMP = mkdtempSync(join(tmpdir(), 'pcb-ladder-wire-'))
const NODE = process.execPath
const runCli = (ledgerPath) => spawnSync(NODE, [MODULE, '--pick', '--ledger', ledgerPath], {
  encoding: 'utf8',
  timeout: 30000,
  windowsHide: true,
})
const writeLedger = (name, obj) => {
  const p = join(TMP, name)
  writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8')
  return p
}

try {
  // 3a. 正常账本：第二次尝试 DRC 更少但板更大 ⇒ 棘轮必须选第二次（面积不是第一判据）
  {
    const ledger = writeLedger('ok.json', {
      attempts: [
        { shorts: null, unrouted: 1, drcLeaves: 2, vias: null, areaMil2: 800000 },
        { shorts: null, unrouted: 0, drcLeaves: 1, vias: null, areaMil2: 1250000 },
      ],
    })
    const r = runCli(ledger)
    check('★ 动态：CLI 在合法账本上退 0', r.status === 0, `status=${r.status} stderr=${(r.stderr || '').slice(0, 200)}`)
    let out = null
    try { out = JSON.parse(String(r.stdout || '').trim()) } catch { /* 下面断言会红 */ }
    check('★ 动态：stdout 是一行可解析 JSON（不是空输出 —— junction/入口判定错了会是空的）',
      out !== null, `stdout=${JSON.stringify(String(r.stdout || '').slice(0, 200))}`)
    check('★ 动态：bestIndex 选的是 DRC 更好的第 2 次（质量优先于面积）',
      out && out.bestIndex === 1, `bestIndex=${out && out.bestIndex}`)
    check('动态：输出含 {bestIndex, bestScore, earlyStop, decisions} 四个键',
      out && ['bestIndex', 'bestScore', 'earlyStop', 'decisions'].every((k) => Object.prototype.hasOwnProperty.call(out, k)),
      out ? Object.keys(out).join(',') : '无输出')
    check('动态：stdout 只有一行（调用方按单行 JSON 解析）',
      String(r.stdout || '').trim().split('\n').length === 1, JSON.stringify(String(r.stdout || '').slice(0, 120)))
  }

  // 3b. PowerShell 单元素数组会退化成对象：模块入口必须收编该形状
  {
    const ledger = writeLedger('single.json', {
      attempts: { shorts: 0, unrouted: 0, drcLeaves: 0, vias: null, areaMil2: 100 },
    })
    const r = runCli(ledger)
    let out = null
    try { out = JSON.parse(String(r.stdout || '').trim()) } catch { }
    check('动态：单元素数组退化成对象时也能算（PowerShell ConvertTo-Json 的真实退化）',
      r.status === 0 && out && out.bestIndex === 0 && out.earlyStop === true,
      `status=${r.status} out=${JSON.stringify(out)}`)
  }

  // 3c. 非法输入一律退 2（不是 1 —— 1 在这仓库里是「结论是否」，这个模块不下结论）
  {
    const cases = [
      ['负数是非法值', { attempts: [{ drcLeaves: -1 }] }],
      ['小数是非法值', { attempts: [{ drcLeaves: 1.5 }] }],
      ['attempts 不是数组', { attempts: 'nope' }],
      ['坏 JSON', '{ not json'],
    ]
    let wrong = null
    for (const [name, payload] of cases) {
      const r = runCli(writeLedger(`bad-${fails}-${name}.json`, payload))
      if (r.status !== 2) { wrong = `${name}: status=${r.status}（应为 2）`; break }
    }
    check('★ 动态：非法账本一律退 2（4 种形状）', wrong === null, wrong || '')

    const missing = runCli(join(TMP, 'does-not-exist.json'))
    check('★ 动态：读不到 ledger 退 2（不是 0、也不是 1）', missing.status === 2, `status=${missing.status}`)
    check('动态：非法输入时 stdout 为空（不输出半截结论）',
      String(missing.stdout || '').trim() === '', JSON.stringify(String(missing.stdout || '').slice(0, 120)))
  }
} finally {
  try { rmSync(TMP, { recursive: true, force: true }) } catch { }
}

// ── ④ 可选：PowerShell 语法门（有 pwsh 才跑；没有不算契约失败）──────
{
  const candidates = [
    join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
    'pwsh.exe',
  ]
  let pwsh = null
  for (const c of candidates) {
    const r = spawnSync(c, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8', timeout: 20000 })
    if (r.status === 0) { pwsh = c; break }
  }
  if (!pwsh) {
    console.log('  note 找不到 pwsh，跳过 run-all.ps1 语法门（不是契约失败）')
  } else {
    /*
     * 语法门用**临时 .ps1 文件**跑，不用 `-Command` 拼字符串：
     * `-Command "... [ref]$e ..."` 里 `$e` 在被 `[ref]` 取地址时还没定义，
     * pwsh 会报「[ref] 不能应用于不存在的变量」—— 那是闸门自己在报错，不是文件有错。
     * 这次踩过，所以先显式初始化 $t/$e。
     */
    const ps1 = join(tmpdir(), `pcb-ladder-parse-${process.pid}-${Date.now()}.ps1`)
    const script = [
      '$t = $null',
      '$e = $null',
      `[void][System.Management.Automation.Language.Parser]::ParseFile('${RUNALL.replace(/'/g, "''")}', [ref]$t, [ref]$e)`,
      'if ($e -and $e.Count -gt 0) { $e | Out-String; exit 1 }',
      'exit 0',
      '',
    ].join('\n')
    try {
      writeFileSync(ps1, script, 'utf8')
      const r = spawnSync(pwsh, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], {
        encoding: 'utf8', timeout: 90000, windowsHide: true,
      })
      check('★ PowerShell 解析 run-all.ps1 零错误（接线不能把 136KB 的文件写坏）',
        r.status === 0, `status=${r.status} out=${((r.stdout || '') + (r.stderr || '')).slice(0, 300)}`)
    } finally {
      try { rmSync(ps1, { force: true }) } catch { }
    }
  }
}

console.log(`\n结果：${fails === 0 ? 'PASS' : 'FAIL'}（${fails} 条断言不成立）`)
process.exit(fails === 0 ? 0 : 1)
