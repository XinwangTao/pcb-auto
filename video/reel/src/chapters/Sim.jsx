/**
 * 嵌入式仿真章（装好之后它真的跑起来）。
 *
 * 素材是 `esp32s3-mic-sim/video-material/stage-en/stage-en.mp4` 里 **7.05 s → 33.52 s** 那一段
 * （页面加载/setup 的 7 秒已剪掉）：固件跑在 wasm 仿真器上，真实语音喂进去，
 * 每次 ASR 读数（heard / score / led）都来自 capture 的 `results[]`，字幕在
 * `feedN_got` 那一帧出现 —— 不做「假装识别成功」的演出。
 *
 * 三条必须在画面里说清的事实（这一版把它们提到 36px，之前 14–15px 在手机上不存在）：
 *   1. 仿真是 **0.715×**（capture.json 的 `emuRate.duringTakeEchoRate`），不是实时；
 *   2. 这是**仿真器**，不是真机：本仓库**没有**做过实体样机；
 *   3. 固件本身是真的（REAL FIRMWARE）。
 *
 * 口径修正（2026-11-30，这一条曾被剪掉还倒过来写）：
 * 一次真实 capture 喂了 **5 条**语音 —— 4 条命中词表、1 条词表外（score 0.47 < 阈值 0.62，
 * 固件**正确拒绝**）。这条拒绝是本章最强的鲁棒性证据，之前被剪掉，右上角还写成
 * 「3 RECOGNISED · 0 REJECTED」。现在读数分两个口径、都从 `sim.json` 取：
 *   · `capture.*` = 这次 capture 的全量（feeds / recognised / rejected）
 *   · `shown.*`   = 片子里真的播出来的（feeds）
 * 旧的 `plan.recognised / plan.rejected` **不再**当全量用（那是「片子里放了几条」，
 * 不是「capture 跑了几条」，两者差的就是被剪掉的那条拒绝）。
 * 缺字段时对应的那一段**不写** —— 宁可留白，也不拿 0 冒充「没有拒绝」。
 *
 * 渲染顺序（2026-11-30 修）：视频 → 底部压暗 → 文字。以前压暗画在文字之后，
 * 底部 22% 处 alpha 0.30–0.78，把免责和读数自己压暗了（实测 `EMULATOR 0.715×`
 * 对比度只有 1.46，等于不可见）。
 *
 * 字号/安全区（手机 390 CSS px = 0.361 缩放）：读数 ≥44px、免责/单位 ≥36px、
 * 章节 kicker 36px；所有元素收进 y ∈ [200, 1620]，不留贴边文字。
 */
import React, { useMemo } from 'react';
import { AbsoluteFill, OffthreadVideo, staticFile, useCurrentFrame } from 'remotion';
import { F } from '../lib/layers.jsx';
import { C, clamp, prog } from '../lib/theme.js';

const SHADOW = '0 2px 16px rgba(0,0,0,0.94), 0 0 52px rgba(0,0,0,0.78)';
const FS = { kicker: 36, body: 52, note: 36 };

const Kicker = ({ children, style }) => (
  <div style={{ fontFamily: F.mono, fontSize: FS.kicker, letterSpacing: '0.12em', ...style }}>{children}</div>
);

