#!/usr/bin/env node
// census-snapshot-gate.mjs —— 证明「一次普查不会覆盖已经发布的证据快照」。
//
// ── 这道闸门要防的具体事故 ────────────────────────────────────────
//
// `out/_probe/fab-census.json` 是**入库文件**：它是随仓库发布的冻结测量，
// 也是 `docs/MEASUREMENTS.md` / `README.md` 等 8 个入口的唯一数字真源。
//
// 而 `fab-census.py` 原先把输出路径写死成这个文件 —— 于是**每一次普查都覆盖它**。
// 实测（2026-12-07 夜，同一份未改动的文档，28 分钟内四个相反结论）：
//
//   21:07  快照 237 目录          → numbers-consistency PASS
//   21:16  某轮普查覆盖成 243      → FAIL 9 / 16
//   21:41  手工还原回 237          → PASS
//   23:1x  又被覆盖成 253          → 再次 FAIL
//
// 闸门正在拿「新的一次测量」去比「旧文档里记的测量」，而文档一个字都没改。
// **这不是「文档有错」，是「锚点被换掉了」。** 这类红最难查：它看起来像内容问题，
// 实际是测量纪律问题 —— 而人会先去改文档，于是把正确的文档改错。
//
// 修法：默认写到 `out/fab-census.last.json`（一次新的测量，不入库、不覆盖证据）；
// 要让新读数成为发布证据，必须显式 `--out <证据路径>`，那是一次**有意的动作**。
//
// 退出码：0 通过 / 1 发现了失败 / 2 环境问题（缺 python / 不能跑普查）

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const SNAPSHOT = join(ROOT, 'out', '_probe', 'fab-census.json')
const NODE = process.execPath
const CENSUS = join(ROOT, 'out', '_probe', 'fab-census.py')

let fails = 0
/*
 * --selftest-red：把「证据快照逐字节未变」这条判据**取反**，期望观察到红。
 * 观察到红 ⇒ 证明这条判据真的在起作用；仍绿 ⇒ 闸门恒真，退 2 报错。
 */
const SELFTEST_RED = process.argv.includes('--selftest-red')
const ok = (n) => console.log(`  ok   ${n}`)
const bad = (n, d) => { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++ }
/*
 * 条件必须是**已求值**的布尔，不能是回调。
 * 理由（实测踩过）：`check(n, () => {...})` 传进来的是函数对象，恒真 ⇒
 * 断言永远通过，而函数体一行都不执行。仓里 smoke.mjs 的 check 接受回调，
 * 这个文件不接受；两种签名混用不报错，只会静默恒绿。
 */
const check = (n, c, d) => {
  if (typeof c === 'function') { bad(n, '传进来的是回调（函数对象恒真）—— 断言会永远通过'); return }
  return c ? ok(n) : bad(n, d)
}
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 12)

console.log('\n=== 普查快照不可被普通测量覆盖 ===\n')

// ── 结构层：脚本必须支持 --out，且默认不是证据路径 ────────────────
if (!existsSync(CENSUS)) {
  console.error('  out/_probe/fab-census.py 不存在 —— 工作树不完整')
  process.exit(2)
}
const py = readFileSync(CENSUS, 'utf8')
check('量具支持 --out 参数（发布是显式动作，不是副作用）', /"--out" in sys\.argv/.test(py),
  '找不到 --out 处理。后果：任何人跑 census 都会覆盖已发布证据')

/*
 * ⚠ 这两条断言**必须锚到赋值语句本身**，不能在整个文件里搜字符串。
 *
 * 事故（反向证明 C1 抓出来的）：第一版写成 `/fab-census\.last\.json/.test(py)`，
 * 而我自己在注释里写了一句「默认写到 `out/fab-census.last.json`」——
 * 于是把代码改回事故原状（默认写证据路径）之后，断言仍然命中**注释**、闸门亮绿灯。
 *
 * 这已经是同一类错误的**第三次**了（前两次：`LastWriteTime` 探针被另一个函数满足、
 * `heartbeat=$now` 探针被 `Set-LockHeartbeat` 满足）。规律很清楚：
 * **一个能被注释或别处同名文本满足的断言，等于没有断言。**
 * 所以这里锚 `out_path = os.path.join(...)` 这个赋值，并要求它**不含** `_probe`。
 */
const defaultAssign = /out_path = os\.path\.join\(ROOT,\s*"out",\s*"([^"]+)"\)/.exec(py)
check('能找到默认输出路径的赋值语句', defaultAssign != null,
  '找不到 `out_path = os.path.join(ROOT, "out", "...")` —— 说明实现结构变了，这道闸门的判据需要重写')
