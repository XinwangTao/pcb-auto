// _add-stepper-catalog2.js —— 第二轮补料：24V 母线储能电容换成 50V 耐压（原 35V 低于 TVS 钳位）。
// 引脚号来自 eda.lib_Symbol.getGeometry / lib_Footprint.getGeometry 实测（2026-12-05）。
const fs = require('fs');
const path = require('path');

const P = path.join(__dirname, '..', 'designs', '_catalog.json');
const cat = JSON.parse(fs.readFileSync(P, 'utf8'));

const NEW = [
  {
    lcsc: 'C9900022454',
    name: 'LF221M1HBKJ1013VGN',
    class: 'Extended Part',
    trusted: true,
    designator: 'C',
    role: '电解电容 220uF 50V 直插（24V 母线储能，耐压高于 TVS 钳位）',
    package: '直插,D10x13mm,P=5mm',
    tags: ['capacitor', '电容', 'bulk', '储能', '电解', '24v'],
    pins: { '1': '1', '2': '2' },
    netHints: '1=正极，2=负极。50V 耐压是**必须**的：原 35V 件在 SMAJ24A 钳位到 38.9V 时会被超过。',
  },
];

let added = 0, updated = 0;
for (const p of NEW) {
  const i = cat.parts.findIndex((x) => x.lcsc === p.lcsc);
  if (i >= 0) { cat.parts[i] = p; updated++; } else { cat.parts.push(p); added++; }
}
fs.writeFileSync(P, JSON.stringify(cat, null, 2) + '\n', 'utf8');
console.log(`catalog: ${added} added, ${updated} updated, total ${cat.parts.length}`);
