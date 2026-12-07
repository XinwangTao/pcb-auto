/**
 * 180–480 帧：16 张 EDA 自己渲染的画布 PNG 按 frames[] 顺序出现。
 * 帧与帧之间是硬切 + 每帧内 3.5% 的缓推，没有花哨转场。
 * 图走 staticFile('replay/frames/...')（PNG 静态资源），数据仍然只从 props 来。
 */
import React from 'react';
import { staticFile } from 'remotion';
import { F } from '../lib/fonts.js';
import { C, clamp, easeOut, thousands } from '../lib/theme.js';

export const Frames = ({ index, lay, frame, box }) => {
  const [f0, f1] = index.seg('frames', 180, 480);
  const cur = index.frameAt(clamp(frame, f0, f1 - 1));
  if (!cur) return null;
  const beat = cur.beat;
  const item = cur.frame;
  const local = clamp((frame - beat.fromFrame) / Math.max(1, beat.toFrame - beat.fromFrame));
  // 确定性 Ken Burns：每张帧内 1.00 → 1.085 推近 + 最多 1.5% 的竖向平移。
  // - 推近用 easeOut 且在前 60% 帧内走完、之后定住：easeOut + 提前收尾让「每帧差」
  //   集中在前半段，后半段接近 0 —— 否则 300 帧的画布段会把全片中位帧间差顶上去，
  //   反过来抬高成片闸门 F4-cuts 里「切点必须 >= 3×中位差」的门槛；
  // - 尺寸归零那一下（8.5%）仍然落在每个节拍接缝上，保证每 19 帧有一次可见跳变（F3）；
  // - 方向由帧下标奇偶决定，不用 Math.random；
  // - 只做竖向平移：画布图横向占满面板，横向平移会在边缘露出面板底色。
  const kb = easeOut(Math.min(1, local / 0.6));
  const zoom = 1 + 0.085 * kb;
  const kbDir = item.index % 2 === 0 ? -1 : 1;
  const kbY = kbDir * 0.015 * kb;

  const headerH = lay.small * 2.9;
  const captionH = lay.small * 3.0;
  const dotsH = lay.tiny * 2.2;
  const panelH = Math.max(1, box.h - headerH - captionH - dotsH);

  const tag = '真实画布帧';

  return (
    <div style={{ position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h }}>
      {/* 标题行 */}
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', height: headerH }}>
        <div style={{ fontFamily: F.mono, fontSize: lay.small, letterSpacing: '0.2em', color: C.accent }}>
          CANVAS CAPTURE
        </div>
        <div style={{ fontFamily: F.mono, fontSize: lay.tiny, color: C.faint, letterSpacing: '0.1em' }}>
          #{String(item.index).padStart(4, '0')} · {String(item.index + 1).padStart(2, '0')} / {String(index.frames.length).padStart(2, '0')}
        </div>
      </div>

      {/* 画布帧 */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: panelH,
          border: `1px solid ${C.line}`,
          background: '#0A1122',
          overflow: 'hidden',
        }}
      >
        <img
          src={staticFile(item.path)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            transform: `translateY(${(kbY * 100).toFixed(3)}%) scale(${zoom.toFixed(4)})`,
            transformOrigin: '50% 50%',
            display: 'block',
          }}
        />
        {/* 「真实画布帧」标记：告诉观众这是 EDA 自己出的图，不是重绘 */}
        <div
          style={{
            position: 'absolute',
            right: lay.tiny * 0.7,
            top: lay.tiny * 0.7,
            fontFamily: F.sans,
            fontSize: Math.round(lay.tiny * 0.95),
            color: C.accent,
            background: 'rgba(4,6,11,0.72)',
            border: `1px solid rgba(46,211,160,0.45)`,
            padding: `${Math.round(lay.tiny * 0.25)}px ${Math.round(lay.tiny * 0.6)}px`,
            letterSpacing: '0.08em',
          }}
        >
          {tag}
        </div>
      </div>

      {/* caption：由文件名派生（EDA 的截图 tag），不是我们编的标题 */}
      <div
        style={{
          height: captionH,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontFamily: F.mono,
          fontSize: lay.small,
          letterSpacing: '0.12em',
          color: C.ink,
        }}
      >
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.caption}</span>
        <span style={{ color: C.faint, fontSize: lay.tiny }}>
          {item.width} × {item.height} · {thousands(item.bytes)} B
        </span>
      </div>

      {/* 进度点：16 帧一个不落 */}
      <div style={{ height: dotsH, display: 'flex', alignItems: 'center', gap: Math.max(3, lay.tiny * 0.3) }}>
        {index.frames.map((f) => (
          <div
            key={f.index}
            style={{
              flex: 1,
              height: 3,
              background: f.index === item.index ? C.accent : f.index < item.index ? 'rgba(46,211,160,0.4)' : 'rgba(130,170,255,0.14)',
            }}
          />
        ))}
      </div>
    </div>
  );
};
