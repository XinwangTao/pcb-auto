"""修 goodCut 样本：缺 footprint 字段，导致 PnP 推导与 USB-C 判据失败。

真实 cutout 有 `footprint: 'USB-C_SMD-TYPE-C-31-M-12_1'`，
而「开口在正确的墙上」这条要用 PnP 真实坐标独立核对，
PnP 行又需要 footprint 才能判定。缺了它就是构造不完备的样本 —— 那是自测的错，不是闸门的错。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """    const goodCut = [{
      des: 'USB1', side: '+Y', distToEdge: 5.66, wallSource: 'rotation',
      cx: -11.633, cy: 19.863, cz: 6.55,
      sx: 9.5, sy: 8, sz: 4.1, width: 9.5, height: 4.1,
    }];"""
NEW = """    // 字段必须与真实产物一致（`proof.json` 实测）：
    //   `footprint` 不能省 —— 「开口在正确的墙上」要用 PnP 真实坐标独立核对，
    //   而 PnP 行靠 footprint 判定。缺字段造出来的样本是**不完备的**，
    //   那样它红的是自测的错，不是闸门该红的那一项。
    const goodCut = [{
      des: 'USB1',
      footprint: 'USB-C_SMD-TYPE-C-31-M-12_1',
      side: '+Y', distToEdge: 5.66, wallSource: 'rotation',
      cx: -11.633, cy: 19.863, cz: 6.55,
      sx: 9.5, sy: 8, sz: 4.1, width: 9.5, height: 4.1,
    }];"""
assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已补 footprint 字段')
