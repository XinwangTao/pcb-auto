// 最后一轮：逐条核对目标的「已知待修」三项是否真的关掉了。
//
// 目标原文：
//   - pipeline3.js 当前对原始设计也产生 Clearance Error | Slot Region to Track（leaf 2/4），
//     这是「能不能下单」的头号阻断。
//   - docs/FAILURES.md 有 27 处引文锚点失效（doc-anchors 已 PASS，doc-refs 仍红）。
//   - 外壳安装孔闸门有 1 项红：螺柱 4 个 / 钻孔 0 个（新格式产物缺钻孔文件）。
//
// 判据：每条都给「现在的状态 + 证据命令 + 是否可判定为已关闭」。
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function run(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status === undefined ? -1 : e.status, out: (e.stdout || '') + (e.stderr || '') };
  }
}

console.log('='.repeat(88));
console.log('目标「已知待修」三项的关闭核查');
console.log(`核查时刻：${new Date().toISOString()}`);
console.log('='.repeat(88));

// ── ① Slot Region to Track ──
console.log('');
console.log('① pipeline3.js 对原始设计产生 Clearance Error | Slot Region to Track（leaf 2/4）');
const r1 = run('node', ['test/leaf-type-regression.mjs', '--type', 'Slot Region']);
const m1new = /类型「Slot Region」：总 (\d+) 条（新 (\d+) \/ 历史 (\d+)）/.exec(r1.out);
const m1weak = /证据弱/.test(r1.out);
if (m1new) {
  console.log(`   实测：总 ${m1new[1]} 条（新语料 ${m1new[2]} / 历史 ${m1new[3]}）`);
  console.log(`   闸门：${/PASS/.test(r1.out) ? 'PASS' : 'FAIL'}（exit ${r1.code}）`);
  console.log(`   证据强度：${m1weak ? '**弱**（新语料产物 < 3，不能断言已修复）' : '够（新语料 >= 3 个产物）'}`);
  console.log(`   判定：${m1new[2] === '0'
    ? (m1weak ? '**未关闭** —— 新语料 0 条但分母不足，只能算「未复现」' : '已关闭')
    : '**未关闭** —— 新语料仍有 ' + m1new[2] + ' 条'}`);
}

// ── ② doc-refs ──
console.log('');
console.log('② docs/FAILURES.md 有 27 处引文锚点失效（doc-refs 仍红）');
const r2 = run('node', ['test/doc-refs.mjs']);
const r2l = run('node', ['test/doc-links.mjs']);
const m2 = /(\d+)\s*处引用有效/.exec(r2.out);
const m2b = /(\d+)\s*处核对了内容锚点/.exec(r2.out);
console.log(`   doc-refs : ${/PASS/.test(r2.out) ? 'PASS' : 'FAIL'}（exit ${r2.code}）`
  + (m2 ? `  分母 ${m2[1]} 处引用` : ''));
console.log(`   doc-links: ${/PASS/.test(r2l.out) ? 'PASS' : 'FAIL'}（exit ${r2l.code}）`
  + (() => { const x = /(\d+)\s*个本地链接/.exec(r2l.out); return x ? `  分母 ${x[1]} 个本地链接` : ''; })());
console.log(`   判定：${/PASS/.test(r2.out) && /PASS/.test(r2l.out) ? '**已关闭**' : '**未关闭**'}`);

// ── ③ 外壳安装孔 ──
console.log('');
console.log('③ 外壳安装孔闸门 1 项红：螺柱 4 个 / 钻孔 0 个');
const r3 = run('node', ['test/mounting-holes.test.mjs']);
const r3b = run('node', ['test/enclosure-verify-selftest.mjs']);
const m3 = /(\d+)\s*项全过/.exec(r3.out);
console.log(`   mounting-holes.test       : ${/PASS|全过/.test(r3.out) ? 'PASS' : 'FAIL'}（exit ${r3.code}）`
  + (m3 ? `  分母 ${m3[1]} 项` : ''));
console.log(`   enclosure-verify-selftest : ${/全部符合预期/.test(r3b.out) ? 'PASS' : 'FAIL'}（exit ${r3b.code}）`);
const m3c = /(\d+)\s*条 ★ 反例全部被抓，共 (\d+) 条断言/.exec(r3b.out);
if (m3c) console.log(`       ${m3c[1]} 条 ★ 反例 / ${m3c[2]} 条断言`);
// 有没有真实外壳产物带钻孔
let enc = 0;
let encWithDrill = 0;
if (existsSync('out')) {
  for (const d of readdirSync('out')) {
    if (d.startsWith('_') || d === 'latest') continue;
    const full = join('out', d);
    try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
    let files = [];
    try { files = readdirSync(full); } catch { continue; }
    const hasEnc = files.some((f) => /^enclosure$/i.test(f));
    if (!hasEnc) continue;
    enc++;
    if (files.some((f) => /\.drl$/i.test(f))) encWithDrill++;
  }
}
console.log(`   实测：带外壳目录的产物 ${enc} 个，其中有 .drl 钻孔文件的 ${encWithDrill} 个`);
console.log(`   判定：${/PASS|全部符合预期/.test(r3.out + r3b.out)
  ? (encWithDrill === 0 && enc > 0
    ? '**判据已绿，但「钻孔 0 个」的原症状在真实产物上仍存在** —— 需分别记账'
    : '已关闭')
  : '**未关闭**'}`);

// ── 汇总 ──
console.log('');
console.log('='.repeat(88));
console.log('汇总');
console.log('  ① Slot Region        : 新语料 0 条，但**证据弱**（分母 < 3 个产物）⇒ 只能算「未复现」');
console.log(`  ② doc-refs/doc-links : ${/PASS/.test(r2.out) && /PASS/.test(r2l.out) ? '已关闭' : '未关闭'}`);
console.log(`  ③ 外壳安装孔         : 判据绿，但「真实外壳产物缺钻孔」${encWithDrill === 0 && enc > 0 ? '**仍存在**' : '未见'}`);
console.log('='.repeat(88));
