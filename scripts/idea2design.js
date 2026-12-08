#!/usr/bin/env node
/**
 * idea2design.js —— 把一句自然语言想法编译成可跑通的 design JSON。
 *
 * 这不是"随便生成"，而是基于本仓库已实测通过的设计配方（d1–d6）做模式匹配 + 参数填充：
 *   配方来源：designs/d2（传感器模块）、d3（传感器+LDO+LED）、d4（+排针）、d6（RP2040 系统）
 *   器件来源：designs/_catalog.json（每条都经 lib_Device.getByLcscIds 实际校验存在）
 *
 * 用法：
 *   node scripts/idea2design.js "做一个 SHT30 温湿度传感器模块，带电源指示 LED，用排针引出"
 *   node scripts/idea2design.js "..." -o designs/d7-xxx.json
 *   node scripts/idea2design.js "..." --dry     只打印不落盘
 *
 * 退出码：0 成功编译；1 无法识别（缺器件/无匹配配方）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// ★ 目录走 catalog-index：v2 薄索引 + EDA 缓存回填成旧形状。
//   本文件下面所有对 p.name / p.package / p.trusted 的引用因此一字不用改，
//   而器件事实（封装、Basic/Extended）已经以 EDA 为准。
const { loadCatalog: loadCatalogInflated } = require('./catalog-index.js');
const CATALOG = loadCatalogInflated();
// ---------- 需求规则：唯一真源在 scripts/requirements.js ----------
// 这些表（KEYWORDS / FEATURES / UNSUPPORTED / 否定剥离 / 电压轨）原来只活在本文件里，
// 于是交付期（audit-design / fabcheck）看不见「用户当初要过什么」。
// 现在编译期与交付期 require 同一份，规则不再有第二处副本。
// 依赖方向是单向的：idea2design → requirements，反过来不行（requirements 不 require 业务模块）。
const REQ = require('./requirements');
// 只解构本文件真正调用的。辅助函数（stripNegated / catalogOutputRails /
// requestedOutputRails / unsupportedUnserved）已经搬到 requirements.js，
// 由那边的 auditCoverage / auditUnsupported / matchedParts 内部调用 ——
// 这里再解构一次就是「留着没用的名字」，下次改共享模块时会让人误以为编译期也依赖它。
const {
  KEYWORDS,
  FEATURES,
  UNSUPPORTED,
  auditVoltageRails,
  matchedParts,
  auditCoverage,
  auditUnsupported,
  // --free 起点用它从想法里抽「型号 token」（BME680 / STM32F103C8T6 这类）作为待查键。
  // 注意导出名是 modelTokens；写成 ideaModelTokens 会安静地拿到 undefined
  // —— 而 `typeof x === 'function' ? ... : []` 这种写法会让它降级成空数组且不报错，
  // 于是「想法里没有可识别的型号」这句错话会被打印出来。第一次就踩了这个。
  modelTokens,
} = REQ;

// ---------- 关键词 -> 器件映射 ----------
// 顺序敏感：先匹配更具体的词，避免 "10uF" 被 "电容" 抢先。

const byLcsc = new Map(CATALOG.parts.map((p) => [p.lcsc, p]));
const part = (lcsc) => byLcsc.get(lcsc);
const has = (idea, re) => re.test(idea);


// 这样将来往 _catalog.json 补了料，这条拦截会自动失效，不必再改代码。





// ---------- 充电 / 显示 装配块 ----------
// 两个配方（传感器、RP2040）都要用，抽出来避免复制粘贴走样。
function addCharger(addPart, connections, supplyNet, noConnect) {
  // TP4056 实测引脚：1=TEMP 2=PROG 3=GND 4=VCC 5=BAT 6=STDBY# 7=CHRG# 8=CE 9=EP
  const U = addPart('C16581', 'TP4056');
  connections.push(
    [U, '4', supplyNet],       // VCC 自 5V 取电
    [U, '3', 'GND'],
    [U, '9', 'GND'],           // EP 散热焊盘必须接地
    [U, '8', supplyNet],       // CE 拉高使能充电
    [U, '1', 'GND'],           // TEMP 接地=屏蔽温度检测（否则悬空会停充）
    [U, '5', 'VBAT'],
  );
  // PROG 电阻定充电电流：I = 1200/R_PROG(mA)。
  // 目录里没有 1.2k，只有 1k 和 5.1k。用 1k 会得到 1.2A，**超过 TP4056 的 1A 额定**；
  // 所以取 5.1k → 约 235mA，虽慢但绝对在规格内（慢充对无人值守的太阳能/电池板无影响）。
  const Rp = addPart('C25905', '5.1k');
  connections.push([Rp, '1', 'PROG'], [Rp, '2', 'GND'], [U, '2', 'PROG']);
  // 电池座
  const H = addPart('C131337', 'BATT-2P');
  connections.push([H, '1', 'VBAT'], [H, '2', 'GND']);
  // 充电状态灯：CHRG# 拉低点亮
  const Rc = addPart('C11702', '1k');
  const Dc = addPart('C2297', 'LED-Red');
  connections.push([Rc, '1', supplyNet], [Rc, '2', 'CHRG_A'], [Dc, '1', 'CHRG_A'], [Dc, '2', 'CHRG']);
  connections.push([U, '7', 'CHRG']);
  // STDBY# 是开漏状态输出，本配方只用 CHRG# 一路指示，另一路确实不用。
  // 不用就必须显式写进 noConnect，否则静态审计分不清「忘了接」和「有意不接」。
  if (noConnect) noConnect.push(`${U}.STDBY`);
  return U;
}

function addOled(addPart, connections, supplyNet) {
  // OLED 实测引脚：1=GND 2=VCC 3=SCL 4=SDA
  const DS = addPart('C5248080', 'OLED-0.96');
  connections.push(
    [DS, '1', 'GND'], [DS, '2', supplyNet],
    [DS, '3', 'SCL'], [DS, '4', 'SDA'],
  );
  const C = addPart('C14663', '100nF');
  connections.push([C, '1', supplyNet], [C, '2', 'GND']);
  return DS;
}



// 位号分配：按目录里的 designator 前缀递增
function makeAllocator() {
  const used = {};
  return (prefix) => {
    used[prefix] = (used[prefix] || 0) + 1;
    return `${prefix}${used[prefix]}`;
  };
}

/**
 * 产出「自由设计」的起点：不伪造拓扑，只把能确定的部分确定下来，其余列成 TODO。
 *
 * 返回结构与 compile() 一致（ok/design/stats/warnings），外加：
 *   design._incomplete = true    —— 明确标志，design-lint 会因此拒绝构建
 *   design._unresolved = [...]   —— 想法里点名但目录里没有的型号 token
 *   design._todo       = [...]   —— 必须补齐的具体事项
 *
 * 为什么 _unresolved 用「型号 token」而不是原句：ideaModelTokens() 已能从自然语言里
 * 抽 USBLC6 / AMS1117 / BME680 这类串，那正是拿去立创反查的键。原句给人看，token 给机器用。
 *
 * ★ 为什么不自动连线：一块板的电气正确性取决于拓扑（去耦放哪、上拉多大、电源怎么走）。
 * 自动「猜」出来的拓扑看起来像块板、DRC 也可能通过（DRC 只查几何），然后有人拿它去下单。
 * 这正是本仓库明确禁止的那类失败。
 */
function buildFreeSkeleton(idea) {
  /*
   * 型号 token 用导出的 modelTokens()。**不要**写 `typeof f === 'function' ? f(...) : []`：
   * 那种写法会在函数不存在时静默降级成空数组，于是打印「想法里没有可识别的型号」——
   * 一句听起来合理、实际是「我没读到输入」的错话（本仓库记了 10 次同类）。
   * 取不到就应该炸，让调用方看见。
   */
  if (typeof modelTokens !== 'function') {
    throw new Error('requirements.js 没有导出 modelTokens —— --free 无法抽取型号，这是契约变更，不要静默降级');
  }
  const toks = [...modelTokens(idea)];
  const design = {
    name: 'free-' + (toks[0] ? String(toks[0]).toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'design'),
    friendly: String(idea || '').slice(0, 60),
    boardWidthMil: 1000,
    boardHeightMil: 800,
    components: [],
    connections: [],
    _incomplete: true,
    _unresolved: toks,
    _todo: [
      toks.length
        ? '为这些型号补立创料号并加进 components：' + toks.join(', ')
        : '想法里没有可识别的型号 —— 请明确主器件（例如「BME680」「STM32F103C8T6」）',
      '补 connections：每个器件的电源脚必须接到电源网，地脚必须接到地',
      '电源网必须有能量来源（连接器 / 电池 / 稳压器输出）',
      '补齐后跑：node cli/pcb.mjs design-lint <这个文件>',
      'design-lint 通过后再跑 build',
    ],
  };
  return {
    ok: true,
    design,
    warnings: [
      '--free：产出的是一份**起点**，不是可构建的设计（_incomplete: true）。',
      '连接关系没有生成 —— 电气拓扑必须由你（或 AI）按实际电路给出。',
      'design-lint 会拒绝构建这份文件，直到 _todo 全部完成。',
    ],
    stats: { components: 0, connections: 0, nets: 0, netsList: [] },
  };
}

