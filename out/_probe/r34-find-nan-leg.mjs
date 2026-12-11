// 查那 2 条 leg 不是有限数的记录 —— 它们是「缺失被当成够远」的实例。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'out';
for (const d of readdirSync(OUT)) {
  if (d.startsWith('_') || d === 'latest') continue;
  const full = join(OUT, d);
  try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
  const lp = join(full, '_log.json');
  if (!existsSync(lp)) continue;
  let lg;
  try { lg = JSON.parse(readFileSync(lp, 'utf8')); } catch { continue; }
  for (const e of (lg.entries || [])) {
    if (!e || e.s !== 'clearanceSkipTooShort' || !e.v) continue;
    const v = e.v;
    const a = Number(v.legA);
    const b = Number(v.legB);
    if (Number.isFinite(a) && Number.isFinite(b)) continue;
    console.log(`=== ${d} ===`);
    console.log(`  原始: ${JSON.stringify(v)}`);
    console.log('');
  }
}
