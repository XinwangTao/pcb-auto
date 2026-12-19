#!/usr/bin/env node
/**
 * pcb-auto · finish_render 的 Node 侧集成/契约测试（node:test）
 *
 *     node --test test/finish-render.test.mjs
 *
 * 覆盖：
 *   1. `--list-finishes`：退出 0、纯 JSON、六个工艺 id、字段齐全。
 *   2. 一次真实 `--finish enig` 渲染：退出 0、三张 PNG + finish.json 落盘、
 *      finish/seed/renderer/version 字段与 outputs 哈希/尺寸自洽、inputSha256 对齐 design.json 字节。
 *   3. `charm --dry-run --finish hasl --mask-color "#2C4E8A"` 的计划里含 render 阶段（调用 finish_render.py）
 *      且带 `--finish hasl`。集成 worker 尚未落地时这条会红 —— 那是「待集成」，不是渲染器坏了。
 *
 * 运行环境：优先 vendor/anime-pcb-charm/.venv 的 python（内装 numpy/Pillow）；没有就退回 `uv run`。
 * 缺渲染器 / 缺 Python 环境时：打印 ENV MISSING 原因并 exit 2（不是测试失败）。
 * 临时输出：_tmp/finish-tests/node/（只清本文件自己的这个子目录）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const SCRIPT = join(ROOT, 'core', 'render', 'finish_render.py')
const FIXTURE = join(ROOT, 'test', 'fixtures', 'finish', 'design.json')
const VENDOR = join(ROOT, 'vendor', 'anime-pcb-charm')
const TMP = join(ROOT, '_tmp', 'finish-tests', 'node')

const FINISH_IDS = ['enig', 'hasl', 'osp', 'silver', 'tin', 'flat']
const REGISTRY_FIELDS = ['id', 'name', 'nameZh', 'metal', 'f0', 'roughness', 'metalness', 'thickness', 'notes']
const OUTPUT_FILES = { front: 'preview_front.png', back: 'preview_back.png', real: 'preview_real.png' }
const RECEIPT_FIELDS = [
  'finish', 'renderer', 'version', 'seed', 'maskColor', 'ppmm', 'renderPpmm',
  'inputSha256', 'outputs', 'vendorDesignFinish',
]

function envFail(reason) {
  console.error(`ENV MISSING: ${reason}`)
  process.exit(2)
}

const PY_ENV = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }

function probePython(cmd, base, label) {
  const r = spawnSync(cmd, [...base, '-c', 'import numpy, PIL; print(numpy.__version__, PIL.__version__)'], {
    encoding: 'utf8', timeout: 120_000, windowsHide: true, env: PY_ENV,
  })
  if (!r.error && r.status === 0) return { cmd, base, label }
  return null
}

function findPython() {
  const venvDir = join(VENDOR, '.venv')
  const cands = process.platform === 'win32'
    ? [join(venvDir, 'Scripts', 'python.exe')]
    : [join(venvDir, 'bin', 'python'), join(venvDir, 'bin', 'python3')]
  for (const c of cands) {
    if (!existsSync(c)) continue
    const hit = probePython(c, [], c)
    if (hit) return hit
  }
  // 退回 uv run（首次可能同步依赖；--no-sync 失败再试不带 --no-sync 的）
  const uvVer = spawnSync('uv', ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
  if (!uvVer.error && uvVer.status === 0) {
    const label = `uv run python (${String(uvVer.stdout || '').trim()})`
    for (const extra of [['--no-sync'], []]) {
      const base = ['run', ...extra, '--directory', VENDOR, 'python']
      const hit = probePython('uv', base, label)
      if (hit) return hit
    }
  }
  return null
}

if (!existsSync(SCRIPT)) envFail(`渲染器不存在: ${SCRIPT}`)
if (!existsSync(FIXTURE)) envFail(`夹具不存在: ${FIXTURE}`)
const PY = findPython()
if (!PY) {
  envFail('找不到可用的 Python（numpy + Pillow）：缺 vendor/anime-pcb-charm/.venv 且 `uv run` 不可用或未装依赖')
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function parseJsonLoose(text) {
  const t = String(text || '').trim()
  if (!t) throw new Error('empty output')
  try { return JSON.parse(t) } catch { /* try next */ }
  const lines = t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]) } catch { /* try next */ }
  }
  const a = t.indexOf('{'); const b = t.lastIndexOf('}')
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)) } catch { /* fallthrough */ }
  }
  throw new Error('output is not valid JSON: ' + t.slice(0, 200).replace(/\s+/g, ' '))
}

