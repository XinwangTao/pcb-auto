/**
 * shots.mjs —— 把「分镜表」打印成 JSON，给闸门用（单一真源，不复制一份镜头数学）。
 *
 * 渲染器用的是 `src/lib/shots.js` 的 `buildShots()`；成片闸门要验证「设计好的切点
 * 在画面里真的发生了」，就必须拿到同一份切点，而不是在 Python 里再写一遍。
 *
 * 用法：
 *   node video/reel/shots.mjs --props video/public/reel/<slug>.json
 *   node video/reel/shots.mjs --props ... --json    # 只打 JSON（默认也是 JSON）
 *
 * 输出：{ props, totalFrames, fps, cuts:[帧号...], shots:[{id,kind,from,to,zoom,tiltX,roll}] }
 * 退出码：0 成功 / 1 输入不合法 / 2 缺文件
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { buildBoard } from './src/lib/geom.js';
import { buildShots } from './src/lib/shots.js';

const argv = process.argv.slice(2);
const get = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : null;
};
const propsPath = get('props');
if (!propsPath) {
  console.error('[shots] 缺 --props <board-reel.json>');
  process.exit(1);
}
if (!fs.existsSync(propsPath)) {
  console.error(`[shots] 文件不存在：${propsPath}`);
  process.exit(2);
}
let data;
try {
  data = JSON.parse(fs.readFileSync(propsPath, 'utf8'));
} catch (e) {
  console.error(`[shots] 解析失败：${e.message}`);
  process.exit(1);
}
const index = buildBoard(data);
if (!index) {
  console.error('[shots] 不是 board-reel JSON（buildBoard 返回 null）');
  process.exit(1);
}
const shots = buildShots(index);
// 只有硬切才算「切点」；淡入（例如 3D 转台 → 收尾海报）是渐变，不该被要求出现突变。
const cuts = shots.slice(1).filter((s) => s.entry !== 'fade').map((s) => s.from);
console.log(JSON.stringify({
  props: path.basename(propsPath),
  totalFrames: index.totalFrames,
  fps: index.fps,
  cuts,
  shots: shots.map((s) => ({ id: s.id, kind: s.kind, from: s.from, to: s.to, entry: s.entry || 'cut', zoom: s.zoom, tiltX: s.tiltX, roll: s.roll })),
}, null, 2));
