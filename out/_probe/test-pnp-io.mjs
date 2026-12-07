// 验证 pnp-io：两种真实格式都要读出来，数值要一致，坏输入要报错。
import { readPnp } from '../../scripts/pnp-io.mjs';

const CASES = [
  ['旧 UTF-8 逗号 135639', 'out/AI_ESP32_C3_最小系统_13pc12u-20261206-135639', 13, 'U1'],
  ['旧 UTF-8 逗号 15pl29e', 'out/AI_ESP32_C3_最小系统_15pl29e-20261206-141003', 15, 'U1'],
  // usbc-port 上没有 ESP32 模组，位号是 USB1/R/C/H/D —— 用 USB1 当探针
  ['旧 UTF-8 逗号 usbc-port', 'out/AI_USB_C_入口板_8pvva6-20261206-145233', 8, 'USB1'],
  ['新 UTF-16 tab 194455', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-194455', 13, 'U1'],
];

let fails = 0;
const ok = (n, c, d) => { if (c) console.log(`  ok   ${n}`); else { console.log(`  FAIL ${n}${d ? ' — ' + d : ''}`); fails++; } };

for (const [tag, dir, expectRows, probe] of CASES) {
  const r = readPnp(dir);
  console.log(`\n[${tag}]`);
  ok('读成功', r.ok, r.why);
  if (!r.ok) continue;
  console.log(`  编码=${r.enc}  分隔符=${r.delim === '\t' ? 'tab' : 'comma'}  行数=${r.rows.length}`);
  ok(`行数 ≈ ${expectRows}`, Math.abs(r.rows.length - expectRows) <= 1, `实得 ${r.rows.length}`);
  const u1 = r.rows.find((x) => x.des === probe);
  ok(`找到 ${probe}`, !!u1);
  if (u1) {
    console.log(`  ${probe} @(${u1.x.toFixed(3)}, ${u1.y.toFixed(3)}) rot=${u1.rot} fp=${u1.footprint.slice(0, 30)}`);
    ok(`${probe} 坐标是数字且在板内`, Number.isFinite(u1.x) && Number.isFinite(u1.y) && u1.x > 0 && u1.y < 0);
    ok(`${probe} rot 已归一化`, u1.rot === null || (u1.rot >= 0 && u1.rot < 360), `rot=${u1.rot}`);
  }
  // 每行都要有 footprint，否则天线/开口判据会瞎
  const noFp = r.rows.filter((x) => !x.footprint).length;
  ok('每行都有 footprint', noFp === 0, `${noFp} 行缺 footprint`);
}

// 坏输入：不存在的目录必须 ok:false，不能返回空数组冒充「板上没器件」
console.log('\n[坏输入]');
const bad = readPnp('out/__definitely_not_here__');
ok('缺文件 → ok:false', bad.ok === false, JSON.stringify(bad));
ok('缺文件 → 有原因', !!bad.why, String(bad.why));

console.log('');
if (fails) { console.error(`✗ ${fails} 项不过`); process.exit(1); }
console.log('pnp-io：两种真实格式都解析正确');
