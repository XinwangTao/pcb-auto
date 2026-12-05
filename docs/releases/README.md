# 发布工程

每个 `vX.Y.0` 发布都在 [evidence/](evidence/) 下冻结一个证据包；**冻结后不改写**。
机器只核对结构、结论一致性与哈希，「这些测试做得够不够」由独立复核者读原始证据判断。

## 四件套

| 文件 | 必须写明 |
|---|---|
| `baseline.md` | 起点提交、环境（Node / pwsh / OS）、验收范围 `acceptanceScope` 与延期范围 `deferredScope`、通过阈值、本版**不**主张什么 |
| `test-cases.md` | 用例 `ID / 用例 / 输入 / 判据`；延期用例在判据列写 `deferred` |
| `test-report.md` | 每个用例一行 `ID / pass 或 not-run / ≥30 字符证据`；必须有 `## 复跑命令`、`## 实测读数`、`## 独立复核`、`## 未验证` 四节 |
| `manifest.json` | 版本、`result`、`independentReview`、前三份 md 的 SHA256 |

## manifest.json 字段

```json
{"schemaVersion":1,"version":"v1.3.0","result":"pass","independentReview":"pass",
 "acceptanceScope":"delivery-engineering","deferredScope":"live-eda-build","deferredUntil":"follow-up",
 "sha256":{"baseline.md":"<64 位小写 hex>","test-cases.md":"<…>","test-report.md":"<…>"}}
```

`result` 与 `independentReview` 是**两个独立结论**：前者是本版本实测结果，后者是独立复核者的
判断。`result: pass` 只代表 `acceptanceScope` 声明的范围内通过，不覆盖 `deferredScope`。

## 什么时候算 pass

- 范围内（未标 `deferred`）用例全部 `pass`，延期用例保持 `not-run`；
- 独立复核者只读复跑后，把 `independentReview` 改成 `pass`；
- 三份 md 的 SHA256 与 `manifest.json` 逐字节相符，且四个文件都已被 git 跟踪；
- `node tools/release-check.mjs` 退出 0。

退出码：`0` 通过 / `1` 有检查项不符（**这是结论：不该发**）/ `2` 环境问题（读不到 git、
读不到文件、参数错 —— 没能测量，不是「不通过」）。

## 哈希与冻结

改任何一份 md（哪怕一个字节）都要重算哈希并**重新审阅**：
`node tools/release-check.mjs --compute` 会打印三份 md 的当前 SHA256，抄进 `manifest.json`。
旧版本目录永不改写 —— 结论已经发布，改它等于改写历史。

## 发布授权

发布哪个**具体版本**必须由用户显式点名批准；不接受「顺手发一下」。`release.yml` 的
`publish` job 只接受形如 `v1.3.0` 的 tag（含 `-` 的预发布 tag 被拒绝），且在 `verify` 全绿后才跑。
