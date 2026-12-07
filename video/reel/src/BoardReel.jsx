/**
 * BoardReel · 12.8s 板子发布片（30fps / 384 帧 / 4 种画幅）
 *
 * 全部画面由 inputProps 传入的真实 board-reel JSON 驱动：
 * 没有占位、没有假数字、没有 Math.random / Date.now（同一 props 每帧确定）。
 *
 * 「发生什么」由 data.timeline.segments 决定（点亮/翻面/铺铜/丝印/贴片/上电）；
 * 「看哪儿」由 lib/shots.js 的 9 个 take 决定（段边界硬切）。两者解耦：
 * take 只改机位，绝不改时间轴语义。
 *
 * 相机：一个 3D 透视容器，逐帧把「板面上的目标点」平移到画面中心再旋转/缩放。
 * 这样近景可以真的推进板内某一处（跟随正在点亮的网络、收尾压主芯片），
 * 而不是把整块板缩一缩。翻面用 CSS rotateY + backface-visibility，不用 WebGL。
 */
import React, { useMemo } from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { buildBoard, pickBoard } from './lib/geom.js';
import { BoardFace, F } from './lib/layers.jsx';
import { boardBox, layoutFor, turntableBox } from './lib/layout.js';
import { Brand, BottomScrim, ChapterRule, Poster, Readout, SourceTag, fadeAround } from './lib/hud.jsx';
import { buildShots, cameraAt } from './lib/shots.js';
import { C, clamp, easeInOut, easeOut, prog } from './lib/theme.js';

const PERSPECTIVE = 2400;

/** 逐帧状态：所有「板面在发生什么」的动画都从这里取，组件本身保持纯函数。 */
const computeState = (index, frame) => {
  const seg = (id, fallbackFrom, fallbackTo) => {
    const s = index.segById.get(id);
    return s ? [Number(s.fromFrame), Number(s.toFrame)] : [fallbackFrom, fallbackTo];
  };

  const [outF, outT] = seg('outline', 0, 24);
  const [cuF, cuT] = seg('copper', 24, 42);
  const [netF, netT] = seg('nets', 42, 258);
  const [flF, flT] = seg('flip', 258, 288);
  const [poF, poT] = seg('pour', 288, 306);
  const [siF, siT] = seg('silk', 306, 324);
  const [paF, paT] = seg('parts', 324, 342);
  const [pwF, pwT] = seg('power', 342, 354);
  const [psF, psT] = seg('poster', 354, index.totalFrames);

  // ── 网络点亮进度（0..1），未开始的网络 = 0 ───────────────────────────
  const netProgress = new Map();
  let currentNet = null;
  let currentColor = C.accent;
  let currentBeat = null;
  for (const net of index.nets) {
    const beat = index.netBeats.get(net.name);
    let p;
    if (beat) {
      p = easeInOut(prog(frame, Number(beat.fromFrame), Number(beat.toFrame)));
      if (frame >= Number(beat.fromFrame) && frame < Number(beat.toFrame)) {
        currentNet = net.name;
        currentColor = net.color;
        currentBeat = beat;
      }
    } else {
      p = frame >= netF ? 1 : 0;
    }
    netProgress.set(net.name, p);
  }
  // 最后一个 beat 结束后仍显示最后一个网络（读数不闪空）
  if (!currentNet && index.nets.length) {
    for (let i = index.nets.length - 1; i >= 0; i -= 1) {
      const beat = index.netBeats.get(index.nets[i].name);
      if (beat && frame >= Number(beat.fromFrame)) {
        currentNet = index.nets[i].name;
        currentColor = index.nets[i].color;
        currentBeat = beat;
        break;
      }
    }
  }

  // 焊盘闪光：每段点亮起始的 8 帧内衰减
  let padFlash = 0;
  if (currentBeat && frame >= Number(currentBeat.fromFrame) && frame < netT) {
    padFlash = clamp(1 - (frame - Number(currentBeat.fromFrame)) / 8);
    padFlash = padFlash * padFlash * 0.9;
  }

  // ── 翻面角度：0 → 180（flip 段）→ 停 → 180 → 360（丝印段转回来）────────
  const flipMain = easeInOut(prog(frame, flF, flT)) * 180;
  const flipBack = easeInOut(prog(frame, siF, siF + 24)) * 180;
  const flip = flipMain + flipBack;

  const pourP = easeInOut(prog(frame, poF, poT));

  return {
    frame,
    outline: easeInOut(prog(frame, outF - 5, outT)),
    spark: frame < outT + 8 ? 1 - easeOut(prog(frame, outF + 12, outT + 8)) : 0,
    copperGhost: easeInOut(prog(frame, cuF, cuT)),
    netProgress,
    currentNet,
    currentColor,
    padFlash,
    flip,
    copperPour: pourP,
    sheen: prog(frame, poF, poT),
    silk: easeOut(prog(frame, siF, siT)),
    parts: prog(frame, paF, paT),
    powerGlow: easeInOut(prog(frame, pwF, pwT)),
    heroPulse: Math.sin(Math.PI * prog(frame, pwF, pwT)),
    viaLight: easeInOut(prog(frame, pwF, pwT)),
    poster: easeOut(prog(frame, psF, psF + 12)),
    netSegment: [netF, netT],
    netsDone: frame >= netT,
  };
};

