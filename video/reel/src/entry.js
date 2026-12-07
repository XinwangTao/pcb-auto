/**
 * BoardReel 渲染入口。
 *
 * 数据**只**通过 inputProps 注入（CLI 的 --props=<json 路径>）：
 *   remotion still src/reel/entry.js PcbReel-9x16 out.png --frame=90 \
 *     --props=public/reel/esp32s3-wireless-mic-v6a-v4.json
 *
 * 不要在这里 import 一份 JSON 副本，也不要 fetch / staticFile / delayRender ——
 * 并发渲染下 delayRender 会挂死整片（本仓库踩过），而 JSON 副本会让「渲染用的
 * 数据」和「提取器产出的数据」悄悄分叉。
 *
 * 字体：复用 video/src/fonts.css（base64 内联 @font-face，同步建好，
 * 不需要 document.fonts 门控）。
 */
import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root.jsx';
import '../../src/fonts.css';

registerRoot(RemotionRoot);
