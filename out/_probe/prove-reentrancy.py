"""反向证明 test/lock-reentrancy.mjs 会红。

四处注入，改的是**被测文件**：
  ① 从 core/eda-lock.mjs 删掉 TOKEN_ENV 导出 → 闸门应退 2（环境问题，不是通过）
  ② build-board.mjs 的常量值改错（漏一个字母）→ ② 必须红
  ③ 删掉 build-board.mjs 里「自等自己 ⇒ exit 2」的分支 → ② 必须红
  ④ run-all.ps1 里删掉令牌引用 → ③ 必须红

① 期望 exit=2：读不到权威常量名属于「没测成」，不许当成通过。这条专门验
「闸门在输入缺失时不会静默变绿」。
"""
import io
import re
import subprocess
import sys

GATE = 'test/lock-reentrancy.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')


def run():
    r = subprocess.run(['node', GATE], capture_output=True, text=True)
    out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    fails = [l.strip() for l in out.split('\n') if l.strip().startswith('FAIL')]
    return r.returncode, fails, out


files = {
    'core/eda-lock.mjs': io.open('core/eda-lock.mjs', encoding='utf-8').read(),
    'scripts/build-board.mjs': io.open('scripts/build-board.mjs', encoding='utf-8').read(),
    'run-all.ps1': io.open('run-all.ps1', encoding='utf-8').read(),
}

results = []


def inject(label, path, old, new, want_code):
    base = files[path]
    n = base.count(old)
    if n != 1:
        results.append((label, None, '锚点出现 %d 次，未能注入' % n))
        return
    io.open(path, 'w', encoding='utf-8').write(base.replace(old, new))
    code, fails, _ = run()
    hit = len(fails) > 0
    ok = (code == want_code) and (want_code != 1 or hit)
    results.append((label, ok, code,
                    'exit=%s，FAIL=%d；例：%s' % (code, len(fails), fails[0][:58] if fails else '-')))
    io.open(path, 'w', encoding='utf-8').write(base)


# ① 权威常量读不到 → 必须退 2（没测成）
inject('① core 里删掉 TOKEN_ENV 导出 → 退 2',
       'core/eda-lock.mjs',
       "export const TOKEN_ENV = 'PCB_AUTO_EDA_LOCK_TOKEN'",
       "const TOKEN_ENV_RENAMED = 'PCB_AUTO_EDA_LOCK_TOKEN'",
       2)

# ② 常量值改错一个字
inject('② build-board 常量值改错 → 退 1',
       'scripts/build-board.mjs',
       "const EDA_LOCK_TOKEN_ENV = 'PCB_AUTO_EDA_LOCK_TOKEN';",
       "const EDA_LOCK_TOKEN_ENV = 'PCB_AUTO_EDA_LOCK_TOKEM';",
       1)

# ③ 删掉「自等自己」分支
inject('③ 删掉自等自己分支 → 退 1',
       'scripts/build-board.mjs',
       "  const tok = process.env[EDA_LOCK_TOKEN_ENV];",
       "  const tok = undefined; /* TB */",
       1)

# ④ run-all 里的令牌引用删掉
inject('④ run-all 去掉令牌 → 退 1',
       'run-all.ps1',
       '$env:PCB_AUTO_EDA_LOCK_TOKEN = "$PID"',
       '# TB: removed',
       1)

# 恢复
for p, content in files.items():
    io.open(p, 'w', encoding='utf-8').write(content)
code, fails, _ = run()
results.append(('恢复后 → PASS', code == 0, code, 'exit=%s' % code))

print('反向证明：锁可重入性闸门')
print('=' * 74)
allok = True
for label, ok, code, detail in results:
    if not ok:
        allok = False
    print('  %s  %-38s %s' % ('✓' if ok else '✗', label, detail))
print('')
print('四处注入全部按预期，恢复后 PASS' if allok else '有注入未按预期')
sys.exit(0 if allok else 1)
