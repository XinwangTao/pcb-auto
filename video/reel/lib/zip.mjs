/**
 * 最小 ZIP 读取器：只为从 `Gerber.zip` 里取文件，不落地、不解压到磁盘。
 *
 * 为什么不用第三方包：`video/` 的依赖树是 Remotion 的，往里面加 zip 库会把渲染依赖
 * 和提取依赖绑在一起；而 Gerber.zip 只可能是 deflate 或 store（嘉立创导出），
 * 一个 60 行的中央目录读取器就够了。遇到 ZIP64 / 加密，直接抛 —— 不静默返回空表。
 *
 * @module pcb-auto/video/reel/lib/zip
 */
import { inflateRawSync } from 'node:zlib'

const EOCD = 0x06054b50
const CEN = 0x02014b50
const LOC = 0x04034b50

/**
 * @param {Buffer} buf
 * @returns {Map<string, () => Buffer>} 文件名 → 惰性解压函数
 */
export function openZip(buf) {
  // 从尾部找 EOCD（注释最长 65535）
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('zip: 找不到 EOCD，不是合法 zip')
  const count = buf.readUInt16LE(eocd + 10)
  let off = buf.readUInt32LE(eocd + 16)
  if (off === 0xffffffff) throw new Error('zip: ZIP64 不支持')

  const entries = new Map()
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== CEN) throw new Error('zip: 中央目录损坏')
    const method = buf.readUInt16LE(off + 10)
    const compSize = buf.readUInt32LE(off + 20)
    const nameLen = buf.readUInt16LE(off + 28)
    const extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32)
    const localOff = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen)
    off += 46 + nameLen + extraLen + commentLen

    entries.set(name, () => {
      if (buf.readUInt32LE(localOff) !== LOC) throw new Error(`zip: 本地头损坏 ${name}`)
      const lNameLen = buf.readUInt16LE(localOff + 26)
      const lExtraLen = buf.readUInt16LE(localOff + 28)
      const start = localOff + 30 + lNameLen + lExtraLen
      const data = buf.subarray(start, start + compSize)
      if (method === 0) return Buffer.from(data)
      if (method === 8) return inflateRawSync(data)
      throw new Error(`zip: 压缩方法 ${method} 不支持（${name}）`)
    })
  }
  return entries
}
