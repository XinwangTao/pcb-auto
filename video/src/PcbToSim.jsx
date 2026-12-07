/**
 * PcbToSim · 「AI 设计 → 审计 → 板子自己的固件在离线仿真里跑起来」闭环短片
 *
 * 这条片子的算术与纪律
 * -------------------
 * 1) **画面里一个数字都不在这里写**。全部来自 src/pts-facts.json —— 那是
 *    scripts/pts-facts.mjs 从产物（designs 下的设计 JSON、out 下的 _run 系列、
 *    designs/fixes 下的补丁文档、esp32s3-mic-sim 的 manifest/board.json）现场抽出来的，
 *    抽不到就 exit 1。改数字只能改产物，不能改这里。
 * 2) **时间轴只有一份几何**：src/../public/pts/voice/timeline.json（由 scripts/pts-tts.py
 *    按每句实测语音长度推导）。durationInFrames 也由它算，所以「改台词 → 片子自动变长」。
 * 3) 转场 8 帧交叉淡入（出品标准），段内硬切；Ken Burns 1.00→1.06 缓动 + ±18px 横移；
 *    字幕逐字高亮，窗口就是这句语音的实测起止。
 * 4) 底部收尾卡只写「还没证明的东西」：DRC 还剩几组、电池版卡在哪、没有样机。
 *    不写「可下单 / 已制造 / DRC 干净」—— 本仓从未做到过。
 */
import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  staticFile,
  useCurrentFrame,
} from 'remotion';
import beatsDoc from './pts-beats.json';
import facts from './pts-facts.json';
import timeline from '../public/pts/voice/timeline.json';
import { FONT } from './fonts.js';

const FPS = 30;
if (timeline.fps !== FPS) throw new Error(`timeline.fps=${timeline.fps} 与合成的 ${FPS} 不一致`);
const XF = timeline.xfadeFrames; // 8
const TOTAL = timeline.totalFrames;

const W = 1080;
const H = 1920;
const PAD = 44;
const PLATE_W = W - PAD * 2; // 992
const ZONE_TOP = 340;
const ZONE_H = 990; // 340..1330
const RAIL_TOP = 1350;
const SUB_TOP = 1478;
const SUB_W = PLATE_W - 60; // 932，左右各 30 内边距
const SUB_SIZE = 56;

const C = {
  bg: '#05070C',
  bg2: '#0A1220',
  ink: '#F2F6FF',
  dim: '#8C9AB8',
  faint: '#5A6884',
  accent: '#2ED3A0',
  accent2: '#5AA9FF',
  amber: '#FFB347',
  line: 'rgba(140,180,255,0.16)',
  plate: 'rgba(140,180,255,0.24)',
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (p) => {
  const t = clamp(p, 0, 1);
  return t * t * (3 - 2 * t);
};

/** 取 facts 里的点路径，取不到直接抛（宁可渲染失败，也不静默显示占位） */
const get = (path) => {
  const parts = String(path).split('.');
  let cur = facts;
  for (const p of parts) {
    if (cur == null) throw new Error(`pts-facts 里没有 ${path}`);
    cur = cur[p];
  }
  if (cur === undefined) throw new Error(`pts-facts 里没有 ${path}`);
  return cur;
};

const BEATS = beatsDoc.beats;
const TL = new Map(timeline.beats.map((b) => [b.id, b]));
if (TL.size !== BEATS.length) throw new Error(`timeline ${TL.size} 段 ≠ beats ${BEATS.length} 段`);

/** 分镜绝对帧位置（与 pts-tts.py 同一套公式的读取端：直接读 timeline，不重算） */
const beatStart = (i) => {
  const b = TL.get(BEATS[i].id);
  if (!b) throw new Error(`timeline 缺分镜 ${BEATS[i].id}`);
  return b.beatStart;
};

export const PCB_TOSIM_TOTAL_FRAMES = TOTAL;
export const PCB_TOSIM_LAYOUT = {
  beats: BEATS.length,
  frames: TOTAL,
  seconds: +(TOTAL / FPS).toFixed(3),
  xfade: XF,
  subtitle: { top: SUB_TOP, size: SUB_SIZE, width: SUB_W },
};

/** 素材真实像素尺寸（用于按比例算画框高度；缺一行就抛，不许猜比例） */
const ASSET_DIMS = {
  'pts/board/board-p0.png': [1048, 2470],
  'pts/board/board-p3.png': [1048, 2470],
  'pts/board/v5/board-p0.png': [1048, 2470],
  'pts/board/v5/board-p3.png': [1048, 2470],
  'pts/board/bom.png': [2200, 786],
  'pts/sim/01.png': [2160, 2700],
  'pts/sim/02.png': [2160, 2700],
  'pts/sim/03.png': [2160, 2700],
  'pts/sim/04.png': [2800, 1800],
  'pts/sim/05.png': [2800, 1800],
};

// ── 背景 ────────────────────────────────────────────────────────────────
const Backdrop = () => (
  <AbsoluteFill
    style={{
      backgroundColor: C.bg,
      backgroundImage:
        `radial-gradient(1200px 760px at 50% -8%, rgba(46,211,160,0.10), transparent 72%),` +
        `radial-gradient(900px 620px at 50% 112%, rgba(90,140,255,0.09), transparent 72%)`,
    }}
  >
    <AbsoluteFill
      style={{
        backgroundImage:
          'linear-gradient(to right, rgba(140,180,255,0.05) 1px, transparent 1px),' +
          'linear-gradient(to bottom, rgba(140,180,255,0.05) 1px, transparent 1px)',
        backgroundSize: '60px 60px',
        opacity: 0.6,
        maskImage: 'radial-gradient(72% 62% at 50% 42%, #000 28%, transparent 100%)',
        WebkitMaskImage: 'radial-gradient(72% 62% at 50% 42%, #000 28%, transparent 100%)',
      }}
    />
  </AbsoluteFill>
);

// ── 复用小件 ────────────────────────────────────────────────────────────
const Chip = ({ children, tone = 'accent', mono = false }) => {
  const color = tone === 'amber' ? C.amber : tone === 'dim' ? C.dim : C.accent;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '8px 18px',
        borderRadius: 999,
        border: `1.5px solid ${color}66`,
        background: `${color}18`,
        color,
        fontFamily: mono ? FONT.mono : FONT.sans,
        fontSize: 26,
        fontWeight: 700,
        letterSpacing: 1,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
};

const ChipRow = ({ items, right = false, tone }) => {
  if (!items || !items.length) return null;
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 12,
        justifyContent: right ? 'flex-end' : 'flex-start',
      }}
    >
      {items.map((t, i) => (
        <Chip key={i} tone={tone || (i === items.length - 1 && items.length > 1 ? 'accent' : 'dim')} mono>
          {t}
        </Chip>
      ))}
    </div>
  );
};

