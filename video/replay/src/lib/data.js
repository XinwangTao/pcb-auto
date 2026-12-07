/**
 * props → 索引。数据只从 --props 注入（inputProps），不 fetch / staticFile 读 JSON /
 * 不用 delayRender（本仓库踩过 delayRender 并发渲染挂死的坑，见 video/src/fonts.js）。
 *
 * Remotion 的 `--props=<file>` 是**浅合并**到 defaultProps 上，所以两种形态都认：
 *   { "data": <agent-replay> }  → 正常形态
 *   <agent-replay> 本体          → --props 直接指 build-replay.mjs 的产物
 */
export const SCHEMA = 'pcb-auto.agent-replay/1';

export const pickReplay = (props) => {
  if (!props || typeof props !== 'object') return null;
  const d = props.data;
  if (d && typeof d === 'object' && d.timeline) return d;
  if (props.schema === SCHEMA && props.timeline) return props;
  return null;
};

const toBeat = (b, i) => ({
  index: Number.isFinite(Number(b.index)) ? Number(b.index) : i,
  fromFrame: Number(b.fromFrame),
  toFrame: Number(b.toFrame),
});

const validBeat = (b) =>
  b && Number.isFinite(b.fromFrame) && Number.isFinite(b.toFrame) && b.toFrame >= b.fromFrame;

/**
 * 一次性索引：把数组/map 建好，逐帧只做 O(1)/O(n) 小查询。
 * 所有派生值都来自数据，渲染层不自己编数字。
 */
export const buildIndex = (data) => {
  const timeline = data.timeline || {};
  const segs = new Map(
    (Array.isArray(timeline.segments) ? timeline.segments : [])
      .filter((s) => s && typeof s.id === 'string')
      .map((s) => [s.id, { id: s.id, fromFrame: Number(s.fromFrame), toFrame: Number(s.toFrame) }]),
  );

  const seg = (id, fbFrom, fbTo) => {
    const s = segs.get(id);
    return s && validBeat(s) ? [s.fromFrame, s.toFrame] : [fbFrom, fbTo];
  };

  const phases = Array.isArray(data.phases) ? data.phases : [];
  const frames = Array.isArray(data.frames) ? data.frames : [];
  const artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
  const facts = data.facts || {};
  const design = data.design || {};
  const source = data.source || {};
  const idea = data.idea || {};

  const toBeats = (arr, key) =>
    (Array.isArray(timeline[key]) ? timeline[key] : [])
      .filter(validBeat)
      .map(toBeat)
      .filter((b) => b.index >= 0 && b.index < arr.length);

  const phaseBeats = toBeats(phases, 'phaseBeats');
  const frameBeats = toBeats(frames, 'frameBeats');
  const artifactBeats = toBeats(artifacts, 'artifactBeats');

  const totalFrames = Number.isFinite(Number(timeline.totalFrames)) && Number(timeline.totalFrames) > 0
    ? Math.round(Number(timeline.totalFrames))
    : 720;
  const fps = Number(timeline.fps) > 0 ? Number(timeline.fps) : 30;

  /** 当前阶段（帧落在哪个 phaseBeat 里；越界时夹到首/末）。 */
  const phaseAt = (frame) => {
    if (phaseBeats.length === 0) return null;
    for (const b of phaseBeats) {
      if (frame >= b.fromFrame && frame < b.toFrame) return { beat: b, phase: phases[b.index] };
    }
    const last = phaseBeats[phaseBeats.length - 1];
    if (frame >= last.toFrame) return { beat: last, phase: phases[last.index] };
    return { beat: phaseBeats[0], phase: phases[phaseBeats[0].index] };
  };

  /** 当前画布帧（同上）。 */
  const frameAt = (frame) => {
    if (frameBeats.length === 0) return null;
    for (const b of frameBeats) {
      if (frame >= b.fromFrame && frame < b.toFrame) return { beat: b, frame: frames[b.index] };
    }
    const last = frameBeats[frameBeats.length - 1];
    if (frame >= last.toFrame) return { beat: last, frame: frames[last.index] };
    return { beat: frameBeats[0], frame: frames[frameBeats[0].index] };
  };

  /** 已落地的交付物条数（用于「逐条落下」）。 */
  const artifactsLanded = (frame) => artifactBeats.filter((b) => frame >= b.fromFrame).length;

  return {
    data,
    design,
    source,
    idea,
    facts,
    phases,
    frames,
    artifacts,
    phaseBeats,
    frameBeats,
    artifactBeats,
    totalFrames,
    fps,
    seg,
    phaseAt,
    frameAt,
    artifactsLanded,
  };
};
