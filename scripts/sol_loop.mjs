#!/usr/bin/env node
// sol_loop.mjs — 让 GPT-6.1 Sol 参与「优化 / 对抗性审查」迭代的调用器。
//
// 用途：把一份 prompt（通常是 docs/review/prompts/round-N-<role>.md）发给 GPT-6.1 Sol，
// 把回复原样落成 docs/review/round-N-<role>.md（带模型、时间、用量头）。脚本不碰 git：
// 采纳哪些建议、怎么改代码、什么时候提交推送，由 Lead 决定并手工执行。
//
// 用法：
//   node scripts/sol_loop.mjs --round 1 --role optimize --prompt-file docs/review/prompts/round-1-optimize.md \
//        --out docs/review/round-1-optimize.md [--wait-until-reset] [--allow-fallback] [--dry-run]
//
// 通道：
//   · 主通道：Jarvis Responses API（jarvisai.to/v1/responses，模型 gpt-6.1-sol，流式必需）。
//     token 取环境变量 JARVIS_TOKEN；没有时只读解析 ~/.dsh/profiles/desktop/cordis.patch.yml 的 jarvis 段（不打印）。
//     当日配额用完时服务端回 403 {"error":{"code":"sol_daily_limit"}}：不带 --wait-until-reset 退出码 75；
//     带了就睡到下一个北京时间 00:00 再重试（最多 3 次）。
//   · 降级通道：仅当显式 --allow-fallback 且主通道配额耗尽时，改走本机 CC Switch（127.0.0.1:15721，
//     model ccs-quanthatch/gpt-6-sol，Anthropic messages 协议）。回复头会写明 fallback，绝不静默替换模型。
//
// 退出码：0 成功；2 参数/输入问题；75 配额未重置（未带 --wait-until-reset）；1 其它失败。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const CFG_PATH = join(ROOT, 'config', 'sol_loop.json')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const k = a.slice(2)
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) { out[k] = next; i++ } else { out[k] = true }
  }
  return out
}
const args = parseArgs(process.argv.slice(2))
const round = String(args.round || '').trim()
const role = String(args.role || '').trim()
if (!round || !role) { console.error('用法：node scripts/sol_loop.mjs --round N --role optimize|review --prompt-file <md> --out <md>'); process.exit(2) }

const cfg = existsSync(CFG_PATH) ? JSON.parse(readFileSync(CFG_PATH, 'utf8')) : {}
const model = String(args.model || cfg.model || 'gpt-6.1-sol')
const base = String(args.base || cfg.apiBase || 'https://jarvisai.to/v1').replace(/\/$/, '')
const promptFile = args['prompt-file'] ? resolve(String(args['prompt-file'])) : null
const prompt = args.prompt ? String(args.prompt) : (promptFile ? readFileSync(promptFile, 'utf8') : '')
if (!prompt.trim()) { console.error('缺 --prompt-file 或 --prompt'); process.exit(2) }
const outPath = resolve(String(args.out || join(ROOT, 'docs', 'review', `round-${round}-${role}.md`)))

function jarvisToken() {
  if (process.env.JARVIS_TOKEN) return process.env.JARVIS_TOKEN
  const p = process.env.DSH_PROFILE_YML || join(homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml')
  try {
    const y = readFileSync(p, 'utf8')
    const m = y.match(/jarvis:\s*\n[\s\S]*?Authorization:\s*"Bearer\s*\n?\s*(sk-[A-Za-z0-9]+)"/)
    return m ? m[1] : ''
  } catch { return '' }
}

function msUntilBeijingMidnight(now = Date.now()) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
  const parts = Object.fromEntries(fmt.formatToParts(new Date(now)).map(p => [p.type, p.value]))
  const y = Number(parts.year), m = Number(parts.month), d = Number(parts.day)
  // 北京时间的次日 00:00 = UTC 的前一日 16:00（上海无夏令时）
  const next = Date.UTC(y, m - 1, d + 1) - 8 * 3600 * 1000
  return Math.max(1000, next - now + 5000)
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function callJarvis(text) {
  const token = jarvisToken()
  if (!token) return { ok: false, fatal: 'no_token', message: '没有 JARVIS_TOKEN，也读不到 DSH profile 里的 jarvis token' }
  const res = await fetch(base + '/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-openai-actor-authorization': 'local-image-extension' },
    body: JSON.stringify({ model, stream: true, input: [{ role: 'user', content: [{ type: 'input_text', text }] }], max_output_tokens: Number(cfg.maxOutputTokens || 32000) }),
  })
  if (!res.ok) {
    let body = ''
    try { body = await res.text() } catch { /* ignore */ }
    let code = ''
    try { code = JSON.parse(body).error?.code || '' } catch { /* ignore */ }
    if (res.status === 403 && /sol_daily_limit|daily_limit|quota/i.test(code + body)) return { ok: false, quota: true, fatal: 'quota', message: body.slice(0, 400) }
    return { ok: false, fatal: `http_${res.status}`, message: body.slice(0, 600) }
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = '', out = '', usage = null, modelUsed = model
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data || data === '[DONE]') continue
      let ev; try { ev = JSON.parse(data) } catch { continue }
      if (ev.type === 'response.output_text.delta') out += ev.delta || ''
      else if (ev.type === 'response.completed') { usage = ev.response?.usage || null; modelUsed = ev.response?.model || modelUsed }
      else if (ev.type === 'response.failed') return { ok: false, fatal: 'response_failed', message: JSON.stringify(ev.response?.error || ev).slice(0, 600) }
    }
  }
  if (!out.trim()) return { ok: false, fatal: 'empty_response', message: '流结束但没有文本' }
  return { ok: true, text: out, usage, modelUsed, channel: 'jarvis-responses' }
}

