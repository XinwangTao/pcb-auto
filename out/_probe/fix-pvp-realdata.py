"""更新 polygon-vertex-parse 闸门：单元测试改用 EDA 探针 dump 出的真实数组。

## 为什么必须换

上一版闸门用「假想的两种格式 A/B」验证，都通过 —— 但**真实的格式是第三种**：
`[x0, y0, 'L', x1, y1, x2, y2, ...]`（开头一对 + 一个 'L' + 之后连续坐标对）。

所以那个单元测试**验的是一个我想象的格式**，不是真实数据。
这正是「在假样本上验证等于没验证」。

## 新单元测试用真实数组

来自 EDA 探针 `out/_probe/r29-poly-raw.json`（2026-12-08T06:0x 实跑）：
- `81ca202538ba8bf3e35` arrLen=337, types={number:336, string:1}
  first12 = [650.145, -209.726, "L", 648.835, -209.767, ...]
- `49a3e8d5c80dc72ae35` arrLen=19, types={number:18, string:1}
  first12 = [162.183, -2674.172, "L", 162.183, -2685.982, ...]

判据：新算法对这两个真实数组算出的 bbox，必须**远小于**旧算法算出的。
旧算法给出 919x919 级，新算法应给出几十 mil 级。
"""
import io

P = 'test/polygon-vertex-parse.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 静态判据改成检查新写法
OLD1 = """const hasStep = /const step = hasCmd \\? 3 : 2;/.test(code);
const hasStepLoop = /for \\(let i = 0; i \\+ 1 < vidx\\.length; i \\+= step\\)/.test(code);
// 找旧的 i++ 写法（在 vidx 上遍历、且步长写死 ++）
const oldLoop = /for \\(let i = 0; i < vidx\\.length - 1; i\\+\\+\\)/.test(code);

check('① 顶点遍历按格式选步长（hasCmd ? 3 : 2）',
  hasStep && hasStepLoop && !oldLoop,
  hasStep && hasStepLoop && !oldLoop
    ? '步长显式，旧 i++ 写法已清除'
    : `hasStep=${hasStep} hasStepLoop=${hasStepLoop} oldLoop=${oldLoop}`);"""

NEW1 = """// 正确写法：先滤掉字符串，剩下的数字每两两一组。
const hasFilter = /for \\(const v of vidx\\) \\{/.test(code);
const hasPairLoop = /for \\(let i = 0; i \\+ 1 < nums\\.length; i \\+= 2\\)/.test(code);
// 两种错法都不许留
const oldIpp = /for \\(let i = 0; i < vidx\\.length - 1; i\\+\\+\\)/.test(code);
const oldStep = /const step = hasCmd \\? 3 : 2;/.test(code);

check('① 顶点解析：滤掉字符串后数字每两两一组（不许 i++ / 不许 hasCmd?3:2）',
  hasFilter && hasPairLoop && !oldIpp && !oldStep,
  hasFilter && hasPairLoop && !oldIpp && !oldStep
    ? '正确写法在位；两种错法都已清除'
    : `filter=${hasFilter} pairLoop=${hasPairLoop} oldIpp=${oldIpp} oldStep=${oldStep}`);"""
assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② 单元判据换成真实数组
OLD2 = """// ── ② 单元：两种格式都必须解析出真实 bbox ──────────────────────────
// 这是真正的回归测试：把「正确公式」和「旧公式」都跑一遍，验证它们对格式 B 的差异。
const CORNERS = [[600, -250], [640, -250], [640, -210], [600, -210]];
const TRUE_BOX = [600, -250, 640, -210];

const parseByStep = (arr) => {
  const hasCmd = arr.some((x) => typeof x === 'string');
  const step = hasCmd ? 3 : 2;
  const vx = [], vy = [];
  for (let i = 0; i + 1 < arr.length; i += step) {
    const px = arr[i], py = arr[i + 1];
    if (typeof px === 'number' && typeof py === 'number'
      && Number.isFinite(px) && Number.isFinite(py)) {
      vx.push(px); vy.push(py);
    }
  }
  return vx.length >= 3
    ? [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)]
    : null;
};

const parseOldWay = (arr) => {
  const vx = [], vy = [];
  for (let i = 0; i < arr.length - 1; i++) {
    if (typeof arr[i] === 'number' && typeof arr[i + 1] === 'number') {
      vx.push(arr[i]); vy.push(arr[i + 1]);
    }
  }
  return vx.length >= 3
    ? [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)]
    : null;
};

const fmtA = [];
CORNERS.forEach(([x, y], i) => { if (i > 0) fmtA.push('L'); fmtA.push(x, y); });
const fmtB = CORNERS.flat();

const eq = (a, b) => a && b && a.every((v, i) => v === b[i]);

const aOk = eq(parseByStep(fmtA), TRUE_BOX);
const bOk = eq(parseByStep(fmtB), TRUE_BOX);
// 旧公式对格式 A 碰巧正确、对格式 B 错 —— 这个「一半对」正是它能长期潜伏的原因
const oldA = eq(parseOldWay(fmtA), TRUE_BOX);
const oldB = eq(parseOldWay(fmtB), TRUE_BOX);

check('② 新公式对两种格式都解析出真实 bbox',
  aOk && bOk,
  `格式A=${aOk ? '✓' : '✗'} 格式B=${bOk ? '✓' : '✗'}（真实 bbox ${JSON.stringify(TRUE_BOX)}）`);

check('②b 旧公式在格式 B 上确实错（证明这条闸门有区分力）',
  oldA === true && oldB === false,
  `旧公式 格式A=${oldA ? '✓碰巧对' : '✗'} 格式B=${oldB ? '✓' : '✗错'}`
  + `${oldA && !oldB ? ' —— 一半对正是它潜伏的原因' : ''}`);"""

