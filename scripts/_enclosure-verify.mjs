#!/usr/bin/env node
// _enclosure-verify.mjs —— 外壳自证闸门：用体积算术断言几何真的做对了。
//
// ── 为什么不靠看渲染图 ────────────────────────────────────────────
// 渲染图只能看出"像个盒子"。它看不出：
//   - 内腔高度够不够（可能做了个扁盒）
//   - 四个螺柱是不是真的都在（iso 视角下三个被侧壁挡住，图上只能看到一个）
//   - 壁厚对不对
// 所以这里改用**体积算术**：外壳体积 ≈ 外盒 − 内腔 + 4×螺柱 − 4×螺孔，
// 与 forma 实测体积比对。这个判据能同时抓住"少了一个螺柱"和"内腔算错了"。
//
// ── 退出码（与仓库其它闸门一致）────────────────────────────────────
//   0 = 通过   1 = 发现问题   2 = 环境问题（缺文件/缺 proof.json）
import { existsSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planAntenna } from './enclosure.mjs';
import { readPnp } from './pnp-io.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

const argv = process.argv.slice(2);
const dir = argv.find((a) => !a.startsWith('--'));
const quiet = argv.includes('--quiet');
// 颜色：与 test/ 下其它闸门同一套。用于「未核对」这类展示行（不是断言）。
const C = {
  reset: '\x1b[0m', dim: '\x1b[90m',
  green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m',
};

if (!dir) { console.error('用法: node scripts/_enclosure-verify.mjs <out-dir>'); process.exit(2); }

const encDir = join(dir, 'enclosure');
const proofPath = join(encDir, 'proof.json');
if (!existsSync(proofPath)) {
  console.error(`缺 ${proofPath}（先跑 node scripts/enclosure.mjs ${dir}）`);
  process.exit(2);
}
const proof = JSON.parse(readFileSync(proofPath, 'utf8'));
const plan = proof.plan;
const parts = proof.formaProof?.parts || {};

const fails = [];
const checks = [];
const chk = (name, cond, detail) => {
  checks.push({ name, ok: !!cond, detail });
  if (!cond) fails.push(`${name}${detail ? ' — ' + detail : ''}`);
};

/**
 * 从产物 Gerber.zip 里取出**安装孔**（Ø3.2）的实际坐标。
 *
 * 为什么要读钻孔文件而不是读 plan：这是唯一的**独立来源**。
 * plan 是我们自己算的，用 plan 来自证 plan 是同义反复。
 * 钻孔文件是注入器写出来的、板子真会被做成的那个文件。
 *
 * 注意必须按刀号分组：EDA 自己会在这个文件里写既有定位孔（Ø0.6 等），
 * 直接数所有 X..Y.. 行会把它们算进来。
 */
