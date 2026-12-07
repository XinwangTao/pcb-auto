/**
 * 四个 Composition 的注册表。
 *
 * durationInFrames 来自 props.data.timeline.totalFrames —— 这只能是「运行时」的，
 * 所以用 calculateMetadata 而不是在 <Composition> 上写死。Remotion 的
 * calculateMetadata 会在 render 前拿到 --props 注入的 props，返回的 duration
 * 会覆盖 Composition 上的声明值。
 *
 * 没有 delayRender / fetch / staticFile：
 *   数据只从 inputProps（--props 注入）来。这个仓库踩过 delayRender 在并发渲染
 *   下挂死整片的坑（见 video/src/fonts.js 顶部注释），所以这里一律不门控。
 */
import React from 'react';
import { Composition } from 'remotion';
import { BoardReel } from './BoardReel.jsx';
import { Showcase, chapters } from './Showcase.jsx';
import { Short, shortLayout } from './Short.jsx';
import { pickBoard } from './lib/geom.js';

/** 四种画幅。layoutId 与 BoardReel 的版式表一一对应。 */
export const FORMATS = [
  { id: 'PcbReel-9x16', width: 1080, height: 1920, layoutId: '9x16' },
  { id: 'PcbReel-16x9', width: 1920, height: 1080, layoutId: '16x9' },
  { id: 'PcbReel-1x1', width: 1080, height: 1080, layoutId: '1x1' },
  { id: 'PcbReel-4x5', width: 1080, height: 1350, layoutId: '4x5' },
];

export const DEFAULT_DURATION = 384;
/** 没有注入 props 时的兜底长度（只用于「没数据也能打开」；真值由 chapters() 算）。
 *  2026-11-30：9 章 = 60+90+150+504+354+390+204+510+120 = 2382 帧 / 79.4 s。
 *  它变了不报错只会渲出长度对不上的片，所以这里留一个显式常数而不是散落的字面量。 */
export const FALLBACK_SHOWCASE_FRAMES = 2382;
export const DEFAULT_FPS = 30;
/** 短视频没注入 props 时的兜底长度（真空值由 shortLayout 从 segments 算）。
 *  五段（开场 342 + EDA ~420 + 仿真 ~700 + SW ~430 + 片尾 96）≈ 1950 帧 / 65 s。 */
export const FALLBACK_SHORT_FRAMES = 1950;

/** showcase 的总帧数：章节表由数据算（缺哪一段就退回那一段的默认时长） */
const showcaseFrames = (props) => {
  const board = pickBoard(props);
  if (!board) return FALLBACK_SHOWCASE_FRAMES;
  const n = chapters(board, props.replay || null, props.assembly || null, props.modeling || null, props.sim || null).totalFrames;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : FALLBACK_SHOWCASE_FRAMES;
};

/** 短视频总帧数：由 props.segments 里每段真实帧数算（相邻段重叠 XFADE 帧） */
const shortFrames = (props) => {
  const segs = Array.isArray(props.segments) ? props.segments : [];
  if (!segs.length) return FALLBACK_SHORT_FRAMES;
  const n = shortLayout(segs).total;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : FALLBACK_SHORT_FRAMES;
};

/** 从 props 里安全取总帧数（数据没注入时退回契约里的 384） */const durationFrom = (props) => {
  const board = pickBoard(props);
  const n = board && board.timeline && Number(board.timeline.totalFrames);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : DEFAULT_DURATION;
};

export const RemotionRoot = () => (
  <>
    {FORMATS.map((f) => (
      <Composition
        key={f.id}
        id={f.id}
        component={BoardReel}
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
    <Composition
      id="PcbShort"
      component={Short}
      width={1080}
      height={1920}
      fps={DEFAULT_FPS}
      durationInFrames={FALLBACK_SHORT_FRAMES}
      defaultProps={{ board: null, segments: [] }}
      calculateMetadata={({ props }) => ({
        durationInFrames: shortFrames(props),
        fps: DEFAULT_FPS,
      })}
    />
    <Composition
      id="PcbReel-Showcase"
      component={Showcase}
      width={1080}
      height={1920}
      fps={DEFAULT_FPS}
      durationInFrames={FALLBACK_SHOWCASE_FRAMES}
      defaultProps={{ data: null, replay: null, assembly: null, modeling: null, sim: null }}
      calculateMetadata={({ props }) => ({ durationInFrames: showcaseFrames(props), fps: DEFAULT_FPS })}
    />
  </>
);
