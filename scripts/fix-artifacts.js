// 产物格式规范化：只由流水线自带的 EDA 导出决定不了格式，但导出后可以修。
// 动机（实测 out\USBC_Power_ESD-*）：
//   1. TestPoints.csv 其实是 **xlsx**（文件头 80 4B 03 04 = ZIP）。名字写 .csv 是骗人的，
//      任何 CSV 解析器都会崩，打样厂上传也会失败。
//   2. PnP.csv 是 UTF-16LE + 制表符 + 全字段加引号 + 坐标带 "mm" 后缀，
//      贴片机的解析器读不了 "21.935mm" 这种值。
// 这两项直接决定"能不能拿去下单"，所以必须修。转换保持幂等，重复跑无副作用。
//
// 用法：node scripts\fix-artifacts.js <产物目录>
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const dir = process.argv[2];
if (!dir) { console.error('用法: node fix-artifacts.js <产物目录>'); process.exit(2); }
if (!fs.existsSync(dir)) { console.error('目录不存在: ' + dir); process.exit(2); }

const acts = [];
const problems = [];

// ---------- 1. TestPoints.csv 实为 xlsx ----------
{
  const p = path.join(dir, 'TestPoints.csv');
  if (fs.existsSync(p)) {
    const b = fs.readFileSync(p);
    const isZip = b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
    if (isZip) {
      const dst = path.join(dir, 'TestPoints.xlsx');
      fs.renameSync(p, dst);
      acts.push(`TestPoints.csv 实为 xlsx，改名 -> TestPoints.xlsx (${b.length}B)`);
    } else {
      acts.push('TestPoints.csv 是真文本，保持原名');
    }
  }
}

// ---------- 2. PnP.csv 规范化 ----------
{
  const p = path.join(dir, 'PnP.csv');
  if (fs.existsSync(p)) {
    const buf = fs.readFileSync(p);
    const utf16 = buf.length > 1 && buf[0] === 0xff && buf[1] === 0xfe;
    let txt = (utf16 ? buf.toString('utf16le') : buf.toString('utf8')).replace(/^\uFEFF/, '');
    const lines = txt.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) {
      problems.push('PnP.csv 为空');
    } else {
      const sep = lines[0].includes('\t') ? '\t' : ',';
      let stripped = 0;
      const out = lines.map((l) => {
        const cells = l.split(sep);
        // 单元格内容里没有逗号时不需要引号；有逗号的保留引号。
        // 同时去掉数值后的 mm/mil 单位，让贴片机能直接读数字。
        const fixed = cells.map((c) => {
          let s = c;
          const m = /^"(-?[\d.]+)(mm|mil)"$/i.exec(s);
          if (m) { stripped++; return m[1]; }
          if (s.includes(',')) return s.startsWith('"') ? s : `"${s}"`;
          return s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s;
        });
        return fixed.join(',');
      });
      const body = out.join('\r\n') + '\r\n';
      const changed = utf16 || sep !== ',' || stripped > 0;
      if (changed) {
        fs.writeFileSync(p, '\uFEFF' + body, 'utf8');
        acts.push(`PnP.csv 规范化为 UTF-8/逗号/去单位：编码${utf16 ? 'UTF-16LE->UTF-8' : '已是UTF-8'}`
          + `, 分隔符${sep === '\t' ? 'TAB->逗号' : '逗号'}, 去单位 ${stripped} 处`);
      } else {
        acts.push('PnP.csv 已是规范格式');
      }
      // 自检：转换后必须能按逗号切出与表头等长的列
      const chk = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
      const hc = chk[0].split(',').length;
      const bad = chk.slice(1).filter((l) => l.split(',').length !== hc);
      if (bad.length) problems.push(`PnP 转换后 ${bad.length} 行列数与表头(${hc})不符`);
      if (/mm"/i.test(chk.slice(1).join('\n'))) problems.push('PnP 仍残留带单位的值');
    }
  }
}

