"""给 --check-claim 加一个真正的 A/B 模式：--ab-claim。

## 问题（上一版暴露的）

`--check-claim ESP32S3_Wireless_Mic_V3 18 7 1625x3700`
→ 范围 [7, 33]，7 在范围内 → 判「不成立」。

但它把**处理组和对照组混进了同一个范围**：
- 无盒（对照）：33, 18, 13
- 有盒（处理）：7, 7, 7

7 当然在 [7,33] 里 —— 因为 7 就是处理组自己的值。

**「新值对全部历史值」这个问法是错的。**
正确的问法是：**处理组与对照组是否分离？**

## 修法

加 `--ab-claim <设计> <WxH>`：
  用 `_copperVoids` 遥测（`declared > 0`）自动分组，比较两组的叶子分布：

  ① 两组是否**不重叠**（有盒 max < 无盒 min，或反之）⇒ 分离，改善成立
  ② 有重叠 ⇒ 不成立，报出重叠区间
  ③ 任一组样本 < 2 ⇒ exit 2（算不出分布，不许下结论）

这样判定就不再依赖「某个魔数范围」，而是两组样本的直接对比。

同时 `--check-claim` 保留，但文案改清楚：它回答的是
「这个新值在该设计历史上常不常见」，**不是**「改动是否有效」。
"""
import io

P = 'test/drc-leaf-variance.mjs'
s = io.open(P, encoding='utf-8').read()

# ① --check-claim 的文案改清楚职责
OLD0 = """    console.log('  ✓ 新值突破了历史波动范围 —— 可以作为改善证据');
    process.exit(0);
  }
}"""
NEW0 = """    console.log('  ✓ 新值突破了历史波动范围 —— 可以作为改善证据');
    console.log('');
    console.log('  ⚠ 注意本模式的职责边界：它问的是「这个新值在该设计历史上常不常见」，');
    console.log('    不是「改动是否有效」。若该设计有处理组/对照组两组构建，');
    console.log('    请用 --ab-claim 直接比两组分布。');
    process.exit(0);
  }
}"""
assert s.count(OLD0) == 1, '锚点0 %d' % s.count(OLD0)
s = s.replace(OLD0, NEW0)

# ② 加 --ab-claim（插在 --check-claim 块之前）
OLD1 = """{
  const ai = process.argv.indexOf('--check-claim');"""

NEW1 = """// ── --ab-claim：真正的 A/B ─────────────────────────────────────────
//
// 用法：node test/drc-leaf-variance.mjs --ab-claim <设计名> [WxH]
//
// 用 `_copperVoids` 遥测自动分组（declared > 0 = 处理组，= 0 = 对照组），
// 比较两组的叶子分布是否**分离**。
//
// 为什么必须有这个模式：`--check-claim` 把新值与「全部历史值」比，
// 而「全部历史值」里本来就有处理组自己的值 —— 于是处理组的值必然「在范围内」，
// 任何改善都会被判不成立。实测就是这样：
//   Mic_V3 @1625x3700 有盒 [7,7,7] vs 无盒 [33,18,13]
//   --check-claim 看到的范围是 [7,33]（两组混在一起）⇒ 判不成立（错）
//   --ab-claim    看到 7 < 13 ⇒ 分离 ⇒ 成立（对）
{
  const ai = process.argv.indexOf('--ab-claim');
  if (ai > 0) {
    const [name, sizeArg] = process.argv.slice(ai + 1, ai + 3);

    // 重新扫一遍，带 _copperVoids 声明数
    const runsWithVoid = [];
    for (const d of readdirSync(OUT)) {
      if (d.startsWith('_') || d === 'latest') continue;
      const full = join(OUT, d);
      try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
      let nm = null;
      try { nm = JSON.parse(readFileSync(join(full, '_design.snapshot.json'), 'utf8')).name; } catch { /* */ }
      if (!nm) { const m = d.match(/^(.+)-(\\d{8})-(\\d{6})$/); if (m) nm = m[1]; }
      if (nm !== name) continue;

      let W = null, H = null, leaves = null;
      try {
        const r = JSON.parse(readFileSync(join(full, '_run.json'), 'utf8'));
        W = r.boardWidthMil; H = r.boardHeightMil;
        leaves = (r.gates || {}).drcLeafCount;
      } catch { continue; }
      if (!Number.isFinite(leaves)) continue;

      let nv = 0;
      try {
        const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
        const e = (lg.entries || []).find((x) => x && x.s === 'copperVoids');
        if (e && e.v && Number.isFinite(e.v.declared)) nv = e.v.declared;
      } catch { /* 无遥测 = 0 */ }

      if (sizeArg && `${W}x${H}` !== sizeArg) continue;
      runsWithVoid.push({ dir: d, nv, leaves, size: `${W}x${H}` });
    }

    console.log('');
    console.log(`── A/B：${name}${sizeArg ? ` @ ${sizeArg}` : ''} ──`);
    if (!runsWithVoid.length) {
      console.error(`✗ ${name} 没有可读的构建 —— 无法比对`);
      process.exit(2);
    }
    const sizes = [...new Set(runsWithVoid.map((r) => r.size))].sort();
    if (!sizeArg && sizes.length > 1) {
      console.error(`✗ 该设计有 ${sizes.length} 种板框：${sizes.join(', ')}`);
      console.error('  板框不同则布局空间不同，叶子数不可比。请指定：--ab-claim <设计> <WxH>');
      process.exit(2);
    }

    const treat = runsWithVoid.filter((r) => r.nv > 0).map((r) => r.leaves).sort((a, b) => a - b);
    const ctrl = runsWithVoid.filter((r) => r.nv === 0).map((r) => r.leaves).sort((a, b) => a - b);

    console.log(`  处理组（有 _copperVoids）${treat.length} 次：${treat.join(',') || '（无）'}`);
    console.log(`  对照组（无 _copperVoids）${ctrl.length} 次：${ctrl.join(',') || '（无）'}`);

    if (treat.length < 2 || ctrl.length < 2) {
      console.error('');
      console.error(`✗ 样本不足（处理组 ${treat.length} / 对照组 ${ctrl.length}，各需 ≥ 2）`);
      console.error('  这**不是**「没改善」，是「算不出来」—— 不许当结论用。');
      process.exit(2);
    }

    const tMin = treat[0], tMax = treat[treat.length - 1];
    const cMin = ctrl[0], cMax = ctrl[ctrl.length - 1];
    const overlap = !(tMax < cMin || cMax < tMin);

    console.log('');
    console.log(`  处理组范围 [${tMin}, ${tMax}]`);
    console.log(`  对照组范围 [${cMin}, ${cMax}]`);
    if (!overlap) {
      console.log(`  ⇒ **两组不重叠**（${tMax < cMin ? `处理组最大 ${tMax} < 对照组最小 ${cMin}` : `对照组最大 ${cMax} < 处理组最小 ${tMin}`}）`);
      console.log('  ✓ 分离成立 —— 可以作为改动有效的证据');
      process.exit(0);
    }
    console.error(`  ✗ 两组**重叠**于 [${Math.max(tMin, cMin)}, ${Math.min(tMax, cMax)}]`);
    console.error('    重叠 ⇒ 不能归因为改动，可能只是骰子。');
    process.exit(1);
  }
}

{
  const ai = process.argv.indexOf('--check-claim');"""
assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已加 --ab-claim（两组分布直接对比）+ 改清 --check-claim 的职责边界')
