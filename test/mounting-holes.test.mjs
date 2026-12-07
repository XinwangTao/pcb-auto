#!/usr/bin/env node
// mounting-holes 单元测试。按仓库规矩：**量具必须能失败**。
// 每一条都同时给阳性与阴性用例 —— 只测"好样本能过"不算验证。
import assert from 'node:assert/strict';
import { planHoles, checkKeepout, planWithKeepout, buildNpthDrill, mergeNpthDrill, stripStaleMountingHoles, compsFromRunDir, injectDrill, clearMountingHoles, THREADS } from '../scripts/mounting-holes.mjs';

let n = 0;
const ok = (cond, msg) => { n++; assert.ok(cond, msg); };

// ── 1. 基本规划：1180×750 mil 板 + M3 ──────────────────────────
{
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  ok(p.ok && !p.skipped, '1180×750 应能放 M3 四角孔');
  ok(p.holes.length === 4, '应有 4 个孔，实得 ' + p.holes.length);
  ok(Math.abs(p.boardMm.w - 29.972) < 0.01, '板宽换算 29.972mm，实得 ' + p.boardMm.w);
  ok(Math.abs(p.boardMm.h - 19.05) < 0.01, '板高换算 19.05mm，实得 ' + p.boardMm.h);
  // Y 必须是负的（GKO 实测 Y 范围 -h..0）
  ok(p.holes.every((h) => h.y < 0), '所有孔 Y 应为负（与 GKO 坐标系一致）');
  ok(p.holes.every((h) => h.holeMm === 3.2), 'M3 通孔 Ø3.2');
  // 四角都要在板内
  ok(p.holes.every((h) => h.x > 0 && h.x < p.boardMm.w), '孔 X 应在板内');
  ok(p.holes.every((h) => h.y > -p.boardMm.h && h.y < 0), '孔 Y 应在板内');
}

// ── 2. 板子太小 → 跳过（不是报错，是合理降级）─────────────────
{
  const p = planHoles({ widthMil: 300, heightMil: 300, thread: 'M3' });  // 7.6mm 见方
  ok(p.ok === true, '太小应仍然 ok=true（这是结论不是异常）');
  ok(p.skipped === true, '太小应标记 skipped');
  ok(p.holes.length === 0, '跳过后不应有孔');
  ok(/太小/.test(p.why), '原因里应说明太小');
}

// ── 3. 未知螺丝规格 → 明确失败 ─────────────────────────────────
{
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M99' });
  ok(p.ok === false, '未知规格应 ok=false');
  ok(/不支持/.test(p.why), '原因应说"不支持"');
}

// ── 4. 各规格通孔直径 ───────────────────────────────────────────
{
  for (const [t, want] of [['M2', 2.2], ['M2.5', 2.7], ['M3', 3.2], ['M4', 4.3]]) {
    const p = planHoles({ widthMil: 2000, heightMil: 2000, thread: t });
    ok(p.holes[0].holeMm === want, `${t} 通孔应 ${want}，实得 ${p.holes[0].holeMm}`);
  }
}

// ── 5. 禁布：元件压在孔上 → 检出（阳性）────────────────────────
{
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const h = p.holes[0];
  const conflict = checkKeepout(p.holes, [{ des: 'U1', x: h.x, y: h.y, w: 10, h: 10 }]);
  ok(conflict.length > 0, '元件正压在孔上应检出冲突');
  ok(conflict[0].hole === h.id, '冲突应指向正确的孔');
}

// ── 6. 禁布：元件远离 → 不检出（阴性对照）──────────────────────
{
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const conflict = checkKeepout(p.holes, [{ des: 'U1', x: 15, y: -9.5, w: 2, h: 2 }]);
  ok(conflict.length === 0, '中心小元件不该与四角孔冲突，实得 ' + JSON.stringify(conflict));
}