/** 段落标签 + 进度条（每段顶部） */
const Head = ({ beat, index, appear }) => (
  <div style={{ position: 'absolute', left: PAD, right: PAD, top: 112, opacity: 0.3 + 0.7 * appear }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}>
        <span style={{ fontFamily: FONT.mono, fontSize: 27, fontWeight: 700, color: C.accent, letterSpacing: 2 }}>
          PcbToSim
        </span>
        <span style={{ fontFamily: FONT.mono, fontSize: 22, color: C.faint, letterSpacing: 1 }}>{beat.act}</span>
      </div>
      <span style={{ fontFamily: FONT.mono, fontSize: 22, color: C.faint, letterSpacing: 1 }}>
        {String(index + 1).padStart(2, '0')} / {String(BEATS.length).padStart(2, '0')}
      </span>
    </div>
  </div>
);

/** 大标题（最多两行，66px） */
const Title = ({ text, appear }) => {
  if (!text) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: PAD,
        right: PAD,
        top: 172 + 16 * (1 - appear),
        fontFamily: FONT.sans,
        fontSize: 66,
        lineHeight: 1.16,
        fontWeight: 700,
        letterSpacing: 1,
        color: C.ink,
        opacity: 0.35 + 0.65 * appear,
        textShadow: '0 8px 34px rgba(0,0,0,0.55)',
      }}
    >
      {text}
    </div>
  );
};

/** 出处行：等宽、暗色、允许折行 —— 这是「可回溯」的那一行 */
const Rail = ({ lines, appear }) => {
  if (!lines || !lines.length) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: PAD,
        right: PAD,
        top: RAIL_TOP,
        fontFamily: FONT.mono,
        fontSize: 21,
        lineHeight: 1.5,
        color: C.dim,
        opacity: 0.4 + 0.6 * appear,
        wordBreak: 'break-all',
        maxHeight: 110,
        overflow: 'hidden',
      }}
    >
      {lines.map((l, i) => (
        <div key={i} style={i === 1 ? { color: C.faint, fontSize: 19 } : null}>
          {l}
        </div>
      ))}
    </div>
  );
};

/** 字幕：逐字高亮，窗口 = 这句语音的实测起止（timeline 里那对帧号） */
const estWidth = (s) => {
  let w = 0;
  for (const ch of s) {
    const o = ch.codePointAt(0);
    if (ch === ' ') w += 0.3;
    else if (o < 0x2e80) w += 0.56;
    else w += 1;
  }
  return w;
};
const Subtitle = ({ text, frame, start, end }) => {
  if (!text) return null;
  const dur = Math.max(1, end - start);
  if (frame < start - 3 || frame > end + 5) return null;
  const size = Math.min(SUB_SIZE, SUB_W / estWidth(text));
  const appear = ease(clamp((frame - (start - 3)) / 4, 0, 1));
  const p = clamp((frame - start) / dur, 0, 1);
  const chars = [...text];
  const cursor = Math.floor(p * chars.length);
  return (
    <div
      style={{
        position: 'absolute',
        left: PAD,
        width: PLATE_W,
        top: SUB_TOP,
        display: 'flex',
        justifyContent: 'center',
        opacity: appear,
        transform: `translateY(${(1 - appear) * 10}px)`,
      }}
    >
      <div
        style={{
          padding: '14px 30px',
          borderRadius: 18,
          background: 'rgba(4,7,13,0.82)',
          border: `1px solid ${C.line}`,
          fontFamily: FONT.sans,
          fontSize: size,
          fontWeight: 700,
          lineHeight: 1.22,
          letterSpacing: 1,
          whiteSpace: 'nowrap',
          textShadow: '0 3px 14px rgba(0,0,0,0.8)',
        }}
      >
        {chars.map((ch, i) => {
          const spoken = i < cursor;
          const current = i === cursor;
          return (
            <span
              key={i}
              style={{
                color: current ? C.accent : spoken ? C.ink : 'rgba(242,246,255,0.42)',
                borderBottom: current ? `4px solid ${C.accent}` : '4px solid transparent',
                paddingBottom: 2,
              }}
            >
              {ch}
            </span>
          );
        })}
      </div>
    </div>
  );
};

