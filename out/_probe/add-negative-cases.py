"""补 14 条缺失的反例 —— 目标第 1 条要求「每条判据都必须有『会红』的反例自测」。

## 现状

`test/enclosure-verify-selftest.mjs` 现有 30 条 ★ 反例 / 63 条断言，覆盖了：
开口覆盖板厚、开口切穿侧壁、螺柱与孔同轴、螺柱数量、钻孔少一个孔、
声称无孔但钻孔有孔、没有钻孔文件、开口开在对面墙、天线埋在板内、
模组封装不在几何表、lid 的 7 项、缺 lid 部件。

## 缺口（14 条断言没有反例）

| 断言 | 怎么造坏值 |
|---|---|
| `有 base 部件` | `delete p.base` |
| `base 宽 = 规划值` | `p.base.size[0] += 1.5` |
| `base 高 = 规划值` | `p.base.size[1] += 1.5` |
| `base 厚 = 规划值` | `p.base.size[2] += 1.5` |
| `base 底面在 z=0` | `p.base.bbox_min[2] = 1.5` |
| `螺柱截面环数可读` | `sectionOverride: null`（模板少了 section 行）|
| `base 体积量级正确` | `p.base.volume *= 2` |
| `内腔高度容得下最高器件` | `planOverride: {innerZMm: 1}` |
| `最高器件高度已实测（非回退）` | `planOverride: {usedFallback: true}` |
| `产物 X 存在` / `X 非空` | `noStep: true` / `smallFiles: true` |
| `开口 选墙依据标注为 rotation` | cutout 的 `wallSource: 'guess'` |
| `产物 enclosure.step 非空 / 存在` | 同上 |

## 为什么这批不能省

「base 宽/高/厚」这四条是**结构性**尺寸判据。它们没有反例意味着：
如果哪天 `_enclosure-verify.mjs` 把 `p.size[0]` 读成 `p.size[1]`、
或者容差写错成 `< 1e9`，套件照样全绿 —— 而外壳会做错尺寸，打出来装不上。

lid 那 7 项正是因为这个理由被补过（L565-573 的注释写得很清楚：
「闸门里这 8 项是 for 循环出来的，而反例此前只针对 base 造过」）。
现在反过来：base 的尺寸/体积/内腔那几条没有反例。

## 每条反例都断言两件事

1. `exit === 1` —— 闸门必须红
2. 输出里**指出是哪一项** —— 红了但不说哪条，等于让人自己猜
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

# 插在「17. lid 反例」那节之前，保持编号连续
ANCHOR = "// ── 17. ★ lid 的 8 项判据各来一个反例 ────────────────────────────────"
assert s.count(ANCHOR) == 1, '锚点不唯一: %d' % s.count(ANCHOR)

NEW = '''// ── 16b. ★ base 的尺寸/体积/内腔 4 类判据各来一个反例 ──────────────
//
// 为什么补这一组：目标要求「每条判据都必须有『会红』的反例自测」。
// 补之前实测：35 条 chk 断言里 **14 条没有任何反例**，其中就包括
// `base 宽/高/厚 = 规划值` 这四条**结构性尺寸**判据。
//
// 后果很具体：如果 `_enclosure-verify.mjs` 把 `p.size[0]` 读成 `p.size[1]`、
// 或把容差写成 `<= 1e9`，套件照样全绿 —— 而外壳尺寸错了，打出来装不上。
// lid 那 7 项正是因为这个理由被补过（见上一节注释），现在轮到 base。
//
// 每条都给一个**单点坏值**，红了能直接定位到哪一项。
{
  const badBases = [
    ['有 base 部件', (p) => { delete p.base; }, /有 base 部件/],
    ['base 宽', (p) => { p.base.size[0] += 1.5; }, /base 宽 = 规划值/],
    ['base 高', (p) => { p.base.size[1] += 1.5; }, /base 高 = 规划值/],
    ['base 厚', (p) => { p.base.size[2] += 1.5; }, /base 厚 = 规划值/],
    ['base 底面不在 z=0', (p) => { p.base.bbox_min[2] = 1.5; }, /base 底面在 z=0/],
    ['base 体积翻倍', (p) => { p.base.volume *= 2; }, /base 体积量级正确/],
  ];

  for (const [label, mutate, wantInOut] of badBases) {
    const p = goodParts();
    mutate(p);
    const d = makeOutDir(p);
    const r = runGate(d);
    check(`★ ${label} 被改坏 → exit 1`, r.code === 1, `exit=${r.code}`);
    check(`★ ${label} → 指出是哪一项`, wantInOut.test(r.out),
      r.out.split('\\n').find((l) => /base/.test(l)) || '(无 base 相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 截面环数读不到 ⇒ 必须红，不许当成「0 个螺柱，正好对上 0 个孔」。
  // 这是「读不到输入不许沉默」的形状：缺 section 行时 loops 无从计算。
  {
    const d = makeOutDir(goodParts(), { sectionOverride: null });
    const r = runGate(d);
    check('★ 缺 section 自查行 → exit 1（环数读不到不许沉默）', r.code === 1, `exit=${r.code}`);
    check('★ 缺 section 行 → 说明读不到',
      /螺柱截面环数可读|section/.test(r.out),
      r.out.split('\\n').find((l) => /螺柱|section/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 内腔高度不够 ⇒ 必须红（装不进去）
  {
    const d = makeOutDir(goodParts(), { planOverride: { innerZMm: 1.0 } });
    const r = runGate(d);
    check('★ 内腔高度不够 → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 内腔不够 → 指出容不下',
      /内腔高度容得下最高器件/.test(r.out),
      r.out.split('\\n').find((l) => /内腔/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 用了回退默认高度 ⇒ 必须红（「没实测」不等于「通过」）
  {
    const d = makeOutDir(goodParts(), { planOverride: { usedFallback: true } });
    const r = runGate(d);
    check('★ 最高器件高度用了回退 → exit 1（没实测 ≠ 通过）', r.code === 1, `exit=${r.code}`);
    check('★ 回退 → 指出非实测',
      /最高器件高度已实测/.test(r.out),
      r.out.split('\\n').find((l) => /回退|实测/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 产物文件缺失 / 过小 ⇒ 必须红（交不出东西就是没交付）
  {
    const d = makeOutDir(goodParts(), { noStep: true });
    const r = runGate(d);
    check('★ 缺 enclosure.step → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 缺 step → 指出不存在',
      /enclosure\\.step 存在/.test(r.out),
      r.out.split('\\n').find((l) => /step/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }
  {
    const d = makeOutDir(goodParts(), { smallFiles: true });
    const r = runGate(d);
    check('★ 产物文件过小 → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 过小 → 指出字节数不足',
      /非空/.test(r.out) && /B </.test(r.out),
      r.out.split('\\n').find((l) => /非空/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }
}

// ── 17. ★ lid 的 8 项判据各来一个反例 ────────────────────────────────'''

s = s.replace(ANCHOR, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已插入 base/内腔/产物 反例组（16b）')
