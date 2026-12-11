// 验证：失败轮次的产物是否从未被 fix-artifacts 规范化？
//
// 推断：run-all.ps1 L1336 打印「流水线自述通过，开始独立校验」之后才是
//   L1343 的 fix-artifacts.js 调用。而失败分支在 L1330 就 continue 了。
//   ⇒ ok=false 的尝试，其产物 PnP.csv 仍是 EDA 原版（UTF-16LE + TAB）。
//
// 判据：按 _run.json.ok 分组，统计 PnP.csv 的编码/分隔符。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
const rows = [];

for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const rp = join(full, '_run.json');
  const pp = join(full, 'PnP.csv');
  if (!existsSync(rp) || !existsSync(pp)) continue;
  let run;
  try { run = JSON.parse(readFileSync(rp, 'utf8')); } catch { continue; }

  let buf;
  try { buf = readFileSync(pp); } catch { continue; }
  const utf16 = buf[0] === 0xFF && buf[1] === 0xFE;
  const utf8bom = buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF;
  const txt = utf16 ? buf.slice(2).toString('utf16le') : buf.toString('utf8');
  const line1 = txt.split(/\r?\n/)[1] || '';
  const tabs = line1.split('\t').length - 1;
  const commas = line1.split(',').length - 1;
  const sep = tabs > commas ? 'TAB' : 'CSV';
  const hasUnit = /\d+\.\d+mm/.test(line1);

  rows.push({ dir: d, ok: run.ok === true, utf16, utf8bom, sep, hasUnit });
}

const groups = {
  'ok=true': rows.filter((r) => r.ok),
  'ok=false': rows.filter((r) => !r.ok),
};

console.log('=== PnP.csv 格式 vs 流水线自述 ok（分母 = 有 _run.json + PnP.csv 的产物）===');
console.log(`  总样本: ${rows.length}`);
console.log('');

for (const [label, list] of Object.entries(groups)) {
  if (!list.length) { console.log(`  ${label}: 0 个`); continue; }
  const raw = list.filter((r) => r.utf16 || r.sep === 'TAB' || r.hasUnit);
  const good = list.length - raw;
  console.log(`  ${label}: ${list.length} 个`);
  console.log(`    原始格式（UTF-16 或 TAB 或带 mm）: ${raw.length} = ${((100 * raw.length) / list.length).toFixed(1)}%`);
  console.log(`    已规范化                       : ${good} = ${((100 * good) / list.length).toFixed(1)}%`);
  if (raw.length && raw.length <= 8) {
    console.log('    原始样本:');
    for (const r of raw) {
      console.log(`      ${r.dir.slice(-26)}  utf16=${r.utf16} sep=${r.sep} unit=${r.hasUnit}`);
    }
  }
}

console.log('');
console.log('=== 判定 ===');
const okRaw = groups['ok=true'].filter((r) => r.utf16 || r.sep === 'TAB' || r.hasUnit).length;
const failRaw = groups['ok=false'].filter((r) => r.utf16 || r.sep === 'TAB' || r.hasUnit).length;
const okN = groups['ok=true'].length;
const failN = groups['ok=false'].length;

if (okN && failN) {
  const okPct = (100 * okRaw) / okN;
  const failPct = (100 * failRaw) / failN;
  console.log(`  成功轮次原始格式率: ${okRaw}/${okN} = ${okPct.toFixed(1)}%`);
  console.log(`  失败轮次原始格式率: ${failRaw}/${failN} = ${failPct.toFixed(1)}%`);
  if (failPct > okPct + 20) {
    console.log('  ★ **失败轮次的产物几乎全是原始格式** —— 证实规范化被放在「自述通过」之后。');
    console.log('    后果：任何失败轮次交付出去的 PnP/BOM 贴片机都读不了。');
  } else {
    console.log('  两者接近 ⇒ 我的推断不成立，规范化没有被 success 分支挡住。');
  }
}
