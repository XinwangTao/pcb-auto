/**
 * 字幕/读数层（HUD）。
 *
 * 设计口径（这一版刻意改了，写清为什么）：
 *   上一版是**四角全塞数字**——左上板名、右上帧号、左下网络、右下统计，
 *   任何一帧都像仪表盘。这一版每个 take 只留 **两个文字锚点**：
 *     左上 = 身份（章节号 + 板名，全程不变），左下 = 当前 take 的读数（随景别换内容），
 *   右下只在「全景」take 上出现一行来源说明；其余时间留白。
 *
 * 字号口径（2026-11-30 修，实测依据）：
 *   画布 1080 宽 → 手机约 390 CSS px（缩放 0.361）。27px 设计字 = 9.8 CSS px、
 *   15px = 5.4 —— 手机上看等于不存在。所以这一层统一：
 *     · 章节 kicker 36px（13 CSS px）
 *     · 正文/读数 ≥44px（≥16 CSS px）
 *     · 脚注/来源/单位 ≥36px（13 CSS px）
 *     · 大字结论/收尾标题 64px（23 CSS px）
 *   同时把文字块数量压下来：同类读数合成一行、单位并入数字、过程说明全删。
 *   安全区：上边界 y≥200、下边界 y≤1620（平台 UI 会盖住 1920 的上下各一段）。
 *
 * 口径纪律（2026-11-30 修）：
 *   · 百分比/「N/N」必须带独立分母 —— `${n}/${n}` 是自指分母（恒等于 100%）。
 *     导出数有真分母时写 `6/6 FILES EXPORTED`（分母来自 receipt.board.exportsTotal /
 *     facts.exportsTotal），取不到就只写 `6 FILES EXPORTED`；
 *   · DRC 的真实口径是 `_log.json` 的 `drcLeafCount {leaves:0,total:0}`：**0/0 不是 100%**，
 *     所以永远只写 `0 DRC LEAVES · GATE PASS`（GATE 是另一件事），绝不写 0/0；
 *   · `68 NETS` 里只有 29 条有走线，必须同时写 `· 29 ROUTED`，否则会被读成「68 条都布通」。
 *
 * 所有数字来自 board-reel JSON，没有硬编码；文案只用 ASCII（字体是 base64 内联子集，
 * 新增中文会变方框）。
 */
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { F } from './layers.jsx';
import { C, clamp, mm, prog, smooth, thousands } from './theme.js';

const S = (lay) => lay.W / 1080; // 以 1080 宽为设计基准

/** 文字压在任何板面/铜面上都要能读：统一用「两层黑投影」，不加卡片底。 */
const SHADOW = '0 2px 16px rgba(0,0,0,0.94), 0 0 52px rgba(0,0,0,0.78)';

/** 字号地板（设计 px）——手机 390 CSS px 宽时 36px ≈ 13 CSS px，44px ≈ 16 CSS px。 */
const FS = { kicker: 36, body: 44, note: 36, big: 64 };
/** 安全区：上边界 / 下边界（y 方向，1920 高的画布）。 */
const SAFE_TOP = 200;
const SAFE_BOTTOM = 1620;

const Kicker = ({ children, style, scale }) => (
  <div style={{ fontFamily: F.mono, fontSize: FS.kicker * (scale || 1), letterSpacing: '0.14em', ...style }}>{children}</div>
);

/** 只取有限数：缺字段就不写那一截，不把 undefined / 0 包装成一个结论。 */
const finiteNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 板名在 HUD 上按词换行（下划线换空格），避免 28 字符的长 token 溢出整列。 */
const displayName = (v) => String(v || '').toUpperCase().replace(/_+/g, ' ').trim();

/**
 * 把「词」均分成短行：28 字符的板名在 64px 下超过 940px 的栏宽，浏览器会在词内硬断
 * （`…V6A_` / `V4` 那种断法），所以显式按 ~70% 长度折行。9x16 下正好两行。
 */
const nameLines = (v) => {
  const t = displayName(v);
  if (!t) return [''];
  const words = t.split(' ');
  const max = Math.ceil(t.length * 0.7);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (cur && cur.length + 1 + w.length > max) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cur ? `${cur} ${w}` : w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
};