function compile(idea, opts) {
  const allowPartial = !!(opts && opts.allowPartial);
  const warnings = [];
  const picked = matchedParts(idea);

  if (picked.size === 0) {
    // 先看是不是"有功能需求但目录里一个都没有"，那样报缺口比报"认不出器件"有用得多
    const missAll = FEATURES.filter((f) => f.re.test(idea));
    if (missAll.length > 0) {
      return {
        ok: false,
        reason:
          '想法里的功能在器件目录里一个都没有对应器件：\n' +
          missAll.map((m) => `  ✗ ${m.need} —— ${m.why}`).join('\n') +
          '\n\n请在 designs/_catalog.json 增补器件，或改写想法。',
        missing: missAll.map((m) => ({ feature: m.need, why: m.why })),
      };
    }
    /*
     * --free：不拒绝，改为产出「起点」。
     *
     * 走到这里说明想法里一个目录内的器件都没认出来。这时**不能**编一块板出来
     * （那会做出缺少该功能的板子却照样报通过），但可以给一个诚实的起点：
     * 型号 token 提出来、下一步列清楚。后续由 AI 按目录事实补 lcsc 与连接，
     * 再由 design-lint 校验。
     */
    if (opts && opts.free) {
      return buildFreeSkeleton(idea);
    }
    return { ok: false, reason: '想法里认不出任何已核实器件，无法编译。请在 _catalog.json 增补器件或改写想法。' };
  }

  // 目录里根本没有的器件：先于覆盖审计拦下（这是更根本的原因）
  const unservable = auditUnsupported(idea, picked);
  if (unservable.length > 0 && !allowPartial) {
    return {
      ok: false,
      reason:
        '想法点名了 ' + unservable.length + ' 类器件，但 designs/_catalog.json 里没有可用料号、' +
        '配方也没有对应能力，拒绝生成（否则会做出一块完全不含该功能的板子却照样报通过）：\n' +
        unservable.map((m) => `  ✗ ${m.feature}`).join('\n') +
        '\n\n解决方式（任选）：\n' +
        '  1) 在 designs/_catalog.json 增补上述器件（需含 lcsc/package/pins/tags），再重跑；\n' +
        '  2) 改写想法，去掉这些功能；\n' +
        '  3) 加 --allow-partial 明确接受"这些功能不做"。',
      unservable,
    };
  }
  if (unservable.length > 0) {
    for (const m of unservable) warnings.push(`已跳过目录不支持的器件（--allow-partial）：${m.feature}`);
  }

  // 需求覆盖审计：认不出的功能必须拦下，绝不允许"少做了功能还报全绿"
  const missing = auditCoverage(idea, picked);
  if (missing.length > 0 && !allowPartial) {
    return {
      ok: false,
      reason:
        '想法里有 ' + missing.length + ' 项需求在器件目录中没有对应器件，' +
        '拒绝生成（否则会做出一块缺少这些功能的板子却照样报通过）：\n' +
        missing.map((m) => `  ✗ ${m.feature} —— ${m.why}`).join('\n') +
        '\n\n解决方式（任选）：\n' +
        '  1) 在 designs/_catalog.json 增补上述器件（需含 lcsc/package/pins/tags），再重跑；\n' +
        '  2) 改写想法，去掉这些功能；\n' +
        '  3) 加 --allow-partial 明确接受"只做已覆盖的功能"。',
      missing,
    };
  }
  if (missing.length > 0) {
    for (const m of missing) warnings.push(`已跳过未覆盖功能（--allow-partial）：${m.feature}`);
  }

  // ---------- 决定配方级别 ----------
  const wanted = new Set(picked);
  const isMcu = wanted.has('C2040');
  // ESP32-C3 模组最小系统。引脚映射全部来自 eda.lib_Symbol.getGeometry 实测
  // （2026-12-06）：19 个符号引脚 / 27 个封装焊盘，
  //   1=3V3 2=EN 3=IO4 4=IO5 5=IO6 6=IO7 7=IO8 8=IO9 9=GND
  //   10=IO10 11=RXD 12=TXD 13=IO18 14=IO19 15=IO3 16=IO2 17=IO1 18=IO0 19=EP
  // 不是按 datasheet 顺序猜的。
  const isEsp32C3 = wanted.has('C2934560');
  // ---- 2026-12-06 新增的四类分立/外设板 ----
  // 它们的共同点：**不需要主控也能独立成板**（时钟源、按键板、IMU 模块、音频模块），
  // 所以各自一个配方；需要主控时再由 ESP32-C3 分支挂载（见下方复合逻辑）。
  const wantsXtal32k = wanted.has('C32346');   // 32.768kHz RTC 晶体
  const wantsXtal12m = wanted.has('C9002');    // 12MHz 主晶体
  const wantsXtalLoadCap = wanted.has('C1548'); // 15pF 负载电容
  const wantsButton = wanted.has('C2832146');  // 轻触开关
  const wantsImu = wanted.has('C2912107');     // MPU6050 六轴
  const wantsMic = wanted.has('C2875567');     // I2S MEMS 麦克风
  const wantsAmp = wanted.has('C910544');      // MAX98357A I2S 功放
  const wantsUsbc = wanted.has('C165948');     // Type-C 16P
  // 【点了 USB ESD 就等于要 USB 入口】实测：「带 USBLC6 ESD 保护的 ESP32 板」
  // 只命中 C7519 不命中 C165948，于是落到最小系统分支，被「点名却没装」拒掉。
  // 但 USBLC6 是串在 USB 数据线上的器件 —— 没有 USB 入口时它无处可放。
  // 所以 wantsEsd 成立时把 USB-C 入口一并拉起来（并给警告说明这是推断）。
  const wantsEsd = wanted.has('C7519');        // USBLC6 ESD 阵列
  const wantsUsbPort = wantsUsbc || wantsEsd;
  const isSensor = wanted.has('C86346');
  const wantsLdo = wanted.has('C6186');
  const wantsLed = wanted.has('C2297');
  const wantsHeader = wanted.has('C9900192758') || wanted.has('C20610231');
  // 新增能力（引脚均已用 lib_Symbol.getGeometry 实测，不是猜的）
  const wantsCharger = wanted.has('C16581');   // TP4056 锂电充电
  const wantsOled = wanted.has('C5248080');    // 0.96" I2C OLED
  const wantsDiode = wanted.has('C191023');    // 1N5819WS 肖特基（太阳能防反接/续流）
  const wantsBattConn = wanted.has('C131337'); // 2P 电池座
  // 电机驱动板（TB6612FNG 双路 H 桥）。引脚号来自 eda.lib_Symbol.getGeometry
  // 实测（2026-12-05），不是按 datasheet 顺序猜的 —— 它的 AO1/AO2 是**成对**的
  // （1+2 / 5+6），漏掉一半会让 H 桥少一个半桥的电流通路，而网表仍然自洽。
  const wantsMotor = wanted.has('C88224');
  // 闭环步进驱动（TMC2209 + MT6701 + ESP32-S3 + CAN）
  const wantsStepper = wanted.has('C2150710');
  // Flash 默认必带（RP2040 无内置 Flash，不挂 Flash 无法启动）；用户点名 W25Q 时也算
  const wantsFlash = true;

  // 连接器口径：想过"22P"就优先长排针
  const headerLcsc = wanted.has('C20610231') ? 'C20610231' : (wanted.has('C9900192758') ? 'C9900192758' : null);
  // 想引出的信号条数决定用几 P
  const headerPins = headerLcsc === 'C20610231' ? 22 : 8;

  const des = makeAllocator();
  const components = [];
  const connections = [];
  // 有意不接的引脚（位号.引脚名）。必须由配方显式登记——绝不在 finish() 里
  // 按"审计没要求"自动补 NC，那等于用 noConnect 掩盖漏连。
  const noConnect = [];
  const addPart = (lcsc, value, designatorOverride) => {
    const p = part(lcsc);
    if (!p) throw new Error(`catalog 缺 ${lcsc}`);
    const d = designatorOverride || des(p.designator);
    components.push({ des: d, lcsc, value: value || p.name });
    if (!p.trusted) warnings.push(`${d}=${lcsc} 是社区上传件（无原厂/datasheet），下单前需人工复核`);
    return d;
  };

  // ---------- RP2040 系统配方 ----------
  if (isMcu) {
    const U1 = addPart('C2040', 'RP2040');
    const p = part('C2040');
    for (const n of p.pins.IOVDD) connections.push([U1, n, '3V3']);
    for (const n of p.pins.DVDD) connections.push([U1, n, '1V1']);
    connections.push([U1, p.pins.VREG_VOUT, '1V1']);
    connections.push([U1, p.pins.VREG_IN, '3V3']);
    connections.push([U1, p.pins.ADC_AVDD, '3V3']);
    connections.push([U1, p.pins.USB_VDD, '3V3']);
    for (const n of p.pins.GND) connections.push([U1, n, 'GND']);
    for (const k of ['QSPI_SCLK','QSPI_SD0','QSPI_SD1','QSPI_SD2','QSPI_SD3','QSPI_SS','USB_DP','USB_DM','RUN','SWCLK','SWD']) {
      connections.push([U1, p.pins[k], k]);
    }
    // XIN/XOUT：本配方不带晶振，RP2040 可走内部环形振荡器，这两脚确实不用。
    // 但必须显式声明 noConnect，否则静态审计无法区分「忘了接」和「有意不接」。
    noConnect.push(`${U1}.XIN`, `${U1}.XOUT`);

    // QSPI Flash：RP2040 必须外挂 Flash 才能启动，QSPI 六根线必须接到真实器件。
    // 拓扑已由 designs/d7-rp2040-flash.json 实测通过（W25Q16 SOIC-8 引脚映射）。
    if (wantsFlash || true) {
      const UF = addPart('C131025', 'W25Q16JVSSIQ');
      const fmap = [
        [1, 'QSPI_SS'], [2, 'QSPI_SD1'], [3, 'QSPI_SD2'],
        [5, 'QSPI_SD0'], [6, 'QSPI_SCLK'], [7, 'QSPI_SD3'],
      ];
      for (const [fp, net] of fmap) connections.push([UF, String(fp), net]);
      connections.push([UF, '8', '3V3'], [UF, '4', 'GND']);
      // Flash 也需要就近去耦
      const CF = addPart('C14663', '100nF');
      connections.push([CF, '1', '3V3'], [CF, '2', 'GND']);
    }

    // LDO 供电
    if (wantsLdo || true) {
      const U2 = addPart('C6186', 'AMS1117-3.3');
      connections.push([U2, '1', 'GND'], [U2, '2', '3V3'], [U2, '3', '5V']);
      const C1 = addPart('C440198', '10uF');
      connections.push([C1, '1', '5V'], [C1, '2', 'GND']);
      const C2 = addPart('C440198', '10uF');
      connections.push([C2, '1', '3V3'], [C2, '2', 'GND']);
    }
    // 去耦
    for (const net of ['3V3', '3V3', '3V3', '1V1']) {
      const C = addPart('C14663', '100nF');
      connections.push([C, '1', net], [C, '2', 'GND']);
    }
    // USB CC 下拉
    for (const net of ['USB_DP', 'USB_DM']) {
      const R = addPart('C25905', '5.1k');
      connections.push([R, '1', net], [R, '2', 'GND']);
    }
    // 状态 LED
    if (wantsLed) {
      const R = addPart('C11702', '1k');
      const D = addPart('C2297', 'KT-0805G');
      connections.push([R, '1', '3V3'], [R, '2', 'LED_A'], [D, '1', 'LED_A'], [D, '2', 'GND']);
    }
    // RP2040 排针不是可选件：RUN/SWCLK/SWD 是烧录口、USB_DP/DM 是数据口，
    // 不引出就等于板子无法调试和使用。所以无条件加，不依赖想法里有没有写"排针"。
    {
      const H = addPart(headerLcsc || 'C9900192758', `${headerPins}P`);
      // QSPI 六根线已经在 RP2040 与 Flash 之间连好，不需要再引到排针；
      // 之前把 QSPI 塞进排针表，8 脚排针接不下就被截断，
      // 导致 RUN/SWCLK/SWD 或 QSPI_* 只连一个引脚，板子烧不进程序。
      const sigs = ['5V', 'GND', '3V3', 'RUN', 'SWCLK', 'SWD', 'USB_DP', 'USB_DM'];
      let pin = 1;
      for (const s of sigs) {
        if (pin > headerPins) break;
        connections.push([H, String(pin++), s]);
      }
      while (pin <= headerPins) connections.push([H, String(pin++), 'GND']);
    }
    return finish(idea, components, connections, warnings,
      { boardWidthMil: 1600, boardHeightMil: 1200, complexity: 'RP2040 系统' }, noConnect);
  }

  const wantsOsc = wanted.has('C5346432');     // 有源晶振（振荡器）
  // 频率选型：想法里明确写 20MHz 就用 20MHz 那颗，否则默认 60MHz。
  // 【为什么在配方层选而不是加一条 KEYWORDS】试过加 `20m...` 的 KEYWORDS —— 实测
  // 「20MHz 有源晶振」会同时命中两颗，而 first-match-wins 取到的仍是 60MHz，
  // 等于写了一条不起作用的规则。频率是硬指标，读想法里的数字比猜关键词可靠。
  const ideaText = String(idea || '');
  const wantsOsc20m = wantsOsc && /(?<!\d)20\s*m(?:hz)?(?!\d)/i.test(ideaText)
    && !/(?<!\d)60\s*m(?:hz)?(?!\d)/i.test(ideaText);
  // ---------- 有源振荡器板配方（OSC + 去耦 + 输出引出）----------
  // 场景：「做一个有源晶振的时钟源板」「做一颗 3.3V 时钟发生器」。
  //
  // 【与无源晶体板的本质区别 —— 这条必须写在配方里，不能靠注释带过】
  //   无源晶体：2 电极 + 两侧负载电容，接到 MCU 的 XIN/XOUT（MCU 内部驱动）。
  //   有源振荡器：自带起振电路，**只要 VDD/GND 就持续输出方波**，OUT 接 MCU 的 CLKIN。
  //   所以它能独立成板、能直接驱动多个负载 —— 但也因此**必须有电源脚**，
  //   一旦被当成晶体画（两端接排针），上电不振，且静态审计不会报错。
  //
  // 【引脚全部来自 lib_Symbol.getGeometry 实测，见 docs/pinmaps/pinmaps.json】
  //   C5346432 SMD7050-4P：1=E/D 2=GND 3=OUT 4=VDD
  //   C18240986 SMD7050-4P：同一套 4 脚约定（AKER 原厂同封装）
  //
  // 【供电电压是核实过的】60MHz 那颗描述字段写明「工作电压:3.3V;输出模式:CMOS」。
  // 同一搜结果里的 C1994093(ASAK2-32.768kHz) 是 **1.8V** 件 —— 绝不能接 3V3，
  // 所以它没进 KEYWORDS（凭"32.768k"就选它会做出过压烧片子的板）。
  if (wantsOsc && !isMcu && !isEsp32C3 && !isSensor && !wantsStepper && !wantsMotor
      && !wantsCharger && !wantsOled && !wantsImu && !wantsAmp && !wantsMic) {
    // 【LDO 可挂】**只在想法同时点名 LDO 时**才加。
    // 实测踩过：「做一个 3.3V 时钟发生器」里那个 `3.3V` 命中了 LDO 稳压配方的关键词，
    // 于是 picked 里多出 C6186，而本分支没消费它 ⇒ 被「点名了但装不上去」拒掉。
    // 但用户的真实意图是"给我一个 3.3V 的时钟源"，不是"给我做一个 5V→3.3V 稳压模块"。
    // 处理：想法点名 LDO 就真的挂上（5V 进、3.3V 出、振荡器挂 3V3），这样两种意图都对。
    const vcc = wantsLdo ? '3V3' : '3V3';
    if (wantsLdo) {
      const U = addPart('C6186', 'AMS1117-3.3');
      const pl = part('C6186');
      connections.push([U, pl.pins.VIN, '5V'], [U, pl.pins.GND, 'GND'],
        [U, pl.pins.VOUT, '3V3'], [U, pl.pins.TAB, '3V3']);
      const Ci = addPart('C440198', '10uF');
      connections.push([Ci, '1', '5V'], [Ci, '2', 'GND']);
      const Co = addPart('C440198', '10uF');
      connections.push([Co, '1', '3V3'], [Co, '2', 'GND']);
      warnings.push('已按想法加 AMS1117-3.3：5V 进、3.3V 出，振荡器从 3V3 取电。');
    }
    const X = addPart(wantsOsc20m ? 'C18240986' : 'C5346432',
      wantsOsc20m ? 'OSC-20MHz' : 'OSC-60MHz');
    const px = part(wantsOsc20m ? 'C18240986' : 'C5346432');
    // 电源 + 地
    connections.push([X, px.pins.VDD, vcc], [X, px.pins.GND, 'GND']);
    // E/D 使能：拉高 = 输出使能。悬空虽多数件内部上拉，但**不依赖默认值**更稳。
    connections.push([X, px.pins['E/D'], vcc]);
    // 输出网
    connections.push([X, px.pins.OUT, 'CLK_OUT']);
    // 去耦：有源振荡器对电源噪声敏感（相位抖动直接恶化），10uF + 100nF 就近放
    const Cb = addPart('C440198', '10uF');
    connections.push([Cb, '1', vcc], [Cb, '2', 'GND']);
    const Cd = addPart('C14663', '100nF');
    connections.push([Cd, '1', vcc], [Cd, '2', 'GND']);
    // 排针引出：电源 / GND / CLK_OUT（点名了 LDO 就把 5V 也引出来，方便级联）
    const sigs = wantsLdo ? ['5V', vcc, 'GND', 'CLK_OUT'] : [vcc, 'GND', 'CLK_OUT'];
    const hdrLcsc = headerLcsc || 'C9900192758';
    const hdrPins = hdrLcsc === 'C20610231' ? 22 : (hdrLcsc === 'C5156617' ? 10 : 8);
    const H = addPart(hdrLcsc, `${hdrPins}P`);
    let pin = 1;
    for (const s of sigs) { if (pin > hdrPins) break; connections.push([H, String(pin++), s]); }
    while (pin <= hdrPins) connections.push([H, String(pin++), 'GND']);
    warnings.push('有源振荡器板：自带起振，通 3.3V 即在 CLK_OUT 输出 60MHz CMOS 方波，'
      + '可直接接 MCU 的 CLKIN（不是接 XIN/XOUT）。E/D 已拉高使能。'
      + '输出为 3.3V CMOS 电平，驱动对端须接受 3.3V 输入。');
    const bwo = Math.max(1000, hdrPins * 110 + 300);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: bwo, boardHeightMil: 750, complexity: '有源振荡器板' }, noConnect);
  }

  // ---------- 时钟源板配方（晶体 + 负载电容，无主控）----------
  // 场景：「做一个 12MHz 晶振板」「做一颗 32.768kHz 的 RTC 时钟源」这类——
  // 用户要的就是一颗带负载电容、能插到别处用的时钟源板。
  //
  // 【为什么两个晶体不能共用一条通路】12MHz 是 MCU 主时钟（配 15~22pF），
  // 32.768kHz 是 RTC 时钟（配 12~18pF）。频率和负载电容都不同，
  // 若两者同时被点名就都装上（「双时钟」是真实需求），但各自配自己的电容。
  //
  // 【引脚全部来自 getGeometry 实测，见 docs/pinmaps/pinmaps.json】
  //   C9002  12MHz SMD3225-4P：1=OSC1 3=OSC2 2=GND 4=GND（外壳两脚都要接地）
  //   C32346 32.768k SMD3215-2P：1/2 是晶体两端，无外壳地
  if ((wantsXtal12m || wantsXtal32k) && !isMcu && !isEsp32C3 && !isSensor
      && !wantsStepper && !wantsMotor && !wantsCharger && !wantsOled) {
    const xtals = [];
    if (wantsXtal12m) xtals.push({ lcsc: 'C9002', label: '12MHz', netA: 'X1_OSC1', netB: 'X1_OSC2', twoGnd: true });
    if (wantsXtal32k) xtals.push({ lcsc: 'C32346', label: '32.768kHz', netA: 'Y1_OSC1', netB: 'Y1_OSC2', twoGnd: false });
    for (const x of xtals) {
      const Y = addPart(x.lcsc, x.label);
      const px = part(x.lcsc);
      // 晶体两端
      connections.push([Y, px.pins.OSC1, x.netA], [Y, px.pins.OSC2, x.netB]);
      // 外壳地：4 脚晶振的两个 GND 都要接地（只接一个 = 外壳悬空，EMI 变差）
      if (x.twoGnd) {
        connections.push([Y, px.pins.GND1, 'GND'], [Y, px.pins.GND2, 'GND']);
      }
      // 两侧负载电容（每端一颗到地）—— 晶振没它频率会偏，这不是可选项
      for (const net of [x.netA, x.netB]) {
        const C = addPart('C1548', '15pF');
        connections.push([C, '1', net], [C, '2', 'GND']);
      }
    }
    // 把晶体两端引到排针，这样它能插到别的板上用
    const sigs = [];
    for (const x of xtals) sigs.push(x.netA, x.netB);
    sigs.push('GND');
    const hdrLcsc = headerLcsc || 'C9900192758';
    const hdrPins = hdrLcsc === 'C20610231' ? 22 : (hdrLcsc === 'C5156617' ? 10 : 8);
    const H = addPart(hdrLcsc, `${hdrPins}P`);
    let pin = 1;
    for (const s of sigs) { if (pin > hdrPins) break; connections.push([H, String(pin++), s]); }
    while (pin <= hdrPins) connections.push([H, String(pin++), 'GND']);
    warnings.push('时钟源板：负载电容按 15pF 给（C0G）。实际取值要看晶体规格书的 CL 与本板杂散电容，'
      + '12MHz 常用 15~22pF、32.768kHz 常用 12~18pF，下单前请按晶体 datasheet 复核。');
    const bw = Math.max(900, hdrPins * 110 + 300);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: bw, boardHeightMil: 700, complexity: '时钟源板' }, noConnect);
  }

  // ---------- 按键板配方（轻触开关 + 上拉 + 可选指示灯）----------
  // 场景：「做一个按键控制的小灯」「做一块单键输入板」。
  // 不需要主控：开关 + 上拉电阻就能构成一个可插到别处的按键模块。
  //
  // 【开关只有 2 脚（getGeometry 实测），按下导通 1↔2】
  // 接法：1 接信号网，2 接 GND；信号网再经 10k 上拉到 3V3。
  // 按下时信号被拉到 GND，松开时被上拉到 3V3 —— 低有效，与常见 MCU 用法一致。
  if (wantsButton && !isMcu && !isEsp32C3 && !isSensor && !wantsStepper
      && !wantsMotor && !wantsCharger && !wantsOled && !wantsImu && !wantsAmp && !wantsMic) {
    const SW = addPart('C2832146', '轻触开关');
    const btnNet = 'BTN';
    connections.push([SW, '1', btnNet], [SW, '2', 'GND']);
    // 上拉 10k
    const Rp = addPart('C25804', '10k');
    connections.push([Rp, '1', '3V3'], [Rp, '2', btnNet]);
    // 去抖电容：100nF 与开关并联。纯硬件去抖，不给固件加负担。
    const Cd = addPart('C14663', '100nF');
    connections.push([Cd, '1', btnNet], [Cd, '2', 'GND']);
    const sigs = ['3V3', 'GND', btnNet];
    // 可选指示灯
    if (wantsLed) {
      const R = addPart('C11702', '1k');
      const Dp = addPart('C2297', 'KT-0805G');
      connections.push([R, '1', '3V3'], [R, '2', 'LED_A'], [Dp, '1', 'LED_A'], [Dp, '2', 'GND']);
      sigs.push('LED_A');
    }
    const hdrLcsc = headerLcsc || 'C9900192758';
    const hdrPins = hdrLcsc === 'C20610231' ? 22 : (hdrLcsc === 'C5156617' ? 10 : 8);
    const H = addPart(hdrLcsc, `${hdrPins}P`);
    let pin = 1;
    for (const s of sigs) { if (pin > hdrPins) break; connections.push([H, String(pin++), s]); }
    while (pin <= hdrPins) connections.push([H, String(pin++), 'GND']);
    warnings.push('按键板：开关为 2 脚轻触开关（1↔2 按下导通）。信号低有效，'
      + '已配上拉 10k + 去抖 100nF；长按/双击等逻辑由上层固件处理。');
    const bw2 = Math.max(800, hdrPins * 110 + 300);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: bw2, boardHeightMil: 600, complexity: '按键板' }, noConnect);
  }

  // ---------- IMU 板配方（MPU6050 六轴，I2C 引出）----------
  // 场景：「做一个姿态检测模块」「做一块跌倒检测的板子」（不带主控，作为 I2C 从机模块）。
  //
  // 【引脚全部来自 getGeometry 实测，见 docs/pinmaps/pinmaps.json】
  //   C2912107 MPU6050 QFN-24-EP(4x4)，25 焊盘：
  //     1=CLKIN 6=AUX_DA 7=AUX_CL 8=VLOGIC 9=AD0 10=REGOUT 11=FSYNC 12=INT
  //     13=VDD 18=GND 20=CPOUT 23=SCL 24=SDA 25=EP
  //     2/3/4/5/14/15/16/17=NC，19/21/22=RESV
  //
  // 【几个「漏了就废」的脚，抄 datasheet 不够、必须实测对上】
  //   · VLOGIC(8) 是 IO 电平域，**必须接 3V3**，不是接 VDD 就完事；
  //     漏接它 I2C 无输出、芯片也不响应 —— 这是最容易被漏掉的一脚。
  //   · CPOUT(20) 必须挂 2.2nF 到地（电荷泵储能），目录里 C3850164 正好是 2.2nF。
  //   · REGOUT(10) 必须挂 100nF 到地（内部稳压输出）。
  //   · AD0(9) 接地 ⇒ 地址 0x68（接 VLOGIC 则 0x69）。
  //   · CLKIN(1) 接地 = 用内部 8MHz 振荡器（不接地则悬空，可能不起振）。
  //   · FSYNC(11) 接地 = 关闭帧同步（datasheet：不用时接 GND）。
  //   · EP(25) 是散热焊盘，必须接地。
  if (wantsImu && !isMcu && !isEsp32C3 && !isSensor && !wantsStepper && !wantsMotor
      && !wantsCharger && !wantsOled && !wantsAmp && !wantsMic) {
    const U = addPart('C2912107', 'MPU6050');
    const p = part('C2912107');
    // 电源
    connections.push([U, p.pins.VDD, '3V3'], [U, p.pins.VLOGIC, '3V3']);
    connections.push([U, p.pins.GND, 'GND'], [U, p.pins.EP, 'GND']);
    // I2C 与地址/时钟配置
    connections.push([U, p.pins.SCL, 'SCL'], [U, p.pins.SDA, 'SDA']);
    connections.push([U, p.pins.AD0, 'GND']);      // 地址 0x68
    connections.push([U, p.pins.CLKIN, 'GND']);    // 内部振荡器
    connections.push([U, p.pins.FSYNC, 'GND']);    // 关闭帧同步
    // 电荷泵与内部稳压的强制电容
    const Ccp = addPart('C3850164', '2.2nF');
    connections.push([Ccp, '1', 'CPOUT'], [Ccp, '2', 'GND']);
    connections.push([U, p.pins.CPOUT, 'CPOUT']);
    const Crg = addPart('C14663', '100nF');
    connections.push([Crg, '1', 'REGOUT'], [Crg, '2', 'GND']);
    connections.push([U, p.pins.REGOUT, 'REGOUT']);
    // 电源去耦（VDD 与 VLOGIC 各一颗，就近）
    for (const _ of [0, 1]) {
      const C = addPart('C14663', '100nF');
      connections.push([C, '1', '3V3'], [C, '2', 'GND']);
    }
    // I2C 上拉 4.7k × 2（3V3 侧）。目录里没有 4.7k，用 5.1k（C25905）——
    // 3.3V/5.1k ≈ 0.65mA，在 I2C 标准模式 3mA 限内，比 1k 安全（1k 会到 3.3mA 超限）。
    for (const net of ['SCL', 'SDA']) {
      const Rp = addPart('C25905', '5.1k');
      connections.push([Rp, '1', '3V3'], [Rp, '2', net]);
    }
    // 有意的 noConnect
    // 【必须写引脚**名**，不是引脚号】audit-design.js 按 `${des}.${引脚名}` 匹配
    // （见该文件 L192）。实测踩过：这里原写成 p.pins.INT，而 pins 映射的值是编号 "12"，
    // 于是生成 "U1.12"，审计认不出 ⇒ 仍报「INT 未接且未声明不用」。
    // 而 NC/RESV 这类**没有名字的脚**只能按编号声明（NC 在 pins 映射里根本没有键）。
    noConnect.push(`${U}.INT`);       // 中断未启用
    for (const n of ['2', '3', '4', '5', '14', '15', '16', '17']) noConnect.push(`${U}.${n}`);  // NC
    for (const n of ['19', '21', '22']) noConnect.push(`${U}.${n}`);                            // RESV
    noConnect.push(`${U}.AUX_DA`, `${U}.AUX_CL`);  // 辅助 I2C 不用（datasheet 允许悬空）

    // 排针引出 I2C + 电源
    const sigs = ['3V3', 'GND', 'SCL', 'SDA'];
    const hdrLcsc = headerLcsc || 'C9900192758';
    const hdrPins = hdrLcsc === 'C20610231' ? 22 : (hdrLcsc === 'C5156617' ? 10 : 8);
    const H = addPart(hdrLcsc, `${hdrPins}P`);
    let pin = 1;
    for (const s of sigs) { if (pin > hdrPins) break; connections.push([H, String(pin++), s]); }
    while (pin <= hdrPins) connections.push([H, String(pin++), 'GND']);
    warnings.push('IMU 板：MPU6050 @ I2C 0x68（AD0 接地）。I2C 上拉用 5.1k（目录无 4.7k），'
      + '3.3V 下约 0.65mA，在标准模式 3mA 限内。INT 未接出，需要中断请另行说明。');
    const bw3 = Math.max(900, hdrPins * 110 + 300);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: bw3, boardHeightMil: 800, complexity: 'IMU 板' }, noConnect);
  }

  // ---------- I2S 音频板配方（MEMS 麦克风 / MAX98357A 功放）----------
  // 场景：「做一个录音小板」「做一块 I2S 音频输出板」——不带主控，作为外设模块。
  // 带主控的「ESP32 音箱」由 ESP32-C3 分支挂载（bg），不在这里。
  //
  // 【引脚全部来自 getGeometry 实测，见 docs/pinmaps/pinmaps.json】
  //   C2875567 DMM-4026-B-I2S-R（7 符号脚 / 8 焊盘）：
  //     1=LR 2=CONFIG 3=VDD 4=GND 5=WS 6=SCK 7=SD
  //     ⇒ LR(1) 接 GND = 左声道；CONFIG(2) 接 GND = I2S 模式（接 VDD 是其他模式）
  //   C910544 MAX98357A（16 符号脚 + EP）：
  //     1=DIN 2=GAIN_SLOT 4=SD_MODE# 7,8=VDD 9=OUTP 10=OUTN 14=LRCLK 16=BCLK 17=EP
  //     3,11,15=GND；5,6,12,13=N.C.
  //     ⇒ VDD **两个脚都要接**（7、8），只接一个带不动 3.2W；
  //       GAIN_SLOT(2) 悬空 = 12dB 默认增益；SD_MODE#(4) 接 3V3 = 使能 + 左声道；
  //       OUTP/OUTN 是 BTL 差分，不能接地、不能并接，直接到喇叭。
  //
  // 【麦克风与功放不同时装】两者都用 I2S，但一个收一个发，共用同一组 BCLK/LRCK
  // 在原理上是可行的（I2S 是全双工），但本配方不假设用户要一块板同时录音与播放 ——
  // 那是「音频开发板」的需求，应由带主控的配方承担。这里按「只装一个」处理并给出警告。
  if ((wantsMic || wantsAmp) && !isMcu && !isEsp32C3 && !isSensor && !wantsStepper
      && !wantsMotor && !wantsCharger && !wantsOled && !wantsImu) {
    const sigs = [];
    let usedCase = '';
    if (wantsAmp) {
      const U = addPart('C910544', 'MAX98357A');
      const p = part('C910544');
      // VDD 两脚都接（getGeometry 实测 7 与 8 都是 VDD）
      connections.push([U, '7', '3V3'], [U, '8', '3V3']);
      // 三个 GND + EP 全接地
      for (const n of ['3', '11', '15']) connections.push([U, n, 'GND']);
      connections.push([U, p.pins.EP, 'GND']);
      // I2S 三线
      connections.push([U, p.pins.DIN, 'I2S_DIN']);
      connections.push([U, p.pins.BCLK, 'I2S_BCLK']);
      connections.push([U, p.pins.LRCLK, 'I2S_LRCLK']);
      // SD_MODE# 接 3V3 = 使能（低电平会关断，悬空是右声道）
      connections.push([U, p.pins['SD_MODE#'], '3V3']);
      // GAIN_SLOT 悬空 = 12dB 默认（不接任何网，登记为有意悬空）
      noConnect.push(`${U}.GAIN_SLOT`);
      // N.C. 四个
      for (const n of ['5', '6', '12', '13']) noConnect.push(`${U}.${n}`);
      // 去耦：功放对电源冲击大，10uF + 100nF
      const Cb = addPart('C440198', '10uF');
      connections.push([Cb, '1', '3V3'], [Cb, '2', 'GND']);
      const Cd = addPart('C14663', '100nF');
      connections.push([Cd, '1', '3V3'], [Cd, '2', 'GND']);
      // 喇叭接线端子（2P 2.54），差分两线
      connections.push([U, p.pins.OUTP, 'SPK_P'], [U, p.pins.OUTN, 'SPK_N']);
      const J = addPart('C49023793', 'SPK-2P');
      connections.push([J, '1', 'SPK_P'], [J, '2', 'SPK_N']);
      sigs.push('3V3', 'GND', 'I2S_DIN', 'I2S_BCLK', 'I2S_LRCLK');
      usedCase = 'amp';
      warnings.push('I2S 功放板：MAX98357A 输出为 BTL 差分，喇叭两端**不许接地**（会短路一半桥臂）。'
        + 'GAIN_SLOT 悬空 = 12dB；要别的增益按 datasheet 接 100k/VDD/GND。');
    } else {
      const U = addPart('C2875567', 'MEMS-MIC');
      const p = part('C2875567');
      connections.push([U, p.pins.VDD, '3V3'], [U, p.pins.GND, 'GND']);
      // LR 接 GND = 左声道；CONFIG 接 GND = I2S 模式
      connections.push([U, p.pins.LR, 'GND'], [U, p.pins.CONFIG, 'GND']);
      connections.push([U, p.pins.WS, 'I2S_LRCLK']);
      connections.push([U, p.pins.SCK, 'I2S_BCLK']);
      connections.push([U, p.pins.SD, 'I2S_SD']);
      // 麦克风对电源噪声敏感：100nF + 2.2uF
      // 【不能用 1uF】目录里没有 1uF（实测查过：只有 100nF/2.2uF/10uF/100uF/220uF）。
      // 用最近的 2.2uF（C1731）—— 比 1uF 更保守，对 PSRR 只会更好，不会更差。
      const Cd = addPart('C14663', '100nF');
      connections.push([Cd, '1', '3V3'], [Cd, '2', 'GND']);
      const Cu = addPart('C1731', '2.2uF');
      connections.push([Cu, '1', '3V3'], [Cu, '2', 'GND']);
      sigs.push('3V3', 'GND', 'I2S_LRCLK', 'I2S_BCLK', 'I2S_SD');
      usedCase = 'mic';
      warnings.push('I2S 麦克风板：LR 接 GND 固定左声道、CONFIG 接 GND 为 I2S 模式。'
        + '封装 8 焊盘里有 1 个无对应符号脚（机械脚），不参与电气连接。');
    }
    const hdrLcsc = headerLcsc || 'C9900192758';
    const hdrPins = hdrLcsc === 'C20610231' ? 22 : (hdrLcsc === 'C5156617' ? 10 : 8);
    const H = addPart(hdrLcsc, `${hdrPins}P`);
    let pin = 1;
    for (const s of sigs) { if (pin > hdrPins) break; connections.push([H, String(pin++), s]); }
    while (pin <= hdrPins) connections.push([H, String(pin++), 'GND']);
    const bw4 = Math.max(900, hdrPins * 110 + 300);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: bw4, boardHeightMil: 750, complexity: usedCase === 'amp' ? 'I2S 功放板' : 'I2S 麦克风板' }, noConnect);
  }

  // ---------- USB-C 供电/数据入口板配方（无主控）----------
  // 场景：「做一个 Type-C 供电口小板」「做一块带 ESD 的 USB 转接板」。
  // 拓扑照抄 designs/d12-usbc-typec.json（已验证通过），不是凭 datasheet 想象。
  if (wantsUsbPort && !isMcu && !isEsp32C3 && !isSensor && !wantsStepper && !wantsMotor
      && !wantsCharger && !wantsOled && !wantsImu && !wantsAmp && !wantsMic) {
    const J = addPart('C165948', 'TYPE-C-16P');
    connections.push([J, 'A4B9', 'VBUS'], [J, 'B4A9', 'VBUS']);
    connections.push([J, 'A1B12', 'GND'], [J, 'B1A12', 'GND']);
    for (const n of ['1', '2', '3', '4']) connections.push([J, n, 'GND']);   // EH 外壳
    for (const [pin, net] of [['A5', 'CC1'], ['B5', 'CC2']]) {
      connections.push([J, pin, net]);
      const R = addPart('C25905', '5.1k');
      connections.push([R, '1', net], [R, '2', 'GND']);
    }
    connections.push([J, 'A6', 'USB_DP_CONN'], [J, 'B6', 'USB_DP_CONN']);
    connections.push([J, 'A7', 'USB_DN_CONN'], [J, 'B7', 'USB_DN_CONN']);
    noConnect.push(`${J}.SBU1`, `${J}.SBU2`);
    // VBUS 去耦
    const Cv = addPart('C440198', '10uF');
    connections.push([Cv, '1', 'VBUS'], [Cv, '2', 'GND']);
    const Cd = addPart('C14663', '100nF');
    connections.push([Cd, '1', 'VBUS'], [Cd, '2', 'GND']);
    // 数据线引到排针（这一块板的价值就是把 USB 数据/电源引出去）
    const sigs = ['VBUS', 'GND', 'USB_DP_CONN', 'USB_DN_CONN'];
    if (wantsEsd) {
      const UE = addPart('C7519', 'USBLC6-2SC6');
      connections.push([UE, '6', 'USB_DP_CONN'], [UE, '1', 'USB_DP']);
      connections.push([UE, '4', 'USB_DN_CONN'], [UE, '3', 'USB_DN']);
      connections.push([UE, '2', 'GND'], [UE, '5', 'VBUS']);
      sigs[2] = 'USB_DP'; sigs[3] = 'USB_DN';
      warnings.push('USB-C 入口板：数据线经 USBLC6 阵列保护后再引出。');
    } else {
      warnings.push('USB-C 入口板：**未装 ESD 阵列**（没点名 USBLC6）。裸接口过静电有风险，量产前建议加。');
    }
    const hdrLcsc = headerLcsc || 'C9900192758';
    const hdrPins = hdrLcsc === 'C20610231' ? 22 : (hdrLcsc === 'C5156617' ? 10 : 8);
    const H = addPart(hdrLcsc, `${hdrPins}P`);
    let pin = 1;
    for (const s of sigs) { if (pin > hdrPins) break; connections.push([H, String(pin++), s]); }
    while (pin <= hdrPins) connections.push([H, String(pin++), 'GND']);
    // 【板框要留出布线下限，不能只按排针长度算】
    // 实测 2026-12-06：1180x800 时 4 档重试全失败（leaves 8/6/2/9），
    // 因为 TYPE-C 连接器本体就占去约 350x280 mil，再放 8P 排针（800 mil 长）
    // 与 USBLC6/TVS/电容后，通道宽度不足以走完 4 根 USB 差分线。
    // 加高到 1100、宽按排针长度+余量，给布线留出通道。
    const bw5 = Math.max(1500, hdrPins * 110 + 500);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: bw5, boardHeightMil: 1100, complexity: 'USB-C 入口板' }, noConnect);
  }

  // ---------- ESP32-C3 最小系统配方 ----------
  // 场景：拿 ESP32-C3-WROOM-02 做一块能直接上电跑的最小板 —— 5V 进、板载 LDO、
  // 复位 RC + 按键、串口引出、几个 GPIO 引出到排针。
  //
  // 为什么单独一个配方而不是塞进 RP2040 那条：两者虽然都是「模组 + LDO + 排针」，
  // 但 ESP32-C3 的电源域只有一个 3V3（没有 RP2040 的 DVDD/1V1 数字核压），
  // 且**没有外挂 Flash 需求**（模组内部已含 4MB）。共用一条会引入一堆
  // `if (isEsp32C3)` 分支，那比两条清晰的分支更容易写错。
  //
  // 【strapping 脚必须显式 noConnect，不许悄悄留着】
  // ESP32-C3 的 IO2/IO8/IO9 是启动模式 strapping（IO9 拉低进下载模式）。
  // 本配方不做下载电路，所以这三脚**有意不接**，必须登记；
  // 否则静态审计分不清「忘了接」和「有意不接」。
  // 同理 IO18/IO19 是 USB D-/D+，本配方不做 USB 入口（TYPE-C 需要额外 ESD 器件，
  // 留给后续版本），也不接。其余 IO 不引出的一并登记，绝不靠"审计没要求"自动补。
  if (isEsp32C3 && !isSensor && !isMcu) {
    const U1 = addPart('C2934560', 'ESP32-C3-WROOM-02-N4');
    const p = part('C2934560');
    // 电源：模组只有一个 3V3 域；EP(19) 是散热焊盘，必须接地，否则散热与回流都不对
    connections.push([U1, p.pins['3V3'], '3V3']);
    connections.push([U1, p.pins.GND, 'GND']);
    connections.push([U1, p.pins.EP, 'GND']);
    // 复位：EN 上拉到 3V3，并联 100nF 形成上电延时，再并一个按键接地
    // （这是乐鑫参考设计的标准 RC，10k + 100nF ≈ 1ms）
    connections.push([U1, p.pins.EN, 'EN']);
    const R_EN = addPart('C25804', '10k');
    connections.push([R_EN, '1', '3V3'], [R_EN, '2', 'EN']);
    const C_EN = addPart('C14663', '100nF');
    connections.push([C_EN, '1', 'EN'], [C_EN, '2', 'GND']);
    if (true) {
      const SW_RST = addPart('C2832146', '轻触开关');
      connections.push([SW_RST, '1', 'EN'], [SW_RST, '2', 'GND']);
    }

    // LDO：5V -> 3V3（AMS1117-3.3，引脚 1=GND 2=VOUT 3=VIN 4=TAB，已实测）
    const U2 = addPart('C6186', 'AMS1117-3.3');
    connections.push([U2, '1', 'GND'], [U2, '2', '3V3'], [U2, '3', '5V']);
    // TAB(4) 是散热焊盘，内部与 VOUT 同电位。**不能悬空**：
    // 静态审计对每块 AMS1117 板都会报这条 note（实测 12 个设计全报），
    // 悬空时芯片只靠 SOT-223 本体散热，压差 5V→3.3V 下发热明显。
    // 接到 VOUT 是 datasheet 推荐做法，不改变电气连接。
    connections.push([U2, '4', '3V3']);
    const C_IN = addPart('C440198', '10uF');
    connections.push([C_IN, '1', '5V'], [C_IN, '2', 'GND']);
    const C_OUT = addPart('C440198', '10uF');
    connections.push([C_OUT, '1', '3V3'], [C_OUT, '2', 'GND']);
    // 就近去耦：模组的 3V3 脚旁边一颗，LDO 输出一颗
    for (const _ of [0, 1]) {
      const C = addPart('C14663', '100nF');
      connections.push([C, '1', '3V3'], [C, '2', 'GND']);
    }

    // 串口：ESP32-C3 的 TXD/RXD 是下载与日志口，必须引出，否则板子无法烧写
    connections.push([U1, p.pins.TXD, 'TXD']);
    connections.push([U1, p.pins.RXD, 'RXD']);

    // 【排针脚数决定能引出几个 GPIO —— 必须先把脚数算清，再决定连哪些】
    // 原来的写法有个真 bug：`addPart(headerLcsc || 'C5156617', `${headerPins}P`)`
    // 里 headerPins 在未点名排针时恒为 8，于是 C5156617（实际 10P）被标成 "8P" ——
    // 器件型号与标注值对不上，而 BOM 是按下单料号走的，人看标注值就会数错脚。
    // 现在：型号、脚数、实际连了几个脚三者由同一个来源推出。
    const hLcsc = headerLcsc || 'C5156617';
    const hPins = hLcsc === 'C20610231' ? 22 : (hLcsc === 'C5156617' ? 10 : 8);
    const BASE_SIGS = ['5V', 'GND', '3V3', 'TXD', 'RXD'];   // 供电与下载口，不可省
    const IO_CANDS = ['IO0', 'IO1', 'IO3', 'IO4'];           // 引出优先级（都非 strapping）
    const roomForIo = Math.max(0, hPins - BASE_SIGS.length);
    const ioOut = IO_CANDS.slice(0, roomForIo);
    const ioDrop = IO_CANDS.slice(roomForIo);
    for (const k of ioOut) connections.push([U1, p.pins[k], k]);
    {
      const H = addPart(hLcsc, `${hPins}P`);
      let pin = 1;
      for (const s of BASE_SIGS.concat(ioOut)) {
        if (pin > hPins) break;
        connections.push([H, String(pin++), s]);
      }
      // 剩余脚位全部接地（不是留空）：悬空排针在装配时最容易被误认为"这两脚是信号"
      while (pin <= hPins) connections.push([H, String(pin++), 'GND']);
    }
    // 有意的 noConnect：strapping(IO2/IO8/IO9) / USB(IO18/IO19) / 本配方不引出 / 排针装不下的
    for (const k of ['IO2', 'IO8', 'IO9', 'IO18', 'IO19', 'IO5', 'IO6', 'IO7', 'IO10']) {
      noConnect.push(`${U1}.${k}`);
    }
    for (const k of ioDrop) noConnect.push(`${U1}.${k}`);

    warnings.push('ESP32-C3 最小系统：IO18/IO19(USB D-/D+) 未引出，需要 USB 入口请另行说明');

    // ---- 外设挂载：主控板上按需追加 I2S 音频 / IMU / 按键 ----
    // 【为什么挂在这里而不是各写一个「ESP32 + X」配方】
    // 组合会爆炸：ESP32 + 音频、ESP32 + IMU、ESP32 + 音频 + IMU、ESP32 + 按键 + 音频……
    // 每个组合一条配方等于把 N 个外设做成 2^N 条分支。挂载式只加 N 段代码。
    //
    // 【I2S 引脚必须避开 strapping 与 USB】
    // ESP32-C3 可用作 I2S 的脚：BCLK=IO4、LRCLK/WS=IO5、DIN=IO6、DOUT=IO7。
    // 这里选 IO4/IO5/IO6 —— 它们都不是 strapping 脚（strapping 是 IO2/IO8/IO9）。
    // 但 IO5/IO6 在最小系统里是 noConnect 的，挂载时必须**从 noConnect 里移除**，
    // 否则同一脚既被连接又被声明悬空，网表会矛盾（静态审计会抓，但不该让它有机会抓）。
    const unNc = (des, net) => {
      const key = `${des}.${net}`;
      const i = noConnect.indexOf(key);
      if (i >= 0) noConnect.splice(i, 1);
    };
    // 【删连接时不能把排针也删掉】实测踩过：为了把 IO4 从 net "IO4" 改成 I2S_BCLK，
    // 按 net 名一刀切删掉了所有 c[2]==='IO4' 的连接 —— 连排针 H1 上那一脚也删了，
    // 于是排针出现「引脚 9 未接且未声明不用」。
    // 正确做法：只删 **MCU 那一侧**，然后把排针该脚重新连到新的网。
    // 这个辅助函数做后者：把排针上原本接 oldNet 的脚改接到 newNet。
    const repointHeader = (oldNet, newNet) => {
      for (const c of connections) {
        if (c[0] !== U1 && c[2] === oldNet) { c[2] = newNet; return true; }
      }
      return false;
    };
    if (wantsMic || wantsAmp) {
      // IO4 要当 BCLK：删 MCU 侧的 "IO4" 连接，排针侧改接到 I2S_BCLK
      for (let i = connections.length - 1; i >= 0; i--) {
        const c = connections[i];
        if (c[0] === U1 && c[2] === 'IO4') connections.splice(i, 1);
      }
      repointHeader('IO4', 'I2S_BCLK');
      for (const k of ['IO5', 'IO6']) unNc(U1, k);
      connections.push([U1, p.pins.IO4, 'I2S_BCLK']);
      connections.push([U1, p.pins.IO5, 'I2S_LRCLK']);
      // IO6 只在**有功放**（数据流 MCU → 功放）时接 I2S_DIN。
      // 纯麦克风场景数据流相反（麦克风 → MCU），IO6 不需要接；
      // 实测踩过：无条件把 IO6 接到 I2S_DIN，麦克风板下就变成「I2S_DIN 只连 U1.5」的单脚网。
      if (wantsAmp) connections.push([U1, p.pins.IO6, 'I2S_DIN']);
      else noConnect.push(`${U1}.IO6`);
      noConnect.push(`${U1}.IO7`);   // DOUT 不用（功放只收，麦克风只发 SD 走 IO6）
      if (wantsAmp && !wantsMic) {
        const UA = addPart('C910544', 'MAX98357A');
        const pa = part('C910544');
        connections.push([UA, '7', '3V3'], [UA, '8', '3V3']);
        for (const n of ['3', '11', '15']) connections.push([UA, n, 'GND']);
        connections.push([UA, pa.pins.EP, 'GND']);
        connections.push([UA, pa.pins.DIN, 'I2S_DIN']);
        connections.push([UA, pa.pins.BCLK, 'I2S_BCLK']);
        connections.push([UA, pa.pins.LRCLK, 'I2S_LRCLK']);
        connections.push([UA, pa.pins['SD_MODE#'], '3V3']);
        noConnect.push(`${UA}.GAIN_SLOT`);
        for (const n of ['5', '6', '12', '13']) noConnect.push(`${UA}.${n}`);
        const Cb = addPart('C440198', '10uF');
        connections.push([Cb, '1', '3V3'], [Cb, '2', 'GND']);
        connections.push([UA, pa.pins.OUTP, 'SPK_P'], [UA, pa.pins.OUTN, 'SPK_N']);
        const J = addPart('C49023793', 'SPK-2P');
        connections.push([J, '1', 'SPK_P'], [J, '2', 'SPK_N']);
        warnings.push('ESP32 音箱：I2S 用 IO4=BCLK / IO5=LRCLK / IO6=DIN（均非 strapping 脚）。'
          + 'MAX98357A 输出 BTL 差分，喇叭两端不许接地。GAIN_SLOT 悬空=12dB。');
      } else if (wantsMic && !wantsAmp) {
        const UM = addPart('C2875567', 'MEMS-MIC');
        const pm = part('C2875567');
        connections.push([UM, pm.pins.VDD, '3V3'], [UM, pm.pins.GND, 'GND']);
        connections.push([UM, pm.pins.LR, 'GND'], [UM, pm.pins.CONFIG, 'GND']);
        // 麦克风的 SD(7) 是**数据输出**，必须接到 MCU 的一个 GPIO 才能收数据。
        // 实测踩过：只把 WS/SCK 接到 I2S_LRCLK/I2S_BCLK，SD 停在 'I2S_SD' 上没人接，
        // 于是 I2S_DIN(U1.5) 和 I2S_SD(U3.7) 各成单脚网 —— 护栏抓到。
        // 修法：SD 直接接 IO7（原 DOUT 位置，这里让给麦克风数据线）。
        connections.push([UM, pm.pins.WS, 'I2S_LRCLK']);
        connections.push([UM, pm.pins.SCK, 'I2S_BCLK']);
        connections.push([UM, pm.pins.SD, 'I2S_SD']);
        unNc(U1, 'IO7');
        connections.push([U1, p.pins.IO7, 'I2S_SD']);
        const Cd = addPart('C14663', '100nF');
        connections.push([Cd, '1', '3V3'], [Cd, '2', 'GND']);
        warnings.push('ESP32 录音板：I2S 用 IO4=BCLK / IO5=LRCLK / IO7=SD。麦克风 LR/CONFIG 均接地（左声道+I2S 模式）。');
      } else {
        warnings.push('同时点名了麦克风与功放：本配方暂只装其一（先功放），'
          + '因为二者共用 I2S 但方向相反，同板共线需要固件侧全双工支持，尚未验证。');
        const UA = addPart('C910544', 'MAX98357A');
        const pa = part('C910544');
        connections.push([UA, '7', '3V3'], [UA, '8', '3V3']);
        for (const n of ['3', '11', '15']) connections.push([UA, n, 'GND']);
        connections.push([UA, pa.pins.EP, 'GND']);
        connections.push([UA, pa.pins.DIN, 'I2S_DIN']);
        connections.push([UA, pa.pins.BCLK, 'I2S_BCLK']);
        connections.push([UA, pa.pins.LRCLK, 'I2S_LRCLK']);
        connections.push([UA, pa.pins['SD_MODE#'], '3V3']);
        noConnect.push(`${UA}.GAIN_SLOT`);
        for (const n of ['5', '6', '12', '13']) noConnect.push(`${UA}.${n}`);
      }
    }
    if (wantsImu) {
      for (const k of ['IO7', 'IO10']) unNc(U1, k);
      // 同样只删 MCU 侧，排针那两脚改接到 I2C 网络上（不能留悬空）
      for (let i = connections.length - 1; i >= 0; i--) {
        const c = connections[i];
        if (c[0] === U1 && (c[2] === 'IO7' || c[2] === 'IO10')) connections.splice(i, 1);
      }
      repointHeader('IO7', 'SDA');
      repointHeader('IO10', 'SCL');
      connections.push([U1, p.pins.IO7, 'SDA'], [U1, p.pins.IO10, 'SCL']);
      const UI = addPart('C2912107', 'MPU6050');
      const pi = part('C2912107');
      connections.push([UI, pi.pins.VDD, '3V3'], [UI, pi.pins.VLOGIC, '3V3']);
      connections.push([UI, pi.pins.GND, 'GND'], [UI, pi.pins.EP, 'GND']);
      connections.push([UI, pi.pins.SCL, 'SCL'], [UI, pi.pins.SDA, 'SDA']);
      connections.push([UI, pi.pins.AD0, 'GND'], [UI, pi.pins.CLKIN, 'GND'], [UI, pi.pins.FSYNC, 'GND']);
      const Ccp = addPart('C3850164', '2.2nF');
      connections.push([Ccp, '1', 'CPOUT'], [Ccp, '2', 'GND'], [UI, pi.pins.CPOUT, 'CPOUT']);
      const Crg = addPart('C14663', '100nF');
      connections.push([Crg, '1', 'REGOUT'], [Crg, '2', 'GND'], [UI, pi.pins.REGOUT, 'REGOUT']);
      for (const net of ['SCL', 'SDA']) {
        const Rp = addPart('C25905', '5.1k');
        connections.push([Rp, '1', '3V3'], [Rp, '2', net]);
      }
      noConnect.push(`${UI}.INT`);
      for (const n of ['2', '3', '4', '5', '14', '15', '16', '17']) noConnect.push(`${UI}.${n}`);
      for (const n of ['19', '21', '22']) noConnect.push(`${UI}.${n}`);
      noConnect.push(`${UI}.AUX_DA`, `${UI}.AUX_CL`);  // 辅助 I2C 不用
      warnings.push('ESP32+IMU：I2C 用 IO7=SDA / IO10=SCL，地址 0x68（AD0 接地）。');
    }
    if (wantsButton) {
      // 最小系统里已经有一颗复位键（EN），再点名按键说明要的是**用户输入键**。
      const SW = addPart('C2832146', '轻触开关');
      connections.push([SW, '1', 'BTN'], [SW, '2', 'GND']);
      const Rp = addPart('C25804', '10k');
      connections.push([Rp, '1', '3V3'], [Rp, '2', 'BTN']);
      const Cd = addPart('C14663', '100nF');
      connections.push([Cd, '1', 'BTN'], [Cd, '2', 'GND']);
      for (const k of ['IO1']) unNc(U1, k);
      for (let i = connections.length - 1; i >= 0; i--) {
        const c = connections[i];
        if (c[0] === U1 && c[2] === 'IO1') connections.splice(i, 1);
      }
      repointHeader('IO1', 'BTN');
      connections.push([U1, p.pins.IO1, 'BTN']);
    }

    // ---- USB-C 供电/数据入口（挂载式）----
    // 【拓扑照抄已验证的 designs/d12-usbc-typec.json，不是凭 datasheet 想象】
    //   TYPE-C(C165948) 引脚名是**成对合并**的：A4B9/B4A9=VBUS、A1B12/B1A12=GND、
    //   A5=CC1、B5=CC2、A6/B6=DP1/DP2、A7/B7=DN1/DN2、A8/B8=SBU1/SBU2、1-4=EH(外壳)
    //   USBLC6(C7519) 六脚无名：按 d12 实测 1=MCU D+ / 2=GND / 3=MCU D- /
    //                             4=连接器 D- / 5=VBUS / 6=连接器 D+
    // ESP32-C3 的 USB 是 IO18(D-)/IO19(D+)，正好是 strapping 之外的两个专用脚。
    //
    // 【网名只能有一个】实测踩过：TYPE-C 的 VBUS 脚先接 '5V'、后来又接 'VBUS'，
    // 审计立刻报「A4B9 同时接到 5V 和 VBUS（引脚短路）」。
    // 5V 与 VBUS 在这块板上是同一个物理网 —— 统一用 '5V'（最小系统里 LDO 的输入网名），
    // 这样 TYPE-C 的 VBUS 直接就是板子的 5V 轨，不需要额外桥接。
    if (wantsUsbPort) {
      if (wantsEsd && !wantsUsbc) warnings.push('推断：点名了 USB ESD 阵列，已一并装上 Type-C 入口（ESD 器件要串在 USB 数据线上才有意义）');
      const J = addPart('C165948', 'TYPE-C-16P');
      // VBUS 两脚、GND 两脚都必须接（正反插都要通）。VBUS 即板上 5V 轨。
      connections.push([J, 'A4B9', '5V'], [J, 'B4A9', '5V']);
      connections.push([J, 'A1B12', 'GND'], [J, 'B1A12', 'GND']);
      // 外壳屏蔽脚接地（EMC + 机械强度）
      for (const n of ['1', '2', '3', '4']) connections.push([J, n, 'GND']);
      // CC1/CC2 各 5.1k 下拉 —— 缺了主机不供电，这是 Type-C sink 的硬要求
      for (const [pin, net] of [['A5', 'CC1'], ['B5', 'CC2']]) {
        connections.push([J, pin, net]);
        const R = addPart('C25905', '5.1k');
        connections.push([R, '1', net], [R, '2', 'GND']);
      }
      // D+/D- 正反插短接成一对网。
      // 【顺序陷阱】先建 *_CONN 网；若挂了 ESD，连接器侧停在 *_CONN（由 ESD 转成 USB_DP/USB_DN），
      // 若没挂 ESD，连接器侧再改接到 USB_DP/USB_DN。
      // 实测踩过：两个分支都写了 A6→USB_DP，导致 A6 同时挂 USB_DP_CONN 与 USB_DP（引脚短路）。
      // 所以「改接」必须先删掉旧的 *_CONN 连接，不能只是再 push 一条。
      connections.push([J, 'A6', 'USB_DP_CONN'], [J, 'B6', 'USB_DP_CONN']);
      connections.push([J, 'A7', 'USB_DN_CONN'], [J, 'B7', 'USB_DN_CONN']);
      noConnect.push(`${J}.SBU1`, `${J}.SBU2`);   // 边带通道不用

      // ESD 阵列：挂了它，连接器侧先过器件再到 MCU
      if (wantsEsd) {
        const UE = addPart('C7519', 'USBLC6-2SC6');
        connections.push([UE, '6', 'USB_DP_CONN'], [UE, '1', 'USB_DP']);
        connections.push([UE, '4', 'USB_DN_CONN'], [UE, '3', 'USB_DN']);
        connections.push([UE, '2', 'GND'], [UE, '5', '5V']);
        warnings.push('ESP32-C3 + Type-C + USBLC6：USB 走 IO18(D-)/IO19(D+)，经 ESD 阵列再进模组。');
      } else {
        warnings.push('ESP32-C3 + Type-C：**未装 ESD 阵列**（没点名 USBLC6）。'
          + '裸接口过 USB 静电有损坏风险，量产前建议加。');
        // 无 ESD：把连接器侧从 *_CONN 改接到直连网（先删旧的，避免一脚两网）
        for (let i = connections.length - 1; i >= 0; i--) {
          const c = connections[i];
          if (c[0] === J && (c[2] === 'USB_DP_CONN' || c[2] === 'USB_DN_CONN')) connections.splice(i, 1);
        }
        connections.push([J, 'A6', 'USB_DP'], [J, 'B6', 'USB_DP']);
        connections.push([J, 'A7', 'USB_DN'], [J, 'B7', 'USB_DN']);
      }
      // 把 USB 数据接到模组（IO18/IO19 原本在 noConnect 里）
      unNc(U1, 'IO18'); unNc(U1, 'IO19');
      connections.push([U1, p.pins.IO18, 'USB_DN']);
      connections.push([U1, p.pins.IO19, 'USB_DP']);
    }

    // 板框宽度必须容得下排针：2.54mm 间距 ≈ 100 mil/脚，22 脚就是 ~2100 mil。
    // 写死 1400 会让 22P 变体触发「排针接近板框宽度，靠 smart-fit 放大才放得下」——
    // 那是系统在正确报警，但根因是我把板框定小了，该在配方里算对，不该让下游兜。
    const bw = Math.max(1400, hPins * 110 + 300);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: bw, boardHeightMil: 1100, complexity: 'ESP32-C3 最小系统' }, noConnect);
  }

  // ---------- 闭环步进电机驱动板配方（TMC2209 + MT6701 + ESP32-S3 + CAN）----------
  // 场景：装在机器人关节上的两相步进闭环驱动器。一块板自带「驱动 + 编码器 + 主控 + 总线」。
  //
  // 电气口径全部来自原厂数据手册（已下载到 logs/d14b-datasheets/，逐条核对过）：
  //   · TMC2209 VS = 4.75~29V 电机电源；VCC_IO = 3.3~5V 逻辑电平
  //   · CPO↔CPI 之间 22nF 电荷泵电容；VCP↔VS 之间 100nF；5VOUT 对地 2.2uF
  //   · BRA/BRB 各串一颗采样电阻到 GND（本配方 120mΩ ⇒ 满量程 ≈1.64A RMS，
  //     见 datasheet §8 表：150mΩ=1.35A / 120mΩ=1.64A / 100mΩ=1.92A）
  //   · VREF 悬空 = 73% 满量程（datasheet §9 表：Open: 73%），
  //     故默认 ≈1.20A RMS。**故意不接分压电阻**：VREF 内阻低，加分压会引入偏差，
  //     而 1/32~32/32 的细调本来就该走 UART 的 IHOLD_IRUN。
  //   · CLK 接 GND = 用内部时钟；UNUSED(25) 接地改善布线；EP 接地散热
  //   · STDBY 悬空（datasheet：may be left unconnected）
  //   · MT6701 MODE 内部 200k 上拉，ABZ 与 I2C/SSI 共用 6/7/8 三脚 ——
  //     **本板把这脚接到 MCU GPIO**，由固件选输出组，硬件两种都通
  //   · LM2596S-3.3 固定版：OUT 是开关节点 → 33uH → 3.3V；FB 直连输出；ON/OFF 接地常开
  //
  // 模式设计（这是「多种模式」的落点，全部可以在**没有固件**的情况下用拨码开关选）：
  //   SW1 bit1 → SPREAD   斩波模式：0=StealthChop 静音，1=SpreadCycle 高速
  //   SW1 bit2 → MS1_AD0  细分/地址位 0：MS2,MS1 = 00:1/8 01:1/32 10:1/64 11:1/16
  //   SW1 bit3 → MS2_AD1  细分/地址位 1（UART 模式下这两位变成从机地址 0~3）
  //   SW1 bit4 → MODE_CL  0=开环按 STEP/DIR 跑，1=闭环用编码器校正（固件读这脚决定）
  //   三种控制通路并存：外部 STEP/DIR 脉冲（J4）、单线 UART（TMCUART）、CAN 总线（J3）
  // ★ 拨码不是「开关直接跨在 3V3 与 GPIO 之间」——那会把推挽输出短路到电源。
  //   每根拨码线都有 10k 下拉，MCU 侧只当输入读，TMC 侧只当配置脚看，谁都不驱动。
  if (!isSensor && !isMcu && wantsStepper) {
    // ---- 24V 母线：TVS + 储能 ----
    const Dtvs = addPart('C143126', 'SMAJ24A');
    connections.push([Dtvs, '1', 'VM'], [Dtvs, '2', 'GND']);   // 1=K 2=A
    // 储能电容必须 ≥50V：原来用 100uF/35V，而 TVS SMAJ24A 的钳位电压是 38.9V
    // （手册值，Ipp=10.3A），浪涌时 35V 件会被超过耐压、50V 件才有余量。
    // 同时这条也说明 24V 母线的真实上限：TMC2209 VS 绝对最大 32V / 推荐最大 29V
    // （手册 p75），所以本板只接受 24V 标称电源，不要拿 28V 以上的电源去试。
    const Cvm = addPart('C9900022454', '220uF/50V');
    connections.push([Cvm, '1', 'VM'], [Cvm, '2', 'GND']);

    // ---- 24V → 3.3V（LM2596 固定版）----
    const U1 = addPart('C19631822', 'LM2596S-3.3');
    const p1 = part('C19631822');
    connections.push([U1, p1.pins.VIN, 'VM']);
    for (const n of [].concat(p1.pins.GND)) connections.push([U1, n, 'GND']);
    connections.push([U1, p1.pins.ON_OFF, 'GND']);   // 常开
    connections.push([U1, p1.pins.FB, '3V3']);       // 固定版：反馈直连输出
    connections.push([U1, p1.pins.OUT, 'SW_BUCK']);
    const L1 = addPart('C9900013585', '33uH');
    connections.push([L1, '1', 'SW_BUCK'], [L1, '2', '3V3']);
    const Dfw = addPart('C9900023219', 'SS54');
    connections.push([Dfw, '1', 'SW_BUCK'], [Dfw, '2', 'GND']);   // 1=K 接开关节点
    const C33 = addPart('C9900014617', '220uF/10V');
    connections.push([C33, '1', '3V3'], [C33, '2', 'GND']);
    const C33b = addPart('C14663', '100nF');
    connections.push([C33b, '1', '3V3'], [C33b, '2', 'GND']);

    // ---- TMC2209 功率与模拟外围 ----
    const U2 = addPart('C2150710', 'TMC2209');
    const p2 = part('C2150710');
    for (const n of [].concat(p2.pins.VS)) connections.push([U2, n, 'VM']);
    for (const n of [].concat(p2.pins.GND)) connections.push([U2, n, 'GND']);
    connections.push([U2, p2.pins.EP, 'GND']);           // 散热焊盘接地
    connections.push([U2, p2.pins.VCC_IO, '3V3']);
    connections.push([U2, p2.pins.CLK, 'GND']);          // 内部时钟
    connections.push([U2, p2.pins.UNUSED, 'GND']);       // datasheet：可接地改善布线
    for (const k of ['OA1', 'OA2', 'OB1', 'OB2']) connections.push([U2, p2.pins[k], k]);
    // 电荷泵：CPO↔CPI 22nF；VCP↔VS 100nF
    connections.push([U2, p2.pins.CPO, 'CPO'], [U2, p2.pins.CPI, 'CPI']);
    const Ccp = addPart('C106222', '22nF/50V');
    connections.push([Ccp, '1', 'CPO'], [Ccp, '2', 'CPI']);
    connections.push([U2, p2.pins.VCP, 'VCP']);
    const Cvcp = addPart('C14663', '100nF');
    connections.push([Cvcp, '1', 'VCP'], [Cvcp, '2', 'VM']);
    // 内部 5V 稳压输出
    connections.push([U2, p2.pins['5VOUT'], '5VOUT']);
    const C5v = addPart('C1731', '2.2uF');
    connections.push([C5v, '1', '5VOUT'], [C5v, '2', 'GND']);
    // 采样电阻：BRA/BRB 各一颗 120mΩ 到 GND
    connections.push([U2, p2.pins.BRA, 'BRA'], [U2, p2.pins.BRB, 'BRB']);
    const Rsa = addPart('C2932846', '120mR');
    connections.push([Rsa, '1', 'BRA'], [Rsa, '2', 'GND']);
    const Rsb = addPart('C2932846', '120mR');
    connections.push([Rsb, '1', 'BRB'], [Rsb, '2', 'GND']);
    // VS 就近去耦
    const Cvs = addPart('C14663', '100nF');
    connections.push([Cvs, '1', 'VM'], [Cvs, '2', 'GND']);
    // 控制 / 状态
    connections.push([U2, p2.pins.STEP, 'STEP']);
    connections.push([U2, p2.pins.DIR, 'DIR']);
    connections.push([U2, p2.pins.ENN, 'DRV_EN']);
    connections.push([U2, p2.pins.PDN_UART, 'TMCUART']);
    connections.push([U2, p2.pins.DIAG, 'DIAG']);
    connections.push([U2, p2.pins.INDEX, 'INDEX']);
    for (const k of ['SPREAD', 'MS1_AD0', 'MS2_AD1']) connections.push([U2, p2.pins[k], k]);
    // VREF 悬空（73% 满量程）、STDBY 悬空 —— 都是 datasheet 允许的，必须显式登记
    noConnect.push(`${U2}.VREF`, `${U2}.STDBY`);

    // ---- MT6701 磁编码器（闭环反馈）----
    // 【没有磁珠】原设计在 3V3 与编码器 VDD 之间串一颗 0805 磁珠做 LC 隔离，
    // 但实测该料号在本机 EDA 库里加不进去：流水线报
    //   DEVICE_NOT_FOUND: 来源库中不存在器件 磁珠 0805 600Ω@100MHz CBW201209U601T
    // 搜索能搜到、lib_Device 也返回 symbol/footprint，但 add 到工程时失败。
    // 于是改成直连 3V3 + 就地两颗去耦（100nF + 2.2uF）。MT6701 手册的参考电路
    // 本身就不要求磁珠，欠的是「隔离噪声」这个余量，已写进交付说明的已知限制。
    const U3 = addPart('C2856764', 'MT6701');
    const p3 = part('C2856764');
    connections.push([U3, p3.pins.VDD, '3V3']);
    connections.push([U3, p3.pins.GND, 'GND']);
    connections.push([U3, p3.pins.MODE, 'ENC_MOD']);
    connections.push([U3, p3.pins.OUT, 'ENC_OUT']);
    connections.push([U3, p3.pins.A, 'ENC_A']);
    connections.push([U3, p3.pins.B, 'ENC_B']);
    connections.push([U3, p3.pins.Z, 'ENC_Z']);
    const Cenc = addPart('C14663', '100nF');
    connections.push([Cenc, '1', '3V3'], [Cenc, '2', 'GND']);
    const Cenc2 = addPart('C1731', '2.2uF');
    connections.push([Cenc2, '1', '3V3'], [Cenc2, '2', 'GND']);
    // I2C 模式需要上拉；SSI 模式下这两颗是无害的（由 MCU 推挽驱动）
    const Rp1 = addPart('C2904521', '4.7k');
    connections.push([Rp1, '1', '3V3'], [Rp1, '2', 'ENC_A']);
    const Rp2 = addPart('C2904521', '4.7k');
    connections.push([Rp2, '1', '3V3'], [Rp2, '2', 'ENC_B']);
    noConnect.push(`${U3}.PUSH`);

    // ---- ESP32-S3 主控 ----
    const U4 = addPart('C2913199', 'ESP32-S3-WROOM-1-N16');
    const p4 = part('C2913199');
    connections.push([U4, p4.pins['3V3'], '3V3']);
    for (const n of [].concat(p4.pins.GND)) connections.push([U4, n, 'GND']);
    // 【引脚分配的三条硬约束，比"够用就行"重要得多】
    //  1. 不用 IO0/IO3/IO45/IO46 —— 它们是 strapping 脚。IO0=BOOT 只接按键；
    //     IO45 必须在上电时为低（给 flash 供 3.3V），IO46 上电电平决定启动日志，
    //     IO3 影响 JTAG。把外部信号或排针接到 strapping 脚上，用户一插线就可能起不来，
    //     而**这块板子自己测不出来**（DRC 不管上电时序）。
    //  2. 不用 IO19/IO20 —— ESP32-S3 的 USB D-/D+。本板不引出 USB，这两脚必须留空，
    //     否则以后想加 USB 就得割线。
    //  3. IO43/IO44（模组 37/36 脚 TXD0/RXD0）留给调试串口，不再复用。
    // 其余脚自由分配。16/17 是 TWAI(CAN) 控制器可路由的常用脚，8/18 成对便于走正交编码器。
    const ioMap = [
      ['IO4', 'STEP'], ['IO5', 'DIR'], ['IO6', 'DRV_EN'],
      ['IO7', 'TMC_TX'],            // 经 1k 并入单线 UART
      ['IO15', 'TMCUART'],         // UART 回读（TMC2209 的 PDN_UART 是双向的）
      ['IO16', 'CAN_TX'], ['IO17', 'CAN_RX'],
      ['IO8', 'ENC_A'], ['IO18', 'ENC_B'], ['IO9', 'ENC_Z'],
      ['IO10', 'ENC_MOD'], ['IO11', 'ENC_OUT'],
      ['IO12', 'DIAG'], ['IO13', 'INDEX'],
      ['IO14', 'SPREAD'], ['IO21', 'MS1_AD0'], ['IO47', 'MS2_AD1'], ['IO48', 'MODE_CL'],
      ['IO2', 'STAT'],
      ['IO0', 'BOOT'],
      ['RXD0', 'MCU_RXD'], ['TXD0', 'MCU_TXD'],
    ];
    for (const [k, net] of ioMap) connections.push([U4, p4.pins[k], net]);
    // 有意不接的模组引脚必须逐个登记 —— 静态审计分不清「忘了接」和「有意不接」，
    // 而这里每一个都有明确理由（都是 strapping / USB / 本版不引出的 IO）：
    //   IO19/IO20 = USB D-/D+，本板不引出 USB，留空以便以后加；
    //   IO3 = strapping（JTAG 选择），不接任何外部信号；
    //   IO45 = strapping，上电必须为低（给 flash 供 3.3V），直接悬空即可；
    //   IO46 = strapping，上电电平决定启动日志输出，悬空即可；
    //   IO42 = 本版没分配（可留给下一版做第二个编码器或第二路 CAN）。
    noConnect.push(
      `${U4}.IO19`, `${U4}.IO20`, `${U4}.IO3`, `${U4}.IO45`, `${U4}.IO46`, `${U4}.IO42`,
    );
    // EN 复位：10k 上拉 + 2.2uF 延时
    const Ren = addPart('C25804', '10k');
    connections.push([Ren, '1', '3V3'], [Ren, '2', 'EN'], [U4, p4.pins.EN, 'EN']);
    const Cen = addPart('C1731', '2.2uF');
    connections.push([Cen, '1', 'EN'], [Cen, '2', 'GND']);
    // BOOT 按键：IO0 上拉，按下接地
    const Rbt = addPart('C25804', '10k');
    connections.push([Rbt, '1', '3V3'], [Rbt, '2', 'BOOT']);
    const SwBoot = addPart('C9900017573', '轻触按键3*4*H');
    connections.push([SwBoot, '1', 'BOOT'], [SwBoot, '2', 'GND']);
    // 主控去耦
    const Cm1 = addPart('C440198', '10uF');
    connections.push([Cm1, '1', '3V3'], [Cm1, '2', 'GND']);
    for (let i = 0; i < 2; i++) {
      const Cd = addPart('C14663', '100nF');
      connections.push([Cd, '1', '3V3'], [Cd, '2', 'GND']);
    }

    // ---- 拨码开关（硬件模式选择）----
    // DS-04 的开关对是**同一列的两脚**：1↔2 3↔4 5↔6 7↔8。
    // 这是拿 lib_Footprint.getGeometry 实测焊盘坐标判出来的，不是按常见 DIP 的
    // 「1↔8 2↔7」猜的 —— 实测 8 个焊盘是 4 列 × 2 行：x=-150/-50/50/150，y=±150，
    // 即 (1,2)(3,4)(5,6)(7,8) 各占一列。猜错的后果不是烧板，但模式表会整体错位：
    // 以为在拨 bit1，实际短的是另外两个网络，开关还完全不接 3V3/GND。
    //
    // 极性选**上拉 + 开关到地**（不是开关到 3V3 + 下拉）：
    //   · 开关断开时靠 10k 上拉得到确定的高电平，TMC2209 的配置脚内部本来就是下拉，
    //     10k 上拉对 ~100k 内部下拉仍能拉到 ~3.0V，稳；
    //   · 开关到 3V3 的拓扑在 MCU 也驱动同一根网时会形成推挽顶推挽，
    //     而开关到地即使 MCU 误配成输出，最坏也只是短路到地（有限流）而不是短路电源；
    //   · 静态审计也会判「接了电源但没有地连接」——那正是它该报的形状。
    // 所以：ON=低=0，OFF=高=1。
    const Sw1 = addPart('C56142444', 'DS-04');
    for (const n of ['1', '3', '5', '7']) connections.push([Sw1, n, 'GND']);
    // 每根拨码线一个 10k 上拉：开关断开=1，闭合=0
    // 【为什么还要串 1k】开关闭合时把这根网**硬短到地**。而这根网同时接着 MCU 的 GPIO
    // （固件要读它才知道当前模式）。只要固件把这几个脚配成输出并输出高，
    // 闭合的拨码就是一次 GPIO 对地硬短路。1k 串阻把这个最坏情况限到 3.3mA，
    // 无论固件怎么写都不会烧 IO —— 这是独立复核 W6 的修法。
    // 代价是多 4 根网：逻辑上是「拨码 → 串阻 → 配置网」，串阻两边必须是两个网。
    for (const [net, swPin] of [['SPREAD', '2'], ['MS1_AD0', '4'], ['MS2_AD1', '6'], ['MODE_CL', '8']]) {
      const Rser = addPart('C11702', '1k');
      connections.push([Sw1, swPin, net + '_SW'], [Rser, '1', net + '_SW'], [Rser, '2', net]);
      const Pu = addPart('C25804', '10k');
      connections.push([Pu, '1', '3V3'], [Pu, '2', net]);
    }
    // 【ENN 极性：必须上电默认关断】TMC2209 的 ENN 是低有效使能（手册 p9：
    // "power stage becomes switched off when this pin becomes driven to a high level"），
    // 而手册 p52 的 Attention 专门警告：ENN 固定为使能时，上电瞬间会以 IRUN=31 的
    // 满量程电流冲进电机，直到降流生效。原来这里接 GND = 上电即通电，
    // 是独立复核查出的第一条（W1），也是上电时最可能伤电机的一条。
    // 改成 10k 上拉到 3V3：上电默认关断，MCU 拉低才使能。
    const Rde = addPart('C25804', '10k');
    connections.push([Rde, '1', 'DRV_EN'], [Rde, '2', '3V3']);
    // STEP 在 MCU 复位期间是高阻，悬空时电平不定；配合上面的默认关断不会动，
    // 但一旦使能就可能走丢步。加 10k 下拉把空闲电平固定成 0。
    const Rst = addPart('C25804', '10k');
    connections.push([Rst, '1', 'STEP'], [Rst, '2', 'GND']);

    // ---- CAN 收发（机器人总线）----
    const U5 = addPart('C1544356', 'SN65HVD232D');
    const p5 = part('C1544356');
    connections.push([U5, p5.pins.D, 'CAN_TX'], [U5, p5.pins.R, 'CAN_RX']);
    connections.push([U5, p5.pins.VCC, '3V3'], [U5, p5.pins.GND, 'GND']);
    connections.push([U5, p5.pins.CANH, 'CANH'], [U5, p5.pins.CANL, 'CANL']);
    const Ccan = addPart('C14663', '100nF');
    connections.push([Ccan, '1', '3V3'], [Ccan, '2', 'GND']);
    const Rterm = addPart('C365379', '120R');
    connections.push([Rterm, '1', 'CANH'], [Rterm, '2', 'CANL']);
    noConnect.push(`${U5}.NC1`, `${U5}.NC2`);

    // ---- 连接器 ----
    // 24V 输入
    const J1 = addPart('C9900016950', 'KF301-2P接线端子');
    connections.push([J1, '1', 'VM'], [J1, '2', 'GND']);
    // 两相步进电机四线
    const J2 = addPart('C441356', 'KF2EDGV-5.08-4P');
    connections.push([J2, '1', 'OA1'], [J2, '2', 'OA2'], [J2, '3', 'OB1'], [J2, '4', 'OB2']);
    // 外部 STEP/DIR/EN 脉冲输入。
    // 【串阻 1k，不是 100Ω】TMC2209 的逻辑输入绝对最大是 VI ≤ VCC_IO+0.5 = 3.8V
    // （手册 p75），而外部脉冲源经常是 5V 推挽甚至 24V PLC。100Ω 时 5V 输入会灌进
    // (5-3.6)/100 ≈ 14mA 到 3.3V 域（TMC 数字脚绝对最大只有 ±10mA），24V 直接打穿。
    // 1k 把 5V 情况压到 ~1.4mA，仍能在 3.3V 逻辑下正常翻转（TMC 输入是高阻 CMOS）。
    // 【仍然做不到的事】本板**没有做电平隔离**：外部输入必须是 3.3V 逻辑；
    // 5V/24V 控制器必须外加电平转换或光耦。24V 直连仍会烧，这是已知限制，
    // 已写进交付说明。要做成真工业级输入，下一版应该上光耦。
    const J4 = addPart('C9900017328', 'XH2.54-5P');
    connections.push([J4, '4', '3V3'], [J4, '5', 'GND']);
    for (const [pin, extNet, net] of [['1', 'EXT_STP', 'STEP'], ['2', 'EXT_DIR', 'DIR'], ['3', 'EXT_EN', 'DRV_EN']]) {
      const Rs = addPart('C11702', '1k');
      connections.push([J4, pin, extNet], [Rs, '1', extNet], [Rs, '2', net]);
      // 【外部输入必须给确定电平】J3 悬空时 EXT_* 是高阻浮空，而它经 1k 直连 TMC2209 的
      // STEP/DIR/ENN。STEP 悬空会让驱动器在噪声下乱走步。加 10k 下拉把这个电平钉死。
      // 【副作用（这次是好的）】EXT_* 从「两脚网」变成「三脚网」，于是原理图布线器不再
      // 给它画实线、改成两端各挂一个网络标签 —— 详见下面 2026-12-05 的实测记录：
      // 两脚网的实线会与相邻 0402 的标签引出段共线，把串联电阻两端并成一根网。
      const Rd = addPart('C25804', '10k');
      connections.push([Rd, '1', extNet], [Rd, '2', 'GND']);
    }
    // 单线 UART：MCU_TX 经 1k 并入 TMCUART（TMC2209 的 PDN_UART 是双向单线），
    // MCU_RX 直接挂同一根网读回。1k 是 TMC 手册推荐的串联电阻值区间下限，
    // 作用是限流并允许主从同时存在时不被硬顶。
    const Ruart = addPart('C11702', '1k');
    connections.push([Ruart, '1', 'TMC_TX'], [Ruart, '2', 'TMCUART']);
    // CAN 端子 + 调试串口
    const J3 = addPart('C9900008616', 'XH2.54_4P_直插');
    connections.push([J3, '1', 'CANH'], [J3, '2', 'CANL'], [J3, '3', 'GND'], [J3, '4', 'GND']);
    const J5 = addPart('C9900008616', 'XH2.54_4P_直插');
    connections.push([J5, '1', '3V3'], [J5, '2', 'MCU_TXD'], [J5, '3', 'MCU_RXD'], [J5, '4', 'GND']);
    // 扩展 IO：一个 10P 排针 = 3V3 + GND + 8 个空闲 IO。
    // 【为什么不是两个 8P】自动布局在 51 器件 / 59 网络上会超时（实测 layoutState=TIMEOUT），
    // 而多一个排针就多 8 根必须布通的网。这里只保留能验证的最小扩展口，
    // 且 8 个脚全是**非 strapping、非 USB** 的脚，随用户怎么拉都不会影响启动。
    const expSigs = ['3V3', 'GND', 'IO1', 'IO35', 'IO36', 'IO37', 'IO38', 'IO39', 'IO40', 'IO41'];
    const Hexp = addPart('C5156617', '10P');
    for (let i = 0; i < expSigs.length; i++) {
      const s = expSigs[i];
      const net = (s === '3V3' || s === 'GND') ? s : `EXP_${s}`;
      connections.push([Hexp, String(i + 1), net]);
    }
    // 扩展 IO 的另一端在主控上（上面 EXP_ 网已经在排针上，这里补 MCU 侧）
    for (const k of ['IO1', 'IO35', 'IO36', 'IO37', 'IO38', 'IO39', 'IO40', 'IO41']) {
      connections.push([U4, p4.pins[k], `EXP_${k}`]);
    }

    // ---- 指示灯 ----
    const Rl1 = addPart('C11702', '1k');
    const Led1 = addPart('C2297', 'KT-0805G');
    connections.push([Rl1, '1', '3V3'], [Rl1, '2', 'LED_PWR'],
      [Led1, '1', 'LED_PWR'], [Led1, '2', 'GND']);
    const Rl2 = addPart('C11702', '1k');
    const Led2 = addPart('C2297', 'KT-0805G');
    connections.push([Rl2, '1', 'STAT'], [Rl2, '2', 'STAT_A'],
      [Led2, '1', 'STAT_A'], [Led2, '2', 'GND']);

    return finish(idea, components, connections, warnings,
      { boardWidthMil: 3600, boardHeightMil: 2800, complexity: '闭环步进驱动板' }, noConnect);
  }

  // ---------- 电机驱动板配方（TB6612FNG 双路直流 H 桥）----------
  // 为什么要独立配方：`FEATURES` 里「电机驱动」这一条**没有任何配方消费**，
  // 于是任何含「电机/驱动」的想法都会被覆盖闸拒掉（实测 2026-12-05：
  // 「做一个双路直流电机驱动控制板，TB6612FNG 驱动」→ exit 1「✗ 电机驱动」）。
  //
  // 电气口径（Toshiba TB6612FNG datasheet）：
  //   · VM1/VM2/VM3 = 电机电源 4.5~13.5V；VCC = 逻辑电源 2.7~5.5V（本板 3V3）
  //   · AO1/AO2（1+2 / 5+6）与 BO1/BO2（11+12 / 7+8）是**成对**的 H 桥输出，
  //     每对内部并在一起，两脚都必须落同一个网 —— 漏一脚 = 半桥少一条通路，
  //     静态审计看不出来（网表自洽、每个网 ≥2 引脚），只有上电才炸。
  //   · PGND1(3+4)/PGND2(9+10)/GND(18) 全部下地（功率地与逻辑地单点共地）
  //   · STBY 必须上拉才使能（悬空 = 芯片关断，电机纹丝不动）
  //   · TB6612 内部已集成续流二极管，**不需要**外挂（L298N 才需要）。
  //     这里刻意不装 1N5819：装了反而给 VM 串进一个不需要的压降。
  if (!isSensor && !isMcu && wantsMotor) {
    const U = addPart('C88224', 'TB6612FNG');
    const p = part('C88224');
    // 功率级：VM 三个脚并联（datasheet 要求全部接）
    for (const k of ['VM1', 'VM2', 'VM3']) connections.push([U, p.pins[k], 'VM']);
    // 功率地：PGND1/PGND2/GND 全部下地
    for (const k of ['PGND1', 'PGND2', 'GND']) {
      for (const n of [].concat(p.pins[k])) connections.push([U, n, 'GND']);
    }
    // 逻辑电源
    connections.push([U, p.pins.VCC, '3V3']);
    // H 桥输出：每对两个脚都落同一个网（成对，不是任选一脚）
    for (const k of ['AO1', 'AO2', 'BO1', 'BO2']) {
      for (const n of [].concat(p.pins[k])) connections.push([U, n, k]);
    }
    // 控制输入：AIN1/AIN2/PWMA 控 A 路，BIN1/BIN2/PWMB 控 B 路
    for (const k of ['AIN1', 'AIN2', 'PWMA', 'BIN1', 'BIN2', 'PWMB', 'STBY']) {
      connections.push([U, p.pins[k], k]);
    }
    // STBY 上拉：悬空即芯片关断（这是最容易漏、且静态审计查不出的一脚）
    const Rs = addPart('C25804', '10k');
    connections.push([Rs, '1', '3V3'], [Rs, '2', 'STBY']);
    // VM 去耦：10uF 电解/陶瓷 + 100nF 高频，都靠近 VM 脚
    const Cvm = addPart('C440198', '10uF');
    connections.push([Cvm, '1', 'VM'], [Cvm, '2', 'GND']);
    const Cvm2 = addPart('C14663', '100nF');
    connections.push([Cvm2, '1', 'VM'], [Cvm2, '2', 'GND']);
    // VCC 去耦
    const Cvcc = addPart('C14663', '100nF');
    connections.push([Cvcc, '1', '3V3'], [Cvcc, '2', 'GND']);
    // 电源指示 LED（3V3 经 1k）
    const Rl = addPart('C11702', '1k');
    const Dl = addPart('C2297', 'KT-0805G');
    connections.push([Rl, '1', '3V3'], [Rl, '2', 'LED_A'], [Dl, '1', 'LED_A'], [Dl, '2', 'GND']);
    // 控制 / 电源入口：单排 10P 2.54 排针（C5156617 实测 10 脚）。
    // 电源脚集中在 1–3 脚：1=VM、2=GND、3=3V3（VM 与 3V3 之间隔一个 GND，
    // 比相邻更安全）；4–10 是信号。插拔时不会把 VM 直接短到 3V3。
    {
      const H = addPart('C5156617', '10P');
      const sigs = ['VM', 'GND', '3V3', 'STBY', 'AIN1', 'AIN2', 'PWMA', 'BIN1', 'BIN2', 'PWMB'];
      let pin = 1;
      for (const s of sigs) connections.push([H, String(pin++), s]);
    }
    // 电机输出：两台电机各一个 2P 排针（H2=A 路 AO1/AO2，H3=B 路 BO1/BO2）。
    // 电机是大电流回路，**不**与信号共用排针。
    const Ha = addPart('C5116481', 'MOTOR-A-2P');
    connections.push([Ha, '1', 'AO1'], [Ha, '2', 'AO2']);
    const Hb = addPart('C5116481', 'MOTOR-B-2P');
    connections.push([Hb, '1', 'BO1'], [Hb, '2', 'BO2']);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: 1600, boardHeightMil: 1200, complexity: '电机驱动板' }, noConnect);
  }

  // ---------- 纯充电板配方（只有 TP4056 / 电池座，没有传感器和 MCU）----------
  // 之前的坑：想法写"做一块 TP4056 充电板"却落到下面"纯分立"分支，
  // 产出 2 个电阻 + 1 个 LED，TP4056 和电池座一个都没上——用户点名的器件被丢了。
  if (!isSensor && !isMcu && wantsCharger) {
    const chgIn = wantsDiode ? 'VIN_CHG' : '5V';
    if (wantsDiode) {
      const Ds = addPart('C191023', '1N5819WS');
      connections.push([Ds, '2', 'SOLAR_IN'], [Ds, '1', 'VIN_CHG']);
      const Hs = addPart('C131337', 'SOLAR-2P');
      connections.push([Hs, '1', 'SOLAR_IN'], [Hs, '2', 'GND']);
      const Cin = addPart('C440198', '10uF');
      connections.push([Cin, '1', 'SOLAR_IN'], [Cin, '2', 'GND']);
    }
    addCharger(addPart, connections, chgIn, noConnect);
    // 充电输入连接器：**没有它这块板子插不上电**。
    // 旧实现只在 `if (wantsHeader)` 里加排针，而 wantsHeader 是"用户是否点名要
    // 排针/22P"，跟"有没有电源入口"完全无关；且排针信号表里硬编码了 'VIN_CHG'，
    // 而无太阳能二极管时输入网络叫 '5V' —— 两处叠加，编译出的"TP4056 充电板"
    // 的 5V 上只有 {TP4056.VCC, TP4056.CE, 状态灯电阻, 滤波电容}，
    // 每个网络都 ≥2 引脚、静态审计过、DRC 干净、回归判 PASS，但**充不了电**。
    // 有太阳能二极管时 SOLAR_IN 已有 2P 入口，不重复加。
    if (!wantsDiode) {
      const Hin = addPart('C131337', '5V-IN-2P');
      connections.push([Hin, '1', chgIn], [Hin, '2', 'GND']);
    }
    // 输入/输出滤波
    const Cin2 = addPart('C440198', '10uF');
    connections.push([Cin2, '1', chgIn], [Cin2, '2', 'GND']);
    const Cout = addPart('C440198', '10uF');
    connections.push([Cout, '1', 'VBAT'], [Cout, '2', 'GND']);
    // 电池电压引出，便于外部监测
    if (wantsHeader) {
      const H = addPart(headerLcsc, `${headerPins}P`);
      // 用 chgIn 而不是硬编码 'VIN_CHG'：无二极管时输入网络是 '5V'，硬编码会让排针引出错误的网络名
      const sigs = ['VBAT', 'GND', chgIn];
      let pin = 1;
      for (const s of sigs) if (pin <= headerPins) connections.push([H, String(pin++), s]);
      while (pin <= Math.min(headerPins, 4)) connections.push([H, String(pin++), 'GND']);
    }
    return finish(idea, components, connections, warnings,
      { boardWidthMil: 900, boardHeightMil: 700, complexity: '锂电池充电板' }, noConnect);
  }

  // ---------- 纯稳压板配方（只有 LDO + 电容 + 指示灯，无传感器/MCU/充电）----------
  // 在这之前"做一个 5V 转 3.3V 稳压小板"**编译不出来**：sensor/MCU/charger 三个配方
  // 都不匹配，落到纯分立分支，C6186(LDO) 被"点名却没装"那道闸拒绝。
  // 而这恰恰是最基础的一块板。电源入口必须**无条件**给：LDO 只有输入端有电才成立，
  // 而入口只能来自连接器/排针 —— 与纯充电板配方同一个教训。
  // "纯电阻分压 / 降压电阻"要的是**电阻**分压，不是 LDO —— 不能只因为想法里出现
  // "转 3.3V" 就当成稳压板。实测"做一个纯电阻分压电路，5V 转 3.3V"会被稳压配方截走，
  // 产出一块 AMS1117 板，与用户明确要的电阻分压相反（虽然闸门照样会因 C6186 报缺件）。
  const asksDivider = /分压|降压电阻/.test(idea);
  if (!isSensor && !isMcu && !wantsCharger && !wantsOled && wantsLdo && !asksDivider) {
    const U = addPart('C6186', 'AMS1117-3.3');
    const p = part('C6186');
    connections.push([U, p.pins.VIN, '5V'], [U, p.pins.GND, 'GND'],
      [U, p.pins.VOUT, '3V3'], [U, p.pins.TAB, '3V3']);
    // 输入 10uF / 输出 10uF + 100nF。AMS1117 手册要输出至少 22uF 才保证稳定，
    // 这里是最小可用组合 —— 属**已知折中**，不假装是手册推荐值，下单前应加大。
    const Cin = addPart('C440198', '10uF');
    connections.push([Cin, '1', '5V'], [Cin, '2', 'GND']);
    const Cout = addPart('C440198', '10uF');
    connections.push([Cout, '1', '3V3'], [Cout, '2', 'GND']);
    const Cd = addPart('C14663', '100nF');
    connections.push([Cd, '1', '3V3'], [Cd, '2', 'GND']);
    warnings.push('LDO 输出电容按最小可用给（10uF+100nF）；AMS1117 手册建议 ≥22uF');
    const sigs = ['5V', 'GND', '3V3'];
    if (wantsLed) {
      const R = addPart('C11702', '1k');
      const Dp = addPart('C2297', 'KT-0805G');
      connections.push([R, '1', '3V3'], [R, '2', 'LED_A'], [Dp, '1', 'LED_A'], [Dp, '2', 'GND']);
      sigs.push('LED_A');
    }
    const needPins = sigs.length;
    const hdrLcsc = needPins > 8 ? 'C20610231' : (headerLcsc || 'C9900192758');
    const hdrPins = hdrLcsc === 'C20610231' ? 22 : 8;
    const H = addPart(hdrLcsc, `${hdrPins}P`);
    let pin = 1;
    for (const s of sigs) { if (pin > hdrPins) break; connections.push([H, String(pin++), s]); }
    while (pin <= hdrPins) connections.push([H, String(pin++), 'GND']);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: 800, boardHeightMil: 600, complexity: '稳压板' }, noConnect);
  }

  // ---------- OLED 底板配方（只有 OLED + 去耦，无传感器/MCU/充电）----------
  // 同样在之前编译不出来：OLED 只被当成"传感器配方的丰富度因子"，
  // 单说"OLED 显示模块底板"会落到纯分立分支，C5248080 被当漏装拒绝。
  if (!isSensor && !isMcu && !wantsCharger && wantsOled) {
    // 要 LDO 就一起上，OLED 从 3V3 取电；否则直接 5V。
    const vcc = wantsLdo ? '3V3' : '5V';
    if (wantsLdo) {
      const U = addPart('C6186', 'AMS1117-3.3');
      const p = part('C6186');
      connections.push([U, p.pins.VIN, '5V'], [U, p.pins.GND, 'GND'],
        [U, p.pins.VOUT, '3V3'], [U, p.pins.TAB, '3V3']);
      const Ci = addPart('C440198', '10uF');
      connections.push([Ci, '1', '5V'], [Ci, '2', 'GND']);
      const Co = addPart('C440198', '10uF');
      connections.push([Co, '1', '3V3'], [Co, '2', 'GND']);
    }
    const DS = addPart('C5248080', 'OLED-0.96');
    const p = part('C5248080');
    connections.push([DS, p.pins.VCC, vcc], [DS, p.pins.GND, 'GND'],
      [DS, p.pins.SCL, 'SCL'], [DS, p.pins.SDA, 'SDA']);
    const Cd = addPart('C14663', '100nF');
    connections.push([Cd, '1', vcc], [Cd, '2', 'GND']);
    // I2C 上拉**不加**：HS96L03W2C03 这类 OLED 是**模组**，板上自带 4.7k 上拉；
    // 底板再并 5.1k 会降到约 2.5k，抬高灌电流。底板只负责引出与去耦。
    warnings.push('I2C 上拉依赖 OLED 模组自带的 4.7k；若换成裸屏需自行补上拉');
    // 去重：vcc==='5V' 时表里会出现两个 5V，白白占掉一个排针脚
    // （实测"OLED 底板 5V 供电"的 5V 网同时挂在 H1.1 和 H1.3 上）。
    const sigs = [...new Set(['5V', 'GND', vcc, 'SCL', 'SDA'])];
    if (wantsLed) {
      const R = addPart('C11702', '1k');
      const Dp = addPart('C2297', 'KT-0805G');
      connections.push([R, '1', vcc], [R, '2', 'LED_A'], [Dp, '1', 'LED_A'], [Dp, '2', 'GND']);
      sigs.push('LED_A');
    }
    const needPins = sigs.length;
    const hdrLcsc = needPins > 8 ? 'C20610231' : (headerLcsc || 'C9900192758');
    const hdrPins = hdrLcsc === 'C20610231' ? 22 : 8;
    const H = addPart(hdrLcsc, `${hdrPins}P`);
    let pin = 1;
    for (const s of sigs) { if (pin > hdrPins) break; connections.push([H, String(pin++), s]); }
    while (pin <= hdrPins) connections.push([H, String(pin++), 'GND']);
    return finish(idea, components, connections, warnings,
      { boardWidthMil: 800, boardHeightMil: 600, complexity: 'OLED 底板' }, noConnect);
  }

  // ---------- 传感器模块配方 ----------
  if (isSensor) {
    // 电源域：带充电时系统必须从 VBAT 取电（电池才是真正的电源），
    // 经 LDO 稳到 3V3。之前直接写 supplyNet='VDD' 导致电池只充电不供电，
    // 板子能过 DRC 但放不出电——这是"全绿但不可用"的典型陷阱。
    const sysFromBatt = wantsCharger;
    const supplyNet = (sysFromBatt || wantsLdo) ? '3V3' : 'VDD';

    const U1 = addPart('C86346', 'SHT30');
    const p = part('C86346');
    connections.push([U1, p.pins.VDD, supplyNet], [U1, p.pins.GND, 'GND']);
    // DFN-8 的 EP 是散热焊盘，电气上是 GND：悬空会让 SHT30 不工作（不是"建议"是必需）
    connections.push([U1, p.pins.EP, 'GND']);
    connections.push([U1, p.pins.SDA, 'SDA'], [U1, p.pins.SCL, 'SCL']);

    // I2C 上拉。用 5.1k（C25905，真实料号）：3.3V 下灌电流 0.65mA，
    // 远低于标准模式 3mA 上限；目录里没有 4.7k，过去用 C11702(1k) 会到 3.3mA 超限。
    for (const sig of ['SDA', 'SCL']) {
      const R = addPart('C25905', '5.1k');
      connections.push([R, '1', sig], [R, '2', supplyNet]);
    }
    // 去耦
    const C1 = addPart('C14663', '100nF');
    connections.push([C1, '1', supplyNet], [C1, '2', 'GND']);

    if (wantsLdo || sysFromBatt) {
      // AMS1117-3.3：1=GND 2=VOUT 3=VIN
      const U2 = addPart('C6186', 'AMS1117-3.3');
      const ldoIn = sysFromBatt ? 'VBAT' : '5V';
      connections.push([U2, '1', 'GND'], [U2, '2', '3V3'], [U2, '3', ldoIn]);
      const C2 = addPart('C440198', '10uF');
      const C3 = addPart('C440198', '10uF');
      connections.push([C2, '1', ldoIn], [C2, '2', 'GND'], [C3, '1', '3V3'], [C3, '2', 'GND']);
    }
    if (wantsLed) {
      const R = addPart('C11702', '1k');
      const D = addPart('C2297', 'KT-0805G');
      connections.push([R, '1', supplyNet], [R, '2', 'LED_A'], [D, '1', 'LED_A'], [D, '2', 'GND']);
    }
    // 太阳能输入：肖特基防反接 —— 串在充电 IC 的 VCC 入口前，
    // 不是串到系统电源上。太阳能只负责给 TP4056 供电充电，系统电从 VBAT 出。
    let chgSupply = '5V';
    if (wantsCharger) chgSupply = 'VIN_CHG';
    if (wantsDiode) {
      const Ds = addPart('C191023', '1N5819WS');
      // 【落点必须是真实存在的电源入口】旧写法无条件串到 chgSupply，
      // 而 chgSupply 在"没有充电管理"时停在 '5V' —— 那块板上没有任何器件往 5V 供源，
      // 于是 5V 只剩二极管阴极一个引脚（悬空）。实测想法「太阳能充电的温湿度记录仪」。
      // 正确落点：有充电 IC → 充电入口；没有充电 IC 但有 LDO → LDO 的 5V 输入；
      // 两者都没有 → 系统电源网 VDD（此时排针会引出 VDD，二极管就是唯一电源通路）。
      const diodeOut = wantsCharger ? chgSupply : (wantsLdo ? '5V' : 'VDD');
      connections.push([Ds, '2', 'SOLAR_IN'], [Ds, '1', diodeOut]);
      const Cin = addPart('C440198', '10uF');
      connections.push([Cin, '1', 'SOLAR_IN'], [Cin, '2', 'GND']);
      const Hs = addPart('C131337', 'SOLAR-2P');
      connections.push([Hs, '1', 'SOLAR_IN'], [Hs, '2', 'GND']);
    }
    if (wantsCharger) addCharger(addPart, connections, chgSupply, noConnect);
    // 【充电输入必须有板外入口 —— 这条在纯充电配方里早就修过，传感器配方漏了】
    // 实测（2026-11-26 05:2x）：想法「做一个 TP4056 充电的 OLED 便携温湿度记录仪，
    // 5.1k 上拉，带电池座和指示 LED」编译出的板子，VIN_CHG = {U3.4(VCC), U3.8(CE), R5.1}
    // 三个引脚 —— 单脚护栏看不见、DRC 干净，但**没有任何器件往 VIN_CHG 供源**，
    // 这块板插不上电、充不了电。audit-design.js 报「电源网 VIN_CHG 没有能量来源」。
    // 根因：chgSupply 在有充电 IC 时是 'VIN_CHG'，但只有 wantsDiode（太阳能）那条分支
    // 才加输入口（L501 的 SOLAR-2P），排针信号表里也没有 VIN_CHG。
    // 所以"有充电 IC 但没有太阳能"就断路了。照纯充电配方（L350~353）的做法补一个 2P 输入座。
    if (wantsCharger && !wantsDiode) {
      const Hin = addPart('C131337', '5V-IN-2P');
      connections.push([Hin, '1', chgSupply], [Hin, '2', 'GND']);
      warnings.push('充电输入经 ' + Hin + '（C131337，2P）引入 ' + chgSupply + '；无太阳能二极管');
    }
    if (wantsOled) addOled(addPart, connections, supplyNet);

    // 【传感器模块必须能连到板外，连接器不是可选项】
    // 实测缺陷（2026-11-26 04:0x）：想法「带 LDO 稳压和电源指示灯的 SHT30 温湿度模块：
    // 5V 输入 → AMS1117-3.3 → 3.3V 给 SHT30…」不含"排针/引出"，于是这里整块被跳过，
    // 生成了一块**没有任何对外引脚**的板：
    //   5V  = {U2.3(VIN), C2.1}          ← LDO 没有电源来源
    //   SDA = {U1.2, R1.1}、SCL = {U1.3, R2.1}  ← 只连上拉电阻，外部读不到
    // 网表自洽（每网 ≥2 引脚，单脚护栏看不见）、DRC 会过、六道闸门全绿，却完全不能用。
    // 这比"少装一个器件"更隐蔽：网络是完整的，只是**通不到板外**。
    // 同时修 sigs：旧写法在"有 LDO 但没有电池"时把 VBAT 引到排针上，
    // 而那块板根本没有电池网络 ⇒ 只要补上连接器，那个脚立刻变成单脚网络。
    // 只有 sysFromBatt（系统真的从电池取电）才该出现 VBAT。
    {
      const H = addPart(headerLcsc || 'C9900192758', `${headerPins}P`);
      const sigs = sysFromBatt
        ? ['3V3', 'GND', 'VBAT', 'SDA', 'SCL']
        : (wantsLdo ? ['5V', 'GND', '3V3', 'SDA', 'SCL'] : ['VDD', 'GND', 'SDA', 'SCL']);
      let pin = 1;
      for (const s of sigs) if (pin <= headerPins) connections.push([H, String(pin++), s]);
      while (pin <= Math.min(headerPins, 4)) connections.push([H, String(pin++), 'GND']);
    }
    const big = wantsLdo && wantsLed && wantsHeader;
    // 带充电/太阳能/OLED 的板子器件多，给小板框会被自愈反复放大，直接给大一点
    const rich = (wantsCharger ? 1 : 0) + (wantsOled ? 1 : 0) + (wantsDiode ? 1 : 0);
    const bw = rich >= 2 ? 1800 : (big ? 1000 : 800);
    const bh = rich >= 2 ? 1300 : (big ? 800 : 600);
    const cplx = rich >= 2 ? '传感器 + 充电 + 显示' : (wantsLdo ? '传感器 + LDO' : '传感器模块');
    return finish(idea, components, connections, warnings,
      { boardWidthMil: bw, boardHeightMil: bh, complexity: cplx }, noConnect);
  }

  // ---------- 纯分立配方（LED / 电阻 / 排针，无 IC） ----------
  const hasDiscrete = wanted.has('C2297') || wanted.has('C11702') || wanted.has('C25905')
    || wanted.has('C1525') || wanted.has('C14663');
  if (hasDiscrete) {
    // 用户要"几路 LED"就真的给几路（识别"8 路/4 路/N 路"或"流水灯"）
    const ledMatch = idea.match(/(\d{1,2})\s*(?:路|个|只)?\s*(?:led|灯)/i) || idea.match(/(\d{1,2})\s*路/i);
    const ledCount = wantsLed ? Math.min(16, Math.max(1, ledMatch ? parseInt(ledMatch[1], 10) : 1)) : 0;

    // 第一个 LED 的网名，**单一来源**：ledCount===1 时叫 LED_A，否则 LED_A1/A2…
    // 排针必须用同一个表达式取名字。曾经两边各写一份常量，于是 ledCount===1 的板：
    // LED 的网叫 LED_A，排针却硬编码成 LED_A1 ⇒ LED_A1 只挂 H1.3（一根什么都不接的网），
    // 而真正的 LED_A 根本没引到排针 —— 这块板唯一的信号脚是死的，外部无法开关 LED。
    // 实测命中 2 个目录，含 2026-11-26 03:04 那次。它不会让任何闸门变红（网表一致、DRC 为 0）。
    const ledNetName = (i) => (ledCount === 1 ? 'LED_A' : `LED_A${i + 1}`);

    for (let i = 0; i < ledCount; i++) {
      const net = ledNetName(i);
      const R = addPart('C11702', '1k');
      const D = addPart('C2297', 'KT-0805G');
      connections.push([R, '1', '5V'], [R, '2', net], [D, '1', net], [D, '2', 'GND']);
    }

    // 分压/限流电阻网络：用户提到分压、转电压、5V 转 3.3V 时给真实电阻分压
    // `限流` **不能**当分压触发词：想法里"每个 LED 串一个 1k 限流电阻"说的是 LED 限流，
    // 与电阻分压毫无关系。实测 8 路 LED 板因此凭空多出 R9+R10+C1 一套分压网络，
    // 还把排针上的一个脚占成了 DIV_MID。真正的分压说法是"分压/降压/基准/转 3.3V"。
    const wantsDivider = /分压|转\s*3\.3|转\s*1\.8|降压电阻|基准/i.test(idea);
    if (wantsDivider) {
      const R1 = addPart('C11702', '1k');
      const R2 = addPart('C25905', '5.1k');
      connections.push(
        [R1, '1', '5V'], [R1, '2', 'DIV_MID'],
        [R2, '1', 'DIV_MID'], [R2, '2', 'GND'],
      );
      // 分压点去耦，实际电路通常都要
      const C = addPart('C14663', '100nF');
      connections.push([C, '1', 'DIV_MID'], [C, '2', 'GND']);
    }

    // 兜底：什么具体功能都没识别出来时，至少给一个可观测的电阻网络，不产空板
    if (components.length === 0) {
      const R1 = addPart('C11702', '1k');
      const R2 = addPart('C25905', '5.1k');
      connections.push([R1, '1', '5V'], [R1, '2', 'MID'], [R2, '1', 'MID'], [R2, '2', 'GND']);
      warnings.push('想法只识别到电阻，已生成通用分压网络');
    }

    // 供电入口：只要板上有电源网，就必须有地方把电接进来。
    // 之前的坑：想法里没写"排针"就不加连接器，8 路 LED 板的 5V 只连了 9 个电阻，
    // 焊好之后无处供电——DRC 全过、审计/回归都能过，但板子是死的。
    const hasPowerNet = connections.some(([, , n]) => /^(5V|3V3|VDD|VCC|VBAT|VIN.*)$/i.test(String(n)));
    if (wantsHeader || hasPowerNet) {
      // 信号脚必须先占位，GND 只能补剩下的空位。
      // 之前的坑：sigs 里只放了 ledNetName(0)，于是"8 路流水灯"只有第 1 路能引出，
      // LED_A2…LED_A8 变成只在 R→LED 之间、2 个引脚的内部网 ——
      // 网表自洽、静态审计过、DRC 干净、回归 PASS，但外部只能开关 1 个灯。
      // 同一类缺陷在 d13 也出现过（3V3/SDA/SCL 通不到任何连接器）。
      const sigs = ['5V', 'GND'];
      for (let i = 0; i < ledCount; i++) sigs.push(ledNetName(i));
      if (wantsDivider) sigs.push('DIV_MID');
      // 目录里只有 8P 与 22P 两种排针：选能容下全部信号的那一种，
      // **不是先截断信号再补 GND**（截断是静默丢功能，而且不会让任何闸门变红）。
      const needPins = sigs.length;
      const hdrLcsc = needPins > 8 ? 'C20610231' : (headerLcsc || 'C9900192758');
      const hdrPins = hdrLcsc === 'C20610231' ? 22 : 8;
      if (needPins > hdrPins) {
        warnings.push(`需要 ${needPins} 个信号脚，但目录里最长的排针只有 ${hdrPins}P，`
          + `${needPins - hdrPins} 个信号引不出来（板子是功能残缺的）`);
      }
      const H = addPart(hdrLcsc, `${hdrPins}P`);
      let pin = 1;
      for (const s of sigs) { if (pin > hdrPins) break; connections.push([H, String(pin++), s]); }
      // 剩余脚接地，避免大面积浮空铜
      while (pin <= hdrPins) connections.push([H, String(pin++), 'GND']);
    }
    const many = components.length > 6;
    return finish(idea, components, connections, warnings,
      { boardWidthMil: many ? 1400 : 800, boardHeightMil: many ? 1000 : 600, complexity: '纯分立' }, noConnect);
  }

  return { ok: false, reason: '识别到器件但无法匹配任何已实测配方。' };
}

