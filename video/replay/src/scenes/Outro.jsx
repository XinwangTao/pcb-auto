/**
 * 570–720 帧：收尾卡。designName + 真实数字（全部来自 _run.json 的 facts）：
 *   36 器件 / 135 连接 / DRC 0 组 / 6 of 6 导出 / 4m22s（= elapsedMs 262244 换算）/ 17 阶段
 * 口径写在卡片里：WALL = _run.json.elapsedMs；DRC = gates.drcLeafCount / gates.drcTotalCount。
 */
import React from 'react';
import { F } from '../lib/fonts.js';
import { C, clamp, easeInOut, easeOut, thousands } from '../lib/theme.js';

const Stat = ({ value, label, lay, color }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: lay.tiny * 0.25 }}>
    <div style={{ fontFamily: F.mono, fontSize: lay.title * 0.95, color: color || C.ink, lineHeight: 1.05, letterSpacing: '0.01em' }}>
      {value}
    </div>
    <div style={{ fontFamily: F.mono, fontSize: lay.tiny, color: C.faint, letterSpacing: '0.14em' }}>
      {label}
    </div>
  </div>
);

export const Outro = ({ index, lay, frame, box }) => {
  const [f0, f1] = index.seg('outro', 570, 720);
  const facts = index.facts || {};
  const design = index.design || {};
  const reveal = (i) => easeOut(clamp((frame - (f0 + 8 + i * 7)) / 14));
  const wide = lay.W / lay.H > 1.4; // 16x9 用三列
  // 收尾卡不是死帧：整块极慢推近 2%（确定性），避免最后 3 秒逐字节不动
  const drift = easeInOut(clamp((frame - f0) / Math.max(1, f1 - f0)));

  const stats = [
    { value: String(facts.components), label: 'COMPONENTS', color: C.ink },
    { value: String(facts.connections), label: 'CONNECTIONS', color: C.ink },
    { value: `${facts.drcLeafCount}/${facts.drcTotalCount}`, label: 'DRC LEAVES', color: C.accent },
    { value: `${facts.exportsOk}/${facts.exportsTotal}`, label: 'EXPORTS', color: C.accent },
    { value: String(facts.elapsedHuman || '-'), label: 'WALL TIME', color: C.ink },
    { value: String(index.phases.length), label: 'PHASES', color: C.ink },
  ];

  const cols = wide ? 3 : 2;

  return (
    <div
      style={{
        position: 'absolute',
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        transform: `scale(${(1 + 0.02 * drift).toFixed(5)}) translateY(${(-6 * drift).toFixed(2)}px)`,
        transformOrigin: '50% 52%',
      }}
    >
      <div style={{ opacity: 0.62 + 0.38 * reveal(0), fontFamily: F.mono, fontSize: lay.small, letterSpacing: '0.2em', color: C.accent }}>
        BUILD SUMMARY
      </div>

      <div
        style={{
          opacity: 0.62 + 0.38 * reveal(1),
          marginTop: lay.body * 0.9,
          fontFamily: F.sans,
          fontSize: lay.small + 4,
          lineHeight: 1.5,
          color: C.dim,
        }}
      >
        {design.friendly || ''}
      </div>

      <div
        style={{
          opacity: 0.62 + 0.38 * reveal(2),
          marginTop: lay.tiny,
          fontFamily: F.mono,
          fontSize: Math.min(lay.title * 0.9, lay.body * 1.55),
          color: C.ink,
          letterSpacing: '0.02em',
          lineHeight: 1.2,
          wordBreak: 'break-all',
        }}
      >
        {design.name || ''}
      </div>

      <div
        style={{
          opacity: 0.62 + 0.38 * reveal(3),
          marginTop: lay.body * 1.4,
          display: 'grid',
          gridTemplateColumns: `repeat(${cols}, 1fr)`,
          columnGap: lay.body * 1.2,
          rowGap: lay.body * (wide ? 0.55 : 0.9),
        }}
      >
        {stats.map((s) => (
          <Stat key={s.label} value={s.value} label={s.label} lay={lay} color={s.color} />
        ))}
      </div>

      <div
        style={{
          opacity: 0.62 + 0.38 * reveal(4),
          marginTop: lay.body * 1.5,
          fontFamily: F.mono,
          fontSize: lay.tiny,
          color: C.faint,
          letterSpacing: '0.06em',
          lineHeight: 1.7,
        }}
      >
        <div>WALL = _run.json elapsedMs = {thousands(facts.elapsedMs)} ms</div>
        <div>DRC = gates.drcLeafCount / gates.drcTotalCount</div>
      </div>

      <div
        style={{
          opacity: 0.62 + 0.38 * reveal(5),
          marginTop: lay.body,
          fontFamily: F.sans,
          fontSize: lay.small + 2,
          color: C.accent,
          letterSpacing: '0.06em',
        }}
      >
        AI-operated EDA · 一次构建
      </div>
    </div>
  );
};
