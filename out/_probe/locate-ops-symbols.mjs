// 定位 core/ops.mjs 里各语义目标的当前行号，供 docs/ARCHITECTURE.md 重锚。
import { readFileSync } from 'node:fs';

const lines = readFileSync('core/ops.mjs', 'utf8').split(/\r?\n/);
const norm = lines.map((s) => s.replace(/\s+/g, ' ').trim());

// 每个目标：给一个「必须唯一命中」的探针
const TARGETS = [
  ['OPS 表', 'export const OPS = {'],
  ['ideaToDesign', 'export async function ideaToDesign('],
  ['build', 'export async function build('],
  ['buildBoard', 'export async function buildBoard('],
  ['fabcheck', 'export async function fabcheck('],
  ['census', 'export async function census('],
  ['verify', 'export async function verify('],
  ['doctor', 'export async function doctor('],
  ['orderable', 'orderable: r.code === 0'],
  ['PCB_AUTO_ROOT', "process.env.PCB_AUTO_ROOT"],
  ['nodeBin', 'export const nodeBin'],
  ['pwshBin', 'function pwshBin('],
  ['pythonBin', 'function pythonBin('],
  ['buildLimiter', 'buildLimiter.acquire'],
];

for (const [name, probe] of TARGETS) {
  const hits = [];
  for (let i = 0; i < norm.length; i++) if (norm[i].includes(probe)) hits.push(i + 1);
  const mark = hits.length === 1 ? '✓' : (hits.length ? '⚠ 多处' : '✗ 找不到');
  console.log(`  ${mark}  ${name.padEnd(14)} ${String(hits[0] || '-').padStart(5)}   "${probe}"${hits.length > 1 ? `  hits=${hits.join(',')}` : ''}`);
}
