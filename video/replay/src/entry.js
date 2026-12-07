/**
 * AgentReplay 渲染入口。
 *
 * 数据只通过 inputProps 注入（CLI 的 --props=<json 路径>）：
 *   remotion still src/replay/entry.js AgentReplay-9x16 replay/out/still-090.png \
 *     --frame=90 --props=public/replay/esp32s3-wireless-mic-v6a-v4.json
 *
 * 不要在这里 import 一份 JSON 副本，也不要 fetch / staticFile 读数据 / delayRender ——
 * 并发渲染下 delayRender 会挂死整片（本仓库踩过），JSON 副本会让「渲染用的数据」
 * 和构建器产物悄悄分叉。
 *
 * 字体：复用 video/src/fonts.css（base64 内联 @font-face，同步建好，不需要字体门控）。
 */
import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root.jsx';
import '../../src/fonts.css';

registerRoot(RemotionRoot);