// ── 7. 禁布：元件边角擦到孔禁布区 → 也检出 ────────────────────
{
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const h = p.holes[0];
  // 元件中心离孔 keepoutR + 1mm，但半宽 2mm ⇒ 边角进入禁布区
  const c = { des: 'C1', x: h.x + h.keepoutRmm + 1, y: h.y, w: 4, h: 4 };
  const conflict = checkKeepout(p.holes, [c]);
  ok(conflict.length > 0, '边角擦到禁布区应检出（这是矩形-圆距离判定的意义）');
}

// ── 8. planWithKeepout：mode=off 时跳过 ────────────────────────
{
  const p = planWithKeepout({
    design: { boardWidthMil: 1180, boardHeightMil: 750, mountingHoles: { mode: 'off' } },
    run: null, comps: [],
  });
  ok(p.ok && p.skipped, 'mode=off 应跳过');
  ok(/off/.test(p.why), '原因应提到 off');
}

// ── 9. planWithKeepout：拿不到板框 → 失败 ──────────────────────
{
  const p = planWithKeepout({ design: {}, run: {}, comps: [] });
  ok(p.ok === false, '没板框应 ok=false');
  ok(/板框/.test(p.why), '原因应提板框');
}

// ── 10. 冲突过多 → 整板跳过（保护 fabcheck 不回归）───────────
{
  const p = planWithKeepout({
    design: { boardWidthMil: 1180, boardHeightMil: 750 },
    run: null,
    comps: [
      { des: 'U1', x: 3.5, y: -3.5, w: 10, h: 10 },
      { des: 'U2', x: 26.47, y: -3.5, w: 10, h: 10 },
      { des: 'U3', x: 3.5, y: -15.55, w: 10, h: 10 },
    ],
  });
  ok(p.ok && p.skipped, '冲突过多应整板跳过');
  ok(p.holes.length === 0, '跳过后无孔');
  ok(p.conflicts.length > 0, '应记录冲突明细');
}

// ── 11. NPTH 钻孔文件格式 ──────────────────────────────────────
{
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const txt = buildNpthDrill(p.holes);
  ok(typeof txt === 'string', '应生成文本');
  ok(txt.includes(';TYPE=NON_PLATED'), '★ 必须标 NON_PLATED（否则工厂当镀铜孔做）');
  ok(txt.startsWith(';TYPE=NON_PLATED'), 'NON_PLATED 必须在首行');
  ok(txt.includes('M48'), '缺 M48 头');
  ok(txt.includes('METRIC'), '必须是公制');
  ok(txt.includes('T01C3.20000'), 'M3 刀号应为 T01C3.20000，实得片段: ' + txt.split('\n').find((l) => l.startsWith('T01')));
  ok(txt.trim().endsWith('M30'), '缺 M30 结尾');
  ok((txt.match(/^X-?[\d.]+Y-?[\d.]+$/gm) || []).length === 4, '应有 4 个孔坐标');
  // 阴性：空孔列表应返回 null 而不是空文件
  ok(buildNpthDrill([]) === null, '空孔列表应返回 null（不生成空钻孔文件）');
}

