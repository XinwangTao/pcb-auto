// _cmp-netlist.mjs —— 把导出的 LCEDA Netlist.json 与设计 JSON 逐脚比对。
// 用途：区分「PCB 网表真的错」和「进程内 getNetlist() 回读竞态」。
// 用法：node scripts/_cmp-netlist.mjs <Netlist.json> <design.json>
// 退出码：0 一致 / 1 不一致（明细打到 stdout）/ 2 参数或格式问题
import fs from 'node:fs';

const [nlPath, designPath] = process.argv.slice(2);
if (!nlPath || !designPath) {
  console.error('用法: node scripts/_cmp-netlist.mjs <Netlist.json> <design.json>');
  process.exit(2);
}
const raw = JSON.parse(fs.readFileSync(nlPath, 'utf8'));
const D = JSON.parse(fs.readFileSync(designPath, 'utf8'));

const comps = raw.components;
if (!comps || typeof comps !== 'object') {
  console.error('Netlist.json 里没有 components 对象，顶层键: ' + Object.keys(raw).join(','));
  process.exit(2);
}

// 导出网表：每个 component 的 pinInfoMap 是 {pinNumber: {net: ...}} 之类。
const byDes = new Map();
for (const c of Object.values(comps)) {
  const des = c?.props?.Designator;
  if (!des) continue;
  const pins = {};
  for (const [pn, pi] of Object.entries(c.pinInfoMap || {})) {
    pins[String(pn)] = String(pi?.net ?? '');
  }
  byDes.set(String(des), pins);
}

const nc = new Set((D.noConnect || []).map(String));
const bad = [];
let checked = 0;
for (const [des, pinKey, net] of D.connections) {
  checked++;
  const pins = byDes.get(String(des));
  if (!pins) { bad.push({ des, pinKey, want: net, got: 'NO_COMP' }); continue; }
  const got = pins[String(pinKey)] ?? '';
  if (String(got).toUpperCase() !== String(net).toUpperCase()) {
    bad.push({ des, pinKey, want: net, got });
  }
}

const designDes = new Set(D.components.map((c) => String(c.des)));
const extraComps = [...byDes.keys()].filter((d) => !designDes.has(d));
const missingComps = [...designDes].filter((d) => !byDes.has(d));

console.log(`比对 ${nlPath}`);
console.log(`  设计连接 ${checked} 条 / 器件 ${D.components.length} 个；导出网表器件 ${byDes.size} 个`);
if (missingComps.length) console.log(`  导出网表缺器件: ${missingComps.join(',')}`);
if (extraComps.length) console.log(`  导出网表多器件: ${extraComps.join(',')}`);
if (bad.length) {
  console.log(`  不一致 ${bad.length} 条：`);
  for (const b of bad) console.log(`    ${b.des}.${b.pinKey}  want=${b.want}  got='${b.got}'`);
  process.exit(1);
}
console.log('  逐脚一致（0 条不一致）');
process.exit(0);
