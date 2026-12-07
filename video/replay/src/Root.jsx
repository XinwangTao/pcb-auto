/**
 * 三个 composition 的注册表。
 *
 * durationInFrames 只能是「运行时」的（来自 props.data.timeline.totalFrames），
 * 所以用 calculateMetadata，而不是在 <Composition> 上写死。
 *
 * 没有 delayRender / fetch / staticFile 读 JSON：数据只从 inputProps（--props 注入）来。
 */
import React from 'react';
import { Composition } from 'remotion';
import { AgentReplay } from './AgentReplay.jsx';
import { pickReplay } from './lib/data.js';

export const FORMATS = [
  { id: 'AgentReplay-9x16', width: 1080, height: 1920, layoutId: '9x16' },
  { id: 'AgentReplay-16x9', width: 1920, height: 1080, layoutId: '16x9' },
  { id: 'AgentReplay-1x1', width: 1080, height: 1080, layoutId: '1x1' },
];

export const DEFAULT_DURATION = 720;
export const DEFAULT_FPS = 30;

/** 从 props 里安全取总帧数（数据没注入时退回契约里的 720） */
const durationFrom = (props) => {
  const data = pickReplay(props);
  const n = data && data.timeline && Number(data.timeline.totalFrames);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : DEFAULT_DURATION;
};

export const RemotionRoot = () => (
  <>
    {FORMATS.map((f) => (
      <Composition
        key={f.id}
        id={f.id}
        component={AgentReplay}
        width={f.width}
        height={f.height}
        fps={DEFAULT_FPS}
        durationInFrames={DEFAULT_DURATION}
        defaultProps={{ data: null, layoutId: f.layoutId }}
        calculateMetadata={({ props }) => ({
          durationInFrames: durationFrom(props),
          fps: DEFAULT_FPS,
        })}
      />
    ))}
  </>
);
