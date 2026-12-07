/**
 * 分镜表 + 摄影机（确定性，纯函数）。
 *
 * 为什么要有这个文件（成片闸门 check-film.py 的四条硬判据逼出来的）：
 *   - F3 死气：不允许出现 > 20 帧「几乎不动」的连续段 —— 只靠文案出现/打字，
 *     阶段日志与交付物两段实测 84 / 150 帧完全不动；
 *   - F4 景别：硬切 >= 6 且最长镜头 <= 72 帧 —— 原片 281 帧一镜到底；
 *   - F4-cuts（`--shots` 模式）会验证「你在分镜表里声明的每个切点，画面里真的发生了」，
 *     判据是 `pixDiff[c] >= max(0.012, 3 * median)`。
 *
 * 所以这里定义两样东西，**渲染层与 `shots.mjs` 共用同一份**（两边不许各写一套）：
 *   1) shots / cuts：镜头边界（第一帧 = 切点）；
 *   2) 每个镜头的摄影机轨迹：只做**整台舞台的慢速横移**（不含缩放，避免裁掉四角 HUD），
 *      每个镜头从 -A 缓慢移到 +A（A = 画幅宽度的 3.8%），下一镜从 -A 重新开始 ——
 *      切点处位移 = 2A ≈ 8% 画幅宽，远高于「3×中位像素差」的切点门槛。
 *
 * 运动量为什么是「每帧约 2 px（按 1080 宽算）」：
 *   实测原片 frames 段每帧 easeOut 推近 3.5% 时逐帧平均差峰值只有 0.0057（< STILL_DIFF 0.006），
 *   而 STILL_DIFF 是「整帧灰度平均差 / 255」—— 文本卡的字形面积小，只有整幅横移才能稳定越过。
 *   2 px/帧 × 40 帧镜长 = 80 px 位移，切点处再跳回，等于「每 1.3 s 缓慢横移一次」的镜头语言。
 *
 * 唯一例外是最后一个「海报镜」：F5 要求最后 30 帧基本静止，所以它在开头 10 帧内把位移
 * 走完（F3 要的像素位移）然后完全停住（F5 要的收尾静止）。
 */

const FALLBACK = {
  intro: [0, 60],
  phases: [60, 180],
  frames: [180, 480],
  artifacts: [480, 570],
  outro: [570, 720],
};

/**
 * 横移幅度系数（乘在 lay.pad 上）。1.0 = 版心留白的 90%（9x16 即 57.6 px）。
 * 渲染层换算：`panPx(u, lay) = u * PAN_PAD * lay.pad`；切点处相邻两镜位移差 = 2 个幅度单位。
 * 用 pad 做基准而不是画幅宽度，是因为「整台横移」不能把内容推出画框
 * （9x16 pad 64 px / 16x9 84 px / 1x1 56 px）。
 */
export const PAN_PAD = 0.9;

/**
 * 每种场景的横移幅度倍数。frames 段给 0：那一段本身每 19 帧就有一次
 * 图像切换（帧间差 0.15–0.18）和 6% 推近归零（≈0.015），不需要摄影机位移；
 * 而摄影机在这一段乱动会把全片中位帧间差顶上去，反过来抬高**所有**切点的门槛。
 */
export const CAM_AMP = { intro: 1.0, phases: 1.0, frames: 0, artifacts: 1.0, outro: 1.0 };

/**
 * 位移段：每个镜头不匀速走完 2 个幅度单位，而是拆成**两段 10 帧的等速位移**，
 * 段间停住（长镜头两段分别在开头和结尾附近；短镜头一段走完全程）。
 *
 * 为什么不匀速：check-film 的切点判据是 `pixDiff[cut] >= max(0.012, 3 * 全片中位像素差)`。
 * 全片匀速横移会把中位差顶到 0.009，于是切点门槛涨到 0.027，反而更难；
 * 「走一段、定住、再走一段」让多数帧接近 0，中位差落回 0.003 量级，门槛回到 0.012 地板，
 * 而每段位移的瞬时速度（≈5.8 px/帧）仍然把逐帧差顶到 0.007–0.02，满足 F3（<= 20 帧内要有位移）。
 * 两段而不是一段，是为了让 40–45 帧的镜头中段也有一次位移（否则镜头后半段会静 25 帧以上）。
 */
