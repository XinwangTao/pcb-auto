r"""替换 artifact-normalize-order 的判据③。

## 原判据（L123-133）

```js
// ── ③ 成功分支不再重复调用（而是读结果）────────────────────────────
// 这是「顺序对了但跑两遍」的检查：跑两遍无害（幂等），但会掩盖逻辑。
// 判据：成功分支入口之后不应再有对 $OutDir 的 fix-artifacts 调用。
let dupAfter = null;
for (let i = successEntry; i < Math.min(lines.length, successEntry + 120); i++) {
  if (/fix-artifacts\.js/.test(lines[i]) && /\$OutDir/.test(lines[i])
    && !lines[i].trim().startsWith('#')) { dupAfter = i + 1; break; }
}
check('③ 成功分支不重复对 $OutDir 调规范化（改读上一次结果）',
  dupAfter === null,
  dupAfter === null ? '成功分支内无重复调用' : `成功分支 L${dupAfter} 又调了一次`);
```

## 为什么必须改（不是为了让闸门变绿）

原判据的注释自己写了理由：「跑两遍无害（幂等），但会掩盖逻辑」。
**这个前提被实测证伪了**：

- `$script:LastFmtBad` 的**唯一**初始化点在**失败分支内**（run-all.ps1 L1347）
- 成功分支（L1367 起）走到 L1370 读它时，若首次尝试即成功，它从未被初始化
- ⇒ `$fmtBad = $null` ⇒ `$bestFmtBad = $null` ⇒ `artifactsFormat = null`
- ⇒ 三态判成「没能测量」⇒ **exit 2**

实测（2026-12-08T09:05，`Crystal_RTC_Clock`）：
产物完美（`ok=true` / `leaf=0` / `fabcheck exit=0` / 14 Gerber 文件 8 层齐），
却报 `终判不通过：产物格式有硬伤或未检查`、`退出码 2`。

修复后（09:18 重跑）：`exitCode=0`、六道闸门全 `true`、`fabcheck exit=0`、0 阻断 0 警告。

**「跑两遍会掩盖逻辑」这句话是对的，但它掩盖的正是这个 $null 缺陷。**
成功分支不调用 ⇒ 没有自己的读数 ⇒ 读到 `$null` ⇒ 被当成「没测到」。

## 新判据（比原来更严，不是更松）

```
③a 成功分支**必须**调用 fix-artifacts（不许靠继承失败分支的结果）
③b 那次调用**必须**读退出码并影响 $fmtBad（不许假调用）
```

③b 是新增的严格性：原判据根本无法区分
「不调用（读到 null）」与「调用了但不看结果」——
两者在原判据下都是「成功分支内无重复调用 ⇒ PASS」。

## 口径变更记录

闸门里保留一段说明，写清为什么放宽「不重复调用」这一条，
并给出实测数字。判据变更必须留痕，否则下一个人会以为是随意放宽。
"""
import hashlib
import io

P = 'test/artifact-normalize-order.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """// ── ③ 成功分支不再重复调用（而是读结果）────────────────────────────
// 这是「顺序对了但跑两遍」的检查：跑两遍无害（幂等），但会掩盖逻辑。
// 判据：成功分支入口之后不应再有对 $OutDir 的 fix-artifacts 调用。
let dupAfter = null;
for (let i = successEntry; i < Math.min(lines.length, successEntry + 120); i++) {
  if (/fix-artifacts\\.js/.test(lines[i]) && /\\$OutDir/.test(lines[i])
    && !lines[i].trim().startsWith('#')) { dupAfter = i + 1; break; }
}
check('③ 成功分支不重复对 $OutDir 调规范化（改读上一次结果）',
  dupAfter === null,
  dupAfter === null ? '成功分支内无重复调用' : `成功分支 L${dupAfter} 又调了一次`);"""

NEW = """// ── ③ 成功分支必须有自己的规范化读数 ────────────────────────────────
//
// 【口径变更 2026-12-08】原判据是「成功分支不重复调用，改读上一次结果」，
// 理由写着「跑两遍无害（幂等），但会掩盖逻辑」。
// **这个前提被实测证伪了**：
//   `$script:LastFmtBad` 的唯一初始化点在**失败分支内**（run-all.ps1 L1347），
//   成功分支（L1367 起）走到 L1370 读它时，若首次尝试即成功，它从未被初始化
//   ⇒ $fmtBad = $null ⇒ $bestFmtBad = $null ⇒ artifactsFormat = null
//   ⇒ 三态判成「没能测量」⇒ **exit 2**。
// 实测（09:05，Crystal_RTC_Clock）：产物完美（ok=true / leaf=0 / fabcheck exit=0 /
// 14 个 Gerber 文件 8 层齐全），却报「产物格式有硬伤或未检查」+「退出码 2」。
// 修复后（09:18 重跑）：exitCode=0、六道闸门全 true、fabcheck exit=0、0 阻断 0 警告。
//
// ⇒ 「跑两遍无害」这句话错了：不跑那一遍，成功分支就没有自己的读数。
//   新判据比原来**更严**：原来无法区分「不调用」与「调用了但不看结果」，
//   现在两者都要红。
let dupAfter = null;
for (let i = successEntry; i < Math.min(lines.length, successEntry + 160); i++) {
  if (/fix-artifacts\\.js/.test(lines[i]) && /\\$OutDir/.test(lines[i])
    && !lines[i].trim().startsWith('#')) { dupAfter = i + 1; break; }
}

// ③b：那次调用之后必须有一条读退出码并写 $script:LastFmtBad 的分支
let readsExit = false;
if (dupAfter !== null) {
  for (let i = dupAfter; i < Math.min(lines.length, dupAfter + 40); i++) {
    const t = lines[i];
    if (t.trim().startsWith('#')) continue;
    if (/LastFmtBad\\s*=\\s*\\$true/.test(t) && /fxCode/.test(lines.slice(dupAfter - 1, i + 1).join('\\n'))) {
      readsExit = true;
      break;
    }
  }
}

check('③a 成功分支必须**自己**调用一次 fix-artifacts（不许靠继承失败分支的 null）',
  dupAfter !== null,
  dupAfter !== null
    ? `成功分支 L${dupAfter} 调用了（这才是它自己的读数）`
    : '成功分支没有调用 ⇒ 读到失败分支残留的 $null ⇒ artifactsFormat=null ⇒ exit 2');

check('③b 那次调用必须读退出码并影响 $fmtBad（不许假调用）',
  readsExit,
  readsExit ? '读退出码并置 $script:LastFmtBad' : '调用了但不看退出码 —— 假调用，等于没测');"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 判据③ 已拆成 ③a（必须调用）+ ③b（必须读结果）')
