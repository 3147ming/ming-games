/* tools/e2e-home-online.mjs —— 门户首页线上验收（26 项）
 * 用法：E2E_BASE=https://ming-games.pages.dev node tools/e2e-home-online.mjs
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/root/.nvm/versions/node/v22.13.1/lib/node_modules/playwright');
const BASE = (process.env.E2E_BASE || 'http://127.0.0.1:8801').replace(/\/$/, '');

/* 见 e2e-achievement-share.mjs：镜像 IPv6 + HTTP/2 会让动态 import() 挂起。 */
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-http2'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(60000);
page.setDefaultNavigationTimeout(60000);
let checks = 0, fails = 0;
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
const ok = (c, l, d) => { checks++; if (c) console.log('  ✓ ' + l); else { fails++; console.log('  ✗ ' + l + (d ? ' — ' + d : '')); } };
async function closeOnboard() {
  if (await page.$('#onboard:not([hidden])')) {
    await page.click('#ob-skip');
    await page.waitForTimeout(120);
  }
}

console.log('\n【首页加载与内容】');
const resp = await page.goto(BASE + '/index.html', { waitUntil: 'commit' });
ok(resp && resp.status() === 200, '首页 HTTP 200', resp && String(resp.status()));
await page.waitForSelector('#grid .card', { timeout: 60000 });
await page.evaluate(() => {
  ['hub.weekly', 'hub.recent', 'hub.fav', 'hub.onboarded', 'hub.oldlink.tip'].forEach((k) => localStorage.removeItem(k));
});
await page.reload({ waitUntil: 'commit' });
await page.waitForSelector('#grid .card', { timeout: 60000 });
await page.waitForTimeout(250);
const title = await page.title();
ok(!!title && title.length > 3, '首页标题有效', title);
const cardCount = await page.$$eval('#grid .card', (els) => els.length);
ok(cardCount >= 30, '游戏卡片数量 ≥ 30', String(cardCount));
const tagCount = await page.$$eval('#tags .tag-chip', (els) => els.length);
ok(tagCount >= 4, '分类 chip 存在', String(tagCount));
ok(await page.$('#feature:not([hidden])') !== null, '今日主打可见');

console.log('\n【首访引导与搜索】');
await closeOnboard();
ok(await page.$('#onboard:not([hidden])') === null, '首访引导可关闭');
await page.fill('#q', '跑酷');
await page.waitForTimeout(150);
const searched = await page.$$eval('#grid .card', (els) => els.filter((e) => !e.hidden && getComputedStyle(e).display !== 'none').length);
ok(searched > 0 && searched < cardCount, '搜索能过滤卡片', searched + '/' + cardCount);
await page.click('#q-clear');
await page.waitForTimeout(150);
ok(await page.$$eval('#grid .card', (els) => els.length) === cardCount, '清除搜索后恢复全部卡片');

console.log('\n【收藏】');
await page.click('#grid .card .card-fav');
await page.waitForTimeout(80);
ok(await page.getAttribute('#grid .card .card-fav', 'aria-pressed') === 'true', '点收藏后状态切换为已收藏');
await page.click('#btn-fav');
await page.waitForTimeout(120);
ok(await page.$$eval('#grid .card', (els) => els.length) === 1, '只看收藏筛选出 1 张');
await page.click('#btn-fav');
await page.click('#grid .card .card-fav');
await page.waitForTimeout(80);
ok(await page.getAttribute('#grid .card .card-fav', 'aria-pressed') === 'false', '取消收藏恢复 ☆');

