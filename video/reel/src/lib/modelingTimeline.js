/**
 * AI 建模章的帧表 —— **组件与素材准备脚本共用的唯一真源**。
 *
 * 为什么不各写一份：组件里算 324 帧、清单里写 462 帧的话，总片会在章末黑一截
 * （或者把下一章掐掉几帧），而且这种错在渲染完才看得出来。
 * 所以 `chapter.totalFrames` 也是调 `buildModelingTimeline()` 算出来的
 * （见 `video/modeling/prepare-modeling.mjs` 与 `condense-modeling.mjs --chapter-frames`）。
 *
 * 帧表规则（2026-11-30 第二版；常量即协议）：
 *   每个 step/final/orbit 项的帧数 = `item.hold`，缺省 STEP_HOLD（18）
 *   + 2 段真实录屏 × 45 帧（1.5 s/段，插在第 12/30 个特征之后）
 *   其中 step 项是**视觉去重后**的图：36 张源图里只有 7 张互不相同
 *   （step-007..035 那 29 张在那个固定机位下是同一张图，相邻差 ≤1.5e-4）。
 *
 * 去重后的典型算式（实测）：
 *   7×18（step）+ 4×15（final）+ 24×2（orbit）+ 2×45（live）= 126+60+48+90 = **324 帧** = 10.8 s
 *
 * 为什么每项 18 帧（0.60 s）：0.20 s（6 帧）读不完一个特征名、也看不出「这一张和
 * 上一张差在哪」；而去重后只剩 7 张图，把省下来的帧数还给这几张，观感是
 * 「每一步都看清了」而不是「36 张一闪而过其中 29 张还长得一模一样」。
 *
 * 依赖这个总帧数的地方（改常量时必须一起重生成/重算）：
 *   · `video/modeling/prepare-modeling.mjs` → `modeling.json.chapterFrames`
 *   · `video/modeling/condense-modeling.mjs --chapter-frames <n>` → `modeling-video.json.chapter.totalFrames`
 *   · `reel/src/Showcase.jsx` 用它切建模章的 Sequence 长度
 *   · `reel/src/chapters/Modeling.jsx` 用它当帧表，并**硬断言**章长与之一致
 */
export const STEP_HOLD = 18;
export const DISSOLVE = 4;
export const LIVE_HOLD = 45;
export const ORBIT_PER_IMG = 2;
export const LIVE_AFTER_STEP = [2, 4]; // 在第 3、第 5 个**保留**特征之后插真实录屏

/**
 * 旧清单的缺省 hold（**只有在 item 没写 `hold` 时才用**）。
 *
 * 为什么需要它：旧 props（36 张特征图、每张 9 帧、章长 462）还会有人拿来渲。若缺省
 * 直接取 STEP_HOLD=18，旧清单会算出 36×18+90+48=786 ≠ 462，被下面的硬断言拦死 ——
 * 那是「行为变了」，不是「数据更严」。用旧缺省 9 就能把旧 props 原样渲出来
 * （36×9+2×45+24×2 = 462），而新清单每项都显式带 `hold`，走不到这条回退。
 */
export const LEGACY_HOLD = { step: 9, final: 9, orbit: 2 };

/**
 * 生成章内帧表。
 * @param {Array} steps  等轴测特征图（iso 清单里的 kind='step'，已视觉去重；每项可带 hold）
 * @param {Array|Object} lives  真实录屏段。**两种形状都认**（这是踩过的坑）：
 *        · 数组 `[seg1, seg2]`：`condense-modeling.mjs` 直接传 segments 数组，按序取；
 *        · 对象 `{ [stepIdx]: seg }`：组件用它指明「插在第几个特征之后」。
 *        以前只读 `lives[k]`（数组下标），于是组件传进来的对象永远命中不了，
 *        **两段真实录屏一帧都没进过时间线** —— 而且不报错，只是章里少了 90 帧，
 *        还会让「章长 = 帧表」这个契约看起来成立（实际差 90 帧全冻结）。两种形状都试。
 * @param {Array} orbits 环绕帧（kind='orbit'）
 * @param {Array} finals 成品角度（kind='final'，可选；旧清单没有就不排）
 */
export const buildModelingTimeline = (steps, lives, orbits, finals = []) => {
  const items = [];
  let f = 0;
  // 每项帧数 = 显式 hold；没有 hold 的旧清单走 LEGACY_HOLD（见上面注释）
  const holdOf = (item, kind, fallback) => {
    const h = Number(item && item.hold);
    if (Number.isFinite(h) && h > 0) return h;
    const legacy = LEGACY_HOLD[kind];
    return Number.isFinite(legacy) && legacy > 0 ? legacy : fallback;
  };
  const liveAt = new Map();
  LIVE_AFTER_STEP.forEach((stepIdx, k) => {
    const live = lives ? lives[k] || lives[stepIdx] : null;
    if (live) liveAt.set(stepIdx, live);
  });
  for (let i = 0; i < steps.length; i += 1) {
    const hold = holdOf(steps[i], 'step', STEP_HOLD);
    items.push({ kind: 'step', from: f, to: f + hold, step: steps[i], index: i, hold });
    f += hold;
    if (liveAt.has(i)) {
      const live = liveAt.get(i);
      items.push({ kind: 'live', from: f, to: f + LIVE_HOLD, live, hold: LIVE_HOLD });
      f += LIVE_HOLD;
    }
  }
  for (let i = 0; i < orbits.length; i += 1) {
    const hold = holdOf(orbits[i], 'orbit', ORBIT_PER_IMG);
    items.push({ kind: 'orbit', from: f, to: f + hold, orbit: orbits[i], index: i, hold });
    f += hold;
  }
  for (let i = 0; i < finals.length; i += 1) {
    const hold = holdOf(finals[i], 'final', STEP_HOLD);
    items.push({ kind: 'final', from: f, to: f + hold, final: finals[i], index: i, hold });
    f += hold;
  }
  return { items, totalFrames: f };
};