// ---------- 3. Schematic.zip -> Schematic.pdf ----------
// 为什么需要这一步（对标 heypcb.ai 的交付物清单，2026-12-05）：
//   此前产物里**没有任何原理图**，Board.pdf 是 PCB 图（7 页）。
//   一块板只有铜皮图，人工复核无从下手 —— 看不出电路对不对。
//
// 为什么必须在这里解包而不是在 EDA 侧：
//   pipeline3.js 跑在 EDA 的渲染进程里，没有 zlib，手写 zip 解析得不偿失；
//   这里跑在 Node，`fs` + 手写的最小 zip 读取就够（零依赖，符合本仓库风格）。
//
// 实测（2026-12-05T23:14，EDA 4.1.111）：
//   eda.sch_ManufactureData.getExportDocumentFile(...,'PDF',...,'All Schematic',...)
//   返回 ZIP（PK\x03\x04），内含 SCH_Schematic1_<date>.pdf（164 KB / 267 KB 两次）。
//   即：**API 名字叫 PDF，返回的是装了 PDF 的 zip** —— 不查文件头就会以为拿到了 PDF。
//
// 【为什么这一节的异常不进 problems】
//   本文件 exit≠0 会让 run-all.ps1 把 `$fmtBad` 置真，于是**整块板判失败**。
//   而原理图与 STEP 是复核/下游工序用的，缺了板仍能下单（pipeline3 那边
//   `addExports` 也**故意不进 computeOK**）。两边口径必须一致，否则会出现
//   「板子能下单，但因为 3D 模型没拉到被判死」—— 那正是把功能做成了负担。
//   所以：异常一律记进 `degraded`（新的一档），打印出来、写进 JSON，
//   但**不影响退出码**。不沉默，也不越权。
const degraded = [];
{
  const zipPath = path.join(dir, 'Schematic.zip');
  const pdfPath = path.join(dir, 'Schematic.pdf');
  if (fs.existsSync(zipPath)) {
    const b = fs.readFileSync(zipPath);
    const isZip = b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
    if (!isZip) {
      // 已经是裸 PDF（EDA 将来可能改回直出）—— 那就直接用
      if (b.slice(0, 5).toString('latin1') === '%PDF-') {
        fs.writeFileSync(pdfPath, b);
        fs.rmSync(zipPath);
        acts.push(`Schematic.zip 实为裸 PDF，改名 -> Schematic.pdf (${b.length}B)`);
      } else {
        degraded.push(`Schematic.zip 既不是 zip 也不是 PDF（头 ${b.slice(0, 4).toString('hex')}），原样保留`);
      }
    } else {
      let pdfBuf = null;
      let innerName = null;
      let innerMethod = null;
      try {
        // 1) 从尾部找 End of Central Directory（EOCD, sig 0x06054b50）
        let eocd = -1;
        for (let i = b.length - 22; i >= Math.max(0, b.length - 65558); i--) {
          if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) { eocd = i; break; }
        }
        if (eocd < 0) throw new Error('找不到 EOCD');
        const cdCount = b.readUInt16LE(eocd + 10);
        let off = b.readUInt32LE(eocd + 16);
        // 2) 遍历中央目录
        for (let k = 0; k < cdCount; k++) {
          if (b.readUInt32LE(off) !== 0x02014b50) throw new Error('中央目录签名不符 @' + off);
          const method = b.readUInt16LE(off + 10);
          const compSize = b.readUInt32LE(off + 20);
          const nameLen = b.readUInt16LE(off + 28);
          const extraLen = b.readUInt16LE(off + 30);
          const cmtLen = b.readUInt16LE(off + 32);
          const localOff = b.readUInt32LE(off + 42);
          const name = b.slice(off + 46, off + 46 + nameLen).toString('utf8');
          off += 46 + nameLen + extraLen + cmtLen;
          if (!/\.pdf$/i.test(name)) continue;
          // 3) 读本地头，跳过它自己的 name/extra，取数据
          if (b.readUInt32LE(localOff) !== 0x04034b50) throw new Error('本地头签名不符');
          const lNameLen = b.readUInt16LE(localOff + 26);
          const lExtraLen = b.readUInt16LE(localOff + 28);
          const dataStart = localOff + 30 + lNameLen + lExtraLen;
          const raw = b.slice(dataStart, dataStart + compSize);
          pdfBuf = method === 0 ? raw : zlib.inflateRawSync(raw);
          innerName = name;
          innerMethod = method;
          break;
        }
      } catch (e) {
        degraded.push(`Schematic.zip 解包失败: ${e.message}`);
      }
      if (pdfBuf) {
        if (pdfBuf.slice(0, 5).toString('latin1') !== '%PDF-') {
          degraded.push(`Schematic.zip 里的 ${innerName} 解开后不是 PDF（头 ${pdfBuf.slice(0, 4).toString('hex')}）`);
        } else if (pdfBuf.length < 10240) {
          degraded.push(`Schematic.pdf 只有 ${pdfBuf.length}B，疑似空页（阈值 10240B）`);
        } else {
          fs.writeFileSync(pdfPath, pdfBuf);
          fs.rmSync(zipPath);
          acts.push(`Schematic.zip 解出 ${innerName} -> Schematic.pdf (${pdfBuf.length}B, method=${innerMethod})`);
          // 原始文件留一份，便于对照与复算（不覆盖，只加 .raw）
          try { fs.writeFileSync(pdfPath.replace(/\.pdf$/i, '.raw.pdf'), pdfBuf); } catch (e) { /* 留档失败不影响交付 */ }
        }
      }
    }
  }
}

