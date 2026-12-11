// 侦察 2：7 个 GKO 与 _run.json 声明不一致的目录，看板框层里到底有什么。
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const { readZip, parseGerber } = createRequire(import.meta.url)(join(ROOT, 'scripts', 'fabcheck.js'))

const DIRS = [
  'AIGLASS_HeadEnd_PWR_V0-20261129-184026',
  'AI_ESP32_C3_最小系统_13pc12u-20261207-231232',
  'AI_OLED_底板_5p5g6m-20261126-071309',
  'AI_纯分立_17py4dl-20261126-064538',
  'ESP32S3_Wireless_Mic-20261126-134738',
  'ESP32S3_Wireless_Mic_V2-20261126-152721',
]

for (const n of DIRS) {
  const d = join(ROOT, 'out', n)
  const run = JSON.parse(readFileSync(join(d, '_run.json'), 'utf8'))
  const z = readZip(readFileSync(join(d, 'Gerber.zip')))
  const gkoName = [...z.keys()].find((x) => /\.GKO$/i.test(x))
  const text = z.get(gkoName).toString('utf8')
  const g = parseGerber(text)
  const xs = g.coords.map((c) => c.x), ys = g.coords.map((c) => c.y)
  // 画两个「最主要」的簇：先按坐标分位数看密度
  const sortedX = [...xs].sort((a, b) => a - b), sortedY = [...ys].sort((a, b) => a - b)
  const q = (arr, f) => arr[Math.min(arr.length - 1, Math.floor(arr.length * f))]
  console.log('===', n)
  console.log('  declared mil:', run.boardWidthMil, 'x', run.boardHeightMil, '=', (run.boardWidthMil * 0.0254).toFixed(2), 'x', (run.boardHeightMil * 0.0254).toFixed(2), 'mm')
  console.log('  GKO coords:', g.coords.length, ' d01:', g.d01, ' regions:', g.regions, ' fs:', g.fsDecimals ?? g.dec, ' inch:', g.inch)
  console.log('  bbox mm:', (Math.max(...xs) - Math.min(...xs)).toFixed(2), 'x', (Math.max(...ys) - Math.min(...ys)).toFixed(2))
  console.log('  x p1/p50/p99:', q(sortedX, 0.01).toFixed(1), q(sortedX, 0.5).toFixed(1), q(sortedX, 0.99).toFixed(1), ' y:', q(sortedY, 0.01).toFixed(1), q(sortedY, 0.5).toFixed(1), q(sortedY, 0.99).toFixed(1))
  // 看 X 方向的空洞（可能是两块板拼在一起）
  const gaps = []
  for (let i = 1; i < sortedX.length; i++) if (sortedX[i] - sortedX[i - 1] > 5) gaps.push([sortedX[i - 1].toFixed(1), sortedX[i].toFixed(1)])
  console.log('  X 方向 >5mm 的空洞:', gaps.slice(0, 6))
  console.log('  head:', text.slice(0, 160).replace(/\n/g, ' | '))
}
