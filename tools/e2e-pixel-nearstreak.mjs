/* tools/e2e-pixel-nearstreak.mjs —— N-02 像素跑酷近失连击验收
 * 用法：E2E_BASE=http://127.0.0.1:8801 node tools/e2e-pixel-nearstreak.mjs
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/root/.nvm/versions/node/v22.13.1/lib/node_modules/playwright');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8801';
const PREFIX = new URL(BASE).pathname.replace(/\/$/, '');
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-http2'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
let checks = 0, fails = 0;
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
const ok = (c, l, d) => { checks++; if (c) console.log('  ✓ ' + l); else { fails++; console.log('  ✗ ' + l + (d ? ' — ' + d : '')); } };

console.log('\n【引擎层：近失倍率与得分公式】');
await page.goto(BASE + '/pixel-runner/index.html', { waitUntil: 'domcontentloaded' });
const eng = await page.evaluate(async (prefix) => {
  const E = await import(`${prefix}/pixel-runner/src/engine.mjs`);
  const run = E.createRun({ seed: 'test' });
  // 模拟 22 次近失事件（直接驱动事件流里的倍率逻辑不可行时，用 nearMultiplier + 手工累加验证口径）
  const mults = [0, 4, 5, 10, 15, 20].map((n) => E.nearMultiplier(n));
  // 验证倍率上限与得分公式口径
  const scoreBase = E.createRun({ seed: 's2' });
  scoreBase.x = 1000; scoreBase.coins = 3; scoreBase.nearMiss = 20;
  return {
    mults,
    cap: E.NEAR_MULT_CAP,
    step: E.NEAR_STREAK_STEP,
    decay: E.NEAR_STREAK_DECAY,
    scoreOf: E.scoreOf(scoreBase),   // 距离100 + 硬币30，不含近失（近失分在 run.score 累加）
    distance: E.distanceOf(scoreBase),
  };
}, PREFIX);
ok(JSON.stringify(eng.mults) === JSON.stringify([1, 1, 1.5, 2, 2.5, 3]), '倍率阶梯 1→1.5→2→2.5→3', JSON.stringify(eng.mults));
ok(eng.cap === 3 && eng.step === 5 && eng.decay === 3, '倍率上限3/每5次升档/3秒衰减常量正确');
ok(eng.scoreOf === 130 && eng.distance === 100, '得分公式仍为 距离+硬币×10（近失倍率不碰核心公式）', String(eng.scoreOf));

console.log('\n【UI 层：规则说明与飘字钩子】');
const helpText = await page.evaluate(() => document.body.textContent);
ok(/每 5 次升 0\.5 倍/.test(helpText), '规则卡写明倍率升档规则');
ok(/撞障碍清零/.test(helpText) && /3 秒没近失也清零/.test(helpText), '规则卡写明清零/衰减规则');
ok(/倍率只加在近失分/.test(helpText), '规则卡写明倍率只作用近失分');

/* 真实跑一局：驱动 step 产生近失，确认 hud-combo 与飘字逻辑被触发 */
const sim = await page.evaluate(async (prefix) => {
  const E = await import(`${prefix}/pixel-runner/src/engine.mjs`);
  const run = E.createRun({ seed: 'neartest' });
  // 手动构造近失：把一个障碍放到玩家旁边并推进
  let events = [];
  // 用引擎内部 advance 不可直接调；改用 step 反复推进，统计自然产生的 near-miss
  for (let i = 0; i < 3000; i++) {
    const r = E.step(run, 1 / 60, {});
    events = events.concat(r.events);
    if (run.dead) break;
  }
  const nearEvents = events.filter((e) => e.type === 'near-miss');
  return { nearCount: nearEvents.length, nearMiss: run.nearMiss, hasGain: nearEvents.some((e) => e.gain != null && e.mult != null) };
}, PREFIX);
ok(sim.nearMiss > 0 && sim.nearCount > 0, '真实 step 能产生近失事件', JSON.stringify(sim));
ok(sim.hasGain, '近失事件携带 gain/mult（供飘字显示倍率）');

ok(errs.length === 0, '全程零 console error', errs.join(' | '));
await browser.close();
console.log('\n结果: ' + (checks - fails) + '/' + checks + ' 通过');
process.exit(fails ? 1 : 0);