/** 底：深色径向渐变 + 极细网格 + 板下光池 + 跟随当前网络的柔光 */
const Backdrop = ({ box, glow, pool }) => (
  <AbsoluteFill style={{ background: `radial-gradient(120% 85% at 50% 6%, #0C1728 0%, ${C.bg} 56%, #010308 100%)` }}>
    <AbsoluteFill
      style={{
        backgroundImage:
          'linear-gradient(to right, rgba(130,170,255,0.06) 1px, transparent 1px),' +
          'linear-gradient(to bottom, rgba(130,170,255,0.06) 1px, transparent 1px)',
        backgroundSize: '56px 56px',
        maskImage: 'radial-gradient(72% 66% at 50% 44%, #000 22%, transparent 100%)',
        WebkitMaskImage: 'radial-gradient(72% 66% at 50% 44%, #000 22%, transparent 100%)',
        opacity: 0.6,
      }}
    />
    {/* 板下光池：把板从底上「抬」起来，比阴影更像舞台 */}
    <div
      style={{
        position: 'absolute',
        left: box.x + box.w / 2 - box.w * 1.5,
        top: box.y + box.h * 0.52,
        width: box.w * 3,
        height: box.h * 0.62,
        borderRadius: '50%',
        background: `radial-gradient(closest-side, ${pool.color} 0%, transparent 72%)`,
        opacity: pool.opacity,
        filter: 'blur(48px)',
      }}
    />
    {/* 跟随当前网络颜色的柔光 */}
    <div
      style={{
        position: 'absolute',
        left: box.x + box.w / 2 - box.w * 1.7,
        top: box.y + box.h / 2 - box.h * 0.55,
        width: box.w * 3.4,
        height: box.h * 1.1,
        borderRadius: '50%',
        background: `radial-gradient(closest-side, ${glow.color} 0%, transparent 70%)`,
        opacity: glow.opacity,
        filter: 'blur(42px)',
      }}
    />
  </AbsoluteFill>
);

/** 板子投影：随 tilt 增强，给 2D 图元一点「躺在一块台面上」的存在感 */
const BoardShadow = ({ box, tiltX, flip, strength }) => {
  if (strength <= 0.001) return null;
  const off = 10 + tiltX * 1.35;
  return (
    <div
      style={{
        position: 'absolute',
        left: box.x - box.w * 0.22,
        top: box.y + off,
        width: box.w * 1.44,
        height: box.h * 1.02,
        borderRadius: '50%',
        background: 'radial-gradient(closest-side, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.42) 55%, transparent 78%)',
        filter: `blur(${34 + tiltX}px)`,
        transform: `rotate(${flip * 0.01}deg)`,
        opacity: 0.55 * strength,
      }}
    />
  );
};