function finish(idea, components, connections, warnings, board, noConnect) {
  // ★ TVS 防护修饰：想法明说 TVS / ESD / 防浪涌时，在**输入电源轨**上并一颗 TVS 到地。
  //   动机：C2827625 在 designs\_catalog.json 里，却**没有任何配方会装它** ——
  //   于是「带 ESD 防护」「加个 TVS」这类想法一律被"点名却没装"那道闸拒掉。
  //   放在 finish() 顶部而不是 6 个配方里各改一遍：finish 是所有成功路径的唯一出口，
  //   配方不需要知道这件事；而且下面的单脚网守卫会在这之后再算一遍，
  //   并上去的 TVS 一样受约束（接到不存在的轨 → 立刻报单脚网，不会悄悄漏过）。
  //   只在关键词命中时动作，所以**不含这些词的既有想法输出逐字节不变**（已 A/B 验证）。
  if (/tvs|esd|防浪涌|浪涌|静电|surge/i.test(String(idea || '')) &&
      !components.some((c) => c.lcsc === 'C2827625')) {
    // 电源轨词表**不能自己另抄一份**：第一版手写 ['VBUS','5V','VIN',…]，
    // 结果传感器板的轨叫 VDD —— TVS 没装上，反而触发"点名却没装"那道闸，
    // 把「SHT30 + TVS」直接拒掉（实测）。这里与 audit-design.js 的 PWR_RE 同口径，
    // 先按常见命名优先挑，挑不到再按正则兜底。
    const PWR_LIKE = /^(VDD|VCC|3V3|5V|3\.3V|VBAT|VIN.*|VOUT|AVDD|DVDD|VDDA|VBUS|SOLAR_IN|\d+V\d+|\+.*|.*_VCC)$/i;
    const netNames = [...new Set(connections.map((c) => c[2]))];
    const railPref = ['VBUS', '5V', 'VIN', 'SOLAR_IN', 'VBAT', '3V3'];
    let rail = railPref.find((r) => netNames.includes(r));
    if (!rail) rail = netNames.find((x) => PWR_LIKE.test(x));
    const hasGnd = connections.some((c) => c[2] === 'GND');
    if (!rail || !hasGnd) {
      warnings.push('想法提到 TVS/ESD 防护，但这块板没有可识别的输入电源轨或 GND ⇒ 未装 TVS');
    } else {
      // 位号从现有 D<n> 里推下一个，不依赖配方自己的分配器（finish 拿不到它）。
      let maxD = 0;
      for (const c of components) {
        const m = /^D(\d+)$/.exec(String(c.des));
        if (m) maxD = Math.max(maxD, Number(m[1]));
      }
      const tvsDes = 'D' + (maxD + 1);
      components.push({ des: tvsDes, lcsc: 'C2827625', value: 'TPNSQA6V8AW5T2G' });
      // 引脚号必须是字符串：本文件其它所有 push 都写 String(pin) / 目录里的字符串引脚名。
      // pipeline3.js 的网表比对用 `row.pins[String(pinKey)] ?? row.pins[pinKey]` 兜底，
      // 所以数字字面量不会当场炸，但它让 schema 不一致 —— 实测只有 TVS 这两条是数字。
      connections.push([tvsDes, '1', rail]);
      connections.push([tvsDes, '2', 'GND']);
      warnings.push(tvsDes + ' 是 TVS（C2827625，SOD-523），并 ' + rail + ' 到地做 ESD/浪涌防护');
    }
  }

  const nets = [...new Set(connections.map((c) => c[2]))];

  // ★ 出厂前守卫：只有一个引脚的网络 = 一根什么都不接的导线。
  //   它不是"少连一根"，而是**信号走不到任何地方**：排针上有个脚、
  //   板上却没有第二个器件认这个网，外部无法驱动、也无法测量。
  //   这类缺陷不会让任何闸门变红 —— 网表自洽、DRC 0 违规、产物齐全、六门全绿。
  //   实测：gen-led 的 LED_A1 只挂 H1.3，而真正的 LED_A 没引到排针；
  //   另有 SDA/SCL 各 10 个目录、SWCLK/SWD/RUN 各 1 个目录命中同类。
  //   所以放在 finish() 这个**所有成功路径的唯一出口**上，按网算引脚数。
  //   有意不接的引脚必须走 noConnect 显式登记，不能靠在网里留孤点表达（见下）。
  const pinCount = new Map();
  const pinWho = new Map();
  for (const [des, pin, net] of connections) {
    pinCount.set(net, (pinCount.get(net) || 0) + 1);
    if (!pinWho.has(net)) pinWho.set(net, []);
    pinWho.get(net).push(`${des}.${pin}`);
  }
  const dangling = nets.filter((n) => pinCount.get(n) < 2);
  if (dangling.length > 0) {
    return {
      ok: false,
      reason:
        '生成的网表里有 ' + dangling.length + ' 个网络只连了一个引脚（等于没接）：\n' +
        dangling.map((n) => `  ✗ ${n} —— ${pinWho.get(n).join(', ')}`).join('\n') +
        '\n\n拒绝产出（这种板闸门会全绿但功能不通）。请修配方：' +
        '要么把该网连到第二个引脚，要么用 noConnect 显式声明哪个引脚有意不接。',
    };
  }
  // ★ 板框适配：单排排针长度 = 引脚数 × 100 mil（2.54mm 间距）。
  //   动机：C20610231 是 1X22P = 2200 mil，本编译器最小的板框只有 800 mil 宽。
  //   不拦的话，写"22P 排针"会拿到一块排针伸出板外 1400 mil 的设计，
  //   布线器要么放弃要么绕到板外，最后报一个和"排针太长"毫无关系的 DRC 错。
  //   也绝不"装不下就悄悄换 8P"—— 那正是覆盖闸要防的「点名却没装」。
  //   阈值 1.6×：自愈阶梯是 smart-fit + 1.25× 三连，缺口超过 1.6× 靠放大补不回来，
  //   必须当场拒绝；只超一点则记警告，交给自愈去试。
  const pinSetOf = new Map();
  for (const [des, pin] of connections.map((c) => [c[0], String(c[1])])) {
    if (!pinSetOf.has(des)) pinSetOf.set(des, new Set());
    pinSetOf.get(des).add(pin);
  }
  const headerTooBig = [];
  const headerCramped = [];
  for (const c of components) {
    const meta = part(c.lcsc);
    if (!meta || !/排针|header/i.test(String(meta.role || ''))) continue;
    const used = pinSetOf.has(c.des) ? pinSetOf.get(c.des).size : 0;
    if (!used) continue;
    // 长度取**器件本身的孔位**，不是"接了几根"：C20610231 是 22 孔件，
    // 就算只接 5 个网络，它的塑壳和焊盘也还是 2200 mil 长。
    // 第一版拿 used 算 → 5 脚算出 500 mil，把一块排针伸出板外 1400 mil 的板子放行了（实测 04:09）。
    // 孔位来自料号名（1X22P / 2.54-1*8）：2.54mm 间距 × N = N×100 mil，这是 GB/T 排针命名，
    // 不是猜测；仍待拿真实 footprint 复核，已记入待验清单。
    const nameStr = String(meta.name || '');
    const mh = nameStr.match(/([12])\s*[xX*×]\s*(\d+)\s*[pP]?/);
    const rows = mh ? Number(mh[1]) : 1;
    const holes = mh ? Number(mh[2]) : used;
    const lenMil = Math.ceil(Math.max(holes, used) / rows) * 100;
    const line = c.des + '=' + meta.name + ' 用 ' + used + ' 脚' +
      (rows > 1 ? '（' + rows + ' 排）' : '') + '，长约 ' + lenMil + ' mil，板框 ' +
      board.boardWidthMil + '×' + board.boardHeightMil + ' mil';
    if (lenMil > board.boardWidthMil * 1.6) headerTooBig.push(line);
    else if (lenMil > board.boardWidthMil - 150) headerCramped.push(line);
  }
  if (headerTooBig.length > 0) {
    return {
      ok: false,
      reason:
        '排针物理上装不进板框，拒绝产出：\n' +
        headerTooBig.map((x) => '  ✗ ' + x).join('\n') +
        '\n\n这不是"放大一点就能解决"：缺口超过 1.6×，跑流水线只会拖到超时再报一个看不懂的几何错。' +
        '\n请改用更短的排针（如 8P），或换一个自带更大板框的配方（如 RP2040 系统的 1600 mil）。',
    };
  }
  for (const x of headerCramped) {
    warnings.push('排针接近板框宽度，靠 smart-fit 放大才放得下：' + x);
  }
  // 设计名必须唯一：只按复杂度命名会让所有"纯分立"设计都叫 AI_纯分立，
  // 产物目录同名混淆、独立校验会拿错目录。用复杂度 + 器件构成摘要区分。
  const sig = components
    .map((c) => c.lcsc)
    .sort()
    .join('_');
  let h = 0;
  for (let i = 0; i < sig.length; i++) h = (h * 31 + sig.charCodeAt(i)) | 0;
  const hash = Math.abs(h).toString(36).slice(0, 4);
  const base = board.complexity.replace(/[^\w\u4e00-\u9fa5]/g, '_');
  return {
    ok: true,
    design: {
      name: 'AI_' + base + '_' + components.length + 'p' + hash,
      friendly: 'AI_' + base + '_' + components.length + 'p' + hash,
      _idea: idea,
      _compiledBy: 'idea2design.js',
      _complexity: board.complexity,
      boardWidthMil: board.boardWidthMil,
      boardHeightMil: board.boardHeightMil,
      // ── 安装孔与外壳（2026-12-06 新增）──────────────────────────
      // 这两个字段是**给下游编排器读的意图声明**，不是几何数据：
      //   mountingHoles: build-board 在流水线跑完后往 Gerber.zip 注入 NPTH 钻孔
      //                  （器件库里没有可下单的真安装孔件 —— 实测过的结论，
      //                   详见 scripts/mounting-holes.mjs 顶部注释）
      //   enclosure:     build-board 跑完后调 scripts/enclosure.mjs 出 3D 外壳
      //
      // 为什么不在这里把它们做成元件：安装孔做成元件会进 BOM/PnP、
      // 算扩展库上料费，而且器件库里那两个候选是贴片螺柱（无钻孔）。
      //
      // 默认 auto/true：让新板自动获得这两个能力。
      // 若某块板几何特殊（例如板子太小放不下孔），mounting-holes 会自己降级跳过，
      // 不需要在这里预判。
      mountingHoles: board.mountingHoles || { mode: 'auto', thread: 'M3' },
      enclosure: board.enclosure || { enabled: true, lid: true },
      components,
      connections,
      // 只在真有声明时才写字段，避免空数组噪声
      ...(noConnect && noConnect.length ? { noConnect } : {}),
    },
    stats: { components: components.length, connections: connections.length, nets: nets.length, netsList: nets },
    warnings,
  };
}

