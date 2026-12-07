/**
 * 板子本体：一块 SVG（毫米坐标），按「面」渲染。
 *
 *   face = 0 → TopLayer（走线 layer 0、铺铜 0、丝印 0、器件）
 *   face = 1 → BottomLayer（走线 layer 1、铺铜 1、过孔）
 *
 * 两面共用同一份 `state`（网络点亮进度），所以翻面是「看背面」，不是重新点亮。
 *
 * 性能纪律（2240 条丝印 / 186 条走线 / 169 焊盘）：
 *   - 丝印按线宽合并成少量 <path>，只做一次遮罩推进
 *   - 焊盘 / 过孔合并成**单条** path
 *   - 走线逐帧只改 strokeDashoffset（路径本身 useMemo 一次）
 *   - 发光用**一个** <g filter> 罩住所有走线副本，不是每条一个 filter
 */
import React, { useMemo } from 'react';
import { C, clamp } from './theme.js';

export const F = {
  sans: '"YaHei", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif',
  mono: '"ConsolaLocal", "Consolas", "Courier New", monospace',
};

const circleD = (cx, cy, r) =>
  `M${(cx - r).toFixed(3)} ${cy.toFixed(3)}a${r.toFixed(3)} ${r.toFixed(3)} 0 1 0 ${(r * 2).toFixed(3)} 0a${r.toFixed(3)} ${r.toFixed(3)} 0 1 0 ${(-r * 2).toFixed(3)} 0Z`;

/** 走线层：idle（未通电，很暗）+ lit（已点亮）+ 生长头部亮点 */
const TraceLayer = ({ index, face, state }) => {
  const nets = index.nets;
  const idle = [];
  const lit = [];

  for (const net of nets) {
    const list = net.byLayer[face];
    if (!list || !list.length) continue;
    const p = state.netProgress.get(net.name) || 0;
    if (p <= 0) {
      // 完全没通电：只画暗线
      for (let i = 0; i < list.length; i += 1) {
        const t = list[i];
        idle.push(
          <path key={`i-${net.name}-${i}`} d={t.d} stroke={C.traceIdle} strokeWidth={Math.max(0.09, t.widthMm)} fill="none" strokeLinecap="round" strokeLinejoin="round" />,
        );
      }
      continue;
    }
    const revealed = p * net.total;
    for (let i = 0; i < list.length; i += 1) {
      const t = list[i];
      const local = clamp((revealed - t.offset) / t.len);
      if (local <= 0) {
        idle.push(
          <path key={`i-${net.name}-${i}`} d={t.d} stroke={C.traceIdle} strokeWidth={Math.max(0.09, t.widthMm)} fill="none" strokeLinecap="round" strokeLinejoin="round" />,
        );
        continue;
      }
      const sw = Math.max(0.09, t.widthMm);
      const dash = local >= 1 ? null : { pathLength: 1, strokeDasharray: '1 1', strokeDashoffset: 1 - local };
      lit.push(
        <path key={`l-${net.name}-${i}`} d={t.d} stroke={net.color} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round" {...(dash || {})} />,
      );
      // 生长中的头部亮点
      if (dash) {
        lit.push(
          <path
            key={`h-${net.name}-${i}`}
            d={t.d}
            stroke="#FFFFFF"
            strokeWidth={sw * 1.5}
            fill="none"
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray="0.015 1"
            strokeDashoffset={1 - local}
            opacity={0.85}
          />,
        );
      }
    }
  }

  return (
    <g>
      <g>{idle}</g>
      {/* 发光：lit 的模糊副本叠在清晰层上（screen 混合，只亮不糊） */}
      <g filter={`url(#traceGlow-${face})`} opacity={0.7} style={{ mixBlendMode: 'screen' }}>
        {lit}
      </g>
      <g>{lit}</g>
    </g>
  );
};

