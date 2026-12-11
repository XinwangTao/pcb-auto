"""给 slot-keepout-structural 加 PCB_AUTO_PIPE_PATH 覆盖，让反向证明不必碰共享文件。

## 为什么必须改

我第一版的反向证明直接往 `scripts/pipeline3.js` 里写注入再还原。
而那个文件**由另一条会话持有**（本轮实测它的 git diff 从 45 行涨到 52 行，
说明一直在被写）。我写进去再还原，等于在跟另一个写者抢同一个文件 ——
如果它在我读和写之间改了一行，我的还原会把那行抹掉，**而且不报错**。

这次运气好：还原后三个关键串各出现 1 次、syntax PASS。但那是运气，不是方法。

而且那轮注入 ①②③ 全都没变红 —— 很可能就是竞态导致的
（我写完、别的进程又写回、闸门读到的是对方版本）。

## 改成

和 `test/gates-degrade-safely.mjs` 的 `PCB_AUTO_GATE_ROOT` 同一个模式：
闸门支持 `PCB_AUTO_PIPE_PATH`，反向证明指向一份**临时副本**。
共享文件一个字节都不碰。
"""
import io

P = 'test/slot-keepout-structural.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """// ④ 根因必须在源码里仍然成立（否则本闸门的解释是过期的）
const pipePath = join(ROOT, 'scripts', 'pipeline3.js');
if (!existsSync(pipePath)) {
  console.error('环境问题：读不到 scripts/pipeline3.js —— 无法核对根因，没测成');
  process.exit(2);
}"""
NEW = """// ④ 根因必须在源码里仍然成立（否则本闸门的解释是过期的）
//
// `PCB_AUTO_PIPE_PATH` 只给**反向证明**用：它指向一份临时副本，于是注入
// 不必去碰 `scripts/pipeline3.js` —— 那个文件由另一条会话持有。
// 我第一版直接往共享文件里注入再还原，等于跟另一个写者抢同一个文件；
// 若它在我的读与写之间改了一行，我的还原会把那行抹掉**且不报错**。
// 这次运气好没出事，但那是运气，不是方法。
const pipePath = process.env.PCB_AUTO_PIPE_PATH
  ? resolve(process.env.PCB_AUTO_PIPE_PATH)
  : join(ROOT, 'scripts', 'pipeline3.js');
if (!existsSync(pipePath)) {
  console.error(`环境问题：读不到 ${pipePath} —— 无法核对根因，没测成`);
  process.exit(2);
}"""
assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已加 PCB_AUTO_PIPE_PATH 覆盖')
