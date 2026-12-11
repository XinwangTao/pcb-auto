// 查 _log.json 里是否记录了源文件版本（sha / mtime / buildId）。
// 我的正则假设格式是 `pipeline3.js sha=<12hex>`，先验证真实格式。
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const D = 'out/ESP32S3_Wireless_Mic_V3-20261208-052835';
const raw = readFileSync(join(D, '_log.json'), 'utf8');

console.log('=== _log.json 里出现 pipeline3 的次数 ===');
const idx = [];
let p = raw.indexOf('pipeline3');
while (p >= 0 && idx.length < 6) { idx.push(p); p = raw.indexOf('pipeline3', p + 1); }
console.log(`  次数: ${idx.length}`);
for (const i of idx) {
  console.log(`  上下文: ...${raw.slice(Math.max(0, i - 120), i + 160).replace(/\\n/g, ' ')}...`);
}

console.log('');
console.log('=== 找 sha/build/mtime 类字段 ===');
for (const kw of ['sha', 'sha256', 'mtime', 'buildId', 'sourceHash', 'codeHash', 'version']) {
  const n = raw.split(kw).length - 1;
  console.log(`  ${kw}: ${n} 次`);
}

console.log('');
console.log('=== 第一条日志事件的形状 ===');
try {
  const lg = JSON.parse(raw);
  const ents = lg.entries || [];
  console.log(`  entries: ${ents.length}`);
  for (const e of ents.slice(0, 3)) {
    console.log(`    s=${e.s}  keys=${Object.keys(e.v || {}).slice(0, 8).join(',')}`);
  }
  // 找名字像 build/meta/env 的
  for (const e of ents) {
    if (/build|meta|env|version|start/i.test(String(e.s))) {
      console.log(`    * s=${e.s}: ${JSON.stringify(e.v).slice(0, 200)}`);
    }
  }
} catch (err) {
  console.log('  解析失败: ' + err.message);
}

console.log('');
console.log('=== _run.json 里有没有版本信息 ===');
try {
  const r = JSON.parse(readFileSync(join(D, '_run.json'), 'utf8'));
  console.log('  keys: ' + Object.keys(r).join(', '));
  for (const k of Object.keys(r)) {
    const v = r[k];
    if (typeof v === 'string' && /[0-9a-f]{8,}/i.test(v)) {
      console.log(`    ${k} = ${String(v).slice(0, 80)}`);
    }
  }
} catch (err) {
  console.log('  读不到 _run.json');
}
