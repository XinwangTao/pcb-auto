#!/usr/bin/env node
// enclosure-verify-selftest.mjs —— 证明外壳自证闸门**会红**。
//
// ── 为什么闸门需要"自证会失败" ─────────────────────────────────────
// 仓库 AGENTS.md：「闸门必须能失败」「只在好样本上跑一遍不算验证」。
// `_enclosure-verify.mjs` 的判据里有好几条是 `=== 0` / `=== true` 形态，
// 这类判据最危险的失败模式是**输入缺失时静默通过**（例如 parts 为空、
// 循环一次不执行，于是 0 个失败 = 全过）。
//
// 所以本测试做两件事：
//   1. 用一份**伪造的坏 proof.json**（不水密 / 体积不符 / 少一个螺柱）喂给闸门，
//      断言它 exit 1 且指出具体失败项；
//   2. 再用一份**伪造的好 proof.json** 喂进去，断言 exit 0。
// 两条都成立，才说明这个闸门分辨得出好坏 —— 而不是永远绿。
//
// 退出码：0 自证通过 / 1 自证失败（闸门行为与预期不符） / 2 环境问题
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const GATE = join(ROOT, 'scripts', '_enclosure-verify.mjs');

let fails = 0;
let envFaults = 0;
/**
 * ## 超时不是「闸门分辨不出好坏」，是「这一条没量成」
 *
 * 实测（2026-12-07T19:51，本机）：`scripts/run-gates.mjs` 报本闸门 FAIL、日志写
 * 「自证失败 2 项」。同一时刻机器上有 **13 个 lceda 进程 + 4 条 run-all** 在跑
 * （另一条会话的 overnight 构建）。单独复跑 14 次全绿 —— 说明不是判据问题。
 *
 * 根因：`runGate()` 给 `spawnSync` 设了 `timeout: 60000`；负载高时子进程被 kill，
 * `r.status` 变成 `null`，于是紧随其后的**两条** check（`好几何 → exit 0` 与
 * `好几何 → 打印 PASS`）一起 FAIL —— 正好对上「2 项」。
 *
 * 这与本仓库退出码契约明令禁止的那类错同源：**把「没量成」记成「发现了失败」**。
 * 两者处置完全相反（前者等负载降下来重跑，后者要改判据），所以必须分开：
 *   - `runGate` 超时（`status === null`）⇒ 该次调用之后的断言记 `envFaults`，最终退 **2**；
 *   - 子进程正常退出但行为不符预期 ⇒ 才记 `fails`，退 1。
 *
 * 用「最近一次 runGate 是否超时」这个**模块级标志**，而不是逐个断言加参数：
 * 每段断言都紧跟在它自己的 `runGate` 之后，所以标志在判定时刻是准确的，
 * 而逐个改 20+ 个调用点既易漏又易错（漏一个就退回旧行为）。
 */
let lastRunTimedOut = false;
// 运行时计数：结论行的数字从这里取，不写死、也不需要常量。
// 为什么不用常量：常量会腐烂（加断言忘了改），而这条文件的价值恰恰是「覆盖面变了」
// —— 上一版结论行写死的「17 组坏样本」已经和实际的 29 组脱节了。
let ranAssertions = 0;
let ranNegatives = 0;
const check = (name, cond, detail) => {
  ranAssertions++;
  if (String(name).includes('★')) ranNegatives++;
  if (cond) { console.log(`  ok   ${name}`); }
  else if (lastRunTimedOut) {
    console.log(`  SKIP ${name} — 子进程 60s 超时被杀（多半是并行 EDA 构建占满机器），这条没量成`);
    envFaults++;
  } else { console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); fails++; }
};

// 一份结构完整的 plan（与 enclosure.mjs 的输出同形）
const PLAN = {
  boardMm: { w: 29.972, h: 19.05 },
  outerMm: { w: 34.772, h: 23.85 },
  baseH: 16.6,
  lidH: 4.0,
  innerZMm: 14.6,
  maxCompH: 8.5,
  usedFallback: false,
  tallest: { des: 'H1', footprint: '排针', hMm: 8.5, known: true },
  post: { x: 12.686, y: 8.325 },
  postCount: 4,
  posts: [
    { x: 12.686, y: 8.325 }, { x: -12.686, y: 8.325 },
    { x: 12.686, y: -8.325 }, { x: -12.686, y: -8.325 },
  ],
};

// 一份几何正确、能过全部判据的 proof
function goodParts() {
  const W = PLAN.outerMm.w, L = PLAN.outerMm.h;
  const innerW = W - 4, innerL = L - 4;
  const outerV = W * L * PLAN.baseH;
  const cavityV = innerW * innerL * PLAN.innerZMm;
  const postV = 4 * Math.PI * 1.8 * 1.8 * 3.0;
  const screwV = 4 * Math.PI * 1.4 * 1.4 * 3.0;
  return {
    base: {
      watertight: true, non_manifold_edges: 0, boundary_edges: 0,
      degenerate_faces: 0, components: 1,
      volume: outerV - cavityV + postV - screwV,
      size: [W, L, PLAN.baseH], bbox_min: [-W / 2, -L / 2, 0], bbox_max: [W / 2, L / 2, PLAN.baseH],
    },
    lid: {
      watertight: true, non_manifold_edges: 0, boundary_edges: 0,
      degenerate_faces: 0, components: 1,
      volume: 2000, size: [W, L, PLAN.lidH],
      bbox_min: [-W / 2, -L / 2, 0], bbox_max: [W / 2, L / 2, PLAN.lidH],
    },
  };
}

/**
 * 在临时产物目录里造一个最小 Gerber.zip，只含 NPTH 钻孔成员。
 *
 * 为什么自测必须有这个：闸门里「螺柱与 PCB 安装孔同轴」那条现在会**真的**
 * 读钻孔文件核对坐标（原先是个永真断言，已修）。没有 Gerber.zip 的话
 * 所有好样本都会因为「读不到输入」而红 —— 那是闸门对，自测错。
 *
 * @param {string} dir      产物目录
 * @param {Array}  holes    Ø3.2 安装孔坐标（PCB 坐标系，mm，Y 为负方向）
 */
