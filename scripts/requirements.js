'use strict';
/**
 * requirements.js —— 需求词表与判定规则的**唯一真源**（CommonJS）
 *
 * ## 为什么要有这个文件
 *
 * 2026-12-05 实测（分母见下）发现三处「同一条规则写了两遍」或「只在编译期判、交付期不判」：
 *
 * 1. `KEYWORDS` / `FEATURES` / `UNSUPPORTED` 只活在 `idea2design.js`（编译期）。
 *    交付后的审计（`audit-design.js`、`fabcheck.js`）**看不到**用户当初要过什么，
 *    所以它们只能回答「板上已有的是否自洽」，不能回答「这板是不是用户要的那块」。
 *    实测：`out/` 下 214 个 run / 161 个带快照，其中 9 个出现
 *    「同一位号、同值、换料号」的静默替换（例：C7 `C1651` → `C3850164`，值都是 2.2nF），
 *    而任何闸门都不会因此变红 —— 因为交付期根本没有「原计划是什么」这个信息。
 *
 * 2. 否定剥离（`stripNegated`）、电压轨解析（`requestedOutputRails`）这类规则
 *    一旦被第二处复制，就会漂移。仓库已经因此吃过假拒绝（10 例里 9 例是「不要 LDO」
 *    被读成要 LDO）。所以规则只写一次，两边 require 同一份。
 *
 * 3. 判据必须能区分「不满足」与「测不了」。`catalog` 里没有的器件，
 *    不能算「该功能没做」，只能算「无法判定」—— 把两者混进同一个数字是
 *    `AGENTS.md` 明令禁止的「没有分母的数字」的变体。
 *
 * ## 本文件的契约
 *
 * - 纯函数 + 纯数据，不读盘、不写盘、不 require 任何业务模块（只 require 目录数据）。
 * - 每个审计函数返回 `{ ok, missing, unmeasurable }` 三桶，**永不把测不了算成通过**。
 * - 退出码语义不在这里定义；本文件不退出进程。
 *
 * @module pcb-auto/scripts/requirements
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/**
 * 只在真正需要目录时才读，方便单测注入假目录（传 null 用真实目录）。
 *
 * ★ 走 catalog-index.js 而不是直接 JSON.parse：目录已降级成 v2 薄索引，
 *   `name/package/class/trusted` 折叠在 tags 里，器件事实由 EDA 缓存回填。
 *   回填在本层做完，下面所有代码仍然读到旧形状，一行不用改。
 *   传了外部 file（测试用假目录）时也照样回填 —— 假目录若没有折叠标签，
 *   回填会退回直连字段或留空，不会抛。
 */
function loadCatalog(file) {
  // 延迟 require：避免顶层就加载本模块（本文件被大量单测 import）
  const { loadCatalog: inflateCatalog } = require('./catalog-index.js');
  try {
    return inflateCatalog(file || undefined);
  } catch (e) {
    // 回填层坏掉时退回原始形状 —— 宁可少字段也不要让整条配方系统停摆
    const p = file || path.join(ROOT, 'designs/_catalog.json');
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  }
}