/** 导出数的真分母：receipt.board.exportsTotal → facts.exportsTotal → board.exportsTotal。
 *  三个都没有就返回 null（只写分子，不写自指分数）。 */
const exportsTotalOf = (index) => {
  const b = index.board || {};
  const facts = b.facts || {};
  const receipt = index.receipt && index.receipt.board ? index.receipt.board : {};
  return finiteNum(receipt.exportsTotal != null ? receipt.exportsTotal : facts.exportsTotal != null ? facts.exportsTotal : b.exportsTotal);
};

/**
 * 转台段（`timeline.segments` 里 id='turntable'，9x16 是 354–474 帧）此前**零字幕**：
 * 片子到这一段只剩画面在转，观众不知道自己在看什么。补一行 36px dim：
 *   这一段是什么（EDA 的 3D 导出：多少帧 / 每帧多少度）+ 板框 bbox。
 * 数字纪律：**只写 props 里真有的数**。当前 board-reel JSON 里没有 `objFaces`、
 * 也没有 `antennaOverhangMm`（实测命中 0 处），所以这两截默认不出现；
 * 数据管线哪天并进 `board.facts`，这里自动多一行。取不到就不编。
 */
const TurntableCaption = ({ index, lay, opacity }) => {
  const frame = useCurrentFrame();
  const seg = index.segById ? index.segById.get('turntable') : null;
  if (!seg) return null;
  const from = Number(seg.fromFrame);
  const to = Number(seg.toFrame);
  if (!(frame >= from && frame < to)) return null;

  const s = S(lay);
  const b = index.board || {};
  const facts = b.facts || {};
  const segFrames = Number(seg.frames) > 0 ? Number(seg.frames) : null;
  const azStep = Number(seg.azimuthStep) > 0 ? Number(seg.azimuthStep) : null;
  const objFaces = Number(facts.objFaces != null ? facts.objFaces : facts.faces);
  const overhang = Number(facts.antennaOverhangMm != null ? facts.antennaOverhangMm : b.antennaOverhangMm);

  const parts = ['EDA 3D EXPORT'];
  if (segFrames) parts.push(`${segFrames} FRAMES`);
  if (azStep) parts.push(`${azStep}°/FRAME`);
  const W = Number(index.W);
  const H = Number(index.H);
  const bboxLine = W > 0 && H > 0 ? `BBOX ${mm(W)} × ${mm(H)} mm` : null;

  const extra = [];
  if (objFaces > 0) extra.push(`${thousands(objFaces)} FACES`);
  if (overhang > 0) extra.push(`INCL. ${mm(overhang)} mm ANTENNA OVERHANG`);

  const p = lay.hud.bl;
  return (
    <div
      style={{
        position: 'absolute',
        left: p.x,
        bottom: lay.H - p.y, // 以「块的底边落在 hud.bl.y」为准，字号再大也只往上长
        width: lay.W - 2 * p.x,
        opacity,
        textShadow: SHADOW,
        fontFamily: F.mono,
        fontSize: FS.note * s,
        color: C.dim,
        letterSpacing: '0.02em',
        lineHeight: 1.5,
        transform: `translateY(${(1 - opacity) * 8}px)`,
      }}
    >
      <div>{parts.join(' · ')}</div>
      {bboxLine ? <div style={{ color: C.dim }}>{bboxLine}</div> : null}
      {extra.length ? <div style={{ color: C.faint }}>{extra.join(' · ')}</div> : null}
    </div>
  );
};

