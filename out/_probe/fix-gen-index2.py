"""修 npth-void-generalization 的产物索引与措辞（按实际文本）。"""
import io

P = 'test/npth-void-generalization.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 索引：只认有 drcLeaves 遥测的目录
OLD1 = """  if (!name) continue;
  const prev = latest.get(name);
  if (!prev || d > prev) latest.set(name, d);
}"""
NEW1 = """  if (!name) continue;

  // 必须真的有 DRC 叶子遥测，否则不算候选。
  //
  // 实测踩过：一次被静态电气审计拒绝的构建留下
  // `USBC_Power_ESD-20261208-020644/`（只有 _design.snapshot.json +
  // _gates.independent.json，没有 _log.json）。按目录名取最新就会取到它，
  // 于是分母变成 0。**不能用一次没跑完的构建顶掉上一次的成功证据**
  // —— docs/ENCLOSURE.md §9.12 记的就是这个错误形状。
  let hasDrcTelemetry = false;
  try {
    const lg = JSON.parse(readFileSync(join(full, '_log.json'), 'utf8'));
    hasDrcTelemetry = (lg.entries || []).some((e) => e && e.s === 'drcLeaves' && e.v);
  } catch { hasDrcTelemetry = false; }
  if (!hasDrcTelemetry) continue;

  const prev = latest.get(name);
  if (!prev || d > prev) latest.set(name, d);
}"""
assert s.count(OLD1) == 1, '索引锚点 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② 措辞
OLD2 = "  + `（无产物 ${noArtifact} 个，不计入分母）`);"
NEW2 = "  + `（无带 DRC 遥测产物的 ${noArtifact} 个，不计入分母）`);"
assert s.count(OLD2) == 1, '报告锚点 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

OLD3 = "      + String(r.voids.length).padEnd(8) + '—'.padEnd(8) + '（无产物）');"
NEW3 = "      + String(r.voids.length).padEnd(8) + '—'.padEnd(8) + '（无带 DRC 遥测的产物）');"
assert s.count(OLD3) == 1, '表格锚点 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# ③ 判据①
OLD4 = """check('① 每个声明了 slot 禁布区的设计都有产物可核',
  noArtifact === 0,
  noArtifact === 0 ? `${declared.length} 个全部有` : `${noArtifact} 个无产物（见上表）`);"""
NEW4 = """check('① 每个声明了 slot 禁布区的设计都有「带 DRC 遥测」的产物可核',
  noArtifact === 0,
  noArtifact === 0
    ? `${declared.length} 个全部有`
    : `${noArtifact} 个没有任何带 drcLeaves 遥测的产物（见上表）—— 失败的构建不能顶替证据`);"""
assert s.count(OLD4) == 1, '判据① 锚点 %d' % s.count(OLD4)
s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修索引与措辞')