// ── 画面框 ──────────────────────────────────────────────────────────────
const Plate = ({ visual, localFrame, beatFrames, index }) => {
  const p = clamp(localFrame / Math.max(1, beatFrames - 1), 0, 1);
  const e = ease(p);
  const crop = visual.crop;
  // Ken Burns：1.00→1.06 缓动。有 crop 时把图先缩 8% 留边，否则 6% 推近会把
  // 截图最上面那行字裁掉（实测 "ESP32-S3 wireless mic V5 — offline" 被切）。
  const zoom = 1 + 0.06 * e;
  const margin = crop ? 1.08 : 1;
  const drift = (index % 2 === 0 ? 1 : -1) * (e - 0.5) * 36; // ±18px

  // 画框高度按**实际要显示的部分**算：有 crop 时用 crop 的比例，否则用素材本身的比例。
  // 拿素材比例去套 crop（第一版就是这么错的）会让一条 810×126 的状态条被放进 990 高的框里，
  // 上下留出大片死黑，文字还容易被裁掉。
  const aspectOf = (a) => {
    if (!a) return 1;
    const dims = ASSET_DIMS[a];
    if (!dims) throw new Error(`缺少素材尺寸登记：${a}（在 ASSET_DIMS 里补一行）`);
    return dims[0] / dims[1];
  };
  const aspect = crop ? crop[2] / crop[3] : aspectOf(visual.asset);
  const cropH = crop ? Math.round(PLATE_W / aspect) : 0;
  // 有 crop 时画框 = 裁出那一块 + 底部一条标签栏。标签**不与裁图重叠**：
  // 曾经把标签绝对定位在框底部，正好压住第二行状态（Higher 那一行），字被盖掉。
  const labelH = visual.label ? 46 : 0;
  const plateH = crop ? Math.min(ZONE_H, cropH + labelH) : Math.min(ZONE_H, Math.round(PLATE_W / aspect));
  const plateTop = ZONE_TOP + Math.round((ZONE_H - plateH) / 2);
  // 源图尺寸一律从 ASSET_DIMS 取（不读 beats 里的字段：漏填一处就会退化成 img 的原始尺寸，
  // 位置全错但渲染不报错 —— 第一版就是这么错的，crop 出来的是图上另一块内容）
  const dims = ASSET_DIMS[visual.asset];
  if (!dims) throw new Error(`缺少素材尺寸登记：${visual.asset}`);
  const container = {
    position: 'absolute',
    left: PAD,
    top: plateTop,
    width: PLATE_W,
    height: plateH,
    borderRadius: 12,
    overflow: 'hidden',
    background: '#02040A',
    boxShadow: '0 30px 80px rgba(0,0,0,0.62), 0 0 0 1px rgba(140,180,255,0.10)',
  };

  const src = staticFile(visual.asset);
  return (
    <>
      {/* 环境底：同一张图放大模糊铺满，避免竖长图两侧死黑 */}
      <div style={{ ...container, filter: 'blur(46px) saturate(1.15) brightness(0.34)', opacity: 0.55 }}>
        <Img src={src} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      </div>
      <div style={container}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            transform: `scale(${zoom}) translateX(${drift}px)`,
            transformOrigin: '50% 50%',
          }}
        >
          {crop ? (
            (() => {
              // crop=[x,y,w,h] 源图像素；按宽度铺满裁图区（底部标签栏占 labelH）
              const scale = (PLATE_W / crop[2]) / margin;
              const h = crop[3] * scale;
              return (
                <div style={{ position: 'absolute', left: 0, top: 0, width: PLATE_W, height: cropH, overflow: 'hidden' }}>
                  <div style={{ position: 'absolute', left: (PLATE_W - crop[2] * scale) / 2, top: (cropH - h) / 2, width: crop[2] * scale, height: h, overflow: 'hidden' }}>
                    <Img
                      src={src}
                      style={{
                        position: 'absolute',
                        left: -crop[0] * scale,
                        top: -crop[1] * scale,
                        width: dims[0] * scale,
                        height: dims[1] * scale,
                      }}
                    />
                  </div>
                </div>
              );
            })()
          ) : (
            <Img src={src} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          )}
        </div>
        {/* 框线与四角刻线 */}
        <div style={{ position: 'absolute', inset: 0, border: `1px solid ${C.plate}` }} />
        {[[0, 0], [1, 0], [0, 1], [1, 1]].map(([fx, fy], i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              width: 20,
              height: 20,
              [fx ? 'right' : 'left']: -1,
              [fy ? 'bottom' : 'top']: -1,
              borderTop: fy ? 'none' : `2.5px solid ${C.accent}`,
              borderBottom: fy ? `2.5px solid ${C.accent}` : 'none',
              borderLeft: fx ? 'none' : `2.5px solid ${C.accent}`,
              borderRight: fx ? `2.5px solid ${C.accent}` : 'none',
              opacity: 0.75,
            }}
          />
        ))}
        {/* 素材标签：crop 时单独占底部一条 labelH 高的栏，不覆盖裁出来的像素 */}
        {visual.label ? (
          <div
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: labelH,
              display: 'flex',
              alignItems: 'center',
              padding: '0 14px',
              background: 'rgba(2,4,10,0.88)',
              borderTop: `1px solid ${C.line}`,
              color: C.ink,
              fontFamily: FONT.mono,
              fontSize: 21,
              letterSpacing: 1,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            <span style={{ color: C.accent, flex: '0 0 auto' }}>REAL&nbsp;</span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{visual.label}</span>
          </div>
        ) : null}
      </div>
    </>
  );
};

/** 板卡页：左边真实的 Board.pdf 器件位号图，右边关键计数（两个版本共用同一套排版）
 *
 * 为什么不做成整幅大图：这块板是 1300×3700 mil（1:2.85 的竖长条），塞进 992 宽的画面
 * 只能缩到 ~420 宽，两侧全是死黑；并排数字把宽度用起来，也让「28 → 36」看得见。
 */
