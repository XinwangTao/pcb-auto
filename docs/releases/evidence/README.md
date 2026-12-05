# evidence/

每个版本一个目录 `vX.Y.Z/`，内含四件套（`baseline.md`、`test-cases.md`、`test-report.md`、
`manifest.json`）。规则、字段与哈希纪律见 [../README.md](../README.md)。

- 目录冻结后不改写；改报告 = 重算哈希 + 重新审阅
- 缺文件、哈希不符、用例行不合格、结论不是 `pass`、或文件未被 git 跟踪
  → `node tools/release-check.mjs` 退出 1
- 只校验、不生成：证据必须由人（或 Agent）真跑之后手工写，没有生成器能把「没验过」批量写成 `pass`