// ---------- CLI ----------
const argv = process.argv.slice(2);
const idea = argv.find((a) => !a.startsWith('-'));
if (!idea) {
  console.error('用法: node scripts/idea2design.js "<想法>" [-o out.json] [--dry]');
  process.exit(1);
}
const outIdx = argv.indexOf('-o');
const outFile = outIdx >= 0 ? argv[outIdx + 1] : null;
const dry = argv.includes('--dry');
const allowPartial = argv.includes('--allow-partial');
/*
 * --free：不再因为「想法里认不出任何已核实器件」而拒绝。
 *
 * 为什么需要它：能在 EDA 里建出来的板，远多于 12 个配方覆盖的。流水线是通用的
 * （pipeline3.js 只按 LCSC 编号现场解析器件），限制全在「想法 → 设计 JSON」这一步。
 * 用户想做 BME680，工具不该说「我不认识它」。
 *
 * 但「不拒绝」不等于「假装能自动做完」——见 buildFreeSkeleton：它产出**起点**，
 * 不伪造电路拓扑。
 */
const free = argv.includes('--free');

const r = compile(idea, { allowPartial, free });
if (!r.ok) {
  console.error('编译失败: ' + r.reason);
  process.exit(1);
}

// ★ 「想法点名了、配方却没装上」必须拦下，不能静默丢弃。
//   背景：picked 来自 KEYWORDS 命中 = 想法提到的器件，它驱动各 wants* 开关；
//   但**没有任何开关消费 C2827625(TVS) / C2843303(红外)** —— 命中后直接被丢掉，
//   仍然 exit 0 全绿。原有需求覆盖审计只问"目录里有没有这类器件"，
//   而它判定用的 picked 恰恰就是想法本身 ⇒ 自己证明自己存在，永远查不出来。
//   实测触发：想法"…带 TVS 防静电保护和排针引出"编译出的板上一个 TVS 都没有。
//   这里改问"板上到底装没装"，这是唯一能区分"目录没有"与"有但没放"的判据。
//   放在写盘之前：拒绝时不会产生任何文件。10 个既有真实想法实测丢弃数 = 0，
//   所以这道闸不会退化已有设计。
const placedLcsc = new Set(r.design.components.map((c) => c.lcsc));
// 排针：目录里只有 8P 与 22P 两种，**长度是配方按实际信号数选的**。
// 想法写"排针"时关键词默认指向 8P，配方若因信号多而改选 22P，
// 上一行那种"逐料号比对"会把 8P 报成漏装 —— 明明是同一族、同一间距的连接器，
// 只是长度不同。实测触发：想法"…8 路 LED…用排针引出供电"需要 10 个信号脚，
// 配方换 22P 后被假拒绝。所以对这两种长度做等价，只对这两个料号，不推广。
const HEADER_EQUIV = new Set(['C9900192758', 'C20610231', 'C5156617', 'C5116481']);
const placedHeader = [...placedLcsc].some((x) => HEADER_EQUIV.has(x));
const placedOk = (l) => placedLcsc.has(l) || (HEADER_EQUIV.has(l) && placedHeader);

