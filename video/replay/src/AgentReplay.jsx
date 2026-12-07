/**
 * AgentReplay · 24s 确定性回放片（30fps / 720 帧 / 3 种画幅）
 *
 * 全部画面由 --props 注入的 pcb-auto.agent-replay/1 数据驱动：
 * 没有占位图、没有假数字、没有 Math.random / Date.now（同一 props 每帧确定）。
 * 画布帧用 staticFile('replay/frames/...') 取 PNG —— 只是静态资源，不读 JSON，
 * 也不调用 delayRender（这个仓库踩过并发渲染下 delayRender 挂死的坑）。
 *
 * 时间轴来自 data.timeline.segments（构建器算好），这里不硬编码镜头区间：
 *   intro → phases → frames → artifacts → outro
 */
import React, { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { buildIndex, pickReplay } from './lib/data.js';
import { F } from './lib/fonts.js';
import { layoutFor, sceneBox } from './lib/layout.js';
import { buildShotPlan, camAt, panPx, shotAt } from './lib/shotplan.js';
import { C, easeOut, pad2, pad3, prog, thousands } from './lib/theme.js';
import { Intro } from './scenes/Intro.jsx';
import { Phases } from './scenes/Phases.jsx';
import { Frames } from './scenes/Frames.jsx';
import { Artifacts } from './scenes/Artifacts.jsx';
import { Outro } from './scenes/Outro.jsx';

const FALLBACK = {
  intro: [0, 60],
  phases: [60, 180],
  frames: [180, 480],
  artifacts: [480, 570],
  outro: [570, 720],
};

/** 深色底 + 极细网格 + 暗角（照 reel 的 Backdrop 语言）。
 *  底色为什么不压到近黑：成片闸门 F2 规定「整帧均值 < 6/255 算黑帧」，
 *  而开场前几帧只有这层底（正文还在淡入），压到 #04060b 时实测均值 5.88 → 5 个黑帧。
 *  这里把最暗的两端抬到 #060A12 / #080C16，整片最暗处均值也在 7 以上。 */
const Backdrop = () => (
  <AbsoluteFill
    style={{
      background: `radial-gradient(120% 85% at 50% 10%, #0C1729 0%, #070C18 58%, #060A12 100%)`,
    }}
  >
    <AbsoluteFill
      style={{
        backgroundImage:
          'linear-gradient(to right, rgba(130,170,255,0.075) 1px, transparent 1px),' +
          'linear-gradient(to bottom, rgba(130,170,255,0.075) 1px, transparent 1px)',
        backgroundSize: '54px 54px',
        maskImage: 'radial-gradient(78% 72% at 50% 46%, #000 22%, transparent 100%)',
        WebkitMaskImage: 'radial-gradient(78% 72% at 50% 46%, #000 22%, transparent 100%)',
        opacity: 0.6,
      }}
    />
  </AbsoluteFill>
);

/** 四角 HUD：只放真实数字（帧号 / 阶段 / 耗时 / 器件数 / 连接数）。 */
const Hud = ({ index, lay, frame }) => {
  const cur = index.phaseAt(frame);
  const phase = cur ? cur.phase : null;
  const facts = index.facts || {};
  const design = index.design || {};
  const block = (vertical, horizontal) => ({
    position: 'absolute',
    top: vertical === 'top' ? lay.padTop : undefined,
    bottom: vertical === 'bottom' ? lay.padBottom : undefined,
    left: horizontal === 'left' ? lay.pad : undefined,
    right: horizontal === 'right' ? lay.pad : undefined,
    maxWidth: lay.W * 0.46,
    textAlign: horizontal === 'left' ? 'left' : 'right',
  });

  const label = (color) => ({ fontFamily: F.mono, fontSize: lay.tiny, letterSpacing: '0.18em', color: color || C.dim, opacity: 0.92 });
  const line = { fontFamily: F.mono, fontSize: lay.tiny, color: C.faint, letterSpacing: '0.08em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
  const strong = { fontFamily: F.mono, fontSize: lay.small, color: C.dim, letterSpacing: '0.06em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

  return (
    <>
      <div style={{ ...block('top', 'left') }}>
        <div style={label(C.accent)}>
          <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 4, background: C.accent, marginRight: 8, verticalAlign: 'middle' }} />
          AGENT REPLAY
        </div>
        <div style={{ ...strong, marginTop: lay.tiny * 0.6 }}>{design.name || ''}</div>
      </div>

      <div style={{ ...block('top', 'right') }}>
        <div style={label(C.dim)}>F {pad3(frame)} / {index.totalFrames}</div>
        <div style={{ ...line, marginTop: lay.tiny * 0.6 }}>{index.fps} FPS / {index.totalFrames} F</div>
      </div>

      <div style={{ ...block('bottom', 'left') }}>
        <div style={label(C.dim)}>
          PHASE {phase ? pad2(phase.index + 1) : '--'} / {pad2(index.phases.length)}
        </div>
        <div style={{ ...strong, marginTop: lay.tiny * 0.6 }}>{phase ? phase.name : ''}</div>
      </div>

      <div style={{ ...block('bottom', 'right') }}>
        <div style={label(C.dim)}>{thousands(facts.elapsedMs)} ms WALL</div>
        <div style={{ ...line, marginTop: lay.tiny * 0.6 }}>
          {facts.components} PARTS / {facts.connections} NETS
        </div>
      </div>
    </>
  );
};

/** 场景选择：区间来自数据；数据缺失时退回契约默认值。 */
const sceneAt = (frame, index) => {
  const seg = (id) => index.seg(id, FALLBACK[id][0], FALLBACK[id][1]);
  const [i0, i1] = seg('intro');
  const [p0, p1] = seg('phases');
  const [f0, f1] = seg('frames');
  const [a0, a1] = seg('artifacts');
  const [o0, o1] = seg('outro');
  if (frame >= i0 && frame < i1) return 'intro';
  if (frame >= p0 && frame < p1) return 'phases';
  if (frame >= f0 && frame < f1) return 'frames';
  if (frame >= a0 && frame < a1) return 'artifacts';
  return frame >= o0 ? 'outro' : 'intro';
};

export const AgentReplay = (props) => {
  const frame = useCurrentFrame();
  const data = useMemo(() => pickReplay(props), [props]);
  const layoutId = props.layoutId || '9x16';
  const index = useMemo(() => (data ? buildIndex(data) : null), [data]);
  const lay = layoutFor(layoutId);
  const box = sceneBox(lay);

  if (!index) {
    return (
      <AbsoluteFill style={{ background: C.bg, color: C.ink, fontFamily: F.sans, padding: 80, justifyContent: 'center' }}>
        <div style={{ fontSize: 46, fontWeight: 700 }}>No replay data</div>
        <div style={{ fontSize: 24, color: C.dim, marginTop: 18 }}>
          Render with --props=&lt;path to pcb-auto.agent-replay/1 json&gt; (inputProps.data)
        </div>
      </AbsoluteFill>
    );
  }

  const scene = sceneAt(frame, index);
  // 开场淡入：**不从 0 起**（0 不透明度 = 黑帧，F2 会红）；第 0 帧就带 46% 画面，8 帧到满。
  const sceneFade = 0.46 + 0.54 * easeOut(prog(frame, 0, 8));
  // 分镜表与摄影机轨迹：与 shots.mjs / check-film.py --shots 共用同一份（lib/shotplan.js）
  const plan = useMemo(() => buildShotPlan(index), [index]);
  const shot = shotAt(plan, frame);
  const cam = camAt(plan, frame);
  const camX = panPx(cam.u * cam.amp + cam.off, lay);

  return (
    <AbsoluteFill style={{ background: C.bg, fontFamily: F.sans, overflow: 'hidden' }}>
      {/*
        舞台 = 底纹 + 场景内容，整台按分镜表做「切完先横移一段、然后定住」的位移（无缩放，
        所以不会裁掉四角 HUD）。为什么必须有这个位移：成片闸门 F3 要求每 20 帧内至少有一帧
        「整帧平均灰度差 >= 0.006」，只靠文字逐条出现时实测阶段日志段 114 帧、交付物段 84 帧、
        收尾卡 150 帧完全不动。位移轨迹只由帧号算出（没有 Math.random / Date.now），逐帧确定。
      */}
      <AbsoluteFill
        style={{
          transform: `translate(${camX.toFixed(3)}px, 0px)`,
        }}
      >
        <Backdrop />

        <div style={{ position: 'absolute', inset: 0, opacity: sceneFade }}>
          {scene === 'intro' && <Intro index={index} lay={lay} frame={frame} box={box} shot={shot} />}
          {scene === 'phases' && <Phases index={index} lay={lay} frame={frame} box={box} shot={shot} />}
          {scene === 'frames' && <Frames index={index} lay={lay} frame={frame} box={box} shot={shot} />}
          {scene === 'artifacts' && <Artifacts index={index} lay={lay} frame={frame} box={box} shot={shot} />}
          {scene === 'outro' && <Outro index={index} lay={lay} frame={frame} box={box} shot={shot} />}
        </div>
      </AbsoluteFill>

      <Hud index={index} lay={lay} frame={frame} />

      {/* 暗角：让四角 HUD 可读 */}
      <AbsoluteFill
        style={{
          pointerEvents: 'none',
          background: 'radial-gradient(120% 92% at 50% 46%, transparent 44%, rgba(2,4,10,0.6) 100%)',
        }}
      />
    </AbsoluteFill>
  );
};