// ---------------------------------------------------------------------------
// 词表：想法 -> 器件
// ---------------------------------------------------------------------------
// 顺序敏感：先匹配更具体的词，避免 "10uF" 被 "电容" 抢先。
const KEYWORDS = [
  { re: /温湿度|sht30|温湿/i, lcsc: 'C86346' },
  { re: /rp2040|树莓派|pico/i, lcsc: 'C2040' },
  // 【ESP32-C3 必须排在裸写 esp32 之前】正则是按表顺序首个命中即止的语义
  // （见 matchedPartsOpt），`esp32-c3` 同时满足「ESP32-C3」和「ESP32」两条，
  // 若泛匹配在前，用户明确写 C3 也会被归到默认款。
  //
  // 为什么是 C3 而不是 S3 作为默认：C3 是目录里**唯一有最小系统配方**的 ESP32
  // （见 idea2design.js 的 wantsEsp32C3 分支）。ESP32-S3(C2913199) 目前只在
  // 闭环步进配方里作为板载主控出现，**没有独立配方** —— 给它加关键词只会制造
  // 「点名了却装不上」的假失败，那是比认不出更难查的错。
  // 所以裸写 `esp32` 落到 C3，并在 finish() 的 warnings 里说明这一点。
  { re: /esp32-?c3|esp32c3/i, lcsc: 'C2934560' },
  // 裸写 `esp32`（未指明型号）落到 C3：它是目录里唯一有最小系统配方的 ESP32 模组。
  // `(?!-?s3)` 是必需的：没有它，「ESP32-S3 步进驱动板」会被强行归成 C3 模组，
  // 而那块板要的是 S3 —— 归错型号比认不出更危险（前者会静默做出一块引脚对不上的板）。
  // 所以宁可对 S3 保持「认不出」，让它走显式失败，也不猜。
  { re: /esp32(?!-?s3)/i, lcsc: 'C2934560' },
  { re: /flash|w25q|存储|闪存/i, lcsc: 'C131025' },
  { re: /ldo|稳压|3\.3\s*v|3v3/i, lcsc: 'C6186' },
  { re: /(?<![a-z])led|指示灯|发光|状态灯|跑马/i, lcsc: 'C2297' },
  { re: /10\s*uf/i, lcsc: 'C440198' },
  { re: /100\s*nf|0\.1\s*uf|去耦/i, lcsc: 'C14663' },
  // 目录里**只有**两种电阻：C11702=1kΩ、C25905=5.1kΩ（都是已核实的真实料号）。
  // 所以匹配规则必须按"电气上正确"来分，不能凭 `1k` 字样：
  // 上拉/分压/PROG 这类用 5.1k——1k 会把 I2C 上拉电流推到 3.3mA（超标准模式 3mA），
  // 用在 TP4056 的 PROG 上更是直接 1.2A，超过芯片 1A 额定。
  { re: /5\.1\s*k|usb[\s-]?c|cc\s*下拉|上拉|分压|prog|4\.7\s*k/i, lcsc: 'C25905' },
  // (?<![\d.]) 是必需的，不是保险：`5.1k` 里含有 `1k` 子串。
  // 没有这个否定后行断言时，用户说"用 5.1k 上拉"会被判成"还点名了 1k 电阻"，
  // 于是被"想法点名但配方装不上"那道闸误报成漏装器件（实测触发过：
  // 想法"…用 5.1k 上拉，带 TVS…"报出 C11702(电阻 1k)，而用户从没要 1k）。
  { re: /(?<![\d.])1\s*k|限流|电阻|阻值/i, lcsc: 'C11702' },
  // 闭环步进（TMC2209 + MT6701 + CAN + 24V 降压）。必须排在 TB6612 那条之前：
  // 「步进电机闭环驱动器」不含「电机驱动」连写，但含「步进」，而 TMC2209 才是这块板的主器件。
  // 引脚全部来自 eda.lib_Symbol.getGeometry 实测（2026-12-05），不是按 datasheet 页码顺序猜。
  { re: /步进|stepper|tmc2209|tmc5160|tmc2130/i, lcsc: 'C2150710' },
  { re: /编码器|磁编码|encoder|mt6701|as5600|as5047/i, lcsc: 'C2856764' },
  { re: /\bcan\b|can\s*总线|收发器|sn65hvd|tja1050/i, lcsc: 'C1544356' },
  { re: /lm2596|24\s*v|48\s*v|降压|buck|dc-?dc/i, lcsc: 'C19631822' },
  { re: /拨码|dip\s*switch|ds-?04/i, lcsc: 'C56142444' },
  { re: /接线端子|端子台|terminal\s*block/i, lcsc: 'C441356' },
  { re: /xh\s*2\.54|xh2\.54|xh\s*端子/i, lcsc: 'C9900008616' },
  // 电机驱动 IC：TB6612FNG 双路 H 桥。必须排在「驱动」可能被别的词抢先之前，
  // 且 `驱动` 这个词在「驱动板」「驱动 IC」里都成立 —— 它是这块板的主器件，不是修饰语。
  { re: /tb6612|电机驱动|马达驱动|h\s*桥|h-bridge|motor\s*driv/i, lcsc: 'C88224' },
  { re: /(?<!\d)10\s*p\b|10\s*针/i, lcsc: 'C5156617' },
  { re: /(?<![\d.])22\s*p(?![\w.])|22\s*针/i, lcsc: 'C20610231' },
  { re: /排针|排插|连接器|header|引出/i, lcsc: 'C9900192758' },
  // ★ soft:true 的含义（2026-12-05 对抗性审查新增）：
  //   这是「概念词 → 我们目录里的某个具体器件」这种**猜测性映射**。
  //   用户说「加 ESD 保护」表达的是要防护能力，不是点名要这颗 SOD-523 TVS ——
  //   他完全可以用 USBLC6（更对）来满足同一件事。
  //   所以这类映射推出的器件需求在交付期只报警告，不判失败。
  //   对照：`/排针|引出/`→排针 是硬的（用户说"引出"就是要个排针）；
  //        `/tvs|esd|保护/`→TVS 是软的（用户说的是一种能力）。
  { re: /tvs|esd|防静电|保护/i, lcsc: 'C2827625', soft: true },
  // 【必须带字母边界】原来写 `ir\b`，而 \b 只看「词字符↔非词字符」——`DIR` 里
  // `IR` 结尾正好满足，于是任何提到 STEP/DIR 的想法都被判成「点名了红外器件」，
  // 被"点名却没装"那道闸拒掉。实测 2026-12-05：闭环步进驱动的想法因 `DIR` 报
  // ✗ C2843303(红外接收/发射 930nm)。前后加字母否定环视，只认独立的 IR。
  { re: /红外|(?<![a-z])ir(?![a-z])/i, lcsc: 'C2843303' },
  // 「充电」单独也要认：目录里 TP4056 的 tags 早就写了 太阳能/光伏/mppt，
  // 而这里原来只认「充电管理」，于是「太阳能充电的温湿度记录仪」只命中二极管、
  // 不命中充电 IC，配方把二极管串到不存在的充电入口上 → 网表出现悬空网络。
  // 实测 2026-11-26 04:xx：该想法被 finish() 的单脚网络护栏拦住，报"5V 只连了 D1.1"。
  { re: /充电|锂电|电池|charg|tp4056|lipo|li-ion/i, lcsc: 'C16581' },
  { re: /oled|显示屏|屏幕|显示/i, lcsc: 'C5248080' },
  { re: /太阳能|光伏|solar|防反接|肖特基|二极管/i, lcsc: 'C191023' },
  { re: /电池座|电池接口|锂电接口|battery.?holder/i, lcsc: 'C131337' },
  // ---- 2026-12-06 新增：分立时钟 / 按键 / IMU / I2S 音频 ----
  // 【晶振必须分两条，不能合并】32.768kHz 是 RTC 时钟，12MHz 是 MCU 主时钟，
  // 两者用途完全不同、负载电容也不同（15pF vs 12~22pF）。合成一条会让
  // 「RTC 板」装上主晶振，反之亦然 —— 板子能画出来，但时钟频率是错的。
  // 特异性高的（带频率数字）排前面；`(?!\d)` 防止 `12MHz` 被 `32.768k` 那条吃掉。
  { re: /32\.?768\s*k?|rtc\s*晶振|实时时钟晶振/i, lcsc: 'C32346' },
  { re: /12\s*m(?:hz)?\s*(?:晶振|晶体|crystal)|主晶振|(?<!\d)12\s*mhz/i, lcsc: 'C9002' },
  // 负载电容：晶振必须配它，否则时钟频偏。C1548 是 0402 C0G 15pF。
  { re: /负载电容|匹配电容|load\s*cap/i, lcsc: 'C1548' },
  // ---- 有源晶振（振荡器 OSC）vs 无源晶体（crystal）是两种东西 ----
  // 【必须分开，且**有源要排在无源前面**（首个命中优先）】
  // 无源晶体只有两个电极，要外配负载电容 + 驱动电路（接 MCU 的 XIN/XOUT）；
  // 有源振荡器内部自带起振电路，只要 VDD/GND 就输出方波（接 MCU 的 CLKIN）。
  // 把「有源晶振」匹配成无源晶体，会画出「一颗晶体两端接排针」而**没有电源脚**的板 ——
  // 上电不振，而且静态审计也不会报（晶体本来就没有电源脚）。
  // 60MHz/3.3V CMOS（YXC 原厂，有 datasheet）—— 电压是从描述字段核实的，不是猜的。
  // 注意 C1994093(ASAK2-32.768k) 是 **1.8V** 件，绝不能当 3.3V 用，故不入 KEYWORDS。
  // 【为什么不给 20MHz/60MHz 各写一条精确规则】试过：`20m` 那条会让「20MHz 有源晶振」
  // 同时命中两颗，first-match-wins 取到的仍是 60MHz —— 等于写了条假规则。
  // 频率是硬指标，改由**配方**读想法里的数字选型（见 idea2design.js 的 wantsOsc20m）。
  // 这里两条只负责"把哪一类料纳入候选"：含"有源/振荡器"的走 60M 档，写"20MHz"的走 20M 档。
  { re: /有源晶振|振荡器|oscillator|(?:^|[^a-z])osc(?:[^a-z]|$)|时钟发生器|时钟源/i, lcsc: 'C5346432' },
  // 20MHz 档（AKER 安碁原厂，同 4 脚封装）。排在上一条后面：
  // 「20MHz 有源晶振」会同时命中两条，配方按频率只装 20MHz 那颗，
  // 另一颗必须在配方里显式 `--allow-partial` 之外的方式处理 —— 见 idea2design 的
  // `droppedByFreq` 机制：配方选中后会把"因为频率不对而未装"的料登记为已知丢件。
  { re: /(?<!\d)20\s*m(?:hz)?(?!\d)/i, lcsc: 'C18240986' },
  // 按键：`开关(?!电源|管|稳压)` 与 FEATURES 同口径 —— 「开关电源」不是按键。
  { re: /按键|按钮|button|轻触|tactile|(?<![\w])sw\d/i, lcsc: 'C2832146' },
  // IMU：MPU6050（六轴）。`陀螺|加速度|姿态|倾角` 都是它的语义场。
  // 「跌倒检测」「晃动」「震动监测」是这类板最常见的应用说法 —— 实测「做一块检测跌倒的板子」
  // 若不含 跌倒，会连器件都认不出（用户用的就是这种日常表达）。
  { re: /mpu\s*6050|陀螺|加速度计|姿态|倾角|六轴|\bimu\b|跌倒|晃动|震动监测/i, lcsc: 'C2912107' },
  // I2S 麦克风与功放：**必须分别匹配**，两者方向相反（录音 vs 播放）。
  { re: /麦克风|话筒|mic(?:rophone)?|录音|拾音|\bmems\b/i, lcsc: 'C2875567' },
  { re: /功放|喇叭|扬声器|播放|音箱|speaker|amplifier|max98357|音频输出|音频板|i2s/i, lcsc: 'C910544' },
  // ---- 2026-12-06 补齐：让最后几个被动件也有语义入口 ----
  // 100Ω 串阻：USB/串口端接、LED 限流、信号串联阻尼都用它。
  // 注意与 1k（C11702，限流/上拉）和 5.1k（C25905，上拉/CC）区分 —— 100Ω 是低阻串阻场景。
  { re: /100\s*(?:ω|欧|ohm|r)(?!\w)|串阻|端接电阻|阻尼电阻/i, lcsc: 'C25076' },
  // 100Ω 0.5% 高精度版：电流检测/分压对精度有要求时用它。
  { re: /0\.5\s*%|高精度电阻|精密电阻|采样电阻|检流电阻|分流电阻/i, lcsc: 'C369946' },
  // 铁氧体磁珠：电源 LC 隔离（数字/模拟分割、编码器供电隔离）。
  { re: /磁珠|ferrite|\bfb\b|电源隔离|lc\s*滤波/i, lcsc: 'C9900022857' },
  // 100uF 聚合物：母线/电机储能。与 220uF 电解区分：聚合物 ESR 低、体积小。
  { re: /聚合物电容|100\s*uf|储能电容|母线电容|bulk\s*cap/i, lcsc: 'C48970595' },
  // ---- Type-C 供电/数据入口 ----
  // `usb[\s-]?c` 已在上面 5.1k 那条命中（CC 下拉场景），这里要求同时认出连接器本体。
  // 不合并：5.1k 是电阻（很多板用得上），TYPE-C 连接器是另一种东西。
  { re: /type-?c|usb-?c|usbc|typec|16p\s*type/i, lcsc: 'C165948' },
  // USB ESD 阵列：只在用户明确说 ESD/保护/防护且提到 USB 时才算点它，
  // 否则「加个 TVS」会误命中（那条走 C2827625 通用 TVS）。
  { re: /usblc|esd\s*阵列|usb\s*esd|静电保护阵列/i, lcsc: 'C7519' },
];