async function callFallback(text) {
  const url = String(cfg.fallback?.url || 'http://127.0.0.1:15721/v1/messages')
  const fm = String(cfg.fallback?.model || 'ccs-quanthatch/gpt-6-sol')
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'ccswitch-local', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: fm, max_tokens: Number(cfg.maxOutputTokens || 32000), messages: [{ role: 'user', content: text }] }),
  })
  const body = await res.text()
  if (!res.ok) return { ok: false, fatal: `fallback_http_${res.status}`, message: body.slice(0, 600) }
  let j; try { j = JSON.parse(body) } catch { return { ok: false, fatal: 'fallback_parse', message: body.slice(0, 300) } }
  const txt = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('')
  if (!txt.trim()) return { ok: false, fatal: 'fallback_empty', message: JSON.stringify(j).slice(0, 300) }
  return { ok: true, text: txt, usage: j.usage || null, modelUsed: j.model || fm, channel: 'ccswitch-fallback' }
}

if (args['dry-run']) {
  console.log(JSON.stringify({ ok: true, dryRun: true, model, base, promptChars: prompt.length, out: outPath, waitUntilReset: !!args['wait-until-reset'], allowFallback: !!args['allow-fallback'] }, null, 2))
  process.exit(0)
}

let result = null
const attempts = args['wait-until-reset'] ? 3 : 1
for (let attempt = 1; attempt <= attempts; attempt++) {
  result = await callJarvis(prompt)
  if (result.ok) break
  if (result.quota && args['wait-until-reset'] && attempt < attempts) {
    const ms = msUntilBeijingMidnight()
    console.error(`[sol_loop] gpt-6.1-sol 今日配额已用完；等待 ${(ms / 60000).toFixed(1)} 分钟后（北京时间 00:00 重置）重试 ${attempt}/${attempts - 1}`)
    await sleep(ms)
    continue
  }
  break
}
if (!result.ok && result.quota && args['allow-fallback']) {
  console.error('[sol_loop] 主通道配额耗尽，按 --allow-fallback 降级到 CC Switch gpt-6-sol（非 6.1，回复会留痕）')
  result = await callFallback(prompt)
  if (result.ok) result.fallback = true
}
if (!result.ok) {
  console.error(`[sol_loop] 失败：${result.fatal || 'unknown'} ${result.message || ''}`)
  // 不用 process.exit：Windows 上 fetch 之后立刻 process.exit 会触发 libuv 断言（0xC0000409）
  process.exitCode = result.quota ? 75 : 1
} else {

const now = new Date()
const header = [
  `# Round ${round} · ${role}（${result.modelUsed}）`,
  '',
  `- 时间：${now.toISOString()}（${new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' }).format(now)} 北京时间）`,
  `- 通道：${result.channel}${result.fallback ? '（**降级**：不是 gpt-6.1-sol）' : ''}`,
  `- 模型：${result.modelUsed}`,
  `- 用量：${result.usage ? JSON.stringify(result.usage) : '未返回'}`,
  `- prompt：${promptFile ? promptFile.slice(ROOT.length + 1) : '(inline)'}（${prompt.length} 字符）`,
  '',
  '---',
  '',
  result.text.trim(),
  '',
].join('\n')
mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, header, 'utf8')
console.log(`[sol_loop] OK ${result.modelUsed} via ${result.channel} → ${outPath}（${result.text.length} 字符）`)
}