// ── 12. ★ 合并逻辑：既有 NPTH 孔**绝不能丢** ────────────────────────
// 这是本轮修掉的真实 bug：第一版直接覆盖 Drill_NPTH_Through.DRL，
// 而 EDA 导出器本来就会写这个文件（TYPE-C 外壳定位脚 Ø0.6 等）。
// 覆盖的后果是那些孔从制造文件里消失，板子做出来连接器插不进去，
// 且 fabcheck 不报（它只查孔是否越界/重复，不查"少没少"）。
{
  // 真实样本（来自 AI_USB_C_入口板 的 EDA 导出）
  const EXISTING = [
    ';TYPE=NON_PLATED',
    ';Layer: NPTH_Through',
    ';EasyEDA Pro Client v4.1.111',
    'M48',
    'METRIC,LZ,0000.00000',
    ';Hole size 1 = 0.60000 METRIC',
    'T01C0.60000',
    '%',
    'G05',
    'G90',
    'T01',
    'X40.74607Y-8.27979',
    'X40.74607Y-2.47995',
    'M30',
  ].join('\n');

  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const r = mergeNpthDrill(EXISTING, p.holes);

  ok(r.ok, '合并应成功');
  ok(r.mode === 'merge', `应走 merge 模式，实得 ${r.mode}`);
  ok(r.keptHoles === 2, `应保留 2 个既有孔，实得 ${r.keptHoles}`);
  ok(r.addedHoles === 4, `应新增 4 个孔，实得 ${r.addedHoles}`);

  const out = r.content;
  // ★ 既有孔坐标必须一个不少
  ok(out.includes('X40.74607Y-8.27979'), '★ 既有孔 1 丢失了（这就是那个会毁板的 bug）');
  ok(out.includes('X40.74607Y-2.47995'), '★ 既有孔 2 丢失了');
  // 既有刀定义必须保留
  ok(out.includes('T01C0.60000'), '★ 既有刀具 T01C0.60000 丢失');
  // 我的 M3 孔用新刀号（T02，因为 T01 已被占用）
  ok(/T02C3\.20000/.test(out), 'M3 孔应用 T02 刀号，实得: ' + out.split('\n').filter((l) => /^T\d+C/.test(l)).join(' | '));
  // 4 个新孔坐标都在
  const newHoles = out.split('\n').filter((l) => /^X3\.50000Y/.test(l) || /^X26\.47200Y/.test(l));
  ok(newHoles.length === 4, `应有 4 个新孔坐标，实得 ${newHoles.length}`);
  // 结构完整
  ok(out.trim().endsWith('M30'), 'M30 结尾必须保留');
  ok((out.match(/^M48$/gm) || []).length === 1, 'M48 头只能有一个');
  ok((out.match(/^T01$/gm) || []).length >= 1, '当前刀切换不能丢');
  // 总孔数 = 2 既有 + 4 新增
  const allHoles = out.split('\n').filter((l) => /^X-?[\d.]+Y-?[\d.]+\s*$/.test(l));
  ok(allHoles.length === 6, `总孔数应为 6（2 既有 + 4 新），实得 ${allHoles.length}`);
}

// ── 13. 合并：既有文件为空 → 走 create ─────────────────────────────
{
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const r = mergeNpthDrill('', p.holes);
  ok(r.ok && r.mode === 'create', '空文件应走 create');
  ok(r.content.includes(';TYPE=NON_PLATED'), 'create 也要有 NON_PLATED');
}

// ── 14. 合并：同直径刀具应复用而不新建 ─────────────────────────────
{
  const EXISTING_M3 = [
    ';TYPE=NON_PLATED', 'M48', 'METRIC,LZ,0000.00000',
    'T01C3.20000', '%', 'G05', 'G90', 'T01',
    'X10.00000Y-10.00000', 'M30',
  ].join('\n');
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const r = mergeNpthDrill(EXISTING_M3, p.holes);
  ok(r.ok, '合并应成功');
  ok(r.reusedTool === true, '既有已是 Ø3.2 刀，应复用而非新建');
  ok(r.toolId === 'T01', `应复用 T01，实得 ${r.toolId}`);
  // 不应出现第二个 M3 刀定义
  ok((r.content.match(/C3\.20000/g) || []).length === 1, '不应重复定义同直径刀');
  ok(r.content.includes('X10.00000Y-10.00000'), '既有孔仍要在');
}

