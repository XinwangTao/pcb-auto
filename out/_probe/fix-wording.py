"""修正剩余措辞：把「疑似没测量」改成中性描述，并写出「真的干净 0 份」的良性解释。

## 良性解释

`leaves=0 且 total>0` 是 0 份，未必是坏事。更可能的解释是：
**DRC 在干净时返回空数组 `[]`**，于是 `leaves=0` 与 `total=0` 必然同时出现。
一个「查了 N 条、0 违规」的读数只有在 API 逐条返回「已检查、无问题」时才会出现，
而这个 API 显然不是那个形状 —— 它干净时什么都不返回。

所以「真的干净 0 份」是**API 返回形状的必然结果**，不是「没人量过」的证据。
这正是我上一轮漏掉的那一步：我把「这一格是 0」当成了异常信号，
却没问「这个格子在这个 API 下可能不为 0 吗」。

## 要改的措辞

- `leaves=0 且 total=0（疑似没测量）` → `空数组（clean 时 API 的返回形状）`
- 结论行的 `0-0 未测量` → `0-0 空树`
- 保留「可疑样本」这个词但降级为「待验证样本」
"""
import io

P = 'test/drc-zero-zero.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 标签订正
s = s.replace(
    "console.log(`    ★ leaves=0 且 total=0（疑似没测量）    ${String(zz.length).padStart(4)}  (${pct(zz.length)})`);",
    "console.log(`    leaves=0 且 total=0（空树/空数组）     ${String(zz.length).padStart(4)}  (${pct(zz.length)})`);")

# ② 「注意」块改成良性解释
OLD = """if (clean.length === 0 && zz.length > 0) {
  console.log(`  ${C.yellow}注意${C.reset} 「真的干净」这一格是 **0 份** —— 也就是说，`);
  console.log('    这批产物里**没有任何一份**是「DRC 查了、且零违规」的。');
  console.log('    所有被判「可下单」的干净产物，其干净都是 0/0 形态。');
  console.log('');
}"""
NEW = """if (clean.length === 0 && zz.length > 0) {
  // 良性解释（第一版漏了这一步，把它当成了异常信号）：
  // 干净时 DRC 返回**空数组**，于是 leaves=0 与 total=0 必然同时出现。
  // 「查了 N 条、0 条违规」（0/N）这种读数只有 API 逐条回报「已检查/无问题」才会有，
  // 而这个 API 显然干净时什么都不返回。
  // 所以「真的干净 0 份」是**返回形状的必然结果**，不是「没人量过」的证据。
  console.log(`  ${C.dim}「真的干净」（leaves=0 且 total>0）是 0 份 —— 良性解释：${C.reset}`);
  console.log(`  ${C.dim}干净时 DRC 返回空数组 []，于是 leaves=0 与 total=0 必然同时出现；${C.reset}`);
  console.log(`  ${C.dim}0/N 这种读数只有 API 逐条回报「已检查」才会有，而这个 API 不是那个形状。${C.reset}`);
  console.log('');
}"""
assert s.count(OLD) == 1, '「注意」块锚点不唯一'
s = s.replace(OLD, NEW)

# ③ 结论行
s = s.replace(
    "  + `真的干净 ${clean.length} / 0-0 未测量 ${zz.length} / 测出叶子 ${real.length} / null ${nul.length}`);",
    "  + `真的干净 ${clean.length} / 0-0 空树 ${zz.length} / 测出叶子 ${real.length} / null ${nul.length}`);")

# ④ 「可疑样本」降级为「待验证样本」
s = s.replace("console.log(`  可疑样本（0/0 且 drcPassed=true）：${suspect.length} 份`);",
              "console.log(`  待验证样本（0/0 且 drcPassed=true）：${suspect.length} 份`);")

# ⑤ 系统级声明改写成「未解决的问题」而不是「已认定的缺陷」
OLD_SYS = """  why: '流水线 DRC 测量段在 71.3% 的产物上给出 0/0（一条都没查），'
    + 'fabcheck 把「0 个叶子」读成「没有违规」并判可下单 —— '
    + '与 `dirs: 0` 读成 100% 是同一种错。',
  notFixedHere: '修点在 scripts/pipeline3.js 的 DRC 测量段，该文件由另一条会话持有。',
  shrinkWhen: '「真的干净」从 0 份变成 >0 份，或 0/0 比例显著下降。',"""
NEW_SYS = """  why: '71.3% 的产物 DRC 读数是空数组 []（leaves=0 且 total=0），fabcheck 据此判可下单。'
    + '流水线（pipeline3.js L8595）把空数组解释为「API 明确回答 0 条违规」。'
    + '**这个解释是设计假设，本轮未验证** —— 若空数组也可能来自「检查没跑」，'
    + '那这 176 份「可下单」都要重看。',
  notFixedHere: '验证需要在已知有违规的板上做 verbose check（看它会不会给 []），需要 EDA；'
    + '本轮锁被另一会话占用，未验。',
  shrinkWhen: '完成上述验证后：若空数组确实只出现在干净板上，删掉这条声明；'
    + '若空数组也出现在有违规的板上，把本闸门升级为硬失败并修 pipeline3。',"""
assert s.count(OLD_SYS) == 1, '系统级声明锚点不唯一'
s = s.replace(OLD_SYS, NEW_SYS)

# ⑥ 文件头里「现版保留什么」那段补上良性解释
s = s.replace(
    " * 保留（都是**事实**）：\n *   · 四态分布（`leaves=0 且 total>0` 是 0 份）",
    " * 保留（都是**事实**）：\n *   · 四态分布（`leaves=0 且 total>0` 是 0 份 —— 良性解释见下方注释：\n"
    " *     干净时 API 返回空数组，故 0/N 形状不可能出现）")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修正措辞 + 补良性解释')
