/* tools/e2e-achievement-share.mjs —— 阶段5 A-03 真实浏览器验收
 * 用法：E2E_BASE=http://127.0.0.1:8801 node tools/e2e-achievement-share.mjs
 * 覆盖：内部成就 API 数据源 / 真实成就面板 / Canvas 分享图 / 只读边界 / 幂等 / 零报错
 *
 * 说明：沙箱无 WebGL，夜班主循环按设计停在说明页；这里直接在真实 Chromium 里
 * 挂载夜班的 HUD 与真实 achievements 模块，验收的仍是线上同一份 hud.mjs 渲染与点击链路。
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/root/.nvm/versions/node/v22.13.1/lib/node_modules/playwright');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8801';

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
let checks = 0, fails = 0;
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 180)));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 180)); });
const ok = (c, l, d) => { checks++; if (c) console.log('  ✓ ' + l); else { fails++; console.log('  ✗ ' + l + (d ? ' — ' + d : '')); } };

console.log('\n【A. 真实模块：夜班成就 API + 成就面板】');
await page.goto(BASE + '/night-shift/index.html', { waitUntil: 'domcontentloaded' });
await page.evaluate(async () => {
  /* 无 WebGL 时 night-shift 会显示说明页；这里只借页面加载同名模块，
   * 先清掉说明层，避免它吃掉真实按钮点击。 */
  document.body.innerHTML = '';
  document.querySelectorAll('html > div').forEach((el) => el.remove());
  const H = await import('/night-shift/src/hud.mjs');
  const A = await import('/night-shift/src/achievements.mjs');
  const root = document.createElement('div');
  root.id = 'hud-root-e2e';
  root.style.cssText = 'position:fixed;inset:0;pointer-events:none';
  document.body.appendChild(root);
  H.mountHud(root);
  const state = { achievements: { first500: true, net300: true }, achProgress: {}, tokens: 55 };
  const api = A.createAchievements({ state });
  window.__achE2E = { H, A, state, api };
  H.openAchievements(api, () => {});
});
await page.waitForTimeout(150);
ok(await page.$('.ach-list') !== null, '真实 hud.openAchievements 渲染成功');
ok(await page.$('[data-act="share"]') !== null, '成就页有「生成分享图」按钮');
const panelCount = await page.textContent('.modal [data-el]').catch(() => null);
ok((await page.textContent('.modal h2')).includes('2/20'), '面板计数来自内部成就 API（2/20）', panelCount);

console.log('\n【B. 只读边界：数据源不被改写】');
const before = await page.evaluate(() => ({
  ach: JSON.stringify(window.__achE2E.state.achievements),
  prog: JSON.stringify(window.__achE2E.state.achProgress),
  keys: Object.keys(localStorage).filter((k) => /share|achievement/i.test(k)),
}));
const data = await page.evaluate(async () => {
  const M = await import('/night-shift/src/achievement-share.mjs');
  return M.achievementShareData(window.__achE2E.api, new Date('2026-12-03T12:30:00'));
});
ok(data.done === 2 && data.total === 20, '分享数据只来自内部成就 API：2/20', JSON.stringify(data).slice(0, 140));
ok(data.unlocked.length === 2 && data.unlocked.every((a) => a.name && a.emoji), '已解锁条目含名称与图标', JSON.stringify(data.unlocked));
ok(data.generatedAt === '2026-12-03 12:30', '时间戳来自调用参数，不写存档', data.generatedAt);

console.log('\n【C. Canvas 分享图】');
await page.click('[data-act="share"]');
await page.waitForTimeout(150);
ok(await page.$('[data-ach-share]') !== null, '分享图浮层出现');
const canvasInfo = await page.evaluate(() => {
  const c = document.querySelector('[data-ach-share] canvas');
  if (!c) return null;
  const url = c.toDataURL('image/png');
  return { w: c.width, h: c.height, prefix: url.slice(0, 22), len: url.length };
});
ok(canvasInfo && canvasInfo.w === 900 && canvasInfo.h === 1200, 'Canvas 尺寸 900×1200', JSON.stringify(canvasInfo));
ok(canvasInfo && canvasInfo.prefix.startsWith('data:image/png') && canvasInfo.len > 2000,
  '分享图可导出 PNG（非空画布）', canvasInfo && canvasInfo.prefix);
ok(await page.$('[data-ach-share] [data-ach-share-btn="download"]') !== null
  && await page.$('[data-ach-share] [data-ach-share-btn="close"]') !== null, '浮层有下载与返回按钮');

const after = await page.evaluate(() => ({
  ach: JSON.stringify(window.__achE2E.state.achievements),
  prog: JSON.stringify(window.__achE2E.state.achProgress),
  keys: Object.keys(localStorage).filter((k) => /share|achievement/i.test(k)),
  overlays: document.querySelectorAll('[data-ach-share]').length,
}));
ok(after.ach === before.ach && after.prog === before.prog, '生成分享图不写成就/进度数据');
ok(JSON.stringify(after.keys) === JSON.stringify(before.keys), '不新增 localStorage 分享键');
ok(after.overlays === 1, '重复触发仍只有一个浮层（幂等）');

console.log('\n【D. 返回与重复打开】');
await page.click('[data-ach-share] [data-ach-share-btn="close"]');
await page.waitForTimeout(120);
ok(await page.$('[data-ach-share]') === null, '返回成就页只移除分享浮层');
ok(await page.$('.ach-list') !== null, '成就页本身仍在');
await page.click('[data-act="share"]');
await page.waitForTimeout(120);
ok(await page.$$eval('[data-ach-share]', (els) => els.length) === 1, '再次生成仍只有一个浮层');

ok(errs.length === 0, '全程零 console error / pageerror', errs.join(' | '));
await browser.close();
console.log('\n结果: ' + (checks - fails) + '/' + checks + ' 通过');
process.exit(fails ? 1 : 0);