// ── 15. ★ 幂等：跑两次不能变成 8 个孔 ───────────────────────────────
// 真实 bug：`_apply-all` 对同一目录跑了两轮，孔数从 4 变 8（同坐标钻两次）。
// fabcheck 不为此变红，工厂可能判重孔，而且"跑两次结果不同"本身就违反幂等。
{
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });

  // 第一次：从空文件建
  const r1 = mergeNpthDrill('', p.holes);
  ok(r1.ok && r1.mode === 'create', '第一次应 create');
  ok(r1.addedHoles === 4, `第一次应加 4 孔，实得 ${r1.addedHoles}`);

  // 第二次：拿第一次的结果再注入一遍
  const r2 = mergeNpthDrill(r1.content, p.holes);
  ok(r2.ok, '第二次应成功');
  ok(r2.mode === 'noop', `第二次应 noop（幂等），实得 ${r2.mode}`);
  ok(r2.addedHoles === 0, `第二次不应再加孔，实得 ${r2.addedHoles}`);
  ok(r2.skippedExisting === 4, `应跳过 4 个已存在的孔，实得 ${r2.skippedExisting}`);
  ok(r2.content === r1.content, '★ 第二次输出必须与第一次逐字节相同（幂等）');

  // 第三次也一样
  const r3 = mergeNpthDrill(r2.content, p.holes);
  ok(r3.mode === 'noop' && r3.content === r1.content, '第三次仍幂等');
}

// ── 16. 幂等：既有不同直径孔时不能误判为重复 ────────────────────────
// 同坐标但直径不同的孔不是重复，是需要人判断的冲突 —— 不能因为坐标相同就跳过。
{
  const EXISTING_OTHER = [
    ';TYPE=NON_PLATED', 'M48', 'METRIC,LZ,0000.00000',
    'T01C0.60000', '%', 'G05', 'G90', 'T01',
    'X3.50000Y-3.50000',      // 与 M3 孔同坐标，但直径 0.6 ≠ 3.2
    'M30',
  ].join('\n');
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const r = mergeNpthDrill(EXISTING_OTHER, p.holes);
  ok(r.mode === 'merge', `不同直径同坐标应走 merge，实得 ${r.mode}`);
  ok(r.addedHoles === 4, `4 个 M3 孔都要加（既有 Ø0.6 不算重复），实得 ${r.addedHoles}`);
  ok(r.content.includes('X3.50000Y-3.50000'), '既有 Ø0.6 孔仍要在');
}

// ── 17. ★ 回归：切刀行不能超过刀定义数 ─────────────────────────────
// 真实事故：旧版注入器在"最后一个孔之后"无条件 push(toolId)，
// 反复修补后让 12 个文件积了 22 行连串 `T01`（孔还是 4 个，但文件已经不可信）。
// 这条断言钉住"切刀行数 ≤ 刀定义数"这个不变量。
{
  const cases = [
    { name: '从零建', existing: '' },
    { name: '既有 Ø0.6 + 新 M3', existing: [
      ';TYPE=NON_PLATED', 'M48', 'METRIC,LZ,0000.00000',
      'T01C0.60000', 'T02C3.20000', '%', 'G05', 'G90', 'T01',
      'X40.74607Y-8.27979', 'X40.74607Y-2.47995', 'M30',
    ].join('\n') },
    { name: '已含全部孔（noop）', existing: [
      ';TYPE=NON_PLATED', 'M48', 'METRIC,LZ,0000.00000',
      'T01C3.20000', '%', 'G05', 'G90', 'T01',
      'X3.50000Y-3.50000', 'X26.47200Y-3.50000',
      'X3.50000Y-15.55000', 'X26.47200Y-15.55000', 'M30',
    ].join('\n') },
  ];
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  for (const c of cases) {
    const r = mergeNpthDrill(c.existing, p.holes);
    const td = (r.content.match(/^T\d+C[\d.]+$/gm) || []).length;
    const tc = (r.content.match(/^T\d+$/gm) || []).length;
    ok(tc <= td + 1,
      `【${c.name}】切刀行 ${tc} 不应超过刀定义 ${td}+1 —— 超出就是切刀 bug 复发`);
  }
}

