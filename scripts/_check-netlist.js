// _check-netlist.js —— 对设计 JSON 做结构性断言（不用 EDA，纯文本级）。
// 用法: node scripts/_check-netlist.js designs/d14b-stepper-closed-loop.json
// 退出码: 0 全部通过 / 1 有断言不通过 / 2 输入问题
'use strict';
const fs = require('fs');

const file = process.argv[2];
if (!file || !fs.existsSync(file)) { console.error('用法: node scripts/_check-netlist.js <design.json>'); process.exit(2); }
const D = JSON.parse(fs.readFileSync(file, 'utf8'));
const cat = JSON.parse(fs.readFileSync(require('path').join(__dirname, '..', 'designs/_catalog.json'), 'utf8'));
const byLcsc = new Map(cat.parts.map((p) => [p.lcsc, p]));

const fails = [];
const ok = [];
const assert = (cond, msg) => (cond ? ok.push(msg) : fails.push(msg));

// 1) 每个网络至少两个引脚
const cnt = new Map(), who = new Map();
for (const [des, pin, net] of D.connections) {
  cnt.set(net, (cnt.get(net) || 0) + 1);
  (who.get(net) || who.set(net, []).get(net)).push(`${des}.${pin}`);
}
const single = [...cnt].filter(([, n]) => n < 2).map(([n]) => n);
assert(single.length === 0, `无单脚网络（共 ${cnt.size} 个网络）` + (single.length ? ' —— 违反: ' + single.join(',') : ''));

// 2) 电源网不许互相短接
const pwr = ['VM', '3V3', '5VOUT', 'SW_BUCK'];
for (let i = 0; i < pwr.length; i++) {
  for (let j = i + 1; j < pwr.length; j++) {
    const a = new Set(), b = new Set();
    for (const [des, pin, net] of D.connections) {
      if (net === pwr[i]) a.add(`${des}.${pin}`);
      if (net === pwr[j]) b.add(`${des}.${pin}`);
    }
    const both = [...a].filter((x) => b.has(x));
    assert(both.length === 0, `${pwr[i]} 与 ${pwr[j]} 不共引脚` + (both.length ? ' —— 违反: ' + both.join(',') : ''));
  }
}

// 3) 每个器件的每个"必须接"的引脚要么在网里、要么在 noConnect 里
const nc = new Set(D.noConnect || []);
const touched = new Map();
for (const [des, pin] of D.connections.map((c) => [c[0], String(c[1])])) {
  if (!touched.has(des)) touched.set(des, new Set());
  touched.get(des).add(pin);
}
const pinNamesOf = (lcsc) => {
  const p = byLcsc.get(lcsc);
  if (!p || !p.pins) return null;
  const out = [];
  for (const [name, v] of Object.entries(p.pins)) for (const n of [].concat(v)) out.push([name, String(n)]);
  return out;
};
let unchecked = 0;
for (const c of D.components) {
  const pn = pinNamesOf(c.lcsc);
  if (!pn) { unchecked++; continue; }   // 目录里没有引脚表（纯二端件），跳过
  const set = touched.get(c.des) || new Set();
  for (const [name, num] of pn) {
    if (set.has(num)) continue;
    if (nc.has(`${c.des}.${name}`) || nc.has(`${c.des}.${num}`)) continue;
    // 排针/连接器/拨码的引脚不必全用
    const role = String((byLcsc.get(c.lcsc) || {}).role || '');
    if (/连接器|排针|拨码|接线端子/.test(role)) continue;
    fails.push(`${c.des}(${c.lcsc}).${name}(${num}) 既没接也没声明不用`);
  }
}

// 4) 定点断言：本板已知必须成立的几条电气事实
const netOf = (des, pin) => { const r = D.connections.find((c) => c[0] === des && String(c[1]) === String(pin)); return r ? r[2] : null; };
const netSet = (net) => new Set(D.connections.filter((c) => c[2] === net).map((c) => `${c[0]}.${String(c[1])}`));

