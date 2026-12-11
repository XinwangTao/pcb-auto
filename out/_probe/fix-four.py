"""修 drc-zero-zero 的四处残留。

① 重复的 `用法:` 行（L50-51 各一条）
② L64-77 的注释块里仍是被推翻的推断（「板子没变，变的是 DRC 有没有真的跑」）——
   我只换了 `why:` 字符串，没换它上面的注释
③ 退出码文档过期（已无「1 有未声明的可疑样本」这条路径）
④ 划分不变量只查 sum，不查互斥 —— 于是「zz 放宽到 leaves===0」这种
   「集合内容重叠但总数不变」的塌陷抓不到（反向证明 A 就是这么漏的）
"""
import io

P = 'test/drc-zero-zero.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 重复的用法行
s = s.replace(
    " * 用法: node test/drc-zero-zero.mjs\n * 用法: node test/drc-zero-zero.mjs\n",
    " * 用法: node test/drc-zero-zero.mjs\n")

# ② 注释块里的旧推断
OLD_C = """// **这是系统性缺陷，与哪块板无关。** 证据：同一设计会出现两种读数 ——
//   同一块板，一次 0/0 + drcPassed=true（可下单），
//   另一次测出 2/4/10/19/125/188 个叶子（有违规）。
//   板子没变，变的是 DRC 有没有真的跑。8 个设计上有这种对照（分母 68 个设计）。
//
// 为什么本闸门不修：修点在流水线的 DRC 测量段（`scripts/pipeline3.js`），"""
NEW_C = """// ⚠ 这个比例**曾被我误读**成「这些产物 DRC 一条都没查」。该推断已被推翻：
//   · 没有一份 0/0 带 drcFalseNegative 事件，而 drcLeafCount 事件是
//     {passed:true, leaves:0, total:0, usable:true} —— verbose 树是空数组 []，
//     而 pipeline3.js L8595 明确写「空数组 = API 明确回答 0 条违规，这是真证据」。
//   · 「真的干净（leaves=0 且 total>0）0 份」有良性解释：干净时 API 返回空数组，
//     所以 0/N 这种形状根本不可能出现。这不是异常信号。
//   · 我曾用「同设计名一次 0/0、一次 351 叶子」当因果证据 —— 该证据无效：
//     实测同名设计跨日期 Gerber 差 43.2%、PnP 差 2.5 倍（设计 JSON 在演化），
//     比的是不同的板。
//
// 所以剩下的是一个**设计假设待验证**，不是一个已认定的缺陷：
//   空数组 [] 是否只出现在干净板上？需要在已知有违规的板上做 verbose check —— 需 EDA。
//
// 为什么本闸门不修：验证与修点都在流水线的 DRC 测量段（`scripts/pipeline3.js`），"""
assert s.count(OLD_C) == 1, '注释块锚点不唯一'
s = s.replace(OLD_C, NEW_C)

# ③ 退出码文档
s = s.replace(
    " * 退出码: 0 全部已声明 / 1 有未声明的可疑样本 / 2 环境问题",
    " * 退出码: 0 数字已如实呈现且与声明一致 / 1 四态划分不成立（量具坏了）/ 2 环境问题")

# ④ 划分不变量补互斥检查
OLD_P = """  // 互斥：任一目录不能出现在两个态里
  const seen = new Map();
  for (const [tag, list] of [['real', real], ['clean', clean], ['zz', zz], ['nul', nul]]) {
    for (const r of list) {
      if (seen.has(r.dir)) problems.push(`${r.dir} 同时属于 ${seen.get(r.dir)} 与 ${tag}`);
      else seen.set(r.dir, tag);
    }
  }"""
NEW_P = """  // 互斥：任一目录不能出现在两个态里。
  //
  // ⚠ 只查 sum 不够 —— 反向证明时把 zz 判据放宽到 `leaves === 0`
  //   （把「干净的 0/N」也并入空树），此时 clean 本来就是 0 份，
  //   所以 sum 仍等于总数，**sum 检查抓不到这种「集合内容重叠但总数不变」的塌陷**。
  //   必须逐个目录查它是否落在多个态里。
  const seen = new Map();
  for (const [tag, list] of [['real', real], ['clean', clean], ['zz', zz], ['nul', nul]]) {
    for (const r of list) {
      if (seen.has(r.dir)) problems.push(`${r.dir} 同时属于 ${seen.get(r.dir)} 与 ${tag}`);
      else seen.set(r.dir, tag);
    }
  }
  // 覆盖面：每一份都必须落在至少一个态里
  if (seen.size !== rows.length) {
    problems.push(`只有 ${seen.size} 份被归类，总数 ${rows.length} —— 有样本没落进任何态`);
  }"""
assert s.count(OLD_P) == 1, '不变量锚点不唯一'
s = s.replace(OLD_P, NEW_P)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修四处')