// ── 18. ★ 幂等再验证：同一文件合并两次必须收敛 ──────────────────────
// 不只看 mode=noop，还要看**逐字节相等** —— 因为早期 bug 是"内容变了但孔数没变"
// （多出切刀行），mode 判定看不出来。
{
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const r1 = mergeNpthDrill('', p.holes);
  const r2 = mergeNpthDrill(r1.content, p.holes);
  const r3 = mergeNpthDrill(r2.content, p.holes);
  ok(r2.content === r1.content, '★ 第二次合并必须逐字节等于第一次');
  ok(r3.content === r1.content, '★ 第三次合并仍必须逐字节相等（真正收敛）');
  ok(r1.content === r2.content && r2.content === r3.content, '★ 三次合并必须逐字节收敛');
  // 换行风格一致：EDA 导出是 CRLF，我们自己生成是 LF；同一文件里不能混。
  //
  // ⚠ 这条断言原来写的是
  //     !(x.includes('\r\n') && x.includes('\n') && !x.includes('\r\n'))
  //   化简一下就恒为 true（后半句是前半句的否定），三种换行风格实测都通过。
  //   永真断言比没有断言更糟：它占着「这里检查过了」的名额。
  //   现在的判据是真的：**要么全是 CRLF，要么全没有 CRLF**，
  //   即「存在 CRLF」与「存在裸 LF」不能同时成立。
  const hasCrlf = r1.content.includes('\r\n');
  const bareLf = /\n/.test(r1.content.replace(/\r\n/g, ''));
  ok(!(hasCrlf && bareLf), '换行风格不应混杂（CRLF 与裸 LF 不能同时出现）');
  // 反向对照：证明这条判据真的会红 —— 造一个混杂样本必须被它抓出来
  const mixed = 'A\r\nB\nC';
  const mixedHasCrlf = mixed.includes('\r\n');
  const mixedBareLf = /\n/.test(mixed.replace(/\r\n/g, ''));
  ok(mixedHasCrlf && mixedBareLf, '★ 判据自证：人为混杂的样本必须被判成混杂');
}

// ── 19. ★ 对账：规划变少时必须删掉旧孔 ──────────────────────────────
// 真实事故：加入禁布判定后，USB-C 板的 MH2 被正确判为冲突（落在连接器体内），
// 但注入是只增不减的 ⇒ 磁盘上那个 Ø3.2 孔还在，板子照样会在连接器下面钻洞。
// 「判定对了但文件没改」比判定错更危险，因为报表是绿的。
{
  const four = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  // 先注入 4 个孔
  const r1 = mergeNpthDrill('', four.holes);
  ok(r1.addedHoles === 4, '先注入 4 孔');

  // 现在规划只剩 3 个（模拟禁布丢掉 MH2）
  const three = four.holes.filter((h) => h.id !== 'MH2');
  // ★ 对账要传**上一轮注入记录**。这是本轮改的核心：
  //   认领判据从「直径 == 3.2」换成「我们记录过这个坐标」。
  const st = stripStaleMountingHoles(r1.content, three, four.holes);
  ok(st.removed.length === 1, `应删掉 1 个过期孔，实得 ${st.removed.length}`);
  ok(Math.abs(st.removed[0].x - 26.472) < 0.01 && Math.abs(st.removed[0].y + 3.5) < 0.01,
    `删掉的应是 MH2（26.472,-3.5），实得 (${st.removed[0].x},${st.removed[0].y})`);
  // 其余 3 个必须还在
  for (const h of three) {
    const want = `X${h.x.toFixed(5)}Y${h.y.toFixed(5)}`;
    ok(st.text.includes(want), `保留孔 ${h.id} 应仍在文件里`);
  }
}

// ── 20. ★ 对账绝不能碰 EDA 既有孔（直径不同）───────────────────────
// 既有定位孔是 Ø0.6，与安装孔 Ø3.2 直径不同 —— 必须一个字都不动。
{
  const EXISTING = [
    ';TYPE=NON_PLATED', 'M48', 'METRIC,LZ,0000.00000',
    'T01C0.60000', '%', 'G05', 'G90', 'T01',
    'X40.74607Y-8.27979', 'X40.74607Y-2.47995',
    'M30',
  ].join('\n');
  const p = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const st = stripStaleMountingHoles(EXISTING, p.holes, p.holes);
  ok(st.removed.length === 0, '不该删任何既有孔');
  ok(st.text === EXISTING, '★ 没有安装孔时对账必须逐字节不变（既有孔一个都不能碰）');
}