console.log('\n【本周挑战 / 存档隔离】');
ok(/0 \/ 3/.test(await page.textContent('#weekly-title')), '本周挑战初始 0/3', await page.textContent('#weekly-title'));
ok((await page.$$('#weekly-targets .weekly-target')).length >= 3, '本周挑战给出可点目标游戏');
await page.evaluate(() => window.pushRecent('neon-rhythm'));
await page.waitForTimeout(80);
const recent = await page.evaluate(() => JSON.parse(localStorage.getItem('hub.recent') || '[]'));
ok(recent.length >= 1 && recent[0].id === 'neon-rhythm', 'pushRecent 写入 hub.recent', JSON.stringify(recent).slice(0, 80));
const ids = await page.evaluate(() => Array.from(document.querySelectorAll('#weekly-targets .weekly-target')).slice(0, 3).map((a) => a.dataset.id));
for (const id of ids) await page.evaluate((gid) => window.pushRecent(gid), id);
await page.waitForTimeout(120);
const weekly = await page.evaluate(() => JSON.parse(localStorage.getItem('hub.weekly') || '{}'));
ok(weekly.badge === true && Object.keys(weekly.played || {}).length === 3, '玩 3 种后授予徽章', JSON.stringify(weekly.played));
ok(await page.$('#weekly.done') !== null, '徽章点亮（完成态）');
await page.reload({ waitUntil: 'commit' });
await page.waitForSelector('#weekly', { timeout: 60000 });
await page.waitForTimeout(200);
await closeOnboard();
ok(await page.$('#weekly.done') !== null, '刷新后徽章保持');
const keys = await page.evaluate(() => Object.keys(localStorage));
ok(keys.includes('hub.weekly') && keys.includes('hub.recent'), 'hub.weekly / hub.recent 各自独立');

console.log('\n【棋艺导流 / 跨游戏弹层】');
const chessHref = await page.getAttribute('#chess-go', 'href');
ok(chessHref && chessHref.includes('shanhai'), '棋艺导流卡指向山海拾遗', chessHref);
const shanhaiPage = await browser.newPage();
const shanhaiResp = await shanhaiPage.goto(BASE + '/shanhai/index.html', { waitUntil: 'commit', timeout: 60000 });
ok(shanhaiResp && shanhaiResp.status() === 200, '山海拾遗入口可访问', shanhaiResp && String(shanhaiResp.status()));
await shanhaiPage.waitForFunction(() => document.body?.textContent.includes('另开 · 棋艺'), null, { timeout: 30000 }).catch(() => {});
ok(/另开 · 棋艺/.test(await shanhaiPage.content()), '山海拾遗棋艺入口存在');
await shanhaiPage.close();
await page.click('#btn-ach');
await page.waitForFunction(() => document.getElementById('hub-sheet-title')?.textContent.includes('成就'), null, { timeout: 30000 });
ok((await page.textContent('#hub-sheet-title')).includes('成就') && /只读/.test(await page.textContent('#hub-sheet-note')), '成就总览只读说明正确');
await page.click('#hub-sheet-close');
await page.click('#btn-board');
await page.waitForFunction(() => document.getElementById('hub-sheet-title')?.textContent.includes('排行榜'), null, { timeout: 30000 });
ok((await page.textContent('#hub-sheet-title')).includes('排行榜'), '全局排行榜可打开');
await page.click('#hub-sheet-close');
await page.click('#btn-daily');
await page.waitForFunction(() => document.getElementById('hub-sheet-title')?.textContent.includes('每日'), null, { timeout: 30000 });
ok((await page.textContent('#hub-sheet-title')).includes('每日'), '每日挑战聚合页可打开');
await page.click('#hub-sheet-close');

console.log('\n【三视口与报错】');
let overflow = 0;
for (const vp of [{ width: 375, height: 667 }, { width: 430, height: 932 }, { width: 1280, height: 800 }]) {
  await page.setViewportSize(vp);
  await page.waitForTimeout(100);
  const d = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  if (d.sw - d.cw > 2) overflow += 1;
}
ok(overflow === 0, '三视口无横向溢出', String(overflow));
ok(errs.length === 0, '全程零 console error / pageerror', errs.join(' | '));

await browser.close();
console.log('\n结果: ' + (checks - fails) + '/' + checks + ' 通过');
process.exit(fails ? 1 : 0);
