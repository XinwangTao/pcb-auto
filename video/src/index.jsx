import React from 'react';
import { Composition } from 'remotion';
import { PcbAuto } from './Root.jsx';
import { PcbReal, REAL_TOTAL_FRAMES } from './RealRoot.jsx';
import { PcbRealV6, PCB_V6_TOTAL_FRAMES } from './PcbRealV6.jsx';
import { PcbRealV7, PCB_V7_TOTAL_FRAMES } from './PcbRealV7.jsx';
import { PcbRealV9, PCB_V9_TOTAL_FRAMES } from './PcbRealV9.jsx';
import { PcbRealV10, PCB_V10_TOTAL_FRAMES, PCB_V10_LAYOUT } from './PcbRealV10.jsx';
import { PcbRealV11, PCB_V11_TOTAL_FRAMES } from './PcbRealV11.jsx';
import { PcbToSim, PCB_TOSIM_TOTAL_FRAMES } from './PcbToSim.jsx';
import { VIDEO } from './theme.js';

export const RemotionRoot = () => (
  <>
    <Composition
      id="PcbAuto"
      component={PcbAuto}
      durationInFrames={VIDEO.durationInFrames}
      fps={VIDEO.fps}
      width={VIDEO.width}
      height={VIDEO.height}
    />
    {/* 真实录屏版：画面是 AI 操作嘉立创EDA 的真实屏幕录像 */}
    <Composition
      id="PcbReal"
      component={PcbReal}
      durationInFrames={REAL_TOTAL_FRAMES}
      fps={30}
      width={1080}
      height={1920}
    />
    {/* 出品级版本：神经语音配音 + 逐字字幕 + BGM + 真实录屏 */}
    <Composition
      id="PcbRealV6"
      component={PcbRealV6}
      durationInFrames={PCB_V6_TOTAL_FRAMES}
      fps={30}
      width={1080}
      height={1920}
    />
    {/* 真实帧版：主素材是 EDA 自己渲染的画布 PNG（out/frames/<HHmmss>/），
        没有真实帧时自动退回 out/stills/ 占位。素材发现见 v7/prepare.mjs */}
    <Composition
      id="PcbRealV7"
      component={PcbRealV7}
      durationInFrames={PCB_V7_TOTAL_FRAMES}
      fps={30}
      width={1080}
      height={1920}
      defaultCodec="h264"
      defaultPixelFormat="yuv420p"
    />
    {/* V9 整夜版：段表跨批次（含失败批次），台词逐句由 _run.json/log 背书；
        视频轨只带人声，BGM 由 out/_probe/ship-v9.ps1 在混音时挂一次。
        段数 11 → SEG 96 / XF 11 / 946 帧 = 31.533s，全部由 manifest 推导。 */}
    <Composition
      id="PcbRealV9"
      component={PcbRealV9}
      durationInFrames={PCB_V9_TOTAL_FRAMES}
      fps={30}
      width={1080}
      height={1920}
      defaultCodec="h264"
      defaultPixelFormat="yuv420p"
    />
    {/* V10：16 段跨 5 个批次，**每一次尝试单独成段**，段内按拍摄序号连播真实画布帧。
        素材全部来自 out/frames/<批次>/<尝试>/*.png（EDA 自己渲染的画布），
        由 video/scripts/build-v10.mjs 挑帧 + 去重 + 断言后写 public/v10/manifest.json。
        段数/总帧数由 manifest 推导（16 段 → 1082 帧 = 36.07s）。 */}
    <Composition
      id="PcbRealV10"
      component={PcbRealV10}
      durationInFrames={PCB_V10_TOTAL_FRAMES}
      fps={30}
      width={1080}
      height={1920}
      defaultCodec="h264"
      defaultPixelFormat="yuv420p"
    />
    {/* V11：只用最近一次建筑的帧（一次 attempt 一条时间线）。
        帧由 video/scripts/build-v11.mjs 按 tag 在当前批次里挑，写 public/v11/manifest.json。 */}
    <Composition
      id="PcbRealV11"
      component={PcbRealV11}
      durationInFrames={PCB_V11_TOTAL_FRAMES}
      fps={30}
      width={1080}
      height={1920}
      defaultCodec="h264"
      defaultPixelFormat="yuv420p"
    />
    {/* PcbToSim：闭环片（AI 设计 → 5 轮审计 → 补丁合入 → 板子自己的固件在离线仿真里跑起来）。
        与前面几版的关系：素材不再只来自 EDA 画布帧，而是 ①真实 Board.pdf 渲出的板图
        ②离线仿真器的真实截图；数字全部由 scripts/pts-facts.mjs 从产物抽出后写进
        src/pts-facts.json，时长由 public/pts/voice/timeline.json 决定（TTS 实测语音长度）。 */}
    <Composition
      id="PcbToSim"
      component={PcbToSim}
      durationInFrames={PCB_TOSIM_TOTAL_FRAMES}
      fps={30}
      width={1080}
      height={1920}
      defaultCodec="h264"
      defaultPixelFormat="yuv420p"
    />
  </>
);
