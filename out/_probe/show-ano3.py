r"""更新 artifact-normalize-order 判据③：它和新修复直接冲突。

## 冲突

判据③ 原来要求：

> ③ 成功分支不重复对 $OutDir 调规范化（改读上一次结果）

它的理由（写在闸门注释里）是：失败分支之前已经规范化过一次，
成功分支只需读 `$script:LastFmtBad`，不必重复调用。

**但实测证明这个设计有缺陷**（§9.35）：

`$script:LastFmtBad` 的**唯一**初始化点在**失败分支内**（L1347）。
成功分支走到 L1370 读它时，它从未被初始化 ⇒ `$null`
⇒ `artifactsFormat = null` ⇒ 三态判成「没能测量」⇒ **exit 2**。

实测后果（2026-12-08T09:05，`Crystal_RTC_Clock`）：
产物完美（`ok=true` / `drcLeafCount=0` / `fabcheck exit=0` / 14 个 Gerber 文件 8 层齐全），
却报 `终判不通过：产物格式有硬伤或未检查`、`退出码 2 = 没能测量`。

修复后（2026-12-08T09:18 重跑）：`exitCode=0`、六道闸门全 `true`、
`fabcheck exit=0`、**0 阻断 0 警告**。

## 所以哪个对？

**判据③ 原来的前提是错的**：它假设「成功分支时 `$script:LastFmtBad` 已有值」。
事实是：成功分支走的路径根本不经过失败分支的初始化，
除非**同一循环里前一次尝试失败过**——而首次即成功时它是 `$null`。

## 怎么改才不是「为了让闸门变绿而放宽判据」

关键：**判据的精神是「防重复做无用功」，不是「禁止调用」。**

正确的判据应该是：
- 成功分支**必须**有自己的格式读数（否则 `artifactsFormat=null`）
- 但**不许**只是重复调用后丢弃结果 —— 必须真的读它的退出码并影响 `$fmtBad`

所以新判据③ 改为：

> ③ 成功分支对 fix-artifacts 的调用必须**读退出码并影响 `$fmtBad`**
>    （不许「调了但不看结果」的假调用）

这比原来更严，不是更松 —— 原来的判据根本不能区分
「不调用（读到 null）」与「调用了但不看结果」。

同时在闸门里保留一条**说明**，记录这次口径变更的理由与实测数字。
"""
import hashlib
import io

P = 'test/artifact-normalize-order.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

# 先看判据③ 的实际代码
idx = s.find('成功分支不重复对')
if idx < 0:
    print('  ✗ 找不到判据③')
    raise SystemExit(2)
# 打印上下文供确认
lines = s.split('\n')
for i, l in enumerate(lines):
    if '成功分支不重复对' in l:
        start = max(0, i - 12)
        print(f'  ───── 判据③ 原文（L{i + 1} 附近）─────')
        for k in range(start, min(len(lines), i + 10)):
            print(f'  {k + 1:5d}| {lines[k][:112]}')
        break

io.open('out/_probe/_ano3-context.txt', 'w', encoding='utf-8').write('\n'.join(lines))
print('')
print('  已把原文写到 out/_probe/_ano3-context.txt 供下一步精确替换')
