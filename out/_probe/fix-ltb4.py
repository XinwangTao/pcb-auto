"""核对注入④⑤的真实语义，不猜。

④ 「只有无盒构建」：闸门里有 `withAB.length > 0` 判据吗？
   → 实测 exit=1，说明 withAB 非空（它按分组循环，但 wb.length=0 就 continue，
     所以 withAB 为空 → 判据② FAIL → exit 1）。
   这是**正确**行为吗？「没有对照」应该是 exit 2（测不了），不是 exit 1（发现失败）。
   **闸门在这里有缺陷**：它把「没有对照」判成了「发现失败」。

⑤ 「恒定类型」数据集：我造的 constant 案例里，无盒也全是 CONST:7，
   于是两组归零率都 100%，`better` 为 false → 判据②失败 → exit 1。
   这不是「恒定类型没被点名」，是我的测试数据同时触发了判据②。

   要么改数据（让有盒更好），要么承认「恒定时两组归零率相同」是真实情况。
   **正确答案**：恒定类型若两侧相同，它确实无法区分处理组与对照组 ——
   这正是「恒定成分不参与 A/B」的理由。所以那种数据集本该 exit 1
   （因为没有任何波动成分可区分）。我的期望值错了。

结论：④ 是闸门缺陷要修；⑤ 是我的期望值错了要改。
"""
import io

# ── 修闸门：没有可比分组 ⇒ exit 2（测不了），不是 exit 1（发现失败）
P = 'test/leaf-type-breakdown.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """check('② 存在有同期对照且样本足够的（设计 × 板框）分组', measurable.length > 0,
  measurable.length
    ? `${measurable.length} 组可测`
      + (insufficient.length ? `（${insufficient.length} 组样本不足，不计入）` : '')
    : '没有一组有足够的有盒/无盒同期对照');"""
NEW = """// 没有可比分组是「测不了」（exit 2），不是「发现失败」（exit 1）。
// 上一版把它归到 check() ⇒ exit 1，那会让 CI 上分不清
// 「A/B 不成立」和「语料里没有对照样本」—— 两者处置完全相反。
if (!measurable.length) {
  console.error(`✗ 0 组有足够样本的有盒/无盒同期对照 —— 没测成，不是失败也不是通过`);
  if (insufficient.length) {
    console.error(`  （${insufficient.length} 组样本不足：${insufficient.map((g) => g.k).join(', ')}）`);
  }
  process.exit(2);
}
console.log(`  ${C.green}ok${C.reset}   ② 存在有同期对照且样本足够的（设计 × 板框）分组  `
  + `${C.dim}${measurable.length} 组可测`
  + (insufficient.length ? `（${insufficient.length} 组样本不足，不计入）` : '') + `${C.reset}`);"""
assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已修闸门：无对照 ⇒ exit 2')

# ── 修反向证明：⑤ 的期望值
P2 = 'out/_probe/prove-ltb.py'
t = io.open(P2, encoding='utf-8').read()
t = t.replace(
    "results.append(('⑤ 恒定类型 > 0 必须被点名', c, 0, '恒定为 7' in o))",
    "results.append(('⑤ 无波动类型可区分 ⇒ exit 1（我的期望值原先写错）', c, 1, '恒定为 7' in o))")
t = t.replace(
    "results.append(('④ 只有无盒构建 → exit 2', c, 2, '没有一组' in o or '0 个分组' in o))",
    "results.append(('④ 只有无盒构建 → exit 2', c, 2, '没测成' in o or '0 组' in o))")
io.open(P2, 'w', encoding='utf-8').write(t)
print('  已修反向证明的期望值')
