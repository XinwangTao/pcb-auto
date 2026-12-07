#!/usr/bin/env node
/**
 * _place-d14b.js —— 给闭环步进驱动板生成显式摆放表（_placement）。
 *
 * 为什么不用自动布局：实测 2026-12-05 同一块板（51 器件 / 59 网络）跑
 * `startAutoLayout` 得到 layoutState=TIMEOUT，然后 outlineFit 报
 * 「焊盘有 1855 mil 落在板框之外」——自动布局超时后器件会留在乱摆的位置。
 * pipeline3.js 里已有 `_placement` 的通道（显式摆放会整段跳过自动布局），
 * 那就用它：摆放由这里确定，可复核、可重放。
 *
 * 单位：mil，笛卡尔，y 向上，原点在板中心（与 getState_X/Y 同口径）。
 * 尺寸：logs/d14b-fpsize.json 是 eda.lib_Footprint.getGeometry 逐料号实测的
 * 封装包围盒（不是按封装名估的：0603 电阻 115×58 与 0603 电容 119×66 实测就不同）。
 *
 * 用法：node scripts/_place-d14b.js [--write]
 *   不带 --write 只打印与自检，不改设计文件。
 * 退出码：0 摆放自检通过 / 1 自检不通过 / 2 输入问题
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DESIGN = path.join(ROOT, 'designs/d14b-stepper-closed-loop.json');
const SIZES = path.join(ROOT, 'logs/d14b-fpsize.json');
const REPORT = path.join(ROOT, 'logs/d14b-placement-report.json');

const CLR = 60;          // 器件之间最小间隙（mil）
const EDGE = 40;         // 器件到板边最小距离（mil）
const GRID = 40;         // 自动找位步长

const design = JSON.parse(fs.readFileSync(DESIGN, 'utf8'));
const BW = design.boardWidthMil, BH = design.boardHeightMil;

// ── 两个坐标系，别混 ────────────────────────────────────────────────────
// 作者坐标（内部布局推算用）：以**板中心**为原点，x∈[-W/2,W/2]、y∈[-H/2,H/2]。
//   人想"左带/右带/贴下沿"时用这个更直观。
// 板内坐标（写进设计文件给流水线用）：X∈[0,W]、Y∈[-H,0]。
//   依据：pipeline3.js:2881 `createPolygon(['R', 0, 0, bw0, bh0, 0, 0])`，
//   而 R 模式的 (x,y) 是矩形**左上角** ⇒ 笛卡尔上板子占 X[0,W]、Y[-H,0]，**不居中**。
//   第一版按居中坐标写，实测 _run.json 报 padOffBoard{left:1677, top:1280}
//   —— 正好是 (1800-123) 与 (1400-120)，即整块板偏移了 (-W/2,-H/2)。
//   而那次的 placement 仍然自报 "moved 55/55, maxErrMil 0"：流水线只核对器件到没到
//   指定坐标，不核对那个坐标在不在板上。所以坐标系写错必须自己在这里兜住。
const AX0 = -BW / 2, AX1 = BW / 2, AY0 = -BH / 2, AY1 = BH / 2;   // 作者坐标
const X0 = 0, X1 = BW, Y0 = -BH, Y1 = 0;                          // 板内坐标
const toBoardX = (x) => Math.round(x + BW / 2);
const toBoardY = (y) => Math.round(y - BH / 2);

if (!fs.existsSync(SIZES)) { console.error('缺 ' + SIZES + '（先跑 scripts/_probe-fpsize.js）'); process.exit(2); }
const sizeRaw = JSON.parse(fs.readFileSync(SIZES, 'utf8')).value || [];
const FP = new Map(sizeRaw.map((s) => [s.lcsc, s]));
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'designs/_catalog.json'), 'utf8'));
const FP_meta = (l) => CATALOG.parts.find((p) => p.lcsc === l) || {};
for (const c of design.components) {
  if (!FP.has(c.lcsc)) { console.error('缺封装尺寸: ' + c.des + '=' + c.lcsc); process.exit(2); }
}

// ── 手工摆放（有功能理由的那些）─────────────────────────────────────────
// 分带依据写在每条注释里；没写理由的位置，判据就只剩"不重叠"，那不是设计。
const HAND = {
  // 【左带·电机功率级】大电流回路越短越好，且必须远离 3.3V 数字区。
  J2: { x: -1620, y: 300, rot: 90, why: '电机四线端子贴左边缘，双绞线最短' },
  U2: { x: -1150, y: 300, rot: 0, why: 'TMC2209 紧邻电机端子，OA/OB 四根功率线平均最短' },
  R1: { x: -1150, y: 40, rot: 0, why: 'A 相采样电阻在 BRA 正下方，单独下地' },
  R2: { x: -880, y: 40, rot: 0, why: 'B 相采样电阻与 A 相分开，避免共地耦合' },
  C4: { x: -1120, y: 510, rot: 0, why: 'CPO-CPI 22nF 必须是芯片旁最短回路' },
  C5: { x: -1300, y: 510, rot: 0, why: 'VCP-SS 100nF 贴 VS 脚' },
  C6: { x: -920, y: 510, rot: 0, why: '5VOUT 2.2uF 低 ESR，就近接地' },
  C7: { x: -880, y: 300, rot: 0, why: 'VS 高频去耦' },
  // 【右带·电源变换】24V 从右边缘进，TVS/储能/开关级/电感顺着往板内走。
  J1: { x: 1620, y: -300, rot: 90, why: '24V 输入端子贴右边缘' },
  D1: { x: 1300, y: -640, rot: 0, why: 'TVS 紧贴输入端，先于一切器件吸收浪涌' },
  C1: { x: 1080, y: -1080, rot: 0, why: '220uF/50V 母线储能，靠近输入端与芯片 VIN' },
  U1: { x: 900, y: -300, rot: 0, why: 'LM2596 本体居中，VIN 朝右接母线、OUT 朝左接电感' },
  D2: { x: 760, y: -680, rot: 0, why: '续流肖特基紧贴开关节点' },
  L1: { x: 280, y: -320, rot: 0, why: '33uH 紧接开关节点，输出侧即 3.3V' },
  C2: { x: -450, y: -330, rot: 0, why: '220uF 在电感输出侧' },
  C3: { x: -780, y: -330, rot: 0, why: '3.3V 高频去耦贴着输出' },
  // 【底带·主控】天线必须悬出板边，否则 ESP32-S3 的板载天线四周是铜，射频直接废掉。
  //   rot=180 让天线朝 -Y（板下沿）。悬出量按实测口径反推：
  //   rot=180 时器件 y 方向占 [cy-650, cy+365]，板下沿 -1400，
  //   取 cy=-1011 ⇒ 器件最低点 -1661，悬出 261 mil（与 mic 板验证过的 261.5 同量级）。
  U4: { x: 0, y: -1011, rot: 180, why: 'ESP32-S3 天线悬出板下沿 261 mil' },
  // 【中部】编码器必须在电机轴心正上方，故放在板中心；磁铁与板中心同心。
  U3: { x: 0, y: 200, rot: 0, why: 'MT6701 置于板中心：装到电机尾部时磁铁与板中心同心' },
  SW2: { x: -1500, y: -700, rot: 0, why: '拨码开关放左侧靠板边，装壳后手指可拨' },
  U5: { x: 1100, y: 800, rot: 0, why: 'CAN 收发器靠 CAN 端子与主控之间' },
  // 【顶带·对外接口】全部沿上边缘一排，插拔不受板上器件阻挡。
  H1: { x: -1000, y: 1270, rot: 0, why: '扩展 10P 排针贴顶边' },
  J3: { x: -100, y: 1270, rot: 0, why: '外部 STEP/DIR 输入贴顶边' },
  J4: { x: 700, y: 1270, rot: 0, why: 'CAN 端子贴顶边' },
  J5: { x: 1400, y: 1270, rot: 0, why: '调试串口贴顶边，与 CAN 分开避免插错' },
  // 【状态灯】
  LED1: { x: 1620, y: 950, rot: 0, why: '电源灯在右上角，远离功率级' },
  LED2: { x: 1620, y: 780, rot: 0, why: '状态灯在电源灯上方' },
};

// 自动找位的小器件：给一个"应该离谁近"的锚点，位置由求解器选（不重叠、在板内）。
// 每个锚点都说清为什么在那儿——锚点本身就是电气理由，具体坐标不是。
const AUTO = {
  R3: { near: [-420, 120], why: '编码器 SDA 上拉，靠 U3 A 脚' },
  R4: { near: [-420, 240], why: '编码器 SCL 上拉，靠 U3 B 脚' },
  C8: { near: [220, 120], why: '编码器 100nF 去耦贴 VDD' },
  C9: { near: [220, 240], why: '编码器 2.2uF 储能贴 VDD' },
  R5: { near: [560, -620], why: 'EN 10k 上拉贴 U4 EN 脚' },
  C10: { near: [560, -760], why: 'EN 2.2uF 延时电容贴 EN' },
  R6: { near: [560, -880], why: 'BOOT 10k 上拉贴 U4 IO0' },
  SW1: { near: [560, -1000], why: 'BOOT 按键靠板下沿，装壳后可按下' },
  C11: { near: [720, -560], why: 'U4 主去耦 10uF' },
  C12: { near: [720, -680], why: 'U4 去耦 100nF' },
  C13: { near: [880, -680], why: 'U4 去耦 100nF（第二颗）' },
  // 拨码的四组「串阻 + 上拉」必须贴着 SW2，否则串阻就失去意义。
  R7: { near: [-1650, -450], why: 'SPREAD 串阻贴 SW2' },
  R8: { near: [-1250, -450], why: 'SPREAD 上拉贴 SW2' },
  R9: { near: [-1650, -650], why: 'MS1 串阻贴 SW2' },
  R10: { near: [-1250, -650], why: 'MS1 上拉贴 SW2' },
  R11: { near: [-1650, -850], why: 'MS2 串阻贴 SW2' },
  R12: { near: [-1250, -850], why: 'MS2 上拉贴 SW2' },
  R13: { near: [-1100, -1050], why: 'MODE_CL 串阻贴 SW2' },
  R14: { near: [-900, -1050], why: 'MODE_CL 上拉贴 SW2' },
  R15: { near: [-1000, 470], why: 'DRV_EN 上拉贴 U2 ENN（上电默认关断）' },
  R16: { near: [-800, 250], why: 'STEP 下拉贴 U2 STEP' },
  R17: { near: [1250, 950], why: 'CAN 120R 终端跨 CANH-CANL，靠端子' },
  C14: { near: [1250, 700], why: 'CAN 收发器 100nF' },
  R18: { near: [-450, 1120], why: 'STEP 外部串阻 1k 靠输入端子' },
  R19: { near: [-450, 980], why: 'STEP 外部下拉 10k，钉死悬空电平' },
  R20: { near: [-250, 1120], why: 'DIR 外部串阻 1k 靠输入端子' },
  R21: { near: [-250, 980], why: 'DIR 外部下拉 10k' },
  R22: { near: [-50, 1120], why: 'EN 外部串阻 1k 靠输入端子' },
  R23: { near: [-50, 980], why: 'EN 外部下拉 10k' },
  R24: { near: [300, 400], why: '单线 UART 的 1k 串阻，在 U2 与 U4 之间' },
  R25: { near: [1500, 950], why: '电源灯限流' },
  R26: { near: [1500, 780], why: '状态灯限流' },
};
// ── 名义坐标 → 实际板框的等比缩放 ────────────────────────────────────────
// 下面 HAND / AUTO 里的坐标是按 NOM_W×NOM_H 这一个口径手工调的（分带、贴边、间距都在里面）。
// 板框一旦改大，直接把同样的数字铺到一个更大的板上，器件会全挤在中间、四边留出大片空地 ——
// 那既没有"贴边给连接器"的作用，也仍然没有布线通道。所以按比例缩放：相对排布不变，
// 间隙等比放大。这不是"美化"，是为了让布线器有多余通道可用。
const NOM_W = 3600, NOM_H = 2800;
const SX = BW / NOM_W, SY = BH / NOM_H;
const sx = (v) => Math.round(v * SX);
const sy = (v) => Math.round(v * SY);
if (SX !== 1 || SY !== 1) console.log(`名义 ${NOM_W}x${NOM_H} → 实际 ${BW}x${BH}，坐标缩放 x${SX.toFixed(3)} y${SY.toFixed(3)}`);

function rectOf(des, lcsc, x, y, rot) {
  const fp = FP.get(lcsc);
  const [a, b, c, d] = fp.bbox; // minX,minY,maxX,maxY（相对封装原点）
  let pts = [[a, b], [c, b], [c, d], [a, d]];
  const r = ((Number(rot) || 0) % 360 + 360) % 360;
  const T = { 0: ([u, v]) => [u, v], 90: ([u, v]) => [-v, u], 180: ([u, v]) => [-u, -v], 270: ([u, v]) => [v, -u] }[r];
  if (!T) throw new Error('非 90 度倍数的旋转未实现: ' + r);
  pts = pts.map(T);
  const xs = pts.map((p) => p[0] + x), ys = pts.map((p) => p[1] + y);
  return { des, x, y, rot: r, minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}
const overlap = (A, B) => !(A.maxX + CLR <= B.minX || B.maxX + CLR <= A.minX || A.maxY + CLR <= B.minY || B.maxY + CLR <= A.minY);
const inside = (R) => R.minX >= AX0 + EDGE && R.maxX <= AX1 - EDGE && R.minY >= AY0 + EDGE && R.maxY <= AY1 - EDGE;

const placed = [];
const problems = [];

for (const c of design.components) {
  if (!HAND[c.des]) continue;
  const h = HAND[c.des];
  placed.push(rectOf(c.des, c.lcsc, sx(h.x), sy(h.y), h.rot));
}

// 手工摆放互相之间的冲突必须报出来，不能悄悄挪 —— 挪了就不是我定的功能带。
for (let i = 0; i < placed.length; i++) {
  for (let j = i + 1; j < placed.length; j++) {
    if (overlap(placed[i], placed[j])) problems.push('手工位重叠: ' + placed[i].des + ' × ' + placed[j].des);
  }
}
// 【手工位置也必须查板框】这一条是补上的：原来 inside() 只作用于自动找位的器件，
// 于是手工位可以静静地摆到板外而工具照样报「自检通过」—— 一个对最危险的那批
// 位置保持沉默的检查等于没有检查。唯一允许出界的只有天线模组（它就是靠悬出板边工作）。
const OVERHANG_OK = { U4: 'ESP32-S3 天线悬出板下沿，靠这个悬出量才能工作' };
// 连接器/排针**本来就该贴边**：插头要从板边插进来。它们用 0 边距（不许出界），
// 其余器件仍要 40 mil。一刀切 40 mil 会把每个连接器都判成"摆到板外"，
// 那种闸门只会教人把检查关掉。
const ioDes = new Set(design.components
  .filter((c) => /连接器|排针|接线端子/.test(String(FP_meta(c.lcsc).role || '')))
  .map((c) => c.des));
const withinBoard = (R) => R.minX >= AX0 && R.maxX <= AX1 && R.minY >= AY0 && R.maxY <= AY1;
for (const R of placed) {
  if (ioDes.has(R.des) ? withinBoard(R) : inside(R)) continue;
  if (OVERHANG_OK[R.des]) continue;
  problems.push('手工位在板外: ' + R.des + ' x[' + Math.round(R.minX) + ',' + Math.round(R.maxX)
    + '] y[' + Math.round(R.minY) + ',' + Math.round(R.maxY) + ']');
}

// 自动找位：从锚点开始按半径递增、按 (dx,dy) 环形扫描最近的合法点。
const byLcsc = new Map(design.components.map((c) => [c.des, c.lcsc]));
const byLcscMeta = new Map(design.components.map((c) => [c.lcsc, FP_meta(c.lcsc)]));
for (const c of design.components) {
  const a = AUTO[c.des];
  if (!a) continue;
  const lcsc = byLcsc.get(c.des);
  const nx0 = sx(a.near[0]), ny0 = sy(a.near[1]);
  let best = null;
  for (let rad = 0; rad <= 1600 && !best; rad += GRID) {
    const cands = [];
    if (rad === 0) cands.push([nx0, ny0]);
    else {
      for (let t = -rad; t <= rad; t += GRID) {
        cands.push([nx0 + t, ny0 - rad], [nx0 + t, ny0 + rad],
          [nx0 - rad, ny0 + t], [nx0 + rad, ny0 + t]);
      }
    }
    cands.sort((p, q) => (Math.abs(p[0] - nx0) + Math.abs(p[1] - ny0))
      - (Math.abs(q[0] - nx0) + Math.abs(q[1] - ny0)));
    for (const [x, y] of cands) {
      const R = rectOf(c.des, lcsc, Math.round(x), Math.round(y), 0);
      if (!inside(R)) continue;
      if (placed.some((P) => overlap(R, P))) continue;
      best = R;
      break;
    }
  }
  if (!best) { problems.push('放不下: ' + c.des); continue; }
  placed.push(best);
}

// 未登记的一律报错：宁可失败，也不要让某个器件停在自动布局的乱位置上。
const missing = design.components.map((c) => c.des).filter((d) => !placed.some((p) => p.des === d));
if (missing.length) problems.push('没有摆位: ' + missing.join(','));

// ── 板框占位率与分区统计（写进报告，便于判断这块板别太挤） ──
let area = 0;
for (const p of placed) area += (p.maxX - p.minX) * (p.maxY - p.minY);
const util = area / (BW * BH);

// 写出时换算到流水线的板内坐标系（X∈[0,W], Y∈[-H,0]）。
// 内部 placed[] 仍是"以板中心为原点"的作者坐标 —— 只在这里做一次转换，
// 免得两个坐标系在几十处判断里来回混。
const placement = {};
for (const p of placed) {
  placement[p.des] = { x: toBoardX(p.x), y: toBoardY(p.y), ...(p.rot ? { rot: p.rot } : {}) };
}

// 天线净空：U4 以 rot=180 放置，天线朝 -Y，悬出板下沿。
// 带子取「板边 → 模组焊盘区下沿」之间那一条（pad 会挡住出线，所以只能这么窄）。
// 模组 rot180 时 y 占 [cy-650, cy+365]，焊盘区下沿按实测口径是 cy-374。
const u4 = placement.U4;      // 已是板内坐标
const keeper = {
  why: 'ESP32-S3-WROOM-1 的 PCB 天线在模组短端；U4 rot=180 使天线朝 -Y 并悬出板下沿 '
    + Math.round(Y0 - (u4.y - 650)) + ' mil（模组最低点 ' + Math.round(u4.y - 650) + '，板边 ' + Y0 + '）。本区把「板边→焊盘区下沿」整条罩成'
    + '无铜区（ruleType 5=禁线/6=禁填充/7=禁覆铜，layer=12 MULTI）。'
    + '故意不含 ruleType=2(禁元件)：模组自己必须坐在此处，对它禁元件会与自身冲突，'
    + '结果是一条永远为真的违规。带子不能再高——焊盘区从 ' + Math.round(u4.y - 374) + ' 起，再高就会把焊盘出线全封死。'
    + '【结构件要求，PCB 表达不了】天线两侧 15mm 净空在这块 91mm 宽的板上无法满足，'
    + '必须由非金属壳体保证；这里如实记录，不表示已满足。',
  x0: u4.x - 360, x1: u4.x + 360,
  y0: Y0, y1: u4.y - 374,
  allowDesignators: ['U4'],
  minGapMilToOthers: 0,
};

const report = {
  generatedBy: 'scripts/_place-d14b.js',
  generatedAt: new Date().toISOString(),
  board: { wMil: BW, hMil: BH, x: [X0, X1], y: [Y0, Y1] },
  clearanceMil: CLR, edgeMil: EDGE,
  placedCount: placed.length,
  handPlaced: Object.keys(HAND).length,
  autoPlaced: Object.keys(AUTO).length,
  areaUtilization: Number(util.toFixed(4)),
  antennaKeepout: { box: [keeper.x0, keeper.y0, keeper.x1, keeper.y1], overhangMil: Math.round(Y0 - (u4.y - 650)) },
  problems,
  rects: placed,
};

fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(`摆放 ${placed.length} 个器件（手工 ${Object.keys(HAND).length} / 自动 ${Object.keys(AUTO).length}）`);
console.log(`板 ${BW}×${BH} mil，占位率 ${(util * 100).toFixed(1)}%，间隙 ${CLR} mil，边距 ${EDGE} mil`);
console.log(`天线带 y[${keeper.y0}, ${keeper.y1.toFixed(0)}]，悬出 ${report.antennaKeepout.overhangMil} mil`);
if (problems.length) {
  console.log('\n自检不通过：');
  for (const p of problems) console.log('  ✗ ' + p);
  process.exit(1);
}
console.log('自检通过：无重叠 / 全在板内 / 全部有摆位');

if (process.argv.includes('--write')) {
  design._placement = placement;
  design._antennaKeepout = keeper;
  design._placementBy = 'scripts/_place-d14b.js（显式摆放，跳过自动布局）';
  fs.writeFileSync(DESIGN, JSON.stringify(design, null, 2) + '\n', 'utf8');
  console.log('已写入 ' + path.relative(ROOT, DESIGN));
}
process.exit(0);
















