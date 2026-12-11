// 查失败分支为什么也留下 artifactsFormat = null。
//
// 现状：
//   Mic_V4-094323  _run.json.ok=false  ⇒ 走失败分支
//   _gates.independent.json: artifactsFormat=null
//   而失败分支的 fix-artifacts 调用在 L1349（if ($envList.Count -gt 0) { if (Test-Path $logPath) {...} }）
//
// 两种可能：
//   (a) $envList.Count -eq 0 或 Test-Path $logPath 为假 ⇒ 根本没进去 ⇒ LastFmtBad 保持初值
//   (b) 进去了但 $script:LastFmtBad 的作用域/赋值有问题
//
// 还需查：$bestFmtBad 在失败分支里有被赋值吗？
//   L1554  $bestDrcReOk = $drcReOk; ... $bestFmtBad = $fmtBad
//   L1678  $bestDrcReOk = $drcRe2Ok; ... $bestFmtBad = $fmt2Bad
// 这两行在**哪条路径上**？如果 ok=false 时走的是另一条 break 路径，就永远不到 L1554。
import { readFileSync } from 'node:fs';

const lines = readFileSync('run-all.ps1', 'utf8').split('\n');

function live(l) {
  const t = l.trim();
  if (t.startsWith('#')) return '';
  return l.replace(/#.*$/, '');
}

console.log('=== 失败分支的结构（L1240-1290）===');
for (let k = 1240; k <= 1290; k++) {
  if (lines[k - 1] === undefined) break;
  const t = live(lines[k - 1]);
  if (!t.trim()) continue;
  console.log(`${String(k).padStart(5)}| ${t.slice(0, 112)}`);
}

console.log('');
console.log('=== $bestFmtBad 的所有赋值点及所在行 ===');
for (let i = 0; i < lines.length; i++) {
  const t = live(lines[i]);
  if (/bestFmtBad\s*=/.test(t)) {
    console.log(`  L${i + 1}: ${t.trim().slice(0, 100)}`);
    // 向上找最近的 break / if
    for (let k = i; k >= 1; k--) {
      const u = live(lines[k - 1]).trim();
      if (/^(break|continue)\b/.test(u) || /^if\s*\(/.test(u)) {
        console.log(`         ↑ 最近的 L${k}: ${u.slice(0, 96)}`);
        break;
      }
    }
  }
}

console.log('');
console.log('=== 失败分支里的 break / continue（L1200-1900）===');
for (let k = 1200; k <= 1900; k++) {
  const t = live(lines[k - 1]);
  if (!t) continue;
  const u = t.trim();
  if (/^(break|continue)\b/.test(u)) {
    console.log(`  L${k}: ${u.slice(0, 100)}`);
  }
}

console.log('');
console.log('=== 结论推理 ===');
console.log('  Mic_V4 的 _run.json.ok = false');
console.log('  ⇒ 走失败分支');
console.log('  ⇒ 需要看失败分支是否给 $bestFmtBad 赋值，以及是否 break 出循环');
