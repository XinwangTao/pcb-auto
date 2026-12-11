| # | 目录 | 当时自评失败的显式原因（取自 `_run.json.gates`） | 今日 fabcheck | 归因类 | 第二判据 | 被更晚成功构建取代 |
|---|---|---|---|---|---|---|
| 1 | `AIGLASS_HeadEnd_PWR_V0-20261129-184026` | errors=3, routeState=failed, drcPassed=null, exportsOk=0/6, artifacts=0 | PASS（0 阻断 / 4 警告） | `evidence-misaligned` | PASS | **否**（其后 0 个构建，0 个自评 ok=true） |
| 2 | `AI_传感器___充电___显示_20pvd4t-20261129-213650` | errors=2, drcPassed=null, exportsOk=0/6, artifacts=0 | PASS（0 阻断 / 3 警告） | `evidence-misaligned` | PASS | **否**（其后 0 个构建，0 个自评 ok=true） |
| 3 | `AI_闭环步进驱动板_55p9fk4-20261205-164642` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | **否**（其后 5 个构建，0 个自评 ok=true） |
| 4 | `AI_闭环步进驱动板_55p9fk4-20261205-173014` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | **否**（其后 3 个构建，0 个自评 ok=true） |
| 5 | `AI_闭环步进驱动板_55p9fk4-20261205-175831` | netlist.mismatches=5 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | **否**（其后 2 个构建，0 个自评 ok=true） |
| 6 | `AI_闭环步进驱动板_58pha76-20261206-104853` | netlist.mismatches=1 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 52 个构建，其中 36 个自评 ok=true） |
| 7 | `AI_闭环步进驱动板_58pha76-20261206-142036` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 45 个构建，其中 30 个自评 ok=true） |
| 8 | `AI_闭环步进驱动板_58pha76-20261206-180531` | errors=1, netlist.mismatches=22, placementOk=false | PASS（0 阻断 / 4 警告） | `netlist-mismatch/missing-component` | FAIL | 是（其后 41 个构建，其中 27 个自评 ok=true） |
| 9 | `AI_闭环步进驱动板_58pha76-20261206-230710` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 36 个构建，其中 23 个自评 ok=true） |
| 10 | `AI_闭环步进驱动板_58pha76-20261206-232212` | netlist.mismatches=4 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 35 个构建，其中 23 个自评 ok=true） |
| 11 | `AI_闭环步进驱动板_58pha76-20261207-000136` | netlist.mismatches=4 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 33 个构建，其中 22 个自评 ok=true） |
| 12 | `AI_闭环步进驱动板_58pha76-20261207-063333` | netlist.mismatches=5 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 30 个构建，其中 21 个自评 ok=true） |
| 13 | `AI_闭环步进驱动板_58pha76-20261207-065148` | netlist.mismatches=1 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 28 个构建，其中 20 个自评 ok=true） |
| 14 | `AI_闭环步进驱动板_58pha76-20261207-071247` | netlist.mismatches=1 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 26 个构建，其中 19 个自评 ok=true） |
| 15 | `AI_闭环步进驱动板_58pha76-20261207-074648` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 24 个构建，其中 18 个自评 ok=true） |
| 16 | `AI_闭环步进驱动板_58pha76-20261207-095046` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 22 个构建，其中 17 个自评 ok=true） |
| 17 | `AI_闭环步进驱动板_58pha76-20261207-121309` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/net-name-drift` | FAIL | 是（其后 20 个构建，其中 17 个自评 ok=true） |
| 18 | `AI_闭环步进驱动板_58pha76-20261207-182723` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 15 个构建，其中 15 个自评 ok=true） |
| 19 | `ESP32S3_Wireless_Mic-20261126-134738` | errors=2, routeState=TIMEOUT, drcPassed=false, exportsOk=0/6, artifacts=0 | PASS（0 阻断 / 5 警告） | `evidence-misaligned` | PASS | **否**（其后 2 个构建，0 个自评 ok=true） |
| 20 | `ESP32S3_Wireless_Mic_V5-20261130-190119` | netlist.mismatches=1 | PASS（0 阻断 / 2 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 40 个构建，其中 31 个自评 ok=true） |
| 21 | `ESP32S3_Wireless_Mic_V5-20261201-000921` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 26 个构建，其中 21 个自评 ok=true） |
| 22 | `ESP32S3_Wireless_Mic_V5-20261201-083533` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 25 个构建，其中 21 个自评 ok=true） |
| 23 | `ESP32S3_Wireless_Mic_V5-20261201-085220` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 24 个构建，其中 21 个自评 ok=true） |
| 24 | `ESP32S3_Wireless_Mic_V5-20261201-101418` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 21 个构建，其中 19 个自评 ok=true） |
