/**
 * Showcase · 总演示片（9 章 / 约 88.5 s / 9:16），由既有素材 + 四张卡组成：
 *
 *   00 teaser    60    从装配素材截 2 s：CAD ASSEMBLY / NOT MANUFACTURED（先给答案）
 *   01 title     90    「AI OPERATES EDA」
 *   02 input     150   **新建章**：中文 idea 原文 + 这一跑的回执（4:22 · 36 器件 · 6/6 闸门）
 *   03 board     数据  BoardReel 本体（同一份 props 直接复用，不二次编码）
 *   04 modeling  数据  AI 建模（素材是真实 SolidWorks 操作录屏 + 每特征一帧）
 *   05 assembly  数据  外壳 + 装配（真实 OBJ + STL 逐帧抓取）
 *   06 sim       数据  嵌入式仿真（固件跑在 wasm 仿真器上）
 *   07 replay    数据  Agent 操控 EDA 的真实画布帧回放（phases 60 → artifacts 570）
 *   08 end       120   收尾：一次设计 / 多条流水线 / 从未制造 + 回执
 *
 * 长度**全部由数据算**（`reel.timeline` / `replay.timeline.segments` / `assembly.frames` /
 * `modeling.video.chapter` / `sim.frames`），只有 teaser 60、title 90、input 150、end 120
 * 是剪辑常数；缺数据时用括号里的旧缺省值，保证旧 props 也能渲。
 *
 * 为什么复用组件而不是把 reel 再录成视频：二次编码会掉画质，而且「片子里每个数字
 * 都要能对回 JSON」这条会断成两段真源。这里 BoardReel 在 Sequence 里被渲染，
 * useCurrentFrame() 拿到的是 Sequence 内的相对帧，所以它的 9 个 take 原样生效。
 *
 * 只有回放/装配/仿真段用 OffthreadVideo（那几段素材本身就是渲染好的 mp4），
 * 起点来自 replay JSON 的 timeline.segments —— 不写死帧号。
 */
import React, { useMemo } from 'react';
import { AbsoluteFill, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from 'remotion';
import { BoardReel } from './BoardReel.jsx';
import { buildBoard } from './lib/geom.js';
import { InputChapter, FactLine, runFacts } from './chapters/Input.jsx';
import { ModelingChapter } from './chapters/Modeling.jsx';
import { SimChapter } from './chapters/Sim.jsx';
import { F } from './lib/layers.jsx';
import { C, clamp, easeOut, prog } from './lib/theme.js';

const SHADOW = '0 2px 16px rgba(0,0,0,0.94), 0 0 52px rgba(0,0,0,0.78)';

/**
 * 片头/收尾卡的「板框幽灵」：用同一份 Gerber 几何画一条很暗的轮廓。
 * 为什么加它：纯黑底 + 几行字在 3 秒里几乎没有信息量（实测覆盖率 1.3%），
 * 加一条真实板框轮廓，观众第一眼就知道「这是在说一块真板」，而且不需要新素材。
 */
const BoardGhost = ({ reel, style }) => {
  const geo = useMemo(() => (reel ? buildBoard(reel) : null), [reel]);
  if (!geo) return null;
  return (
    <svg viewBox={geo.viewBox} style={{ position: 'absolute', overflow: 'visible', ...style }}>
      <path d={geo.outerD} fill="none" stroke="#3C6E96" strokeWidth={geo.W * 0.006} strokeLinejoin="round" />
      <path d={geo.outerD} fill="none" stroke="#6FE3BE" strokeWidth={geo.W * 0.0022} strokeLinejoin="round" opacity={0.5} />
      {geo.cutouts.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="#2E5A80" strokeWidth={geo.W * 0.004} />
      ))}
    </svg>
  );
};

/**
 * 章节表。
 *
 * 顺序（因果链从头讲起）：答案 teaser → 片头 → **输入（idea 原文 + 回执）** → 板子
 * → AI 建模（外壳怎么来的）→ 装配 → 仿真（它真的跑起来）→ Agent 回放 → 数字收尾。
 *
 * 回放段取 replay JSON 的 `segments`：`phases.fromFrame`（60）→ `artifacts.toFrame`（570）。
 * 旧版写死 180–480，把 270 帧「Agent 真的在 EDA 里操作」的素材剪掉了。
 */