// ---------------------------------------------------------------------------
// 词表：功能词 -> 需要什么器件才叫"做到了"
// ---------------------------------------------------------------------------
// 血的教训：想法里写"太阳能充电 + 锂电池充电管理 + OLED 显示"，但目录里
// 没有这三类器件，编译器只认出"温湿度"就出了块只有 SHT30 的板子，
// 还照样报「通过 True / DRC 0 违规」。**全绿但做的不是用户要的东西**，
// 比直接失败危险得多——用户会拿着这块板去打样。
// 所以：每个"功能词"必须有对应器件，认不出就明确报错并列出缺口。
const FEATURES = [
  { re: /太阳能|光伏|solar/i,                    need: '太阳能充电管理', prefixes: [], why: '需 MPPT/充电管理 IC + 电感 + 二极管' },
  { re: /锂电|电池|充电管理|charg|tp4056/i,      need: '锂电池充电管理', prefixes: [], why: '需 TP4056 类充电 IC + 状态灯 + 保护电阻' },
  { re: /oled|显示屏|屏幕|lcd|显示/i,            need: '显示屏', prefixes: ['DS'],         why: '需 OLED/LCD 模组（I2C 或 SPI 接口）' },
  { re: /蓝牙|ble|无线|wifi|wi-fi|2\.4g|射频/i,   need: '无线通信', prefixes: [],       why: '需 ESP32/BLE 模组或射频前端' },
  // ★ 2026-12-05 对抗性审查修正（假红，实测）：原正则 `电机|马达|motor|舵机|驱动` 里那个
  //   裸的 `驱动` 会把「**LED 驱动板**」「屏幕驱动」都算成电机驱动 —— 而 LED 驱动是恒流源，
  //   不是 H 桥。修法：去掉裸 `驱动`，只认真正的电机语义词。
  //   （「步进电机」由 `步进` 命中，「H 桥」单独列出，TB6612 类想法不会漏。）
  { re: /电机|马达|motor|舵机|步进|stepper|\bh\s*桥\b|h-bridge/i, need: '电机驱动', prefixes: [], why: '需 H 桥/驱动 IC + 续流二极管' },
  { re: /继电器|relay/i,                        need: '继电器', prefixes: ['K'],         why: '需继电器 + 驱动三极管 + 续流二极管' },
  { re: /蜂鸣|buzzer|喇叭|扬声器|音频/i,          need: '发声器件', prefixes: ['BZ', 'LS'],       why: '需蜂鸣器/功放 + 驱动管' },
  // ★ 2026-12-05 对抗性审查修正（假红，实测）：
  //   原正则 `/按键|按钮|button|开关|拨码/` 把「**开关电源**」里的「开关」也算成按键输入，
  //   于是「做一个 5V 转 3.3V 的开关电源模块」被要求装一颗轻触按键。
  //   这不是理论风险：开关电源是 switching regulator，与按键毫无关系。
  //   修法：`开关` 后紧跟 电源/管/稳压 时不算（`拨码开关` 仍算，因为 `拨码` 先命中）。
  { re: /按键|按钮|button|拨码|开关(?!电源|管|稳压)/i, need: '按键输入', prefixes: ['SW', 'S'], why: '需轻触按键 + 上拉/去抖电容' },
  { re: /存储卡|sd\s*卡|tf\s*卡|flash\s*卡/i,    need: '存储卡槽', prefixes: ['SD'],       why: '需 microSD 卡座 + 上拉电阻' },
  { re: /can\b|rs485|rs232|串口转|uart\s*转/i,    need: '工业总线收发', prefixes: [],   why: '需 CAN/RS485 收发器 + 终端电阻' },
  { re: /dc-?dc|升降压|boost|buck|电源模块/i,     need: 'DC-DC 变换', prefixes: [],     why: '需 DC-DC IC + 电感 + 反馈电阻' },
  { re: /eeprom|存储芯片|非易失/i,               need: 'EEPROM', prefixes: [],        why: '需 EEPROM 芯片（I2C/SPI）' },
  // ★ 2026-12-05 对抗性审查修正（假绿，实测）：「RTC **晶振**」里的 RTC 是定语，
  //   用户要的是那颗 32.768kHz 晶体（归「晶振」feature 管），不是 RTC 芯片。
  //   实测：想法「12MHz 主晶振 + 32.768kHz RTC 晶振 + 负载电容 + 排针」，
  //   板上只有 Y1/Y2 两颗晶体，却被判「RTC 已满足」—— 而那板没有 RTC 芯片，也没有备电。
  //   RTC 是**芯片功能**，位号前缀只能是 U；晶体由「晶振」那条负责。
  { re: /rtc(?!\s*晶振)|实时时钟|时钟芯片/i, need: 'RTC', prefixes: [], why: '需 RTC 芯片 + 32.768kHz 晶振 + 备电' },
  { re: /晶振|振荡器|crystal|时钟源/i,            need: '晶振', prefixes: ['Y', 'X'],           why: '需晶体 + 匹配电容' },
  // ---- 2026-12-06 新增三个 feature ----
  // IMU：位号是 U（芯片），不是传感器模组的 DS。
  { re: /mpu\s*6050|陀螺|加速度计|姿态|倾角|六轴|\bimu\b|跌倒|晃动|震动监测/i, need: '姿态传感', prefixes: ['U'], why: '需 IMU 芯片 + I2C 上拉 + 去耦' },
  // I2S 麦克风：位号 U（MEMS 麦是芯片级封装）。
  { re: /麦克风|话筒|mic(?:rophone)?|录音|拾音|mems/i, need: '音频输入', prefixes: ['U', 'MK'], why: '需 I2S MEMS 麦克风 + 时钟/数据线 + 去耦' },
  // I2S 功放：位号 U。注意与上面「发声器件」(BZ/LS，指蜂鸣器/喇叭本体) 区分 ——
  // 本条的判据是**功放芯片**在不在，不是喇叭在不在。
  { re: /功放|音箱|播放|speaker|amplifier|max98357|i2s\s*音频/i, need: '音频功放', prefixes: ['U'], why: '需 I2S D 类功放 + 输出接线端' },
];

