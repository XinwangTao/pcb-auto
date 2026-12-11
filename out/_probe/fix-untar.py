"""修 zero-sample-behaviour 的解包：Windows tar 对 CJK 路径报 Invalid empty pathname。

## 问题

`git archive --format=tar` 的 stdout 直接管道给 Windows 自带的 `tar -x`，
在这个仓库上失败：

    designs/_archive/gen-做一个-8-路-LED-流水灯-每个-LED-带限流电阻.json:
    Invalid empty pathname

中文路径 + 管道输入 + Windows bsdtar 的组合问题。

## 修法

改用 Python 的 `tarfile`（std 库，UTF-8 友好，无管道）：
  ① `git archive -o <file>` 写成真实文件（不走管道）
  ② `python -c "tarfile.open(...).extractall(...)"` 解包

顺带把 python 定位做成「环境变量 → 按名字试」，不写死开发机绝对路径
—— 这正是另一条会话本轮在修的同一类问题，不能重复犯。
"""
import io

P = 'test/zero-sample-behaviour.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """  // ① git archive → 只导出已跟踪文件（天然无 out/）
  const ar = spawnSync('git', ['archive', '--format=tar', 'HEAD'],
    { cwd: ROOT, timeout: 300000, maxBuffer: 1024 * 1024 * 1024 });
  if (ar.status !== 0 || !ar.stdout || !ar.stdout.length) {
    envFail('git archive 失败（' + String(ar.stderr || ar.error).split('\\n')[0] + '）');
  }
  // 解包（Windows 10+ 自带 tar）
  const untar = spawnSync('tar', ['-x', '-f', '-', '-C', tmp],
    { input: ar.stdout, timeout: 300000 });
  if (untar.status !== 0) {
    envFail('tar 解包失败（' + String(untar.stderr || untar.error).split('\\n')[0] + '）');
  }"""

NEW = """  // ① git archive → 只导出已跟踪文件（天然无 out/）
  //
  // 注意：不要把 archive 的 stdout 直接管道给 tar。实测在这个仓库上，
  // Windows 自带的 bsdtar 会因中文路径报
  //   `designs/_archive/gen-做一个-8-路-LED-流水灯…json: Invalid empty pathname`
  // 所以先写成真实文件，再用 Python 的 tarfile 解包（UTF-8 友好、不走管道）。
  const py = findPython();
  if (!py) envFail('找不到 python（用来解 tar；Windows 自带 tar 在这个仓库的 CJK 路径上会失败）');

  const tarPath = join(tmp, 'repo.tar');
  const ar = spawnSync('git', ['archive', '--format=tar', '-o', tarPath, 'HEAD'],
    { cwd: ROOT, timeout: 300000 });
  if (ar.status !== 0) {
    envFail('git archive 失败（' + String(ar.stderr || ar.error).split('\\n')[0] + '）');
  }
  if (!existsSync(tarPath)) envFail('git archive 没写出 tar 文件');

  const untar = spawnSync(py, ['-c', `
import sys, tarfile
with tarfile.open(sys.argv[1]) as t:
    t.extractall(sys.argv[2])
`, tarPath, tmp], { encoding: 'utf8', timeout: 300000 });
  if (untar.status !== 0) {
    envFail('python tarfile 解包失败（' + String(untar.stderr || untar.error).split('\\n')[0] + '）');
  }
  try { rmSync(tarPath, { force: true }); } catch { /* 留着也无害 */ }"""

assert s.count(OLD) == 1, '解包锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 加 findPython（不写死绝对路径）
ANCHOR = "const envFail = (msg) => {"
NEWFN = """/**
 * 定位 python：环境变量 → 按名字试 python / python3。
 *
 * **不要写死绝对路径** —— 这里原来很容易写成开发机路径，
 * 那会让这道闸门在别的机器上永远退 2，等于从来没测过任何东西。
 * 用仓库既有惯例（见 test/smoke.mjs）。找不到仍然是退 2（没测成），不是通过。
 */
function findPython() {
  const names = [process.env.PCB_AUTO_PYTHON, 'python', 'python3'].filter(Boolean);
  for (const name of names) {
    const r = spawnSync(name, ['-c', 'print(1)'], { encoding: 'utf8', timeout: 60000 });
    if (r.status === 0) return name;
  }
  return null;
}

const envFail = (msg) => {"""

assert s.count(ANCHOR) == 1, 'envFail 锚点不唯一'
s = s.replace(ANCHOR, NEWFN)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改用 python tarfile 解包 + 按名字找 python')