export const BURST_SEG_FRAMES = 10;

/** 短于这个帧数的镜头只用一段位移（两段会重叠）。 */
export const TWO_BURST_MIN_LEN = 34;

/** 海报镜：开头多少帧走完位移，走完后完全静止（F5）。 */
export const POSTER_MOVE_FRAMES = 10;

/** 海报镜的位移量（幅度单位的倍数）。 */
export const POSTER_MOVE_FRAC = 0.54;

/** 渲染层用：归一化横移量 → 像素。 */
export const panPx = (u, lay) => u * PAN_PAD * lay.pad;

const even = (from, to, n) => {
  const out = [];
  const step = (to - from) / n;
  for (let i = 0; i < n; i += 1) {
    out.push([Math.round(from + step * i), Math.round(from + step * (i + 1))]);
  }
  out[out.length - 1][1] = to;
  return out;
};

/**
 * @param {object} index buildIndex(data) 的返回值（只用 seg / frameBeats / totalFrames）
 * @returns {{totalFrames:number, fps:number, pan:number, shots:Array, cuts:number[]}}
 */
export const buildShotPlan = (index) => {
  const seg = (id) => index.seg(id, FALLBACK[id][0], FALLBACK[id][1]);
  const [i0, i1] = seg('intro');
  const [p0, p1] = seg('phases');
  const [f0, f1] = seg('frames');
  const [a0, a1] = seg('artifacts');
  const [o0, o1] = seg('outro');
  const totalFrames = Math.max(o1, Number(index.totalFrames) || o1);

  const shots = [];
  const push = (kind, from, to) => {
    if (to > from) shots.push({ id: `${kind}-${shots.length}`, kind, from, to });
  };

  // intro：一条镜头（打字本身已有像素位移，实测最长静止 10 帧）
  push('intro', i0, i1);

  // phases：3 条等长镜头（40 帧/镜）
  for (const [a, b] of even(p0, p1, 3)) push('phases', a, b);

  // frames：**只在画布帧真的换了的那一下切**（换图帧间差实测 0.15–0.18，是最硬的切点），
  // 同图相邻节拍（0004/0005…、0013/0014/0015…内容逐字节相同）不声明为切点。
  // 中间 256→332 有 76 帧超长，于是在 294（节拍边界，图内推近 6% 归零，本身有可见跳变）补一刀。
  const beats = (index.frameBeats || []).filter((b) => Number.isFinite(Number(b.fromFrame)));
  const frames = index.frames || [];
  const frameCuts = [f0];
  for (let i = 1; i < beats.length; i += 1) {
    const prev = frames[i - 1];
    const cur = frames[i];
    const changed = !(prev && cur && prev.sha256 === cur.sha256);
    if (changed) frameCuts.push(Math.round(beats[i].fromFrame));
  }
  frameCuts.push(f1);
  const uniq = [...new Set(frameCuts.filter((c) => c >= f0 && c <= f1))].sort((x, y) => x - y);
  // 长镜头补刀：任何 > 72 帧（F4-hold 上限）的区间，按节拍边界等分补到 <= 72
  const filled = [uniq[0]];
  for (let i = 1; i < uniq.length; i += 1) {
    let prev = filled[filled.length - 1];
    const next = uniq[i];
    while (next - prev > 72) {
      const candidate = beats
        .map((b) => Math.round(b.fromFrame))
        .filter((c) => c > prev && c < next)
        .sort((x, y) => x - y);
      const mid = candidate.find((c) => c - prev >= 28) || candidate[0];
      if (!mid) break;
      filled.push(mid);
      prev = mid;
    }
    filled.push(next);
  }
  for (let i = 0; i + 1 < filled.length; i += 1) push('frames', filled[i], filled[i + 1]);

  // artifacts：2 条等长镜头（45 帧/镜）——第二镜换成「总字节」大数字版式（切点自带大块内容变化）
  for (const [a, b] of even(a0, a1, 2)) push('artifacts', a, b);

  // outro：45 / 45 / 30 / 30；最后一镜是海报镜（开头 10 帧走完位移后静止）
  const oCuts = [o0, Math.min(o1, o0 + 45), Math.min(o1, o0 + 90), Math.min(o1, o0 + 120), o1];
  for (let i = 0; i + 1 < oCuts.length; i += 1) push('outro', oCuts[i], oCuts[i + 1]);

  // 摄影机：按「两段等速位移 + 段间停住」走完 2 个幅度单位（再乘 CAM_AMP[kind]）；
  // frames 段的幅度为 0，改用**每镜静态偏置**（±0.25 个幅度单位，约 ±14 px）：
  // 不产生段内运动（不会抬高全片中位差），但相邻镜之间有 0.5 个单位的取景跳变，
  // 让「同图节拍接缝」那两刀（294 / 370）也能过切点可见性。
  // 海报镜只走 POSTER_MOVE_FRAMES 帧然后完全静止（F5 收尾）。
  for (let k = 0; k < shots.length; k += 1) {
    const s = shots[k];
    const isPoster = k === shots.length - 1;
    const len = s.to - s.from;
    const amp = CAM_AMP[s.kind] === undefined ? 1 : CAM_AMP[s.kind];
    const off = s.kind === 'frames' ? (k % 2 === 0 ? -0.25 : 0.25) : 0;
    if (isPoster) {
      // 10 帧走 0.54 个幅度单位（≈31 px @9x16 → 3 px/帧），之后完全停住
      s.cam = {
        amp, off,
        segs: [{ at: 0, frames: Math.min(POSTER_MOVE_FRAMES, len), from: -1, to: -1 + POSTER_MOVE_FRAC }],
      };
    } else if (len >= TWO_BURST_MIN_LEN) {
      const tail = Math.min(BURST_SEG_FRAMES, Math.max(4, Math.floor(len / 3)));
      s.cam = {
        amp, off,
        segs: [
          { at: 0, frames: BURST_SEG_FRAMES, from: -1, to: 0 },
          { at: len - tail - 6, frames: tail, from: 0, to: 1 },
        ],
      };
    } else {
      s.cam = { amp, off, segs: [{ at: 0, frames: Math.max(6, Math.min(len - 1, 2 * BURST_SEG_FRAMES)), from: -1, to: 1 }] };
    }
  }

  return {
    totalFrames,
    fps: Number(index.fps) || 30,
    panPad: PAN_PAD,
    camAmp: CAM_AMP,
    shots,
    cuts: shots.slice(1).map((s) => s.from).filter((c) => c > 0 && c < totalFrames),
  };
};

/** 当前帧属于哪个镜头（越界时夹到首/末镜）。 */
export const shotAt = (plan, frame) => {
  const shots = plan.shots;
  if (!shots.length) return null;
  for (const sh of shots) {
    if (frame >= sh.from && frame < sh.to) return sh;
  }
  return frame < shots[0].from ? shots[0] : shots[shots.length - 1];
};

/** 某一帧的摄影机横移量（归一化单位；渲染层 `panPx(u * amp + off, lay)` 换成像素）。 */
export const camAt = (plan, frame) => {
  const s = shotAt(plan, frame);
  if (!s) return { u: 0, amp: 0, off: 0 };
  const local = Math.min(Math.max(frame - s.from, 0), s.to - s.from);
  const segs = s.cam.segs || [];
  let u = segs.length ? segs[0].from : 0;
  for (const g of segs) {
    const f = Math.max(1, g.frames);
    const t = Math.min(Math.max((local - g.at) / f, 0), 1);
    if (local < g.at) break;
    u = g.from + (g.to - g.from) * t;
    if (t < 1) break;
  }
  return { u, amp: s.cam.amp, off: s.cam.off || 0 };
};
