// 从一次构建日志里抽出 DRC 违规叶子，打印到能定位根因的程度。
// 用法: node out/_probe/drc-leaf.mjs <log.json>
import { readFileSync } from 'node:fs';

const p = process.argv[2];
const j = JSON.parse(readFileSync(p, 'utf8'));

// 日志结构可能嵌套在不同层级，广度搜 drcDetails
function findDrc(node, path = '', out = []) {
  if (node == null) return out;
  if (Array.isArray(node)) { node.forEach((v, i) => findDrc(v, `${path}[${i}]`, out)); return out; }
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'drcDetails' && Array.isArray(v)) out.push([path + '.' + k, v]);
      else findDrc(v, `${path}.${k}`, out);
    }
  }
  return out;
}

const hits = findDrc(j);
if (!hits.length) { console.log('  日志里没有 drcDetails'); process.exit(2); }

for (const [where, details] of hits) {
  console.log(`  ${where}: ${details.length} 组`);
  for (const grp of details) {
    console.log(`    组「${grp.name}」`);
    for (const sub of grp.list || []) {
      console.log(`      类型「${sub.name}」 ${(sub.list || []).length} 条`);
      for (const leaf of sub.list || []) {
        const e = leaf.explanation || {};
        const d = e.errData || {};
        console.log('        ---');
        console.log(`        ${leaf.errorType} / ${leaf.errorObjType}`);
        console.log(`        规则 ${leaf.ruleName} (${leaf.ruleTypeName}) 层 ${leaf.layer}`);
        console.log(`        obj1 = ${leaf.obj1?.typeName} ${leaf.obj1?.suffix}`);
        console.log(`        obj2 = ${leaf.obj2?.typeName} ${leaf.obj2?.suffix}`);
        // 距离/坐标这类关键数
        const keys = Object.keys(d);
        if (keys.length) {
          const pick = keys.filter((k) => /dist|space|gap|width|size|x|y|r\b|radius/i.test(k));
          for (const k of pick.slice(0, 12)) console.log(`        errData.${k} = ${JSON.stringify(d[k])}`);
        }
        if (e.str) console.log(`        str: ${String(e.str).replace(/\s+/g, ' ').slice(0, 300)}`);
      }
    }
  }
}
