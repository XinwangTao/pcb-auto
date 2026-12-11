"""修 prove-pvp：注入② 要改的是新写法（不是 hasCmd?3:2）。"""
import io

P = 'out/_probe/prove-pvp.py'
s = io.open(P, encoding='utf-8').read()

OLD = """assert 'const step = hasCmd ? 3 : 2;' in t
t = t.replace('const step = hasCmd ? 3 : 2;', 'const step = 1;')
t = t.replace('for (let i = 0; i + 1 < vidx.length; i += step) {',
              'for (let i = 0; i < vidx.length - 1; i++) {')"""

NEW = """# 注入②：把新写法（滤字符串 + 两两分组）改回旧的 i++ 写法
OLD_BLOCK = \"\"\"        const nums = [];
        for (const v of vidx) {
          if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
        }
        const vx = [], vy = [];
        for (let i = 0; i + 1 < nums.length; i += 2) {
          vx.push(nums[i]); vy.push(nums[i + 1]);
        }\"\"\"
NEW_BLOCK = \"\"\"        const vx = [], vy = [];
        for (let i = 0; i < vidx.length - 1; i++) {
          if (typeof vidx[i] === 'number' && typeof vidx[i + 1] === 'number') {
            vx.push(vidx[i]); vy.push(vidx[i + 1]);
          }
        }\"\"\"
assert OLD_BLOCK in t, '找不到新写法块'
t = t.replace(OLD_BLOCK, NEW_BLOCK)"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已修注入②：改的是新写法块')
