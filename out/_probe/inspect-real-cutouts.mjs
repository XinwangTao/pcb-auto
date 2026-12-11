// 我造的 goodCut 样本为什么 exit 1？看闸门报什么。
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// 直接复用自测里的 PLAN / goodParts 不现实，改为读一份真实产物当模板：
// 把真实 proof.json 的 cutouts 取出来，看它的完整字段。
const REAL = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126/enclosure/proof.json';
const j = JSON.parse(readFileSync(REAL, 'utf8'));
console.log('真实 proof.json 的 cutouts:');
console.log(JSON.stringify(j.cutouts, null, 1));

console.log('\n真实 plan 的键:', Object.keys(j.plan).join(', '));
console.log('boardMm:', JSON.stringify(j.plan.boardMm));
console.log('outerMm:', JSON.stringify(j.plan.outerMm));

// 用真实 plan + 真实 cutouts 造一个最小产物，确认跑得绿
const parts = j.formaProof.parts;
console.log('\nformaProof.parts 键:', Object.keys(parts).join(', '));
console.log('text 前 200 字:', String(j.formaProof.text || '').slice(0, 200));
