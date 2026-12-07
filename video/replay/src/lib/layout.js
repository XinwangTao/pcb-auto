/**
 * 三种画幅的版式。版式不是把 9:16 缩一缩，而是按可用空间重排：
 *
 *   9x16  1080×1920  安全区 y∈[150,1700]（上 150 / 下 220，竖屏平台会压 UI）
 *   16x9  1920×1080  横向留白更大，字号不必等比放大
 *   1x1   1080×1080  方形，行距最紧
 *
 * 每个场景只读这里给的 pad/字号/行高，不自己写死像素。
 * hudTop / hudBottom 是四角 HUD 占用的横带，场景内容必须让开，否则文字会压在一起。
 */
export const LAYOUTS = {
  '9x16': {
    W: 1080,
    H: 1920,
    pad: 64,
    padTop: 150,
    padBottom: 220,
    hudTop: 92,
    hudBottom: 84,
    title: 46,
    body: 30,
    mono: 26,
    small: 20,
    tiny: 16,
    big: 96,
    rowH: 72,
    rowGap: 6,
  },
  '16x9': {
    W: 1920,
    H: 1080,
    pad: 84,
    padTop: 64,
    padBottom: 64,
    hudTop: 74,
    hudBottom: 66,
    title: 50,
    body: 34,
    mono: 28,
    small: 21,
    tiny: 17,
    big: 104,
    rowH: 52,
    rowGap: 3,
  },
  '1x1': {
    W: 1080,
    H: 1080,
    pad: 56,
    padTop: 56,
    padBottom: 56,
    hudTop: 66,
    hudBottom: 58,
    title: 42,
    body: 28,
    mono: 24,
    small: 19,
    tiny: 16,
    big: 76,
    rowH: 50,
    rowGap: 3,
  },
};

export const layoutFor = (id) => LAYOUTS[id] || LAYOUTS['9x16'];

/** 安全区（平台 UI 会压这里，内容不许出）。 */
export const contentBox = (lay) => ({
  x: lay.pad,
  y: lay.padTop,
  w: lay.W - lay.pad * 2,
  h: lay.H - lay.padTop - lay.padBottom,
});

/** 让开四角 HUD 之后真正给场景用的区域。 */
export const sceneBox = (lay) => ({
  x: lay.pad,
  y: lay.padTop + lay.hudTop,
  w: lay.W - lay.pad * 2,
  h: lay.H - lay.padTop - lay.padBottom - lay.hudTop - lay.hudBottom,
});