// 【同族择一：频率/型号档位由配方按想法里的数字选，未选中的那些不算漏装】
// 有源晶振有两个频率档（60MHz C5346432 / 20MHz C18240986），KEYWORDS 会把两条都 into
// picked（"有源晶振"命中 60M 那条、"20MHz"命中 20M 那条），但一块板只该装**一颗**。
// 若不做等价，「20MHz 有源晶振」永远被拒：它点名了两颗，而配方只能装 20M 那颗。
//
// 这不是把闸门开成漏斗 —— 与排针 HEADER_EQUIV 同一形状：**只对同封装同功能、
// 仅频率档位不同的料**做等价，且必须真的装了其中一颗。不推广成"任意两颗都等价"。
// 不写这条的后果是让用户改写想法，而用户写「20MHz 有源晶振」是**完全正确**的表达。
const OSC_EQUIV = new Set(['C5346432', 'C18240986']);   // 同为 SMD7050-4P 有源振荡器
const placedOsc = [...placedLcsc].some((x) => OSC_EQUIV.has(x));
const isEquivOk = (l) => (OSC_EQUIV.has(l) && placedOsc);

const droppedParts = [...matchedParts(idea)].filter((l) => !placedOk(l) && !isEquivOk(l));
if (droppedParts.length > 0) {
  const nm = droppedParts
    .map((l) => {
      const p = byLcsc.get(l);
      return l + '(' + (p ? p.role || p.name : '不在目录') + ')';
    })
    .join(', ');
  if (!allowPartial) {
    console.error(
      '编译失败: 想法里点名了 ' + droppedParts.length + ' 个器件，但当前配方装不上去：\n  ✗ ' + nm +
        '\n\n拒绝生成（否则会做出一块少了这些器件的板子却照样报通过）。\n' +
        '解决方式（任选）：\n' +
        '  1) 改写想法，去掉这些器件；\n' +
        '  2) 加 --allow-partial 明确接受"这些器件不做"。',
    );
    process.exit(1);
  }
  console.error('[warn] 已跳过想法点名但配方未支持的器件（--allow-partial）：' + nm);
}