// ---------------------------------------------------------------------------
// 词表：想法点名了「目录里根本没有、配方也不可能做」的器件/功能
// ---------------------------------------------------------------------------
// 与 FEATURES 的分工：FEATURES 管的是「本系统能做、只是这次没装」；
// 这里管的是「连器件都没有」—— 不拦就会被静默丢掉，做出一块完全不含该功能的板子，
// 而 audit-design.js 仍会 exit 0（它只审计"板上已有的是否自洽"，不知道用户想要什么）。
// 实测 2026-11-26 07:15：「热敏电阻温度采集板，用运放放大后经排针输出」编译成
// R1 1k / R2 5.1k / H1 8P —— 既没有热敏电阻也没有运放，却 exit 0、审计 0 问题。
// 用户要的是「从一个想法到一块 PCB」，不是「一块能通过的板子」。
const UNSUPPORTED = [
  { re: /热敏|ntc|thermistor/i,                          need: '热敏电阻/NTC' },
  { re: /运放|op-?amp|lm358|lm324|lm393|比较器|comparator/i, need: '运放/比较器' },
  { re: /热电偶|thermocouple/i,                          need: '热电偶' },
  { re: /光敏|光耦|光电耦合|optocoupler|photodiode|\bldr\b/i, need: '光敏电阻/光耦' },
  { re: /升压|step-?up/i,                                need: '升压变换' },
  // LDO/AMS1117 本身就是降压（线性），不该拒；只有开关型才需要目录里没有的器件。
  { re: /开关降压|\bbuck\b|开关电源|开关稳压|switching\s+(regulator|converter|step-?down)/i, need: '开关降压变换' },
  { re: /电感|inductor/i,                                need: '电感' },
  { re: /数码管|七段|seven-?seg/i,                        need: '数码管' },
  { re: /霍尔|磁场传感|\bhall\b/i,                        need: '霍尔传感器' },
  { re: /陀螺|加速度计|姿态传感|六轴|九轴|mpu-?6050|\bimu\b/i, need: 'IMU' },
  { re: /麦克风|\bmic\b|话筒/i,                          need: '麦克风' },
  { re: /场效应|\bmosfet\b|mos\s*管/i,                   need: 'MOSFET 开关管' },
];