if (defaultAssign) {
  const p = defaultAssign[1]
  check('默认输出**不是**证据路径（默认写 out/fab-census.last.json）', p === 'fab-census.last.json',
    `默认输出是 out/${p}。后果：普查会覆盖 out/_probe/fab-census.json（已发布证据），闸门随即假红`)
  check('默认输出路径里没有 _probe（证据目录）', !String(defaultAssign[0]).includes('_probe'),
    '默认路径指向 _probe 目录 —— 那是证据存放处，不该被普通测量写入')
}
check('重绑定 OUT 用了 global（否则 --out 看起来生效其实没有）',
  /^\s*global OUT\s*$/m.test(py),
  'main() 里重绑模块级 OUT 必须写 `global OUT`；不写的话创建的是局部变量，--out 静默失效')

// ── 行为层：真的跑一次普查，证据快照必须逐字节不变 ────────────────
if (!existsSync(SNAPSHOT)) {
  console.error('  out/_probe/fab-census.json 不存在 —— 这是入库的发布证据，缺它说明克隆不完整')
  process.exit(2)
}
const before = sha(SNAPSHOT)
let censusRan = false
try {
  execFileSync('python', [CENSUS, '--quiet'], { cwd: ROOT, encoding: 'utf8', timeout: 600000, stdio: ['ignore', 'pipe', 'pipe'] })
  censusRan = true
} catch (e) {
  if (e && (e.code === 'ENOENT' || /not recognized|不是内部或外部命令/.test(String(e.message || '')))) {
    console.log('  ENVSKIP 找不到 python —— 普查需要 Python 3，本机没装就量不了这一层')
    process.exit(2)
  }
  // 普查本身非零退出不算这道闸门的失败：它可能因为 out/ 为空而只是没测到东西。
  // 但这道闸门要验的是「有没有覆盖证据」，所以照样检查哈希。
  censusRan = true
}
const after = sha(SNAPSHOT)
check('★ 跑完一次普查，入库证据快照**逐字节未变**', SELFTEST_RED ? !(before === after) : (before === after),
  `${before} → ${after}。后果：闸门会拿新测量去比旧文档，报出一堆看起来像内容错误的假红`)

// ── last.json 必须被 gitignore（它是产物，不是证据）────────────────
const gi = readFileSync(join(ROOT, '.gitignore'), 'utf8')
check('一次测量结果 out/fab-census.last.json 被 gitignore', /fab-census\.last\.json/.test(gi),
  '.gitignore 里没有它 —— 一次测量会混进提交，和发布证据混在一起')

// ── 显式 --out 必须真的写到指定位置（否则发布路径是坏的）──────────
const probeOut = join(ROOT, 'out', '_probe', '_gate-publish-probe.json')
try {
  execFileSync('python', [CENSUS, '--quiet', '--out', 'out/_probe/_gate-publish-probe.json'],
    { cwd: ROOT, encoding: 'utf8', timeout: 600000, stdio: ['ignore', 'pipe', 'pipe'] })
} catch { /* 非零不阻断：下面只看文件有没有写出来 */ }
let wroteProbe = false
try {
  wroteProbe = existsSync(probeOut) && statSync(probeOut).size > 1000
} catch { wroteProbe = false }
check('★ 显式 --out 真的写到指定路径（发布通道可用）', wroteProbe,
  `${probeOut} 没写出来 —— --out 参数是坏的，发布动作会是空操作`)
check('★ 且那次显式写也没有动证据快照', sha(SNAPSHOT) === before, '证据快照在一次 --out 之后又变了')

if (existsSync(probeOut)) { try { unlinkSync(probeOut) } catch { /* 尽力清理 */ } }

