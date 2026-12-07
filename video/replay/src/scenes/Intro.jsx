/**
 * 0–60 帧：black 底上把 idea 原文逐字打出来（真实文案，一个字不改），
 * 右下角小字是 run 名 + 生成时刻（都来自数据）。
 */
import React from 'react';
import { F } from '../lib/fonts.js';
import { C, easeOut, prog } from '../lib/theme.js';

export const Intro = ({ index, lay, frame, box }) => {
  const [f0, f1] = index.seg('intro', 0, 60);
  const text = String(index.idea.text || '');
  const typeFrom = f0 + 3;
  const typeTo = Math.max(typeFrom + 1, f1 - 10);
  const n = Math.min(text.length, Math.floor(prog(frame, typeFrom, typeTo) * text.length));
  const typed = text.slice(0, n);
  const typing = frame < typeTo;
  const cursorOn = typing || Math.floor(frame / 9) % 2 === 0;
  const chrome = easeOut(prog(frame, f0 + 8, f0 + 26));

  const runLine = `RUN / ${index.source.run || '-'} / ${index.source.runGeneratedAt || '-'}`;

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
      }}
    >
      <div
        style={{
          fontFamily: F.mono,
          fontSize: lay.small,
          letterSpacing: '0.2em',
          color: C.accent,
          opacity: 0.9 * chrome,
          marginBottom: lay.body * 0.9,
        }}
      >
        IDEA / AGENT INPUT
      </div>

      <div
        style={{
          fontFamily: F.sans,
          fontSize: lay.body + 8,
          lineHeight: 1.58,
          color: C.ink,
          letterSpacing: '0.01em',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}
      >
        {typed}
        <span
          style={{
            display: 'inline-block',
            width: Math.max(2, Math.round(lay.body * 0.11)),
            height: lay.body + 10,
            background: C.accent,
            marginLeft: 3,
            verticalAlign: 'text-bottom',
            opacity: cursorOn ? 1 : 0,
          }}
        />
      </div>

      <div
        style={{
          position: 'absolute',
          right: 0,
          bottom: 0,
          fontFamily: F.mono,
          fontSize: lay.tiny,
          letterSpacing: '0.08em',
          color: C.faint,
          opacity: chrome,
          whiteSpace: 'nowrap',
          maxWidth: box.w,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {runLine}
      </div>
    </div>
  );
};