// ---------------------------------------------------------------------------
// 否定剥离
// ---------------------------------------------------------------------------
// 「不要 X / 不用 X / 不需要 X / no X」是在**排除**该器件，不是在点名它。
// 实测：不区分否定会把「不要 LDO，也不要电感」这种正确需求拒掉（10 例假拒绝里 9 例是这条）。
// 做法：把「否定词 + 紧随的短语」整段挖掉，再拿剩下的文本去匹配功能词。
// 只挖紧邻短语（≤10 字 / ≤16 英文字符），不整句删除，避免一个「不」把整句需求抹掉。
const NEG_CN = /(不需要|不用|不要|无需|无须|不含|没有)\s*([^\s，,。；;、:：()（）]{1,10})/g;
const NEG_EN = /\b(?:no|not|without|free-of)\s+([A-Za-z0-9\-+.]{2,16})/gi;

// ---------------------------------------------------------------------------
// 负载语境剥离：「供 X 用 / 给 X 供电」里的 X 是**被供电的负载**，不是板上器件
// ---------------------------------------------------------------------------
// 实测假红（2026-12-05，`out/AIGLASS_HeadEnd_PWR_V0-20261129-184026`）：
//   想法 "… 3.3V 轨（**供 4 摄与 IR 照明**）；… 8P 排针引出 …"
//   → KEYWORDS 的 `/红外|ir/` 命中 "IR"，把 C2843303（红外收发射器）算成「点名器件」，
//     而那块板是**电源验证片**，IR 照明是靠排针供电的外部负载，板上本来就不该有红外管。
//   → 闸门报 FAIL，但板是对的。
//
// 只剥**括号里以供电动词开头**的整段 —— 这个形状几乎只用来描述「这条轨喂给谁」：
//   （供 4 摄与 IR 照明）  （给 ESP32 供电）  （为 LED 供电）
// 刻意不剥裸写的「供…用」：那会把 "供 ESP32 用的 3.3V" 里真正的 ESP32 需求也抹掉，
// 造成假绿 —— 假绿的代价比假红高，宁可少剥。
const LOAD_PAREN = /[（(]\s*(?:供|给|为|向)[^）)]{0,40}[）)]/g;

function stripNegated(idea) {
  return String(idea || '')
    .replace(LOAD_PAREN, ' ')
    .replace(NEG_CN, ' ')
    .replace(NEG_EN, ' ');
}