/**
 * Reel3D · 收尾的「真 3D 转台」
 *
 * 这一段**不是**我们画的 SVG，而是**嘉立创 EDA 自己导出的 3D 几何**（get3DFile 拿到的
 * 逐器件 OBJ，44,307 面 / 30 种材质）在离线 three.js 里按真实板面图稿（Board.pdf p4 正面 /
 * p5 背面）渲染出来的 120 帧，3°/帧转满一圈。帧由 video/reel/3d/turntable_v5.py 产出。
 *
 * 它和前面的 2D 铜箔动画是**两个不同的东西**，所以这里做一次硬切前的小淡入（6 帧），
 * 而不是假装它们是同一个渲染器的延续。
 */
const TURNTABLE = {
  dir: 'reel/3d/turn',
  count: 120,
  fadeIn: 6,
};

const Reel3D = ({ box, frame, fromFrame, toFrame, holdLast, opacity }) => {
  if (opacity <= 0) return null;
  const span = Math.max(1, toFrame - fromFrame);
  const p = clamp((frame - fromFrame) / span, 0, 1);
  // 最后一帧之后（poster 段）停在整圈终点，不再前进
  const idx = Math.min(TURNTABLE.count - 1, Math.floor(p * TURNTABLE.count));
  const file = `${TURNTABLE.dir}/f${String(idx).padStart(4, '0')}.png`;
  return (
    <div
      style={{
        position: 'absolute',
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        opacity,
      }}
    >
      <Img
        src={staticFile(file)}
        style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
      />
    </div>
  );
};

