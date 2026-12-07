/**
 * prepare-receipt.mjs —— 从**一次真实运行**的产物里抽出「一次跑通的回执」，给总片读。
 *
 * 为什么需要它：片子在此之前只展示**结果**（板子/外壳/装配/仿真），但从没展示
 * **原因**——输入的那一句话、花了多久、几道独立闸门过了。观众看到的是一堆漂亮
 * 产物，无法判断它们和「AI 操控 EDA」之间有没有因果关系。回执就是那条因果链的
 * 中间段，而且是**可对回文件**的，不是文案。
 *
 * 数据源（全部只读，属于流水线产物）：
 *   out/<run>/_run.json                   idea / components / connections / gates / elapsedMs
 *   out/<run>/_gates.independent.json     六道独立闸门（writer=run-all.ps1）
 *   out/<run>/Gerber.zip                  可下单文件（只取字节数与 sha）
 *   video/public/reel/<slug>.json         板子事实（网表/走线/过孔/DRC/导出）
 *
 * 产出：video/public/showcase/run-receipt.json（`pcb-auto.run-receipt/1`）
 *
 * 用法：
 *   node video/reel/prepare-receipt.mjs                     # 自动取 reel JSON 的 board.sourceRun
 *   node video/reel/prepare-receipt.mjs --run <out 下的目录名>
 *   node video/reel/prepare-receipt.mjs --check             # 只比对，不写盘；不一致退出 1
 *   node video/reel/prepare-receipt.mjs --self-test         # 证明闸门会红（3 个反例）
 *
 * 退出码：0 成功 / 1 数据不合法（数字互相矛盾） / 2 输入或环境缺失
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..');
const REPO = path.resolve(VIDEO, '..');

const REEL = path.join(VIDEO, 'public', 'reel', 'esp32s3-wireless-mic-v6a-v4.json');
const OUT = path.join(VIDEO, 'public', 'showcase', 'run-receipt.json');

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
};
const CHECK = argv.includes('--check');
const SELF_TEST = argv.includes('--self-test');

const log = (...a) => console.log('[receipt]', ...a);
const die = (code, msg) => {
  console.error(`[receipt] ${msg}`);
  process.exit(code);
};
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sha12 = (p) => sha256(p).slice(0, 12);
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** 262244 ms → "4:22"。只用于上屏，不做四舍五入到分钟。 */
const clock = (ms) => {
  const total = Math.round(Number(ms) / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};
const mil2mm = (mil) => Math.round(Number(mil) * 0.0254 * 100) / 100;

/**
 * 纯函数：给定四个输入对象，产出回执。校验放在这里，方便 --self-test 喂反例。
 * 返回 { receipt } 或 { error: {code, msg} }。
 */
export const buildReceipt = ({ runJson, gatesJson, reelJson, gerberBytes, provenance }) => {
  const bad = (msg) => ({ error: { code: 1, msg } });
  if (!runJson || typeof runJson !== 'object') return bad('_run.json 不是对象');
  if (!gatesJson || typeof gatesJson !== 'object') return bad('_gates.independent.json 不是对象');
  if (!reelJson || !reelJson.board) return bad('reel JSON 里没有 board');

  const idea = String(runJson.idea == null ? '' : runJson.idea).trim();
  if (!idea) return bad('_run.json 里没有 idea（片头那句话说不出输入，回执没有意义）');

  const comps = Number(runJson.components);
  const conns = Number(runJson.connections);
  const elapsed = Number(runJson.elapsedMs);
  if (!(comps > 0)) return bad(`components 必须 > 0，实际 ${runJson.components}`);
  if (!(conns > 0)) return bad(`connections 必须 > 0，实际 ${runJson.connections}`);
  if (!(elapsed > 0)) return bad(`elapsedMs 必须 > 0，实际 ${runJson.elapsedMs}`);

  const gates = gatesJson.gates || {};
  const g = runJson.gates || {};
  // 只把**布尔值**当闸门。`_gates.independent.json` 里 `drcIndependentNote: null` 是注释字段，
  // 不是第 7 道闸门 —— 把非布尔键算进去会得出「6/7」，而那个结论是错的（分母错了）。
  const names = Object.keys(gates).filter((k) => typeof gates[k] === 'boolean');
  const notes = Object.keys(gates).filter((k) => typeof gates[k] !== 'boolean');
  const passed = names.filter((k) => gates[k] === true);
  if (names.length === 0) return bad('独立闸门清单为空（0 道闸门不算通过）');
  if (passed.length !== names.length) {
    return bad(`独立闸门未全过：${passed.length}/${names.length}`);
  }
  if (Number(gatesJson.exitCode) !== 0) return bad(`独立闸门 exitCode=${gatesJson.exitCode}`);
  if (gatesJson.finalOk !== true) return bad('独立闸门 finalOk !== true');

  const b = reelJson.board;
  const f = b.facts || {};
  const netCount = Number(b.netCount);
  if (!(netCount > 0)) return bad(`reel netCount 必须 > 0，实际 ${b.netCount}`);
  if (Number(b.componentCount) !== comps) {
    return bad(`两处器件数不一致：_run.json=${comps} / reel.componentCount=${b.componentCount}`);
  }
  if (Number(f.connections) !== conns) {
    return bad(`两处连接数不一致：_run.json=${conns} / reel.facts.connections=${f.connections}`);
  }
  // 同一句话出现在两个文件里 —— 不一致说明 reel JSON 来自**另一次运行**，片子会把两次运行
  // 拼成一次（这是最容易被忽略的静默错误：两半各自都「真」，合起来是假的）。
  if (typeof f.idea === 'string' && f.idea.trim() && f.idea.trim() !== idea) {
    return bad('reel JSON 里的 idea 与 _run.json 不一致（可能来自另一次运行）');
  }

  const errors = Number(g.errors);
  const warns = Number(g.warns);
  if (!Number.isFinite(errors) || errors !== 0) return bad(`errors 不是 0（实际 ${errors}）`);
  if (!Number.isFinite(warns)) return bad('gates.warns 缺失');

  return {
    receipt: {
      schema: 'pcb-auto.run-receipt/1',
      provenance,
      idea: { text: idea, chars: [...idea].length, lang: 'zh-CN' },
      design: {
        name: String(runJson.designName || b.name || ''),
        boardMm: { w: mil2mm(runJson.boardWidthMil), h: mil2mm(runJson.boardHeightMil) },
      },
      run: {
        elapsedMs: elapsed,
        elapsedClock: clock(elapsed),
        components: comps,
        connections: conns,
        errors,
        warns,
        routeState: String(g.routeState || ''),
        generatedAt: String(runJson.generatedAt || ''),
      },
      gates: { total: names.length, passed: passed.length, notes: notes.length, names: passed, exitCode: 0 },
      fab: { gerberBytes: Number(gerberBytes) },
      board: {
        netCount,
        routedNetCount: Number(b.routedNetCount || 0),
        trackLengthMm: Number(b.trackLengthMm || 0),
        drillCount: Number(b.drillCount || 0),
        layerCount: Number(b.layerCount || 0),
        componentCount: Number(b.componentCount || 0),
        exportsOk: Number(f.exportsOk || g.exportsOk || 0),
        // 真分母：`exportsOk/exportsOk` 是自指，会让「只成功 5 个」也显示成 5/5。
        exportsTotal: Number(g.exportsTotal || 0),
        drcLeaves: Number(f.drcLeaves || 0),
        drcTotal: Number((g.drcLeafCount && g.drcLeafCount.total) || g.drcTotalCount || 0),
        attributionPct: Number((b.attribution || {}).attributedPct || 0),
      },
    },
  };
};

const readInputs = (runName) => {
  const runDir = path.join(REPO, 'out', runName);
  const paths = {
    run: path.join(runDir, '_run.json'),
    gates: path.join(runDir, '_gates.independent.json'),
    gerber: path.join(runDir, 'Gerber.zip'),
    reel: REEL,
  };
  for (const [k, p] of Object.entries(paths)) if (!fs.existsSync(p)) die(2, `缺输入（${k}）：${p}`);
  return {
    runJson: readJson(paths.run),
    gatesJson: readJson(paths.gates),
    reelJson: readJson(paths.reel),
    gerberBytes: fs.statSync(paths.gerber).size,
    provenance: {
      runDir: `out/${runName}`.split(path.sep).join('/'),
      runJsonSha12: sha12(paths.run),
      independentGatesSha12: sha12(paths.gates),
      gerberSha12: sha12(paths.gerber),
      reelJson: path.relative(REPO, paths.reel).split(path.sep).join('/'),
      extractedAt: new Date().toISOString(),
    },
  };
};

// ── self-test：三个反例必须都变红 ───────────────────────────────────────────
if (SELF_TEST) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-selftest-'));
  const baseRun = { idea: '测试想法', components: 3, connections: 5, elapsedMs: 1000, designName: 'T', boardWidthMil: 100, boardHeightMil: 200, gates: { errors: 0, warns: 0, routeState: 'completed' }, generatedAt: '2026-01-01T00:00:00Z' };
  const baseGates = { finalOk: true, exitCode: 0, gates: { a: true, b: true } };
  const baseReel = { board: { name: 'T', netCount: 2, routedNetCount: 2, trackLengthMm: 10, drillCount: 1, layerCount: 2, componentCount: 3, facts: { connections: 5, idea: '测试想法', exportsOk: 2, drcLeaves: 0 }, attribution: { attributedPct: 100 } } };
  const prov = { runDir: tmp.split(path.sep).join('/'), extractedAt: 'x' };
  const cases = [
    ['空 idea', { ...baseRun, idea: '  ' }, baseGates, baseReel, 1],
    ['独立闸门未全过', baseRun, { ...baseGates, gates: { a: true, b: false } }, baseReel, 1],
    ['两处器件数不一致', baseRun, baseGates, { board: { ...baseReel.board, componentCount: 4 } }, 1],
    ['两处连接数不一致', baseRun, baseGates, { board: { ...baseReel.board, facts: { ...baseReel.board.facts, connections: 9 } } }, 1],
    ['reel 来自另一次运行', baseRun, baseGates, { board: { ...baseReel.board, facts: { ...baseReel.board.facts, idea: '另一个想法' } } }, 1],
    ['errors 非 0', { ...baseRun, gates: { ...baseRun.gates, errors: 2 } }, baseGates, baseReel, 1],
    ['注释字段不算闸门', baseRun, { ...baseGates, gates: { a: true, b: true, someNote: null } }, baseReel, 0],
    ['正例', baseRun, baseGates, baseReel, 0],
  ];
  let bad = 0;
  for (const [name, r, g, re, want] of cases) {
    const out = buildReceipt({ runJson: r, gatesJson: g, reelJson: re, gerberBytes: 1, provenance: prov });
    const code = out.error ? out.error.code : 0;
    const ok = code === want;
    if (!ok) bad += 1;
    log(`${ok ? 'PASS' : 'FAIL'} self-test「${name}」→ exit ${code}（期望 ${want}）${out.error ? ' · ' + out.error.msg : ''}`);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (bad) die(1, `self-test 有 ${bad} 个反例没按预期变红`);
  log(`self-test 通过：${cases.filter((c) => c[4] !== 0).length} 个反例都变红，${cases.filter((c) => c[4] === 0).length} 个正例为 0`);
  process.exit(0);
}

const runName = argOf('--run') || readJson(REEL).board.sourceRun;
if (!runName) die(2, 'reel JSON 里没有 board.sourceRun，且没给 --run');

const { receipt, error } = buildReceipt(readInputs(runName));
if (error) die(error.code, error.msg);

if (CHECK) {
  if (!fs.existsSync(OUT)) die(1, `没有 ${path.relative(REPO, OUT)}（先跑一次不带 --check）`);
  const old = readJson(OUT);
  const strip = (o) => {
    const c = JSON.parse(JSON.stringify(o));
    if (c.provenance) delete c.provenance.extractedAt;
    return c;
  };
  const same = JSON.stringify(strip(old)) === JSON.stringify(strip(receipt));
  log(`--check：${same ? '与现有回执一致' : '与现有回执不一致'}（${path.relative(REPO, OUT)}）`);
  process.exit(same ? 0 : 1);
}

fs.writeFileSync(OUT, `${JSON.stringify(receipt, null, 2)}\n`);
log(
  `写出 ${path.relative(REPO, OUT)} · ${receipt.run.elapsedClock} · ${receipt.run.components} 器件 / ${receipt.run.connections} 连接 · ` +
    `${receipt.run.errors} 错误 / ${receipt.run.warns} 提示 · ${receipt.gates.passed}/${receipt.gates.total} 闸门 · ${receipt.board.netCount} 网络 · ` +
    `Gerber ${(receipt.fab.gerberBytes / 1024).toFixed(1)} KB · idea ${receipt.idea.chars} 字`,
);