// ---------------------------------------------------------------------------
// 输出稳压轨审计
// ---------------------------------------------------------------------------
// 为什么需要这一条（实测 2026-11-29 16:5x）：
//   node scripts/idea2design.js "做一个相机电源子块，3 路 LDO 分别输出 2.8V、1.8V、1.2V" --dry
//   → **exit 0**，生成 designs AI_稳压板_*：U1=C6186(AMS1117-**3.3**)、网络只有 5V/GND/3V3。
//   用户要的三路 2.8/1.8/1.2 一个都没有，而整条流水线会照常跑下去并报"通过"。
//
// 根因：KEYWORDS 里 `/ldo|稳压|3\.3\s*v|3v3/i → C6186` 把「LDO」无条件映射成 3.3 V 那一颗，
// 于是「要 2.8 V」被静默降级成「要 3.3 V」。UNSUPPORTED 表里没有一条能表达
// 「某条电压轨目录里没有」——它是按**器件种类**列的，不是按**参数**列的。
//
// 刻意保守（宁可漏报也不误报）：这个仓库被假拒绝咬过 —— 代码里记着
// 「10 例假拒绝里 9 例是『不要 LDO』被当成要 LDO」。所以：
//   - 只认 1.0–48 V 的电压（低于 1 V 多半是逻辑电平/阈值，不是电源轨）；
//   - 出现在「输入/供电/VIN/USB/电池」上下文里的算**输入**，不要求板子造出来；
//   - 只有想法里带输出语义（输出/转/出/OUT/→）时才开始要求；
//   - 目录里任何器件的 name/role/tags 报了同一个电压就算能造（补料后自动放行，不必改代码）。

/** 目录里各器件声称能输出的电压集合（V）。从 name/role/tags 抽，不硬编码。 */
function catalogOutputRails(catalog) {
  const rails = new Set();
  for (const p of (catalog || loadCatalog()).parts || []) {
    const text = [p.name, p.role, ...(p.tags || [])].filter(Boolean).join(' ');
    // "3.3V" / "2.8 V" / "12V"
    for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*v(?![a-z])/gi)) {
      const v = Number(m[1]);
      if (v >= 1 && v <= 48) rails.add(v);
    }
    // "3v3" / "1v8" 这类简写（3v3 = 3.3 V）
    for (const m of text.matchAll(/\b(\d)v(\d)\b/gi)) {
      const v = Number(`${m[1]}.${m[2]}`);
      if (v >= 1 && v <= 48) rails.add(v);
    }
  }
  return rails;
}

/** 想法里的电压字面量，带上下文，用来区分「输入」与「要造出来」。 */
const VOLTAGE_RE = /(\d+(?:\.\d+)?)\s*v(?![a-z])/gi;
const VOLTAGE_SHORT_RE = /\b(\d)v(\d)\b/gi;
const INPUT_CONTEXT_RE = /(输入|供电|进|来源|from|vin|usb|电池|bat|接入|适配器)/i;
const OUTPUT_CONTEXT_RE = /(输出|out|转|→|->|\bto\b)/i;

function requestedOutputRails(idea) {
  const text = String(idea || '');
  // 先把显式的「不要求」挖掉，否则「不要 2.8V」会被读成要 2.8V
  const eff = stripNegated(text);
  const hasOutputIntent = OUTPUT_CONTEXT_RE.test(eff);
  if (!hasOutputIntent) return [];

  const req = [];
  const consider = (raw, index) => {
    const v = Number(raw);
    if (!(v >= 1 && v <= 48)) return;
    // 上下文：看这个数字前面 12 个字符
    const before = eff.slice(Math.max(0, index - 12), index);
    if (INPUT_CONTEXT_RE.test(before) && !OUTPUT_CONTEXT_RE.test(before)) return;
    req.push(v);
  };
  for (const m of eff.matchAll(VOLTAGE_RE)) consider(m[1], m.index ?? 0);
  for (const m of eff.matchAll(VOLTAGE_SHORT_RE)) consider(`${m[1]}.${m[2]}`, m.index ?? 0);
  return [...new Set(req)].sort((a, b) => a - b);
}

/** 返回想法要求、但目录造不出的电压轨。 */
function auditVoltageRails(idea, catalog) {
  const want = requestedOutputRails(idea);
  if (want.length === 0) return [];
  const can = catalogOutputRails(catalog);
  // 3.3 V 是输入/系统轨的常客（5V 进 3V3 出），目录里也有；只要目录能造就放行。
  return want
    .filter((v) => !can.has(v))
    .map((v) => ({ feature: `${v} V 稳压输出`, why: '目录里没有能出这个电压的稳压器件' }));
}

// ---------------------------------------------------------------------------
// 需求审计（三桶：满足 / 不满足 / 测不了）
// ---------------------------------------------------------------------------

/**
 * 判一个 part 是否自报了某个功能。
 * @param {object} p 目录条目
 * @param {RegExp} re
 */
function partServes(p, re) {
  return re.test([p.name, p.role, ...(p.tags || [])].filter(Boolean).join(' '));
}

/**
 * 从器件名里抽「型号 token」：字母数字混合、含至少一段数字。
 * `USBLC6-2SC6` -> [USBLC6, 2SC6] ；`TPNSQA6V8AW5T2G` -> 整串 + 各段
 * `10uF` -> []（纯数值+单位，不是型号）；`LED` -> []（无数字）
 */
function modelTokens(name) {
  const s = String(name || '').toUpperCase();
  if (!s) return [];
  const out = new Set();
  // 先按分隔符切，再保留含数字且含字母的片段
  for (const seg of s.split(/[^A-Z0-9]+/)) {
    if (seg.length >= 3 && /\d/.test(seg) && /[A-Z]/.test(seg)) out.add(seg);
  }
  // 整串（去掉分隔符）也算一个 token，便于匹配 "USBLC6-2SC6" 写成 "USBLC62SC6" 的情况
  const joined = s.replace(/[^A-Z0-9]/g, '');
  if (joined.length >= 4 && /\d/.test(joined) && /[A-Z]/.test(joined)) out.add(joined);
  return [...out];
}

function unsupportedUnserved(u, picked) {
  const parts = [...picked].map((l) => byLcscOf(l)).filter(Boolean);
  return !parts.some((p) => partServes(p, u.re));
}

let _byLcsc = null;
function byLcscOf(lcsc) {
  if (!_byLcsc) _byLcsc = new Map(loadCatalog().parts.map((p) => [p.lcsc, p]));
  return _byLcsc.get(lcsc);
}