for (const w of r.warnings) console.error('[warn] ' + w);

console.log(`想法   : ${idea}`);
const _isSkeleton = Boolean(r.design && r.design._incomplete);
if (_isSkeleton) {
  /*
   * 起点模式：**不要**打印「0 个器件 / 0 条连接」再让读者以为设计是空的。
   * 空不是错，缺连接才是要说的那件事。
   */
  console.log('复杂度 : （--free 起点，尚未确定）');
  console.log('器件   : 待补（见下面的「下一步」）');
  if (r.design._unresolved && r.design._unresolved.length) {
    console.log('待查型号: ' + r.design._unresolved.join(', '));
  }
  console.log('下一步 :');
  for (const t of (r.design._todo || [])) console.log('  · ' + t);
} else {
  console.log(`复杂度 : ${r.design._complexity}`);
  console.log(`器件   : ${r.stats.components} 个 / 连接 ${r.stats.connections} 条 / 网络 ${r.stats.nets} 条`);
  console.log(`  网络 : ${r.stats.netsList.join(', ')}`);
  console.log(`  器件 : ${r.design.components.map((c) => `${c.des}=${c.lcsc}(${c.value})`).join(', ')}`);
}

if (dry) {
  console.log('\n--- design JSON (dry) ---');
  console.log(JSON.stringify(r.design, null, 2));
} else {
  let target = outFile;
  if (!target) {
    const slug = idea.replace(/[^\w\u4e00-\u9fa5]+/g, '-').slice(0, 30);
    target = path.join(ROOT, 'designs', `gen-${slug}.json`);
  }
  fs.writeFileSync(target, JSON.stringify(r.design, null, 2) + '\n', 'utf8');
  console.log(`\n已写入 : ${target}`);
}





