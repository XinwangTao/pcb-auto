"""反向证明 zero-sample-behaviour：两处注入必须按预期。

① 让某个「依赖产物」的闸门在零产物下退 0 → 必须红（exit 1）
② 让某个「自带样本」的闸门在零产物下退 0 但不点名来源 → 必须红（exit 1）
③ 临时仓库建不出来（git archive 失败）→ 必须 exit 2

① ② 只改临时仓库副本里的闸门文件（PCB_AUTO_TEST_PATCH 覆盖闸门文件内容），
不改真实文件。

## 实现

给 zero-sample-behaviour 加一个 `PCB_AUTO_ZERO_PATCH` 环境变量：
形如 `<相对路径>=<替换后的内容文件>` 的 JSON。
在 git archive 解包后，按这个 patch 覆盖临时仓库里的文件 —— 这样就测了「闸门坏了会不会被抓」，
而真实工作树不动。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/zero-sample-behaviour.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
good = io.open(GATE, encoding='utf-8').read()

# ── 加 patch 钩子 ──────────────────────────────────────────────────
ANCHOR = """  // ② 空建 out/（有目录、无产物）
  mkdirSync(join(tmp, 'out'), { recursive: true });"""

HOOK = """  // ①b 反向证明用的补丁：解包后按 PCB_AUTO_ZERO_PATCH 覆盖临时仓库里的文件。
  //     格式 {"test/xxx.mjs": "<要替换成的完整源码文件路径>"}。
  //     只改临时副本，真实工作树不动。
  if (process.env.PCB_AUTO_ZERO_PATCH) {
    let patch;
    try {
      patch = JSON.parse(process.env.PCB_AUTO_ZERO_PATCH);
    } catch (e) {
      envFail('PCB_AUTO_ZERO_PATCH 不是合法 JSON');
    }
    for (const [rel, srcFile] of Object.entries(patch)) {
      const dst = join(tmp, rel);
      if (!existsSync(srcFile)) envFail('patch 源文件不存在: ' + srcFile);
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(srcFile, dst);
    }
  }

  // ② 空建 out/（有目录、无产物）
  mkdirSync(join(tmp, 'out'), { recursive: true });"""

if good.count(ANCHOR) == 1:
    good = good.replace(ANCHOR, HOOK)
    # 需要 copyFileSync / dirname
    old_imp = "import { existsSync, mkdirSync, mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';"
    new_imp = "import { existsSync, mkdirSync, mkdtempSync, rmSync, readdirSync, statSync, copyFileSync } from 'node:fs';"
    if good.count(old_imp) == 1:
        good = good.replace(old_imp, new_imp)
    io.open(GATE, 'w', encoding='utf-8').write(good)
    print('  已加 PCB_AUTO_ZERO_PATCH 钩子')
else:
    print('  （钩子已存在或锚点不匹配）')

good = io.open(GATE, encoding='utf-8').read()


def run(env_extra=None):
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


results = []
tmpdirs = []


def make_patched(rel, transform):
    """把某闸门文件改一下，写到临时文件，返回 patch JSON。"""
    src = io.open(rel, encoding='utf-8').read()
    out = transform(src)
    assert out != src, f'{rel} 的注入没有改变内容'
    fd, p = tempfile.mkstemp(suffix='.mjs', prefix='zeropatch-')
    os.close(fd)
    io.open(p, 'w', encoding='utf-8').write(out)
    tmpdirs.append(p)
    return json.dumps({rel: p}, ensure_ascii=False)


# ① 让依赖产物的闸门（drc-zero-zero）在零样本下退 0
def make_silent_green(src):
    """造出真正的坏样本：退 0 **且什么也不说**。

    注意：只改 exit(2)→exit(0) 是不够的 —— 原闸门会先打印「没有样本」再退 2，
    那样闸门会正确地判成「退 0 但明确说了没有样本」，不是 bug。
    必须同时抹掉 no-sample 措辞，才构成「静默变绿」。
    """
    out = re.sub(r'process\.exit\(2\)', 'process.exit(0)', src)
    for w in ['没有样本', '没测成', '无样本', '无法测量', '不适用', '没有任何',
              '零样本', '0 个产物', 'ENVSKIP']:
        out = out.replace(w, '---')
    assert out != src
    return out

patch = make_patched('test/drc-zero-zero.mjs', make_silent_green)
code, out = run({'PCB_AUTO_ZERO_PATCH': patch})
# 判定串不能用横幅里也有的「静默变绿」（那句话每次都打印 ⇒ 断言恒真）。
# 用真正的失败行。
results.append(('① 依赖产物的闸门零样本退 0 → 红', code, 1,
                '个闸门在零样本下静默通过' in out))

# ② 让自带样本的闸门退 0 且不点名来源
def make_unknown_source(src):
    # 把输出改成只打 PASS，不含任何来源词
    out = src.replace("console.log(`  SCHGAP=", "console.log(`  X=")
    # 再抹掉中文「设计」「样本」「快照」「构造」等词
    for w in ['设计', '样本', '快照', '构造', '场景', '合成']:
        out = out.replace(w, '?')
    return out

patch2 = make_patched('test/sch-gap-gate.mjs', make_unknown_source)
code, out = run({'PCB_AUTO_ZERO_PATCH': patch2})
results.append(('② 自带样本却说不清来源 → 红', code, 1,
                '个闸门在零样本下静默通过' in out or '说不清样本' in out))

# ③ git archive 失败 → exit 2（用一个没有 HEAD 的空仓库构造）
empty = tempfile.mkdtemp(prefix='zero-empty-git-')
tmpdirs.append(empty)
subprocess.run(['git', 'init', '-q'], cwd=empty, capture_output=True)
# 把闸门复制进去，让它在那里跑（没有 HEAD ⇒ git archive 失败）
os.makedirs(os.path.join(empty, 'test'), exist_ok=True)
shutil.copyfile(GATE, os.path.join(empty, 'test', 'zero-sample-behaviour.mjs'))
r = subprocess.run(['node', os.path.join(empty, 'test', 'zero-sample-behaviour.mjs')],
                   capture_output=True, text=True)
code3 = r.returncode
results.append(('③ git archive 失败 → exit 2', code3, 2, '环境问题' in (r.stdout + r.stderr)))

# 恢复后
code, out = run()
results.append(('恢复后 → PASS', code, 0, 'ZERO-SAMPLE=PASS' in out))

for p in tmpdirs:
    try:
        if os.path.isdir(p):
            shutil.rmtree(p, ignore_errors=True)
        else:
            os.remove(p)
    except Exception:
        pass

print('')
print('反向证明：zero-sample-behaviour')
print('=' * 82)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-36s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('三处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
