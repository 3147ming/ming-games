/* tools/e2e-neon-easy-calib.mjs —— 阶段2 N-01/V-08 真实浏览器验收
 * 用法：E2E_BASE=http://127.0.0.1:8801 node tools/e2e-neon-easy-calib.mjs
 * 覆盖：评级阈值差异 / 判定窗口差异 / 独立榜 / 设置开关 / 校准流程 / 零报错
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/root/.nvm/versions/node/v22.13.1/lib/node_modules/playwright');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8801';
const PREFIX = new URL(BASE).pathname.replace(/\/$/, '');

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-http2'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
let checks = 0, fails = 0;
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 160)); });
function ok(c, l, d) { checks++; if (c) console.log('  ✓ ' + l); else { fails++; console.log('  ✗ ' + l + (d ? ' — ' + d : '')); } }

console.log('\n【A. 纯函数：评级阈值 & 判定窗口】');
await page.goto(BASE + '/neon-rhythm/index.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(300);

const logic = await page.evaluate(async (prefix) => {
  const J = await import(`${prefix}/neon-rhythm/src/judge.mjs`);
  const S = await import(`${prefix}/neon-rhythm/src/save.mjs`);
  return {
    // 标准 S 要 ≥95%；轻松 S 降到 90%
    std92: J.gradeOf(0.92, { miss: 0, easy: false }),
    easy92: J.gradeOf(0.92, { miss: 0, easy: true }),
    std95: J.gradeOf(0.95, { miss: 0, easy: false }),
    easy90: J.gradeOf(0.90, { miss: 0, easy: true }),
    // S 仍需零 miss：轻松模式有 miss 也不给 S
    easy92miss: J.gradeOf(0.92, { miss: 1, easy: true }),
    winStd: J.windowsForMode('standard'),
    winEasy: J.windowsForMode('easy'),
    // 同一 delta=60ms：标准=GREAT(45<60≤90)，轻松=PERFECT(60≤70)
    v60std: J.verdictFor(60, J.WINDOW_MS),
    v60easy: J.verdictFor(60, J.EASY_WINDOW_MS),
    scoreKey: S.SCORES_KEY,
    easyKey: S.EASY_SCORES_KEY,
  };
}, PREFIX);
ok(logic.std92 === 'A' && logic.easy92 === 'S', '0.92 准确率：标准=A / 轻松=S（阈值不同）', JSON.stringify([logic.std92, logic.easy92]));
ok(logic.std95 === 'S' && logic.easy90 === 'S', '标准 0.95=S / 轻松 0.90=S');
ok(logic.easy92miss !== 'S', '轻松模式有 MISS 仍不给 S（零 MISS 要求保留）', logic.easy92miss);
ok(logic.winStd.perfect === 45 && logic.winEasy.perfect === 70 && logic.winEasy.good === 180, '判定窗口 标准±45 / 轻松±70·120·180', JSON.stringify(logic.winEasy));
ok(logic.v60std === 'great' && logic.v60easy === 'perfect', '同一 60ms：标准 GREAT / 轻松 PERFECT');
ok(logic.scoreKey !== logic.easyKey && logic.easyKey.includes('easy'), '标准榜/轻松榜 key 物理隔离', logic.scoreKey + ' | ' + logic.easyKey);

console.log('\n【B. 存档：独立榜互不污染】');
const iso = await page.evaluate(async (prefix) => {
  const S = await import(`${prefix}/neon-rhythm/src/save.mjs`);
  const st = S.createMemoryStorage();
  let a = S.emptyScores(), b = S.emptyScores();
  a = S.mergeResult(a, 'song@normal', { score: 500000, maxCombo: 10, accuracy: 0.8, grade: 'B', counts: { perfect: 1, great: 0, good: 0, miss: 0 } }, { at: 1 }).store;
  S.saveScores(st, a, S.SCORES_KEY);
  return {
    std: S.loadScores(st, S.SCORES_KEY).charts['song@normal']?.score,
    easy: S.loadScores(st, S.EASY_SCORES_KEY).charts['song@normal']?.score || 0,
  };
}, PREFIX);
ok(iso.std === 500000 && iso.easy === 0, '写标准榜不进轻松榜（互不污染）', JSON.stringify(iso));

console.log('\n【C. UI：设置开关 & 面板】');
await page.click('#btn-settings');
await page.waitForTimeout(150);
ok(await page.isVisible('#set-easy'), '设置面板有「轻松模式」开关');
ok(await page.isVisible('#btn-calibrate'), '设置面板有「8 拍校准」按钮');
const easyBefore = await page.getAttribute('#set-easy', 'data-on');
await page.click('#set-easy');
await page.waitForTimeout(100);
const easyAfter = await page.getAttribute('#set-easy', 'data-on');
ok(easyBefore !== easyAfter, '轻松开关可切换', easyBefore + '→' + easyAfter);
const savedEasy = await page.evaluate(() => JSON.parse(localStorage.getItem('neonrhythm.settings.v1') || '{}').easyMode);
ok(savedEasy === (easyAfter === '1'), '开关状态写入 localStorage', String(savedEasy));

console.log('\n【D. 校准流程】');
await page.click('#btn-calibrate');
await page.waitForTimeout(150);
ok(await page.isVisible('#overlay-calib'), '校准面板可打开');
/* 用自动点击器：监听节拍 flash，固定延迟 30ms 后点击（验证偏移写回≈+30ms） */
await page.evaluate(() => {
  window.__calibAuto = { clicks: 0, timer: null };
  const beat = document.getElementById('calib-beat');
  const tap = document.getElementById('calib-tap');
  const obs = new MutationObserver(() => {
    if (beat.classList.contains('flash') && window.__calibAuto.clicks < 8) {
      window.__calibAuto.clicks++;
      clearTimeout(window.__calibAuto.timer);
      window.__calibAuto.timer = setTimeout(() => tap.click(), 30);
    }
  });
  obs.observe(beat, { attributes: true, attributeFilter: ['class'] });
  window.__calibObs = obs;
});
await page.click('#calib-tap');   // 开始
await page.waitForTimeout(6200);  // 8 拍×600 + 预备400 + 收尾600
const calibResult = await page.textContent('#calib-result');
ok(/建议偏移|没记录到/.test(calibResult), '校准结算给出建议偏移', calibResult);
const applyVisible = await page.isVisible('#calib-apply');
if (applyVisible) {
  const offsetBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('neonrhythm.settings.v1') || '{}').offsetMs);
  await page.click('#calib-apply');
  await page.waitForTimeout(100);
  const offsetAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('neonrhythm.settings.v1') || '{}').offsetMs);
  ok(offsetAfter !== offsetBefore, '应用建议偏移写回设置', offsetBefore + '→' + offsetAfter);
  ok(await page.isVisible('#calib-undo'), '应用后「撤销」可用');
  await page.click('#calib-undo');
  await page.waitForTimeout(100);
  const offsetUndo = await page.evaluate(() => JSON.parse(localStorage.getItem('neonrhythm.settings.v1') || '{}').offsetMs);
  ok(offsetUndo === offsetBefore, '撤销恢复原偏移', offsetUndo + ' vs ' + offsetBefore);
} else {
  ok(false, '校准产生了可应用建议（自动点击器未命中？）', calibResult);
}
await page.evaluate(() => { if (window.__calibObs) window.__calibObs.disconnect(); });
await page.click('#calib-close');
await page.waitForTimeout(100);

console.log('\n【E. 结果页模式标记 & 报错】');
/* 直接验证 DOM 元素存在（模式标记在 finishGame 里按 launched 模式显示） */
ok(await page.$('#res-mode') !== null, '结果页有模式标记元素');
ok(errs.length === 0, '全程零 console error / pageerror', errs.join(' | '));

await browser.close();
console.log('\n结果: ' + (checks - fails) + '/' + checks + ' 通过');
process.exit(fails ? 1 : 0);