const BoardCard = ({ visual, appear, beatId }) => {
  const factsOf = beatId === 'make' ? facts.boardV5 : facts.boardV6;
  const rows = [
    ['器件', `${factsOf.components}`],
    ['连接', `${factsOf.connections}`],
    ['网络', `${factsOf.nets}`],
    ['板框', `${factsOf.boardMil[0]}×${factsOf.boardMil[1]} mil`],
  ];
  const dims = ASSET_DIMS[visual.asset];
  if (!dims) throw new Error(`缺少素材尺寸登记：${visual.asset}`);
  const sheetW = 380;
  // 高度上限按「图底边不能压到出处行（RAIL_TOP）上方 60px」算；380 宽的 1:2.36 竖长板图
  // 若按自然比例会有 895 高，加上标签就伸到 1350 的出处行上（实测撞过）。
  const sheetMaxH = RAIL_TOP - (ZONE_TOP + 20) - 130;
  const sheetH = Math.min(sheetMaxH, Math.round(sheetW * (dims[1] / dims[0])));
  return (
    <div style={{ position: 'absolute', left: PAD, top: ZONE_TOP + 20, width: PLATE_W, opacity: 0.2 + 0.8 * appear }}>
      <div style={{ display: 'flex', gap: 26, alignItems: 'flex-start' }}>
        {/* 左：真实板图（PDF 渲出来的位号页；高度按画框上限裁，只显示上半，不缩成看不清） */}
        <div
          style={{
            width: sheetW,
            height: sheetH,
            flex: '0 0 auto',
            borderRadius: 10,
            overflow: 'hidden',
            background: '#F7F8FA',
            border: `1px solid ${C.plate}`,
            boxShadow: '0 18px 46px rgba(0,0,0,0.55)',
          }}
        >
          <Img
            src={staticFile(visual.asset)}
            style={{ width: '100%', display: 'block', marginTop: -Math.round((sheetW * (dims[1] / dims[0]) - sheetH) / 2) }}
          />
        </div>
        {/* 右：计数 + 来源 */}
        <div style={{ flex: 1 }}>
          <div style={{ fontFamily: FONT.sans, fontSize: 34, fontWeight: 700, color: C.ink, lineHeight: 1.3 }}>
            {beatId === 'make' ? 'v5 · 一次跑通的板' : 'v6a · 修完的板'}
          </div>
          <div style={{ marginTop: 6, fontFamily: FONT.mono, fontSize: 21, color: C.faint, wordBreak: 'break-all' }}>
            {factsOf.file}
          </div>
          <div style={{ marginTop: 26 }}>
            {rows.map(([k, v], i) => (
              <div
                key={k}
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  padding: '12px 0',
                  borderBottom: i === rows.length - 1 ? 'none' : `1px dashed rgba(140,180,255,0.14)`,
                }}
              >
                <span style={{ fontFamily: FONT.sans, fontSize: 28, color: C.dim }}>{k}</span>
                <span style={{ fontFamily: FONT.mono, fontSize: 34, fontWeight: 700, color: C.accent }}>{v}</span>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 24 }}>
            <ChipRow items={facts.chips[visual.chipKey]} />
          </div>
          <div style={{ marginTop: 22, fontFamily: FONT.mono, fontSize: 19, lineHeight: 1.5, color: C.faint, wordBreak: 'break-all' }}>
            <span style={{ color: C.accent }}>REAL </span>
            {visual.label}
          </div>
        </div>
      </div>
    </div>
  );
};

