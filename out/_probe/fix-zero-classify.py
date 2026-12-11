"""修 zero-sample-behaviour 的分类：区分「依赖 out/ 产物」与「自带样本」。

## 我把两类混在一起了

第一版 GATES 清单只按「源码里有没有 readdirSync(out)」筛，于是把 5 个闸门
误判成「静默变绿」。逐个查清后：

| 闸门 | 真实样本来源 | 零产物时的正确行为 |
|---|---|---|
| `antenna-keepout-geometry` | `designs/`（61 个已跟踪设计） | 退 0 正常 —— 它的样本不受 cleanup 影响 |
| `sch-corpus-gate` | `designs/` | 同上 |
| `sch-gap-gate` | `designs/` | 同上 |
| `sch-quality-gate` | `designs/` | 同上 |
| `log-timeline-gate` | 5 个**构造场景** + `out/` 产物（缺失时回退到 `test/fixtures/log-with-ms.json` 快照，标签里写明是快照） | 退 0 正常 —— 有意设计，注释 L118-144 写得很清楚 |

## 正确的不变式

不是「读了 out/ 就必须退 2」，而是：

**每个闸门都必须能说清它的样本从哪里来。**

所以闸门改成两类，各自断言不同的东西：

1. **依赖 out/ 产物**（artifacts）：零产物时必须退 2 或退 1，不许静默退 0。
   这是「dirs: 0 读成 100%」那类错。
2. **自带样本**（selfContained）：零产物时**允许**退 0，
   但输出里必须点名样本来源（`designs` / `快照` / `snapshot` / `构造` / `fixture`）
   —— 「我拿什么测的」必须可核查，不能只给一个 PASS。

第 2 类如果输出里连来源都说不出来，仍然判红：那和「静默变绿」是同一件事。
"""
import io

