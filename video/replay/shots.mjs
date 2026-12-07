#!/usr/bin/env node
/**
 * shots.mjs —— 从 props 导出**分镜表**（成片闸门 check-film.py --shots 读它）。
 *
 * 唯一的真源是 `src/lib/shotplan.js`：Remotion 渲染层（AgentReplay.jsx）和这个脚本
 * 调同一个 buildShotPlan()。所以「声明的切点」不可能和「画面里发生的切点」分叉 ——
 * 这也是 check-film.py 在 `--shots` 模式下能拿它当判据的前提。
 *
 * 用法（在 video/ 下，或任意目录给绝对路径）：
 *   node video/replay/shots.mjs --props public/replay/<slug>.json
 *   node video/replay/shots.mjs --props public/replay/<slug>.json --out replay/out/shots.json
 *
 * 退出码：0 成功 / 1 输入不合法（没有 timeline / totalFrames） / 2 环境或文件缺失
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex, pickReplay } from './src/lib/data.js';
import { buildShotPlan } from './src/lib/shotplan.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..');

const fail = (code, msg) => {
  process.stderr.write(`[shots] ERROR ${msg}\n`);
  process.exit(code);
};

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return null;
  const v = argv[i + 1];
  return v && !v.startsWith('--') ? v : null;
};

const propsArg = arg('props');
if (!propsArg) fail(2, '--props is required (path to video/public/replay/<slug>.json)');

const resolve = (p) => (path.isAbsolute(p) ? p : fs.existsSync(path.resolve(process.cwd(), p))
  ? path.resolve(process.cwd(), p)
  : path.resolve(VIDEO, p));

const propsPath = resolve(propsArg);
if (!fs.existsSync(propsPath)) fail(2, `props not found: ${propsArg}`);

let data;
try {
  data = JSON.parse(fs.readFileSync(propsPath, 'utf8'));
} catch (e) {
  fail(1, `invalid JSON in ${propsArg}: ${e.message}`);
}
const replay = pickReplay(data);
if (!replay) fail(1, `${propsArg} is not a pcb-auto.agent-replay/1 payload`);

const index = buildIndex(replay);
const plan = buildShotPlan(index);
if (!plan.shots.length) fail(1, 'shot plan is empty');
if (!(plan.totalFrames > 0)) fail(1, 'totalFrames is not positive');

const out = {
  props: path.basename(propsPath),
  totalFrames: plan.totalFrames,
  fps: plan.fps,
  panUnit: plan.panUnit,
  cuts: plan.cuts,
  shots: plan.shots.map((s) => ({ id: s.id, kind: s.kind, from: s.from, to: s.to })),
};

const text = `${JSON.stringify(out, null, 2)}\n`;
const outArg = arg('out');
if (outArg) {
  const dst = path.isAbsolute(outArg) ? outArg : path.resolve(process.cwd(), outArg);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, text, 'utf8');
  process.stderr.write(`[shots] ${out.shots.length} shots / ${out.cuts.length} cuts -> ${path.relative(process.cwd(), dst)}\n`);
}
process.stdout.write(text);
process.exit(0);