// ── 20b. ★★ 对账绝不能碰 EDA 自画的**同直径**孔（本轮审计抓到的真洞）──
// 旧判据按「直径 == 3.2」认领。于是 EDA 自己画了一个 Ø3.2 的 NPTH 孔
// （基准孔/定位孔/客户自己放的孔都可能），对账就把它当自己的删掉。
// 而 fabcheck 不检查「少没少孔」⇒ 板子做坏，所有闸门绿。
// 现在认领判据是「注入记录里有这个坐标」，所以别人的 Ø3.2 必须原封不动。
{
  const FOREIGN = [
    ';TYPE=NON_PLATED', 'M48', 'METRIC,LZ,0000.00000',
    'T01C3.20000', '%', 'G05', 'G90', 'T01',
    'X20.00000Y-10.00000',            // EDA 自己画的 Ø3.2，不是我们写的
    'M30',
  ].join('\n');
  const four = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  // 我们的记录里只有四角 4 个坐标，与那个 (20,-10) 无关
  const st = stripStaleMountingHoles(FOREIGN, [], four.holes);
  ok(st.removed.length === 0,
    `★ EDA 自画的 Ø3.2 孔不能被删，实得删了 ${st.removed.length} 个`);
  ok(st.text.includes('X20.00000Y-10.00000'), '★ 别人的 Ø3.2 孔必须原样保留');

  // 反向对照：如果记录里**确实有** (20,-10)，那就是我们写的，可以删
  const st2 = stripStaleMountingHoles(FOREIGN, [], [{ x: 20, y: -10, dia: 3.2 }]);
  ok(st2.removed.length === 1, '记录里有的坐标可以删（证明判据不是永远不删）');
}

// ── 20c. 没有注入记录 ⇒ 一个都不删（安全方向）──────────────────────
// 旧产物 / 首次注入没有记录文件时，不能凭直径猜。漏删只是多一个孔，
// 误删是板子做坏 —— 方向必须偏向漏删。
{
  const four = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const r1 = mergeNpthDrill('', four.holes);
  const st = stripStaleMountingHoles(r1.content, [], []);
  ok(st.removed.length === 0, '★ 没有注入记录时必须一个都不删');
  ok(st.text === r1.content, '★ 没有注入记录时逐字节不变');
}

// ── 21. 对账幂等：同一规划跑两次，第二次不应再删东西 ────────────────
{
  const four = planHoles({ widthMil: 1180, heightMil: 750, thread: 'M3' });
  const r1 = mergeNpthDrill('', four.holes);
  const three = four.holes.filter((h) => h.id !== 'MH2');
  const s1 = stripStaleMountingHoles(r1.content, three, four.holes);
  // 第二次：记录已经是 three（对账后记录随之更新），所以什么都不该删
  const s2 = stripStaleMountingHoles(s1.text, three, three);
  ok(s2.removed.length === 0, `第二次不该再删，实得 ${s2.removed.length}`);
  ok(s2.text === s1.text, '★ 对账必须幂等（第二次逐字节不变）');
}


// ═══════════════════════════════════════════════════════════════════
// 22~25. 真正写盘的那一层（injectDrill / clearMountingHoles）
//
// ── 为什么必须补这一段 ──────────────────────────────────────────────
// 审计指出：原来的 85 项单测**一次都没调用 injectDrill / clearMountingHoles**
// （import 里就没有它们）。于是下面这些真洞全部测不到：
//   · 读不出既有 NPTH 时静默覆盖 → 删掉 EDA 的 Ø0.6 定位孔
//   · 对账按直径认领 → 误删 EDA 自画的 Ø3.2
//   · --dry 在 skip 分支仍写盘
// 纯函数测得再全，也覆盖不到「把内容写进 zip」这个真正会毁板的动作。
// 这一段用 mkdtemp 造真 zip，跑真写入路径。
// ═══════════════════════════════════════════════════════════════════
import { mkdtempSync, writeFileSync as wfs, readFileSync as rfs, rmSync as rms, existsSync as ex } from 'node:fs';
import { tmpdir as tdir } from 'node:os';
import { join as jn } from 'node:path';
import { createRequire as cReq } from 'node:module';

