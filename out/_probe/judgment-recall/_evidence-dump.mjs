// 一次性侦察脚本（非交付物）：把 24 个候选目录的全部自评证据摊平，供分类用。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:/dsh/ws/pcb-auto';
const census = JSON.parse(fs.readFileSync(path.join(ROOT, 'out/_probe/fab-census.json'), 'utf8'));
const cands = census.rows.filter((r) => r.self_ok === false && r.fab_exit === 0);

const readJ = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

for (const r of cands) {
  const dir = path.join(ROOT, 'out', r.dir);
  const runs = fs.readdirSync(dir).filter((n) => /^_run(-\d+)?(-.*)?\.json$/.test(n)).sort();
  const gi = readJ(path.join(dir, '_gates.independent.json'));
  const run = readJ(path.join(dir, '_run.json'));
  const g = (run && run.gates) || {};
  console.log('\n### ' + r.dir);
  console.log('  runVariants: ' + runs.map((n) => {
    const j = readJ(path.join(dir, n));
    return n + '=' + (j ? String(j.ok) : 'ERR');
  }).join(' '));
  console.log('  self: ok=' + (run && run.ok) + ' errors=' + g.errors + ' mismatches=' + g.mismatches
    + ' routeState=' + g.routeState + ' routeRecovered=' + g.routeRecovered
    + ' drcPassed=' + g.drcPassed + ' drcLeaf=' + g.drcLeafCount
    + ' exports=' + g.exportsOk + '/' + g.exportsTotal + ' artifacts=' + g.artifacts
    + ' outlineOk=' + g.outlineOk + ' placementOk=' + g.placementOk + ' imported=' + g.imported
    + ' schDrcErrors=' + g.schDrcErrors);
  if (g.errorList && g.errorList.length) console.log('  errorList: ' + JSON.stringify(g.errorList));
  if (g.netlistFinal) console.log('  netlistFinal: measurable=' + g.netlistFinal.measurable
    + ' source=' + g.netlistFinal.source + ' n=' + g.netlistFinal.mismatches
    + ' sample=' + JSON.stringify(g.netlistFinal.listSample));
  console.log('  indep: ' + (gi ? ('finalOk=' + gi.finalOk + ' exitWhy=' + JSON.stringify(gi.exitWhy)
    + ' gates=' + JSON.stringify(gi.gates)) : 'NONE'));
  // 产物清单
  const arts = fs.readdirSync(dir).filter((n) => /\.(zip|pdf|step|csv|xlsx|json)$/i.test(n) && !n.startsWith('_'));
  console.log('  artifacts(' + arts.length + '): ' + arts.join(','));
}
