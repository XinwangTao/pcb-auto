"""把 map-npth-designs.mjs 改用 spawnSync（execFileSync 在 exit 1 时抛异常）。"""
import io

P = 'out/_probe/map-npth-designs.mjs'
s = io.open(P, encoding='utf-8').read()

s = s.replace("import { execFileSync } from 'node:child_process';",
              "import { spawnSync } from 'node:child_process';")

OLD = """    const r = execFileSync(process.execPath, ['scripts/fabcheck.js', `out/${dir}`],
      { encoding: 'utf8', timeout: 300000 });
    try {
      const j = JSON.parse(r.slice(r.indexOf('{')));
      blockers = Array.isArray(j.blockers) ? j.blockers.map((b) => b.id) : [];
      fc = `exit 0`;
    } catch {
      fc = 'exit 1';
    }"""

NEW = """    // 用 spawnSync 而不是 execFileSync —— 后者在 exit 1 时**抛异常**，
    // 而 exit 1 在这里正是我们要读的数据（不是错误）。
    const r = spawnSync(process.execPath, ['scripts/fabcheck.js', `out/${dir}`],
      { encoding: 'utf8', timeout: 300000 });
    fc = `exit ${r.status}`;
    try {
      const j = JSON.parse((r.stdout || '').slice((r.stdout || '').indexOf('{')));
      blockers = Array.isArray(j.blockers) ? j.blockers.map((b) => b.id) : [];
    } catch {
      fc += ' (解析失败)';
    }"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已改用 spawnSync')
