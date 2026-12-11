"""补最后一条反例：`开口 选墙依据标注为 rotation`。

## 为什么它重要

这条断言检查 `c.wallSource === 'rotation'` —— 即「外墙推导依据是元件旋转角」。

它为什么需要反例：如果 `_enclosure-verify.mjs` 把它写成
`c.wallSource === 'rotation' || true`，或者干脆漏掉这个字段，
那么**一个靠猜（而非靠旋转角）推出的墙面照样通过**。
而墙面猜错 = USB-C 开口开在没有插头的墙上 = **用户插不进去**。
这正是用户在 ESP32 那块板上报的原始问题（「USB 方向反了」）的同一类。

## 注入方式

`makeOutDir` 的 `cutouts` 原样写进 proof.json，所以直接把
`wallSource` 改成 `'guess'` 即可造坏值。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

# 插在 16b 组的末尾（lid 组之前）
ANCHOR = """  {
    const d = makeOutDir(goodParts(), { smallFiles: true });
    const r = runGate(d);
    check('★ 产物文件过小 → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 过小 → 指出字节数不足',
      /非空/.test(r.out) && /B </.test(r.out),
      r.out.split('\\n').find((l) => /非空/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }
}"""

NEW = """  {
    const d = makeOutDir(goodParts(), { smallFiles: true });
    const r = runGate(d);
    check('★ 产物文件过小 → exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 过小 → 指出字节数不足',
      /非空/.test(r.out) && /B </.test(r.out),
      r.out.split('\\n').find((l) => /非空/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // 选墙依据必须是 rotation（不是「猜的」）。
  // 这条为什么必须有反例：如果它写成 `wallSource === 'rotation' || true`、
  // 或漏读这个字段，那么一个**靠猜**推出的墙面照样通过 ——
  // 而墙面猜错 = USB-C 开口开在没有插头的墙上 = **用户插不进去**。
  // 这正是用户报的原始问题（「USB 方向反了」）的同一类错误。
  {
    const goodCut = [{
      des: 'USB1', side: '+Y', distToEdge: 5.66, wallSource: 'rotation',
      cx: -11.633, cy: 19.863, cz: 6.55,
      sx: 9.5, sy: 8, sz: 4.1, width: 9.5, height: 4.1,
    }];
    // 先确认好样本这组 cutout 是绿的（否则下面的红不是这条造成的）
    const dOk = makeOutDir(goodParts(), { cutouts: goodCut });
    const rOk = runGate(dOk);
    check('★ 选墙依据 rotation 的好样本通过', rOk.code === 0, `exit=${rOk.code}`);
    rmSync(dOk, { recursive: true, force: true });

    // 坏值：把 wallSource 改成 'guess'
    const badCut = [{ ...goodCut[0], wallSource: 'guess' }];
    const d = makeOutDir(goodParts(), { cutouts: badCut });
    const r = runGate(d);
    check('★ 选墙依据写成 guess（非 rotation）→ exit 1', r.code === 1, `exit=${r.code}`);
    check('★ 依据不对 → 指出应为 rotation',
      /选墙依据/.test(r.out),
      r.out.split('\\n').find((l) => /选墙依据|rotation/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }
}"""

assert s.count(ANCHOR) == 1, '锚点不唯一: %d' % s.count(ANCHOR)
s = s.replace(ANCHOR, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已补「选墙依据 rotation」反例')
