/**
 * 视觉常量与确定性数学工具。
 *
 * 本文件里**没有** Math.random / Date.now / performance.now —— 同一 props 下
 * 任意帧必须可复现（Remotion 并发渲染会多次求值同一帧）。
 */

/** 全局配色（深色发布片底）。 */
export const C = {
  bg: '#04060b',
  bg2: '#0a1122',
  ink: '#F2F6FF',
  dim: '#93A1C0',
  faint: '#5A6480',
  dim2: '#39425C',
  accent: '#2ED3A0',
  accent2: '#4DB8FF',
  amber: '#FFB347',
  magenta: '#FF6B9D',
  line: 'rgba(130,170,255,0.16)',
  // 未点亮走线：能看见板上有线，但明显没通电
  traceIdle: '#17324D',
  // 铺铜暗铜
  copperDark: '#3A2A18',
};

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/** 平滑阶跃（0→1），非负输入安全。 */
export const smooth = (t) => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};

/** 区间归一化：frame 在 [from,to] 里的进度（clamp 到 0..1）。to <= from 时返回 1。 */
export const prog = (frame, from, to) => {
  if (to <= from) return frame >= from ? 1 : 0;
  return clamp((frame - from) / (to - from));
};

/** 缓动：easeInOut（用于大部分镜头） */
export const easeInOut = (t) => smooth(t);

/** 缓动：easeOutCubic */
export const easeOut = (t) => {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 3);
};

/** 缓动：easeInCubic */
export const easeIn = (t) => {
  const x = clamp(t);
  return x * x * x;
};

/** 确定性伪随机：只用于「静态抖动」，输入相同输出相同，绝不用 Math.random。 */
export const hash01 = (i) => {
  let x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  x -= Math.floor(x);
  return x;
};

/** 固定小数位数字符串（去掉浮点噪声，例如 33.019999999 → 33.02） */
export const mm = (v, d = 2) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return String(Number(n.toFixed(d)));
};

/** 千分位（真实数字展示用） */
export const thousands = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};