function registryItems(registry) {
  if (Array.isArray(registry)) return registry
  if (registry && typeof registry === 'object') {
    if (Array.isArray(registry.finishes)) return registry.finishes
    return Object.entries(registry)
      .filter(([, v]) => v && typeof v === 'object')
      .map(([k, v]) => ({ id: k, ...v }))
  }
  return []
}

function runRenderer(args, timeout = 300_000) {
  return spawnSync(PY.cmd, [...PY.base, SCRIPT, ...args], {
    cwd: ROOT, encoding: 'utf8', timeout, windowsHide: true, env: PY_ENV, maxBuffer: 16 * 1024 * 1024,
  })
}

function runFinish(finish, outDir, extra = []) {
  mkdirSync(outDir, { recursive: true })
  return runRenderer(['--design', FIXTURE, '--out-dir', outDir, '--finish', finish, '--quiet', ...extra])
}

function tail(s, n = 600) {
  const t = String(s || '').trim()
  return t.length <= n ? t : t.slice(-n)
}

test('--list-finishes 输出纯 JSON，含六个工艺与完整字段', () => {
  const r = runRenderer(['--list-finishes'], 120_000)
  assert.equal(r.status, 0, `exit ${r.status}; stderr=${tail(r.stderr)}`)
  const reg = parseJsonLoose(r.stdout)
  const items = registryItems(reg)
  assert.ok(items.length >= 6, `registry has only ${items.length} items`)
  const ids = items.map((it) => it && it.id)
  for (const id of FINISH_IDS) assert.ok(ids.includes(id), `missing finish id ${id}; got ${JSON.stringify(ids)}`)
  for (const it of items) {
    if (!it || !FINISH_IDS.includes(it.id)) continue
    for (const f of REGISTRY_FIELDS) assert.ok(Object.prototype.hasOwnProperty.call(it, f), `finish ${it.id} missing field ${f}`)
    assert.equal(typeof it.metal, 'boolean', `finish ${it.id}: metal must be boolean`)
    assert.ok(Array.isArray(it.f0) && it.f0.length === 3, `finish ${it.id}: f0 must be a 3-array`)
    for (const v of it.f0) assert.ok(typeof v === 'number' && v >= 0 && v <= 1, `finish ${it.id}: f0 component ${v} out of [0,1]`)
    for (const k of ['roughness', 'metalness']) assert.ok(typeof it[k] === 'number' && it[k] >= 0 && it[k] <= 1, `finish ${it.id}: ${k}=${it[k]} invalid`)
    assert.ok(typeof it.name === 'string' && it.name.length > 0, `finish ${it.id}: empty name`)
    assert.ok(typeof it.nameZh === 'string' && it.nameZh.length > 0, `finish ${it.id}: empty nameZh`)
  }
})