// ---------- 3b. 把 0 宽「发丝线」加粗 ----------
// 【为什么必须做，2026-12-06 用户实测反馈】
//   用户原话：「画的原理图的各种线、红线、各种都太小了，完全看不清楚」。
//   量了才知道根因：EDA 导出的符号图形（引脚框、器件轮廓）用的是 PDF 的 **0 宽描边**。
//   PDF 规范里 `0 w` = 「当前设备能画出的最细线」，**它不随缩放变粗** ——
//   屏幕上永远是 1 像素。所以「放大看」对这类线完全无效，用户怎么放大都救不回来。
//   实测（d14b/A2，scripts/_sch-weight-audit.py）：
//       0.00 pt  1107 条 (72%)  ← 符号图形，细到看不见
//       0.72 pt   410 条 (27%)  ← 导线
//       2.16 pt    13 条 (0.9%) ← 功能块框
//
// 【为什么在 PDF 层改，而不是让 EDA 画粗】
//   查遍 SCH_PrimitiveWire / SCH_PrimitivePin / SCH_PrimitiveComponent，
//   API **没有暴露线宽参数** —— 线宽由器件符号库自带，改不了。
//   而 PDF 内容流里的 `w` 操作数是唯一可改的地方，且改它**不动文字、不动坐标、不动颜色**：
//   已验证字符数 3099→3099、字号分布逐档相同、页面尺寸不变。
//
// 【契约】这一步不进 problems（同 Schematic 本身）：原理图是复核用，缺了板仍可下单。
//   失败只记 degraded，不影响退出码。原始 PDF 保留为 Schematic.raw.pdf，可回退。
{
  const boldPath = path.join(dir, 'Schematic.pdf');
  const rawPath = path.join(dir, 'Schematic.raw.pdf');
  // 【必须先把原始档存成 .raw.pdf，再拿它当输入】
  // 2026-12-06 踩过：没有 raw 时 srcPath 会等于 boldPath，等于「读 Schematic.pdf 再写回
  // Schematic.pdf」——PyMuPDF 不允许保存到已打开的文件，于是每次加粗都失败，
  // 而报错是最后那个候选解释器的 traceback（真正原因是同路径读写）。
  let srcPath = null;
  if (fs.existsSync(rawPath)) {
    srcPath = rawPath;
  } else if (fs.existsSync(boldPath)) {
    try {
      fs.copyFileSync(boldPath, rawPath);
      srcPath = rawPath;
    } catch (e) {
      degraded.push(`Schematic.raw.pdf 归档失败（${String(e && e.message).slice(0, 80)}），跳过加粗`);
    }
  }
  if (srcPath) {
    // 【解释器要按优先级找，不能只靠 PATH】本机 `python` / `python3` 都不在 PATH 上。
    // 【路径必须用 path.join 拼，不要写 'C:\\Users\\...' 字面量】
    // 2026-12-06 踩过：spawnSync 直接传带反斜杠的字面量路径时，
    // 解释器报 Traceback 但错误被截断，最后只看到「找不到解释器」——
    // 真实原因是路径里的反斜杠在 JS 字符串里被吃掉了一层。
    // 用 path.join(...) 让 path 模块负责分隔符，再 path.normalize 一次，才可靠。
    const pyCands = [];
    if (process.env.PCB_PYTHON) pyCands.push(process.env.PCB_PYTHON);
    pyCands.push(path.join('C:', 'Users', 'UserX', '.dsh', 'dsh-runtimes',
      'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'));
    pyCands.push(path.join('F:', 'ANACONDA', '1', 'python.exe'));
    pyCands.push('python', 'python3');
    const script = path.join(__dirname, '_pdf-bolden.py');
    let done = false, usedPy = null, lastErr = null;
    if (fs.existsSync(script)) {
      for (const exe of pyCands) {
        try {
          const r = require('child_process').spawnSync(exe,
            [script, srcPath, boldPath, '--hairline', '0.60', '--wire', '0.85'],
            { encoding: 'utf8', timeout: 120000 });
          if (r.status === 0) { done = true; usedPy = exe; break; }
          lastErr = (r.stderr || (r.error && r.error.message) || '').toString().slice(0, 200)
            || ('exit ' + r.status);
        } catch (e) { lastErr = String(e && e.message).slice(0, 200); }
      }
    }
    if (done) {
      acts.push(`Schematic.pdf 发丝线已加粗（0 宽 -> 0.60pt，导线 -> 0.85pt；文字与坐标未改）`);
    } else {
      degraded.push(`Schematic.pdf 发丝线加粗未执行 —— 细线仍为 0 宽，看不清。最后一次错误：${lastErr || 'n/a'}`);
    }
  }
}

