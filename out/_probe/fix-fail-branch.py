r"""修失败分支：`$script:LastFmtBad` 设了却没转给 `$bestFmtBad`。

## 缺陷（本轮实测暴露，比 §9.35 更深一层）

§9.35 修了**成功分支**读 `$script:LastFmtBad` 拿到 `$null` 的问题。
本轮重跑 `Mic_V4`（`ok=false`，走**失败分支**），发现：

```
_gates.independent.json:
  "gates": {"pipelineSelfOk":false,"verifyArtifacts":false,
            "drcIndependent":null,"fabcheck":null,
            "artifactsFormat":null,"deliverableDocs":null}
```

`artifactsFormat` 仍是 `null`，但**失败分支明明跑了 fix-artifacts**（L1347-1360）：

```
L1347  $script:LastFmtBad = $false
L1349  fix-artifacts.js 调用
L1353  if ($fxCode0 -ne 0) { $script:LastFmtBad = $true; ... }
L1361  continue                          ← 直接进下一轮，从不转移
```

而 `$bestFmtBad` 只在 **L1582 / L1706** 被赋值（都在成功路径上）。
失败分支 `continue` 之后，若没有下一轮，循环结束，`$bestFmtBad` 保持 L1061 的 `$null`。

## 为什么这是缺陷而不是「合理的 null」

`null` 的三态语义是「**没测到**」。
但失败分支**确实测了** —— fix-artifacts 跑了、退出码读了、`$script:LastFmtBad` 有了值。
把「测过但结果不好」报成「没测到」，会让读的人去查环境，而真相是产物格式有问题（或没问题）。

**「测了但不过」和「没测」是两件事，不能共用 `null`。**
这正是仓库「闸门的退出码只有一个含义，别让它兼职」的同一个原则。

## 修法

在失败分支 `continue` 之前，把结果转移给 `$bestFmtBad`：

```powershell
# 失败轮次也要把格式读数带出去 —— 否则 artifactsFormat 报 null，
# 而 null 的语义是「没测到」，与事实（测过）不符。
$bestFmtBad = $script:LastFmtBad
```

为什么不加条件判断「只在 best 更好时赋值」：
失败轮次**没有**被采纳的 best，任何一次失败尝试的格式读数都同样有效。
取最后一次即可（与 `$script:LastFmtBad` 的语义一致：反映本轮最终落盘状态）。

## 边界

这**不会**让失败的构建变成通过 —— `finalOk` 由 `$vOkBool` 等决定，
`$bestFmtBad` 只影响 `gates.artifactsFormat` 这个**报告字段**的取值。
"""
import hashlib
import io

P = 'run-all.ps1'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """    } catch {
      $script:LastFmtBad = $true
      Log ("[$($plan.tag)] 产物规范化异常：" + $_.Exception.Message) 'DarkRed'
    }
    continue
  }"""

NEW = """    } catch {
      $script:LastFmtBad = $true
      Log ("[$($plan.tag)] 产物规范化异常：" + $_.Exception.Message) 'DarkRed'
    }
    # ★★ 失败轮次也必须把格式读数带出去。
    #
    #   实测缺陷（2026-12-08T09:43，Mic_V4 重跑，ok=false 走失败分支）：
    #     _gates.independent.json 里 artifactsFormat = null，
    #     而这一分支明明在 L1349 调用了 fix-artifacts、L1353 读了退出码。
    #   根因：$bestFmtBad 只在成功路径（L1582/L1706）被赋值，
    #     失败分支 continue 之后若没有下一轮，它就保持 L1061 的 $null。
    #
    #   为什么这不是「合理的 null」：null 的三态语义是「**没测到**」。
    #   而这里**确实测了**。把「测过但结果不好」报成「没测到」，
    #   会让读的人去查环境，而真相在产物格式上。
    #   「测了但不过」和「没测」是两件事，不能共用 null。
    $bestFmtBad = $script:LastFmtBad
    continue
  }"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 失败分支已转移 $script:LastFmtBad → $bestFmtBad')
