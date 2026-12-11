"""给三道「扫目录」的闸门加一个 test-only 的 root 覆盖，并说明理由。

为什么需要：这些闸门都写着「读不到输入必须 exit 2，不许退化成空集合+通过」。
但那句话此前**从未被验证过** —— 没有测试能构造出「输入缺失」的现场。
于是它只是一句承诺，而不是一条被钉住的性质。

加一个环境变量覆盖（不是命令行参数，避免与各闸门已有的位置参数/--baseline 冲突），
默认行为完全不变；只有显式设置时才生效，并打印一行说明，避免它被误当成正常用法。
"""
import io

PATCHES = [
    (
        'test/antenna-coverage.mjs',
        "const HERE = dirname(fileURLToPath(import.meta.url));\nconst ROOT = resolve(join(HERE, '..'));",
        """const HERE = dirname(fileURLToPath(import.meta.url));
// ★ root 覆盖只给测试用（test/gates-degrade-safely.mjs）。
//   目的：验证本闸门在「designs/ 不存在 / 一个 JSON 都没有」时真的退 2，
//   而不是退化成「空集合 + 通过」。没有这个开关，那句承诺永远无法被验证。
//   默认行为完全不变；设置了会打一行说明，避免被误当正常用法。
const ROOT = process.env.PCB_AUTO_GATE_ROOT
  ? resolve(process.env.PCB_AUTO_GATE_ROOT)
  : resolve(join(HERE, '..'));
if (process.env.PCB_AUTO_GATE_ROOT) {
  console.error('⚠ PCB_AUTO_GATE_ROOT 生效（仅测试用）: ' + ROOT);
}
if (!process.env.PCB_AUTO_GATE_ROOT && false) console.error('');""",
    ),
    (
        'test/slot-keepout-telemetry.mjs',
        "const HERE = dirname(fileURLToPath(import.meta.url));\nconst ROOT = resolve(join(HERE, '..'));",
        """const HERE = dirname(fileURLToPath(import.meta.url));
// ★ root 覆盖只给测试用，见 test/gates-degrade-safely.mjs。默认行为不变。
const ROOT = process.env.PCB_AUTO_GATE_ROOT
  ? resolve(process.env.PCB_AUTO_GATE_ROOT)
  : resolve(join(HERE, '..'));
if (process.env.PCB_AUTO_GATE_ROOT) {
  console.error('⚠ PCB_AUTO_GATE_ROOT 生效（仅测试用）: ' + ROOT);
}""",
    ),
    (
        'test/fabcheck-matrix.mjs',
        "const HERE = dirname(fileURLToPath(import.meta.url));\nconst ROOT = resolve(HERE, '..');",
        """const HERE = dirname(fileURLToPath(import.meta.url));
// ★ root 覆盖只给测试用，见 test/gates-degrade-safely.mjs。默认行为不变。
const ROOT = process.env.PCB_AUTO_GATE_ROOT
  ? resolve(process.env.PCB_AUTO_GATE_ROOT)
  : resolve(HERE, '..');
if (process.env.PCB_AUTO_GATE_ROOT) {
  console.error('⚠ PCB_AUTO_GATE_ROOT 生效（仅测试用）: ' + ROOT);
}""",
    ),
]

for path, old, new in PATCHES:
    s = io.open(path, encoding='utf-8').read()
    n = s.count(old)
    assert n == 1, '%s 锚点不唯一: %d' % (path, n)
    io.open(path, 'w', encoding='utf-8').write(s.replace(old, new))
    print('  已加 root 覆盖: ' + path)