/** 只把「有限数」当数：缺字段 ≠ 0（旧 schema 没有 capture/shown，不能凭 0 下结论）。 */
const finite = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export const SimChapter = ({ plan, frames }) => {
  const frame = useCurrentFrame();
  const events = (plan && plan.events) || [];
  const total = frames || (plan && plan.frames) || 1;
  const emuRate = finite(plan && plan.disclaimers ? plan.disclaimers.emuRate : null);

  // 两级口径：capture = 全量，shown = 本片真的放出来的
  const capture = plan && plan.capture && typeof plan.capture === 'object' ? plan.capture : null;
  const shown = plan && plan.shown && typeof plan.shown === 'object' ? plan.shown : null;
  const thr = finite(plan && plan.threshold);
  const voice = plan && plan.voice && typeof plan.voice === 'object' ? plan.voice : null;

  // 计数条：**一行**，三段各自独立，缺数据的那段不出现。
  // 旧 props（没有 capture/shown）⇒ 这一行整体不出现，而不是退回那个错口径。
  const counterParts = [];
  const capFeeds = capture ? finite(capture.feeds) : null;
  const shownFeeds = shown ? finite(shown.feeds) : null;
  if (capFeeds > 0 && shownFeeds != null) counterParts.push(`${shownFeeds}/${capFeeds} FEEDS`);
  const capRecognised = capture ? finite(capture.recognised) : null;
  const capRejected = capture ? finite(capture.rejected) : null;
  if (capRecognised != null) counterParts.push(`${capRecognised} RECOGNISED`);
  if (capRejected != null) counterParts.push(`${capRejected} CORRECTLY REJECTED`);

  // 当前 / 最近一次 ASR 事件：用「已经发生的事件里最后一个」当读数，未到第一条时显示 waiting
  const idx = useMemo(() => {
    let k = -1;
    for (let i = 0; i < events.length; i += 1) if (frame >= Number(events[i].frame)) k = i;
    return k;
  }, [events, frame]);
  const cur = idx >= 0 ? events[idx] : null;
  const since = cur ? frame - Number(cur.frame) : 999;
  const flash = cur ? clamp(1 - since / 18) : 0;
  const isReject = cur && cur.kind === 'reject';
  const score = cur ? finite(cur.score) : null;
  const thrText = thr != null && thr > 0 ? `BELOW ${thr.toFixed(2)}` : 'BELOW THRESHOLD';

  const fade = clamp(Math.min(prog(frame, 0, 8), 1 - prog(frame, total - 10, total)));

  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <OffthreadVideo
        src={staticFile('showcase/sim.mp4')}
        muted
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
      />

      {/* 底部压暗：画在视频之后、文字之前。压暗是给文字垫底的，不能盖在文字上。 */}
      <AbsoluteFill style={{ pointerEvents: 'none', background: 'linear-gradient(to top, rgba(1,3,8,0.82) 0%, rgba(1,3,8,0.34) 26%, transparent 44%)', opacity: fade }} />

      {/* 顶部章节标签 + 口径计数（一行） */}
      <div style={{ position: 'absolute', left: 56, right: 56, top: 200, opacity: fade, textShadow: SHADOW }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ width: 14, height: 14, background: C.accent, display: 'block' }} />
          <Kicker style={{ color: C.accent }}>05 · SIMULATION</Kicker>
        </div>
        {counterParts.length ? (
          <Kicker style={{ color: C.dim, marginTop: 14, letterSpacing: '0.02em' }}>{counterParts.join(' · ')}</Kicker>
        ) : null}
      </div>

      {/* 底部：ASR 读数（真值来自 capture.json）——一行大字 + 一行脚注 */}
      <div style={{ position: 'absolute', left: 56, right: 56, bottom: 560, opacity: fade, textShadow: SHADOW }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
          {events.map((e, i) => (
            <span
              key={e.index}
              style={{
                width: i <= idx ? 28 : 10,
                height: 4,
                background: i <= idx ? (e.kind === 'reject' ? C.amber : C.accent) : 'rgba(147,161,192,0.28)',
                display: 'block',
              }}
            />
          ))}
        </div>
        <div
          style={{
            fontFamily: F.mono,
            fontSize: FS.body,
            color: cur ? C.ink : C.dim,
            letterSpacing: '0.01em',
            transform: `translateY(${(1 - clamp(flash)) * 6}px)`,
          }}
        >
          {cur
            ? isReject
              ? `NO-MATCH${score != null ? ` · ${score.toFixed(2)}` : ''}`
              : `heard = ${cur.word}`
            : 'waiting for voice…'}
        </div>
        <div style={{ fontFamily: F.mono, fontSize: FS.note, color: C.dim, marginTop: 12, letterSpacing: '0.02em' }}>
          {cur
            ? isReject
              ? `${thrText} · FIRMWARE REJECTED → ${cur.heardOk ? 'PASS' : 'MISS'}`
              : `score ${Number(cur.score).toFixed(2)} · ${Number(cur.durMs)} ms · LED ${Number(cur.led)} · ${cur.heardOk ? 'PASS' : 'MISS'}`
            : '\u00A0'}
        </div>
      </div>

      {/* 右下：三条免责（真机/实时/语音来源）——整章常驻，36px、高对比色。
          这三条不是装饰，是这条片子在仿真段唯一能被检验的诚实性声明。 */}
      <div style={{ position: 'absolute', right: 56, bottom: 300, opacity: fade, textAlign: 'right', textShadow: SHADOW }}>
        <div style={{ fontFamily: F.mono, fontSize: FS.note, color: C.ink, letterSpacing: '0.02em', lineHeight: 1.5 }}>
          {`REAL FIRMWARE · ${emuRate != null && emuRate > 0 ? `${emuRate.toFixed(3)}× EMULATOR` : 'EMULATOR'} · NOT REALTIME`}
        </div>
        <div style={{ fontFamily: F.mono, fontSize: FS.note, color: C.ink, marginTop: 6, letterSpacing: '0.02em' }}>
          NO PHYSICAL PROTOTYPE WAS BUILT
        </div>
        {voice && voice.engine ? (
          <div style={{ fontFamily: F.mono, fontSize: FS.note, color: C.dim, marginTop: 6, letterSpacing: '0.02em' }}>
            {`VOICE = ${String(voice.engine).toUpperCase()} TTS${voice.voice ? ` (${voice.voice})` : ''}`}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