export const chapters = (reel, replay, assembly, modeling, sim) => {
  const fps = (reel && reel.timeline && reel.timeline.fps) || 30;
  const reelFrames = (reel && reel.timeline && reel.timeline.totalFrames) || 504;
  const seg = replay && replay.timeline ? (replay.timeline.segments || []) : [];
  const phasesSeg = seg.find((s) => s.id === 'phases');
  const artSeg = seg.find((s) => s.id === 'artifacts');
  const phasesFrom = phasesSeg ? Number(phasesSeg.fromFrame) : NaN;
  const artifactsTo = artSeg ? Number(artSeg.toFrame) : NaN;
  const replayFrom = Number.isFinite(phasesFrom) ? phasesFrom : 60; // 旧行为缺省
  const replayTo = Number.isFinite(artifactsTo) ? artifactsTo : 570; // 旧行为缺省
  const replayLen = Math.max(60, replayTo - replayFrom);

  const asmFrames = assembly && Number(assembly.frames) > 0 ? Number(assembly.frames) : 390;
  const asmMarks = (assembly && assembly.marks) || {};
  const teaseFrom = Number.isFinite(Number(asmMarks.teaseFrom))
    ? Number(asmMarks.teaseFrom)
    : Math.round(asmFrames * 0.62);
  const teaseLen = 60;

  // 建模章长度：优先用「真实建模视频」的总帧数（视频流），没有就退回 iso 静帧版
  const modelFrames = modeling && modeling.video && Number(modeling.video.chapter && modeling.video.chapter.totalFrames) > 0
    ? Number(modeling.video.chapter.totalFrames)
    : (modeling && Number(modeling.totalFrames) > 0 ? Number(modeling.totalFrames) : 462);
  const simFrames = sim && Number(sim.frames) > 0 ? Number(sim.frames) : 794;

  const title = 90;
  const inputLen = 150;
  const end = 120;
  const p0 = teaseLen;
  const p1 = p0 + title;
  const p1b = p1 + inputLen;
  const p2 = p1b + reelFrames;
  const p3 = p2 + modelFrames;
  const p4 = p3 + asmFrames;
  const p5 = p4 + simFrames;
  const p6 = p5 + replayLen;

  const list = [
    { id: 'teaser', from: 0, to: teaseLen, asmFrom: teaseFrom },
    { id: 'title', from: p0, to: p1 },
    { id: 'input', from: p1, to: p1b, frames: inputLen },
    { id: 'board', from: p1b, to: p2 },
    { id: 'modeling', from: p2, to: p3, modelFrames },
    { id: 'assembly', from: p3, to: p4, asmFrames, asmMarks },
    { id: 'sim', from: p4, to: p5, simFrames },
    { id: 'replay', from: p5, to: p6, replayFrom },
    { id: 'end', from: p6, to: p6 + end },
  ];
  return { fps, totalFrames: p6 + end, list };
};

const Kicker = ({ children, style, size = 36 }) => (
  <div style={{ fontFamily: F.mono, fontSize: size, letterSpacing: '0.2em', ...style }}>{children}</div>
);

/**
 * 片头：黑底 + 一条强调色细线 + 大标题。
 * 旧版在 3 s 里塞了 192 字符（≈64 字符/秒，超可读上限 3 倍），这里只留能读完的两句 +
 * 一行闸门事实；宣称「全片没有录屏」的那句已删（全片大半是录屏，可被 10 秒内证伪）。
 * 字号按手机可读性重定（1080 画布 → 390 CSS px）：kicker 36 / 正文 44 / 脚注 36。
 */