export const BoardFace = ({ index, face, state }) => {
  const { W, H, viewBox, outerD, cutouts, copper, silk, pads, vias, components, hero } = index;

  const padD = useMemo(() => pads.filter((p) => p.layer === face).map((p) => p.d).join(''), [pads, face]);
  const viaD = useMemo(() => vias.map((v) => circleD(v.cx, v.cy, v.r)).join(''), [vias]);

  const boardClip = `boardClip-${face}`;
  const outerWithHoles = cutouts.length ? `${outerD}${cutouts.join('')}` : outerD;

  const cu = copper[face] || { d: '' };
  // 板子「显影」：0–24 帧板框描线的同时，基材/暗铜/走线一起淡入
  const develop = 0.46 + 0.54 * state.outline;
  const ghostOpacity = (0.09 + 0.08 * state.copperGhost) * develop;
  const pourOpacity = 0.2 + 0.16 * state.copperPour;

  // 中心扩散的径向遮罩（灌满）
  const r = state.copperPour;
  const pourStops = [
    { o: 0, op: 1 },
    { o: clamp(r * 1.24, 0.001, 0.995), op: 1 },
    { o: clamp(r * 1.24 + 0.05, 0.002, 1), op: 0 },
    { o: 1, op: 0 },
  ].sort((a, b) => a.o - b.o);

  // 高光扫过（288–306）
  const sp = state.sheen;
  const sheenStops = [
    { o: 0, op: 0 },
    { o: clamp(sp * 1.45 - 0.15, 0, 0.985), op: 0 },
    { o: clamp(sp * 1.45 - 0.05, 0.005, 0.99), op: 0.5 },
    { o: clamp(sp * 1.45 + 0.04, 0.01, 1), op: 0 },
    { o: 1, op: 0 },
  ].sort((x, y) => x.o - y.o);

  const silkReveal = face === 0 ? state.silk : 0;
  const silkWipe = clamp(silkReveal * 1.22, 0.001, 1);
  const silkStops = [
    { o: 0, op: 1 },
    { o: clamp(silkWipe - 0.08, 0.001, 0.999), op: 1 },
    { o: silkWipe, op: 0 },
    { o: 1, op: 0 },
  ].sort((x, y) => x.o - y.o);

  const partsP = face === 0 ? state.parts : 0;
  const heroPulse = state.heroPulse;

  return (
    <svg viewBox={viewBox} width="100%" height="100%" style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <clipPath id={boardClip}>
          <path d={outerWithHoles} clipRule="evenodd" />
        </clipPath>
        <filter id={`traceGlow-${face}`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation={W * 0.014} />
        </filter>
        <filter id={`padGlow-${face}`} x="-90%" y="-90%" width="280%" height="280%">
          <feGaussianBlur stdDeviation={W * 0.022} />
        </filter>
        <radialGradient id={`pourGrad-${face}`} cx="50%" cy="50%" r="72%">
          {pourStops.map((s, i) => (
            <stop key={i} offset={s.o} stopColor="#FFD79A" stopOpacity={s.op} />
          ))}
        </radialGradient>
        <linearGradient id={`sheen-${face}`} x1="0" y1="0" x2="0.75" y2="1">
          {sheenStops.map((s, i) => (
            <stop key={i} offset={s.o} stopColor="#FFF6E0" stopOpacity={s.op} />
          ))}
        </linearGradient>
        <linearGradient id={`substrate-${face}`} x1="0" y1="0" x2="0.7" y2="1">
          <stop offset="0" stopColor="#12203A" />
          <stop offset="0.55" stopColor="#0B1424" />
          <stop offset="1" stopColor="#050810" />
        </linearGradient>
        <linearGradient id={`silkGrad-${face}`} x1="0" y1="0" x2="0" y2="1">
          {silkStops.map((s, i) => (
            <stop key={i} offset={s.o} stopColor="#FFFFFF" stopOpacity={s.op} />
          ))}
        </linearGradient>
        <mask id={`silkMask-${face}`}>
          <rect x="0" y="0" width={W} height={H} fill={`url(#silkGrad-${face})`} />
        </mask>
      </defs>

      {/* 板基材 */}
      <path d={outerWithHoles} fill={`url(#substrate-${face})`} fillRule="evenodd" opacity={develop} />

      <g clipPath={`url(#${boardClip})`}>
        {/* 铺铜 ghost（暗铜，24–42 帧淡入） */}
        {cu.d ? <path d={cu.d} fill="#8A5A22" fillRule="evenodd" opacity={ghostOpacity} /> : null}
        {/* 铺铜 pour（中心灌满 + 高光扫过，288–306） */}
        {cu.d && state.copperPour > 0.001 ? (
          <>
            <path d={cu.d} fill={`url(#pourGrad-${face})`} fillRule="evenodd" opacity={pourOpacity} />
            <path d={cu.d} fill={`url(#sheen-${face})`} fillRule="evenodd" opacity={0.8} style={{ mixBlendMode: 'screen' }} />
          </>
        ) : null}

        {/* 走线（同样随板框描线一起显影） */}
        <g opacity={develop}>
          <TraceLayer index={index} face={face} state={state} />
        </g>

        {/* 过孔 / 焊盘（同样随板框描线一起显影） */}
        <g opacity={develop}>
          <path d={viaD} fill="#0B1018" stroke="#8C7A54" strokeWidth={W * 0.006} />
          <path d={viaD} fill="none" stroke="#C9A46A" strokeWidth={W * 0.0035} opacity={0.45 + 0.45 * state.viaLight} />
          <path d={padD} fill="#B98A46" opacity={0.62} />
          <path d={padD} fill="none" stroke="#F0C689" strokeWidth={W * 0.004} opacity={0.5} />
        </g>

        {/* 当前网络的焊盘闪光（每段点亮起始） */}
        {state.padFlash > 0.001
          ? (index.padsByNet.get(state.currentNet) || [])
              .filter((p) => p.layer === face)
              .map((p, i) => (
                <circle
                  key={`pf-${i}`}
                  cx={p.cx}
                  cy={p.cy}
                  r={Math.max(p.w, p.h) * (0.7 + 1.05 * (1 - state.padFlash))}
                  fill={state.currentColor}
                  opacity={0.6 * state.padFlash}
                  filter={`url(#padGlow-${face})`}
                />
              ))
          : null}

        {/* 丝印（只在上层；合并成少量 path，遮罩擦除式显现） */}
        {face === 0 && silkReveal > 0.001 ? (
          <g mask={`url(#silkMask-${face})`} opacity={Math.min(1, 0.35 + 0.65 * silkReveal)}>
            {silk[0].paths.map((p, i) => (
              <path key={`silk-${i}`} d={p.d} stroke="#EAF1FF" strokeWidth={Math.max(0.13, p.w)} fill="none" strokeLinecap="round" />
            ))}
          </g>
        ) : null}

        {/* 器件（简化俯视轮廓，324–342 从上方落下） */}
        {face === 0 && partsP > 0.001
          ? components.map((c) => {
              const n = Math.max(1, components.length);
              const d = clamp((partsP - (c.idx / n) * 0.55) / 0.45);
              if (d <= 0.001) return null;
              const drop = (1 - d) * -7.5;
              const rot = c.rotation || 0;
              const isIc = c.kind === 'ic';
              const isConn = c.kind === 'connector';
              const fill = c.hero ? '#1B2B3C' : isIc ? '#141E2A' : isConn ? '#17222E' : '#131A24';
              const stroke = c.hero ? '#FFC46B' : isIc ? 'rgba(150,190,240,0.55)' : 'rgba(150,190,240,0.42)';
              const pinN = Math.min(8, Math.max(2, c.pins));
              return (
                <g key={c.designator} opacity={Math.min(1, d * 2.4)} transform={`translate(0 ${drop.toFixed(3)})`}>
                  <g transform={`rotate(${rot} ${c.cx.toFixed(3)} ${c.cy.toFixed(3)})`}>
                    <rect
                      x={c.cx - c.w / 2}
                      y={c.cy - c.h / 2}
                      width={c.w}
                      height={c.h}
                      rx={isIc ? Math.min(c.w, c.h) * 0.06 : Math.min(c.w, c.h) * 0.18}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={W * 0.005}
                    />
                    {isConn
                      ? Array.from({ length: pinN }).map((_, k) => {
                          const step = c.w / (pinN + 1);
                          const x = c.cx - c.w / 2 + step * (k + 1);
                          return <line key={k} x1={x} y1={c.cy - c.h / 2} x2={x} y2={c.cy + c.h / 2} stroke="rgba(200,220,255,0.26)" strokeWidth={W * 0.0035} />;
                        })
                      : null}
                    {isIc || isConn ? (
                      <circle cx={c.cx - c.w / 2 + Math.min(c.w, c.h) * 0.2} cy={c.cy - c.h / 2 + Math.min(c.w, c.h) * 0.2} r={Math.min(c.w, c.h) * 0.055} fill="#FFC46B" opacity={0.85} />
                    ) : null}
                    <text
                      x={c.cx}
                      y={c.cy}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontFamily={F.mono}
                      fontSize={Math.max(0.8, Math.min(c.w, c.h) * 0.3)}
                      fill={c.hero ? '#FFE0AE' : 'rgba(210,228,255,0.82)'}
                    >
                      {c.designator}
                    </text>
                  </g>
                </g>
              );
            })
          : null}
      </g>

      {/* 起笔亮点：第 0 帧就要有东西可看（首帧是自动播放的封面） */}
      {face === 0 && state.spark > 0.001 && index.outerPts[0] ? (
        <g>
          <circle cx={index.outerPts[0][0]} cy={index.outerPts[0][1]} r={W * 0.1} fill="#7DFFE0" opacity={0.22 * state.spark} filter={`url(#padGlow-${face})`} />
          <circle cx={index.outerPts[0][0]} cy={index.outerPts[0][1]} r={W * 0.024} fill="#F2FFFF" opacity={0.95 * state.spark} />
        </g>
      ) : null}

      {/* 静态板框「底稿」：第 0 帧先看到形状，亮线再沿它描一遍（描线才看得出是在画） */}
      <path d={outerD} fill="none" stroke="#2C5273" strokeWidth={W * 0.006} opacity={0.55 * develop} strokeLinejoin="round" />

      {/* 板框：0–24 帧描出来 */}
      <path
        d={outerD}
        fill="none"
        stroke="#6FE3BE"
        strokeWidth={W * 0.016}
        pathLength={1000}
        strokeDasharray={1000}
        strokeDashoffset={1000 * (1 - state.outline)}
        strokeLinejoin="round"
        opacity={0.55}
        filter={`url(#padGlow-${face})`}
      />
      <path
        d={outerD}
        fill="none"
        stroke="#DFFFF4"
        strokeWidth={W * 0.008}
        pathLength={1000}
        strokeDasharray={1000}
        strokeDashoffset={1000 * (1 - state.outline)}
        strokeLinejoin="round"
      />
      {cutouts.map((d, i) => (
        <path key={`cut-${i}`} d={d} fill="none" stroke="#5B7390" strokeWidth={W * 0.005} opacity={0.9} />
      ))}

      {/* 上电：整板边缘光（342–354） */}
      {state.powerGlow > 0.001 ? (
        <path d={outerD} fill="none" stroke="#7DFFE0" strokeWidth={W * 0.07} opacity={0.45 * state.powerGlow} filter={`url(#padGlow-${face})`} />
      ) : null}

      {/* hero 器件中心亮一次 */}
      {heroPulse > 0.001 && hero ? (
        <g>
          <circle
            cx={hero.cx}
            cy={hero.cy}
            r={Math.max(hero.w, hero.h) * (0.42 + 0.55 * (1 - heroPulse))}
            fill="#FFE7B8"
            opacity={0.55 * heroPulse}
            filter={`url(#padGlow-${face})`}
          />
          <circle cx={hero.cx} cy={hero.cy} r={Math.max(hero.w, hero.h) * 0.14} fill="#FFF3D6" opacity={0.8 * heroPulse} />
        </g>
      ) : null}
    </svg>
  );
};