// ---------- 4. Board.step 空壳处理 ----------
// 实测（2026-12-05T23:14，HALF_OFFLINE）：get3DFile 返回 **1633 字节**，
// 是合法 STEP（ISO-10303-21 / Open CASCADE 头）但**零几何**。
// 同机历史成功产物是 13.6 MB / 23.6 MB 的裸 STEP。
//
// pipeline3 已按 <20 KB 过滤且不落盘；这里是第二道防线。**直接删掉**，因为
// 交付一个 1.6 KB 的空壳比不交付更坏：它看起来像个 3D 模型，下游会当真去用。
const STEP_MIN_BYTES = 20000;
{
  const p = path.join(dir, 'Board.step');
  if (fs.existsSync(p)) {
    const b = fs.readFileSync(p);
    if (!b.slice(0, 3).toString('latin1').startsWith('ISO')) {
      degraded.push(`Board.step 头不是 ISO-10303-21（${b.slice(0, 4).toString('hex')}），已删除`);
      fs.rmSync(p);
    } else if (b.length < STEP_MIN_BYTES) {
      degraded.push(`Board.step 只有 ${b.length}B（阈值 ${STEP_MIN_BYTES}B），是空壳不是模型，已删除`);
      fs.rmSync(p);
    } else {
      acts.push(`Board.step 正常 (${(b.length / 1048576).toFixed(1)} MB)`);
    }
  }
}

// ---------- 5. 交付清单的自洽性 ----------
{
  const need = ['Gerber.zip', 'BOM.xlsx', 'PnP.csv', 'Netlist.json', 'Board.pdf'];
  const miss = need.filter((n) => !fs.existsSync(path.join(dir, n)));
  if (miss.length) problems.push('缺产物: ' + miss.join(', '));
  const pdf = path.join(dir, 'Board.pdf');
  if (fs.existsSync(pdf)) {
    const b = fs.readFileSync(pdf);
    if (b.slice(0, 5).toString('latin1') !== '%PDF-') problems.push('Board.pdf 头不是 %PDF');
  }
}

for (const a of acts) console.log('  [修正] ' + a);
for (const d of degraded) console.log('  [降级] ' + d);
for (const p of problems) console.log('  [问题] ' + p);
console.log(JSON.stringify({ ok: problems.length === 0, dir: path.basename(dir), acts, degraded, problems }));
process.exit(problems.length ? 1 : 0);