test('enig 渲染：退出 0、三图 + finish.json、字段与哈希自洽', () => {
  rmSync(TMP, { recursive: true, force: true })
  mkdirSync(TMP, { recursive: true })
  const out = join(TMP, 'enig')
  const r = runFinish('enig', out)
  assert.equal(r.status, 0, `exit ${r.status}; stderr=${tail(r.stderr)}`)
  for (const name of [...Object.values(OUTPUT_FILES), 'finish.json']) {
    assert.ok(existsSync(join(out, name)), `missing output ${name}`)
  }
  const rec = JSON.parse(readFileSync(join(out, 'finish.json'), 'utf8'))
  assert.equal(rec.finish, 'enig')
  assert.ok(typeof rec.renderer === 'string' && rec.renderer.trim().length > 0, `renderer invalid: ${JSON.stringify(rec.renderer)}`)
  assert.ok(typeof rec.version === 'string' && rec.version.trim().length > 0, `version invalid: ${JSON.stringify(rec.version)}`)
  assert.match(String(rec.seed), /^[0-9a-fA-F]{16,}$/, `seed not hex: ${JSON.stringify(rec.seed)}`)
  for (const f of RECEIPT_FIELDS) assert.ok(Object.prototype.hasOwnProperty.call(rec, f), `finish.json missing field ${f}`)
  assert.equal(String(rec.maskColor).toLowerCase(), '#2c4e8a')
  assert.equal(Number(rec.ppmm), 14)
  assert.equal(Number(rec.renderPpmm), 28)
  const fixtureSha = sha256(readFileSync(FIXTURE))
  assert.equal(String(rec.inputSha256).toLowerCase(), fixtureSha, 'inputSha256 != sha256(design.json bytes)')
  assert.equal(rec.vendorDesignFinish, 'enig')
  for (const key of ['front', 'back', 'real']) {
    const ent = rec.outputs[key]
    assert.ok(ent && typeof ent === 'object', `outputs.${key} missing`)
    assert.equal(ent.file, OUTPUT_FILES[key])
    const buf = readFileSync(join(out, OUTPUT_FILES[key]))
    assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${ent.file} is not a PNG`)
    assert.equal(String(ent.sha256).toLowerCase(), sha256(buf), `outputs.${key}.sha256 mismatch`)
    assert.equal(Number(ent.width), buf.readUInt32BE(16), `outputs.${key}.width mismatch with PNG IHDR`)
    assert.equal(Number(ent.height), buf.readUInt32BE(20), `outputs.${key}.height mismatch with PNG IHDR`)
  }
  // 尺寸与夹具几何一致：board 40x30 + pad 2mm 每边，14px/mm
  assert.equal(rec.outputs.front.width, 616)
  assert.equal(rec.outputs.front.height, 476)
  assert.equal(rec.outputs.back.width, 616)
  assert.equal(rec.outputs.back.height, 476)
  assert.equal(rec.outputs.real.width, 151)
  // 写一份成功标记，供闸门之外的人工排查引用
  writeFileSync(join(out, '_node_test_ok.txt'), `enig ok @ ${new Date().toISOString()}\n`)
})

test('charm --dry-run --finish hasl --mask-color #2C4E8A 的计划含 render 阶段与 --finish hasl', () => {
  const r = spawnSync(process.execPath, [
    join(ROOT, 'cli', 'pcb.mjs'), 'charm', 'test/fixtures/charm-face.png',
    '--dry-run', '--finish', 'hasl', '--mask-color', '#2C4E8A',
  ], { cwd: ROOT, encoding: 'utf8', timeout: 180_000, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
  assert.ok(!r.error, `failed to spawn cli: ${r.error && r.error.message}`)
  assert.equal(r.status, 0, `dry-run exit ${r.status}; stdout=${tail(r.stdout)}; stderr=${tail(r.stderr)}`)
  const env = parseJsonLoose(r.stdout)
  const plan = env.plan || (env.result && env.result.plan) || (env.data && env.data.plan)
  assert.ok(plan && Array.isArray(plan.commands) && plan.commands.length > 0, `dry-run output has no plan.commands: ${tail(r.stdout, 400)}`)
  const cmds = plan.commands.map(String)
  const renderIdx = cmds.findIndex((c) => c.includes('finish_render.py'))
  assert.ok(renderIdx >= 0, `计划里没有 render 阶段（finish_render.py）:\n${cmds.join('\n')}`)
  const renderCmd = cmds[renderIdx]
  assert.ok(renderCmd.includes('--finish hasl'), `render 命令缺 --finish hasl: ${renderCmd}`)
  assert.ok(/--mask-color\s+#2C4E8A/i.test(renderCmd), `render 命令缺 --mask-color #2C4E8A: ${renderCmd}`)
  assert.ok(renderCmd.includes('--design') && renderCmd.includes('design.json'), `render 命令缺 --design <out>/design.json: ${renderCmd}`)
  const gerberIdx = cmds.findIndex((c) => c.includes('pcb_charm.py') && c.includes('gerber'))
  if (gerberIdx >= 0) assert.ok(renderIdx > gerberIdx, `render 阶段应排在 gerber 之后（gerber=#${gerberIdx}, render=#${renderIdx}）`)
})

// ── v1.3.0：混合工艺示意（mixed/auto）、策略、显式分区、水印 ──────────────────

test('--list-finishes 暴露 schemes(mixed) 与 policies', () => {
  const r = runRenderer(['--list-finishes'], 120_000)
  assert.equal(r.status, 0, `exit ${r.status}; stderr=${tail(r.stderr)}`)
  const reg = parseJsonLoose(r.stdout)
  assert.ok(Array.isArray(reg.schemes) && reg.schemes.includes('mixed') && reg.schemes.includes('auto') && reg.schemes.includes('solid'))
  assert.deepEqual(reg.policies, ['hypothetical', 'jlc-standard'])
  assert.equal(reg.zonePolicy, 'component-adjacency')
  assert.equal(reg.zonePolicyVersion, '2.2.0')
})

test('mixed 渲染：水印/回执口径/zones.json schema 2/派生物清理', () => {
  const out = join(TMP, 'mixed')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const r = runRenderer(['--design', FIXTURE, '--out-dir', out, '--finish', 'enig', '--finish-scheme', 'mixed',
    '--ppmm', '14', '--render-ppmm', '14', '--quiet'])
  assert.equal(r.status, 0, `exit ${r.status}; stderr=${tail(r.stderr)}`)
  const rec = JSON.parse(readFileSync(join(out, 'finish.json'), 'utf8'))
  assert.equal(rec.version, '1.6.0')
  assert.equal(rec.scheme, 'auto')
  assert.equal(rec.policy, 'hypothetical')
  assert.equal(rec.feasibility, 'not_fabricable_jlc_standard')
  assert.equal(rec.previewRepresentation, 'mixed-preview')
  assert.equal(rec.finishPolicyConformance, 'pass')
  assert.equal(rec.manufacturerCapability, 'unverified')
  assert.equal(rec.baseFinish, 'enig')
  assert.equal(rec.effectiveFinish, null)
  assert.ok(rec.finishesUsed.length >= 2)
  assert.ok(rec.annotation.required && rec.annotation.applied)
  for (const k of ['front', 'back', 'real', 'zones']) {
    const ent = rec.outputs[k]
    assert.equal(String(ent.sha256).toLowerCase(), sha256(readFileSync(join(out, ent.file))), `outputs.${k} hash`)
  }
  const zd = JSON.parse(readFileSync(join(out, 'zones.json'), 'utf8'))
  assert.equal(zd.schema, 'finish-zones/2')
  assert.equal(zd.policyVersion, '2.2.0')
  // 同目录再跑 solid：旧分区派生物不许留在那里
  const r2 = runRenderer(['--design', FIXTURE, '--out-dir', out, '--finish', 'hasl', '--ppmm', '14', '--render-ppmm', '14', '--quiet'])
  assert.equal(r2.status, 0, `solid exit ${r2.status}; stderr=${tail(r2.stderr)}`)
  const rec2 = JSON.parse(readFileSync(join(out, 'finish.json'), 'utf8'))
  assert.deepEqual(rec2.finishesUsed, ['hasl'])
  assert.equal(rec2.watermark, null)
  assert.equal(rec2.annotation.required, false)
  for (const n of ['preview_zones.png', 'preview_zones_back.png', 'zones.json']) {
    assert.ok(!existsSync(join(out, n)), `stale ${n} should be removed after solid`)
  }
})

test('CLI：jlc-standard + mixed / flat + zones-file 在参数阶段 BAD_ARGS 退 2', () => {
  const base = [join(ROOT, 'cli', 'pcb.mjs'), 'charm', 'test/fixtures/charm-face.png', '--dry-run']
  const r1 = spawnSync(process.execPath, [...base, '--finish-scheme', 'mixed', '--finish-policy', 'jlc-standard'],
    { cwd: ROOT, encoding: 'utf8', timeout: 120_000, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
  assert.equal(r1.status, 2, `exit ${r1.status}; stdout=${tail(r1.stdout)}`)
  assert.match(r1.stdout + r1.stderr, /BAD_ARGS/)
  const zf = join(TMP, 'node-zones.json')
  mkdirSync(TMP, { recursive: true })
  writeFileSync(zf, JSON.stringify({ zones: [{ finish: 'osp', polygons: [[[0, 0], [10, 0], [10, 10], [0, 10]]] }] }))
  const r2 = spawnSync(process.execPath, [...base, '--finish', 'flat', '--zones-file', zf],
    { cwd: ROOT, encoding: 'utf8', timeout: 120_000, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
  assert.equal(r2.status, 2, `exit ${r2.status}; stdout=${tail(r2.stdout)}`)
  assert.match(r2.stdout + r2.stderr, /BAD_ARGS/)
  const r3 = spawnSync(process.execPath, [...base, '--finish-scheme', 'bogus'],
    { cwd: ROOT, encoding: 'utf8', timeout: 120_000, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
  assert.equal(r3.status, 2)
})

test('charm --dry-run --finish-scheme mixed 的计划把 scheme/policy 传给渲染器', () => {
  const r = spawnSync(process.execPath, [
    join(ROOT, 'cli', 'pcb.mjs'), 'charm', 'test/fixtures/charm-face.png',
    '--dry-run', '--finish', 'enig', '--finish-scheme', 'mixed',
  ], { cwd: ROOT, encoding: 'utf8', timeout: 180_000, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
  assert.equal(r.status, 0, `dry-run exit ${r.status}; stderr=${tail(r.stderr)}`)
  const env = parseJsonLoose(r.stdout)
  const plan = env.plan || (env.result && env.result.plan) || (env.data && env.data.plan)
  const cmds = plan.commands.map(String)
  const renderCmd = cmds.find((c) => c.includes('finish_render.py'))
  assert.ok(renderCmd, '计划里没有 finish_render.py 阶段')
  assert.ok(renderCmd.includes('--finish-scheme mixed'), renderCmd)
  assert.ok(renderCmd.includes('--finish-policy hypothetical'), renderCmd)
})

// ── v1.5.0：charm.collectOutputs 三态校验 + runId；design 前隔离旧平涂三图 ──
import { collectOutputs, readFinishReceipt, isolateUpstreamPreviews, recordUpstreamManifest, restoreUpstreamPreviews, describeRestore } from '../core/charm.mjs'

function collectFixture(out) {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const designBytes = readFileSync(FIXTURE)
  writeFileSync(join(out, 'design.json'), designBytes)
  const designSha = sha256(designBytes)
  const mk = (name, bytes) => { writeFileSync(join(out, name), bytes); return sha256(bytes) }
  const hFront = mk('preview_front.png', Buffer.from('front'))
  const hBack = mk('preview_back.png', Buffer.from('back'))
  const hReal = mk('preview_real.png', Buffer.from('real'))
  const hZones = mk('preview_zones.png', Buffer.from('zones'))
  const hZonesBack = mk('preview_zones_back.png', Buffer.from('zones-back'))
  const hZjson = mk('zones.json', Buffer.from('{"schema":"finish-zones/2"}'))
  const baseOutputs = () => ({
    front: { file: 'preview_front.png', sha256: hFront },
    back: { file: 'preview_back.png', sha256: hBack },
    real: { file: 'preview_real.png', sha256: hReal },
    zones: { file: 'preview_zones.png', sha256: hZones },
    zonesBack: { file: 'preview_zones_back.png', sha256: hZonesBack },
    zonesJson: { file: 'zones.json', sha256: hZjson },
  })
  const writeRec = (outputs, extra = {}) => writeFileSync(join(out, 'finish.json'), JSON.stringify({
    inputSha256: designSha, version: '1.6.0', outputs, runId: 'run-token-123', ...extra,
  }))
  return { out, designSha, hFront, hBack, hReal, hZones, hZonesBack, hZjson, baseOutputs, writeRec }
}

test('collectOutputs：valid 时逐项哈希校验，缺条目/错文件名/坏摘要/哈希不符/runId 不符都拒收', () => {
  const f = collectFixture(join(TMP, 'collect'))
  const { out, baseOutputs, writeRec } = f
  // 1) 完整合法回执：全部收集
  writeRec(baseOutputs())
  assert.equal(readFinishReceipt(out).state, 'valid')
  let o = collectOutputs(out, { expectedRunId: 'run-token-123' })
  assert.ok(o.previewFront && o.previewBack && o.previewReal)
  assert.equal(o.previewZones, join(out, 'preview_zones.png'))
  assert.equal(o.previewZonesBack, join(out, 'preview_zones_back.png'))
  assert.equal(o.zonesJson, join(out, 'zones.json'))
  // 2) 空对象条目 / 缺失条目：拒收
  const o2 = baseOutputs(); o2.zones = {}; o2.zonesJson = {}; delete o2.zonesBack
  writeRec(o2)
  o = collectOutputs(out, { expectedRunId: 'run-token-123' })
  assert.equal(o.previewZones, null, '{} 条目必须拒收')
  assert.equal(o.zonesJson, null)
  assert.equal(o.previewZonesBack, null, '缺失的条目必须拒收')
  // 3) 错文件名 / 非 64 hex / 哈希不符
  const o3 = baseOutputs(); o3.zones = { file: 'other.png', sha256: f.hZones }; o3.zonesJson = { file: 'zones.json', sha256: 'abc' }
  writeRec(o3)
  o = collectOutputs(out, { expectedRunId: 'run-token-123' })
  assert.equal(o.previewZones, null)
  assert.equal(o.zonesJson, null)
  const o4 = baseOutputs(); o4.zonesBack.sha256 = '0'.repeat(64); o4.front.sha256 = 'f'.repeat(64)
  writeRec(o4)
  o = collectOutputs(out, { expectedRunId: 'run-token-123' })
  assert.equal(o.previewZonesBack, null, '派生物哈希不符拒收')
  assert.equal(o.previewFront, null, '主预览哈希不符也拒收')
  // 4) runId 不符 / 缺失：全部主预览与派生产物拒收
  writeRec(baseOutputs())
  o = collectOutputs(out, { expectedRunId: 'another-run' })
  assert.equal(o.previewFront, null); assert.equal(o.previewBack, null); assert.equal(o.previewReal, null)
  assert.equal(o.previewZones, null); assert.equal(o.zonesJson, null)
  const o5 = baseOutputs(); writeRec(o5, { runId: null })
  o = collectOutputs(out, { expectedRunId: 'run-token-123' })
  assert.equal(o.previewFront, null, '缺 runId 不能通过本轮身份核对')
  // 不带 expectedRunId 时 runId 不参与（窄契约）
  o = collectOutputs(out)
  assert.ok(o.previewFront)
})

test('collectOutputs：invalid（坏 JSON / 结构错 / 设计哈希不符 / 缺 design）与 missing 都不放宽主预览', () => {
  const f = collectFixture(join(TMP, 'collect-invalid'))
  const { out, baseOutputs, writeRec } = f
  const expectAllNull = (o, why) => {
    for (const k of ['previewFront', 'previewBack', 'previewReal', 'previewZones', 'previewZonesBack', 'zonesJson']) {
      assert.equal(o[k], null, `${why}：${k} 必须为 null`)
    }
  }
  // 坏 JSON
  writeFileSync(join(out, 'finish.json'), '{ not json')
  assert.equal(readFinishReceipt(out).state, 'invalid')
  expectAllNull(collectOutputs(out, { allowWithoutReceipt: true }), '坏 JSON（即使允许无回执兼容）')
  // 结构错
  writeFileSync(join(out, 'finish.json'), JSON.stringify({ inputSha256: f.designSha, outputs: [] }))
  assert.equal(readFinishReceipt(out).state, 'invalid')
  expectAllNull(collectOutputs(out), 'outputs 不是对象')
  // 设计哈希不符
  writeRec(baseOutputs(), { inputSha256: 'e'.repeat(64) })
  assert.equal(readFinishReceipt(out).state, 'invalid')
  expectAllNull(collectOutputs(out), '设计哈希不符')
  // 缺 design.json
  writeRec(baseOutputs())
  rmSync(join(out, 'design.json'))
  assert.equal(readFinishReceipt(out).state, 'invalid')
  expectAllNull(collectOutputs(out), '缺 design.json')
  // 缺回执（missing）：默认拒收；只有显式 allowWithoutReceipt 才放主预览（且派生产物仍 null）
  writeFileSync(join(out, 'design.json'), readFileSync(FIXTURE))
  rmSync(join(out, 'finish.json'))
  assert.equal(readFinishReceipt(out).state, 'missing')
  expectAllNull(collectOutputs(out), 'missing 默认不放行')
  const legacy = collectOutputs(out, { allowWithoutReceipt: true })
  assert.ok(legacy.previewFront && legacy.previewBack && legacy.previewReal, '显式兼容模式主预览按存在性')
  assert.equal(legacy.previewZones, null)
  assert.equal(legacy.zonesJson, null)
})

test('上游平涂来源：design 前隔离旧三图；只重写 front 的 design 拿不到强来源证明', () => {
  const out = join(TMP, 'provenance-neg')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'design.json'), readFileSync(FIXTURE))
  const png = (tag) => Buffer.concat([Buffer.from('PNG-FAKE-'), Buffer.from(tag)])
  for (const [tag, name] of [['oldF', 'preview_front.png'], ['oldB', 'preview_back.png'], ['oldR', 'preview_real.png']]) {
    writeFileSync(join(out, name), png(tag))
  }
  writeFileSync(join(out, 'upstream_previews.json'), JSON.stringify({ schema: 'charm-upstream-previews/1', stale: true }))
  const started = Date.now()
  // 模拟 design 前隔离
  const backup = isolateUpstreamPreviews(out)
  assert.equal(backup.failed.length, 0)
  assert.deepEqual(backup.moved.map((m) => m.name).sort(), ['preview_back.png', 'preview_front.png', 'preview_real.png'])
  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png', 'upstream_previews.json']) {
    assert.ok(!existsSync(join(out, name)), `${name} 应已被移走/删除`)
  }
  // 模拟上游 design 只重写了 front（back/real 没写；即便旧图 mtime 很新也不该被拿来背书）
  writeFileSync(join(out, 'preview_front.png'), png('newF'))
  const dm = recordUpstreamManifest(out, backup, started)
  assert.equal(dm.ok, false, 'back/real 缺失 → 不应签发来源清单')
  assert.match(dm.warning, /缺 preview_back\.png/)
  assert.ok(!existsSync(join(out, 'upstream_previews.json')), '失败时不能留下旧清单')
  assert.ok(!existsSync(join(out, 'preview_back.png')), '失败后根目录不应出现被误用的旧 back')
  assert.ok(existsSync(join(out, 'preview_front.png')))

  // 失败回滚路径：design 阶段失败时旧三图应被移回
  const backup2 = isolateUpstreamPreviews(out)
  assert.ok(!existsSync(join(out, 'preview_front.png')))
  restoreUpstreamPreviews(out, backup2)
  assert.equal(readFileSync(join(out, 'preview_front.png')).toString(), 'PNG-FAKE-newF', '已存在的根目录新图不被旧图覆盖')
  // 旧 back 在第一次 recordUpstreamManifest 的 finally 里已随备份丢弃；这里只验证 restore 对存在文件的保护

  // 正常路径：design 重写三图 → 清单写出，备份目录被清掉
  const out2 = join(TMP, 'provenance-pos')
  rmSync(out2, { recursive: true, force: true })
  mkdirSync(out2, { recursive: true })
  writeFileSync(join(out2, 'design.json'), readFileSync(FIXTURE))
  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png']) writeFileSync(join(out2, name), png('old-' + name))
  const started2 = Date.now()
  const backup3 = isolateUpstreamPreviews(out2)
  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png']) writeFileSync(join(out2, name), png('new-' + name))
  const dm2 = recordUpstreamManifest(out2, backup3, started2)
  assert.equal(dm2.ok, true, '三图都由本轮（隔离后）写出 → 签清单')
  const man = JSON.parse(readFileSync(join(out2, 'upstream_previews.json'), 'utf8'))
  assert.equal(man.method, 'design-stage-isolated')
  assert.equal(man.designSha256, sha256(readFileSync(join(out2, 'design.json'))))
  for (const [key, name] of [['front', 'preview_front.png'], ['back', 'preview_back.png'], ['real', 'preview_real.png']]) {
    assert.equal(man.previews[key].file, name)
    assert.equal(man.previews[key].sha256, sha256(readFileSync(join(out2, name))))
  }
  const leftovers = readdirSync(out2).filter((n) => n.startsWith('.upstream_'))
  assert.deepEqual(leftovers, [], '备份目录与临时清单都应清理干净')
  // 若残留旧图 mtime 早于 designStarted（离群），也拒绝背书
  const out3 = join(TMP, 'provenance-oldmtime')
  rmSync(out3, { recursive: true, force: true })
  mkdirSync(out3, { recursive: true })
  writeFileSync(join(out3, 'design.json'), readFileSync(FIXTURE))
  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png']) writeFileSync(join(out3, name), png('x'))
  const old = new Date(Date.now() - 3600_000)
  for (const name of ['preview_front.png', 'preview_back.png', 'preview_real.png']) utimesSync(join(out3, name), old, old)
  const dm3 = recordUpstreamManifest(out3, null, Date.now())
  assert.equal(dm3.ok, false, 'mtime 早于阶段开始 → 拒绝')
  assert.match(dm3.warning, /修改时间早于/)
})

test('Round 4 负例：finish.json 为目录 → invalid；expectedRunId 优先于 allowWithoutReceipt', () => {
  const out = join(TMP, 'collect-r2r3')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'design.json'), readFileSync(FIXTURE))
  for (const n of ['preview_front.png', 'preview_back.png', 'preview_real.png']) writeFileSync(join(out, n), Buffer.from('x'))
  // R2: finish.json 是目录
  mkdirSync(join(out, 'finish.json'))
  assert.equal(readFinishReceipt(out).state, 'invalid', '目录型 finish.json 不能算 missing')
  for (const allow of [false, true]) {
    const o = collectOutputs(out, { allowWithoutReceipt: allow })
    for (const k of ['previewFront', 'previewBack', 'previewReal', 'previewZones', 'previewZonesBack', 'zonesJson']) {
      assert.equal(o[k], null, `finish.json 为目录（allowWithoutReceipt=${allow}）时 ${k} 必须为 null`)
    }
  }
  // 换回正常文件，但无回执：expectedRunId + allowWithoutReceipt → 仍然全部 null（运行身份要求优先）
  rmSync(join(out, 'finish.json'), { recursive: true, force: true })
  assert.equal(readFinishReceipt(out).state, 'missing')
  const o2 = collectOutputs(out, { expectedRunId: 'this-run', allowWithoutReceipt: true })
  for (const k of ['previewFront', 'previewBack', 'previewReal', 'previewZones', 'previewZonesBack', 'zonesJson']) {
    assert.equal(o2[k], null, `expectedRunId + allowWithoutReceipt（无回执）时 ${k} 必须为 null`)
  }
  // 对照：不给 expectedRunId 时才允许显式兼容
  const o3 = collectOutputs(out, { allowWithoutReceipt: true })
  assert.ok(o3.previewFront && o3.previewBack && o3.previewReal)
  assert.equal(o3.previewZones, null)
  // 空串 expectedRunId 视同未给出
  const o4 = collectOutputs(out, { expectedRunId: '', allowWithoutReceipt: true })
  assert.ok(o4.previewFront)
})

test('Round 4 负例：恢复失败/根目录冲突时保留旧备份并可定位，不删除最后一份旧字节', () => {
  const out = join(TMP, 'restore-r1')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const png = (tag) => Buffer.concat([Buffer.from('PNG-OLD-'), Buffer.from(tag)])
  for (const [tag, name] of [['F', 'preview_front.png'], ['B', 'preview_back.png'], ['R', 'preview_real.png']]) writeFileSync(join(out, name), png(tag))
  writeFileSync(join(out, 'upstream_previews.json'), '{}')
  const backup = isolateUpstreamPreviews(out)
  assert.equal(backup.moved.length, 3)
  // 场景 1：design 失败且根目录没有任何新图，但恢复 back 的 rename 抛错 → back 的旧字节必须仍在备份里，备份目录保留
  const backupBack = backup.moved.find((m) => m.name === 'preview_back.png').to
  // 场景 2：根目录已有本轮部分写出的新 front（冲突）
  writeFileSync(join(out, 'preview_front.png'), Buffer.from('NEW-FRONT'))
  const realRename = renameSync
  const rr = restoreUpstreamPreviews(out, backup, {
    rename: (from, to) => {
      if (String(to).endsWith('preview_back.png')) { const e = new Error('injected rename failure'); e.name = 'EPERM'; throw e }
      return realRename(from, to)
    },
  })
  assert.deepEqual(rr.restored, ['preview_real.png'], '只有无冲突且能移回的 real 被恢复')
  assert.equal(rr.failed.length, 1, 'back 恢复失败被记录')
  assert.equal(rr.failed[0].name, 'preview_back.png')
  assert.equal(rr.failed[0].backup, backupBack)
  assert.equal(readFileSync(backupBack).toString(), 'PNG-OLD-B', '恢复失败项的旧字节仍保留在备份路径')
  assert.equal(rr.conflicts.length, 1, 'front 冲突被记录')
  assert.equal(rr.conflicts[0].name, 'preview_front.png')
  assert.equal(rr.conflicts[0].backup, backup.moved.find((m) => m.name === 'preview_front.png').to)
  assert.equal(readFileSync(rr.conflicts[0].backup).toString(), 'PNG-OLD-F', '冲突时旧 front 保留在备份里，不覆盖根目录新 front')
  assert.equal(readFileSync(join(out, 'preview_front.png')).toString(), 'NEW-FRONT')
  assert.equal(readFileSync(join(out, 'preview_real.png')).toString(), 'PNG-OLD-R', '成功恢复的 real 回到根目录')
  assert.ok(rr.backupDir && existsSync(rr.backupDir), '存在失败/冲突时备份目录必须保留')
  const note = describeRestore(rr)
  assert.match(note, /preview_back\.png 恢复失败/)
  assert.match(note, /旧字节保留在/)
  assert.match(note, /preview_front\.png 冲突/)
  assert.ok(note.includes(rr.backupDir))
  // 没有失败/冲突时：备份目录被移除、诊断为空
  const out2 = join(TMP, 'restore-r1-clean')
  rmSync(out2, { recursive: true, force: true }); mkdirSync(out2, { recursive: true })
  writeFileSync(join(out2, 'preview_front.png'), png('F2'))
  const b2 = isolateUpstreamPreviews(out2)
  const r2 = restoreUpstreamPreviews(out2, b2)
  assert.deepEqual(r2.restored, ['preview_front.png'])
  assert.equal(r2.failed.length + r2.conflicts.length, 0)
  assert.equal(r2.backupDir, null)
  assert.ok(!existsSync(b2.dir), '全部恢复成功后备份目录应被移除')
  assert.equal(describeRestore(r2), '')
})
