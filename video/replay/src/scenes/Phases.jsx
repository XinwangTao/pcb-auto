/**
 * 60–180 帧：阶段日志流。17 个阶段按**真实耗时比例**分配帧区间（比例由
 * build-replay.mjs 用最大余数法算好写进 timeline.phaseBeats，渲染层不重算），
 * 行按各自的 fromFrame 逐条亮起，当前阶段高亮，底部累计条按真实 ms 走。
 *
 * 版式按可用画框自适应：
 *   - 竖屏（box.w/box.h < 1.1）：单列 17 行；
 *   - 宽/方画幅：**两列**（9 + 8 行）。为什么不是单列：单列时行高被 17 行除到 ~41 px，
 *     字号只能到 16 px，整段文字在 1920×1080 里占比太低 —— 成片闸门的 F3（<=20 帧内
 *     要有像素位移）和 F4-cuts（切点帧间差 >= 3×中位差）都会因为「移动的墨水量不够」而红。
 *     两列把行高抬到 ~77 px、字号到 ~31 px，墨水面积约 3.6 倍。
 */
import React from 'react';
import { F } from '../lib/fonts.js';
import { C, clamp, easeOut, thousands } from '../lib/theme.js';

const Row = ({ phase, beat, lay, rowH, state, local, left, width }) => {
  const isCurrent = state === 'current';
  const isDone = state === 'done';
  const nameColor = isCurrent ? C.accent : isDone ? C.ink : C.dim;
  const nameSize = Math.max(12, Math.min(lay.mono * 1.5, rowH * 0.4));
  const numSize = Math.max(10, nameSize * 0.78);
  const appear = isDone || isCurrent ? easeOut(clamp(local)) : 0;

  return (
    <div
      style={{
        position: 'absolute',
        left,
        top: (beat ? beat.row : 0) * rowH,
        width,
        height: rowH,
        display: 'flex',
        alignItems: 'center',
        gap: rowH * 0.34,
        paddingLeft: rowH * 0.2,
        boxSizing: 'border-box',
        borderLeft: `${Math.max(2, Math.round(rowH * 0.05))}px solid ${
          isCurrent ? C.accent : 'rgba(130,170,255,0.10)'
        }`,
        background: isCurrent ? 'rgba(46,211,160,0.07)' : 'transparent',
        opacity: isDone || isCurrent ? Math.max(0.45, appear) : 0.50,
        transform: `translateY(${(1 - (isDone || isCurrent ? appear : 0)) * 6}px)`,
      }}
    >
      <div style={{ fontFamily: F.mono, fontSize: numSize, color: isCurrent ? C.accent : C.faint, width: rowH * 0.95 }}>
        {String(beat.index + 1).padStart(2, '0')}
      </div>
      <div style={{ fontFamily: F.mono, fontSize: nameSize, color: nameColor, letterSpacing: '0.02em', flex: 1, whiteSpace: 'nowrap', overflow: 'hidden' }}>
        {phase.name}
      </div>
      <div style={{ fontFamily: F.mono, fontSize: nameSize * 0.92, color: isCurrent ? C.accent : C.faint, whiteSpace: 'nowrap', paddingRight: rowH * 0.2 }}>
        {thousands(phase.durationMs)} ms
      </div>
    </div>
  );
};

export const Phases = ({ index, lay, frame, box, shot }) => {
  const [f0, f1] = index.seg('phases', 60, 180);
  const cur = index.phaseAt(clamp(frame, f0, f1 - 1));
  const phase = cur ? cur.phase : null;
  const beat = cur ? cur.beat : null;

  const headerH = lay.small * 1.9;
  const progressH = lay.small * 3.6;
  const rowsAvail = Math.max(1, box.h - headerH - progressH);
  const n = Math.max(1, index.phases.length);
  const cols = box.w / box.h >= 1.1 ? 2 : 1;
  const perCol = Math.ceil(n / cols);
  const colGap = cols > 1 ? lay.body * 1.4 : 0;
  const colW = (box.w - colGap * (cols - 1)) / cols;
  const rowH = Math.min(lay.rowH * (cols > 1 ? 1.6 : 1), rowsAvail / perCol);
  const listH = rowH * perCol;

  // 累计条：当前阶段内按真实 startMs→atMs 线性插值（值来自数据，不是编的）
  const localInPhase = beat ? clamp((frame - beat.fromFrame) / Math.max(1, beat.toFrame - beat.fromFrame)) : 0;
  const cum = phase ? phase.startMs + localInPhase * phase.durationMs : 0;
  const elapsedMs = Number(index.facts.elapsedMs) || 1;

  return (
    <div style={{ position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h }}>
      {/* 标题行 */}
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', height: headerH }}>
        <div>
          <div style={{ fontFamily: F.mono, fontSize: lay.small, letterSpacing: '0.2em', color: C.accent }}>
            PIPELINE
          </div>
          <div style={{ fontFamily: F.mono, fontSize: lay.tiny, color: C.faint, marginTop: lay.tiny * 0.5, letterSpacing: '0.08em' }}>
            {index.phases.length} PHASES / {thousands(elapsedMs)} ms WALL
          </div>
        </div>
        <div style={{ fontFamily: F.mono, fontSize: lay.small, color: C.dim, letterSpacing: '0.12em' }}>
          {phase ? `PHASE ${String(phase.index + 1).padStart(2, '0')} / ${String(index.phases.length).padStart(2, '0')}` : ''}
        </div>
      </div>

      {/* 日志流：**全部 17 行从第一帧就在**，未到的行压到 0.50 暗着等（成片闸门 F3 要的是
          像素质量；只有已经 push 进来的行才亮起/高亮 —— 出场先后仍由数据决定，叙事顺序不变）*/}
      <div style={{ position: 'relative', height: Math.min(listH, rowsAvail), overflow: 'hidden' }}>
        {index.phases.map((p, i) => {
          const b = index.phaseBeats[i];
          if (!b) return null;
          const col = cols > 1 ? Math.floor(i / perCol) : 0;
          const row = cols > 1 ? i % perCol : i;
          const state = frame >= b.toFrame ? 'done' : frame >= b.fromFrame ? 'current' : 'future';
          const local = (frame - b.fromFrame) / Math.max(1, b.toFrame - b.fromFrame);
          return (
            <Row
              key={p.name + i}
              phase={p}
              beat={{ ...b, row }}
              lay={lay}
              rowH={rowH}
              state={state}
              local={local}
              left={col * (colW + colGap)}
              width={colW}
            />
          );
        })}
      </div>

      {/* 累计时间条 */}
      <div style={{ position: 'absolute', left: 0, bottom: 0, width: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: F.mono, fontSize: lay.tiny, color: C.faint, letterSpacing: '0.06em', marginBottom: lay.tiny * 0.55 }}>
          <span>{phase ? `${thousands(phase.startMs)} → ${thousands(phase.atMs)} ms` : ''}</span>
          <span>{thousands(elapsedMs)} ms TOTAL</span>
        </div>
        <div style={{ height: 3, background: 'rgba(130,170,255,0.14)', borderRadius: 2, overflow: 'hidden' }}>
          <div style={{ width: `${clamp(cum / elapsedMs) * 100}%`, height: '100%', background: C.accent, opacity: 0.92 }} />
        </div>
      </div>
    </div>
  );
};