// ── 各种卡片式画面 ──────────────────────────────────────────────────────
const BigMetric = ({ visual, appear, beatId }) => {
  const rows = (facts.compare && facts.compare[beatId]) || [];
  return (
    <div
      style={{
        position: 'absolute',
        left: PAD,
        top: ZONE_TOP + 30,
        width: PLATE_W,
        opacity: 0.2 + 0.8 * appear,
        transform: `translateY(${(1 - appear) * 18}px)`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 16 }}>
        <span style={{ fontFamily: FONT.sans, fontSize: 240, fontWeight: 800, color: C.accent, lineHeight: 1, letterSpacing: -4 }}>
          {get(visual.bigFrom)}
        </span>
        <span style={{ fontFamily: FONT.sans, fontSize: 88, fontWeight: 700, color: C.accent, opacity: 0.9 }}>
          {visual.bigUnit}
        </span>
      </div>
      <div style={{ marginTop: 20, fontFamily: FONT.sans, fontSize: 40, color: C.ink, fontWeight: 600, lineHeight: 1.35 }}>
        {visual.bigSub}
      </div>
      <div style={{ marginTop: 26 }}>
        <ChipRow items={facts.chips[visual.chipKey]} />
      </div>
      {rows.length ? (
        <div
          style={{
            marginTop: 44,
            borderTop: `1px solid ${C.line}`,
            paddingTop: 26,
          }}
        >
          {rows.map(([k, v], i) => (
            <div
              key={i}
              style={{
                display: 'flex',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                gap: 20,
                padding: '14px 0',
                borderBottom: i === rows.length - 1 ? 'none' : `1px dashed rgba(140,180,255,0.14)`,
              }}
            >
              <span style={{ fontFamily: FONT.sans, fontSize: 30, color: C.dim }}>{k}</span>
              <span style={{ fontFamily: FONT.mono, fontSize: 32, fontWeight: 700, color: C.ink }}>{v}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};

const BigStat = ({ visual, appear }) => (
  <div
    style={{
      position: 'absolute',
      left: PAD,
      top: ZONE_TOP + 130,
      width: PLATE_W,
      opacity: 0.2 + 0.8 * appear,
      textAlign: 'center',
    }}
  >
    <div style={{ fontFamily: FONT.sans, fontSize: 230, fontWeight: 800, color: C.ink, lineHeight: 1, letterSpacing: -2 }}>
      <span style={{ color: C.accent }}>{get(visual.numFrom)}</span>
      <span style={{ color: C.faint, fontSize: 130 }}> / </span>
      <span>{get(visual.denFrom)}</span>
    </div>
    <div style={{ marginTop: 10, fontFamily: FONT.sans, fontSize: 46, fontWeight: 600, color: C.ink }}>条摆放判据全部通过</div>
    <div style={{ marginTop: 36, display: 'flex', gap: 12, justifyContent: 'center' }}>
      <ChipRow items={facts.chips[visual.chipKey]} />
    </div>
  </div>
);

const Bars = ({ visual, appear, localFrame, beatFrames }) => {
  const [v0, v1] = visual.barsFrom.map(get);
  const max = Math.max(v0, v1) || 1;
  const p = ease(clamp((localFrame - 6) / Math.max(12, beatFrames * 0.45), 0, 1));
  const rows = [
    { value: v0, label: visual.barLabels[0], tone: C.amber, frac: v0 / max },
    { value: v1, label: visual.barLabels[1], tone: C.accent, frac: v1 / max },
  ];
  return (
    <div style={{ position: 'absolute', left: PAD, top: ZONE_TOP + 90, width: PLATE_W, opacity: 0.2 + 0.8 * appear }}>
      {rows.map((r, i) => (
        <div key={i} style={{ marginBottom: 74 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 16 }}>
            <span style={{ fontFamily: FONT.sans, fontSize: 40, fontWeight: 700, color: C.ink }}>{r.label}</span>
            <span style={{ fontFamily: FONT.sans, fontSize: 74, fontWeight: 800, color: r.tone, lineHeight: 1 }}>{r.value}</span>
          </div>
          <div style={{ height: 30, borderRadius: 15, background: 'rgba(140,180,255,0.10)', overflow: 'hidden' }}>
            <div
              style={{
                width: `${Math.max(2, r.frac * 100 * p)}%`,
                height: '100%',
                borderRadius: 15,
                background: `linear-gradient(90deg, ${r.tone}CC, ${r.tone})`,
              }}
            />
          </div>
        </div>
      ))}
      <div style={{ marginTop: 26, display: 'flex', gap: 12 }}>
        <ChipRow items={facts.chips[visual.chipKey]} />
      </div>
      <div style={{ marginTop: 22, fontFamily: FONT.mono, fontSize: 24, color: C.dim }}>
        叶子计数 {get('drc.beforeTotal')} → {get('drc.afterTotal')} · drcPassed = {String(get('drc.passed'))}
      </div>
    </div>
  );
};

const ListCard = ({ visual, appear, localFrame }) => {
  const all = get(visual.from);
  const show = all.slice(0, 8);
  return (
    <div style={{ position: 'absolute', left: PAD, top: ZONE_TOP + 30, width: PLATE_W, opacity: 0.2 + 0.8 * appear }}>
      <div style={{ fontFamily: FONT.mono, fontSize: 23, color: C.faint, marginBottom: 16 }}>
        _mergeLog · 共 {all.length} 条，前 8 条
      </div>
      {show.map((line, i) => {
        const a = ease(clamp((localFrame - i * 3) / 8, 0, 1));
        const plus = line.includes('] + ');
        const minus = line.includes('] - ');
        return (
          <div
            key={i}
            style={{
              opacity: 0.25 + 0.75 * a,
              transform: `translateX(${(1 - a) * -14}px)`,
              fontFamily: FONT.mono,
              fontSize: 26,
              lineHeight: 1.62,
              color: plus ? C.accent : minus ? C.dim : C.amber,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {line}
          </div>
        );
      })}
      <div style={{ marginTop: 26 }}>
        <ChipRow items={facts.chips[visual.chipKey]} />
      </div>
    </div>
  );
};

/** 证据条：从真实截图里裁几行原文放大贴出来（不是重画，也不是改字） */
const EvidenceTape = ({ ev, top }) => {
  const dims = ASSET_DIMS[ev.asset];
  if (!dims) throw new Error(`缺少素材尺寸登记：${ev.asset}`);
  const scale = PLATE_W / ev.crop[2];
  const h = Math.round(ev.crop[3] * scale);
  const LABEL_H = 44; // 标签单独占一条，不许压在原文上（实测压掉了第一行）
  return (
    <div
      style={{
        position: 'absolute',
        left: PAD,
        top,
        width: PLATE_W,
        height: h + LABEL_H,
        borderRadius: 10,
        overflow: 'hidden',
        background: '#02040A',
        border: `1px solid ${C.plate}`,
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          height: LABEL_H,
          display: 'flex',
          alignItems: 'center',
          padding: '0 14px',
          background: 'rgba(6,10,18,0.96)',
          borderBottom: `1px solid ${C.line}`,
          fontFamily: FONT.mono,
          fontSize: 19,
          color: C.dim,
          letterSpacing: 1,
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ color: C.accent, flex: '0 0 auto' }}>REAL&nbsp;</span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.label}</span>
      </div>
      <div style={{ position: 'absolute', left: 0, top: LABEL_H, width: PLATE_W, height: h, overflow: 'hidden' }}>
        <Img
          src={staticFile(ev.asset)}
          style={{
            position: 'absolute',
            left: -ev.crop[0] * scale,
            top: -ev.crop[1] * scale,
            width: dims[0] * scale,
            height: dims[1] * scale,
          }}
        />
      </div>
    </div>
  );
};

const Wiring = ({ visual, appear }) => {
  const node = (title, sub, pin, tone) => (    <div
      style={{
        flex: 1,
        padding: '26px 22px',
        borderRadius: 14,
        background: 'rgba(8,14,26,0.9)',
        border: `1.5px solid ${tone}55`,
      }}
    >
      <div style={{ fontFamily: FONT.sans, fontSize: 30, fontWeight: 700, color: C.ink, lineHeight: 1.3 }}>{title}</div>
      <div style={{ marginTop: 10, fontFamily: FONT.mono, fontSize: 21, color: C.dim }}>{sub}</div>
      <div style={{ marginTop: 18, fontFamily: FONT.mono, fontSize: 40, fontWeight: 700, color: tone }}>{pin}</div>
    </div>
  );
  return (
    <div style={{ position: 'absolute', left: PAD, top: ZONE_TOP + 70, width: PLATE_W, opacity: 0.2 + 0.8 * appear }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
        {node(`麦克风 ${facts.sim.micPart.split(' ')[0]}`, facts.sim.micPart.split(' ').slice(1).join(' '), `GPIO${facts.sim.micPin}`, C.accent)}
        <div style={{ fontFamily: FONT.mono, fontSize: 34, color: C.faint }}>→</div>
        <div
          style={{
            width: 244,
            flex: '0 0 auto',
            padding: '24px 12px',
            borderRadius: 14,
            background: 'rgba(46,211,160,0.10)',
            border: `1.5px solid ${C.accent}66`,
            textAlign: 'center',
          }}
        >
          <div style={{ fontFamily: FONT.sans, fontSize: 28, fontWeight: 800, color: C.accent }}>板子的固件</div>
          <div style={{ marginTop: 8, fontFamily: FONT.mono, fontSize: 19, color: C.dim, whiteSpace: 'nowrap' }}>
            {facts.sim.firmware.file.split('/').pop()} · {(facts.sim.firmware.bytes / 1024).toFixed(0)} KB
          </div>
        </div>
        <div style={{ fontFamily: FONT.mono, fontSize: 34, color: C.faint }}>←</div>
        {node(`功放 ${facts.sim.ampPart.split(' ')[0]}`, facts.sim.ampPart.split(' ').slice(1).join(' '), `GPIO${facts.sim.ampPin}`, C.accent2)}
      </div>
      <div style={{ marginTop: 30, fontFamily: FONT.mono, fontSize: 22, color: C.dim, lineHeight: 1.7, wordBreak: 'break-all' }}>
        {facts.sim.uartLine}
        <br />
        <span style={{ color: C.faint }}>↑ 固件启动时自己打出来的那行（截图 UART 里可核对）</span>
      </div>
      <div style={{ marginTop: 22 }}>
        <ChipRow items={facts.chips[visual.chipKey]} />
      </div>
      {visual.evidence ? <EvidenceTape ev={visual.evidence} top={560} /> : null}
    </div>
  );
};

const Loop = ({ appear, localFrame }) => {
  // 四个节点的副标题全部从 facts 取，不手打数字
  const steps = [
    { n: '01', t: 'AI 设计', s: `${facts.boardV5.components} → ${facts.boardV6.components} 器件` },
    { n: '02', t: '独立审计', s: `${facts.audits.domains.length} 个域 · ${facts.audits.merged} 合入` },
    { n: '03', t: '板子自己的固件', s: facts.sim.firmware.file.split('/').pop() },
    { n: '04', t: '离线仿真', s: facts.sim.source.replace('http://', '') },
  ];
  return (
    <div style={{ position: 'absolute', left: PAD, top: ZONE_TOP + 60, width: PLATE_W, opacity: 0.2 + 0.8 * appear }}>
      {steps.map((s, i) => {
        const a = ease(clamp((localFrame - i * 5) / 10, 0, 1));
        return (
          <div
            key={s.n}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 22,
              padding: '24px 26px',
              marginBottom: 16,
              borderRadius: 12,
              background: 'rgba(8,14,26,0.88)',
              border: `1.5px solid ${C.line}`,
              opacity: 0.25 + 0.75 * a,
              transform: `translateX(${(1 - a) * -18}px)`,
            }}
          >
            <span style={{ fontFamily: FONT.mono, fontSize: 30, fontWeight: 700, color: C.accent }}>{s.n}</span>
            <span style={{ fontFamily: FONT.sans, fontSize: 42, fontWeight: 700, color: C.ink }}>{s.t}</span>
            <span style={{ marginLeft: 'auto', fontFamily: FONT.mono, fontSize: 24, color: C.dim }}>{s.s}</span>
          </div>
        );
      })}
      <div
        style={{
          marginTop: 18,
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          fontFamily: FONT.sans,
          fontSize: 34,
          fontWeight: 700,
          color: C.accent,
          opacity: ease(clamp((localFrame - 22) / 12, 0, 1)),
        }}
      >
        <span style={{ fontFamily: FONT.mono, fontSize: 26, letterSpacing: 2 }}>LOOP</span>
        <span>仿真跑的是这块板的固件，所以环是闭的</span>
      </div>
    </div>
  );
};

const Gaps = ({ appear }) => {
  // 这一屏是「还差什么」，所以每一行都必须是**未完成**的事；DRC 那一行在 2026-11-27 21:0x
  // 之后不再是缺陷，但也不能就此消失 —— 它变成「零违规 ≠ 打过样」这层意思。
  const rows = [
    { k: 'DRC', v: `违规组 ${facts.honest.drcRemaining}，${facts.honest.orderable ? 'fabcheck 可下单' : '尚不可下单'}`, tone: facts.honest.orderable ? C.accent : C.amber },
    { k: '打样', v: '没有下单、没有制造、没有样机实测', tone: C.amber },
    { k: '电池版', v: `阻塞：${facts.honest.batteryBlocked}`, tone: C.amber },
  ];
  return (
    <div style={{ position: 'absolute', left: PAD, top: ZONE_TOP + 90, width: PLATE_W, opacity: 0.2 + 0.8 * appear }}>
      {rows.map((r, i) => (
        <div
          key={r.k}
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 20,
            padding: '22px 24px',
            marginBottom: 18,
            borderRadius: 12,
            background: 'rgba(255,179,71,0.06)',
            border: `1.5px solid rgba(255,179,71,0.34)`,
          }}
        >
          <span style={{ fontFamily: FONT.sans, fontSize: 34, fontWeight: 800, color: r.tone, width: 130, flex: '0 0 auto' }}>{r.k}</span>
          <span style={{ fontFamily: FONT.sans, fontSize: 34, fontWeight: 600, color: C.ink, lineHeight: 1.4 }}>{r.v}</span>
        </div>
      ))}
      <div style={{ marginTop: 24, fontFamily: FONT.mono, fontSize: 25, color: C.dim }}>
        未制造 · 未下单 · 未上硅
      </div>
    </div>
  );
};

const EndCard = ({ appear }) => (
  <div
    style={{
      position: 'absolute',
      left: PAD,
      top: ZONE_TOP + 120,
      width: PLATE_W,
      opacity: 0.2 + 0.8 * appear,
      textAlign: 'center',
    }}
  >
    <div style={{ fontFamily: FONT.mono, fontSize: 34, color: C.accent, letterSpacing: 6 }}>PcbToSim</div>
    <div style={{ marginTop: 30, fontFamily: FONT.sans, fontSize: 74, fontWeight: 800, color: C.ink, lineHeight: 1.25 }}>
      没有一块板子
      <br />
      被制造，也没有实测
    </div>
    <div style={{ marginTop: 44, display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap' }}>
      <Chip tone="amber">未制造</Chip>
      <Chip tone="amber">未下单</Chip>
      <Chip tone="amber">未上硅</Chip>
    </div>
    <div style={{ marginTop: 40, fontFamily: FONT.mono, fontSize: 22, color: C.faint, lineHeight: 1.7 }}>
      AI 画板 → {facts.audits.domains.length} 个独立审计 → 补丁合入 → 板子自己的固件在离线仿真里跑起来
      <br />
      数字全部来自产物，出处逐条列在画面里
    </div>
  </div>
);

const Hook = ({ visual, appear }) => {
  const hz = facts.sim.reports[facts.sim.reports.length - 1].hz;
  // 真实截图的放大条：crop 是源图像素，按画框宽度铺满，够看清那两行状态
  const crop = visual.crop;
  const dims = ASSET_DIMS[visual.asset];
  if (!dims) throw new Error(`缺少素材尺寸登记：${visual.asset}`);
  const scale = PLATE_W / crop[2];
  const h = Math.round(crop[3] * scale);
  return (
    <>
      <div style={{ position: 'absolute', left: PAD, top: 176, width: PLATE_W, opacity: 0.2 + 0.8 * appear }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 18 }}>
          <span style={{ fontFamily: FONT.sans, fontSize: 236, fontWeight: 800, color: C.accent, lineHeight: 1, letterSpacing: -6 }}>{hz}</span>
          <span style={{ fontFamily: FONT.sans, fontSize: 82, fontWeight: 700, color: C.accent }}>Hz</span>
        </div>
        <div style={{ marginTop: 6, fontFamily: FONT.sans, fontSize: 46, fontWeight: 700, color: C.ink, lineHeight: 1.36 }}>
          这块板自己的固件，
          <br />
          在离线仿真里解出来的
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          left: PAD,
          top: 700,
          width: PLATE_W,
          height: h + 96,
          borderRadius: 12,
          overflow: 'hidden',
          background: '#02040A',
          border: `1px solid ${C.plate}`,
          boxShadow: '0 30px 80px rgba(0,0,0,0.62)',
          opacity: 0.3 + 0.7 * appear,
        }}
      >
        <div style={{ position: 'absolute', left: 0, top: 48, width: PLATE_W, height: h, overflow: 'hidden' }}>
          <Img
            src={staticFile(visual.asset)}
            style={{
              position: 'absolute',
              left: -crop[0] * scale,
              top: -crop[1] * scale,
              width: dims[0] * scale,
              height: dims[1] * scale,
            }}
          />
        </div>
        <div
          style={{
            position: 'absolute',
            left: 14,
            top: 10,
            fontFamily: FONT.mono,
            fontSize: 20,
            color: C.dim,
            letterSpacing: 1,
          }}
        >
          <span style={{ color: C.accent }}>REAL </span>
          {facts.sim.source.replace('http://', '')} · 截图原文，未经改字
        </div>
      </div>
      <div style={{ position: 'absolute', left: PAD, top: 700 + h + 96 + 26, width: PLATE_W, opacity: 0.2 + 0.8 * appear }}>
        <ChipRow items={facts.chips.hook} right />
      </div>
      {/* 钩子的下半屏不放空：直接给出闭环的四个节点，把「这是闭环片」说清楚 */}
      <div
        style={{
          position: 'absolute',
          left: PAD,
          width: PLATE_W,
          top: 1380,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          opacity: 0.25 + 0.75 * ease(clamp((appear - 0.4) / 0.6, 0, 1)),
        }}
      >
        {['01 设计', '02 审计', '03 固件', '04 仿真'].map((s, i) => (
          <React.Fragment key={s}>
            {i > 0 ? <span style={{ fontFamily: FONT.mono, fontSize: 22, color: C.faint }}>→</span> : null}
            <span style={{ fontFamily: FONT.mono, fontSize: 24, color: i === 3 ? C.accent : C.dim, letterSpacing: 1 }}>{s}</span>
          </React.Fragment>
        ))}
      </div>
    </>
  );
};

// ── 单个分镜 ────────────────────────────────────────────────────────────
const Beat = ({ beat, index }) => {
  const frame = useCurrentFrame();
  const tl = TL.get(beat.id);
  const appear = ease(clamp(frame / 8, 0, 1));
  const v = beat.visual || {};
  const rail = beat.railKey ? facts.rail[beat.railKey] || null : null;

  const body = () => {
    switch (v.kind) {
      case 'hook':
        return <Hook visual={v} appear={appear} />;
      case 'plate':
        return <Plate visual={v} localFrame={frame} beatFrames={tl.beatFrames} index={index} />;
      case 'boardCard':
        return <BoardCard visual={v} appear={appear} beatId={beat.id} />;
      case 'chips':
        return (
          <div style={{ position: 'absolute', left: PAD, top: ZONE_TOP + 150, width: PLATE_W, opacity: 0.2 + 0.8 * appear }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 20 }}>
              <span style={{ fontFamily: FONT.sans, fontSize: 200, fontWeight: 800, color: C.accent, lineHeight: 1 }}>
                {facts.chips[v.chipKey].length}
              </span>
              <span style={{ fontFamily: FONT.sans, fontSize: 44, fontWeight: 700, color: C.ink }}>{v.bigSub}</span>
            </div>
            <div style={{ marginTop: 48, display: 'flex', flexWrap: 'wrap', gap: 14 }}>
              {facts.chips[v.chipKey].map((t, i) => (
                <span
                  key={t}
                  style={{
                    padding: '18px 24px',
                    borderRadius: 10,
                    border: `1.5px solid ${C.accent}55`,
                    background: 'rgba(46,211,160,0.08)',
                    color: C.ink,
                    fontFamily: FONT.mono,
                    fontSize: 30,
                    fontWeight: 700,
                    letterSpacing: 1,
                    opacity: 0.3 + 0.7 * ease(clamp((frame - 8 - i * 4) / 10, 0, 1)),
                  }}
                >
                  {t}
                </span>
              ))}
            </div>
            <div style={{ marginTop: 40, fontFamily: FONT.sans, fontSize: 34, color: C.dim, lineHeight: 1.6 }}>
              每条都要求「有数据表或页面 URL 支撑，否则说没核实」，其中两条推翻了最初的判断。
            </div>
          </div>
        );
      case 'metric':
        return <BigMetric visual={v} appear={appear} beatId={beat.id} />;
      case 'bigStat':
        return <BigStat visual={v} appear={appear} />;
      case 'bars':
        return <Bars visual={v} appear={appear} localFrame={frame} beatFrames={tl.beatFrames} />;
      case 'list':
        return <ListCard visual={v} appear={appear} localFrame={frame} />;
      case 'wiring':
        return <Wiring visual={v} appear={appear} />;
      case 'loop':
        return <Loop appear={appear} localFrame={frame} />;
      case 'gaps':
        return <Gaps appear={appear} />;
      case 'end':
        return <EndCard appear={appear} />;
      default:
        return null;
    }
  };

  return (
    <AbsoluteFill style={{ fontFamily: FONT.sans }}>
      <Backdrop />
      {/* 入场：硬切 + 8 帧推入（1.035→1）。
          为什么不用整段交叉淡入：实测 8 帧叠影里，上一段的标题/大数字/字幕会透到下一段身上
          （抽帧 66.9s 能看到 "440 Hz" 与上一句字幕的影子），中文笔画一叠就糊。本仓 README 的
          「转场必须硬切」就是这条教训；这里保留 8 帧转场感，但只做**推入**，不做透明度叠加，
          且基线不透明度 ≥0.35，避免切点出现空白帧（另一个踩过的坑）。 */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          transform: index === 0 ? 'none' : `scale(${1 + 0.035 * (1 - ease(clamp(frame / 8, 0, 1)))})`,
        }}
      >
        <Head beat={beat} index={index} appear={appear} />
        <Title text={beat.title} appear={appear} />
        {body()}
        <Rail lines={rail} appear={appear} />
      </div>
      {tl.voiceStart !== null && tl.voiceStart !== undefined ? (
        <Subtitle
          text={tl.text}
          frame={frame}
          start={tl.subtitleStartLocal}
          end={tl.subtitleEndLocal}
        />
      ) : null}
    </AbsoluteFill>
  );
};

// ── 全局进度条（压在所有分镜之上）───────────────────────────────────────
const Progress = () => {
  const frame = useCurrentFrame();
  const p = clamp(frame / Math.max(1, TOTAL - 1), 0, 1);
  return (
    <>
      <div style={{ position: 'absolute', left: PAD, right: PAD, bottom: 214, height: 5, background: 'rgba(140,180,255,0.14)', borderRadius: 3 }}>
        <div style={{ width: `${p * 100}%`, height: '100%', background: C.accent, borderRadius: 3 }} />
      </div>
      <div
        style={{
          position: 'absolute',
          left: PAD,
          right: PAD,
          bottom: 172,
          display: 'flex',
          justifyContent: 'space-between',
          fontFamily: FONT.mono,
          fontSize: 20,
          color: C.faint,
          letterSpacing: 1,
        }}
      >
        <span>AI 设计 → 审计 → 板子自己的固件 → 离线仿真</span>
        <span>{(frame / FPS).toFixed(1)}s / {(TOTAL / FPS).toFixed(1)}s</span>
      </div>
    </>
  );
};

export const PcbToSim = () => {
  const starts = BEATS.map((_, i) => beatStart(i));
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, fontFamily: FONT.sans }}>
      {/* 配音整轨：scripts/pts-tts.py 用 adelay 按绝对位置摆好的单轨（不裁静音、不 concat）。
          BGM 不在渲染里烤：成片由 scripts/pts-mix.py 用 V6 那条 EQ 配方现场生成并混一次，
          免得「渲一遍叠一次 BGM」（V8 踩过）。 */}
      <Audio src={staticFile('pts/voice.wav')} volume={1} />
      {BEATS.map((beat, i) => {
        const start = starts[i];
        const tl = TL.get(beat.id);
        return (
          <Sequence
            key={beat.id}
            from={start}
            durationInFrames={tl.beatFrames}
            name={`pts-${String(i + 1).padStart(2, '0')}-${beat.id}`}
          >
            <Beat beat={beat} index={i} />
          </Sequence>
        );
      })}
      <Progress />
    </AbsoluteFill>
  );
};

/** 硬切转场：段与段之间不做透明度叠加（见 Beat 里那段注释）。
 *  之前这里有个 FadeInBeat（8 帧交叉淡入），实测会叠影，已删除 —— 不要加回来。 */
const CUT_ONLY_NOTE = 'hard cut + 8-frame push-in';

export const PCB_TOSIM_VOICE = {
  lines: timeline.beats.filter((b) => b.text).length,
  leadFrames: timeline.leadFrames,
  speechFrames: timeline.beats.reduce((n, b) => n + (b.speechFrames || 0), 0),
  total: TOTAL,
};
