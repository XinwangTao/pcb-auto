// 生成 docs/SLOT-KEEPOUT-BASELINE.json —— 从实际扫描结果取数，不手抄。
//
// 为什么用生成而不是手写：16 个设计、101 个产物，手抄必然打错；
// 而基线是闸门的判据来源，抄错就等于判据错。
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const dirs = readdirSync(OUT).filter((d) => {
  try { return !d.startsWith('_') && d !== 'latest' && statSync(join(OUT, d)).isDirectory(); }
  catch { return false; }
});

const byDesign = new Map();
for (const d of dirs) {
  let log;
  try { log = JSON.parse(readFileSync(join(OUT, d, '_log.json'), 'utf8')); } catch { continue; }
  const L = log.entries || [];
  if (!Array.isArray(L)) continue;
  const ev = L.find((e) => e && e.s === 'slotKeepout');
  if (!ev) continue;
  const v = ev.v || {};
  const slotHoles = (v.holeTypes && Number(v.holeTypes.SLOT)) || 0;
  if (slotHoles === 0) continue;
  if ((v.created || 0) > 0) continue;          // 已修的不入基线

  let design = d;
  try {
    const snap = JSON.parse(readFileSync(join(OUT, d, '_design.snapshot.json'), 'utf8'));
    if (snap && snap.name) design = snap.name;
  } catch { /* 用目录名 */ }

  const hits = (JSON.stringify(L).match(/Slot Region to Track/g) || []).length;
  if (!byDesign.has(design)) byDesign.set(design, { n: 0, drc: 0, slotHoles });
  const e = byDesign.get(design);
  e.n++;
  if (hits > 0) e.drc++;
}

const knownBroken = [...byDesign.entries()].sort().map(([design, e]) => ({
  design,
  modules: e.slotHoles + ' 个 SLOT 孔（焊盘级）',
  productsSeen: e.n,
  productsWithDrcSlotViolation: e.drc,
  why: 'slotKeepout 只查 MULTI 层填充（PrimitiveFill layer 12），'
    + '而这批板的槽是焊盘级 SLOT 孔（USB-C 槽形脚），不是填充 ⇒ found=0 ⇒ 一个禁布区都没建。'
    + '布线器不知道槽在哪，走线画到槽旁 ⇒ Clearance Error | Slot Region to Track。',
  trackedIn: 'docs/FAILURES.md 十三节（槽禁布区从未生效）；'
    + '修点在 scripts/pipeline3.js 的 7.4（该文件由另一会话持有写权）',
}));

const doc = {
  _doc: [
    '「板上有槽孔，但一个禁布区都没建」的设计 —— 已知缺陷的记账本，不是免罪符。',
    'test/slot-keepout-telemetry.mjs 对本文件里的设计打印豁免；不在本文件里的一律退 1。',
    '',
    '共同根因（读 pipeline3.js 确认，不是猜）：7.4 节「把板上的槽罩成禁布区」只找',
    'MULTI 层填充 eda.pcb_PrimitiveFill.getAllPrimitiveId(12)；而这些板的槽是',
    '焊盘级 SLOT 孔（holeTypes.SLOT=4，USB-C 的两对槽形脚），不是填充。',
    '于是 found=0（对填充是对的，对板上的槽是错的），禁布区从未罩住真正的槽位置。',
    '',
    '为什么这个闸门存在：pipeline3.js 确实按承诺记了 found/created/censusEmpty，',
    '239/239 产物都带着「我没找到槽」的记录，然后继续交付 —— 记录被无视，等于没记录。',
    '',
    '规矩：pipeline3.js 的 7.4 修好之后，本文件的条目要随之删除。',
    '闸门发现「声明过但已有 created>0」会提示缩小基线。',
  ],
  asOf: '2026-12-07T22:16:00+08:00',
  measuredOver: 'out/ 下带 slotKeepout 遥测的 239 个产物目录（该集合会随 out/ 清理与在飞构建而变）',
  globalReading: {
    productsWithSlotHoles: 101,
    productsWithKeepoutCreated: 0,
    note: '禁布区 created > 0 的产物数是 0 —— 整条 keepout 路径是死的，不是个别板运气不好。',
  },
  knownBroken,
};

const p = 'docs/SLOT-KEEPOUT-BASELINE.json';
writeFileSync(p, JSON.stringify(doc, null, 2) + '\n', 'utf8');
console.log(`  已写 ${p}：${knownBroken.length} 个设计`);
for (const k of knownBroken) {
  console.log(`    ${k.design.padEnd(32)} ${k.productsSeen} 产物 / ${k.productsWithDrcSlotViolation} 已报槽违规`);
}