function writeDrillZip(dir, holes) {
  const zipPath = join(dir, 'Gerber.zip');
  const spec = JSON.stringify(holes.map((h) => [h.x, h.y]));
  const r = spawnSync('python', ['-c', `
import sys, zipfile, json
zp, spec = sys.argv[1], json.loads(sys.argv[2])
lines = [';TYPE=NON_PLATED', ';Layer: NPTH_Through', 'M48', 'METRIC,LZ,0000.00000',
         'T01C3.20000', '%', 'G05', 'G90', 'T01']
for x, y in spec:
    lines.append('X%.5fY%.5f' % (x, y))
lines.append('M30')
content = '\\n'.join(lines) + '\\n'
with zipfile.ZipFile(zp, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('Drill_NPTH_Through.DRL', content)
    z.writestr('Gerber_BoardOutlineLayer.GKO', 'GKO')
print('OK')
`, zipPath, spec], { encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) throw new Error('造 Gerber.zip 失败: ' + (r.stderr || r.stdout));
  return zipPath;
}

function makeOutDir(parts, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'enc-selftest-'));
  const encDir = join(dir, 'enclosure');
  mkdirSync(encDir, { recursive: true });
  // section 自查行：4 螺柱带自攻孔 ⇒ loops=10（外壁1 + 螺柱外圈4 + 螺孔4 + 定位唇1）
  const sectionLine = opts.sectionOverride === null
    ? ''
    : (opts.sectionOverride || 'query: section(base, z=3.500): loops=10 area=234.0480 perim=297.6574');
  const eff = { ...PLAN, ...(opts.planOverride || {}) };
  writeFileSync(join(encDir, 'proof.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    plan: eff,
    cutouts: opts.cutouts || [],
    formaProof: {
      ok: !opts.formaFail,
      parts,
      text: 'OK parts=2\n' + sectionLine,
    },
  }, null, 2), 'utf8');
  // 产物文件：按需造够大小
  writeFileSync(join(encDir, 'enclosure.3mf'), 'x'.repeat(opts.smallFiles ? 10 : 6000));
  writeFileSync(join(encDir, 'enclosure.png'), 'x'.repeat(opts.smallFiles ? 10 : 25000));
  writeFileSync(join(encDir, 'enclosure.forma'), 'units("mm")\n'.repeat(20));
  if (!opts.noStep) {
    writeFileSync(join(encDir, 'enclosure.step'), 'x'.repeat(opts.smallFiles ? 10 : 6000));
  }

  // 钻孔文件：默认按螺柱坐标反算成「与 PCB 孔同轴」的正确样本；
  // 坏样本可以用 drillHoles 传入故意错位的坐标。
  if (!opts.noDrill) {
    let holes = opts.drillHoles;
    if (!holes) {
      if (eff.postSource === 'fallback') {
        holes = [];                                   // 支撑柱情形：板上确实没有孔
      } else {
        holes = (eff.posts || []).map((p) => ({
          x: p.x + eff.boardMm.w / 2,
          y: p.y - eff.boardMm.h / 2,
        }));
      }
    }
    writeDrillZip(dir, holes);
  }

  // PnP：闸门里「开口在正确的墙上」那条现在**用 PnP 真实坐标独立核对**
  // （原来拿 plan 自己的 cx 比 outerMm/2，永远成立，等于没查 —— 那正是
  // ±Y 墙名接反却 30/30 全绿的根因）。没有 PnP 闸门会判"无从核对"并红，
  // 所以自测必须造出与 cutouts 自洽的 PnP 行。
  if (!opts.noPnp) {
    const rows = opts.pnpRows || (opts.cutouts || []).map((c) => {
      // 从开口的**模型坐标**反推 PCB 坐标：
      //   modelX = pcbX - W/2  ⇒ pcbX = modelX + W/2
      //   modelY = pcbY + H/2  ⇒ pcbY = modelY - H/2
      // 关键：沿墙滑动那个轴也要用 c.cx/c.cy 反推，不能置 0 ——
      // 置 0 会让元件"跑到板中间"，闸门算出最近的墙是 +Y，测试自己把自己写红。
      return {
        des: c.des,
        x: c.cx + eff.boardMm.w / 2,
        y: c.cy - eff.boardMm.h / 2,
      };
    });
    const header = 'Designator,Device,Footprint,Mid X,Mid Y,Ref X,Ref Y,Pad X,Pad Y,Pins,Layer,Rotation,SMD,Comment,Value,Type,Supplier,Datasheet';
    const body = rows.map((r) => {
      // 行里允许带 device / footprint / rot。天线条目要按**封装名**查模组几何表，
      // 如果一律写成 'DEV,FP,rot=0'，「天线朝外」那三条用例就测了空气：
      // 判不出模组 ⇒ 判不出天线 ⇒ 用例无论怎么造都是同一个结果。
      const dev = r.device || 'DEV';
      const fp = r.footprint || 'FP';
      const rot = Number.isFinite(r.rot) ? r.rot : 0;
      return `${r.des},${dev},${fp},${r.x.toFixed(3)},${r.y.toFixed(3)},0,0,0,0,4,T,${rot},Yes,,,LCSC,`;
    });
    writeFileSync(join(dir, 'PnP.csv'), '\uFEFF' + [header, ...body].join('\r\n') + '\r\n', 'utf8');
  }
  return dir;
}

