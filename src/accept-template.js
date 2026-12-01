#!/usr/bin/env node
/**
 * out/latest/accept.js —— 目标文档「最终验证」的可直接执行版
 *
 * 由 run-all.ps1 每次成功构建时从本模板生成（见仓库根的 src/accept-template.js）。
 *
 * 为什么需要它
 * ------------
 * 目标文档写的是：
 *
 *   node -e "
 *   const r=require('./out/latest/layout-report.json');
 *   const checks={ R1: ..., R5: r.netMismatches === 0, ... };
 *   Object.entries(checks).forEach(([k,v])=>{ if(!v) throw new Error(k+' FAIL'); });
 *   console.log('ALL CHECKS PASS');
 *   "
 *
 * 这一段有**一处笔误**：R5 那一行同一张表里「测量方法」列写的是
 * `netMismatches.length === 0`（按数组），而脚本里写成 `r.netMismatches === 0`
 * （按数字）。`[] === 0` 恒为 false，所以照抄必报 `R5 FAIL` —— 与板子好坏无关。
 *
 * 本文件按**判据定义**（数组 .length）实现，并同时读 `netMismatchCount`
 * 作为佐证；两者不一致就报错（防止报告字段再次漂移）。
 *
 * 退出码：0 全部通过 / 1 有检查未过 / 2 读不到报告
 */
'use strict';

const path = require('path');
const fs = require('fs');

const rp = process.argv[2] || path.join(__dirname, 'layout-report.json');
let r;
try {
  r = JSON.parse(fs.readFileSync(rp, 'utf8'));
} catch (e) {
  console.error(`读不到 ${rp}: ${e && e.message}`);
  process.exit(2);
}
// 形状自检：曾出现过 toBlob 把 Uint8Array 序列化成 {"0":123,...} 的情况
if (!r || typeof r !== 'object' || Array.isArray(r) || !('wires' in r)) {
  console.error(`报告形状不对（keys: ${Object.keys(r || {}).slice(0, 8).join(',')}）`);
  process.exit(2);
}

const R5ok = Array.isArray(r.netMismatches)
  ? r.netMismatches.length === 0
  : r.netMismatchCount === 0;
// 两种形状都给了就应该一致；不一致说明报告本身有问题
const R5consistent = !(Array.isArray(r.netMismatches) && typeof r.netMismatchCount === 'number')
  || r.netMismatches.length === r.netMismatchCount;

const checks = {
  R1: r.wires / (r.wires + r.netflags) >= 0.60,
  R2: r.powerSymbols >= 4,
  R5: R5ok && R5consistent,
  R6: Number(r.pinSnapErrors) === 0,
  R11: Number(r.overlapCount) === 0,
};

console.log(`  报告 ${rp}`);
console.log(`  图幅 ${r.page} / ${r.components} 器件 / ${r.generatedAt}`);
console.log(`  R1 = ${r.wires}/(${r.wires}+${r.netflags}) = ${(r.wires / (r.wires + r.netflags)).toFixed(4)}`);

let bad = 0;
for (const [k, v] of Object.entries(checks)) {
  if (!v) { bad++; console.error(`  ${k} FAIL`); }
}
if (!R5consistent) {
  console.error(`  R5 形状不一致：netMismatches.length=${r.netMismatches.length} netMismatchCount=${r.netMismatchCount}`);
}
if (bad) process.exit(1);
console.log('ALL CHECKS PASS');
