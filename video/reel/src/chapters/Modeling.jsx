/**
 * AI 建模章 —— **全程在动，不是图片切换**。
 *
 * 素材（都是真的，来源见 `modeling.json` / `modeling-video.json`）：
 *   · 36 张「每建完一个特征就拍一张」的 SolidWorks 等轴测渲染（1792×1066）
 *   · 2 段**真实操作录屏**（从 25 分钟 modeling 录屏里挑的两段连续动作；
 *     编码倍速从 `video.segments[].speed`（无则 `video.speed`）读，**不在文案里写死**）
 *   · 24 帧 360° 环绕 + 4 张成品角度
 *
 * 为什么这么拼：实测那 25 分钟里 90% 的帧完全静止（SolidWorks 在算，画面不动），
 * 直接剪就是「冻住 + 偶尔跳一下」；而纯静帧拼又是 PPT。
 * 所以这一章用**运动设计**把真实素材连成视频流：
 *   1. 全章一条连续的相机推近（1.00 → 1.07），任何一帧都在变
 *   2. 相邻特征之间是 4 帧**交叉溶解**（不是硬切），并且每张图带 ±0.7° 的缓动倾角
 *   3. 体积读数在两个特征之间**逐帧补间**（数字自己在跑，不是整块跳）
 *   4. 中间插两段**真实录屏**，证明「这不是渲染图，是一台真 CAD 在动」
 *   5. 收尾 24 帧环绕连续转
 *
 * 字号/安全区（2026-11-30 修，实测依据）：
 *   画布 1080 宽 → 手机约 390 CSS px（缩放 0.361）。数字读数提到 64px（23 CSS px）、
 *   说明行 ≥36px（13 CSS px）、kicker 36px；所有元素收进 y ∈ [200, 1620]。
 *   同时**删掉每 0.2 s 就换一次的特征名**（36 个特征 × 6 帧；实测 0.3 s/个也读不完，
 *   留着只是闪动的文字噪声）—— 这一章的信息改成「体积在涨 + 特征计数在涨」。
 *
 * 帧表纪律：`buildModelingTimeline()` 是唯一真源，**章长必须等于帧表总帧数**
 * （旧 bug：组件把 live 段按 `lives[11]` 传、帧表按 `lives[k]` 读，两段真实录屏
 * 一帧都没插进去，于是 `Sequence` 长度 462 而帧表只有 372，差的帧全部冻结）。
 * 现在两条都钉住：帧表两种形状都认（见 `lib/modelingTimeline.js`），
 * 且下面有一条硬断言 —— 章长≠帧表总帧数就直接抛错，不允许「静默渲出冻结帧」。
 */
import React from 'react';
import { AbsoluteFill, Img, OffthreadVideo, staticFile, useCurrentFrame } from 'remotion';
import { F } from '../lib/layers.jsx';
import { C, clamp, mm, prog } from '../lib/theme.js';

const SHADOW = '0 2px 16px rgba(0,0,0,0.94), 0 0 52px rgba(0,0,0,0.78)';
const CARD_W = 1000;
const CARD_H = Math.round((CARD_W * 686) / 1152);
const FS = { kicker: 36, body: 44, note: 36, big: 64 };

// 帧表与常量来自共用模块（和素材准备脚本同一份，见 lib/modelingTimeline.js）
import { buildModelingTimeline, DISSOLVE, ORBIT_PER_IMG, LIVE_HOLD, STEP_HOLD, LIVE_AFTER_STEP } from '../lib/modelingTimeline.js';

const Kicker = ({ children, style }) => (
  <div style={{ fontFamily: F.mono, fontSize: FS.kicker, letterSpacing: '0.12em', ...style }}>{children}</div>
);

const ease = (t) => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};

