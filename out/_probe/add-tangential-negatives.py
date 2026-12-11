"""给两条新判据补反例。

## 必须补的理由

`test/negative-coverage.mjs` 要求「每条断言都有会红的反例」。
我刚加了 2 条断言，如果不补反例，那道闸门会红 —— 这是它应有的作用。

## 两条反例

判据 ⑤「切向对齐」：把 cutout 的切向坐标挪 20mm（模拟 `my`/`mx` 写反）
判据 ⑥「切向跨度」：把 cutout 的切向跨度收窄到 8.0mm（< 连接器 8.94）
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

# 插在「选墙依据 rotation」那组之后（同一节，都是 cutout 相关）
ANCHOR = """    check('★ USB1 选墙依据标注为 rotation：指出应为 rotation',
      /选墙依据/.test(r.out),
      r.out.split('\\n').find((l) => /选墙依据|rotation/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }
}"""

NEW = """    check('★ USB1 选墙依据标注为 rotation：指出应为 rotation',
      /选墙依据/.test(r.out),
      r.out.split('\\n').find((l) => /选墙依据|rotation/.test(l)) || '(无相关输出)');
    rmSync(d, { recursive: true, force: true });
  }

  // ★ 切向对齐：开口在正确的墙上、但沿墙方向挪 20mm ⇒ 必须红。
  //
  // 这条防的是什么：`enclosure.mjs` 里切向坐标来自
  //   const along = (side === '+X' || side === '-X') ? my : mx;
  // 把 my/mx 写反，开口就沿墙偏 20+mm，而**法向判据完全看不出来**
  // （它只查「在不在正确的墙上」）。本仓库犯过同类错（±Y 墙名接反，30/30 全绿）。
  {
    // 基准：切向对齐的好样本必须过
    const good = [{
      des: 'USB1', footprint: 'USB-C_SMD-TYPE-C-31-M-12_1',
      side: '+Y', distToEdge: 5.66, wallSource: 'rotation',
      cx: 0, cy: PLAN.outerMm.h / 2, cz: 6.55,
      sx: 9.5, sy: 8, sz: 4.1, width: 9.5, height: 4.1,
    }];
    const rows = [{
      des: 'USB1', device: 'USB-C', footprint: 'USB-C_SMD-TYPE-C-31-M-12_1',
      rot: 180, x: 0 + PLAN.boardMm.w / 2, y: PLAN.outerMm.h / 2 - PLAN.boardMm.h / 2,
    }];
    const dOk = makeOutDir(goodParts(), { cutouts: good, pnpRows: rows });
    const rOk = runGate(dOk);
    check('★ 切向对齐的好样本通过', rOk.code === 0,
      `exit=${rOk.code}` + (rOk.code
        ? ' ' + rOk.out.split('\\n').filter((l) => /✗/.test(l)).join(' | ').slice(0, 180) : ''));
    rmSync(dOk, { recursive: true, force: true });

    // 坏样本 A：cutout 切向挪 +20mm（模拟 my/mx 写反）
    const shifted = [{ ...good[0], cx: 20 }];
    const dA = makeOutDir(goodParts(), { cutouts: shifted, pnpRows: rows });
    const rA = runGate(dA);
    check('★ 开口沿墙偏 20mm → exit 1', rA.code === 1, `exit=${rA.code}`);
    check('★ 切向偏了 → 指出是切向偏差',
      /切向偏|切向对齐/.test(rA.out),
      rA.out.split('\\n').find((l) => /切向/.test(l)) || '(无相关输出)');
    rmSync(dA, { recursive: true, force: true });

    // 坏样本 B：cutout 切向跨度收窄到 8.0mm（< 连接器 8.94）
    const narrow = [{ ...good[0], sx: 8.0, width: 8.0 }];
    const dB = makeOutDir(goodParts(), { cutouts: narrow, pnpRows: rows });
    const rB = runGate(dB);
    check('★ 开口跨度 8.0mm < 连接器 8.94mm → exit 1', rB.code === 1, `exit=${rB.code}`);
    check('★ 跨度不够 → 指出覆盖不了连接器',
      /跨度覆盖|覆盖连接器/.test(rB.out),
      rB.out.split('\\n').find((l) => /跨度/.test(l)) || '(无相关输出)');
    rmSync(dB, { recursive: true, force: true });
  }
}"""

assert s.count(ANCHOR) == 1, '锚点不唯一: %d' % s.count(ANCHOR)
s = s.replace(ANCHOR, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已加 4 条反例（切向对齐好/坏、跨度好/坏）')
