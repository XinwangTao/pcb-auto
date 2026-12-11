// 对比新旧产物的 DRC 叶子数与净空带，判断「加禁区」是改善还是恶化。
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const RUNS = [
  ['旧（无 _antennaKeepout）', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-211552'],
  ['新（有 _antennaKeepout）', 'out/AI_ESP32_C3_最小系统_13pc12u-20261207-231232'],
];

for (const [tag, dir] of RUNS) {
  console.log('='.repeat(76));
  console.log(tag + '  ' + dir);
  if (!existsSync(dir)) { console.log('  目录不存在'); continue; }

  // _run.json 自述
  try {
    const rj = JSON.parse(readFileSync(dir + '/_run.json', 'utf8'));
    const g = rj.gates || {};
    console.log('  _run.json.ok:', rj.ok, ' gates.drcPassed:', g.drcPassed,
      ' drcLeafCount:', g.drcLeafCount !== undefined ? g.drcLeafCount : '(无此键)');
    // 打印所有 gates 键，看叶子数藏在哪
    const keys = Object.keys(g);
    if (keys.length) console.log('  gates 键:', keys.join(', '));
  } catch (e) { console.log('  _run.json 读不到:', e.message); }

  // 遥测
  try {
    const lg = JSON.parse(readFileSync(dir + '/_log.json', 'utf8'));
    const ent = lg.entries || [];
    const ak = ent.find((e) => e && e.s === 'antennaKeepout');
    console.log('  antennaKeepout:', ak ? JSON.stringify({
      built: ak.v && ak.v.built, box: ak.v && ak.v.box,
      overhangMil: ak.v && ak.v.overhangMil,
      intruders: ak.v && ak.v.intruders, padsInBox: ak.v && ak.v.padsInBox,
      note: ak.v && ak.v.skipped,
    }) : '(无)');
    // DRC 相关事件里找叶子数
    for (const e of ent) {
      if (!e || !e.s) continue;
      if (/drc/i.test(e.s)) {
        const v = JSON.stringify(e.v || {});
        if (/\d{2,}/.test(v) && v.length < 400) console.log('    ' + e.s + ': ' + v.slice(0, 300));
      }
    }
  } catch (e) { console.log('  _log.json 读不到:', e.message); }

  // fabcheck
  const r = spawnSync(process.execPath, ['scripts/fabcheck.js', dir], { encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout || '') + (r.stderr || '');
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    console.log('  fabcheck: verdict=' + j.verdict + ' blockerCount=' + j.blockerCount,
      ' warningCount=' + j.warningCount);
    console.log('  blockerIds: ' + JSON.stringify(j.blockerIds));
  } catch { console.log('  fabcheck 解析失败'); }
  console.log('');
}