const TitleCard = ({ reel, receipt }) => {
  const frame = useCurrentFrame();
  const f = runFacts(receipt, reel, null);
  const p = easeOut(prog(frame, 4, 26));
  const dy = (1 - p) * 16;
  const gateLine =
    f.fabcheckPass && f.gatesPassed !== null && f.gatesTotal !== null && f.gatesTotal > 0
      ? `fabcheck PASS · ${f.gatesPassed}/${f.gatesTotal} INDEPENDENT GATES`
      : null;
  return (
    <AbsoluteFill style={{ background: `radial-gradient(120% 90% at 50% 12%, #0C1728 0%, ${C.bg} 58%, #010308 100%)` }}>
      <BoardGhost reel={reel} style={{ right: -140, top: 660, width: 640, opacity: 0.78 }} />
      <div style={{ position: 'absolute', left: 86, top: 400, right: 86, transform: `translateY(${dy}px)`, opacity: p, textShadow: SHADOW }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginBottom: 24 }}>
          <span style={{ width: 46, height: 3, background: C.accent, display: 'block' }} />
          <Kicker style={{ color: C.accent }}>PCB-AUTO</Kicker>
        </div>
        <div style={{ fontFamily: F.mono, fontSize: 92, lineHeight: 1.02, fontWeight: 700, color: C.ink, letterSpacing: '-0.01em' }}>
          AI OPERATES
          <br />
          EDA
        </div>
        <div style={{ fontFamily: F.mono, fontSize: 44, color: C.dim, marginTop: 32, lineHeight: 1.35, letterSpacing: '0.02em' }}>
          ONE IDEA IN
          <br />
          ONE ORDERABLE BOARD OUT
        </div>
      </div>
      {gateLine ? (
        <div
          style={{
            position: 'absolute',
            left: 86,
            right: 86,
            bottom: 300,
            fontFamily: F.mono,
            fontSize: 36,
            color: C.dim,
            letterSpacing: '0.06em',
            opacity: easeOut(prog(frame, 26, 52)),
            textShadow: SHADOW,
          }}
        >
          {gateLine}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

/**
 * 外壳 + 装配章（素材：`video/assembly/assembly-chapter.mp4`，由真实 OBJ + STL 逐帧确定性抓出来的）。
 *
 * 字幕跟着 E1–E5 子区间换：分解 → 合拢 → 装配态 → 透明 X-ray → 成品。
 * 只写「半透明渲染，不是真剖切」「只做了视觉定位」这种能对回报告的话，
 * **不写**「干涉校核通过」（仓库没做过干涉校核）。
 */
const SHELL_CAPS = [
  { id: 'E1', label: 'SHELL + PCB · EXPLODED', note: 'TWO SHELLS, BOARD IN BETWEEN' },
  { id: 'E2', label: 'ASSEMBLING', note: 'CUBIC EASING · BACK SHELL FIRST' },
  { id: 'E3', label: 'ASSEMBLED · VISUAL POSE', note: 'REAL OBJ + REAL STL' },
  { id: 'E4', label: 'X-RAY · TRANSLUCENT SHELL', note: 'SEMI-TRANSPARENT RENDER, NOT A CUT' },
  { id: 'E5', label: 'FINISHED', note: 'DESIGN-TO-ASSEMBLY · NEVER MANUFACTURED' },
];

const AssemblyChapter = ({ frames, marks }) => {
  const frame = useCurrentFrame();
  const fade = clamp(Math.min(prog(frame, 0, 10), 1 - prog(frame, frames - 10, frames)));
  // 每段字幕的帧区间：manifest.marks 有就用，没有就等分（剪辑退路，不写死绝对帧号）
  const ranges = useMemo(() => {
    const order = ['e1From', 'e2From', 'e3From', 'e4From', 'e5From'];
    const starts = order.map((k) => Number(marks && marks[k]));
    const ok = starts.every((v) => Number.isFinite(v));
    const n = Math.max(1, Math.round(frames / SHELL_CAPS.length));
    return SHELL_CAPS.map((cap, i) => ({
      ...cap,
      from: ok ? starts[i] : i * n,
      to: ok ? (starts[i + 1] ?? frames) : (i + 1) * n,
    }));
  }, [marks, frames]);

  const idx = Math.max(0, ranges.findIndex((r) => frame >= r.from && frame < r.to));
  const cur = ranges[idx] || ranges[ranges.length - 1];
  const capIn = clamp(Math.min(prog(frame, cur.from, cur.from + 8), 1 - prog(frame, cur.to - 8, cur.to)));

  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <OffthreadVideo
        src={staticFile('showcase/assembly-chapter.mp4')}
        muted
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
      />
      <AbsoluteFill style={{ background: 'radial-gradient(120% 90% at 50% 46%, transparent 46%, rgba(1,3,8,0.55) 100%)', opacity: fade }} />
      <div style={{ position: 'absolute', left: 86, bottom: 300, opacity: capIn, textShadow: SHADOW }}>
        <Kicker style={{ color: C.accent }}>04 · ASSEMBLY · {cur.id}</Kicker>
        <div style={{ fontFamily: F.mono, fontSize: 44, color: C.ink, marginTop: 10, letterSpacing: '0.02em' }}>{cur.label}</div>
        <div style={{ fontFamily: F.mono, fontSize: 36, color: C.dim, marginTop: 10, letterSpacing: '0.04em' }}>{cur.note}</div>
        <div style={{ fontFamily: F.mono, fontSize: 36, color: C.dim, marginTop: 8, letterSpacing: '0.06em' }}>NO INTERFERENCE CHECK PERFORMED</div>
      </div>
      <div style={{ position: 'absolute', right: 86, top: 200, opacity: fade, textAlign: 'right', textShadow: SHADOW }}>
        <Kicker style={{ color: C.faint }}>ENCLOSURE</Kicker>
        <div style={{ fontFamily: F.mono, fontSize: 36, color: C.dim, marginTop: 8 }}>37.22 × 104.81 × 12.20 mm</div>
      </div>
    </AbsoluteFill>
  );
};

/**
 * 片头 hook：从外壳章的装配态那一段截 2 秒，先给答案再讲过程。
 * 前 2 秒必须说清「AI 做的什么」：AI BUILT THIS BOARD（48px）/ BOARD · SHELL · FIRMWARE（40px）
 * / CAD ASSEMBLY · NEVER MANUFACTURED（36px）—— 第一秒就有 AI / BOARD / FIRMWARE 三个词，
 * 同时不暗示已制造。旧句「一次构建，已装配」压在半透明镜头上，第 1 秒就被读成「已装好的实物」。
 */
const Teaser = ({ frames, asmFrom }) => {
  const frame = useCurrentFrame();
  const fade = clamp(Math.min(prog(frame, 0, 10), 1 - prog(frame, frames - 10, frames)));
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <OffthreadVideo
        src={staticFile('showcase/assembly-chapter.mp4')}
        startFrom={asmFrom}
        muted
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
      />
      <AbsoluteFill style={{ background: 'linear-gradient(to bottom, rgba(1,3,8,0.58) 0%, transparent 34%, rgba(1,3,8,0.78) 100%)', opacity: fade }} />
      <div style={{ position: 'absolute', left: 86, right: 86, bottom: 300, opacity: fade, textShadow: SHADOW }}>
        <Kicker style={{ color: C.accent }}>BOARD + ENCLOSURE</Kicker>
        <div style={{ fontFamily: F.mono, fontSize: 48, color: C.ink, marginTop: 12, lineHeight: 1.16, letterSpacing: '0.01em' }}>
          AI BUILT THIS BOARD
        </div>
        <div style={{ fontFamily: F.mono, fontSize: 40, color: C.ink, marginTop: 8, lineHeight: 1.2, letterSpacing: '0.01em' }}>
          BOARD · SHELL · FIRMWARE
        </div>
        <div style={{ fontFamily: F.mono, fontSize: 36, color: C.dim, marginTop: 10, lineHeight: 1.2, letterSpacing: '0.04em' }}>
          CAD ASSEMBLY · NEVER MANUFACTURED
        </div>
      </div>
    </AbsoluteFill>
  );
};

/** 回放段：真实画布帧回放（素材是渲染好的 mp4），从 replay JSON 的 phases 起点开始播。 */
const Replay = ({ replayFrom, frames }) => {
  const frame = useCurrentFrame();
  const fade = clamp(Math.min(prog(frame, 0, 8), 1 - prog(frame, frames - 8, frames)));
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <OffthreadVideo
        src={staticFile('showcase/replay-916.mp4')}
        startFrom={replayFrom}
        muted
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
      />
      <div style={{ position: 'absolute', left: 86, top: 200, opacity: fade, textShadow: SHADOW }}>
        <Kicker style={{ color: C.accent }}>06 · REPLAY</Kicker>
        <div style={{ fontFamily: F.mono, fontSize: 44, color: C.ink, marginTop: 10, letterSpacing: '0.02em' }}>AGENT OPERATING EDA</div>
      </div>
      <div style={{ position: 'absolute', right: 86, bottom: 300, opacity: fade, textAlign: 'right', textShadow: SHADOW }}>
        <Kicker style={{ color: C.dim }}>LOG REPLAY · REAL CANVAS FRAMES</Kicker>
      </div>
    </AbsoluteFill>
  );
};

