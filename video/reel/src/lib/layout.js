/**
 * 四种画幅的版式。**每一种都要真的能看**，所以版式不是把 9:16 缩一缩，
 * 而是按可用空间重新排：
 *
 *   9x16  1080×1920  竖板占满中间（安全区 y∈[150,1700]），HUD 落在左右页边
 *   16x9  1920×1080  板子居中偏左，右侧一条文字栏
 *   1x1   1080×1080  板子居中
 *   4x5   1080×1350  板子居中
 *
 * 关键约束：**HUD 的四个块必须落在板子的左右页边里**，不能压在板面上。
 * 每个块的 x 是贴边线、w 是可用宽度；文字按 w 自动换行（不裁切）。
 * 相机在结尾 push-in 到 1.035 倍，板子会向外扩 ~1.7%，下面的 boardH 已经把
 * 这个扩张算进去。
 */
// 兜底用的板面宽高比（≈0.3514，细长竖板高:宽≈2.85:1）。**不再是真源**：
// 真实比例由数据算（见下面的 boardAspect），这里只在数据缺 W/H 时兜底。
export const BOARD_ASPECT = 33.02 / 93.98;

export const LAYOUTS = {
  '9x16': {
    W: 1080,
    H: 1920,
    boardH: 1230,
    boardCx: 540,
    boardCy: 800,
    hud: {
      tl: { x: 58, y: 168, w: 300 },
      tr: { x: 1022, y: 168, w: 300 },
      bl: { x: 58, y: 1580, w: 430 },
      br: { x: 1022, y: 1580, w: 300 },
    },
    // 收尾：标题在上，板子压低（低机位压主芯片，名字压在它上面）
    poster: { align: 'left', x: 86, titleY: 1152, titleSize: 58, nameSize: 28, footSize: 20, smallSize: 16, shiftX: 0, shiftY: 0.055, pull: 0.06, scrim: 'bottom' },
  },
  '16x9': {
    W: 1920,
    H: 1080,
    boardH: 900,
    boardCx: 470,
    boardCy: 540,
    hud: {
      tl: { x: 64, y: 76, w: 300 },
      tr: { x: 1856, y: 76, w: 300 },
      bl: { x: 64, y: 984, w: 430 },
      br: { x: 1856, y: 984, w: 380 },
    },
    poster: { align: 'left', x: 900, titleY: 286, titleSize: 62, nameSize: 24, footSize: 17, smallSize: 13, shiftX: -0.05, shiftY: 0.03, pull: 0.06, scrim: 'right' },
  },
  '1x1': {
    W: 1080,
    H: 1080,
    boardH: 800,
    boardCx: 540,
    boardCy: 500,
    hud: {
      tl: { x: 48, y: 44, w: 340 },
      tr: { x: 1032, y: 44, w: 340 },
      bl: { x: 48, y: 900, w: 430 },
      br: { x: 1032, y: 900, w: 300 },
    },
    poster: { align: 'left', x: 62, titleY: 706, titleSize: 38, nameSize: 18, footSize: 13, smallSize: 11, shiftX: 0, shiftY: 0.06, pull: 0.06, scrim: 'bottom' },
  },
  '4x5': {
    W: 1080,
    H: 1350,
    boardH: 1010,
    boardCx: 540,
    boardCy: 620,
    hud: {
      tl: { x: 52, y: 52, w: 330 },
      tr: { x: 1028, y: 52, w: 330 },
      bl: { x: 52, y: 1080, w: 430 },
      br: { x: 1028, y: 1080, w: 300 },
    },
    poster: { align: 'left', x: 66, titleY: 828, titleSize: 46, nameSize: 22, footSize: 16, smallSize: 13, shiftX: 0, shiftY: 0.06, pull: 0.06, scrim: 'bottom' },
  },
};

export const layoutFor = (id) => LAYOUTS[id] || LAYOUTS['9x16'];

/**
 * 收尾「真 3D 转台」的版面框。
 *
 * 3D 帧是 EDA 真实几何渲染出来的，裁到**整圈并集包围盒**后宽高比固定（≈0.8714），
 * 但板子在里面转，所以它比 2D 的细长板面宽得多（0.3514）。用 boardBox() 那个窄框会把
 * 画面压扁，所以每种画幅单独给一个框：高度取到**海报标题以上**，避免压字。
 */
export const TURNTABLE_ASPECT = 0.87137;
// top = 进入海报段后板子的位置（给标题让位）；center = 转台段里垂直居中的位置。
// 两者之间按 state.poster 插值，所以转台时板子居中、收尾时平滑上移。
const TT = {
  '9x16': { h: 950, cx: 540, top: 150, center: 470 },
  // 16:9 左上角是品牌字（tl 64,76 宽 300），板子必须让开它与右侧文字栏
  '16x9': { h: 720, cx: 620, top: 230, center: 230 },
  '1x1': { h: 680, cx: 540, top: 120, center: 220 },
  '4x5': { h: 800, cx: 540, top: 130, center: 300 },
};
/**
 * @param {string} id 画幅
 * @param {number} [poster] 0..1，海报段进度（0 = 转台段，1 = 完全进入收尾）
 */
export const turntableBox = (id, poster = 0) => {
  const t = TT[id] || TT['9x16'];
  const w = t.h * TURNTABLE_ASPECT;
  const y = t.center + (t.top - t.center) * poster;
  return { x: t.cx - w / 2, y, w, h: t.h };
};

/**
 * 板面宽高比：**由数据的真实宽高算**（`buildBoard()` 的 `index.W / index.H`），不写死。
 *
 * 为什么必须改（v4，2026-11-30）：这里原来写死 V5 的 `33.02/93.98`。V6a 的板框虽然仍是
 * 33.02×93.98，但 3D 转台用的 `board.obj` bbox 是 **32.995×100.614**（含天线悬出 6.63）——
 * 板子一旦换成别的尺寸/别的导出，写死的比例就会把板面拉扁或裁掉。
 *
 * 取哪一个宽高？提取器 `extract-board.mjs` 写的是：
 *   - `board.bbox` = **板框（GKO 外轮廓）的包围盒**（不是全图元包围盒），生成渲染坐标系的
 *     就是它（`viewBox = 0 0 W H`，W/H 由 bbox 反推）；
 *   - `board.widthMm/heightMm` = 同一个外轮廓的宽高，数值与 bbox 一致。
 * 实测 V6a 的 2D 渲染几何（outline ∪ copper ∪ pads ∪ components）**全部落在** 33.02×93.98
 * 之内（越界图元 0 个），所以用板框 bbox 不会裁切任何 2D 内容；天线那 6.63 mm 的悬出只存在于
 * 3D 模型（board.obj）里，不在 Gerber 2D 几何里。因此这里用 `index.W/index.H`：
 * 它与渲染坐标系同源，是「画出来的内容的真实宽高」。
 */
export const boardAspect = (index) => {
  const w = Number(index && index.W);
  const h = Number(index && index.H);
  return w > 0 && h > 0 ? w / h : BOARD_ASPECT;
};

/** 由 boardH 反推宽度与左上角；宽高比跟着数据走（四种画幅的 boardH 保持不变） */
export const boardBox = (lay, index) => {
  const h = lay.boardH;
  const w = h * boardAspect(index);
  return { x: lay.boardCx - w / 2, y: lay.boardCy - h / 2, w, h };
};