// ── 读方断言：census op 必须把「一次新测量」认成新测量 ─────────────────
/*
 * 这一层守的是**读方**，不是量具。
 *
 * 实测事故（2026-12-08T01:48）：量具的默认落点改成 out/fab-census.last.json 之后，
 * core/ops.mjs 还盯着 out/_probe/fab-census.json 的 mtime 判 `refreshed`，
 * 于是它**永远**报 source:"snapshot" + 「量具没有写出新报告」。
 * 量具没错，读方在指控它 —— 而读日志的人会去查量具。
 *
 * 原有断言只守「别覆盖证据」，所以完全没发现这件事。两件事必须分开守。
 */
{
  const { execFileSync } = await import('node:child_process')
  const evidenceBefore = readFileSync(SNAPSHOT)
  let res = null
  let err = ''
  try {
    // 走真实 CLI（不是直接调量具）：要守的正是「ops.mjs 怎么读」这一段。
    const out = execFileSync(NODE, [join(ROOT, 'cli', 'pcb.mjs'), 'census', '--settle', '180'], {
      cwd: ROOT, encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024,
    })
    const line = out.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop()
    res = JSON.parse(line)
  } catch (e) {
    err = String(e && (e.stdout || e.message || e))
  }
  if (!res) {
    // 跑不起来 = 环境问题（2），不是判据没过。但也不能算通过。
    bad('★ census op 能跑起来（这一层要看它的读数）', err.slice(0, 200))
  } else {
    check('★ 量具写出的新测量被认成 live（不是 snapshot）', res.source === 'live',
      `source=${res.source}` + (res.sourceNote ? `；sourceNote=${res.sourceNote}` : '')
      + ' —— 若为 snapshot，说明读方还在盯旧路径，量具被无辜指控')
    check('★ refreshed=true（这次运行确实写出了新测量）', res.refreshed === true,
      'refreshed=' + String(res.refreshed) + ' —— 量具写了但读方没看见')
    /*
     * 三态，别把「没量到」混进「通过」：
     *   dirs > 0    → 真断言 localDirs === dirs
     *   dirs === 0  → SKIP 并点名（**不计入通过**）
     * 若写成 `dirs === 0 || localDirs === dirs`，这条就永远绿 —— 那是把没检写进通过。
     */
    if (res.dirs > 0) {
      /*
       * 守的是「headline 不许拿**别人的**语料冒充本机」，不是「两个数必须一字不差」。
       *
       * 第一版写成 localDirs === dirs，结果在干净窗口里红成
       * localDirs=263 dirs=262 —— 差的那个目录正飞（settle 180s 内的按设计不进样本）。
       * 一条会因为别人干活而随机变红的断言，只会教人忽略它。
       *
       * 正确判据：样本不可能比本机语料还多；没有在飞时两者必须相等。
       */
      check('★ 样本数不超过本机语料（headline 不可能来自别人的机器）', res.dirs <= res.localDirs,
        `localDirs=${res.localDirs} dirs=${res.dirs} —— 样本比本机语料还多，说明读的是别人的数字`)
      if (res.inFlight === 0) {
        check('★ 没有在飞目录时，样本数必须等于本机语料数', res.dirs === res.localDirs,
          `localDirs=${res.localDirs} dirs=${res.dirs} inFlight=0 —— 两者应当相等`)
      } else {
        console.log(`  SKIP ★ 样本数是否等于本机语料数 —— 有 ${res.inFlight} 个目录正飞（settle 窗口内），这条没量成，不算通过`)
      }
    } else {
      console.log('  SKIP ★ headline 是否本机语料 —— 本次样本为 0（dirs=0），这条没量成，不算通过')
    }
    check('★ 而证据快照仍然逐字节未变（测量 ≠ 证据）',
      readFileSync(SNAPSHOT).equals(evidenceBefore),
      '跑一次 census 改动了入库证据 —— 测量与证据又混在一起了')
  }
}

// ── 发布戳记：证据必须能自证「这份内容就是当初发布的那份」────────────
/*
 * 只防「被普查覆盖」还不够：还要能证明**现在读到的内容**就是当初发布的内容。
 * 否则一次手工编辑（改个数字、删几行）留下的证据看起来仍然「有效」——
 * 而它已经没有出处了。
 *
 * 判据是**可重算**的：measurement_id = 测量内容的哈希（不含两个戳记字段），
 * 任何人拿到快照都能自己重算核对，不必信任发布者。
 */
{
  const { verifyPublished, measurementId } = await import('../core/census-publish.mjs')
  const v = verifyPublished({ root: ROOT })
  check('★ 入库证据含戳记且 measurement_id 可重算核对', v.ok === true, v.reason)
  check('★ 证据里的样本数与 all.n 一致', v.ok && Number.isFinite(v.n) && v.n > 0, `n=${v.n}`)

  // 反向：内容被改一个字，id 必须对不上（证明 id 真的绑在内容上，不是摆设）
  const raw = JSON.parse(readFileSync(SNAPSHOT, 'utf8'))
  const tampered = JSON.parse(JSON.stringify(raw))
  if (tampered.all && typeof tampered.all.n === 'number') tampered.all.n = tampered.all.n + 1
  const idOfTampered = measurementId(tampered)
  check('★ 改一个数字之后 id 会变（证明 id 绑在内容上）', idOfTampered !== raw.measurement_id,
    `改 n 之后仍算出同一个 id ${idOfTampered} —— 这个戳记没绑在内容上，等于没盖`)
}

console.log('')
if (!censusRan) console.log('  注：普查没有真的跑起来，行为层结论仅供参考')
if (SELFTEST_RED) {
  // 反向自证：判据被取反后**必须**红。红 ⇒ 证明它真的在起作用。
  if (fails > 0) {
    console.log(`SELFTEST-RED=PASS 观察到 ${fails} 条红（判据确实会红，不是恒真）`)
    process.exit(0)
  }
  console.error('SELFTEST-RED=FAIL 判据被取反后仍然是绿的 —— 这个闸门在空转')
  process.exit(2)
}
if (fails) {
  console.error(`✗ ${fails} 项不符 —— 普查仍可能覆盖已发布的证据快照`)
  process.exit(1)
}
console.log('普查快照闸门：结构 / 行为 / 发布通道 三层通过（证据快照在普查后逐字节不变）')
process.exit(0)
