# pcb-auto · idea → PCB, fully automated pipeline

> **One Chinese sentence → an orderable PCB** (Gerber / BOM / PnP / DRC), with zero human intervention.
>
> ```powershell
> pwsh -NoProfile -File .\run-all.ps1 -Idea "做一个 SHT30 温湿度传感器，带 LED 指示和排针引出"
> ```
>
> The only authority on orderability is `fabcheck`'s exit code: `0` orderable / `1` blocked / `2` could not run.
>
> The pipeline above needs Windows + 嘉立创 EDA Pro 4.1.111; if you only want to know "can this machine use it at all", start with the verdict below and `doctor`.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-stdio%20server-blueviolet.svg)](mcp/server.mjs)
[![Platform](https://img.shields.io/badge/platform-any%20OS%20%7C%20build%3A%20Windows-lightgrey.svg)](docs/SUPPORT.md)
[![smoke](https://github.com/XinwangTao/pcb-auto/actions/workflows/smoke.yml/badge.svg)](https://github.com/XinwangTao/pcb-auto/actions/workflows/smoke.yml)
[![gates](https://github.com/XinwangTao/pcb-auto/actions/workflows/gates.yml/badge.svg)](https://github.com/XinwangTao/pcb-auto/actions/workflows/gates.yml)
[![release](https://img.shields.io/github/v/release/XinwangTao/pcb-auto?label=release)](https://github.com/XinwangTao/pcb-auto/releases/latest)

[中文](README.md) | **English** | [Demo video (16.8s)](docs/media/reel-9x16.mp4)

## Thirty-second verdict

- ✅ **You can use it to**: compile one Chinese sentence into a design JSON (deterministic: same sentence → identical bytes); check offline whether a product directory can be ordered; recompute the orderable rate over the whole corpus; run an outside-rules static review over a product directory; measure a few placement-quality proxies; turn one character-art image into a decorative PCB charm. `idea-to-design` / `fabcheck` / `review` / `place-audit` need only Node ≥ 18.17 (`review` also Python ≥ 3.10) and run on macOS / Linux / CI; `census` additionally needs Python 3; `charm` (image → charm) additionally needs `uv` plus a third-party skill directory installed locally (GPL-3.0, not committed) — **no EDA required**, only `--push` needs the 嘉立创 EDA Pro client.
- ⚠️ **It cannot, today**: draw a new board without Windows + 嘉立创 EDA Pro 4.1.111; support any EDA other than LCEDA; prove electrical correctness itself (that belongs to EDA DRC plus independent review — `review` is a static rule review, not electrical validation, and `place-audit` is a proxy metric, not routing cost).
- 🚫 **It explicitly does not claim**: no board here has ever been manufactured or electrically validated; no star counts, download counts or user testimonials. Per-capability status: [docs/STATUS.md](docs/STATUS.md); boundaries: [docs/FEATURES.md](docs/FEATURES.md).

## ▶ Demo: ESP32-S3 wireless microphone board

<a href="docs/media/reel-9x16.mp4"><img src="docs/media/poster-9x16.png" width="360" alt="ESP32-S3 wireless microphone board · 16.8 s reel"></a>

**16.8 s / 1080×1920 / 504 frames / 3.8 MB** — [`docs/media/reel-9x16.mp4`](docs/media/reel-9x16.mp4). Only this cut ships in the repo; the other aspect ratios and the 78.4 s showcase can be regenerated with the same command and are not committed (see [video/reel/README.md](video/reel/README.md)).

> **No frame is an animation mock-up**: every frame shows real geometry on a real LCEDA Pro canvas — the pipeline calls EDA's own `getCurrentRenderedAreaImage()` at 9 milestones (schematic wiring → PCB import → auto-layout → copper pour → auto-routing → final), and all 11 segments live in [`video/public/v7/real/`](video/public/v7/real/) where `manifest.json` traces each one back to an exact run.
> **It is not a screen recording either**: these are canvas frames rendered by EDA itself; the 6 genuine gdigrab desktop recordings are elsewhere in [`video/public/real/`](video/public/real/). I conflated the two once — see [video/README.md](video/README.md) for the itemised comparison.

## Try it: `doctor` first

```bash
node cli/pcb.mjs doctor                   # read-only self-check: 0 ready / 1 blocked / 2 could not test (run this first on a new machine)
node cli/pcb.mjs list                     # self-describing table of every operation (args / exit codes / access metadata)
node cli/pcb.mjs idea-to-design "做一个 SHT30 温湿度采集板，I2C 经排针引出" --dry
node cli/pcb.mjs fabcheck examples/d1     # the exit code is the answer (sample board exits 1 on purpose: gerber.copper.thin 27 < 40 primitives)
node cli/pcb.mjs census --settle 180      # orderable rate over the whole corpus, ~20 s
node cli/pcb.mjs build designs/d1-sht30.json   # Windows + EDA Pro 4.1.111 only, 2–20 min
```

`doctor` is read-only and answers "can this machine run pcb-auto right now"; `build` exits **2** (could not run) on a machine without EDA, never `1` (ran, verdict negative). Per-operation runtime requirements: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §8; install steps and the four pitfalls you only discover after installing: §13.11 there.

## Plug into any agent (no per-platform adapters)

| Access path | Entry | One copy-pasteable check |
|---|---|---|
| **CLI** (zero deps) | [`cli/pcb.mjs`](cli/pcb.mjs) | `node cli/pcb.mjs list` → **0** |
| **MCP server** (stdio JSON-RPC, zero deps) | [`mcp/server.mjs`](mcp/server.mjs), [`.mcp.json`](.mcp.json) | `node test/cli-contract.mjs` → **0** |
| **DSH plugin** (Cordis bundle) | [`plugin/`](plugin/) | `node test/plugin-harness.mjs` → **0** |
| **Claude Code plugin + Skill pack** | [`.claude-plugin/`](.claude-plugin/), [`.agents/skills/pcb-auto/SKILL.md`](.agents/skills/pcb-auto/SKILL.md) | `claude plugin validate .claude-plugin/marketplace.json` → **0** |

All operations live in exactly one file ([core/ops.mjs](core/ops.mjs), the `OPS` table); `list` / `describe` / MCP `tools/list` are generated from it, so there is no "docs say A, plugin does B". Print the 19 client configurations with `node install/install.mjs --list` (prints only, writes nothing by default); full matrix and verification levels: [docs/AGENT-ENTRY.md](docs/AGENT-ENTRY.md) and [docs/SUPPORT.md](docs/SUPPORT.md).

**"Works with any platform" describes the access protocol, not runtime dependencies.** MCP and CLI are protocols, not platforms — any MCP 2025-06-18 client works today; drawing a board still needs Windows + EDA.

## Independent verification: never trust the pipeline's self-report

**`DRC passed` ≠ the board is correct.** [`scripts/verify-artifacts.js`](scripts/verify-artifacts.js) reads only the artifacts under `out/<run>/`, cross-checks them against the design intent, and participates in the self-healing loop:

| Check | Criterion |
|---|---|
| Component completeness | every `(des, lcsc)` present in `Netlist.json`, same part; no extras |
| Net connectivity | every design `(des, pin, net)` matches `pinInfoMap[*].net` |
| BOM | merged **by material**: `Quantity` sum equals component count; designator sets match |
| PnP | row count equals component count; coordinate span inside the outline; no coincident parts |
| **Gerber copper** | parses `D01/D03` primitives in GTL/GBL — **fewer than 20 primitives is judged zero copper** |
| Gerber layers | 8 required layers plus at least 2 drill files |
| Outline | the GKO file contains draw commands (closed contour) |

This check caught a defect the pipeline could not see: at a 200×200 outline the pipeline reported `ok=True / DRC=0`, but at 2194×1675 the bottom-layer copper contained **only 9 primitives** — essentially no copper. Trusting the self-report would have shipped an empty board. It now triggers a self-healing retry and passes at 3291×2512.

## Two new capabilities (v1.4.0): static review and placement proxies

**`review` — an outside-rules static review, read-only.** Uses the vendored [kicad-happy](vendor/kicad-happy/UPSTREAM.json) v3.0.2 (MIT, upstream included verbatim; `test/vendor-drift.mjs` pins byte-for-byte integrity) to run rule checks over the Gerbers / schematic / layout found in a directory. It answers "what do **those static rules** see in these artifacts".

```bash
node cli/pcb.mjs review examples/d1              # exit 0: one warning (no drill file in the gerber set)
node cli/pcb.mjs fabcheck examples/d1 --review   # attaches a review; fabcheck's verdict and exit code are unchanged
```

**Boundary**: it is a **static rule review, not electrical validation** — it does not test shorts / clearance / connectivity (those belong to EDA DRC and [`scripts/verify-drc.js`](scripts/verify-drc.js)), does not claim "orderable", and certainly not "manufactured". A `review` exit 0 cannot turn a `fabcheck` 1 into 0, and vice versa. The rules themselves are upstream's, so false positives / negatives belong to upstream. Usage and the three exit states: [`.agents/skills/pcb-auto/references/REVIEW.md`](.agents/skills/pcb-auto/references/REVIEW.md).

**`place-audit` — placement-quality proxies, read-only, does not judge good or bad.** From `PnP.csv` part centres, the `Gerber.zip` outline, the netlist and the `SIZES` table it computes: ratsnest MST length, crossing count (with a shuffled-parts baseline as the denominator), decoupling distances, courtyard fill ratio.

```bash
node cli/pcb.mjs place-audit examples/d1         # degenerate input: one part, all nets are power ⇒ 0 crossings is 0/0, not a "perfect layout"
```

**Boundary**: these are **all proxy metrics**. The crossing count only says "how tangled this picture is", **not routing cost** (on a four-layer board a crossing usually becomes a via, not a detour); MST and decoupling distances use **part centres**, not pin-to-pin; courtyard area approximates with the `SIZES` collision box, and parts it cannot match are counted separately in the denominator (a lower bound, not the full area). It **never produces exit 1**: measured → 0, missing input / missing dependency → 2. How large a crossing count matters must be read against its own shuffled baseline. How each of Note 74's 11 principles lands — and which parts are **not measured** — is in [docs/PLACEMENT-PRINCIPLES.md](docs/PLACEMENT-PRINCIPLES.md).

> **To run the checks / gates yourself, use `git clone`, not the Release `.tgz`.**
> The release package follows a whitelist (`tools/pack-release.mjs`) and **deliberately excludes `test/`** —
> it ships only what is needed to run. So inside the `.tgz`, `npm test` (the whole gate suite; count via `node scripts/run-gates.mjs --list`), `npm run release-check`,
> `npm run mutants` and similar scripts fail with `MODULE_NOT_FOUND` (see `INSTALL-NOTE.md` in the
> package); **that is not a broken install**. The package suits "I only want to drive the CLI / MCP / plugin";
> recomputing, verifying gates and checking evidence consistency all need a clone:
>
> ```bash
> git clone https://github.com/XinwangTao/pcb-auto.git && cd pcb-auto
> npm install && npm test        # whole gate suite (count changes; query with --list)
> ```

## A third entry: one image → a PCB charm (v1.6.0 · `charm`)

**One line**: the first two entries eat "one sentence" and "one design JSON"; `charm` eats **one character-art image** — it turns the picture into a 0-part decorative PCB charm (copper / solder mask / silkscreen are all drawn), and the artifacts still go through the same `fabcheck` to decide "can this be ordered".

```bash
node cli/pcb.mjs charm art.png --width 55 --mask "#2C4E8A"   # needs Node + uv; no EDA
node cli/pcb.mjs charm art.png --width 55 --dry-run          # plan only: no writes, no subprocesses
```

Exit codes mirror `build` — **an export failure is a verdict, a failure to run is not a measurement**: `0` artifacts complete (orderable when `fabcheck` ran) / `1` the verdict is no (`design` / `export` / `gerber` returned non-zero, or `fabcheck` reports blockers; **when both apply, 1 wins**) / `2` could not run (missing `uv`, skill directory, image, failed adaptation, `fabcheck` gave no usable verdict, timeout/cancel, `--push` failed).

Product directory (default `out/charm-<slug>-<YYYYMMDD-HHmmss>/`):

| File | What it is |
|---|---|
| `design.json` | charm geometry (curves / regions / colours) |
| `preview_front.png`, `preview_back.png`, `preview_real.png` | front / back / realistic preview |
| `report.txt` | upstream metrics: finished size, areas, curve count |
| `eda_payload.json` | payload for pushing into EDA (only used by `--push`) |
| `Gerber.zip` | offline Gerber bundle (8 layers + drill, see the two adaptations below) |
| `board-manifest.json` | board-class declaration: `boardClass: decorative` plus what is absent and why |
| `charm.json` | receipt: arguments, per-stage command and exit code, `compat`, the `fabcheck` verdict, the `push` result |

**Two integration adaptations (honest boundaries, not magic)**:

1. Upstream names its offline bundle `charm-Gerber.zip`, while `fabcheck` only recognises `Gerber.zip` — the integration layer copies and renames it; the original stays.
2. Upstream's 0-part board **has no steel-paste layer**, while `fabcheck`'s 8-layer requirement includes `GTP` — the integration layer adds a **header-only, valid empty GTP** (0 primitives) and records that fact in `board-manifest.json`'s `rationale` and in `charm.json`'s `compat.addedLayers`. It **does not** forge copper or silkscreen; it only declares "this layer really is empty".

**Two boundaries**:

- **Route**: `--gerber` (the default) is an **offline fallback** — it produces Gerber that `fabcheck` can inspect, but it does not replace EDA's DRC and export. Upstream's own recommended main route is to push the payload into the **嘉立创 EDA Pro client (V4.1.70+, `--push`)** and do DRC + export inside EDA. This repository **does not** make `--push` the default path, and has **not** verified a full EDA push on this machine — do not read it as "verified inside EDA".
- **Licensing**: the upstream skill is third-party **GPL-3.0** (Gitee `xuelianer1218/anime-pcb-charm`, author 挽洲) and is **not committed**; it lives locally under `vendor/anime-pcb-charm/` (already in `.gitignore`) or `~/.dsh/skills/anime-pcb-charm/`, and `--install` can clone it. The integration layer `core/charm.mjs` is MIT and only invokes it as a subprocess.

**Environment and skill directory**: `uv` is required (Python 3.9+; `numpy` / `shapely` / `Pillow` / `opencv-python-headless` / `scikit-image` come from `uv sync`). Discovery order: `--charm-dir` > `PCB_CHARM_DIR` > `vendor/anime-pcb-charm` > `~/.dsh/skills/anime-pcb-charm`. Full parameter table, artifact table and failure handling: [`.agents/skills/pcb-auto/references/CHARM.md`](.agents/skills/pcb-auto/references/CHARM.md).

**Measured** (as-of **2026-12-11T22:19:33+08:00**, input `test/fixtures/charm-face.png` — a 900×900 PNG flat-colour cartoon fixture, command `node cli/pcb.mjs charm test/fixtures/charm-face.png --width 55 --layers 2 --mask "#2C4E8A"`): finished size **55.90 × 92.95 mm**; board 3923 mm², gold 19.2 mm² (= 19.2 ÷ 3923 = **0.49 %**), white legend 618 mm², copper-bearing 3157 mm²; line art 1263 curves / 5518 control points; then `node cli/pcb.mjs fabcheck <that product directory>` → exit **0** (0 blockers / 2 warnings, denominator = that directory's one batch of artifacts).

## Electrical sanity checks (items 15–17 of the 17)

**Complete artifacts plus zero DRC violations still can be a scrap board.** The criteria read only `Netlist.json` (**not** the design file, **not** the pipeline's self-report): a ground net with ≥2 connection points, every power net ≥2, every signal net ≥2 (1 = dangling half-net), and any multi-pin IC that has power but no ground → suspected footprint mapping error.

| Design | Real defect found | Did DRC report it? |
|---|---|---|
| d2 / d3 | SHT30 **SDA/SCL not connected at all**; pull-ups tied to dangling net names | No |
| d6 | RP2040 **all six QSPI lines floating** (cannot boot without Flash); RUN has no pull-up | No |

The point: the first 14 items cross-check "design intent vs artifacts", and agreement passes — but **the design itself may be wrong**, so a design-agnostic consistency layer is required.

## Numbers: maintained only in [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md)

Headline (as-of **2026-12-07T18:50:05+08:00**, `census --settle 180`, `source=live`, produced by this release's `scripts/fabcheck.js` sha12 `FA5D001397BD`): **237 settled product directories → 174 orderable (73.4 %)**, 63 blocked (26.6 %), 0 parse errors. Recompute: `node cli/pcb.mjs census --settle 180`.

For a number to mean anything it needs three things together: **denominator, settle window, as-of** — the same `out/` yields three different, all-legitimate directory counts under settle 0 / 180 / live scan. **Orderability is only ever `fabcheck`'s exit code, never `_run.json.ok`**: the latter answers "did the pipeline finish", which is a different question.

## Honest limitations

1. **No board produced here has ever been manufactured.** Every "orderable" claim is a statement about files, not about a working circuit.
2. **`build` is Windows only** and requires 嘉立创 EDA Pro **4.1.111**. The other operations are cross-platform, but they only cover design / check / statistics — they cannot draw a new board.
3. **One EDA vendor only** — LCEDA (嘉立创 EDA), not KiCad / Altium / Eagle.
4. **The autorouter is not reliable enough to trust blind**: the retry ladder (larger board frame each time) **often makes DRC worse** — one design went from 1 DRC group to 2 with SMD-pad violations rising from 1 to 46. Per-board readings and denominators: [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md).
5. **Thirteen confirmed documentation errors are disclosed, not silently fixed** — listed verbatim in `交付-README.md` under 已知限制, with the reasoning.
6. This repository asserts **no** star counts, download counts, or user testimonials.
7. **Electrical criteria are not inside `fabcheck`.** This is a **scope statement, not a regret**: electrical clearance / shorts / netlist connectivity belong to EDA's own DRC and the independent recheck in [`scripts/verify-drc.js`](scripts/verify-drc.js) (which rebuilds copper pours in a fresh headless session); artifact manufacturability (layers / holes / rails / scale / outline / coordinate legality) belongs to `fabcheck`; **orderability = the conjunction of the two**. `fabcheck` output always carries a `scope.electrical` field stating it does not check those three things — **so its `PASS` must not be read as "no shorts"**. Conversely, if the pipeline's self-reported DRC still has leaves, `fabcheck` now blocks it (`drc.leaves.open`; one-way: only "present" vetoes, never "absent" endorses).
8. **The placer's size table is a collision box, not a pad span**: `SIZES` in [`scripts/relayout.mjs`](scripts/relayout.mjs) must be ≥ the measured copper extent (and cover the body too); the invariant is pinned by a gate.
9. **`review` is a static rule review, not electrical validation; `place-audit` is a proxy metric, not routing cost.** Neither produces an "orderable" verdict, and neither changes `fabcheck`'s exit code. The rules belong to upstream kicad-happy; the gauges do not judge good or bad.
10. **`charm`'s EDA push route (`--push`) is not verified.** The default offline `--gerber` route only produces Gerber that `fabcheck` can inspect and does **not** replace EDA's DRC / export; the offline bundle has no steel-paste layer, so the integration layer adds a **valid empty GTP** (declaring that layer empty — not forged copper or silkscreen).

## Concurrency protection: in-process semaphore + global lock + whole process tree

Every `run-all.ps1` shares one EDA headless session, so **concurrent runs contaminate each other** (measured: parallel d2/d6 reported "failure", serial runs passed). Three layers, all required:

1. **In-process semaphore** ([`core/build-semaphore.mjs`](core/build-semaphore.mjs)): `build` queues **before spawn**, at most 3 live build children by default (`PCB_AUTO_MAX_BUILDS`), `census` at most 1 (`PCB_AUTO_MAX_CENSUS`); `queueMs` in the result says how long it waited.
2. **Global lock**: `.pipeline.lock` is an atomic create (`FileMode::CreateNew`), retried every 10 s, cleaned up after 90 minutes or when the holder has exited, always released in `finally`.
3. **Kill the whole process tree on timeout** ([`core/proc-utils.mjs`](core/proc-utils.mjs)): `taskkill /T /F` on Windows, `kill(-pgid)` on POSIX. Killing only direct children leaves `lceda-pro` / python / node grandchildren alive, still holding the EDA session and memory.

> Don't assume "there is a lock, so parallel is fine": the lock only makes **already-launched** processes queue, and dozens of waiting pwsh processes eat memory first. What must be bounded is how many have been launched — that is what the semaphore does. Timeout / cancel exits **2 (could not finish measuring)**, not 1 (verdict negative).

## Where the docs go

- Start with the two tables in [docs/README.md](docs/README.md): read by task, and where each piece of information has its single home.
- **Numbers →** [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md) (single authority, with denominator / settle / as-of); **status →** [docs/STATUS.md](docs/STATUS.md) (five-state vocabulary; `not-run` is not a pass); **contracts →** [docs/cli/README.md](docs/cli/README.md) (arguments / exit codes / examples).
- Architecture and runtime details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); why it claims to be better and where it is worse: [docs/WHY.md](docs/WHY.md); how the LCEDA CLI was reverse-engineered into something programmable: [docs/REVERSE-NOTES.md](docs/REVERSE-NOTES.md); offline API dump: [api/](api/) (584 types / 108 callable classes / 793 methods).

## What's in v1.4.0

- **`review`**: runs the vendored kicad-happy v3.0.2 (MIT) static rule review over artifacts / a project directory; read-only and byte-deterministic (same input, byte-identical stdout twice, pinned by `test/review-gate.mjs`).
- **`place-audit`**: placement-quality proxies (MST length / crossing count with a shuffled baseline / decoupling distances / fill ratio). It measures; it does not judge.
- **`--review` opt-in attachment**: `fabcheck` / `verify` can attach a review **without changing their verdict or exit code**.
- **Automatic A3/A2 schematic sheet selection**: picks one of A4 / A3 / A2 from measured metrics (`chooseSchematicPaper()`, shared with 4 schematic gates); **whether the EDA accepts A2 is not verified yet**, and a failure falls back A2 → A3 → A4 with a log line.
- **6 schematic / relayout gates** now measure **the sheet the shipping code actually selects** instead of hard-coding A4.
- **The whole gate suite** runs and aggregates through `scripts/run-gates.mjs` (no more `&&` short-circuit, so one red gate cannot swallow the rest).

Details in [CHANGELOG.md](CHANGELOG.md) and [docs/releases/README.md](docs/releases/README.md). This release **still does not** include live EDA build acceptance (deferred).

## Next steps

1. More design types (buttons, regulators, more I2C parts); headers / connectors are mostly community-uploaded parts and need manual review before ordering.
2. **Have a board actually manufactured and electrically validated** — the only way to overturn "no board has been manufactured"; until then every "orderable" claim is file-level.
3. Complete the live-build acceptance deferred in this release (see [docs/releases/README.md](docs/releases/README.md)).

## Repo size (read this if the clone looks big)

`docs/media/` keeps one film plus one poster (film 3.79 MB + poster 0.26 MB, ~4.1 MB total, largest file 3.98 MB); the other aspect ratios and the 78.4 s showcase can be regenerated with one command and are not committed. The largest file in HEAD is 3.98 MB, far below GitHub's 100 MB hard limit — **no Git LFS needed**.

The `.git` directory is large because history still contains the removed 37.8 MB distribution copies. Shrinking it requires rewriting history and force-pushing (destructive, not done by default); `git gc --prune=now` only repacks the object database and changes no history.

## License and disclaimer

MIT, see [LICENSE](LICENSE). Scope and the "no board has been manufactured" disclaimer are in [NOTICE.md](NOTICE.md) — deliberately kept out of `LICENSE`, because appending prose there makes GitHub report the license as `NOASSERTION`. **No warranty; do not order a board without independent review.**
