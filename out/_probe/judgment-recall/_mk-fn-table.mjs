// 一次性侦察（非交付物）：从 replay.json 生成 REPORT.md 用的假阴性表格，避免手抄错。
import fs from 'node:fs';
const R = JSON.parse(fs.readFileSync('D:/dsh/ws/pcb-auto/out/_probe/judgment-recall/replay.json', 'utf8'));
const SO = { pass: 'PASS', fail: 'FAIL', unreadable: '读不出' };
const lines = [];
lines.push('| # | 目录 | 当时自评失败的显式原因（取自 `_run.json.gates`） | 今日 fabcheck | 归因类 | 第二判据 | 被更晚成功构建取代 |');
lines.push('|---|---|---|---|---|---|---|');
R.falseNegatives.forEach((f, i) => {
  const so = f.secondOpinion ? SO[f.secondOpinion.kind] : '—';
  const supCell = f.supersede
    ? (f.supersede.superseded
      ? `是（其后 ${f.supersede.laterBuilds} 个构建，其中 ${f.supersede.laterOkBuilds} 个自评 ok=true）`
      : `**否**（其后 ${f.supersede.laterBuilds} 个构建，0 个自评 ok=true）`)
    : '—';
  const reason = String(f.selfReason || '未知').replace(/\|/g, '/');
  lines.push(`| ${i + 1} | \`${f.dir}\` | ${reason} | PASS（0 阻断 / ${f.fabWarnings} 警告） | \`${f.classId}\` | ${so} | ${supCell} |`);
});
fs.writeFileSync('D:/dsh/ws/pcb-auto/out/_probe/judgment-recall/_fn-table.md', lines.join('\n') + '\n');
console.log(lines.join('\n'));