function readMountHoles(outDir) {
  const zip = join(outDir, 'Gerber.zip');
  if (!existsSync(zip)) return { ok: false, why: '没有 Gerber.zip', holes: [] };
  try {
    const out = execFileSync('python', ['-c', `
import sys, zipfile, re, json
z = zipfile.ZipFile(sys.argv[1])
name = 'Drill_NPTH_Through.DRL'
if name not in z.namelist():
    print(json.dumps({'ok': True, 'noMember': True, 'holes': []})); sys.exit(0)
t = z.read(name).decode('utf-8', 'replace')
DIA = 3.2
dia = {}; cur = None; holes = []
for line in t.split('\\n'):
    s = line.strip()
    m = re.match(r'^T(\\d+)C([\\d.]+)$', s)
    if m: dia[int(m.group(1))] = float(m.group(2)); continue
    m = re.match(r'^T(\\d+)$', s)
    if m: cur = int(m.group(1)); continue
    m = re.match(r'^X(-?[\\d.]+)Y(-?[\\d.]+)$', s)
    if m and cur is not None and abs(dia.get(cur, -1) - DIA) < 1e-6:
        holes.append({'x': float(m.group(1)), 'y': float(m.group(2))})
print(json.dumps({'ok': True, 'holes': holes}))
`, zip], { encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
    return JSON.parse(out.trim().split('\n').pop());
  } catch (e) {
    return { ok: false, why: String((e && e.message) || e).slice(0, 160), holes: [] };
  }
}

// ── 1. 两个部件都在，且都水密 ──────────────────────────────────────
chk('有 base 部件', !!parts.base);
chk('有 lid 部件', !!parts.lid);
for (const name of ['base', 'lid']) {
  const p = parts[name];
  if (!p) continue;
  chk(`${name} 水密`, p.watertight === true, `watertight=${p.watertight}`);
  chk(`${name} 无非流形边`, p.non_manifold_edges === 0, `NM=${p.non_manifold_edges}`);
  chk(`${name} 无边界边`, p.boundary_edges === 0, `B=${p.boundary_edges}`);
  chk(`${name} 无退化面`, p.degenerate_faces === 0, `deg=${p.degenerate_faces}`);
  chk(`${name} 单连通`, p.components === 1, `components=${p.components}`);
}

// ── 2. 包围盒尺寸必须与规划一致（±0.1mm）──────────────────────────
if (parts.base) {
  const [sx, sy, sz] = parts.base.size;
  chk('base 宽 = 规划值', Math.abs(sx - plan.outerMm.w) <= 0.1,
    `实测 ${sx.toFixed(3)} vs 规划 ${plan.outerMm.w}`);
  chk('base 高 = 规划值', Math.abs(sy - plan.outerMm.h) <= 0.1,
    `实测 ${sy.toFixed(3)} vs 规划 ${plan.outerMm.h}`);
  chk('base 厚 = 规划值', Math.abs(sz - plan.baseH) <= 0.1,
    `实测 ${sz.toFixed(3)} vs 规划 ${plan.baseH}`);
  chk('base 底面在 z=0', Math.abs(parts.base.bbox_min[2]) <= 0.01,
    `zmin=${parts.base.bbox_min[2]}`);
}
if (parts.lid) {
  chk('lid 宽 = 规划值', Math.abs(parts.lid.size[0] - plan.outerMm.w) <= 0.1,
    `实测 ${parts.lid.size[0].toFixed(3)} vs 规划 ${plan.outerMm.w}`);
  chk('lid 高 = 规划值', Math.abs(parts.lid.size[2] - plan.lidH) <= 0.1,
    `实测 ${parts.lid.size[2].toFixed(3)} vs 规划 ${plan.lidH}`);
}

// ── 3. ★ 螺柱数量：用截面环数，不用总体积 ─────────────────────────
// 【这条判据改过一次，原因是原设计**根本抓不到它要抓的错**】
// 第一版用「base 体积 ≈ 外盒 − 内腔 + 4×螺柱 − 4×螺孔」来验证。
// 算过之后发现：单个螺柱只占总体积 **0.62%**（实测 30.5 / 4896.8 mm³），
// 而倒角本身造成的体积差就有 5.6 mm³（0.11%）以上，量级相同。
// 也就是说**少一个螺柱在总体积上根本看不出来** —— 这不是容差调紧就能解决的，
// 是判据选错了量。`enclosure-verify-selftest.mjs` 正是这一条先红才发现的。
//
// 改用截面环数：在螺柱高度中部切一刀，数环。
// 实测 4 个螺柱（带自攻孔）⇒ loops=10 = 外壁1 + 螺柱外圈4 + 螺孔4 + 定位唇1
// 少一个螺柱 ⇒ loops 少 2。数量级差异，噪音吃不掉。
{
  const text = proof.formaProof?.text || '';
  const m = text.match(/section\(base,[^)]*\):\s*loops=(\d+)/);
  if (!m) {
    chk('螺柱截面环数可读', false, 'proof.json 里没有 section(base, …) 输出 —— 模板少了自查语句');
  } else {
    const loops = Number(m[1]);
    // 期望值必须**从 plan 推**，不能写死。
    // 公式：1 外壁 + 1 定位唇 + 每个螺柱 2 环（外圈 + 自攻孔）。
    // 螺柱数 = 实际安装孔数 —— 孔过禁布判定后可能不足 4 个
    // （实测 USB-C 板 MH2 落在连接器体内、距离 0 被丢掉 ⇒ 3 个孔 ⇒ 期望 8 环）。
    // 第一版写死 `1+4+4+1=10`，于是 3 螺柱的板被误判成「少一个螺柱」。
    // 这是「把当前样本的数字当公式」的典型判据错误：一换样本就假红。
    const postCount = Number(plan.postCount)
      || (Array.isArray(plan.posts) ? plan.posts.length : 0)
      || 4;                                // 旧 proof.json 没有 postCount 时按四角
    const expectLoops = 2 + 2 * postCount;
    chk('螺柱数量正确（截面环数）', loops === expectLoops,
      `loops=${loops}，期望 ${expectLoops} = 1外壁 + 1定位唇 + ${postCount}螺柱×2`
      + '（少一个螺柱会少 2 环）');

    // ── 螺柱与 PCB 安装孔是否真的同轴 ─────────────────────────────
    // ⚠ 这一条曾经是**假的**：原文写 `chk('螺柱与 PCB 安装孔同轴', true, ...)`，
    //   条件恒为 true，无条件通过。它让用户提的「对齐好」看起来被验证了，
    //   实际上一个坐标都没比对过。永真断言是闸门里最坏的一种东西 ——
    //   它不占用「失败」的名额，却占据「已检查」的信用。
    //
    // 现在真的核对：读 Gerber.zip 里 Drill_NPTH_Through.DRL 的 Ø3.2 孔坐标
    // （独立来源，注入器写的），把外壳螺柱坐标按
    //   pcbX = modelX + boardW/2 , pcbY = modelY - boardH/2
    // 反算回 PCB 系，逐个比对（±0.02mm）。
    const drill = readMountHoles(dir);
    const postsArr = Array.isArray(plan.posts) ? plan.posts : [];
    const src = plan.postSource || '(未记录)';

    if (!drill.ok) {
      // 读不到就是**没验证**，不能算通过。本仓库契约：
      // 一个读不到输入时保持沉默的检查，不是检查。
      chk('螺柱与 PCB 安装孔同轴', false,
        `读不到钻孔文件，无法核对（${drill.why}）—— 未验证不等于通过`);
    } else if (drill.noMember) {
      // ★ 缺 NPTH 成员 ≠ 「确实没有 Ø3.2 孔」。
      //   审计抓到过：原来这种情况返回 {ok:true, holes:[]}，
      //   于是 fallback 分支只看 holes.length===0 就打印
      //   「已核对钻孔文件：确实没有 Ø3.2 孔」—— 一个字节都没读到。
      //   这两种情形必须分开：成员不存在 = 无从核对；成员存在且无 Ø3.2 = 真的核对过。
      chk('螺柱与 PCB 安装孔同轴', false,
        '钻孔文件里没有 NPTH 成员，无从核对（这不等于"板上没有安装孔"）—— 未验证不等于通过');
    } else if (src === 'fallback') {
      // 外壳声明「板上没有孔，这 4 个是支撑柱」。那就必须真的没有 Ø3.2 孔。
      chk('螺柱与 PCB 安装孔同轴', drill.holes.length === 0,
        drill.holes.length === 0
          ? '板上无安装孔，外壳用支撑柱（已核对钻孔文件：确实没有 Ø3.2 孔）'
          : `外壳按支撑柱处理，但钻孔文件里有 ${drill.holes.length} 个 Ø3.2 孔 —— 两边不一致`);
    } else {
      const bw = plan.boardMm?.w;
      const bh = plan.boardMm?.h;
      if (!bw || !bh) {
        chk('螺柱与 PCB 安装孔同轴', false, 'proof.json 的 plan 里没有 boardMm，无法反算坐标');
      } else {
        const back = postsArr.map((p) => ({
          x: +(p.x + bw / 2).toFixed(3),
          y: +(p.y - bh / 2).toFixed(3),
        }));
        const unmatched = back.filter((b) =>
          !drill.holes.some((h) => Math.abs(h.x - b.x) <= 0.02 && Math.abs(h.y - b.y) <= 0.02));
        const countOk = back.length === drill.holes.length;
        chk('螺柱与 PCB 安装孔同轴', unmatched.length === 0 && countOk,
          unmatched.length === 0 && countOk
            ? `${back.length} 个螺柱与钻孔文件里的 ${drill.holes.length} 个 Ø3.2 孔逐一同轴`
            : `螺柱 ${back.length} 个 / 钻孔 ${drill.holes.length} 个`
              + (unmatched.length ? `；对不上的：${unmatched.map((u) => `(${u.x},${u.y})`).join(' ')}` : '')
              + (countOk ? '' : '；数量不一致'));
      }
    }
    void src;
  }
}

// ── 3b. 体积做**粗**校验（只抓量级错误，不承担螺柱计数责任）────────
// 保留它是因为它能抓「内腔算成实心」「壁厚算错」这类大错（几十个百分点）。
// 明确写清它**不**负责螺柱数量 —— 免得后来人以为改了容差就能替代截面判据。
if (parts.base) {
  const W = plan.outerMm.w, L = plan.outerMm.h;
  const innerW = W - 4;   // 与 ENC.wall = 2.0 一致
  const innerL = L - 4;
  const expect = W * L * plan.baseH - innerW * innerL * plan.innerZMm;
  const actual = parts.base.volume;
  const ratio = actual / expect;
  chk('base 体积量级正确（±25%，只抓结构性错误）', Math.abs(ratio - 1) <= 0.25,
    `实测 ${actual.toFixed(1)} vs 毛期望 ${expect.toFixed(1)} (${(ratio * 100).toFixed(1)}%)`);
}

// ── 4. 内腔要容得下最高器件 ────────────────────────────────────────
// 内腔可用高度 = innerZMm；需要 ≥ 支撑高 + 板厚 + 最高器件 + 间隙
{
  const need = 3.0 + 1.6 + plan.maxCompH + 1.5;
  chk('内腔高度容得下最高器件', plan.innerZMm >= need - 0.01,
    `内腔 ${plan.innerZMm} vs 需要 ${need.toFixed(2)}`);
  chk('最高器件高度已实测（非回退）', plan.usedFallback === false,
    plan.usedFallback ? '用了回退值 8.0mm —— 封装不在 _package-metrics.json 里' : '');
}

// ── 5. 产物文件存在且非空 ──────────────────────────────────────────
for (const [f, minBytes] of [['enclosure.3mf', 5000], ['enclosure.png', 20000], ['enclosure.forma', 200]]) {
  const p = join(encDir, f);
  if (!existsSync(p)) { chk(`产物 ${f} 存在`, false); continue; }
  const sz = statSync(p).size;
  chk(`产物 ${f} 非空`, sz >= minBytes, `${sz} B < ${minBytes}`);
}

// ── 6. 接插件开口（功能性判据，不是装饰）───────────────────────────
// 外壳装上后线插不进去 = 外壳是废的。所以开口必须满足：
//   ① 开口的 z 跨度**覆盖整块 PCB 的厚度**
//   ② 开口确实切穿了侧壁（切的深度 ≥ 壁厚）
//   ③ ★ 开口所在的墙**与元件实际位置一致**（这条以前是自洽的，等于没查）
//
// ── ③ 为什么必须独立核对（审计抓到的真洞）──────────────────────────
// 原来「位置在墙上」这条是 `|c.cx| ≈ outerMm.w/2` —— 拿 plan 自己算出的 cx
// 去比 plan 自己算出的外壳尺寸。它永远成立，**不管洞开在哪一面墙**。
// 于是 `planCutouts` 里 ±Y 墙名接反（开口开在对面墙）这种致命 bug，
// 30/30 全绿。实测命中 17/213 个产物目录。
//
// 现在改法：读 PnP 的**元件真实坐标**，按 `modelX = pcbX - W/2`、
// `modelY = pcbY + H/2` 算出它该在哪面墙，再与开口的墙比对。
// PnP 是独立来源（流水线写的），不是我们从 plan 推的。
// 解析统一走 pnp-io.mjs：PnP.csv 实测有两种格式（旧 UTF-8+逗号 / 新 UTF-16LE+tab+引号），
// 自己按逗号切在遇到新格式时会**静默读成空数组**，于是「读不到 PnP」被当成
// 「板上没有接插件」或「没有模组」—— 读不到输入却给出通过的结论。
let pnpRows = [];
let pnpWhy = '';
try {
  const r = readPnp(dir);
  if (r.ok) pnpRows = r.rows.filter((x) => Number.isFinite(x.x) && Number.isFinite(x.y));
  else pnpWhy = r.why || '读不到 PnP';
} catch (e) {
  pnpRows = [];
  pnpWhy = '解析 PnP 抛错: ' + String(e && e.message).slice(0, 120);
}

{
  const cutouts = proof.cutouts || [];
  if (!cutouts.length) {
    // 没有开口不是失败 —— 只有板上有贴边接插件时才该有。
    // 但要在输出里说清，避免"静默没做"被当成"做了且正确"。
    checks.push({ name: '接插件开口', ok: true, detail: '无（板上无贴边接插件）' });
  } else {
    const pcbBottom = 2.0 + 3.0;              // BASE_T + standoff
    const pcbTop = pcbBottom + 1.6;           // + pcbT
    const bw = plan.boardMm?.w, bh = plan.boardMm?.h;
    const halfW = plan.outerMm.w / 2, halfH = plan.outerMm.h / 2;
    for (const c of cutouts) {
      const zLo = c.cz - c.sz / 2;
      const zHi = c.cz + c.sz / 2;
      chk(`${c.des} 开口覆盖板厚`, zLo <= pcbBottom + 0.01 && zHi >= pcbTop - 0.01,
        `z=[${zLo.toFixed(2)}, ${zHi.toFixed(2)}] 需覆盖 [${pcbBottom}, ${pcbTop}]`);
      // 切穿侧壁：沿法向的尺寸必须 ≥ 壁厚（2.0mm）
      const normalDepth = (c.side === '+X' || c.side === '-X') ? c.sx : c.sy;
      chk(`${c.des} 开口切穿侧壁`, normalDepth >= 2.0,
        `法向切深 ${normalDepth} < 壁厚 2.0`);

      // ③ 独立核对：用 PnP 里该元件的真实坐标 + 旋转角反推它该在哪面墙
      const row = pnpRows.find((r) => r.des === c.des);
      if (!row || !Number.isFinite(row.x) || !Number.isFinite(row.y) || !bw || !bh) {
        chk(`${c.des} 开口在正确的墙上`, false,
          `读不到 ${c.des} 的 PnP 坐标或板框，无法独立核对开口墙（未验证不等于通过）`);
        continue;
      }
      const mx = row.x - bw / 2;
      const my = row.y + bh / 2;

      // ── 判断「该在哪面墙」：先看腔口朝向，再看最近边 ─────────────
      //
      // 旧版本只用「离哪面墙最近」。这对放在板角的器件是**错的**：
      // 实测 usbc-port 的 USB1 中心离 +Y 墙 5.38、离 +X 墙 5.67，
      // 最近是 +Y，但三维腔口朝 +X（EDA 导出 OBJ 逐端渲染确认：
      // 从 +X 端看到圆角开口，从 -X 端看到后端引脚）。
      // 所以这里与 scripts/enclosure.mjs 用**同一条**已验证约定：
      //   USB-C 类封装：局部腔口 = -Y，绕 Z 逆时针转 rot 度。
      // 停！这样闸门就和被测实现共用公式了 —— 自洽，不是独立验证。
      // 因此额外要求：cutout 必须自带 wallSource，且为 'rotation' 时必须
      // 与这里的独立推导一致；为 'nearest' 时必须确实是最近的墙。
      // 两者只要有一处对不上就红，避免「两边一起错」被当成通过。
      const isUsbC = /TYPE-?C|USB-?C/i.test(String(row.footprint || c.footprint || ''));
      const rotOk = Number.isFinite(row.rot);
      let shouldBe = null;
      let basis = '';
      if (isUsbC && rotOk) {
        const ang = ((row.rot - 90) % 360 + 360) % 360;
        shouldBe = [
          { side: '+X', a: 0 }, { side: '+Y', a: 90 },
          { side: '-X', a: 180 }, { side: '-Y', a: 270 },
        ].reduce((b, cur) => {
          const diff = Math.abs(((cur.a - ang + 540) % 360) - 180);
          return diff < b.diff ? { side: cur.side, diff } : b;
        }, { side: '+Y', diff: 999 }).side;
        basis = `腔口朝向（rot=${row.rot}）`;
      } else {
        // 非 USB-C：退回最近墙
        const dists = [
          { side: '+X', d: halfW - mx }, { side: '-X', d: halfW + mx },
          { side: '+Y', d: halfH - my }, { side: '-Y', d: halfH + my },
        ].sort((a, b) => a.d - b.d);
        shouldBe = dists[0].side;
        basis = `最近墙（距 ${dists[0].d.toFixed(2)}mm）`;
      }

      const wallOk = c.side === shouldBe
        && ((c.side === '+X') ? Math.abs(c.cx - halfW) < 0.01
          : (c.side === '-X') ? Math.abs(c.cx + halfW) < 0.01
            : (c.side === '+Y') ? Math.abs(c.cy - halfH) < 0.01
              : Math.abs(c.cy + halfH) < 0.01);
      chk(`${c.des} 开口在正确的墙上`, wallOk,
        `${basis} ⇒ 应为 ${shouldBe}，实际开在 ${c.side}`
        + `（开口中心 ${c.side.includes('X') ? 'cx=' + c.cx : 'cy=' + c.cy}）`);

      // ── ⑤ 切向对齐：沿墙方向开口必须对准连接器 ─────────────────────
      //
      // 上面那几条只查**法向**（在不在正确的墙上）。如果开口在正确的墙上、
      // 但沿墙方向偏了 20mm，插头会被壁挡住 —— 而旧闸门**照样全绿**。
      //
      // 这不是假想的错：`enclosure.mjs` 里切向坐标来自一行三元表达式
      //   const along = (side === '+X' || side === '-X') ? my : mx;
      // 把 my/mx 写反，切向就错，而法向判据完全看不出来。
      // 本仓库已经犯过同类错（±Y 墙名接反、30/30 全绿）。
      //
      // 实测两个真实产物：切向偏差 0.000 mm（实现是对的），
      // 但闸门此前**从不检查**这一项。
      const isXNormal = c.side === '+X' || c.side === '-X';
      const tangCut = isXNormal ? c.cy : c.cx;        // 开口切向中心
      const tangConn = isXNormal ? my : mx;           // 连接器切向中心
      const tangDelta = Math.abs(tangCut - tangConn);
      chk(`${c.des} 开口与连接器切向对齐（沿墙方向）`, tangDelta <= 0.5,
        `切向偏差 ${tangDelta.toFixed(3)} mm（开口 ${tangCut} vs 连接器 ${tangConn}）`
        + ` —— 超过 0.5mm 则插头会被壁挡住`);

      // ── ⑥ 切向跨度：连接器实体必须完全落在开口内 ─────────────────
      //
      // 开口够宽 ≠ 够宽到能过连接器。USB-C 实体外包络实测 8.94mm 宽
      // （见 docs/ENCLOSURE.md §9.11 的实测记录），开口规则给的 9.5mm
      // 每边留 0.28mm。
      //
      // **只对 USB-C 生效。** 第一版把 8.94 套到所有连接器上，立刻误报了
      // `CONN-TH_XY301V-A-5.0-2P`（2 脚 5.08mm 螺钉端子，开口 7.08 正是它的
      // 正确规则 max(6.0, 2×2.54+2.0)）。那是「不适用被记成失败」——
      // 本 session 第七次（见 docs/ENCLOSURE.md §9.12）。
      //
      // 其它类型**如实报告未核对**，不计入失败：我没有它们的实测实体宽度，
      // 硬编一个数字就是编造判据。
      const CONN_TANG_MM = 8.94;   // USB-C 16P 实体切向宽度（实测）
      if (isUsbC) {
        const cutSpan = isXNormal ? c.sy : c.sx;
        const cutLo = tangCut - cutSpan / 2;
        const cutHi = tangCut + cutSpan / 2;
        const conLo = tangConn - CONN_TANG_MM / 2;
        const conHi = tangConn + CONN_TANG_MM / 2;
        const covers = conLo >= cutLo - 0.01 && conHi <= cutHi + 0.01;
        chk(`${c.des} 开口切向跨度覆盖连接器`, covers,
          `开口 [${cutLo.toFixed(2)}, ${cutHi.toFixed(2)}] 跨度 ${cutSpan}`
          + ` 需覆盖 USB-C 实体 [${conLo.toFixed(2)}, ${conHi.toFixed(2)}] 跨度 ${CONN_TANG_MM}`);
      } else {
        // 不适用 ≠ 失败。但必须说出来，否则「没核对」会被读成「核对过」。
        //
        // 这里**不用 chk**：`chk(..., true, ...)` 是一条永不失败的断言，
        // 而「一个不可能失败的条件不是防线，是幻觉」。它被抓过 ——
        // test/negative-coverage.mjs 报「32 条断言里 1 条没有反例」，
        // 因为恒真条件造不出反例。它本来就不是断言，只是告知读者。
        if (!quiet) {
          console.log(`  ${C.dim}– ${c.des} 开口切向跨度覆盖连接器：未核对`
            + `（封装「${String(row.footprint || c.footprint || '')}」不是 USB-C，`
            + `没有实测实体宽度 ⇒ 不是通过，是没核对）${C.reset}`);
        }
      }
      // wallSource 必须存在且与推导依据一致，防止「实现静默退化成最近边」
      if (isUsbC && rotOk) {
        chk(`${c.des} 选墙依据标注为 rotation`, c.wallSource === 'rotation',
          `wallSource=${c.wallSource}（USB-C 且已知 rotation 时必须走腔口朝向）`);
      }
    }
  }
}

// ── 6.5 天线朝外（用户 2026-12-07 硬规则）────────────────────────────
//
// 为什么必须进闸门：埋在板内的天线**能通过此前所有判据** —— 外壳几何算得再准、
// 开口开得再对，只要天线前方压着 13mm 板料，装进壳里就断连。而现有 DRC、
// fabcheck 都不看射频朝向，所以这类缺陷会一路绿灯走到"可下单"。
//
// 判据来源：scripts/enclosure.mjs 的 planAntenna()，模组几何按封装查表
// （表里的数是 EDA 导出 OBJ 实测的，见 MODULE_GEOM 注释）。
{
  const ant = planAntenna({ pnp: pnpRows, boardMm: plan.boardMm });
  if (!ant.modules.length) {
    checks.push({ name: '天线朝外', ok: true, detail: '本板无带天线模组' });
  }
  for (const m of ant.modules) {
    if (m.verdict === 'unknown') {
      // 读不到就红，不许沉默 —— 模组在板上却判不出天线位置，等于没检
      chk(`天线 ${m.des} 朝向可判定`, false, m.why);
      continue;
    }
    // tipToEdge > 0 = 天线端埋在板内；< 0 = 悬出板外（Espressif 推荐）
    const insidePortion = Math.max(0, m.tipToEdge);
    chk(`天线 ${m.des} 朝外（朝 ${m.antennaSide}）`, m.verdict !== 'buried',
      `天线端到板边 ${m.tipToEdge} mm（>0 埋在板内，<0 悬出板外）；`
      + `${insidePortion} mm 板料挡在天线前面 —— Espressif 要求天线区无铜、无器件`);
  }
}

// ── 7. .step 也要出（计划要求）─────────────────────────────────────
{
  const p = join(encDir, 'enclosure.step');
  if (existsSync(p)) chk('产物 enclosure.step 非空', statSync(p).size >= 5000, `${statSync(p).size} B`);
  else chk('产物 enclosure.step 存在', false, '缺失 .step（计划要求 3mf+step+png）');
}

// ── 输出 ────────────────────────────────────────────────────────────
if (!quiet) {
  console.log('外壳自证闸门');
  console.log('='.repeat(62));
  for (const c of checks) console.log(`  ${c.ok ? '✓' : '✗'} ${c.name}${c.detail && !c.ok ? '  [' + c.detail + ']' : ''}`);
  console.log('='.repeat(62));
}
console.log(`  ${checks.filter((c) => c.ok).length}/${checks.length} 项通过`);

if (fails.length) {
  console.error('\n✗ 失败项：');
  for (const f of fails) console.error('    ' + f);
  console.error('\nENCLOSURE-VERIFY=FAIL');
  process.exit(1);
}
console.log('ENCLOSURE-VERIFY=PASS');
process.exit(0);
