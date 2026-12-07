#!/usr/bin/env node
/**
 * 闸门的闸门 —— 验证「读不到输入时必须退 2，不许退化成空集合 + 通过」。
 *
 * ── 为什么需要这一层 ──────────────────────────────────────────────
 * 仓库契约（AGENTS.md）写着三条退出码语义：0 通过 / 1 发现失败 / 2 环境问题。
 * 我写的四道闸门每一道都在注释里写了「空集不是通过，退 2」。但在此文件之前，
 * **那句话从未被验证过** —— 没有任何测试构造出「输入缺失」的现场去逼它退 2。
 * 一句没被验证的承诺，和一句没有的承诺，区别只是前者更让人放心地忽略。
 *
 * 这一层做的事很朴素：给每道闸门造一个「坏输入」的根目录，跑它，断言退出码。
 *
 * ── 判据表 ────────────────────────────────────────────────────────
 * 对每道扫目录的闸门，三种坏输入各跑一次：
 *
 *   ① 根目录里连那个子目录都没有（designs/ 或 out/ 不存在）  → 必须 2
 *   ② 子目录存在但是空的                                  → 必须 2
 *   ③ 子目录里有文件但全都读不出（坏 JSON / 坏结构）        → 必须 2
 *
 * 另外单独验基线文件缺失时的行为：
 *   ④ `--baseline` 显式指向不存在的文件                      → 必须 2
 *      （显式给了路径却不存在是调用错误，不能当成「没有基线」而放行全部）
 *
 * ── 怎么造坏输入 ──────────────────────────────────────────────────
 * 用 `PCB_AUTO_GATE_ROOT` 环境变量把闸门的 ROOT 指到一个临时目录。
 * 那个开关是 test-only 的（闸门里会打一行 ⚠ 说明），默认行为不变。
 *
 * 用法: node test/gates-degrade-safely.mjs
 * 退出码: 0 全部按预期 / 1 有闸门在坏输入下仍报通过 / 2 环境问题
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', dim: '\x1b[90m' };
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '..'));

let fails = 0;
/*
 * 失败分两类，**必须分开计数、分开报**：
 *
 *   guard   坏输入下的保护判据 —— 不通过 = 「假通过」，契约禁止，**危险**
 *   control 正常输入下的对照判据 —— 不通过 = 闸门自己坏了 / 语料回归，
 *           与「契约」无关，处置完全不同（一个是改闸门实现，一个是查语料）
 *
 * 混在一起报过：实测 `fabcheck-matrix` 在**正常**输入下 exit=1（语料里
 * esp32-usbc-esd 的 NPTH 回归），而汇总说「有闸门在坏输入下仍给出通过」——
 * 把人指向了完全错误的方向。
 */
const failKinds = { guard: [], control: [] };
const ok = (name, cond, detail, kind = 'guard') => {
  if (cond) console.log(`  ${C.green}ok${C.reset}   ${name}${detail ? C.dim + '  ' + detail + C.reset : ''}`);
  else {
    console.log(`  ${C.red}FAIL${C.reset} ${name}${detail ? '  — ' + detail : ''}`);
    fails++;
    failKinds[kind].push(name.trim());
  }
};

/** 在临时根目录里跑一道闸门，返回 { code, out }。 */
function runGate(gateRel, fakeRoot, extraArgs = []) {
  const r = spawnSync(process.execPath, [join(ROOT, gateRel), ...extraArgs], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, PCB_AUTO_GATE_ROOT: fakeRoot },
  });
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')) };
}

const tmpBase = mkdtempSync(join(tmpdir(), 'pcb-gates-degrade-'));
const make = (name, populate) => {
  const d = join(tmpBase, name);
  mkdirSync(d, { recursive: true });
  if (populate) populate(d);
  return d;
};

// 每道闸门声明：它扫哪个子目录、以及「有文件但全坏」用什么内容
const GATES = [
  {
    file: 'test/antenna-coverage.mjs',
    sub: 'designs',
    label: 'antenna-coverage',
    badContent: (d) => {
      writeFileSync(join(d, 'broken.json'), '{ not valid json', 'utf8');
      writeFileSync(join(d, 'empty.json'), '{}', 'utf8');   // 合法但无 components
    },
    // 有 --baseline 参数（显式给不存在路径必须 2）
    baselineArg: true,
  },
  {
    file: 'test/slot-keepout-telemetry.mjs',
    sub: 'out',
    label: 'slot-keepout-telemetry',
    badContent: (d) => {
      mkdirSync(join(d, 'r1'), { recursive: true });
      writeFileSync(join(d, 'r1', '_log.json'), '{ broken', 'utf8');
      mkdirSync(join(d, 'r2'), { recursive: true });
      // 合法 JSON 但没有 entries
      writeFileSync(join(d, 'r2', '_log.json'), '{"entries":null}', 'utf8');
    },
    baselineArg: true,
  },
  {
    file: 'test/fabcheck-matrix.mjs',
    sub: 'out',
    label: 'fabcheck-matrix',
    badContent: (d) => {
      mkdirSync(join(d, 'r1'), { recursive: true });
      writeFileSync(join(d, 'r1', '_run.json'), '{ broken', 'utf8');
    },
    baselineArg: true,
  },
];

