/**
 * Short · 抖音短视频总装（9:16 / 1080×1920）
 *
 * 结构（每段之间交叉淡入淡出，不硬切）：
 *   01 open    开场 3D 转场序列（PCB 点亮 → 检视 → EDA 3D 仿真 → 外壳+PCB 三件 → 装配半透明）
 *   02 eda     AI 操控嘉立创 EDA 画 PCB 的真实画布运动画面（加速）
 *   03 sim     嵌入式仿真：只取前三个命令（开灯 / 关灯 / 开始）
 *   04 sw      AI 操控 SolidWorks 建模（去冻结帧 + 加速）
 *   05 end     数字收尾卡（真实读数）
 *
 * 为什么用 OffthreadVideo 而不是把素材再压一遍：
 * 这些段落各自的裁剪/倍速已经生成过了（见 video/reel/seg/ 与 3d/open/ 的 REPORT），
 * 总装只负责「按顺序播 + 交叉淡化 + 压片尾卡」。二次编码会掉画质。
 *
 * 时长不写死：由 props.segments 里每段真实帧数算，缺段就跳过并记账，
 * 而不是拿一个默认值假装有画面。
 */
import React, { useMemo } from 'react';
import {
  AbsoluteFill,
  Img,
  Video,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
} from 'remotion';

const W = 1080;
const H = 1920;
/** 开场帧序列总帧数（video/reel/3d/open/ 里的 PNG 数量） */
const FRAMES_MAX = 342;

/** 交叉淡化的帧数：15 帧 = 0.5s，够柔和不拖沓 */
export const XFADE = 28;

/** 片尾卡：所有数字都来自 board-reel JSON，不手写结论 */
const END = 96;