P = 'test/zero-sample-behaviour.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """const GATES = [
  'test/ab-comparability.mjs',
  'test/antenna-keepout-geometry.mjs',
  'test/blocked-artifact-staleness.mjs',
  'test/coppervoids-effectiveness.mjs',
  'test/drc-slot-is-npth.mjs',
  'test/drc-zero-zero.mjs',
  'test/fabcheck-matrix.mjs',
  'test/log-timeline-gate.mjs',
  'test/sch-corpus-gate.mjs',
  'test/sch-gap-gate.mjs',
  'test/sch-quality-gate.mjs',
  'test/slot-keepout-structural.mjs',
  'test/slot-keepout-telemetry.mjs',
  'test/slot-orientation.mjs',
  'test/slot-void-geometry.mjs',
];"""

NEW = """// 两类闸门，各自断言不同的东西（见文件头）。
//
// `artifacts`    —— 样本来自 out/ 产物。零产物时**必须**退 2 或退 1。
// `selfContained` —— 样本来自 designs/ 已跟踪设计、构造场景或随仓库提交的快照。
//                   零产物时**允许**退 0，但输出必须点名样本来源。
const GATES = [
  // ── 依赖 out/ 产物的 ────────────────────────────────────────────
  { path: 'test/ab-comparability.mjs', kind: 'artifacts' },
  { path: 'test/blocked-artifact-staleness.mjs', kind: 'artifacts' },
  { path: 'test/coppervoids-effectiveness.mjs', kind: 'artifacts' },
  { path: 'test/drc-slot-is-npth.mjs', kind: 'artifacts' },
  { path: 'test/drc-zero-zero.mjs', kind: 'artifacts' },
  { path: 'test/fabcheck-matrix.mjs', kind: 'artifacts' },
  { path: 'test/slot-keepout-structural.mjs', kind: 'artifacts' },
  { path: 'test/slot-keepout-telemetry.mjs', kind: 'artifacts' },
  { path: 'test/slot-orientation.mjs', kind: 'artifacts' },
  // slot-void-geometry 的样本来自 designs/（含 kind='slot' 禁区的设计）
  // + 与之对应的 out/ 产物。两者缺一不可，所以归 artifacts。
  { path: 'test/slot-void-geometry.mjs', kind: 'artifacts' },

  // ── 自带样本的 ──────────────────────────────────────────────────
  { path: 'test/antenna-keepout-geometry.mjs', kind: 'selfContained' },  // designs/
  { path: 'test/log-timeline-gate.mjs', kind: 'selfContained' },         // 构造 + fixtures 快照
  { path: 'test/sch-corpus-gate.mjs', kind: 'selfContained' },           // designs/
  { path: 'test/sch-gap-gate.mjs', kind: 'selfContained' },              // designs/
  { path: 'test/sch-quality-gate.mjs', kind: 'selfContained' },          // designs/
];"""

assert s.count(OLD) == 1, 'GATES 锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 主循环改成按 kind 判定
OLD2 = """  for (const g of GATES) {
    const abs = join(tmp, g);
    if (!existsSync(abs)) {
      noSuch.push(g);
      continue;
    }
    const r = spawnSync(process.execPath, [abs], {
      cwd: tmp, encoding: 'utf8', timeout: 600000,
    });
    const code = r.status;
    const out = ((r.stdout || '') + (r.stderr || '')).replace(/\\x1b\\[[0-9;]*m/g, '');
    // 输出里有没有明确说「没有样本 / 没测成」
    const saidNoSample = /没有样本|没测成|无样本|无法测量|不适用|没有任何|dirs:\\s*0|0 个产物|零样本/.test(out);

    let verdict;
    if (code === 2) verdict = `${C.green}✓ 退 2（没测成）${C.reset}`;
    else if (code === 1) verdict = `${C.green}✓ 退 1（报红，也可接受）${C.reset}`;
    else if (code === 0 && saidNoSample) verdict = `${C.green}✓ 退 0 但明确说了没有样本${C.reset}`;
    else if (code === 0) {
      verdict = `${C.red}✗ 静默变绿（退 0 且没说没有样本）${C.reset}`;
      silentGreen.push({ g, out: out.slice(-500) });
      fails++;
    } else if (code === null) {
      verdict = `${C.yellow}? 超时/被杀${C.reset}`;
      missing.push(g);
    } else {
      verdict = `${C.yellow}? 意外退出码 ${code}${C.reset}`;
      missing.push(g);
    }
    console.log('  ' + g.padEnd(40) + String(code).padEnd(8) + verdict);
  }"""

NEW2 = """  for (const item of GATES) {
    const g = item.path;
    const abs = join(tmp, g);
    if (!existsSync(abs)) {
      noSuch.push(g);
      continue;
    }
    const r = spawnSync(process.execPath, [abs], {
      cwd: tmp, encoding: 'utf8', timeout: 600000,
    });
    const code = r.status;
    const out = ((r.stdout || '') + (r.stderr || '')).replace(/\\x1b\\[[0-9;]*m/g, '');

    // 输出有没有明确表达「没有样本 / 没测成」
    const saidNoSample = /没有样本|没测成|无样本|无法测量|不适用|没有任何|dirs:\\s*0|0 个产物|零样本|ENVSKIP/.test(out);
    // 输出有没有点名样本来源（自带样本类需要这个）
    const namedSource = /designs|快照|snapshot|构造|fixture|合成|场景/.test(out);

    let verdict;
    let ok = true;
    if (code === 2) {
      verdict = `${C.green}✓ 退 2（没测成）${C.reset}`;
    } else if (code === 1) {
      verdict = `${C.green}✓ 退 1（报红，也可接受）${C.reset}`;
    } else if (code === 0) {
      if (item.kind === 'artifacts') {
        if (saidNoSample) {
          verdict = `${C.green}✓ 退 0 但明确说了没有样本${C.reset}`;
        } else {
          verdict = `${C.red}✗ 静默变绿（依赖产物却退 0、没说没样本）${C.reset}`;
          ok = false;
        }
      } else if (namedSource) {
        verdict = `${C.green}✓ 退 0，自带样本且点名了来源${C.reset}`;
      } else {
        verdict = `${C.red}✗ 退 0 但说不清样本从哪来${C.reset}`;
        ok = false;
      }
    } else if (code === null) {
      verdict = `${C.yellow}? 超时/被杀${C.reset}`;
      missing.push(g);
      console.log('  ' + g.padEnd(40) + String(code).padEnd(8) + verdict);
      continue;
    } else {
      verdict = `${C.yellow}? 意外退出码 ${code}${C.reset}`;
      missing.push(g);
      console.log('  ' + g.padEnd(40) + String(code).padEnd(8) + verdict);
      continue;
    }

    if (!ok) {
      silentGreen.push({ g, kind: item.kind, out: out.slice(-400) });
      fails++;
    }
    console.log('  ' + g.padEnd(40) + String(code).padEnd(8) + verdict);
  }"""

assert s.count(OLD2) == 1, '主循环锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# 结论措辞
OLD3 = """  console.log(`ZERO-SAMPLE=PASS  ${ran} 个扫 out/ 的闸门在空 out/ 下全部退 2 或退 1`
    + `（0 个静默变绿）`);"""
NEW3 = """  const nArt = GATES.filter((g) => g.kind === 'artifacts').length;
  const nSelf = GATES.filter((g) => g.kind === 'selfContained').length;
  console.log(`ZERO-SAMPLE=PASS  ${ran} 个闸门在「out/ 里 0 个产物目录」下全部正确：`
    + `${nArt} 个依赖产物的退 2/退 1 或明说没样本；`
    + `${nSelf} 个自带样本的点名了来源（设计/快照/构造）`);"""
assert s.count(OLD3) == 1, '结论锚点不唯一: %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成两类判定（artifacts / selfContained）')