const req2 = cReq(import.meta.url);
const cp = req2('node:child_process');

/** 造一个临时产物目录，含 Gerber.zip（可选带 EDA 既有 NPTH 内容）。 */
function mkBoardDir(npthContent) {
  const d = mkdtempSync(jn(tdir(), 'mh-io-'));
  const zip = jn(d, 'Gerber.zip');
  cp.execFileSync('python', ['-c', `
import sys, zipfile
zp, text = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(zp, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('Gerber_TopLayer.GTL', 'GTL')
    if text != '__ABSENT__':
        z.writestr('Drill_NPTH_Through.DRL', text)
print('OK')
`, zip, npthContent === undefined ? '__ABSENT__' : npthContent], { encoding: 'utf8', timeout: 60000 });
  return { dir: d, zip };
}

/** 读回 zip 里的 NPTH 文本（没有成员返回 null）。 */
function readNpth(zip) {
  const r = cp.execFileSync('python', ['-c', `
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
n = 'Drill_NPTH_Through.DRL'
sys.stdout.write(z.read(n).decode('utf-8','replace') if n in z.namelist() else '<ABSENT>')
`, zip], { encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  return r === '<ABSENT>' ? null : r;
}

/** 既有的 EDA NPTH：2 个 Ø0.6 定位孔（真实 USB-C 板里的坐标）。 */
const EDA_NPTH = [
  ';TYPE=NON_PLATED', ';Layer: NPTH_Through', 'M48', 'METRIC,LZ,0000.00000',
  ';Hole size 1 = 0.60000 METRIC', 'T01C0.60000', '%', 'G05', 'G90', 'T01',
  'X40.74607Y-8.27979', 'X40.74607Y-2.47995', 'M30', '',
].join('\n');

// ── 22. injectDrill 必须保留 EDA 既有孔 ────────────────────────────
{
  const { dir, zip } = mkBoardDir(EDA_NPTH);
  const p = planHoles({ widthMil: 1875, heightMil: 1375, thread: 'M3' });
  const r = injectDrill(zip, p.holes);
  ok(r.ok, '注入应成功: ' + (r.why || ''));
  const after = readNpth(zip);
  ok(after.includes('X40.74607Y-8.27979'), '★ EDA 既有 Ø0.6 孔必须保留（第 1 个）');
  ok(after.includes('X40.74607Y-2.47995'), '★ EDA 既有 Ø0.6 孔必须保留（第 2 个）');
  ok(after.includes('T01C0.60000'), '既有刀定义必须保留');
  for (const h of p.holes) {
    ok(after.includes(`X${h.x.toFixed(5)}Y${h.y.toFixed(5)}`), `新孔 ${h.id} 应写入`);
  }
  // zip 里不能出现重名成员
  const names = cp.execFileSync('python', ['-c', `
import sys, zipfile
z=zipfile.ZipFile(sys.argv[1]); ns=z.namelist()
print(sum(1 for n in ns if n=='Drill_NPTH_Through.DRL'))
`, zip], { encoding: 'utf8' }).trim();
  ok(names === '1', `★ zip 里 NPTH 成员必须恰好 1 个，实得 ${names}`);
  rms(dir, { recursive: true, force: true });
}

// ── 23. ★★ 读不出既有 NPTH 时必须中止，不能覆盖（审计 F1，高危）────
// 原代码 `catch { existing = '' }` ⇒ 走 mode:'create' 覆盖整个成员 ⇒
// EDA 的 Ø0.6 孔消失，而 fabcheck 前后都 exit 0。
// 这里用「成员加密码位」制造真实的读失败（z.read 抛错）。
{
  const { dir, zip } = mkBoardDir(EDA_NPTH);
  // 把 NPTH 成员的 central-directory flag 置加密位（bit 0）
  cp.execFileSync('python', ['-c', `
import sys, struct
zp = sys.argv[1]
data = bytearray(open(zp, 'rb').read())
i = data.find(b'PK\\x01\\x02')
while i != -1:
    nlen = struct.unpack_from('<H', data, i + 28)[0]
    name = data[i + 46:i + 46 + nlen].decode('utf-8', 'replace')
    if name == 'Drill_NPTH_Through.DRL':
        flag = struct.unpack_from('<H', data, i + 8)[0]
        struct.pack_into('<H', data, i + 8, flag | 0x1)   # 置加密位
        break
    i = data.find(b'PK\\x01\\x02', i + 4)
open(zp, 'wb').write(data)
print('OK')
`, zip], { encoding: 'utf8', timeout: 60000 });

  const p = planHoles({ widthMil: 1875, heightMil: 1375, thread: 'M3' });
  const r = injectDrill(zip, p.holes);
  ok(r.ok === false, `★ 读不出既有 NPTH 必须失败，实得 ok=${r.ok}（若为 true 就是覆盖毁孔）`);
  ok(/读不出|中止/.test(String(r.why || '')), `★ 失败原因应说明「读不出/中止」，实得：${r.why}`);
  rms(dir, { recursive: true, force: true });
}

// ── 24. ★ 对账只删记录过的坐标（端到端，真写盘）────────────────────
{
  const { dir, zip } = mkBoardDir(EDA_NPTH);
  const four = planHoles({ widthMil: 1875, heightMil: 1375, thread: 'M3' });
  const r1 = injectDrill(zip, four.holes);
  ok(r1.ok, '第一次注入应成功');
  ok(ex(jn(dir, '_mounting-holes.json')), '★ 注入后必须留下注入记录（下次对账靠它）');

  // 规划少一个孔：再注入 3 个，MH2 应被删掉
  const three = four.holes.filter((h) => h.id !== 'MH2');
  const r2 = injectDrill(zip, three);
  ok(r2.ok, '第二次注入应成功');
  ok((r2.staleRemoved || []).length === 1, `应对账删掉 1 个，实得 ${(r2.staleRemoved || []).length}`);
  const after = readNpth(zip);
  const mh2 = four.holes.find((h) => h.id === 'MH2');
  ok(!after.includes(`X${mh2.x.toFixed(5)}Y${mh2.y.toFixed(5)}`), '★ MH2 必须已被删掉');
  ok(after.includes('X40.74607Y-8.27979'), '★ 对账后 EDA 既有孔仍必须保留');
  rms(dir, { recursive: true, force: true });
}

// ── 25. ★ clearMountingHoles 只清自己的，不动 EDA 的 ────────────────
{
  const { dir, zip } = mkBoardDir(EDA_NPTH);
  const four = planHoles({ widthMil: 1875, heightMil: 1375, thread: 'M3' });
  injectDrill(zip, four.holes);
  const c = clearMountingHoles(zip);
  ok(c.ok, '清理应成功');
  ok(c.removed.length === 4, `应清掉 4 个，实得 ${c.removed.length}`);
  const after = readNpth(zip);
  ok(after.includes('X40.74607Y-8.27979'), '★ 清完后 EDA 既有孔必须还在');
  for (const h of four.holes) {
    ok(!after.includes(`X${h.x.toFixed(5)}Y${h.y.toFixed(5)}`), `我们的孔 ${h.id} 应已清掉`);
  }
  // 幂等：再清一次什么都不删
  const c2 = clearMountingHoles(zip);
  ok(c2.removed.length === 0, `★ 重复清理必须幂等，实得删了 ${c2.removed.length}`);
  rms(dir, { recursive: true, force: true });
}

console.log(`mounting-holes 单测：${n} 项全过`);

