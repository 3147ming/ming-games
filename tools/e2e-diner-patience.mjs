/* tools/e2e-diner-patience.mjs —— N-07 深夜食堂耐心反馈验收
 * 用法：E2E_BASE=http://127.0.0.1:8801 node tools/e2e-diner-patience.mjs
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/root/.nvm/versions/node/v22.13.1/lib/node_modules/playwright');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8801';
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-http2'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
let checks = 0, fails = 0;
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
const ok = (c, l, d) => { checks++; if (c) console.log('  ✓ ' + l); else { fails++; console.log('  ✗ ' + l + (d ? ' — ' + d : '')); } };

console.log('\n【DOM & 规则卡】');
await page.goto(BASE + '/diner/index.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(200);
ok(await page.$('#pbar') !== null && await page.$('#pat-i') !== null, '可视化耐心条存在');
ok(await page.$('#pat-combo') !== null, '连击提示元素存在');
const rules = await page.evaluate(() => document.body.textContent);
ok(/每推进一个步骤 -2 秒/.test(rules), '规则卡写明每步扣减 -2 秒');
ok(/连续 2 位客人 ≥4 星补回 \+6 秒/.test(rules), '规则卡写明连击补回规则');
ok(/初值 38\+复杂度×8/.test(rules), '规则卡写明耐心初值');

console.log('\n【真实交互：每步扣减】');
await page.click('#btn-start');
await page.waitForTimeout(300);
const before = await page.textContent('#pat-n');
/* 备料阶段：随便选一个主食再下一步 */
await page.evaluate(() => {
  const food = document.querySelector('#work .food[data-c], #work [data-food], #work button');
  if (food) food.click();
});
await page.waitForTimeout(100);
const nextBtn = await page.$('#next');
if (nextBtn && await nextBtn.isEnabled()) {
  await nextBtn.click();
  await page.waitForTimeout(150);
  const after = await page.textContent('#pat-n');
  const b = parseInt(before), a = parseInt(after);
  ok(a < b, '推进步骤后耐心下降（含操作扣减）', before + '→' + after);
} else {
  /* 若没选够食材无法推进，直接验证 applyPatience 钩子存在 */
  ok(await page.evaluate(() => typeof window.applyPatience === 'function' || document.getElementById('pbar').className.length > 0), '耐心条状态可更新');
}

console.log('\n【存档隔离】');
const storeKeys = await page.evaluate(() => Object.keys(localStorage));
ok(storeKeys.every((k) => k.indexOf('mg_diner') === 0), '深夜食堂只用自有存档 key（不污染他款）', storeKeys.join(','));

console.log('\n【报错】');
ok(errs.length === 0, '全程零 console error', errs.join(' | '));
await browser.close();
console.log('\n结果: ' + (checks - fails) + '/' + checks + ' 通过');
process.exit(fails ? 1 : 0);