NEW2 = """// ── ② 单元：用 **EDA 探针 dump 出的真实数组** 验证 ────────────────────
//
// ★ 上一版用的是「我想象的两种格式」，都通过 —— 但真实格式是第三种。
//   在想象出来的样本上验证，等于没验证。
//
// 真实数组来自 out/_probe/r29-poly-raw.json（EDA 直接 dump，2026-12-08T06:0x）：
//   e35: arrLen=337 types={number:336,string:1}
//        first12 = [650.145,-209.726,"L",648.835,-209.767,647.53,-209.89,...]
//   e35-of-49a3: arrLen=19 types={number:18,string:1}
//        first12 = [162.183,-2674.172,"L",162.183,-2685.982,162.189,-2685.982,...]
//
// 判据：新算法算出的 bbox 尺寸必须**远小于**旧算法（旧的是 900+ mil 级假盒子）。
const REAL_E35 = [650.145, -209.726, 'L', 648.835, -209.767, 647.53, -209.89,
  646.235, -210.095, 644.956, -210.381, 643.697];
const REAL_NPTH = [162.183, -2674.172, 'L', 162.183, -2685.982, 162.189, -2685.982,
  162.189, -2697.793, 111.007, -2697.793, 111.007];

const parseNew = (arr) => {
  const nums = [];
  for (const v of arr) if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
  const vx = [], vy = [];
  for (let i = 0; i + 1 < nums.length; i += 2) { vx.push(nums[i]); vy.push(nums[i + 1]); }
  return vx.length >= 3
    ? [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)]
    : null;
};
const parseOldIpp = (arr) => {
  const vx = [], vy = [];
  for (let i = 0; i < arr.length - 1; i++) {
    if (typeof arr[i] === 'number' && typeof arr[i + 1] === 'number') {
      vx.push(arr[i]); vy.push(arr[i + 1]);
    }
  }
  return vx.length >= 3
    ? [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)]
    : null;
};
const parseOldStep = (arr) => {
  const step = arr.some((x) => typeof x === 'string') ? 3 : 2;
  const vx = [], vy = [];
  for (let i = 0; i + 1 < arr.length; i += step) {
    if (typeof arr[i] === 'number' && typeof arr[i + 1] === 'number') {
      vx.push(arr[i]); vy.push(arr[i + 1]);
    }
  }
  return vx.length >= 3
    ? [Math.min(...vx), Math.min(...vy), Math.max(...vx), Math.max(...vy)]
    : null;
};
const wid = (b) => (b ? Math.max(b[2] - b[0], b[3] - b[1]) : null);

const nE35 = parseNew(REAL_E35);
const nNpth = parseNew(REAL_NPTH);
const oE35i = parseOldIpp(REAL_E35);
const oE35s = parseOldStep(REAL_E35);

// 新算法：两个真实数组的 bbox 都必须是「小尺寸」（< 200 mil）
const newOk = nE35 && nNpth && wid(nE35) < 200 && wid(nNpth) < 200;
// 旧算法：必须给出 ≥ 400 mil 的假大盒子（证明闸门有区分力）
const oldIppBad = oE35i && wid(oE35i) >= 400;
const oldStepBad = oE35s && wid(oE35s) >= 400;

check('② 新算法对真实数组给出小 bbox（< 200 mil）',
  !!newOk,
  `e35: ${JSON.stringify(nE35)} 宽=${wid(nE35)}mil；`
  + `npth: ${JSON.stringify(nNpth)} 宽=${wid(nNpth)}mil`);

check('②b 旧算法对同一真实数组给出 ≥400 mil 假盒子（证明有区分力）',
  oldIppBad && oldStepBad,
  `旧i++ 宽=${wid(oE35i)}mil；旧step3 宽=${wid(oE35s)}mil`);"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：单元测试用真实 dump 数组，静态判据改查新写法')
