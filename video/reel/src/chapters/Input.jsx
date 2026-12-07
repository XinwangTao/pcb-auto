/**
 * INPUT 章（第 2 章，150 帧 / 5.0 s）—— 把「因果链的头」演出来。
 *
 * 旧版总片从「板子已经画好」开始，观众看不到**输入**是什么。这一章只做一件事：
 * 把那条中文 idea 原文逐字打出来（不改字、不改写），再用回执回答三个问题：
 * 这一跑花了多久（4:22 墙钟，不是延时摄影）、过了几道闸门（6/6）、产物多大（Gerber KB）。
 *
 * 字号按「1080 画布 → 手机约 390 CSS px，缩放 0.361」重定：kicker 36 / 正文 44 /
 * 大字 110 / 脚注 36 / idea 40。全部文字收进安全区 y∈[190,1660]，底部块 bottom=300。
 * 回执第 4 行（`6/6 INDEPENDENT GATES · GERBER 119.7 KB`）39 个等宽字符在 44px 下约
 * 944 px + 字距 > 908 px 可用宽，会溢出，所以单独用 40px（手机上仍是 14.4 CSS px，可读）。
 *
 * **不许静止**（成片闸门 check-film.py F3/F3-chapters：任意 6 帧窗口的
 * mean abs diff 必须 >= 0.006，否则 input 章最长静止 > 20 帧就判红）。所以整章有四层
 * 同时运动的「保底运动」：
 *   1. 打字机：frame 8→110 逐字揭示 idea 全文，末尾带 2 帧亮/2 帧暗的 accent caret
 *   2. 背景光扫：一条低透明度 accent/蓝渐变从左向右匀速扫过（整章不停，150 帧全程有变化）
 *   3. 内容整体缓升：整块内容 translateY 0 → -10 px（150 帧线性，逐帧在动）
 *   4. 顶部 2 px 进度线：宽度 = frame/150 × 全宽（逐帧变宽）
 * 文字停下来的 110–150 帧由「计时器从 0:00 走到 4:22」（112→132）+ 三条回执
 * （132 / 138 / 144 逐条出现）+ 光扫 + 缓升接手，保证没有 20 帧以上的冻结。
 *
 * 数据来源与逐级回退（**不许印 0 / undefined** —— 缺的一律不渲染）：
 *   1. `props.receipt`（video/public/showcase/run-receipt.json，schema pcb-auto.run-receipt/1）
 *   2. `reel.board.facts` + `reel.board`（旧 props 没有 receipt 时的退路）
 *   3. `replay.facts` / `replay.idea`（回放 JSON 里同一跑的读数）
 *   4. 还缺就整行/整块不画
 * 所有数字先 `Number()` 再 `Number.isFinite` 判定；`0 DRC ERRORS` 是**真读数**，不是缺省值。
 * `GERBER 119.7 KB` 由 `receipt.fab.gerberBytes / 1024` 现算（122558 → 119.7），不是写死的。
 *
 * 字体：中文只能用 F.sans（YaHei = public/fonts/sub-regular.ttf）；
 * F.mono（ConsolaLocal）是 Consolas 子集，没有汉字，会渲染成方框。
 * 本章新增的中文字符只有 idea 原文（已用 fontTools 核过 cmap 覆盖，见 _scratch/w1/check-fonts.py）。
 */
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { F } from '../lib/layers.jsx';
import { C, clamp, easeOut, prog } from '../lib/theme.js';

const SHADOW = '0 2px 16px rgba(0,0,0,0.94), 0 0 52px rgba(0,0,0,0.78)';

const CHAPTER_FRAMES = 150;
const TYPE_FROM = 8;
const TYPE_TO = 110;
const CLOCK_FROM = 112;
const CLOCK_TO = 132;
const RECEIPT_FRAMES = [132, 138, 144];

/** 全片一致的六段编号（与 Board/Modeling/Sim 章的章内 kicker 同一套）。 */
const STAGES = ['01 IDEA', '02 PCB', '03 SHELL', '04 ASSEMBLY', '05 SIM', '06 REPLAY'];

/** idea 里的关键词：只换颜色/字重，**不增删任何字符**。 */
const KEYWORD_RE = /(ESP32-S3|MAX98357A|MPU6050|Type-C|I2S|USB|PTT)/;
const KEYWORDS = new Set(['ESP32-S3', 'MAX98357A', 'MPU6050', 'Type-C', 'I2S', 'USB', 'PTT']);
const PART_KEYWORDS = new Set(['ESP32-S3', 'MAX98357A', 'MPU6050']);

