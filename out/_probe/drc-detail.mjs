// 从新产物的独立闸门与日志里找 DRC 违规明细。
import { readFileSync, existsSync } from 'node:fs';

const NEW = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-194455';
const OLD = 'out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639';

function walk(obj, hits, path = '') {
  if (obj == null) return;
  if (Array.isArray(obj)) { obj.forEach((v, i) => walk(v, hits, `${path}[${i}]`)); return; }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (/drc|clearance|violation|short/i.test(k)) hits.push([path + '.' + k, v]);
      walk(v, hits, path + '.' + k);
    }
  }
}

for (const [tag, dir] of [['新', NEW], ['旧', OLD]]) {
  console.log(`\n===== ${tag} ${dir} =====`);
  for (const f of ['_run.json', '_gates.independent.json']) {
    const p = `${dir}/${f}`;
    if (!existsSync(p)) { console.log(`  ${f}: 缺`); continue; }
    const j = JSON.parse(readFileSync(p, 'utf8'));
    const hits = [];
    walk(j, hits);
    console.log(`  ${f}: ${hits.length} 个 drc 相关键`);
    for (const [k, v] of hits.slice(0, 10)) {
      const s = JSON.stringify(v);
      console.log(`    ${k} = ${s && s.length > 300 ? s.slice(0, 300) + '…' : s}`);
    }
  }
}