/** 想法里"点名"到的器件（KEYWORDS 命中的料号集合）。 */
function matchedParts(idea) {
  return matchedPartsOpt(idea, {});
}

/**
 * 同 matchedParts，但可选先做负载语境剥离。
 *
 * **默认不剥**，是为了不改变编译行为：`compile()` 用 matchedParts 决定配方开关，
 * 剥掉「（供 X 用）」会改变既有想法的编译结果（例如 AIGLASS 那条）。
 * 编译期的取舍是「多装一颗无害、漏装有害」，所以宁可保守；
 * 交付期的取舍相反（假红会让人不信闸门），所以在 brief-check 里显式打开 stripLoad。
 *
 * @param {string} idea
 * @param {{stripLoad?: boolean}} opts
 */
function matchedPartsOpt(idea, opts = {}) {
  const text = opts.stripLoad ? stripNegated(idea) : String(idea || '');
  const s = new Set();
  for (const k of KEYWORDS) if (k.re.test(text)) s.add(k.lcsc);
  // 【别名归一】「22P 排针」同时命中 `/22\s*p/`(C20610231) 和 `/排针|引出/`(C9900192758)，
  // 两个都进结果；配方只装 22P，于是命令行层「点名却没装」那道闸把 C9900192758 报成漏装，
  // 任何写了"22P 排针"的想法都编不出来（实测 2026-11-26 04:05）。
  // 22P 排针本身就是排针，装 22P 已经满足"要排针"，所以从需求集里去掉泛称那条。
  // 归一必须放在这里而不是 compile() 里：那道闸自己又调了一遍 matchedParts，
  // 在 compile() 里归一管不到它（实测第一次改完 #10 的报错一字未变）。
  // 只对这一对归一，不推广：其它同义词对是两件不同器件，谁都不能顶替谁。
  if (s.has('C20610231')) s.delete('C9900192758');
  // 【纯电阻分压】想法明说"纯电阻/电阻分压/不要 LDO"时，把 C6186 从命中集里去掉。
  // 关键词 `转 3.3V` 同时映射到 LDO，于是"做一个纯电阻分压电路，5V 转 3.3V"
  // 会被要求装一颗 AMS1117 —— 与用户明确说的"纯电阻"相反，且命令行层那道闸
  // 会因 C6186 未装而拒绝**所有**这类想法（实测 #11，改前改后都拒绝）。
  // 归一只能放在这里：那道闸自己会重算一遍 matchedParts。
  if (/纯电阻|电阻分压|不用\s*ldo|不要\s*ldo/i.test(idea)) s.delete('C6186');
  return s;
}

/**
 * 从一段自然语言里抽「型号 token」（用户自己写的型号，如 USBLC6 / AMS1117 / TMC2209）。
 * 只认「字母开头 + 含数字」的串，避免把 LED / USB / 3.3V 这种通用词当型号。
 */
function ideaModelTokens(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/[A-Za-z]{2,}\d{1,5}[A-Za-z0-9]*(?:-[A-Za-z0-9]+)*/g)) {
    const t = m[0].toUpperCase().replace(/-+$/, '');
    if (t.length >= 4) out.add(t);
  }
  return out;
}

/**
 * 功能覆盖审计：想法里每个功能词，板上是否真有器件认领。
 *
 * 三桶而不是两桶：
 * - `missing`   —— 板上所有器件都在目录内，且没有一个自报该功能 ⇒ **确实没做到**
 * - `unmeasurable` —— 板上存在目录外器件（目录里查不到 lcsc），无法排除它提供了该功能
 *                     ⇒ **测不了**，不许算通过也不许算失败
 *
 * @param {string} idea
 * @param {string[]} picked lcsc 列表
 * @returns {{missing: object[], unmeasurable: object[]}}
 */
function auditCoverageBuckets(idea, picked) {
  const eff = stripNegated(idea);
  const known = [];
  const unknown = [];
  for (const l of picked) {
    const p = byLcscOf(l);
    (p ? known : unknown).push(p || l);
  }
  const missing = [];
  const unmeasurable = [];
  for (const f of FEATURES) {
    if (!f.re.test(eff)) continue;
    if (known.some((p) => partServes(p, f.re))) continue;
    if (unknown.length > 0) unmeasurable.push({ feature: f.need, why: f.why, unknownParts: unknown.length });
    else missing.push({ feature: f.need, why: f.why });
  }
  return { missing, unmeasurable };
}

/** 兼容旧调用：只要 missing 的那一桶。 */
function auditCoverage(idea, picked) {
  return auditCoverageBuckets(idea, picked).missing;
}

/** 不支持项审计（含电压轨参数的维度）。 */
function auditUnsupported(idea, picked, catalog) {
  const out = [];
  const eff = stripNegated(idea);
  for (const u of UNSUPPORTED) {
    if (!u.re.test(eff)) continue;
    if (!unsupportedUnserved(u, picked)) continue;
    out.push({ feature: u.need });
  }
  // 电压轨是**参数**维度的缺口，和上面按器件种类列的 UNSUPPORTED 互补
  for (const m of auditVoltageRails(eff, catalog)) {
    if (!out.some((x) => x.feature === m.feature)) out.push({ feature: m.feature, why: m.why });
  }
  return out;
}

/**
 * brief 清单：把「想法里说过什么」固化成可复核的条目。
 *
 * 这是交付期唯一能回答「这块板是不是用户要的那块」的凭据。
 * 每条都带 `onBoard`，由**交付产物**算出来，不是由编译期自述。
 *
 * @param {string} idea
 * @param {object} opts
 * @param {Set<string>|string[]} opts.placedLcsc   板上实际装了的料号
 * @param {(lcsc:string)=>string|null} [opts.designatorOf] 料号 -> 位号（用于报告可读）
 * @param {string[]} [opts.placedValues] 板上各器件的 value/name 文本，用于「点名型号在板上」判据
 * @returns {Array<{kind:string,label:string,why?:string,onBoard:boolean,evidence:string[]}>}
 */