const C = {
  bg: '#06080D',
  ink: '#F4F7FF',
  dim: '#8B98B8',
  accent: '#2ED3A0',
  amber: '#FFB347',
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeOut = (p) => 1 - Math.pow(1 - clamp(p, 0, 1), 3);

const Backdrop = () => (
  <AbsoluteFill
    style={{
      backgroundColor: C.bg,
      backgroundImage:
        'radial-gradient(1100px 620px at 50% -8%, rgba(46,211,160,0.10), transparent 70%),' +
        'radial-gradient(900px 560px at 50% 108%, rgba(90,140,255,0.09), transparent 70%)',
    }}
  />
);

/** 一段视频：按本地帧淡入淡出，避免切点闪 */
const Segment = ({ file, from, dur, kind, isFirst = false, inScrim = 0, fadeIn = XFADE, fadeOut = XFADE }) => {
  const f = useCurrentFrame();
  // 本组件由 <Sequence from={...}> 承载 ⇒ useCurrentFrame() 已是**段内相对帧**，
  // 不能再减 from（减了会变负数，整段被 return null 吞掉，画面只剩黑底 —— 这是
  // "段间 100% 跳变"的真正原因，不是过渡曲线问题）。from 现在仅作兼容参数保留。
  const local = f;
  // 【淡入淡出必须是互补的】相邻两段在 XFADE 帧里重叠：前一段从 1 降到 0、后一段从 0 升到 1，
  // 两者之和恒为 1。任何一段自己"独立淡出"都会让两段同时半透明叠在一起（实测第一版
  // EDA/仿真段因此变成几乎全黑的双重曝光）。首段不要淡入（全片开头另有压黑）。
  // 【只淡入，不淡出】这是关键：如果两段都做 0→1 / 1→0，重叠区两段都半透明，
  // 叠在深色底上就等于把整段画面压暗（实测 EDA 段 mean 只有 4.8，而素材本身 25+）。
  // 正确做法：后一段淡入盖住前一段；前一段在重叠期保持不透明当底，于是
  // 过渡是「新画面渐显」，总亮度不掉。
  const a = isFirst ? 1 : interpolate(local, [0, Math.max(1, fadeIn)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const opacity = a;
  // 极轻微的推近，给静止段落一点生命
  const scale = 1 + 0.012 * (local / Math.max(1, dur));
  // 段首黑幕：新段进来的前 fadeIn 帧里，从「黑」退到「透明」。
  // 亮度断崖（仿真 mean 33 → SW mean 213）单靠 alpha 淡化仍会闪，
  // 叠一层同步退场的黑幕后，观感是「从黑里拉出来」，不是闪白。
  // 【黑幕锚点要对准"段的真实起点"】Segment 被 Sequence 包裹后 local 从 0 起，
  // 但段在总轴上是从 from 开始的；Sequence 已经把这层对齐好了，所以 local=0 就是
  // 画面切换的那一刻。黑幕在切换点达到峰值（1.0），随后 fadeIn 帧内退到 0。
  // inScrim：这一段入场需要多长的暗场（帧）。亮度跳变大的段（如暗界面→亮白 SolidWorks）
  // 用更长的暗场把断崖藏起来；普通段沿用 fadeIn。
  const scrimLen = Math.max(1, inScrim || fadeIn);
  const scrim = isFirst
    ? 0
    : interpolate(
        local,
        [0, Math.max(1, Math.round(scrimLen * 0.33)), scrimLen],
        [1.0, 0.88, 0],
        { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
      );
  return (
    <AbsoluteFill style={{ opacity }}>
      {kind === 'image-sequence' ? (
        // 帧序列：按本地帧取对应 PNG（file 是首帧路径，f0000.png）
        <Img
          src={staticFile(file.replace('f0000.png', `f${String(Math.min(FRAMES_MAX - 1, Math.max(0,
            Math.round((local / Math.max(1, dur - 1)) * (FRAMES_MAX - 1))))).padStart(4, '0')}.png`))}
          style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${scale})` }}
        />
      ) : (
        <Video
          src={staticFile(file)}
          muted
          // 【用 Sequence 把整段包住，让视频从 local=0 开始播】
          // 只写 startFrom 不够：OffthreadVideo/Video 的帧号在离线渲染里按**全局**帧推进，
          // 素材只有 300~690 帧而段落在总线上从 327/679/1352 开始 ⇒ 取到空/末帧。
          startFrom={0}
          style={{ width: '100%', height: '100%', objectFit: 'contain', transform: `scale(${scale})` }}
        />
      )}
      {scrim > 0.001 ? (
        <AbsoluteFill style={{ backgroundColor: '#000', opacity: scrim, pointerEvents: 'none' }} />
      ) : null}
    </AbsoluteFill>
  );
};

/** 片尾：真读数 */
const EndCard = ({ from, board }) => {
  const f = useCurrentFrame();
  const local = f - from;
  if (local < 0) return null;
  const p = easeOut(clamp(local / 26, 0, 1));
  const b = board || {};
  const facts = b.facts || {};
  const attr = b.attribution || {};
  const size = b.widthMm && b.heightMm ? `${b.widthMm} × ${b.heightMm} mm` : null;

  const rows = [
    size,
    b.layerCount != null ? `${b.layerCount} LAYERS` : null,
    b.netCount != null ? `${b.netCount} NETS` : null,
    b.routedNetCount != null ? `${b.routedNetCount} ROUTED` : null,
    b.componentCount != null ? `${b.componentCount} PARTS` : null,
    b.trackLengthMm != null ? `${Math.round(b.trackLengthMm)} mm TRACE` : null,
    facts.drcLeaves != null ? `${facts.drcLeaves} DRC LEAVES` : null,
    facts.elapsedSec != null ? `${facts.elapsedSec}s BUILD` : null,
  ].filter(Boolean);

  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '0 96px' }}>
      <div style={{ textAlign: 'center', opacity: p, transform: `translateY(${(1 - p) * 18}px)` }}>
        <div style={{ fontSize: 26, letterSpacing: 8, color: C.accent, fontWeight: 700 }}>
          AI OPERATED EDA
        </div>
        <div style={{ fontSize: 74, lineHeight: 1.12, color: C.ink, fontWeight: 700, marginTop: 26 }}>
          {(b.name || 'BOARD').toString().toUpperCase()}
        </div>
        <div style={{ width: 120, height: 3, background: C.accent, margin: '34px auto', opacity: 0.85 }} />
        <div style={{ fontSize: 30, lineHeight: 1.85, color: C.dim }}>
          {rows.slice(0, 4).map((r) => (
            <div key={r}>{r}</div>
          ))}
        </div>
        <div style={{ fontSize: 24, lineHeight: 1.9, color: C.dim, marginTop: 22, opacity: 0.85 }}>
          {rows.slice(4).map((r) => (
            <div key={r}>{r}</div>
          ))}
        </div>
        {attr.attributedPct === 100 ? (
          <div style={{ fontSize: 22, color: C.amber, marginTop: 26, letterSpacing: 2 }}>
            100% TRACE ATTRIBUTION
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

/**
 * 时间轴：输入 props.segments（每段 {file, dur, kind}），按顺序排，
 * 相邻段重叠 XFADE 帧做交叉淡化。段长为 0 / 缺失的直接跳过。
 */
export const Short = (props) => {
  const frame = useCurrentFrame();
  const board = props.board || null;
  const segments = Array.isArray(props.segments) ? props.segments : [];

  const layout = useMemo(() => {
    const out = [];
    let cursor = 0;
    for (const s of segments) {
      const dur = Math.max(0, Math.round(Number(s.dur) || 0));
      if (!dur || !s.file) continue;
      const from = cursor;
      out.push({ ...s, from, dur, to: from + dur });
      cursor = from + dur - XFADE; // 下一段与本段重叠
    }
    const endFrom = Math.max(0, cursor);
    return { items: out, endFrom, total: endFrom + END };
  }, [segments]);

  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <Backdrop />
      {layout.items.map((s, i) => (
        // 【必须用 Sequence】它把 useCurrentFrame() 重置为段内相对帧，
        // 视频/帧序列才会从 0 开始播。只在自己算 local 不够 —— <Video> 内部按
        // **全局**帧号取帧，素材长度不足就会取到空帧（实测 EDA/仿真段近乎全黑）。
        <Sequence key={s.file} from={s.from} durationInFrames={s.dur} name={s.file}>
          <Segment file={s.file} from={0} dur={s.dur} kind={s.kind} isFirst={i === 0}
            inScrim={s.inScrim || 0} />
        </Sequence>
      ))}
      {/* 【进入片尾的黑场要提前、要更长】SW 段是亮白电脑界面（实测 mean 214），
          片尾卡是近黑（mean 9）。一步切过去在任何淡化时长下都会像"闪断"。
          做法：从 endFrom 之前 2×XFADE 帧开始把黑场推入，片尾卡在这之后出现。 */}
      <Sequence from={layout.endFrom - XFADE * 2} durationInFrames={XFADE * 2 + END}>
        <AbsoluteFill
          style={{
            backgroundColor: C.bg,
            opacity: interpolate(
              frame,
              [layout.endFrom - XFADE * 2, layout.endFrom - 6],
              [0, 1],
              { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
            ),
          }}
        />
      </Sequence>
      <Sequence from={layout.endFrom} durationInFrames={END}>
        <EndCard from={0} board={board} />
      </Sequence>
      {/* 全片首尾压黑，避免起播/结束突兀 */}
      <AbsoluteFill
        style={{
          backgroundColor: '#000',
          opacity: interpolate(frame, [0, 10], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
          pointerEvents: 'none',
        }}
      />
      <AbsoluteFill
        style={{
          backgroundColor: '#000',
          opacity: interpolate(frame, [layout.total - 14, layout.total], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }),
          pointerEvents: 'none',
        }}
      />
    </AbsoluteFill>
  );
};

export const shortLayout = (segments) => {
  let cursor = 0;
  const items = [];
  for (const s of segments || []) {
    const dur = Math.max(0, Math.round(Number(s.dur) || 0));
    if (!dur || !s.file) continue;
    items.push({ file: s.file, from: cursor, dur });
    cursor = cursor + dur - XFADE;
  }
  return { items, endFrom: Math.max(0, cursor), total: Math.max(0, cursor) + END, XFADE, W, H };
};