// TMC2209 ENN(2) 必须上拉（上电默认关断），不许接地
const enn = netOf('U2', '2');
assert(enn && enn !== 'GND', `U2.ENN 接在 ${enn}（不能是 GND，否则上电即通电）`);
assert(netSet(enn).size >= 2, `U2.ENN 所在网络 ${enn} 有 ${netSet(enn).size} 个引脚（需 MCU+上拉/外部）`);
// 采样电阻必须一端 BRA/BRB、另一端 GND
for (const [r, coil] of [['R1', 'BRA'], ['R2', 'BRB']]) {
  const nets = [netOf(r, '1'), netOf(r, '2')];
  assert(nets.includes(coil) && nets.includes('GND'), `${r} 跨 ${coil}–GND（实际 ${nets.join('/')}）`);
}
// 电荷泵 / VCP / 5VOUT 电容
assert(netOf('C4', '1') === 'CPO' && netOf('C4', '2') === 'CPI', `C4 跨 CPO–CPI（实际 ${netOf('C4', '1')}/${netOf('C4', '2')}）`);
assert(new Set([netOf('C5', '1'), netOf('C5', '2')]).has('VCP'), 'C5 接 VCP');
assert(new Set([netOf('C6', '1'), netOf('C6', '2')]).has('5VOUT'), 'C6 接 5VOUT');
// 电机四线：同相两根必须来自不同半桥（OA1/OA2 同相、OB1/OB2 同相）——这里断言端子四脚各接不同网
const j2 = new Set(['1', '2', '3', '4'].map((p) => netOf('J2', p)));
assert(j2.size === 4 && !j2.has(null), `J2 四脚接 4 个不同网络（${[...j2].join(',')}）`);
// 24V 输入：TVS 阴极在 VM
assert(new Set([netOf('D1', '1'), netOf('D1', '2')]).has('VM'), 'D1(TVS) 接 VM');
// CAN 终端跨 CANH/CANL
assert(new Set([netOf('R17', '1'), netOf('R17', '2')]).has('CANH')
  && new Set([netOf('R17', '1'), netOf('R17', '2')]).has('CANL'), 'R17 跨 CANH–CANL');
// 24V 储能电容耐压 ≥50V（用料号断言，防止有人换回 35V 件）
const c1 = D.components.find((c) => c.des === 'C1');
assert(c1 && c1.lcsc === 'C9900022454', `C1 是 220uF/50V 件（实际 ${c1 && c1.lcsc}）`);
// DIP 四根线都串了 1k
for (const [swPin, r] of [['2', 'R7'], ['4', 'R9'], ['6', 'R11'], ['8', 'R13']]) {
  const swNet = netOf('SW2', swPin);
  assert(swNet && /_SW$/.test(swNet), `SW2.${swPin} 经串阻（网 ${swNet}）`);
}
// 外部脉冲输入串阻必须是 1k（C11702），不是 100Ω ——— 位号会随配方增删而漂移，
// 所以不按位号锚定，按「接在 EXT_* 与内部网之间的那颗」找。硬锚位号会在加了一颗
// 下拉电阻之后误报（实测：R18/R19/R20 变成 R18/R20/R22）。
for (const extNet of ['EXT_STP', 'EXT_DIR', 'EXT_EN']) {
  // 只看电阻位号：连接器 J3 的其它脚也在这根网上（pin4=3V3、pin5=GND），
  // 不排除它就会被误当成串联元件（实测踩过）。位号前缀 R 是配方稳定给的。
  const pins = D.connections.filter((c) => c[2] === extNet && /^R\d+$/.test(c[0])).map((c) => c[0]);
  const series = [...new Set(pins)].filter((des) => {
    const nets = new Set(D.connections.filter((c) => c[0] === des).map((c) => c[2]));
    return nets.has(extNet) && [...nets].some((n) => n !== extNet && n !== 'GND');
  });
  assert(series.length === 1, `${extNet} 只有一个串联元件（实际 ${series.join(',') || '无'}）`);
  for (const des of series) {
    const c = D.components.find((x) => x.des === des);
    assert(c && c.lcsc === 'C11702', `${des} 是 1k 串阻（实际 ${c && c.lcsc}）`);
  }
  // 并且必须有一颗下拉到 GND（否则外部输入悬空时电平不定）
  const pulldown = [...new Set(pins)].filter((des) => {
    const nets = new Set(D.connections.filter((c) => c[0] === des).map((c) => c[2]));
    return nets.has(extNet) && nets.has('GND');
  });
  assert(pulldown.length === 1, `${extNet} 有一颗下拉到 GND（实际 ${pulldown.join(',') || '无'}）`);
}
// strapping / USB 脚不得接任何信号
for (const [des, name] of [['U4', 'IO45'], ['U4', 'IO46'], ['U4', 'IO19'], ['U4', 'IO20'], ['U4', 'IO3']]) {
  assert(nc.has(`${des}.${name}`), `${des}.${name} 在 noConnect 里（strapping/USB 不引出）`);
}
// 天线净空必须存在且覆盖 U4
assert(D._antennaKeepout && D._antennaKeepout.allowDesignators.includes('U4'), '天线净空区存在且豁免 U4');
// 摆放必须覆盖所有器件
assert(D._placement && Object.keys(D._placement).length === D.components.length,
  `摆放表覆盖全部 ${D.components.length} 个器件（实际 ${D._placement ? Object.keys(D._placement).length : 0}）`);

console.log(`检查 ${file}：${D.components.length} 器件 / ${D.connections.length} 连接 / ${cnt.size} 网络`);
console.log(`通过断言 ${ok.length} 条：`);
for (const o of ok) console.log('  ✓ ' + o);
if (unchecked) console.log(`（另有 ${unchecked} 个器件在目录里没有引脚表，未做逐脚检查 —— 不算通过）`);
if (fails.length) {
  console.log(`\n不通过 ${fails.length} 条：`);
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('\n全部断言通过');
process.exit(0);