function runGate(dir) {
  const r = spawnSync(process.execPath, [GATE, dir, '--quiet'], {
    encoding: 'utf8', timeout: 60000,
  });
  lastRunTimedOut = r.status === null;
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

// ── 1. 阳性对照：好几何 → 必须 exit 0 ──────────────────────────────
{
  const d = makeOutDir(goodParts());
  const r = runGate(d);
  check('好几何 → exit 0', r.code === 0, `exit=${r.code} ${r.out.trim().split('\n').pop()}`);
  check('好几何 → 打印 PASS', /ENCLOSURE-VERIFY=PASS/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 2. 不水密 → 必须 exit 1 ────────────────────────────────────────
{
  const p = goodParts();
  p.base.watertight = false;
  const d = makeOutDir(p);
  const r = runGate(d);
  check('不水密 → exit 1', r.code === 1, `exit=${r.code}`);
  check('不水密 → 指出 base 水密', /base 水密/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 3. 少一个螺柱 → 必须 exit 1 ───────────────────────────────────
// 这是最有价值的一条：iso 渲染图上看不出螺柱少了，
// 总体积也看不出（单螺柱仅占 0.62%，比倒角噪声还小 —— 这是实测结论，
// 也正是第一版判据失效的原因）。只有截面环数能抓。
// 所以这里伪造的是 section 输出：4 螺柱 loops=10，少一个 ⇒ loops=8。
{
  const p = goodParts();
  const d = makeOutDir(p, { sectionOverride: 'section(base, z=3.500): loops=8 area=200.0 perim=250.0' });
  const r = runGate(d);
  check('少一个螺柱 → exit 1（截面环数抓到）', r.code === 1, `exit=${r.code}`);
  check('少一个螺柱 → 指出螺柱数量', /螺柱数量/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 3b. 没有 section 输出 → 必须 exit 1（不许静默通过）─────────────
{
  const p = goodParts();
  const d = makeOutDir(p, { sectionOverride: null });   // text 里没有 section
  const r = runGate(d);
  check('缺 section 输出 → exit 1（不静默通过）', r.code === 1, `exit=${r.code}`);
  check('缺 section 输出 → 指出模板少自查', /截面环数可读|模板/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 3c. 体积量级明显错（内腔算成实心）→ 必须 exit 1 ───────────────
{
  const p = goodParts();
  p.base.volume = 13766;   // = 外盒全实心，忘了掏腔
  const d = makeOutDir(p);
  const r = runGate(d);
  check('内腔没掏（体积=实心）→ exit 1', r.code === 1, `exit=${r.code}`);
  rmSync(d, { recursive: true, force: true });
}

// ── 4. 尺寸与规划不符 → 必须 exit 1 ───────────────────────────────
{
  const p = goodParts();
  p.base.size = [p.base.size[0] + 2, p.base.size[1], p.base.size[2]];  // 宽了 2mm
  const d = makeOutDir(p);
  const r = runGate(d);
  check('尺寸不符 → exit 1', r.code === 1, `exit=${r.code}`);
  check('尺寸不符 → 指出宽不符', /base 宽/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 5. 内腔不够高 → 必须 exit 1 ───────────────────────────────────
{
  const d = makeOutDir(goodParts(), { planOverride: { innerZMm: 1.0 } });
  const r = runGate(d);
  check('内腔太矮 → exit 1', r.code === 1, `exit=${r.code}`);
  check('内腔太矮 → 指出容不下', /内腔高度/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 6. 用了回退高度 → 必须 exit 1（"不知道"不算通过）───────────────
{
  const d = makeOutDir(goodParts(), { planOverride: { usedFallback: true } });
  const r = runGate(d);
  check('高度是回退值 → exit 1', r.code === 1, `exit=${r.code}`);
  check('高度是回退值 → 指出未实测', /回退/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 7. 产物文件太小 → 必须 exit 1 ─────────────────────────────────
{
  const d = makeOutDir(goodParts(), { smallFiles: true });
  const r = runGate(d);
  check('产物过小 → exit 1', r.code === 1, `exit=${r.code}`);
  check('产物过小 → 指出非空判据', /非空/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 8. 缺 proof.json → exit 2（环境问题，不是"通过"）───────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'enc-selftest-'));
  const r = runGate(dir);
  check('缺 proof.json → exit 2', r.code === 2, `exit=${r.code}`);
  rmSync(dir, { recursive: true, force: true });
}

// ── 9. 缺 .step → 必须 exit 1（计划要求 3mf+step+png 三件套）────────
{
  const d = makeOutDir(goodParts(), { noStep: true });
  const r = runGate(d);
  check('缺 .step → exit 1', r.code === 1, `exit=${r.code}`);
  check('缺 .step → 指出缺失', /enclosure\.step/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 10. ★ USB1 开口覆盖板厚：没覆盖 → 必须 exit 1 ─────────────────
// 这是功能性判据：开口若只切了半截，线插进去还是到不了接插件。
// 伪造一个 z 跨度偏高的开口（只切上半段），断言闸门抓到。
{
  // PCB 在 z = 5.0 .. 6.6（BASE_T 2.0 + standoff 3.0，板厚 1.6）
  const badCut = {
    des: 'USB1', side: '-Y', distToEdge: 2.0,
    cx: 0, cy: -PLAN.outerMm.h / 2, cz: 9.0,   // 中心 9.0，高 2.0 ⇒ z=[8,10]，完全在板面之上
    sx: 9.5, sy: 8.0, sz: 2.0, width: 9.5, height: 2.0,
  };
  const d = makeOutDir(goodParts(), { cutouts: [badCut] });
  const r = runGate(d);
  check('开口不覆盖板厚 → exit 1', r.code === 1, `exit=${r.code}`);
  check('开口不覆盖板厚 → 指出覆盖', /开口覆盖板厚/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 11. ★ USB1 开口切穿侧壁：切深不够 → 必须 exit 1 ───────────────
{
  const badCut = {
    des: 'USB1', side: '-Y', distToEdge: 2.0,
    cx: 0, cy: -PLAN.outerMm.h / 2, cz: 5.8,
    sx: 9.5, sy: 1.0,   // 法向切深只有 1.0 < 壁厚 2.0 ⇒ 墙上还留一层
    sz: 4.1, width: 9.5, height: 4.1,
  };
  const d = makeOutDir(goodParts(), { cutouts: [badCut] });
  const r = runGate(d);
  check('开口没切穿侧壁 → exit 1', r.code === 1, `exit=${r.code}`);
  check('开口没切穿侧壁 → 指出切穿', /切穿侧壁/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 12. ★ USB1 开口在正确的墙上：开在对面墙 → 必须 exit 1 ─────────
{
  const badCut = {
    des: 'USB1', side: '-Y', distToEdge: 2.0,
    cx: 0, cy: -3,      // 不在墙上（墙在 ±outerH/2 ≈ ±11.925）
    cz: 5.8, sx: 9.5, sy: 8.0, sz: 4.1, width: 9.5, height: 4.1,
  };
  const d = makeOutDir(goodParts(), { cutouts: [badCut] });
  const r = runGate(d);
  check('开口不在墙上 → exit 1', r.code === 1, `exit=${r.code}`);
  // 判据名从「开口位置在墙上」改成了「开口在正确的墙上」（现在用 PnP 独立核对，
  // 不再拿 plan 的 cx 比 outerMm/2 —— 那种自洽比较永远通过，抓不到错墙）。
  check('开口不在墙上 → 指出位置', /开口在正确的墙上|开口位置在墙上/.test(r.out));
  rmSync(d, { recursive: true, force: true });
}

// ── 13. 正确的开口 → 必须 exit 0（阳性对照）────────────────────────
{
  const goodCut = {
    des: 'USB1', side: '-Y', distToEdge: 2.0,
    cx: 0, cy: -PLAN.outerMm.h / 2, cz: 5.8,
    sx: 9.5, sy: 8.0, sz: 4.1, width: 9.5, height: 4.1,
  };
  const d = makeOutDir(goodParts(), { cutouts: [goodCut] });
  const r = runGate(d);
  check('正确开口 → exit 0', r.code === 0, `exit=${r.code} ${r.out.trim().split('\n').pop()}`);
  rmSync(d, { recursive: true, force: true });
}

// ── 14. ★ 螺柱数量正确（截面环数）：3 孔板 → 8 环 ─────────────────
// 真实缺陷：判据曾写死 `1+4+4+1=10`（4 螺柱）。安装孔过禁布判定后可能
// 只剩 3 个（实测 USB-C 板 MH2 落在连接器体内被丢），于是 3 螺柱的板
// 被误判成「少一个螺柱」——假红。
// 这条测的是**公式本身**：postCount=3 时 loops=8 必须过、loops=10 必须红。
{
  const three = {
    ...PLAN, postCount: 3,
    posts: [{ x: 12.686, y: 8.325 }, { x: -12.686, y: 8.325 }, { x: 12.686, y: -8.325 }],
  };
  // 3 螺柱的正确环数 = 1 外壁 + 1 定位唇 + 3×2 = 8
  const ok = makeOutDir(goodParts(), {
    planOverride: three,
    sectionOverride: 'query: section(base, z=3.500): loops=8 area=234.0480 perim=297.6574',
  });
  const r1 = runGate(ok);
  check('3 螺柱 loops=8 → exit 0（公式跟着孔数走）', r1.code === 0,
    `exit=${r1.code} ${r1.out.trim().split('\n').pop()}`);
  rmSync(ok, { recursive: true, force: true });

  // 同一个 3 孔 plan，但截面是 4 螺柱的 10 环 ⇒ 说明模板没跟着孔数走，必须红
  const bad = makeOutDir(goodParts(), {
    planOverride: three,
    sectionOverride: 'query: section(base, z=3.500): loops=10 area=234.0480 perim=297.6574',
  });
  const r2 = runGate(bad);
  check('3 螺柱却出现 10 环 → exit 1', r2.code === 1, `exit=${r2.code}`);
  check('3 螺柱却出现 10 环 → 指出环数', /环数/.test(r2.out));
  rmSync(bad, { recursive: true, force: true });
}

// ── 15. ★ 同轴判据必须真的会红（它曾经是个永真断言）────────────────
// 原代码：`chk('螺柱与 PCB 安装孔同轴', true, ...)` —— 无条件通过。
// 下面 4 个坏样本证明现在这条真的在看坐标。
{
  const bw = PLAN.boardMm.w, bh = PLAN.boardMm.h;
  const co = PLAN.posts.map((p) => ({ x: p.x + bw / 2, y: p.y - bh / 2 }));

  // 15a. 螺柱与孔整体偏移 1mm ⇒ 必须红
  const shifted = makeOutDir(goodParts(), {
    drillHoles: co.map((h) => ({ x: h.x + 1, y: h.y })),
  });
  const r1 = runGate(shifted);
  check('★ 螺柱与 PCB 安装孔同轴：错位 1mm → exit 1', r1.code === 1, `exit=${r1.code}`);
  check('★ 螺柱与 PCB 安装孔同轴：错位 → 指出对不上的坐标', /对不上|同轴/.test(r1.out));
  rmSync(shifted, { recursive: true, force: true });

  // 15b. 钻孔只少一个孔 ⇒ 必须红（数量不一致）
  const fewer = makeOutDir(goodParts(), { drillHoles: co.slice(0, 3) });
  const r2 = runGate(fewer);
  check('★ 钻孔少一个孔 → exit 1', r2.code === 1, `exit=${r2.code}`);
  rmSync(fewer, { recursive: true, force: true });

  // 15c. 外壳声明「支撑柱」但钻孔里真有 Ø3.2 孔 ⇒ 必须红（两边说法矛盾）
  // ⚠ 必须显式传 drillHoles：不传的话默认逻辑看到 postSource==='fallback'
  //   就会造一个空钻孔文件，于是这个坏样本根本没坏 —— 测试自己把自己写绿了。
  const lying = makeOutDir(goodParts(), {
    planOverride: { postSource: 'fallback' },
    drillHoles: co,
  });
  const r3 = runGate(lying);
  check('★ 声称无孔但钻孔里有孔 → exit 1', r3.code === 1, `exit=${r3.code}`);
  check('★ 矛盾 → 指出两边不一致', /不一致|矛盾/.test(r3.out));
  rmSync(lying, { recursive: true, force: true });

  // 15d. 完全没有 Gerber.zip ⇒ 必须红（读不到 ≠ 通过）
  const noDrill = makeOutDir(goodParts(), { noDrill: true });
  const r4 = runGate(noDrill);
  check('★ 没有钻孔文件 → exit 1（未验证不等于通过）', r4.code === 1, `exit=${r4.code}`);
  check('★ 没有钻孔文件 → 说明读不到', /读不到|未验证/.test(r4.out));
  rmSync(noDrill, { recursive: true, force: true });

  // 15e. 阳性对照：支撑柱 + 钻孔确实没有 Ø3.2 孔 ⇒ 必须绿
  const okFallback = makeOutDir(goodParts(), {
    planOverride: { postSource: 'fallback', postCount: 4 },
    sectionOverride: 'query: section(base, z=3.500): loops=10 area=234.0480 perim=297.6574',
  });
  const r5 = runGate(okFallback);
  check('支撑柱 + 钻孔无 Ø3.2 孔 → exit 0', r5.code === 0,
    `exit=${r5.code} ${r5.out.trim().split('\n').pop()}`);
  rmSync(okFallback, { recursive: true, force: true });
}

// ── 16. ★★ 开口开在对面墙（±Y 镜像）→ 必须 exit 1 ───────────────────
// 这是审计抓到的最高危缺陷：`planCutouts` 里 ±Y 墙名接反
// （dT 是到 PCB 上边的距离，对应的是模型 **+Y** 墙，但代码配给了 -Y）。
// 后果：洞开在对面墙上，线插不进去，外壳直接作废。
// 而原来的闸门拿 plan 自己的 cx 去比 outerMm/2 —— 永远成立，30/30 全绿。
// 实测命中 17/213 个产物目录。
//
// 这条样本构造方式：PnP 说 USB1 在 -Y 墙，但 proof 里开口开在 +Y 墙。
{
  const H = PLAN.boardMm.h;
  // 换算（务必按这条来，别再拍脑袋）：
  //   modelY = pcbY + H/2
  //   要元件贴近 **-Y** 墙（modelY = -H/2）⇒ pcbY = -H（PCB 下边）
  //   要元件贴近 **+Y** 墙（modelY = +H/2）⇒ pcbY = 0（PCB 上边）
  // 元件离 -Y 墙 2mm ⇒ modelY = -H/2 + 2 ⇒ pcbY = -H + 2
  const pnpRows = [{ des: 'USB1', x: PLAN.boardMm.w / 2, y: -H + 2 }];
  // 开口却开在 +Y 墙 ⇒ 镜像错位
  const mirrored = {
    des: 'USB1', side: '+Y', distToEdge: 2.0,
    cx: 0, cy: +PLAN.outerMm.h / 2, cz: 5.8,
    sx: 9.5, sy: 8.0, sz: 4.1, width: 9.5, height: 4.1,
  };
  const d = makeOutDir(goodParts(), { cutouts: [mirrored], pnpRows });
  const r = runGate(d);
  check('★ 开口开在对面墙（±Y 镜像）→ exit 1', r.code === 1, `exit=${r.code}`);
  check('★ 镜像 → 指出应为哪面墙', /开口在正确的墙上/.test(r.out) && /应为/.test(r.out),
    r.out.split('\n').find((l) => /正确的墙上/.test(l)) || '(无相关输出)');
  rmSync(d, { recursive: true, force: true });

  // 阳性对照：同一个 PnP，开口开在正确的那面墙（-Y）⇒ 必须绿
  const correct = {
    des: 'USB1', side: '-Y', distToEdge: 2.0,
    cx: 0, cy: -PLAN.outerMm.h / 2, cz: 5.8,
    sx: 9.5, sy: 8.0, sz: 4.1, width: 9.5, height: 4.1,
  };
  const d2 = makeOutDir(goodParts(), { cutouts: [correct], pnpRows });
  const r2 = runGate(d2);
  check('同 PnP 开在正确墙 → exit 0', r2.code === 0,
    `exit=${r2.code} ${r2.out.trim().split('\n').pop()}`);
  rmSync(d2, { recursive: true, force: true });
}

// ── 天线朝外（用户 2026-12-07 硬规则）────────────────────────────────
//
// 这一组要证明三件事，缺一条就等于没检：
//   1. 天线端贴在板边 ⇒ 绿（不能因为新判据把好板判红）
//   2. 天线埋在板中间 ⇒ 红（这正是实测两块 ESP32 板的状态：13.6 / 14.37mm）
//   3. 板上明明有模组、却判不出天线位置 ⇒ 红（不许沉默放过）
//
// 模组几何按封装查表：ESP32-C3-WROOM-02，焊盘中心→天线端 13.10mm（EDA OBJ 实测）。
// 天线朝向：rot=0 时朝 +Y（即 pcbY=0 那条板边）。
{
  const W = PLAN.boardMm.w, H = PLAN.boardMm.h;
  const FP = 'BULETM-SMD_ESPRESSIF_ESP32-C3-WROOM-02-N4-4MB';
  const DEV = 'ESP32-C3-WROOM-02-N4';
  // dPad = -y（到 +Y 边的距离）；tipToEdge = dPad − 13.10

  // ① 天线齐边：dPad = 12.60 ⇒ tipToEdge = −0.5（悬出 0.5mm，Espressif 推荐）
  {
    const rows = [{ des: 'U1', device: DEV, footprint: FP, rot: 0, x: W / 2, y: -12.60 }];
    const d = makeOutDir(goodParts(), { pnpRows: rows, cutouts: [] });
    const r = runGate(d);
    check('天线端悬出板边 → exit 0', r.code === 0,
      `exit=${r.code} ${r.out.trim().split('\n').filter((l) => /天线/.test(l)).join(' ')}`);
    rmSync(d, { recursive: true, force: true });
  }

  // ② 天线埋在板内 13.6mm：dPad = 26.70 ⇒ tipToEdge = +13.6（实测板A 的真实数值）
  {
    const rows = [{ des: 'U1', device: DEV, footprint: FP, rot: 0, x: W / 2, y: -26.70 }];
    const d = makeOutDir(goodParts(), { pnpRows: rows, cutouts: [] });
    const r = runGate(d);
    check('★ 天线 U1 朝外（朝 -Y）：埋在板内 13.6mm → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 天线 U1 朝外（朝 -Y）：指出埋深', /天线 U1 朝外/.test(r.out) && /13\.6/.test(r.out),
      r.out.split('\n').find((l) => /天线/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // ③ 有模组但封装不在几何表里 ⇒ 必须红（「判不出」不许当「通过」）
  {
    const rows = [{ des: 'U1', device: 'ESP32-SOMETHING', footprint: 'ESP32-WROOM-NEW', rot: 0, x: W / 2, y: -12.6 }];
    const d = makeOutDir(goodParts(), { pnpRows: rows, cutouts: [] });
    const r = runGate(d);
    check('★ 天线 U1 朝向可判定：模组封装不在几何表 → exit 1（不许沉默）', r.code === 1, `exit=${r.code}`);
    check('★ 天线 U1 朝向可判定：说来由', /无法判定|几何表/.test(r.out),
      r.out.split('\n').find((l) => /天线/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }
}

// ── 16b. ★ base 的尺寸/体积/内腔 4 类判据各来一个反例 ──────────────
//
// 为什么补这一组：目标要求「每条判据都必须有『会红』的反例自测」。
// 补之前实测：35 条 chk 断言里 **14 条没有任何反例**，其中就包括
// `base 宽/高/厚 = 规划值` 这四条**结构性尺寸**判据。
//
// 后果很具体：如果 `_enclosure-verify.mjs` 把 `p.size[0]` 读成 `p.size[1]`、
// 或把容差写成 `<= 1e9`，套件照样全绿 —— 而外壳尺寸错了，打出来装不上。
// lid 那 7 项正是因为这个理由被补过（见上一节注释），现在轮到 base。
//
// 每条都给一个**单点坏值**，红了能直接定位到哪一项。
{
  const badBases = [
    ['有 base 部件', (p) => { delete p.base; }, /有 base 部件/],
    ['base 宽 = 规划值', (p) => { p.base.size[0] += 1.5; }, /base 宽 = 规划值/],
    ['base 高 = 规划值', (p) => { p.base.size[1] += 1.5; }, /base 高 = 规划值/],
    ['base 厚 = 规划值', (p) => { p.base.size[2] += 1.5; }, /base 厚 = 规划值/],
    ['base 底面在 z=0', (p) => { p.base.bbox_min[2] = 1.5; }, /base 底面在 z=0/],
    ['base 体积量级正确（±25%，只抓结构性错误）', (p) => { p.base.volume *= 2; }, /base 体积量级正确/],
  ];

  for (const [label, mutate, wantInOut] of badBases) {
    const p = goodParts();
    mutate(p);
    const d = makeOutDir(p);
    const r = runGate(d);
    check(`★ ${label} 被改坏 → exit 1`, r.code === 1, `exit=${r.code}`);
    check(`★ ${label} → 指出是哪一项`, wantInOut.test(r.out),
      r.out.split('\n').find((l) => /base/.test(l)) || '(无 base 相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 截面环数读不到 ⇒ 必须红，不许当成「0 个螺柱，正好对上 0 个孔」。
  // 这是「读不到输入不许沉默」的形状：缺 section 行时 loops 无从计算。
  {
    const d = makeOutDir(goodParts(), { sectionOverride: null });
    const r = runGate(d);
    check('★ 缺 section 自查行 → exit 1（环数读不到不许沉默）', r.code === 1, `exit=${r.code}`);
    check('★ 缺 section 行 → 说明读不到',
      /螺柱截面环数可读|section/.test(r.out),
      r.out.split('\n').find((l) => /螺柱|section/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 内腔高度不够 ⇒ 必须红（装不进去）
  {
    const d = makeOutDir(goodParts(), { planOverride: { innerZMm: 1.0 } });
    const r = runGate(d);
    check('★ 内腔高度不够 → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 内腔不够 → 指出容不下',
      /内腔高度容得下最高器件/.test(r.out),
      r.out.split('\n').find((l) => /内腔/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 用了回退默认高度 ⇒ 必须红（「没实测」不等于「通过」）
  {
    const d = makeOutDir(goodParts(), { planOverride: { usedFallback: true } });
    const r = runGate(d);
    check('★ 最高器件高度用了回退 → exit 1（没实测 ≠ 通过）', r.code === 1, `exit=${r.code}`);
    check('★ 回退 → 指出非实测',
      /最高器件高度已实测/.test(r.out),
      r.out.split('\n').find((l) => /回退|实测/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 产物文件缺失 / 过小 ⇒ 必须红（交不出东西就是没交付）
  {
    const d = makeOutDir(goodParts(), { noStep: true });
    const r = runGate(d);
    check('★ 产物 enclosure.step 存在：缺文件 → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 产物 enclosure.step 存在：指出不存在',
      /enclosure\.step 存在/.test(r.out),
      r.out.split('\n').find((l) => /step/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }
  {
    const d = makeOutDir(goodParts(), { smallFiles: true });
    const r = runGate(d);
    check('★ 产物 enclosure.step 非空：文件过小 → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 产物 enclosure.step 非空：指出字节数不足',
      /非空/.test(r.out) && /B </.test(r.out),
      r.out.split('\n').find((l) => /非空/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 选墙依据必须是 rotation（不是「猜的」）。
  // 这条为什么必须有反例：如果它写成 `wallSource === 'rotation' || true`、
  // 或漏读这个字段，那么一个**靠猜**推出的墙面照样通过 ——
  // 而墙面猜错 = USB-C 开口开在没有插头的墙上 = **用户插不进去**。
  // 这正是用户报的原始问题（「USB 方向反了」）的同一类错误。
  {
    // 样本必须**完备**，否则它红的不是我们要验的那一项：
    //
    // ① `footprint` 不能省 —— USB-C 判据靠它分流；缺了就退回「最近墙」分支，
    //    「选墙依据必须是 rotation」那条根本不会被执行（`if (isUsbC && rotOk)`）。
    // ② `rot` 必须让腔口真的朝 +Y。闸门 L318：`ang = (rot - 90) mod 360`，
    //    ang=90 ⇒ +Y。**rot=0 的腔口朝 -Y**，所以我第一版（rot 默认 0 + side '+Y'）
    //    必然红 —— 那是样本错，不是闸门错。
    // ③ `cy` 必须精确落在墙上：`|c.cy - halfH| < 0.01`，halfH = outerMm.h/2。
    const halfH = PLAN.outerMm.h / 2;
    const halfW = PLAN.outerMm.w / 2;   // cx 取 0（用不到），留着便于以后改墙
    void halfW;
    const goodCut = [{
      des: 'USB1',
      footprint: 'USB-C_SMD-TYPE-C-31-M-12_1',
      side: '+Y', distToEdge: 5.66, wallSource: 'rotation',
      cx: 0, cy: halfH, cz: 6.55,
      sx: 9.5, sy: 8, sz: 4.1, width: 9.5, height: 4.1,
    }];
    // PnP 行：rot=180 ⇒ 腔口朝 +Y，与 goodCut.side 一致。
    // x/y 从 cutout 的模型坐标反推（modelX = pcbX − W/2，modelY = pcbY + H/2）。
    const goodRows = [{
      des: 'USB1',
      device: 'USB-C', footprint: 'USB-C_SMD-TYPE-C-31-M-12_1', rot: 180,
      x: 0 + PLAN.boardMm.w / 2,
      y: halfH - PLAN.boardMm.h / 2,
    }];

    // 先确认好样本是绿的（否则下面的红不是这条造成的）
    const dOk = makeOutDir(goodParts(), { cutouts: goodCut, pnpRows: goodRows });
    const rOk = runGate(dOk);
    check('★ 选墙依据 rotation 的好样本通过', rOk.code === 0,
      `exit=${rOk.code}` + (rOk.code ? ' ' + rOk.out.split('\n').filter((l) => /✗/.test(l)).join(' | ').slice(0, 200) : ''));
    rmSync(dOk, { recursive: true, force: true });

    // 坏值：把 wallSource 改成 'guess'（其余全对）
    const badCut = [{ ...goodCut[0], wallSource: 'guess' }];
    const d = makeOutDir(goodParts(), { cutouts: badCut, pnpRows: goodRows });
    const r = runGate(d);
    check('★ USB1 选墙依据标注为 rotation：写成 guess → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ USB1 选墙依据标注为 rotation：指出应为 rotation',
      /选墙依据/.test(r.out),
      r.out.split('\n').find((l) => /选墙依据|rotation/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // ★ 切向对齐：开口在正确的墙上、但沿墙方向挪 20mm ⇒ 必须红。
  //
  // 这条防的是什么：`enclosure.mjs` 里切向坐标来自
  //   const along = (side === '+X' || side === '-X') ? my : mx;
  // 把 my/mx 写反，开口就沿墙偏 20+mm，而**法向判据完全看不出来**
  // （它只查「在不在正确的墙上」）。本仓库犯过同类错（±Y 墙名接反，30/30 全绿）。
  {
    // 基准：切向对齐的好样本必须过
    const good = [{
      des: 'USB1', footprint: 'USB-C_SMD-TYPE-C-31-M-12_1',
      side: '+Y', distToEdge: 5.66, wallSource: 'rotation',
      cx: 0, cy: PLAN.outerMm.h / 2, cz: 6.55,
      sx: 9.5, sy: 8, sz: 4.1, width: 9.5, height: 4.1,
    }];
    const rows = [{
      des: 'USB1', device: 'USB-C', footprint: 'USB-C_SMD-TYPE-C-31-M-12_1',
      rot: 180, x: 0 + PLAN.boardMm.w / 2, y: PLAN.outerMm.h / 2 - PLAN.boardMm.h / 2,
    }];
    const dOk = makeOutDir(goodParts(), { cutouts: good, pnpRows: rows });
    const rOk = runGate(dOk);
    check('★ USB1 开口与连接器切向对齐（沿墙方向）：好样本通过', rOk.code === 0,
      `exit=${rOk.code}` + (rOk.code
        ? ' ' + rOk.out.split('\n').filter((l) => /✗/.test(l)).join(' | ').slice(0, 180) : ''));
    rmSync(dOk, { recursive: true, force: true });

    // 坏样本 A：cutout 切向挪 +20mm（模拟 my/mx 写反）
    const shifted = [{ ...good[0], cx: 20 }];
    const dA = makeOutDir(goodParts(), { cutouts: shifted, pnpRows: rows });
    const rA = runGate(dA);
    check('★ USB1 开口与连接器切向对齐（沿墙方向）：偏 20mm → exit 1', rA.code === 1, `exit=${rA.code}`);
    check('★ USB1 开口与连接器切向对齐（沿墙方向）：指出切向偏差',
      /切向偏|切向对齐/.test(rA.out),
      rA.out.split('\n').find((l) => /切向/.test(l)) || '(无相关输出)');
    rmSync(dA, { recursive: true, force: true });

    // 坏样本 B：cutout 切向跨度收窄到 8.0mm（< 连接器 8.94）
    const narrow = [{ ...good[0], sx: 8.0, width: 8.0 }];
    const dB = makeOutDir(goodParts(), { cutouts: narrow, pnpRows: rows });
    const rB = runGate(dB);
    check('★ USB1 开口切向跨度覆盖连接器：跨度 8.0mm < 8.94mm → exit 1', rB.code === 1, `exit=${rB.code}`);
    check('★ USB1 开口切向跨度覆盖连接器：指出覆盖不了',
      /跨度覆盖|覆盖连接器/.test(rB.out),
      rB.out.split('\n').find((l) => /跨度/.test(l)) || '(无相关输出)');
    rmSync(dB, { recursive: true, force: true });
  }
}

// ── 17. ★ lid 的 8 项判据各来一个反例 ────────────────────────────────
//
// 为什么单独补这一组：闸门里这 8 项是 `for (const name of ['base','lid'])`
// 循环出来的，而反例此前**只针对 base 造过**。lid 走同一段代码，却从未被喂过坏值。
//
// 后果很具体：lid 判定整段被改坏（比如把 lid 的字段读错成 base 的、或某条 chk
// 的索引写错），套件照样全绿 —— 盖子不水密 / 尺寸不对 / 部件缺失，全都拦不住。
//
// 每条都给一个**单点坏值**（只改 lid 的一个字段），这样红了就能定位到是哪一项。
{
  const badLids = [
    ['lid 水密', (p) => { p.lid.watertight = false; }, /lid 水密/],
    ['lid 无非流形边', (p) => { p.lid.non_manifold_edges = 3; }, /lid 无非流形边/],
    ['lid 无边界边', (p) => { p.lid.boundary_edges = 2; }, /lid 无边界边/],
    ['lid 无退化面', (p) => { p.lid.degenerate_faces = 5; }, /lid 无退化面/],
    ['lid 单连通', (p) => { p.lid.components = 2; }, /lid 单连通/],
    ['lid 宽 = 规划值', (p) => { p.lid.size[0] += 1.5; }, /lid 宽 = 规划值/],
    ['lid 高 = 规划值', (p) => { p.lid.size[2] += 1.5; }, /lid 高 = 规划值/],
  ];

  // ★ base 的网格类 5 项：与 lid 同一段 `for (const name of ['base','lid'])` 代码。
  //
  // 为什么必须单独补：`badLids` 那 7 项是**只针对 lid** 造的。
  // base 的 水密/非流形/边界/退化/单连通 **从来没有被喂过坏值** ——
  // 如果循环的 base 分支被改坏（比如 `p` 取错、索引写错），
  // 套件照样全绿，而 **base 是承重件**：它不水密/有非流形边，全都拦不住。
  //
  // 反例覆盖率闸门（test/negative-coverage.mjs）在收紧匹配后把这条暴露出来 ——
  // 之前用宽松的「反向包含」规则，一直被蒙过去。
  const badBaseMesh = [
    ['base 水密', (p) => { p.base.watertight = false; }, /base 水密/],
    ['base 无非流形边', (p) => { p.base.non_manifold_edges = 3; }, /base 无非流形边/],
    ['base 无边界边', (p) => { p.base.boundary_edges = 2; }, /base 无边界边/],
    ['base 无退化面', (p) => { p.base.degenerate_faces = 5; }, /base 无退化面/],
    ['base 单连通', (p) => { p.base.components = 2; }, /base 单连通/],
  ];

  for (const [label, mutate, wantInOut] of badBaseMesh) {
    const p = goodParts();
    mutate(p);
    const d = makeOutDir(p);
    const r = runGate(d);
    check(`★ ${label} 被改坏 → exit 1`, r.code === 1, `exit=${r.code}`);
    check(`★ ${label} → 指出是哪一项`, wantInOut.test(r.out),
      r.out.split('\n').find((l) => /base/.test(l)) || '(无 base 相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  for (const [label, mutate, wantInOut] of badLids) {
    const p = goodParts();
    mutate(p);
    const d = makeOutDir(p);
    const r = runGate(d);
    check(`★ ${label} 被改坏 → exit 1`, r.code === 1, `exit=${r.code}`);
    check(`★ ${label} → 指出是哪一项`, wantInOut.test(r.out),
      r.out.split('\n').find((l) => /lid/.test(l)) || '(无 lid 相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 缺 lid 整个部件 ⇒ 必须红，且不许因为「lid 那 8 项被 continue 跳过」而变绿。
  // 这条防的是：`if (!p) continue;` 让 8 项判据全被跳过，只剩「有 lid 部件」一条在拦。
  {
    const p = goodParts();
    delete p.lid;
    const d = makeOutDir(p);
    const r = runGate(d);
    check('★ 缺 lid 部件 → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 缺 lid 部件 → 指出没有 lid', /有 lid 部件|没有 lid/.test(r.out),
      r.out.split('\n').find((l) => /lid/.test(l)) || '(无 lid 相关输出)');
    rmSync(d, { recursive: true, force: true });
  }
}

// ── 18. 计数自洽：结论行必须用运行时计数，不许写死 ──────────────────
//
// 上一版这里数的是**源码里 `check(` 出现几次**，而循环会把它展开成更多条运行时断言
// （lid 那组一条 check 跑 7 次）—— 源码计数 ≠ 断言数，量错了对象。
// 它的第二条断言还去正则 `/17 组坏样本/`，结果命中的是**它自己写的注释**：
// 检查「有没有写死旧数字」的代码，本身把旧数字写进了源码。
//
// 现在改成：`check()` 自己累加 `ranAssertions`，结论行直接用。
// 于是「忘了改常量」这件事**结构上不可能发生**。
{
  // 这里原本有三条检查「结论行的数字来自运行时计数」的断言。
  // **已删除**，理由是它们连踩三次自指陷阱，且失败模式不可靠：
  //   ① 正则查 `/17 组坏样本/` → 命中了「禁止写死 17 组」的**注释**；
  //   ② 源码 indexOf 切片 → 锚点命中了「说明这条判据」的**注释**；
  //   ③ 改用行窗口 → 4 行不够（`${ranAssertions}` 在第 5 行），
  //      6 行又把「console.log 0 处」判成异常（findIndex 命中行与假设不同）。
  //
  // 根因不是「还没调对」，而是方法形状不对：要检查「结论行的数字从哪来」，
  // 而检查它的代码必然在同一文件里，检查用的字符串总和被测文本纠缠。
  //
  // 为什么不留着：一条时红时绿、还带取样窗口自检的断言，
  // 只会教人忽略它 —— 正是 AGENTS.md 警告的「一半情况都红的闸门只会教人忽略」。
  //
  // 为什么删掉是安全的：结论行直接引用 `ranNegatives` / `ranAssertions`，
  // 而它们由 `check()` 自己累加 —— 「数字来自运行时」这件事**结构上已成立**。
  // 想让它撒谎只能改成写死数字，那样每次加断言都会与实测不符，人一眼可见。
  // 能自证的结构 > 脆弱的自证断言。
  //
  // 保留下面这一条：它防「一条断言都没跑也算通过」，判据简单且不自指。
  check('★ 运行时确实播下了断言', ranAssertions > 0 && ranNegatives > 0,
    `断言 ${ranAssertions} 条 / 反例 ${ranNegatives} 条 / 期望结论行含 ${ranNegatives} 与 ${ranAssertions}`);
}

console.log('');
if (fails) {
  console.error(`✗ 自证失败 ${fails} 项 —— 这个闸门分辨不出好坏`);
  process.exit(1);
}
// 有断言因为**没量成**（子进程超时）而跳过 ⇒ 本次结论不成立，退 2。
// 不许把它算成「通过」：那样一台过载的机器会让这个自证闸门永远绿。
if (envFaults) {
  console.error(`✗ ${envFaults} 条断言因超时没量成 —— 本次自证结论不成立（不是失败，是没量成）`);
  console.error('  等并行构建结束后重跑；不要再压机器上同时跑 47 道闸门。');
  process.exit(2);
}
// 结论行的数字来自运行时计数（`check()` 自己累加），不写死、不引用常量。
// 这样「加了断言但忘了改结论行」结构上不可能发生。
console.log('外壳自证闸门自测：全部符合预期（好样本通过，'
  + `${ranNegatives} 条 ★ 反例全部被抓，共 ${ranAssertions} 条断言，`
  + '含 lid 8 项 / 天线埋入 / 极性未知三类反例）');
process.exit(0);
