// 看 Netlist.json 的 components[].pins 里有没有焊盘坐标。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552';
const j = JSON.parse(readFileSync(join(DIR, 'Netlist.json'), 'utf8'));

// 找 U1
let u1 = null;
for (const [gid, c] of Object.entries(j.components || {})) {
  if (c && c.props && c.props.Designator === 'U1') { u1 = { gid, c }; break; }
}
if (!u1) { console.log('找不到 U1'); process.exit(1); }

console.log('U1 的 gid: ' + u1.gid);
console.log('键: ' + Object.keys(u1.c).join(', '));
console.log('');

// 打印结构（不打印全部值，太长）
function outline(o, prefix = '', depth = 0, maxDepth = 3) {
  if (depth > maxDepth || o === null || typeof o !== 'object') return;
  for (const [k, v] of Object.entries(o)) {
    const p = prefix ? prefix + '.' + k : k;
    if (Array.isArray(v)) {
      console.log(`  ${p} = array(${v.length})` + (v.length ? '  first=' + JSON.stringify(v[0]).slice(0, 220) : ''));
    } else if (v && typeof v === 'object') {
      console.log(`  ${p} = {${Object.keys(v).slice(0, 8).join(',')}}`);
      outline(v, p, depth + 1, maxDepth);
    } else {
      console.log(`  ${p} = ${JSON.stringify(v).slice(0, 90)}`);
    }
  }
}
outline(u1.c, '', 0, 2);
