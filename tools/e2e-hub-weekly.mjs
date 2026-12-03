/* tools/e2e-hub-weekly.mjs —— 阶段4 M-01/M-06 验收
 * 用法：E2E_BASE=http://127.0.0.1:8801 node tools/e2e-hub-weekly.mjs
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/root/.nvm/versions/node/v22.13.1/lib/node_modules/playwright');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8801';
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-http2'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
let checks = 0, fails = 0;
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
const ok = (c, l, d) => { checks++; if (c) console.log('  ✓ ' + l); else { fails++; console.log('  ✗ ' + l + (d ? ' — ' + d : '')); } };

console.log('\n【M-01 本周挑战 DOM】');
await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => { localStorage.removeItem('hub.weekly'); localStorage.removeItem('hub.recent'); });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(300);
ok(await page.$('#weekly') !== null, '本周挑战卡存在');
ok(/0 \/ 3/.test(await page.textContent('#weekly-title')), '初始显示「已玩 0 / 3 种」', await page.textContent('#weekly-title'));
ok(await page.$('#weekly-targets .weekly-target') !== null, '可点击目标游戏列表存在');

console.log('\n【M-06 棋艺导流】');
const chessHref = await page.getAttribute('#chess-go', 'href');
ok(chessHref && chessHref.includes('shanhai'), '棋艺导流卡指向山海拾遗', chessHref);
const chessResp = await page.request.get(BASE + '/shanhai/index.html');
ok(chessResp.status() === 200, '棋艺目标 URL 可访问');
ok(/另开 · 棋艺/.test(await chessResp.text()), '山海拾遗棋艺入口存在（复用 URL，未改内部）');

console.log('\n【M-01 完成流程：真实 pushRecent 玩 3 种】');
const ids = await page.evaluate(() => Array.from(document.querySelectorAll('#weekly-targets .weekly-target')).slice(0, 3).map((a) => a.dataset.id));
ok(ids.length === 3, '拿到 3 个不同游戏 id', ids.join(','));
for (const id of ids) {
  await page.evaluate((gid) => window.pushRecent(gid), id);
  await page.waitForTimeout(60);
}
const w1 = await page.evaluate(() => JSON.parse(localStorage.getItem('hub.weekly')));
ok(w1 && Object.keys(w1.played).length === 3, '玩 3 种后 hub.weekly.played 记 3 项', JSON.stringify(w1 && w1.played));
ok(w1.badge === true, '徽章 badge 已授予');
ok(await page.$('#weekly.done') !== null, '卡片切换为完成态（徽章点亮）');
ok(/完成/.test(await page.textContent('#weekly-title')), '标题显示挑战完成', await page.textContent('#weekly-title'));

console.log('\n【刷新保持 & 存档隔离】');
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(250);
ok(await page.$('#weekly.done') !== null, '刷新后徽章保持');
const keys = await page.evaluate(() => Object.keys(localStorage));
ok(keys.includes('hub.weekly'), 'hub.weekly 独立 key 存在');
/* 验证 hub.recent 与 hub.weekly 内容互不影响 */
const recent = await page.evaluate(() => JSON.parse(localStorage.getItem('hub.recent') || '[]'));
ok(recent.length >= 1 && recent[0].id, 'hub.recent 独立记录最近游玩', JSON.stringify(recent).slice(0, 100));
const gameKeys = keys.filter((k) => k.startsWith('mg_'));
const contaminated = await page.evaluate((gks) => gks.filter((k) => /weekly/i.test(localStorage.getItem(k) || '')), gameKeys);
ok(contaminated.length === 0, '单游戏存档未被 hub.weekly 污染', contaminated.join(','));

console.log('\n【跨周重置逻辑】');
const wkLogic = await page.evaluate(() => ({
  wk: window.weekKey ? weekKey() : null,
  // 模拟上周存档：week 字段不同应被丢弃
  reset: (function () {
    localStorage.setItem('hub.weekly', JSON.stringify({ week: '2000-W01', played: { a: 1, b: 1, c: 1 }, badge: true }));
    const w = window.loadWeekly ? loadWeekly() : null;
    return w ? { week: w.week, playedCount: Object.keys(w.played).length, badge: w.badge } : null;
  })(),
}));
ok(wkLogic.wk && /^\d{4}-W\d{2}$/.test(wkLogic.wk), 'weekKey 格式正确', wkLogic.wk);
ok(wkLogic.reset && wkLogic.reset.playedCount === 0 && wkLogic.reset.badge === false, '跨周自动重置任务态', JSON.stringify(wkLogic.reset));

ok(errs.length === 0, '全程零 console error', errs.join(' | '));
await browser.close();
console.log('\n结果: ' + (checks - fails) + '/' + checks + ' 通过');
process.exit(fails ? 1 : 0);