/**
 * 收尾：一次设计（不是「一次构建」—— 这条片拼了同一条设计的 5 条独立流水线/run）+ 回执。
 * 只放能对回产物文件的数；缺的整段不画，不拿 0 顶。
 * 分母规则（Lead 2026-11-30 实测字段落地后的硬规则）：`exportsTotal > 0` 才写
 * `${exportsOk}/${exportsTotal}`，`drcTotal > 0` 才写 `${drcLeaves}/${drcTotal}`；
 * 否则只写绝对值（本跑 drcTotal=0，所以是 `0 DRC LEAVES`，绝不是 0/0）。
 * 字号（手机可读性）：设计名 56 / 数字行 40 / 脚注 36；全部收进 y∈[190,1660]。
 */
const EndCard = ({ reel, receipt }) => {
  const frame = useCurrentFrame();
  const f = runFacts(receipt, reel, null);
  const p = easeOut(prog(frame, 6, 30));
  const name = String(f.designName || '').toUpperCase();

  const lines = [
    [
      f.parts !== null ? { value: f.parts, label: 'PARTS' } : null,
      f.netCount !== null
        ? { value: f.netCount, label: f.routedNetCount !== null ? `NETS (${f.routedNetCount} ROUTED)` : 'NETS' }
        : null,
      f.layerCount !== null ? { value: f.layerCount, label: 'LAYERS' } : null,
    ],
    [
      f.trackLengthMm !== null ? { value: f.trackLengthMm, label: 'mm TRACE' } : null,
      f.drillCount !== null ? { value: f.drillCount, label: 'VIAS' } : null,
      f.drcLeaves !== null
        ? {
            value: f.drcTotal !== null && f.drcTotal > 0 ? `${f.drcLeaves}/${f.drcTotal}` : f.drcLeaves,
            label: 'DRC LEAVES',
          }
        : null,
    ],
    [
      f.exportsOk !== null
        ? {
            value: f.exportsTotal !== null && f.exportsTotal > 0 ? `${f.exportsOk}/${f.exportsTotal}` : f.exportsOk,
            label: 'FILES EXPORTED',
          }
        : null,
      f.gatesPassed !== null && f.gatesTotal !== null && f.gatesTotal > 0
        ? { value: `${f.gatesPassed}/${f.gatesTotal}`, label: 'INDEPENDENT GATES' }
        : null,
    ],
  ]
    .map((pieces) => pieces.filter(Boolean))
    .filter((pieces) => pieces.length);

  const footParts = [];
  if (f.fabcheckPass) footParts.push('fabcheck PASS');
  if (f.clock) footParts.push(`WALL ${f.clock}`);
  if (f.runDate) footParts.push(`RUN ${f.runDate}`);

  return (
    <AbsoluteFill style={{ background: `radial-gradient(120% 90% at 50% 20%, #0C1728 0%, ${C.bg} 60%, #010308 100%)` }}>
      <BoardGhost reel={reel} style={{ right: -160, top: 720, width: 580, opacity: 0.66 }} />
      <div style={{ position: 'absolute', left: 40, right: 40, top: 480, opacity: p, transform: `translateY(${(1 - p) * 18}px)`, textShadow: SHADOW }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginBottom: 24 }}>
          <span style={{ width: 46, height: 3, background: C.accent, display: 'block' }} />
          <Kicker style={{ color: C.accent }}>ONE DESIGN</Kicker>
        </div>
        {name ? (
          <div style={{ fontFamily: F.mono, fontSize: 56, color: C.ink, fontWeight: 700, lineHeight: 1.1 }}>{name}</div>
        ) : null}
        <div style={{ marginTop: 32 }}>
          {lines.map((pieces, i) => (
            <div key={i} style={{ marginTop: i ? 14 : 0 }}>
              <FactLine pieces={pieces} size={40} letterSpacing="0" />
            </div>
          ))}
        </div>
        <div style={{ marginTop: 30 }}>
          {footParts.length ? (
            <div style={{ fontFamily: F.mono, fontSize: 36, lineHeight: 1.2, letterSpacing: '0.03em', color: C.dim }}>
              {footParts.join(' · ')}
            </div>
          ) : null}
          <div style={{ fontFamily: F.mono, fontSize: 36, lineHeight: 1.2, letterSpacing: '0.03em', color: C.dim, marginTop: footParts.length ? 8 : 0 }}>
            {'→ '}
            <span style={{ color: C.ink }}>NEVER MANUFACTURED</span>
          </div>
        </div>
        <div style={{ marginTop: 34, fontFamily: F.mono, fontSize: 36, color: C.dim, letterSpacing: '0.02em' }}>
          pcb-auto · github.com/XinwangTao/pcb-auto
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const Showcase = (props) => {
  const reel = props.data || null;
  const replay = props.replay || null;
  const assembly = props.assembly || null;
  const modeling = props.modeling || null;
  const sim = props.sim || null;
  const receipt = props.receipt || null;
  const ch = useMemo(() => chapters(reel, replay, assembly, modeling, sim), [reel, replay, assembly, modeling, sim]);

  if (!reel) {
    return (
      <AbsoluteFill style={{ background: C.bg, color: C.ink, fontFamily: F.mono, padding: 80, justifyContent: 'center' }}>
        <div style={{ fontSize: 40 }}>No board data</div>
        <div style={{ fontSize: 20, color: C.dim, marginTop: 16 }}>Render with --props=public/showcase/props.json</div>
      </AbsoluteFill>
    );
  }

  const by = (id) => ch.list.find((c) => c.id === id);
  const tease = by('teaser');
  const title = by('title');
  const input = by('input');
  const board = by('board');
  const model = by('modeling');
  const asm = by('assembly');
  const simCh = by('sim');
  const rep = by('replay');
  const end = by('end');

  return (
    <AbsoluteFill style={{ background: C.bg, overflow: 'hidden' }}>
      {assembly ? (
        <Sequence from={tease.from} durationInFrames={tease.to - tease.from} name="00 teaser">
          <Teaser frames={tease.to - tease.from} asmFrom={tease.asmFrom} />
        </Sequence>
      ) : null}

      <Sequence from={title.from} durationInFrames={title.to - title.from} name="01 title">
        <TitleCard reel={reel} receipt={receipt} />
      </Sequence>

      <Sequence from={input.from} durationInFrames={input.to - input.from} name="02 input">
        <InputChapter receipt={receipt} reel={reel} replay={replay} />
      </Sequence>

      <Sequence from={board.from} durationInFrames={board.to - board.from} name="03 board">
        <BoardReel data={reel} layoutId="9x16" />
      </Sequence>

      {modeling ? (
        <Sequence from={model.from} durationInFrames={model.to - model.from} name="04 ai modeling">
          <ModelingChapter modeling={modeling} frames={model.to - model.from} />
        </Sequence>
      ) : null}

      {assembly ? (
        <Sequence from={asm.from} durationInFrames={asm.to - asm.from} name="05 assembly">
          <AssemblyChapter frames={asm.to - asm.from} marks={asm.asmMarks} />
        </Sequence>
      ) : null}

      {sim ? (
        <Sequence from={simCh.from} durationInFrames={simCh.to - simCh.from} name="06 simulation">
          <SimChapter plan={sim} frames={simCh.to - simCh.from} />
        </Sequence>
      ) : null}

      {replay ? (
        <Sequence from={rep.from} durationInFrames={rep.to - rep.from} name="07 replay">
          <Replay replayFrom={rep.replayFrom} frames={rep.to - rep.from} />
        </Sequence>
      ) : null}

      <Sequence from={end.from} durationInFrames={end.to - end.from} name="08 end">
        <EndCard reel={reel} receipt={receipt} />
      </Sequence>
    </AbsoluteFill>
  );
};
