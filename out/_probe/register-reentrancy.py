"""把 lock-reentrancy 接进闸门清单并同步权威页。"""
import io

GATE = 'scripts/run-gates.mjs'
s = io.open(GATE, encoding='utf-8').read()
anchor = "  ['test/antenna-keepout-geometry.mjs'],\n];"
assert s.count(anchor) == 1, '锚点不唯一: %d' % s.count(anchor)
new = """  ['test/antenna-keepout-geometry.mjs'],
  // 锁可重入性：`build-board.mjs` 自己会等 .pipeline.lock，但不认识
  // PCB_AUTO_EDA_LOCK_TOKEN。于是照 AGENTS.md 的推荐形态
  //   eda-lock run -- node scripts/build-board.mjs ...
  // 去跑它 → 父进程持锁、子进程等锁 → **自己等自己** 900 秒后放弃（实测 exit=2，15 分钟）。
  // 而报错是「别的会话在跑同一仓库」—— 会把人引向「并发冲突」这个错误归因。
  // 本闸门判的是「误包时是否 1 秒内报错退出」，不是猜哪些文件在等锁。
  ['test/lock-reentrancy.mjs'],
];"""
s = s.replace(anchor, new)
io.open(GATE, 'w', encoding='utf-8').write(s)
print('  已接进闸门清单')