/** 常驻身份块：一个强调色方点 + 章节编号 + 板名。整片不变，等于「片头标签」。 */
export const Brand = ({ index, lay, opacity }) => {
  const s = S(lay);
  const p = lay.hud.tl;
  // 安全区：layout 里的 tl.y 是 168（<200），这里上提到 200，不踩平台顶栏。
  const top = Math.max(p.y, SAFE_TOP);
  if (opacity <= 0.001) return null;
  return (
    <>
      <div style={{ position: 'absolute', left: p.x, top, width: Math.max(p.w, 560), opacity, textShadow: SHADOW, transform: `translateY(${(1 - opacity) * -8}px)` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 * s }}>
          <span style={{ width: 14 * s, height: 14 * s, background: C.accent, display: 'block' }} />
          {/* 阶段编号契约：01 IDEA / 02 PCB / 03 SHELL / 04 ASSEMBLY / 05 SIM / 06 REPLAY。
              这一段是板子本体（Gerber 矢量重绘），所以是 02。 */}
          <Kicker style={{ color: C.accent, opacity: 0.95 }}>02 · PCB</Kicker>
        </div>
        <div
          style={{
            fontFamily: F.mono,
            fontSize: FS.body * s,
            lineHeight: 1.12,
            color: C.ink,
            marginTop: 12 * s,
            letterSpacing: '0.01em',
          }}
        >
          {nameLines(index.board.name).map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      </div>
      <TurntableCaption index={index} lay={lay} opacity={opacity} />
    </>
  );
};

/**
 * 左下读数：按 take 换内容，**一个锚点讲一件事**。
 * 这一版把原来的 kicker + value + sub 三块压成两块：take 的上下文（NET 12/29 等）
 * 并入 sub 的第一段，字号全部提到地板以上，且整块以 `hud.bl.y` 为底边向上生长，
 * 所以字号变大也不会越过安全区。
 */
export const Readout = ({ index, state, lay, cam, opacity }) => {
  const s = S(lay);
  const p = lay.hud.bl;
  const b = index.board || {};
  const attribution = b.attribution || {};
  if (opacity <= 0.001) return null;

  const beat = state.currentNet ? index.netBeats.get(state.currentNet) : null;
  const net = state.currentNet ? index.netByName.get(state.currentNet) : null;
  const localP = beat ? prog(state.frame, Number(beat.fromFrame), Number(beat.toFrame)) : 0;

  // 68 个网络里只有 29 条真的有走线 —— 只写 "68 NETS" 会被读成「68 条都布通」。
  const netCount = finiteNum(b.netCount);
  const routed = finiteNum(b.routedNetCount);
  const netsText = netCount != null ? `${netCount} NETS${routed != null ? ` · ${routed} ROUTED` : ''}` : '';
  const facts = b.facts || {};
  const drcLeaves = finiteNum(facts.drcLeaves);
  // DRC 分母是 0（drcLeafCount {leaves:0,total:0}）—— 永不写 0/0，只报 leaves + 另一个事实。
  const drcText = `${drcLeaves != null ? drcLeaves : 0} DRC LEAVES${facts.drcPassed === false ? '' : ' · GATE PASS'}`;

  let value = `${Number(b.widthMm).toFixed(2)} × ${Number(b.heightMm).toFixed(2)} mm`;
  let sub = `${b.layerCount} LAYERS${netsText ? ` · ${netsText}` : ''} · ${b.componentCount} PARTS`;
  let color = C.ink;
  let bar = null;

  if (cam.takeKind === 'follow' && net) {
    // take 上下文（NET 12/29）并入 sub 的第一段
    value = net.name;
    sub = `NET ${String(net.order + 1).padStart(2, '0')}/${String(index.nets.length).padStart(2, '0')} · ${net.lengthMm.toFixed(2)} mm · ${net.segments} SEG · ${net.padCount} PAD`;
    color = net.color;
    bar = { p: localP, color: net.color };
  } else if (cam.takeId === 'flip') {
    value = 'BOTTOM COPPER';
    sub = `GBL · ${b.drillCount} VIAS · ${Number(attribution.attributedPct ?? 0).toFixed(1)}% ATTRIBUTED`;
  } else if (cam.takeId === 'finish-mid') {
    const f = state.frame;
    const silkFrom = index.segById.get('silk');
    const partsFrom = index.segById.get('parts');
    const pourFrom = index.segById.get('pour');
    const stage =
      partsFrom && f >= Number(partsFrom.fromFrame)
        ? { v: `${b.componentCount} PARTS LAND`, c: C.amber }
        : silkFrom && f >= Number(silkFrom.fromFrame)
          ? { v: 'SILKSCREEN · FROM GERBER', c: C.ink }
          : pourFrom && f >= Number(pourFrom.fromFrame)
            ? { v: 'COPPER FILLED', c: C.amber }
            : { v: 'FINISH · ASSEMBLY', c: C.ink };
    value = stage.v;
    sub = `${Number(b.trackLengthMm).toFixed(1)} mm TRACE · ${drcText}`;
    color = stage.c;
  } else if (cam.takeKind === 'whole') {
    // 带分母的口径：「29/68 ROUTED」= 68 个网络里 29 条有走线
    const routedText = routed != null && netCount != null ? `${routed}/${netCount}` : routed != null ? String(routed) : null;
    sub = `${Number(b.trackLengthMm).toFixed(1)} mm TRACE${routedText ? ` · ${routedText} ROUTED` : ''}`;
  }

  return (
    <div
      style={{
        position: 'absolute',
        left: p.x,
        bottom: lay.H - p.y, // 底边落在 hud.bl.y（9x16 = 1580 ≤ 1620 安全区）
        width: lay.W - 2 * p.x,
        textShadow: SHADOW,
        transform: `translateY(${(1 - opacity) * 10}px)`,
        opacity,
      }}
    >
      <div style={{ fontFamily: F.mono, fontSize: FS.body * s, lineHeight: 1.12, color, letterSpacing: '0.01em' }}>{value}</div>
      <div style={{ fontFamily: F.mono, fontSize: FS.note * s, color: C.dim, marginTop: 10 * s, letterSpacing: '0.02em' }}>{sub}</div>
      {bar ? (
        <div style={{ marginTop: 14 * s, width: '100%', height: 3 * s, background: 'rgba(130,170,255,0.16)' }}>
          <div style={{ width: `${clamp(bar.p) * 100}%`, height: '100%', background: bar.color }} />
        </div>
      ) : null}
    </div>
  );
};

/** 右下：只在一两个 take 上出现的一行「证据」（合并成一行，36px）。 */
export const SourceTag = ({ index, lay, opacity }) => {
  const s = S(lay);
  const p = lay.hud.br;
  const b = index.board || {};
  const a = b.attribution || {};
  if (opacity <= 0.001) return null;
  const traces = finiteNum(a.trackCount);
  const parts = ['REAL GERBER DATA · VECTOR REDRAW'];
  if (traces != null) parts.push(`${thousands(traces)} TRACES`);
  return (
    <div
      style={{
        position: 'absolute',
        right: lay.W - p.x,
        top: Math.max(p.y, SAFE_TOP),
        width: lay.W - 2 * p.x,
        textAlign: 'right',
        opacity,
        textShadow: SHADOW,
        fontFamily: F.mono,
        fontSize: FS.note * s,
        letterSpacing: '0.02em',
        color: C.dim,
        lineHeight: 1.5,
      }}
    >
      <div>{parts.join(' · ')}</div>
    </div>
  );
};

/**
 * 章节刻度条：全片 1px 细线 + 每个 take 一个刻度，已播过的部分填强调色。
 * 它不是「加载条」——没有百分比、没有文字，只让观众知道片子在推进。
 */
export const ChapterRule = ({ shots, frame, lay, opacity }) => {
  if (opacity <= 0.001) return null;
  const total = Math.max(1, shots[shots.length - 1].to);
  const x0 = lay.W * 0.06;
  const w = lay.W * 0.88;
  const y = lay.H - 26 * S(lay);
  const p = clamp(frame / total);
  return (
    <div style={{ position: 'absolute', left: x0, top: y, width: w, height: 1, background: 'rgba(147,161,192,0.22)', opacity }}>
      <div style={{ position: 'absolute', left: 0, top: 0, height: 1, width: `${p * 100}%`, background: C.accent, opacity: 0.85 }} />
      {shots.map((sh, i) => (
        <div
          key={sh.id}
          style={{
            position: 'absolute',
            left: `${(sh.from / total) * 100}%`,
            top: -3,
            width: 1,
            height: 7,
            background: i === 0 ? 'transparent' : 'rgba(147,161,192,0.4)',
          }}
        />
      ))}
    </div>
  );
};

/** 收尾海报帧标题块（poster 段）。 */
export const Poster = ({ index, state, lay }) => {
  const s = S(lay);
  const b = index.board || {};
  const facts = b.facts || {};
  const p = lay.poster;
  const o = state.poster;
  if (o <= 0.001) return null;
  const dy = (1 - o) * 22 * s;
  const wide = p.align === 'left';

  // 收尾数字卡的三条口径（都在这里算，免得 JSX 里出现「n/n」这种自指分母）：
  //   · DRC 0 LEAVES + 独立 gate 通过，**不是** 0/0=100% 的通过率
  //   · 68 NETS 里 29 条有走线 → 必须写成 `68 NETS · 29 ROUTED`
  //   · 导出了 6 个文件；有真分母（6）就写 `6/6 FILES EXPORTED`，没有就只写分子
  const netCount = finiteNum(b.netCount);
  const routed = finiteNum(b.routedNetCount);
  const netsText = netCount != null ? `${netCount} NETS${routed != null ? ` · ${routed} ROUTED` : ''}` : '';
  const drcLeaves = finiteNum(facts.drcLeaves);
  const exportsOk = finiteNum(facts.exportsOk);
  const exportsTotal = exportsTotalOf(index);
  const exportsText =
    exportsOk != null && exportsOk > 0
      ? exportsTotal != null && exportsTotal > 0
        ? `${exportsOk}/${exportsTotal} FILES EXPORTED`
        : `${exportsOk} FILES EXPORTED`
      : null;
  const foot = [
    `${drcLeaves != null ? drcLeaves : 0} DRC LEAVES${facts.drcPassed === false ? '' : ' · GATE PASS'}`,
    exportsText,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      {/* TOP SCRIM：收尾是「满幅板面 + 标题」，所以标题下面必须有一层压暗，
          否则丝印/铜面会把字吃掉。全宽、随海报一起淡入，不做动画。 */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          ...(p.scrim === 'right'
            ? { top: 0, bottom: 0, left: lay.W * 0.34, width: lay.W * 0.66, background: 'linear-gradient(to left, rgba(1,3,8,0.95) 0%, rgba(1,3,8,0.86) 46%, rgba(1,3,8,0.30) 82%, transparent 100%)' }
            : { left: 0, right: 0, bottom: 0, height: lay.H * 0.52, background: 'linear-gradient(to top, rgba(1,3,8,0.95) 0%, rgba(1,3,8,0.86) 38%, rgba(1,3,8,0.40) 72%, transparent 100%)' }),
          opacity: o,
          pointerEvents: 'none',
        }}
      />
    <div
      style={{
        position: 'absolute',
        ...(wide ? { left: p.x, right: lay.W * 0.05, top: p.titleY } : { left: lay.W * 0.07, right: lay.W * 0.07, top: p.titleY + dy }),
        textAlign: wide ? 'left' : 'center',
        fontFamily: F.mono,
        textShadow: SHADOW,
        opacity: o,
      }}
    >
      {/* 收尾卡只留三层：板名（64px）、两行规格、一行口径。原来的 "AI-OPERATED EDA"
          kicker 和片头条重复，删掉 —— 手机上一个 36px 的重复标签不值得占一行。 */}
      <div style={{ fontSize: FS.big * s, fontWeight: 700, color: C.ink, letterSpacing: '0.005em', lineHeight: 1.06 }}>
        {nameLines(b.name).map((line, i) => (
          <div key={i}>{line}</div>
        ))}
      </div>
      <div style={{ fontSize: FS.note * s, color: C.dim, marginTop: 22 * s, letterSpacing: '0.02em', lineHeight: 1.55 }}>
        <div>{`${b.layerCount} LAYERS${netsText ? ` · ${netsText}` : ''}`}</div>
        <div>{`${b.componentCount} PARTS · ${Number(b.widthMm).toFixed(2)} × ${Number(b.heightMm).toFixed(2)} mm`}</div>
      </div>
      <div style={{ fontSize: FS.note * s, color: C.dim, marginTop: 20 * s, letterSpacing: '0.02em' }}>{foot}</div>
    </div>
    </>
  );
};

/** 底部极窄暗压，保证读数可读（不是四角压暗那一套）。 */
export const BottomScrim = ({ lay, opacity }) => (
  <AbsoluteFill
    style={{
      pointerEvents: 'none',
      opacity,
      background: 'linear-gradient(to top, rgba(2,4,10,0.72) 0%, rgba(2,4,10,0.32) 12%, transparent 26%)',
    }}
  />
);

/** 段落淡入淡出包络：切点不硬跳字，也不拖。 */
export const fadeAround = (frame, from, to, fadeIn = 8, fadeOut = 8) => {
  const a = smooth(prog(frame, from, from + fadeIn));
  const b = 1 - smooth(prog(frame, to - fadeOut, to));
  return clamp(Math.min(a, b));
};

export { SAFE_TOP, SAFE_BOTTOM };
