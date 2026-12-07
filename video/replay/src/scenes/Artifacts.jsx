/**
 * 480–570 帧：6 个真实交付物（名字 / 字节数 / sha256 前 8 位）。
 * 字节数与哈希都来自 build-replay.mjs 现读的文件，闸门会再对一遍磁盘现值。
 *
 * 两个镜头（版式不同）：
 *   镜 1（480–525）：标题 + 「逐条落地」列表（未落地的压暗等着，落地的亮起）；
 *   镜 2（525–570）：顶部换成**总字节大数字**（sum(artifacts[].bytes)，不是编的），列表压缩上移。
 * 为什么要在切点换版式：成片闸门的 F4-cuts 要求「声明的切点画面里真的发生了」——
 * 这段内容本身很稀（6 行小字），只靠摄影机位移的帧间差不够；换版式让切点自带大块内容变化。
 */
import React from 'react';
import { F } from '../lib/fonts.js';
import { C, clamp, easeOut, shortHash, thousands } from '../lib/theme.js';

export const Artifacts = ({ index, lay, frame, box, shot }) => {
  const [f0, f1] = index.seg('artifacts', 480, 570);
  const totalBytes = index.artifacts.reduce((a, x) => a + (Number(x.bytes) || 0), 0);
  // 第二个镜头起换成「总字节」大数字版式（切点来自分镜表，不在这里写死帧号）
  const heroOn = !!shot && shot.from > f0;

  const heroH = heroOn ? Math.min(box.h * 0.20, lay.big * 1.7) : 0;
  const headerH = lay.small * 2.9;
  const footerH = lay.small * 2.4;
  const rowsAvail = Math.max(1, box.h - headerH - footerH - heroH);
  const rowH = rowsAvail / Math.max(1, index.artifacts.length);
  // 字号上限放到 lay.mono*1.6：行高 ~120–210 px，字号太小时整段只有 6 行小字，
  // 摄影机横移带不动足够多的像素（成片闸门 F3 / F4-cuts 都会红）。
  const nameSize = Math.max(15, Math.min(lay.mono * 1.6, rowH * 0.42));
  const metaSize = Math.max(11, nameSize * 0.56);

  return (
    <div style={{ position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', height: headerH }}>
        <div>
          <div style={{ fontFamily: F.mono, fontSize: lay.small, letterSpacing: '0.2em', color: C.accent }}>
            DELIVERABLES
          </div>
          <div style={{ fontFamily: F.mono, fontSize: lay.tiny, color: C.faint, marginTop: lay.tiny * 0.5, letterSpacing: '0.08em' }}>
            {index.artifacts.length} FILES / {thousands(totalBytes)} B
          </div>
        </div>
        <div style={{ fontFamily: F.mono, fontSize: lay.tiny, color: C.faint, letterSpacing: '0.1em' }}>
          {index.artifactsLanded(frame)} / {index.artifacts.length} LANDED
        </div>
      </div>

      {/* 总字节大数字：只在第二个镜头出现（切点处大块内容变化 → 切点可见）。
          带一块 accent 描边的面板：整块面积约 15% 画幅，切开那一帧就有一次大块像素变化 */}
      {heroOn && (
        <div
          style={{
            height: heroH,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            paddingLeft: lay.small,
            paddingRight: lay.small,
            boxSizing: 'border-box',
            border: `1px solid rgba(46,211,160,0.45)`,
            background: 'rgba(46,211,160,0.10)',
          }}
        >
          <div
            style={{
              fontFamily: F.mono,
              fontSize: Math.round(lay.big * 0.95),
              lineHeight: 1.02,
              color: C.accent,
              letterSpacing: '0.01em',
              whiteSpace: 'nowrap',
            }}
          >
            {thousands(totalBytes)}
          </div>
          <div style={{ fontFamily: F.mono, fontSize: lay.tiny, color: C.faint, letterSpacing: '0.16em', marginTop: lay.tiny * 0.4 }}>
            TOTAL BYTES · {index.artifacts.length} FILES
          </div>
        </div>
      )}

      {/* 6 个交付物从第一帧就在（未落地的压暗等着）：F3 要的是**像素质量**，
          只有落地的那几条才亮起 —— 哪个先落地仍由 artifactBeats 决定，叙事顺序不变 */}
      <div style={{ position: 'relative', height: rowsAvail }}>
        {index.artifacts.map((a, i) => {
          const b = index.artifactBeats[i];
          if (!b) return null;
          const landed = frame >= b.fromFrame;
          const p = landed ? easeOut(clamp((frame - b.fromFrame) / 9)) : 0;
          return (
            <div
              key={a.name}
              style={{
                position: 'absolute',
                left: 0,
                top: i * rowH,
                width: '100%',
                height: rowH,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderBottom: `1px solid rgba(130,170,255,0.10)`,
                opacity: landed ? p : 0.58,
                transform: `translateY(${landed ? (1 - p) * Math.max(8, rowH * 0.28) : 0}px)`,
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>
                <div style={{ fontFamily: F.mono, fontSize: nameSize, color: C.ink, letterSpacing: '0.02em', whiteSpace: 'nowrap' }}>
                  {a.name}
                </div>
                <div style={{ fontFamily: F.mono, fontSize: metaSize, color: C.faint, marginTop: metaSize * 0.3, letterSpacing: '0.06em' }}>
                  SHA256 {shortHash(a.sha256)}
                </div>
              </div>
              <div style={{ fontFamily: F.mono, fontSize: nameSize * 0.9, color: C.accent, whiteSpace: 'nowrap', paddingLeft: rowH * 0.4 }}>
                {thousands(a.bytes)} B
              </div>
            </div>
          );
        })}
      </div>

      <div
        style={{
          height: footerH,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontFamily: F.mono,
          fontSize: lay.tiny,
          color: C.faint,
          letterSpacing: '0.08em',
        }}
      >
        <span>{index.source.run || ''}</span>
        <span>SHA256 · 前 8 位</span>
      </div>
    </div>
  );
};