export const ModelingChapter = ({ modeling, frames }) => {
  const frame = useCurrentFrame();
  const iso = modeling || {};
  const vid = iso.video || {};
  const liveClipSrc = 'showcase/modeling-real.mp4';

  const steps = (iso.plan || []).filter((it) => it.kind === 'step');
  const orbits = (iso.plan || []).filter((it) => it.kind === 'orbit');
  // 成品角度（kind='final'）在旧清单里**从来没被渲染过**（帧表只排 step/orbit），所以
  // 旧 props 的章长（462）里不含它们。为了「旧 props 仍能原样渲出来」，这里按清单形状
  // 决定：plan 里**任何一项带 hold** ⇒ 新清单（含 final）；一项都没有 ⇒ 旧清单（忽略 final，
  // 与旧行为一致）。新清单由 prepare-modeling 生成，每项都显式带 hold。
  const planItems = iso.plan || [];
  const hasAnyHold = planItems.some((it) => Number(it.hold) > 0);
  const finals = hasAnyHold ? planItems.filter((it) => it.kind === 'final') : [];
  // 录屏段：按**保留特征**的位置插（帧表的 LIVE_AFTER_STEP）；数组形状喂给帧表，
  // 帧表两种形状都认（对象 {[stepIdx]:seg} 与数组 [seg0,seg1]）。以前这里写 lives[11]/
  // lives[29]，而帧表按 lives[k] 读数组下标 → 两段录屏一帧都没进过时间线。
  const liveSegs = (vid.segments || []).filter((s) => Number(s.frames) > 0).slice(0, LIVE_AFTER_STEP.length);

  // ── 体积读数：目标（建模前的规格）与实测（SolidWorks 量出来的）──────────
  // 目标来自 sw-ai-modeling run 的 `-ExpectVolume`（**建模之前**就定下），实测来自
  // `finalVolumeMm3`。两个数都不写死：字段缺就当没测过，画面上不出现这个数。
  // `plan` 在旧 schema 里是数组（新 schema 仍保留数组形态），所以目标既可能是
  // 顶层字段，也可能是与 plan 并列的对象；两边都认，取第一个有限正数。
  const planObj = iso.plan && !Array.isArray(iso.plan) ? iso.plan : {};
  const posNum = (...vals) => {
    for (const v of vals) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return 0;
  };
  const lastStep = steps.length ? steps[steps.length - 1] : null;
  const targetMm3 = posNum(planObj.targetMm3, iso.targetMm3, iso.planTargetMm3, iso.spec && iso.spec.targetMm3, iso.volumeTargetMm3);
  const finalMm3 = posNum(iso.finalVolumeMm3, lastStep && lastStep.volumeMm3);
  const deltaPct = (() => {
    const raw = planObj.deltaPct != null ? planObj.deltaPct : iso.deltaPct;
    if (raw != null && Number.isFinite(Number(raw))) return Number(raw);
    if (targetMm3 > 0 && finalMm3 > 0) return ((finalMm3 - targetMm3) / targetMm3) * 100;
    return null;
  })();
  const fmtDelta = (p) => `${p >= 0 ? '+' : ''}${p.toFixed(4)}%`;
  // 去重统计：`modeling.distinctSteps`（prepare-modeling 写入）。**只在数据里有这个字段时**
  // 才写这句话 —— 旧 props 没有它，就不能替它编一个「36 张都不同」。
  const distinctSteps = posNum(iso.distinctSteps);

  const tl = buildModelingTimeline(steps, liveSegs, orbits, finals);
  const chapterFrames = Number(frames);
  // ── 硬断言（这次事故的防复发点）────────────────────────────────────────
  // 章长（Sequence 的 durationInFrames，来自 props 的 chapter.totalFrames）必须等于
  // 帧表总帧数。不等就意味着「视频要播 N 帧、帧表只排了 M 帧」：多出来的那几十帧
  // 会冻在最后一帧上（实测 d1 ≤ 0.0003），而渲染不会报任何错。宁可渲染失败。
  if (Number.isFinite(chapterFrames) && chapterFrames > 0 && Math.round(chapterFrames) !== tl.totalFrames) {
    const liveCount = tl.items.filter((i) => i.kind === 'live').length;
    throw new Error(
      `modeling timeline drift: chapter frames=${Math.round(chapterFrames)} but buildModelingTimeline()=${tl.totalFrames} ` +
        `(steps=${steps.length} [hold=${STEP_HOLD} 缺省] + live ${liveCount} × ${LIVE_HOLD} + orbits=${orbits.length} + finals=${finals.length}). ` +
        '数据 chapter.totalFrames 与帧表不一致——多出的帧会冻结；先重生成 modeling-video.json / modeling.json 再渲染。',
    );
  }
  const total = tl.totalFrames;
  const cur = tl.items.find((it) => frame >= it.from && frame < it.to) || tl.items[tl.items.length - 1];

  // ── 全章底噪运动（压到很小，别和逐项镜头打架）───────────────────────
  // 这一层只负责「全片有一条连续的呼吸」：推近 ≤3%、倾角 ±0.4°。真正让每一段
  // 都被闸门量到的是下面**逐项的 pan/zoom**（每项 90–135 px 横移）。
  const t = clamp(frame / Math.max(1, total - 1));
  const camScale = 1 + 0.03 * ease(t);
  const camTilt = -0.4 + 0.8 * Math.sin(Math.PI * t);
  const camShiftY = -3 + 6 * t;

  // 段内进度（溶解、倾角抖动用）
  const segP = clamp((frame - cur.from) / Math.max(1, cur.to - cur.from));
  const segFrames = cur.to - cur.from;

  // ── 当前要显示的两层：上一层做溶解淡出，当前层淡入 ───────────────────
  const idx = tl.items.indexOf(cur);
  const prev = idx > 0 ? tl.items[idx - 1] : null;
  // 第一个特征没有「上一层」，不能从 0 溶解进来（否则章首那一帧只剩背景，
  // 实测整帧均值 5.65/255 被闸门判成近黑帧）。所以 idx===0 直接全不透明。
  const dis = cur.kind === 'step' ? (idx === 0 ? 1 : clamp((frame - cur.from) / DISSOLVE)) : 1;
  const prevOpacity = cur.kind === 'step' ? 1 - dis : 0;

  // ── 体积读数补间：跨特征时数字自己在跑 ──────────────────────────────
  const volNow = (() => {
    if (cur.kind === 'orbit') return finalMm3;
    if (cur.kind === 'live') return Number(prev && prev.step ? prev.step.volumeMm3 : 0);
    const a = Number(cur.step && cur.step.volumeMm3) || 0;
    const b = Number(prev && prev.step ? prev.step.volumeMm3 : a) || a;
    return b + (a - b) * ease(clamp((frame - cur.from) / Math.max(1, Math.min(DISSOLVE, segFrames))));
  })();

  // 特征序号用**源里的真实 index**（去重后只剩 7 张，但特征还是 36 个里的第几个）：
  // 显示「FEATURE 07 / 36」而不是「FEATURE 01 / 7」，否则观众对不上 SolidWorks。
  const featureTotal = posNum(iso.steps, steps.length);
  const stepNo = cur.kind === 'step' ? posNum(cur.step && cur.step.index, cur.index + 1) : featureTotal;
  // 进度条：只走「特征段」，走完就满（环绕/成品段不再前进）。终点由**实际 hold** 算，
  // 不写死常量 —— 否则改了 hold 进度条会在章末提前满格或者走不满。
  const lastStepItem = [...tl.items].reverse().find((it) => it.kind === 'step');
  const stepSpan = lastStepItem ? lastStepItem.to : total;
  const progress = clamp(frame / Math.max(1, stepSpan));

  // ── 逐项镜头运动（这一版的关键改动）────────────────────────────────────
  // 为什么必须要：素材本身几乎不动。实测 36 张特征图里 29 张是同一张（相邻差 ≤1.5e-4），
  // 两段录屏里 SolidWorks 界面也是静的（鼠标不动）。只靠「全章推近 7%」时，闸门量到
  // 的 d6 ≈ 0.0005 → 被判「死气 98 帧」。所以每个 item 给一条自己的 pan + zoom：
  //   step  横移 ±65 px（左右交替）、zoom 1.16 → 1.26
  //   final 横移 ±70 px、zoom 1.30 → 1.52
  //   live  横移 ±150 px + 竖移 ±110 px（对角走）、zoom 1.42
  //   orbit 不横移，只做连续推近 1.06 → 1.22（环绕本身在换图，推近再补一层位移）
  // 幅度是**量出来的**，不是拍的（判据 = 整片闸门 F3 的 d6 > 0.006，测在**已编码**的章上）：
  //   横向 ±67px + 微 zoom        → live d6≈0.0048（不够）
  //   横向 ±45px + 推近 24%       → live d6≈0.0028（更差：那段画面是平的）
  //   ±45px + zoom 1.10→1.16      → step d6 最低 0.0061（1.02×，太薄）
  //   ⇒ 按「最薄的几段」逐个抬：step/final/orbit 各加一档，live 用对角平移。
  const PAN = cur.kind === 'step' ? 130 : cur.kind === 'final' ? 140 : cur.kind === 'live' ? 300 : 0;
  const dir = idx % 2 ? 1 : -1; // 左右交替，相邻两项的镜头方向相反
  const panX = PAN ? (segP - 0.5) * PAN * dir : 0;
  // 竖移只在 live 上叠（对角走；横竖同幅时总位移 ≈1.41×）
  const panY = cur.kind === 'live' ? (segP - 0.5) * 220 * -dir : 0;
  const baseZoom = cur.kind === 'step' ? 1.16 : cur.kind === 'final' ? 1.3 : cur.kind === 'live' ? 1.42 : 1.06;
  const zoomSpread = cur.kind === 'step' ? 0.16 : cur.kind === 'final' ? 0.22 : cur.kind === 'live' ? 0.04 : cur.kind === 'orbit' ? 0.22 : 0;
  const itemZoom = baseZoom + zoomSpread * segP;
  // 保证媒体仍完全覆盖卡片：横/竖余量 = (scale-1)*边长/2，必须 ≥ |pan|
  const coverScale = 1 + Math.max((2 * Math.abs(panX)) / CARD_W, (2 * Math.abs(panY)) / CARD_H) + 0.01;
  const safeScale = panX || panY ? Math.max(itemZoom, coverScale) : itemZoom;
  const mediaTransform = `translate(${panX.toFixed(2)}px, ${panY.toFixed(2)}px) scale(${safeScale.toFixed(4)})`;
  const liveSrcFrame = cur.kind === 'live' && cur.live ? Number(cur.live.fromFrame) || 0 : 0;
  const liveSpeed = cur.kind === 'live' ? posNum(cur.live && cur.live.speed, vid.speed) : 0;

  // 「MEASURED」只能标在真实量出来的数上：跨特征的头 DISSOLVE 帧里 volNow 是插值，
  // 那几帧是 TWEENING。orbit 段显示成品实测体积、live 段显示它之前那个特征的实测体积。
  // 连一个体积字段都没有时（旧/残缺数据）一律 TWEENING —— 不把 0.000 说成实测。
  const isMeasured =
    finalMm3 > 0 &&
    (cur.kind === 'orbit' || cur.kind === 'live' || (cur.kind === 'step' && frame >= cur.from + DISSOLVE));

  const fade = 0.5 + 0.5 * clamp(prog(frame, 0, 8));

  return (
    <AbsoluteFill style={{ background: `radial-gradient(120% 80% at 50% 8%, #0C1728 0%, ${C.bg} 58%, #010308 100%)` }}>
      {/* 中部卡片：连续推近 + 缓倾角（全章都在动） */}
      <div
        style={{
          position: 'absolute',
          left: (1080 - CARD_W) / 2,
          top: 408,
          width: CARD_W,
          height: CARD_H,
          border: '1px solid rgba(130,170,255,0.22)',
          background: '#060B14',
          boxShadow: '0 24px 80px rgba(0,0,0,0.55)',
          overflow: 'hidden',
          opacity: fade,
          transform: `translateY(${camShiftY.toFixed(2)}px) rotate(${camTilt.toFixed(3)}deg) scale(${camScale.toFixed(4)})`,
          transformOrigin: '50% 50%',
        }}
      >
        {/* 上一层（溶解淡出）——只在 step 段的头 4 帧出现 */}
        {prev && prev.kind === 'step' && prevOpacity > 0.001 ? (
          <Img
            src={staticFile(prev.step.file)}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', opacity: prevOpacity }}
          />
        ) : null}
        {cur.kind === 'step' ? (
          <Img
            src={staticFile(cur.step.file)}
            style={{
              position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain',
              opacity: dis,
              // pan + zoom：每一项自己的镜头运动（素材是静帧，不靠它闸门量不到位移）；
              // 再叠 ±0.7° 缓动倾角，让静帧也在「呼吸」
              transform: `${mediaTransform} rotate(${(0.7 * Math.sin(Math.PI * segP)).toFixed(3)}deg)`,
            }}
          />
        ) : null}
        {cur.kind === 'live' ? (
          <OffthreadVideo
            src={staticFile(liveClipSrc)}
            startFrom={liveSrcFrame}
            muted
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', transform: mediaTransform }}
          />
        ) : null}
        {cur.kind === 'orbit' ? (
          <Img src={staticFile(cur.orbit.file)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />
        ) : null}
        {cur.kind === 'final' ? (
          <Img
            src={staticFile(cur.final.file)}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', transform: mediaTransform }}
          />
        ) : null}

        {[[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y], i) => (
          <div
            key={i}
            style={{
              position: 'absolute', width: 24, height: 24, left: x ? CARD_W - 24 : 0, top: y ? CARD_H - 24 : 0,
              borderTop: y ? 'none' : '3px solid rgba(46,211,160,0.55)',
              borderBottom: y ? '3px solid rgba(46,211,160,0.55)' : 'none',
              borderLeft: x ? 'none' : '3px solid rgba(46,211,160,0.55)',
              borderRight: x ? '3px solid rgba(46,211,160,0.55)' : 'none',
            }}
          />
        ))}
      </div>

      {/* 暗角：画在卡片之后、**文字之前** —— 它给画面收边，不能把 HUD 文字一起压暗。 */}
      <AbsoluteFill style={{ pointerEvents: 'none', background: 'radial-gradient(120% 92% at 50% 46%, transparent 44%, rgba(1,3,8,0.62) 100%)' }} />

      {/* 顶部 HUD：章节号 + 特征计数 / 录屏 / 环绕状态 */}
      <div style={{ position: 'absolute', left: 56, right: 56, top: 200, opacity: fade, textShadow: SHADOW }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <span style={{ width: 14, height: 14, background: C.accent, display: 'block' }} />
            <Kicker style={{ color: C.accent }}>03 · AI SHELL MODELING</Kicker>
          </div>
          <Kicker style={{ color: C.ink }}>
            {cur.kind === 'orbit'
              ? '360° ORBIT'
              : cur.kind === 'live'
                ? `LIVE SESSION${liveSpeed > 0 ? ` · ${liveSpeed}× ENCODED` : ''}`
                : cur.kind === 'final'
                  ? `FINAL PART${cur.final && cur.final.name ? ` · ${String(cur.final.name).toUpperCase()}` : ''}`
                  : `FEATURE ${String(stepNo).padStart(2, '0')} / ${featureTotal}`}
          </Kicker>
        </div>
        <div style={{ marginTop: 20, height: 3, background: 'rgba(130,170,255,0.16)' }}>
          <div style={{ width: `${progress * 100}%`, height: '100%', background: C.accent }} />
        </div>
      </div>

      {/* 底部 HUD：这一步是什么（特征名）+ 体积（逐帧补间）+ 两个口径说明 */}
      <div style={{ position: 'absolute', left: 56, right: 56, bottom: 300, opacity: fade, textShadow: SHADOW }}>
        {/* 特征名可能含中文（`圆角2` / `凸台-拉伸4` / `分割` …），而 `F.mono` 是 ConsolaLocal
            子集（零 CJK），用 mono 会静默回退到系统雅黑。凡可能含 CJK 的字符串用 F.sans。 */}
        <div style={{ fontFamily: F.sans, fontSize: FS.body, color: C.ink, letterSpacing: '0.01em', minHeight: FS.body * 1.2 }}>
          {cur.kind === 'step' ? cur.step.feature : cur.kind === 'final' ? 'FINAL PART' : cur.kind === 'orbit' ? '360° ORBIT' : 'REAL CAD SESSION'}
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, marginTop: 10 }}>
          <span style={{ fontFamily: F.mono, fontSize: FS.big, color: C.accent }}>{volNow.toFixed(3)}</span>
          <span style={{ fontFamily: F.mono, fontSize: FS.body, color: C.dim }}>mm³</span>
        </div>
        <div style={{ fontFamily: F.mono, fontSize: FS.note, color: isMeasured ? C.ink : C.amber, marginTop: 14, letterSpacing: '0.02em' }}>
          {isMeasured ? 'MEASURED BY SOLIDWORKS' : 'TWEENING'}
          {deltaPct != null ? ` · Δ ${fmtDelta(deltaPct)}` : ''}
        </div>
        {/* 目标体积是**建模前**的规格（-ExpectVolume），不是照着建模结果事后凑的；
            没有目标数据时这句话不写 —— 没有分母的断言比空着更糟。 */}
        {targetMm3 > 0 ? (
          <div style={{ fontFamily: F.mono, fontSize: FS.note, color: C.dim, marginTop: 8, letterSpacing: '0.02em' }}>
            {`TARGET ${mm(targetMm3)} SET BEFORE MODELING`}
          </div>
        ) : null}
        {/* 36 个特征里只有 ${distinctSteps} 张渲染真的互不相同（其余在固定机位下是同一张）。
            这句把「为什么片子里只看到几张」讲清楚，同时不虚报成 36 张都放过。
            字号跟其它说明一致（36px），不用 13px —— 13px 在手机上只有 4.7 CSS px。 */}
        {distinctSteps > 0 && featureTotal > 0 ? (
          <div style={{ fontFamily: F.mono, fontSize: FS.note, color: C.dim2, marginTop: 8, letterSpacing: '0.02em' }}>
            {`${featureTotal} FEATURES · ${distinctSteps} DISTINCT RENDERS`}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