function buildBriefChecklist(idea, opts = {}) {
  const placed = new Set(opts.placedLcsc || []);
  const desig = opts.designatorOf || (() => null);
  const placedValues = (opts.placedValues || []).filter(Boolean).map((s) => String(s).toUpperCase());
  const eff = stripNegated(idea);
  const items = [];

  // 概念词映射出来的器件（KEYWORDS 里带 soft:true 的）—— 它们的缺失只报警告
  const softLcsc = new Set(KEYWORDS.filter((k) => k.soft).map((k) => k.lcsc));

  // 1) 功能条目
  for (const f of FEATURES) {
    if (!f.re.test(eff)) continue;
    const evidence = [];
    let onBoard = false;
    for (const lcsc of placed) {
      const p = byLcscOf(lcsc);
      if (p && partServes(p, f.re)) {
        onBoard = true;
        evidence.push(desig(lcsc) || lcsc);
      }
    }
    items.push({ kind: 'feature', label: f.need, why: f.why, onBoard, evidence });
  }

  // 2) 点名器件的条目（含别名归一的等价类）
  const HEADER_EQUIV = new Set(['C9900192758', 'C20610231', 'C5156617', 'C5116481']);
  const hasHeader = [...placed].some((x) => HEADER_EQUIV.has(x));

  // 「用户点名了一个**目录里没有**的型号，而板上正是它」。
  // 实测（`out/USBC_Power_ESD-20261126-090912`）：想法写「USBLC6 ESD 阵列保护 D+/D-」，
  // 板上 U1 就是 `USBLC6-2SC6`（C7519）—— 需求被满足了，而且比我们目录里的通用 TVS 更对。
  // 但 C7519 不在 designs/_catalog.json 里，所以按料号比对必然判失败。
  // 这里换成人会问的问题：**用户自己写的型号，板上有没有？**
  //
  // ★ 2026-12-05 对抗性审查修正（假绿，实测）：第一版把 namedHits 当成**全局豁免**——
  //   只要想法里点名的任一型号在板上出现，**所有** part 条目都判 onBoard。
  //   实测：想法「用 USBLC6 做 ESD 保护，用 TPS54360 做降压」，板上只有 USBLC6，
  //   结果「电阻 5.1k」「TVS 二极管 5V」「降压稳压器」**三条全部被 USBLC6 作保放行**。
  //   这是整条闸门最危险的一种错：它让「缺件」看起来像「齐了」。
  //
  //   修法：把「用户点名的型号」做成**它自己的条目**，一个型号一条，各判各的。
  //   它不再为任何别的条目作保，也不再需要「全局豁免」这种构造。
  const catalogTokens = new Set();
  for (const p of loadCatalog().parts) for (const t of modelTokens(p.name)) catalogTokens.add(t);
  const boardText = placedValues.join(' ');

  for (const lcsc of matchedPartsOpt(idea, { stripLoad: true })) {
    const p = byLcscOf(lcsc);
    const okDirect = placed.has(lcsc);
    const okAlias = HEADER_EQUIV.has(lcsc) && hasHeader;
    items.push({
      kind: 'part',
      label: (p ? p.role || p.name : '未知器件') + ' (' + lcsc + ')',
      onBoard: okDirect || okAlias,
      evidence: okDirect ? [desig(lcsc) || lcsc] : (okAlias ? ['同族排针'] : []),
      aliasMatched: !okDirect && okAlias,
      // 概念词推出的器件需求（如「ESD 保护」→ 我们目录里的 TVS）是**我们的猜测**，
      // 不是用户的明确要求：用户完全可以用更对的器件（USBLC6）满足同一件事。
      // 所以这类条目的缺失只报警告，不判失败。判定依据是 softKeywords。
      soft: softLcsc.has(lcsc),
    });
  }

  // 2b) 用户点名的**型号**逐条核对（含目录外型号，如 USBLC6 / TPS54360）
  //     只认「目录里没有同名器件」的 token —— 目录内型号已由上面的 part 条目负责，
  //     否则 AMS1117 会既产生 part 条目又产生 named-model 条目，重复计数。
  for (const t of ideaModelTokens(eff)) {
    if (catalogTokens.has(t)) continue;
    const hit = boardText.includes(t);
    items.push({
      kind: 'named-model',
      label: t,
      why: '想法里明确写了这个型号',
      onBoard: hit,
      evidence: hit ? ['板上器件型号含 ' + t] : [],
    });
  }

  // 3) 电压轨条目
  const can = catalogOutputRails();
  for (const v of requestedOutputRails(eff)) {
    items.push({
      kind: 'rail',
      label: `${v} V 输出`,
      why: '想法要求造出这条轨',
      onBoard: can.has(v),
      evidence: can.has(v) ? ['目录内稳压器件可造'] : [],
    });
  }
  return items;
}

module.exports = {
  ROOT,
  loadCatalog,
  KEYWORDS,
  FEATURES,
  UNSUPPORTED,
  NEG_CN,
  NEG_EN,
  LOAD_PAREN,
  stripNegated,
  catalogOutputRails,
  requestedOutputRails,
  auditVoltageRails,
  partServes,
  modelTokens,
  matchedPartsOpt,
  ideaModelTokens,
  unsupportedUnserved,
  matchedParts,
  auditCoverageBuckets,
  auditCoverage,
  auditUnsupported,
  buildBriefChecklist,
};
