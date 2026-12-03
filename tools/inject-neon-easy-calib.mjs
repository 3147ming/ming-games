/*
 * tools/inject-neon-easy-calib.mjs
 * ============================================================
 * N-01 轻松模式 + V-08 8 拍校准 —— 幂等校验/修复脚本。
 *
 * 用途：本批改动以「源码内幂等守卫」实现（DOM 靠固定 id 只存在一次、
 *       事件靠 dataset.bound 只绑一次、状态存闭包不累积）。本脚本负责：
 *   1) 反复执行不产生重复 DOM / 监听器 / 常量（纯检查，不改源码）；
 *   2) 检出任一标记缺失或重复（源码被回滚 / 手改坏）时非零退出并列出问题。
 *
 * 幂等性：脚本本身只读，重复运行永远得到同样结果、零副作用。
 *   用法：node tools/inject-neon-easy-calib.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const problems = [];
const ok = [];

/** 断言源码里某片段恰好出现 n 次（防重复注入）。 */
function expectCount(file, needle, n, label) {
  const src = read(file);
  const count = src.split(needle).length - 1;
  if (count === n) ok.push(`${label}: ${count} 处`);
  else problems.push(`${file} · ${label}: 期望 ${n} 处，实际 ${count} 处`);
}

/* ---------- judge.mjs ---------- */
const JUDGE = 'neon-rhythm/src/judge.mjs';
expectCount(JUDGE, 'EASY_WINDOW_MS', 2, '轻松窗口常量+引用');
expectCount(JUDGE, 'windowsForMode', 1, '模式→窗口函数');
expectCount(JUDGE, 'EASY_RATING_THRESHOLDS', 2, '轻松评级阈值');
expectCount(JUDGE, 'o.easy === true ? EASY_RATING_THRESHOLDS', 1, 'gradeOf 轻松分支');

/* ---------- game.mjs ---------- */
const GAME = 'neon-rhythm/src/game.mjs';
expectCount(GAME, 'windowsForMode', 2, 'game 引入并使用模式窗口');
expectCount(GAME, 'easy,\n    offsetMs,', 1, 'api 暴露 easy');
expectCount(GAME, "mode: easy ? 'easy' : 'standard'", 1, '结果标记 mode');

/* ---------- save.mjs ---------- */
const SAVE = 'neon-rhythm/src/save.mjs';
expectCount(SAVE, 'EASY_SCORES_KEY', 5, '独立榜 key 定义/使用');
expectCount(SAVE, 'easyMode', 3, '设置字段');
expectCount(SAVE, "mode: raw.mode === 'easy' ? 'easy' : 'standard'", 1, '成绩 mode 标记');
expectCount(SAVE, 'loadEasyScores', 2, '轻松榜读取');
expectCount(SAVE, 'st.removeItem(EASY_SCORES_KEY)', 1, '重置清轻松榜');

/* ---------- ui.mjs ---------- */
const UI = 'neon-rhythm/src/ui.mjs';
expectCount(UI, 'loadEasyScores', 2, 'ui 引入轻松榜');
expectCount(UI, 'let easyScores = loadEasyScores(storage)', 1, '轻松榜状态');
expectCount(UI, 'open.dataset.bound', 2, '校准监听幂等守卫');
expectCount(UI, 'function calibOpen()', 1, '校准打开');
expectCount(UI, 'function medianOf(', 1, '中位数计算');
expectCount(UI, 'easyRun ? easyScores : scores', 1, '按模式选榜');
expectCount(UI, "modeEl.hidden = !easyRun", 1, '结果页模式标记');

/* ---------- index.html ---------- */
const HTML = 'neon-rhythm/index.html';
expectCount(HTML, 'id="btn-calibrate"', 1, '校准按钮唯一');
expectCount(HTML, 'id="overlay-calib"', 1, '校准面板唯一');
expectCount(HTML, 'id="set-easy"', 1, '轻松开关唯一');
expectCount(HTML, 'id="res-mode"', 1, '结果模式标签唯一');

/* ---------- styles.css ---------- */
const CSS = 'neon-rhythm/styles.css';
expectCount(CSS, '.calib-beat', 3, '校准节拍样式');
expectCount(CSS, '.res-mode', 2, '模式标签样式');

console.log('=== N-01 / V-08 幂等校验 ===');
for (const s of ok) console.log('  ✓ ' + s);
if (problems.length) {
  console.log('\n发现问题：');
  for (const p of problems) console.log('  ✗ ' + p);
  process.exit(1);
}
console.log('\n全部标记就位且无重复（脚本只读，重复执行结果恒定）。');