export const BoardReel = (props) => {
  const frame = useCurrentFrame();
  const data = useMemo(() => pickBoard(props), [props]);
  const layoutId = props.layoutId || '9x16';
  const index = useMemo(() => buildBoard(data), [data]);
  const lay = layoutFor(layoutId);
  const box = boardBox(lay, index);

  const shots = useMemo(() => (index ? buildShots(index) : []), [index]);
  const state = useMemo(() => (index ? computeState(index, frame) : null), [index, frame]);
  // 海报段起点：机位从这里冻结，最后 30 帧是真正静止的收尾帧
  const posterFrom = useMemo(() => {
    if (!index) return null;
    const s = index.segById.get('poster');
    return s ? Number(s.fromFrame) : null;
  }, [index]);
  const freezeLocal = useMemo(() => {
    if (!index || !Number.isFinite(posterFrom) || frame < posterFrom) return undefined;
    const t = shots.find((sh) => frame >= sh.from && frame < sh.to) || shots[shots.length - 1];
    if (!t) return undefined;
    return clamp((posterFrom - t.from) / Math.max(1, t.to - t.from));
  }, [index, shots, frame, posterFrom]);
  const cam = useMemo(
    () => (index ? cameraAt(index, shots, frame, box, freezeLocal) : null),
    [index, shots, frame, box, freezeLocal],
  );
  // 真 3D 转台窗口：timeline.segments 里 id='turntable' 那一段；整段覆盖到片尾
  const tt = useMemo(() => {
    if (!index) return null;
    const s = index.segById.get('turntable');
    if (!s) return null;
    const from = Number(s.fromFrame);
    const to = Number(s.toFrame);
    if (frame < from - 1) return null;
    // 第 1 帧起 6 帧淡入，避免和 2D 段硬接时闪一下
    const fade = clamp((frame - from) / 6, 0, 1);
    return { from, to, opacity: fade };
  }, [index, frame]);

  if (!index || !state || !cam) {
    return (
      <AbsoluteFill style={{ background: C.bg, color: C.ink, fontFamily: F.sans, padding: 80, justifyContent: 'center' }}>
        <div style={{ fontSize: 46, fontWeight: 700 }}>No board data</div>
        <div style={{ fontSize: 24, color: C.dim, marginTop: 18 }}>
          Render with --props=&lt;path to board-reel json&gt; (inputProps.data)
        </div>
      </AbsoluteFill>
    );
  }

  // 收尾：标题占上部，机位把板子/主芯片往下压（低机位压主芯片，名字在它上面）
  const post = state.poster;
  const pShiftX = Number(lay.poster.shiftX) || 0;
  const pShiftY = Number(lay.poster.shiftY) || 0;
  const pull = 1 - (Number(lay.poster.pull) || 0) * post;
  const fx = cam.fx + pShiftX * post;
  const fy = cam.fy + pShiftY * post;
  const zoom = cam.zoom * pull;

  // 目标点落到画面中心后，再做 tilt/roll/zoom（旋转以画面中心为轴，中心点不动）
  const tx = -(fx - 0.5) * box.w * zoom;
  const ty = -(fy - 0.5) * box.h * zoom;
  const camTransform =
    `rotateX(${cam.tiltX.toFixed(3)}deg) rotateZ(${cam.roll.toFixed(3)}deg) ` +
    `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${zoom.toFixed(4)})`;

  // 文字出现窗口：只在各自的 take 里淡入淡出，切点处不跳字
  const takeFrom = shots[cam.takeIndex] ? shots[cam.takeIndex].from : 0;
  const takeTo = shots[cam.takeIndex] ? shots[cam.takeIndex].to : index.totalFrames;
  const readoutOpacity = fadeAround(frame, takeFrom, takeTo, 6, 6) * (1 - state.poster) * (tt ? 0 : 1);
  const wholeTake = cam.takeKind === 'whole' || cam.takeKind === 'follow';
  const sourceOpacity = wholeTake ? fadeAround(frame, takeFrom, takeTo, 10, 10) * (1 - state.poster) * 0.95 * (tt ? 0 : 1) : 0;

  const floorStrength = clamp(cam.tiltX / 42);

  return (
    <AbsoluteFill style={{ background: C.bg, fontFamily: F.sans, overflow: 'hidden' }}>
      <Backdrop
        box={box}
        glow={{ color: `${state.currentColor}30`, opacity: 0.42 + 0.5 * state.powerGlow }}
        pool={{ color: 'rgba(46,120,190,0.20)', opacity: 0.55 + 0.45 * state.copperPour }}
      />

      {tt ? (
        <Reel3D
          box={turntableBox(layoutId, state.poster)}
          frame={frame}
          fromFrame={tt.from}
          toFrame={tt.to}
          opacity={tt.opacity}
        />
      ) : null}
      <div
        style={{
          position: 'absolute',
          left: box.x,
          top: box.y,
          width: box.w,
          height: box.h,
          perspective: PERSPECTIVE,
          perspectiveOrigin: '50% 46%',
          // 转台段接管画面：2D 板面整体淡出，避免两套几何叠在一起
          opacity: tt ? 1 - tt.opacity : 1,
        }}
      >
        <BoardShadow box={{ x: 0, y: 0, w: box.w, h: box.h }} tiltX={cam.tiltX} flip={state.flip} strength={floorStrength} />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            transformOrigin: '50% 50%',
            transform: camTransform,
            willChange: 'transform',
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 0,
              transformStyle: 'preserve-3d',
              transform: `rotateY(${state.flip.toFixed(3)}deg)`,
            }}
          >
            <div style={{ position: 'absolute', inset: 0, backfaceVisibility: 'hidden' }}>
              <BoardFace index={index} face={0} state={state} />
            </div>
            <div style={{ position: 'absolute', inset: 0, backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}>
              <BoardFace index={index} face={1} state={state} />
            </div>
          </div>
        </div>
      </div>

      <BottomScrim lay={lay} opacity={0.55 + 0.45 * clamp(readoutOpacity + state.poster)} />
      <Brand index={index} lay={lay} opacity={fadeAround(frame, -40, posterFrom || index.totalFrames, 1, 8)} />
      <Readout index={index} state={state} lay={lay} cam={cam} opacity={readoutOpacity} />
      <SourceTag index={index} lay={lay} opacity={sourceOpacity} />
      <ChapterRule shots={shots} frame={frame} lay={lay} opacity={fadeAround(frame, 24, data ? index.segById.get('poster') ? Number(index.segById.get('poster').fromFrame) + 2 : index.totalFrames - 20 : index.totalFrames, 12, 14)} />
      <Poster index={index} state={state} lay={lay} />

      {/* 暗角：让板面与读数分离开，切点不变（不闪） */}
      <AbsoluteFill
        style={{
          pointerEvents: 'none',
          background: 'radial-gradient(120% 92% at 50% 46%, transparent 40%, rgba(1,3,8,0.62) 100%)',
        }}
      />
    </AbsoluteFill>
  );
};