// ── 小型数值工具（都是纯函数，避免 undefined/NaN 漏到画面）─────────────────
const fin = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const int0 = (v) => {
  const n = fin(v);
  return n === null ? null : Math.round(n);
};
const str0 = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const clockFmt = (sec) => {
  const t = Math.max(0, Math.round(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
const clockFromSec = (v) => {
  const s = fin(v);
  return s === null || s < 0 ? null : clockFmt(s);
};
const clockFromMs = (v) => {
  const ms = fin(v);
  return ms === null ? null : clockFromSec(ms / 1000);
};
const clockLike = (v) => (typeof v === 'string' && /^\d{1,3}:\d{2}$/.test(v.trim()) ? v.trim() : null);
/** "4:22" → 262；不是 m:ss 就返回 null。 */
const clockToSec = (v) => {
  const c = clockLike(v);
  if (!c) return null;
  const [m, s] = c.split(':').map(Number);
  return m * 60 + s;
};
/** 只接受完整 ISO 时间串（YYYY-MM-DDTHH…），避免把普通字符串截成假日期。 */
const isoDate = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v.trim()) ? v.trim().slice(0, 10) : null);
const fixed1 = (v) => {
  const n = fin(v);
  return n === null ? null : n.toFixed(1);
};

/**
 * 把 receipt → 旧 props 的逐级回退收敛成一个纯函数，TitleCard / EndCard / Input 共用，
 * 免得三处各写一套回退规则然后慢慢漂移。
 */
export const runFacts = (receipt, reel, replay) => {
  const rc = receipt || {};
  const run = rc.run || {};
  const idea = rc.idea || {};
  const gates = rc.gates || {};
  const fab = rc.fab || {};
  const rb = rc.board || {};
  const design = rc.design || {};
  const board = (reel && reel.board) || {};
  const bf = board.facts || {};
  const rf = (replay && replay.facts) || {};
  const ri = (replay && replay.idea) || {};

  const ideaText = str0(idea.text) || str0(bf.idea) || str0(ri.text);
  const ideaChars = int0(idea.chars) ?? (ideaText ? Array.from(ideaText).length : null);

  const clock =
    clockLike(run.elapsedClock) || clockFromMs(run.elapsedMs) || clockFromSec(bf.elapsedSec) || clockFromMs(rf.elapsedMs) || null;
  // 计时器动画用的秒数：先取能对上的 m:ss，再用毫秒/秒换（262.244 → 262 → "4:22"）。
  const elapsedSec =
    clockToSec(run.elapsedClock) ??
    (fin(run.elapsedMs) !== null ? fin(run.elapsedMs) / 1000 : null) ??
    fin(bf.elapsedSec) ??
    (fin(rf.elapsedMs) !== null ? fin(rf.elapsedMs) / 1000 : null);

  const components = int0(run.components) ?? int0(rb.componentCount) ?? int0(board.componentCount);
  const connections = int0(run.connections) ?? int0(bf.connections) ?? int0(rf.connections);
  const errors = int0(run.errors) ?? int0(bf.drcLeaves) ?? int0(rf.drcLeafCount);
  const warns = int0(run.warns) ?? int0(rf.warnCount);

  const gatesPassed = int0(gates.passed);
  const gatesTotal = int0(gates.total);
  const gateNames = Array.isArray(gates.names) ? gates.names : [];
  // 「fabcheck PASS」只有 receipt 里真的有这条闸门且整跑 exitCode=0 才敢写。
  const fabcheckPass = gateNames.includes('fabcheck') && fin(gates.exitCode) === 0;

  const gerberBytes = fin(fab.gerberBytes);
  const gerberKb = gerberBytes === null ? null : (gerberBytes / 1024).toFixed(1);

  const exportsOk = int0(rb.exportsOk) ?? int0(bf.exportsOk) ?? int0(rf.exportsOk);
  const exportsTotal = int0(rb.exportsTotal) ?? int0(rf.exportsTotal);

  // 设计名用板子 JSON 里的可读名（"ESP32S3 Wireless Mic V6a V4"）；receipt 里的是下划线机器名，只当退路。
  const designName = str0(board.name) || str0(design.name);
  const runDate = isoDate(run.generatedAt);

  return {
    ideaText,
    ideaChars,
    clock,
    elapsedSec,
    components,
    connections,
    errors,
    warns,
    gatesPassed,
    gatesTotal,
    fabcheckPass,
    gerberKb,
    exportsOk,
    exportsTotal,
    // 收尾卡用的板级读数（receipt.board 优先，回退 reel.board）
    designName,
    runDate,
    parts: int0(rb.componentCount) ?? components,
    netCount: int0(rb.netCount) ?? int0(board.netCount),
    routedNetCount: int0(rb.routedNetCount) ?? int0(board.routedNetCount),
    layerCount: int0(rb.layerCount) ?? int0(board.layerCount),
    trackLengthMm: fixed1(rb.trackLengthMm) ?? fixed1(board.trackLengthMm),
    drillCount: int0(rb.drillCount) ?? int0(board.drillCount),
    drcLeaves: int0(rb.drcLeaves) ?? int0(bf.drcLeaves),
    // 分母为 0 时（真实的 0 处 DRC）不许写 0/0 比率，只写 `0 DRC LEAVES`。
    drcTotal: int0(rb.drcTotal),
  };
};

/**
 * 一行「回执」：数字用 ink，单位/名词用 dim，分隔符 dim2。
 * pieces 里为 null 的条目直接丢掉；整行没有可用条目时返回 null（不画空行、不印 0）。
 */
export const FactLine = ({ pieces, size = 44, color = C.ink, letterSpacing = '0.02em' }) => {
  const live = (pieces || []).filter((p) => p && p.value !== null && p.value !== undefined && p.value !== '');
  if (!live.length) return null;
  const nodes = [];
  live.forEach((p, i) => {
    if (i > 0) {
      nodes.push(
        <span key={`sep-${i}`} style={{ color: C.dim2 }}>
          {' · '}
        </span>,
      );
    }
    nodes.push(
      <span key={`piece-${i}`}>
        {p.pre ? <span style={{ color: C.dim }}>{`${p.pre} `}</span> : null}
        <span style={{ color: p.color || color }}>{String(p.value)}</span>
        {p.label ? <span style={{ color: C.dim }}>{` ${p.label}`}</span> : null}
      </span>,
    );
  });
  return (
    <div style={{ fontFamily: F.mono, fontSize: size, lineHeight: 1.35, letterSpacing, color }}>{nodes}</div>
  );
};

/**
 * idea 原文：整段先按字符拆开、按关键词定颜色，再按揭示进度改每个字的 opacity。
 * 为什么不用「slice 出前缀」：slice 会让换行位置逐帧变化（长英文词被挤到下一行），
 * 画面会抖；整段常驻 + 逐字点亮，布局从第 0 帧就是固定的。
 */
const IdeaText = ({ text, revealed, caretOn, caretFrame }) => {
  const chars = React.useMemo(() => Array.from(text), [text]);
  const colors = React.useMemo(() => {
    const out = new Array(chars.length);
    let at = 0;
    (text.split(KEYWORD_RE) || []).forEach((part) => {
      const isKw = KEYWORDS.has(part);
      const color = isKw ? (PART_KEYWORDS.has(part) ? C.ink : C.accent) : C.dim;
      for (let i = 0; i < part.length && at < out.length; i += 1, at += 1) out[at] = { color, bold: isKw };
    });
    while (at < out.length) {
      // 理论上不会发生；兜底保证每个字都有样式，不出现 undefined。
      out[at] = { color: C.dim, bold: false };
      at += 1;
    }
    return out;
  }, [chars.length, text]);

  // caret 只亮 2 帧、暗 2 帧（frame 奇数/偶数切换），打字结束后继续闪到计时器接管。
  const blinkOn = Math.floor(caretFrame / 2) % 2 === 0;
  const caret = caretOn && blinkOn ? (
    <span
      style={{
        display: 'inline-block',
        width: 4,
        height: 42,
        marginLeft: 3,
        verticalAlign: '-7px',
        background: C.accent,
        borderRadius: 1,
      }}
    />
  ) : null;

  return (
    <div
      style={{
        fontFamily: F.sans,
        fontSize: 40,
        lineHeight: 1.5,
        color: C.dim,
        letterSpacing: '0.01em',
        wordBreak: 'break-word',
      }}
    >
      {revealed === 0 ? caret : null}
      {chars.map((ch, i) => (
        <React.Fragment key={i}>
          <span
            style={{
              opacity: i < revealed ? 1 : 0,
              color: colors[i] ? colors[i].color : C.dim,
              fontWeight: colors[i] && colors[i].bold ? 700 : 400,
            }}
          >
            {ch}
          </span>
          {i === revealed - 1 ? caret : null}
        </React.Fragment>
      ))}
    </div>
  );
};

export const InputChapter = ({ receipt, reel, replay }) => {
  const frame = useCurrentFrame();
  const f = runFacts(receipt, reel, replay);

  // ── 保底运动 ①②③④（见文件头注释）─────────────────────────────────────
  const chapterIn = clamp(prog(frame, 0, 8));
  const rise = -10 * clamp(prog(frame, 0, CHAPTER_FRAMES)); // 整块内容持续缓升
  const progress = clamp(prog(frame, 0, CHAPTER_FRAMES)); // 顶部进度线 0→1
  // 背景光扫：整章匀速横移，保证文字静止的帧里画面也在变（F3 的 6 帧窗口判据）。
  // 幅度/速度是量出来的：实测最弱窗口 d6≈0.0113（阈值 0.006），留了 ~1.9× 余量给二次编码。
  const sheenPos = -90 + 320 * clamp(frame / CHAPTER_FRAMES);

  // ── 打字机 ────────────────────────────────────────────────────────────
  const typeP = clamp(prog(frame, TYPE_FROM, TYPE_TO));
  const revealed = f.ideaText ? Math.min(Array.from(f.ideaText).length, Math.floor(typeP * Array.from(f.ideaText).length)) : 0;
  const caretOn = frame >= TYPE_FROM - 2 && frame <= CLOCK_TO;

  // ── 计时器 0:00 → 4:22（112→132）─────────────────────────────────────
  const clockP = clamp(prog(frame, CLOCK_FROM, CLOCK_TO));
  const clockSec = f.elapsedSec === null ? null : Math.round(f.elapsedSec * easeOut(clockP));
  const clockText = clockSec === null ? null : clockFmt(clockSec);
  const showClock = clockText !== null && frame >= CLOCK_FROM;

  const meta =
    f.ideaChars !== null ? `ONE IDEA · ${f.ideaChars} CHARACTERS · AS TYPED` : 'ONE IDEA · AS TYPED';

  const partPieces = [
    f.components !== null ? { value: f.components, label: 'PARTS' } : null,
    f.connections !== null ? { value: f.connections, label: 'CONNECTIONS' } : null,
  ];
  const drcPieces = [
    f.errors !== null ? { value: f.errors, label: 'DRC ERRORS' } : null,
    f.warns !== null ? { value: f.warns, label: 'WARNINGS', color: C.amber } : null,
  ];
  const gatesKnown = f.gatesPassed !== null && f.gatesTotal !== null && f.gatesTotal > 0;
  const gatePieces = [
    gatesKnown ? { value: `${f.gatesPassed}/${f.gatesTotal}`, label: 'INDEPENDENT GATES' } : null,
    f.gerberKb !== null ? { pre: 'GERBER', value: f.gerberKb, label: 'KB' } : null,
    // receipt 没有闸门读数时，退到「导出文件数」——仍然是这一跑的真分母，不编造通过率。
    !gatesKnown && f.exportsOk !== null && f.exportsTotal !== null && f.exportsTotal > 0
      ? { value: `${f.exportsOk}/${f.exportsTotal}`, label: 'FILES EXPORTED' }
      : null,
  ];

  return (
    <AbsoluteFill style={{ background: `radial-gradient(120% 90% at 50% 12%, #0C1728 0%, ${C.bg} 58%, #010308 100%)` }}>
      {/* 保底运动②：低透明度光扫。它不承载信息，只保证整章没有「画面完全不动」的窗口。 */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(104deg, rgba(46,211,160,0) 26%, rgba(46,211,160,0.19) 46%, rgba(77,184,255,0.14) 60%, rgba(77,184,255,0) 78%)',
          backgroundSize: '220% 220%',
          backgroundPosition: `${sheenPos}% 50%`,
        }}
      />

      {/* 保底运动④：顶部 2 px 进度线，宽度 = frame/150。
          它放在「内容缓升」层之外（固定 y=190），否则整块 -10px 位移会把它顶到安全区外。 */}
      <div style={{ position: 'absolute', left: 86, right: 86, top: 190, height: 2, background: C.dim2, opacity: 0.55 }}>
        <div style={{ width: `${progress * 100}%`, height: 2, background: C.accent }} />
      </div>

      {/* 内容层：整块 0→1 淡入（8 帧）+ 全章缓升 -10 px（保底运动③） */}
      <div style={{ position: 'absolute', inset: 0, opacity: chapterIn, transform: `translateY(${rise}px)` }}>
        {/* 1. 章首 kicker：01 / 06 · INPUT + 输入规格（36 px） */}
        <div style={{ position: 'absolute', left: 86, right: 86, top: 226, textShadow: SHADOW }}>
          <div style={{ fontFamily: F.mono, fontSize: 36, letterSpacing: '0.14em', color: C.accent }}>01 / 06 · INPUT</div>
          {f.ideaText ? (
            <div style={{ fontFamily: F.mono, fontSize: 36, letterSpacing: '0.04em', color: C.dim, marginTop: 10 }}>{meta}</div>
          ) : null}
        </div>

        {/* 2. idea 原文全文（打字机 40 px，数据里的字一个不改） */}
        {f.ideaText ? (
          <div style={{ position: 'absolute', left: 86, right: 86, top: 380, textShadow: SHADOW }}>
            <IdeaText text={f.ideaText} revealed={revealed} caretOn={caretOn} caretFrame={frame} />
          </div>
        ) : null}

        {/* 3. 回执：计时器 110 px，112→132；三条回执 132 / 138 / 144 逐条出现（44 px） */}
        <div style={{ position: 'absolute', left: 86, right: 86, top: 820, textShadow: SHADOW }}>
          {showClock ? (
            <div style={{ opacity: easeOut(prog(frame, CLOCK_FROM, CLOCK_FROM + 5)) }}>
              <div style={{ fontFamily: F.mono, fontSize: 110, fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em', color: C.accent }}>
                {clockText}
              </div>
              <div style={{ fontFamily: F.mono, fontSize: 36, letterSpacing: '0.06em', color: C.dim, marginTop: 12 }}>
                WALL TIME · SINGLE RUN · NOT TIME-LAPSE
              </div>
            </div>
          ) : null}
          <div style={{ opacity: easeOut(prog(frame, RECEIPT_FRAMES[0], RECEIPT_FRAMES[0] + 6)), marginTop: 20 }}>
            <FactLine pieces={partPieces} size={44} />
          </div>
          <div style={{ opacity: easeOut(prog(frame, RECEIPT_FRAMES[1], RECEIPT_FRAMES[1] + 6)), marginTop: 16 }}>
            <FactLine pieces={drcPieces} size={44} />
          </div>
          {/* 39 个等宽字符：44 px 会超出 908 px 可用宽，单行降到 40 px（实测宽度见 _scratch/w1/pixel-gate.py 的 bbox） */}
          <div style={{ opacity: easeOut(prog(frame, RECEIPT_FRAMES[2], RECEIPT_FRAMES[2] + 6)), marginTop: 16 }}>
            <FactLine pieces={gatePieces} size={40} />
          </div>
        </div>

        {/* 4. 阶段条：六段编号 36 px，两行三列；当前段（IDEA）点亮。bottom=300（安全区） */}
        <div style={{ position: 'absolute', left: 86, right: 86, bottom: 300 }}>
          <div style={{ display: 'flex', gap: 12, marginBottom: 20 }}>
            {STAGES.slice(0, 3).map((label, i) => (
              <StageBlock key={label} label={label} active={i === 0} />
            ))}
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            {STAGES.slice(3).map((label) => (
              <StageBlock key={label} label={label} active={false} />
            ))}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

/** 阶段条的一格：一根 3 px 顶线 + 36 px 编号。 */
const StageBlock = ({ label, active }) => (
  <div style={{ flex: 1 }}>
    <div style={{ height: 3, background: active ? C.accent : C.dim2, marginBottom: 10 }} />
    <div style={{ fontFamily: F.mono, fontSize: 36, letterSpacing: '0.04em', color: active ? C.ink : C.faint }}>{label}</div>
  </div>
);
