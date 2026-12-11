// 逐条确认缺口：对每个「疑似无反例」的断言，在自测里找它对应的注入代码。
import { readFileSync } from 'node:fs';
const st = readFileSync('test/enclosure-verify-selftest.mjs', 'utf8');

// 每条：断言名 → 用于在自测里找证据的关键词（多个里任一命中即算有）
const PROBE = {
  '螺柱数量正确（截面环数）': ['环数期望必须跟着孔数走', 'sectionOverride', 'loops'],
  '螺柱与 PCB 安装孔同轴': ['螺柱与孔错位', 'drillHoles', '同轴判据必须真的会红'],
  'base 体积量级正确（±25%，只抓结构性错误）': ['base 体积翻倍'],
  '最高器件高度已实测（非回退）': ['usedFallback: true'],
  '产物 enclosure.3mf 非空': ['smallFiles'],
  '产物 enclosure.png 非空': ['smallFiles'],
  '产物 enclosure.forma 非空': ['smallFiles'],
  'USB1 开口切穿侧壁': ['开口切深不够', '切穿侧壁'],
  'USB1 选墙依据标注为 rotation': ['wallSource', '选墙依据'],
  '天线 U1 朝外（朝 -Y）': ['天线埋在板内', '埋天线'],
  '产物 enclosure.step 非空': ['noStep', 'smallFiles'],
};

console.log('逐条确认（关键词在自测源码里出现过就算有证���）:\n');
let gap = 0;
for (const [name, kws] of Object.entries(PROBE)) {
  const hits = kws.filter((k) => st.includes(k));
  if (hits.length) {
    console.log(`  ✓ ${name}`);
    console.log(`      证据关键词: ${hits.join(', ')}`);
  } else {
    gap++;
    console.log(`  ✗ ${name}   ← 真缺口`);
    console.log(`      找过: ${kws.join(' / ')}`);
  }
}
console.log('');
console.log(`真缺口: ${gap} 条`);
