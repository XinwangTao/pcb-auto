// place-mst.mjs —— 布线难度代理指标：每网按器件中心连 MST，求总长与交叉数。
//
// ── 为什么要这个 ────────────────────────────────────────────────────
// `scripts/antenna-placement.mjs` 会把天线模组挪到板边。那次挪动**会改变
// 布线难度**，而在此之前的工具只报告「位移了多少 mm」，完全不报布线代价 ——
// 于是「天线修好了」这句话里藏着一个没有被量过的副作用。
//
// ── 口径必须与 place-audit 一致 ─────────────────────────────────────
// 仓库已有 `core/place-audit.mjs` 做同一件事，但它需要产物目录
// （Netlist.json + PnP.csv + Gerber.zip）。antenna-placement 在**生成摆放表**
// 的时候还没有新产物，所以需要一份能从「设计 connections + 坐标表」直接算的
// 实现。两份实现必须同口径，否则报出来的数没法互相对照。
//
// 本文件的口径照抄 place-audit：
//   · 每网把**器件中心**当作节点（不是 pad 坐标）；同网同一器件只算一个节点
//   · 排除电源/地网（按名字模式 + fanout 门槛），因为它们走铺铜不走单根走线
//   · MST 用直线距离（center→center），不含层/过孔成本
//
// ⚠ 这是**代理**，不是布线长度，也不能预测 DRC 成败。
//   实测反例（2026-12-07）：交叉数 2 的那块板 DRC 0 违规（可下单），
//   交叉数 2 的另一块板 DRC 4 违规。所以交叉数与 DRC 没有单调关系。
//   它只能回答「变难了还是变容易了」。

/** 电源/地网的名字模式，与 core/place-audit.mjs 保持同一套。 */
export const PLANE_RE =
  /^\+?(?:(?:A|D|P|S|M)?GND|VSS|(?:A|D)?VDD[A-Z0-9_]*|(?:A|D)?VCC[A-Z0-9_]*|VEE|VBUS[A-Z0-9_]*|VSYS|VIN[A-Z0-9_]*|VOUT[A-Z0-9_]*|VBAT[A-Z0-9_]*|VREF[A-Z0-9_]*|VM|COM\d*|\d+V\d*)$/;

/**
 * 把 connections（[des, pin, net] 三元组）整理成 net → [des…]（去重，保序）。
 * @param {Array<[string,string,string]>} connections
 */
export function netsFromConnections(connections) {
  const byNet = new Map();
  for (const row of connections || []) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const [des, , net] = row;
    if (!des || !net) continue;
    if (!byNet.has(net)) byNet.set(net, []);
    const arr = byNet.get(net);
    if (!arr.includes(des)) arr.push(des);
  }
  return byNet;
}

/**
 * Prim 求最小生成树总长（2D 欧氏）。
 * 点数为 0/1 时返回 0 —— 单点网不需要走线，这不是「测量失败」。
 * @param {Array<[number,number]>} pts
 */
export function mstLength(pts) {
  const n = pts.length;
  if (n < 2) return 0;
  const inTree = new Array(n).fill(false);
  const best = new Array(n).fill(Infinity);
  best[0] = 0;
  let total = 0;
  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!inTree[i] && (u < 0 || best[i] < best[u])) u = i;
    if (u < 0) break;
    inTree[u] = true;
    total += best[u];
    for (let v = 0; v < n; v++) {
      if (inTree[v]) continue;
      const dx = pts[u][0] - pts[v][0];
      const dy = pts[u][1] - pts[v][1];
      const d = Math.hypot(dx, dy);
      if (d < best[v]) best[v] = d;
    }
  }
  return total;
}

/**
 * 每网 MST 总长。坐标表是 des → {x, y}（**同一单位**，mil 或 mm 都行，
 * 只要前后两次用的是同一单位；返回值的单位跟着输入）。
 *
 * @param {object} p
 * @param {Map<string,string[]>|object} p.nets      net → [des…]（或 connections 直接传）
 * @param {Map<string,{x:number,y:number}>|object} p.pos  des → {x,y}
 * @param {number} [p.fanoutAtLeast]  连点数达到它就当电源网排除（place-audit 口径）
 * @returns {{total:number, byNet:Array<{net:string,mm:number,pads:number}>, netsAnalyzed:number, excluded:string[], droppedNoPos:string[]}}
 */
export function mstByNet({ nets, pos, fanoutAtLeast = 8 }) {
  const netMap = nets instanceof Map ? nets : netsFromConnections(nets);
  const getPos = (des) => (pos instanceof Map ? pos.get(des) : pos[des]);

  const byNet = [];
  const excluded = [];
  const droppedNoPos = [];
  let total = 0;

  for (const [net, dess] of netMap) {
    if (PLANE_RE.test(net) || dess.length >= fanoutAtLeast) { excluded.push(net); continue; }
    // 去重后的器件中心
    const pts = [];
    const missing = [];
    for (const d of dess) {
      const p = getPos(d);
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) { missing.push(d); continue; }
      pts.push([p.x, p.y]);
    }
    if (missing.length) droppedNoPos.push(`${net}:${missing.join(',')}`);
    const mm = mstLength(pts);
    total += mm;
    byNet.push({ net, mm: Math.round(mm * 1000) / 1000, pads: pts.length });
  }

  byNet.sort((a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : 0));
  return {
    total: Math.round(total * 1000) / 1000,
    byNet,
    netsAnalyzed: byNet.length,
    excluded,
    droppedNoPos,
  };
}

/**
 * 比较「挪动前 / 挪动后」的 MST 总长，给出可读结论。
 *
 * 只报增长百分比，**不判定好坏** —— 天线贴边是硬规则，布线代价是它必须付的账，
 * 不是否决理由。但如果涨得离谱（默认 >25%），说明这次挪动很可能引入新的绕线，
 * 应当换一个朝向再试。
 *
 * @returns {{before:number, after:number, deltaPct:number, verdict:'better'|'similar'|'worse'|'much-worse', why:string}}
 */
export function compareMst(before, after, thresholdPct = 25) {
  const b = Number(before), a = Number(after);
  if (!Number.isFinite(b) || !Number.isFinite(a)) {
    return { before, after, deltaPct: null, verdict: 'unknown', why: '读数不是数字，无法比较' };
  }
  // 基线为 0 时百分比没有意义（0 → 任何值都是无穷大）；直接报绝对差
  if (b === 0) {
    return {
      before: b, after: a, deltaPct: null,
      verdict: a === 0 ? 'similar' : 'worse',
      why: a === 0 ? '两边都是 0（无可分析信号网）' : `基线为 0，只能报绝对值 ${a.toFixed(2)}`,
    };
  }
  const pct = ((a - b) / b) * 100;
  let verdict;
  if (pct < -1) verdict = 'better';
  else if (pct <= 1) verdict = 'similar';
  else if (pct <= thresholdPct) verdict = 'worse';
  else verdict = 'much-worse';
  return {
    before: b, after: a,
    deltaPct: Math.round(pct * 10) / 10,
    verdict,
    why: `MST 总长 ${b.toFixed(2)} → ${a.toFixed(2)}（${pct >= 0 ? '+' : ''}${(Math.round(pct * 10) / 10)}%）`,
  };
}
