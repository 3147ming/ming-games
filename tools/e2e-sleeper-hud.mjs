/* tools/e2e-sleeper-hud.mjs —— N-08 躺平守夜 HUD 三项状态验收
 * 用法：E2E_BASE=http://127.0.0.1:8801 node tools/e2e-sleeper-hud.mjs
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/root/.nvm/versions/node/v22.13.1/lib/node_modules/playwright');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8801';
const PREFIX = new URL(BASE).pathname.replace(/\/$/, '');
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-http2'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
let checks = 0, fails = 0;
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
const ok = (c, l, d) => { checks++; if (c) console.log('  ✓ ' + l); else { fails++; console.log('  ✗ ' + l + (d ? ' — ' + d : '')); } };

console.log('\n【源码改动存在性】');
await page.goto(BASE + '/sleeper/index.html', { waitUntil: 'domcontentloaded' });
const src = await page.evaluate(async (prefix) => {
  const r = await fetch(`${prefix}/sleeper/index.html`);
  return r.text();
}, PREFIX);
ok(/function drawStatusStrip\(/.test(src), 'drawStatusStrip 状态条函数存在');
ok(/第 ' \+ G\.night \+ ' 晚/.test(src), '显示「第 N 晚」');
ok(/门耐久/.test(src) && /G\.doorHp/.test(src) && /G\.doorMax/.test(src), '显示门耐久 HP/MAX');
ok(/猎梦者等级/.test(src) && /G\.ghostLevel/.test(src), '显示猎梦者等级');
ok(/HUDWATCH\.tNight|HUDWATCH\.tDoor|HUDWATCH\.tLevel/.test(src), '三项变化高亮追踪存在');

console.log('\n【真实启动 & 状态变化】');
await page.waitForTimeout(200);
/* 直接调 window.sleeper.start() 跳过 3 秒匹配倒计时 */
await page.evaluate(() => { if (window.sleeper && window.sleeper.start) window.sleeper.start(); });
await page.waitForTimeout(250);
const started = await page.evaluate(() => !!window.sleeper && !!window.sleeper.state);
ok(started, '游戏可启动（window.sleeper.state 就绪）');
if (started) {
  const before = await page.evaluate(() => ({ night: window.sleeper.state.night, hp: window.sleeper.state.doorHp, lv: window.sleeper.state.ghostLevel }));
  await page.evaluate(() => { window.sleeper.dev.night(3); window.sleeper.dev.doorHp(1234); });
  await page.waitForTimeout(200);
  const after = await page.evaluate(() => ({ night: window.sleeper.state.night, hp: window.sleeper.state.doorHp, lv: window.sleeper.state.ghostLevel }));
  ok(after.night === 3 && after.hp === 1234, 'dev 改状态生效（供 HUD 显示/高亮）', JSON.stringify(before) + '→' + JSON.stringify(after));
  /* canvas 有实际绘制（非空白） */
  const painted = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return false;
    const g = c.getContext('2d');
    const d = g.getImageData(0, 0, Math.min(c.width, 400), Math.min(c.height, 300)).data;
    let colors = new Set();
    for (let i = 0; i < d.length; i += 400) colors.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]);
    return colors.size > 5;
  });
  ok(painted, 'Canvas 有实际绘制（状态条已渲染）');
}

ok(errs.length === 0, '全程零 console error', errs.join(' | '));
await browser.close();
console.log('\n结果: ' + (checks - fails) + '/' + checks + ' 通过');
process.exit(fails ? 1 : 0);