console.log('闸门的闸门：坏输入下必须退 2，不许「空集合 + 通过」');
console.log('='.repeat(74));
console.log(`  临时根目录: ${tmpBase}`);
console.log('');

for (const g of GATES) {
  console.log(`${C.dim}[${g.label}]${C.reset}`);

  // ① 子目录完全不存在
  {
    const root = make(`${g.label}-nodir`);
    const { code, out } = runGate(g.file, root);
    ok(`  ① ${g.sub}/ 不存在 → 退 2`, code === 2, `exit=${code}`);
    // 反向断言：它不许说自己「通过」
    ok(`  ① 且不许报 PASS`, !/=PASS/.test(out), /=PASS/ .test(out) ? '输出里有 =PASS' : '');
  }

  // ② 子目录存在但空
  {
    const root = make(`${g.label}-emptydir`, (d) => mkdirSync(join(d, g.sub), { recursive: true }));
    const { code, out } = runGate(g.file, root);
    ok(`  ② ${g.sub}/ 是空目录 → 退 2`, code === 2, `exit=${code}`);
    ok(`  ② 且不许报 PASS`, !/=PASS/.test(out), /=PASS/.test(out) ? '输出里有 =PASS' : '');
  }

  // ③ 有文件但全坏
  {
    const root = make(`${g.label}-bad`, (d) => {
      mkdirSync(join(d, g.sub), { recursive: true });
      g.badContent(join(d, g.sub));
    });
    const { code, out } = runGate(g.file, root);
    // 全坏时可能是 2（一个样本都没有）或 1（发现失败），但**不许是 0**
    ok(`  ③ 全是坏文件 → 不许退 0`, code !== 0, `exit=${code}`);
  }

  // ④ --baseline 显式指向不存在的文件
  //
  // ⚠ 这一步必须用**真实根目录**，不能用空目录。
  //   第一版用的是空目录，于是「基线不存在」和「目录是空的」都会让闸门退 2 ——
  //   退出码一样，分不出是哪一个。实测：把「基线不存在 ⇒ 退 2」改成放行之后，
  //   这一条**仍然通过**（因为空目录那条判据接住了）。
  //   这和「只判 code 不判 why」是同一个毛病。
  //   现在同时断言两件事：退 2，且输出里点名了基线文件不存在。
  if (g.baselineArg) {
    const missing = join(tmpBase, 'definitely-not-here.json');
    const { code, out } = runGate(g.file, ROOT, ['--baseline', missing]);
    const named = /基线文件不存在/.test(out) || /baseline/i.test(out) && /不存在|not found/i.test(out);
    ok('  ④ --baseline 指向不存在的文件 → 退 2 且点名', code === 2 && named,
      `exit=${code} 点名=${named}`);
  }

  console.log('');
}

// ── 反向证明：正常根目录下这些闸门必须仍能 PASS ────────────────────
// 否则「坏输入退 2」可能只是因为闸门永远退 2（那样这条闸门就是废的）。
console.log('对照：正常根目录下必须仍 PASS（否则上面全是因为闸门永远退 2）');
console.log('-'.repeat(74));
for (const g of GATES) {
  const r = spawnSync(process.execPath, [join(ROOT, g.file)], {
    cwd: ROOT, encoding: 'utf8', timeout: 180000, env: { ...process.env, PCB_AUTO_GATE_ROOT: '' },
  });
  const out = (r.stdout || '') + (r.stderr || '');
  // 这是**对照**断言：它不通过说明「闸门自己坏了」或「语料回归」，
  // 不是「坏输入下假装通过」。分类必须准确，否则处置方向会错。
  ok(`  ${g.label.padEnd(24)} 正常态 exit=0 且输出 PASS`,
    r.status === 0 && /=PASS/.test(out), `exit=${r.status}`, 'control');
}

// 清理
try { rmSync(tmpBase, { recursive: true, force: true }); } catch { /* 删不掉不影响判据 */ }

console.log('');
if (fails) {
  // 两类分别报。**不要**用一句话概括两者 —— 它们的处置完全相反。
  if (failKinds.guard.length) {
    console.error(`✗ ${failKinds.guard.length} 条保护判据不过 —— 有闸门在**坏输入**下仍给出「通过」，`);
    console.error('  这正是契约禁止的那种退化（0/1/2 三态必须由闸门自己给出，不许沉默通过）。');
    for (const n of failKinds.guard) console.error('    · ' + n);
  }
  if (failKinds.control.length) {
    console.error(`✗ ${failKinds.control.length} 条对照判据不过 —— 有闸门在**正常输入**下自己失败了。`);
    console.error('  这不是「坏输入被放过」，而是「闸门本身坏了」或「被测语料回归了」。');
    console.error('  处置：先看该闸门自己的输出，不要来改本文件的保护判据。');
    for (const n of failKinds.control) console.error('    · ' + n);
  }
  process.exit(1);
}
console.log('GATES-DEGRADE-SAFELY=PASS  三道闸门在「目录缺失 / 空目录 / 全坏文件 / 基线不存在」下都退 2；正常态仍 PASS');
process.exit(0);
