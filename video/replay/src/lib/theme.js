/**
 * 回放片的视觉常量（照抄 video/reel/src/lib/theme.js 的语言，不新造一套）。
 *
 * 本文件里**没有** Math.random / Date.now / performance.now —— 同一 props 下
 * 任意帧必须可复现（Remotion 并发渲染会对同一帧多次求值）。
 */

/** 全局配色（与 reel 同一套：深色发布片底 + 单一强调色）。 */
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
  traceIdle: '#17324D',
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

export const easeInOut = (t) => smooth(t);

export const easeOut = (t) => {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 3);
};

export const easeIn = (t) => {
  const x = clamp(t);
  return x * x * x;
};

/** 确定性伪随机：只用于「静态抖动」，输入相同输出相同，绝不用 Math.random。 */
export const hash01 = (i) => {
  let x = Math.sin(i * 127.1 + 311.7) * 4358.5453;
  x -= Math.floor(x);
  return x;
};

/** 千分位（真实数字展示用）。 */
export const thousands = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

/** 毫秒 → 「12,345 ms」 */
export const msText = (v) => `${thousands(v)} ms`;

/** 毫秒 → 秒（1 位小数），给累计时间轴用 */
export const secText = (v) => `${(Number(v) / 1000).toFixed(1)} s`;

/** 帧号补零：7 → "007" */
export const pad3 = (v) => String(Math.max(0, Math.round(Number(v) || 0))).padStart(3, '0');

/** 两位序号：7 → "07" */
export const pad2 = (v) => String(Math.max(0, Math.round(Number(v) || 0))).padStart(2, '0');

/** 十六进制串前 8 位（sha256 短码） */
export const shortHash = (h) => String(h || '').slice(0, 8);
