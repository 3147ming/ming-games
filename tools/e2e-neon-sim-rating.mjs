/* tools/e2e-neon-sim-rating.mjs —— 阶段2：模块层完整对局模拟
 * 用 createGame 注入一个「每颗音符都打在 60ms 偏差」的对局：
 *   · 标准模式：60ms > 45ms PERFECT 窗 → GREAT，部分音符掉到 A 档
 *   · 轻松模式：60ms ≤ 70ms → 全 PERFECT → S
 * 证明「同一操作、不同模式、评级不同」，且 result().mode 正确落标。
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/root/.nvm/versions/node/v22.13.1/lib/node_modules/playwright');
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8801';
const PREFIX = new URL(BASE).pathname.replace(/\/$/, '');
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-http2'] });
const page = await browser.newPage();
let checks = 0, fails = 0;
const ok = (c, l, d) => { checks++; if (c) console.log('  ✓ ' + l); else { fails++; console.log('  ✗ ' + l + (d ? ' — ' + d : '')); } };

await page.goto(BASE + '/neon-rhythm/index.html', { waitUntil: 'domcontentloaded' });
const sim = await page.evaluate(async (prefix) => {
  const C = await import(`${prefix}/neon-rhythm/src/chart.mjs`);
  const G = await import(`${prefix}/neon-rhythm/src/game.mjs`);
  function run(easy) {
    const chart = C.generateChart('neon-dash', 'normal');
    const g = G.createGame({ chart, offsetMs: 0, easy, leadInMs: 1200 });
    g.begin(0);
    g.tick(0); // 进入 playing
    // 每颗音符都故意打晚 60ms
    for (const n of chart.notes) {
      const at = n.timeMs + 60;
      g.tick(at - 1);
      if (n.kind === 'hold') { g.press(n.lane, at); g.release(n.lane, at + (n.holdMs || 0) + 10); }
      else g.press(n.lane, at);
    }
    const last = chart.notes[chart.notes.length - 1];
    g.tick(last.endTime * 1000 + 1000); // 触发收尾
    return g.result();
  }
  const std = run(false), ez = run(true);
  return {
    std: { grade: std.grade, acc: std.accuracyPct, mode: std.mode, easy: std.easy, perfect: std.counts.perfect, great: std.counts.great },
    ez: { grade: ez.grade, acc: ez.accuracyPct, mode: ez.mode, easy: ez.easy, perfect: ez.counts.perfect, great: ez.counts.great },
  };
}, PREFIX);

console.log('\n【完整对局模拟：每颗音符都打晚 60ms】');
console.log('  标准:', JSON.stringify(sim.std));
console.log('  轻松:', JSON.stringify(sim.ez));
ok(sim.std.mode === 'standard' && sim.std.easy === false, '标准局 result.mode=standard');
ok(sim.ez.mode === 'easy' && sim.ez.easy === true, '轻松局 result.mode=easy');
ok(sim.std.great > 0 && sim.ez.perfect > sim.std.perfect, '60ms 偏差：标准落 GREAT / 轻松落 PERFECT（判定窗口生效）');
ok(sim.ez.grade === 'S' && sim.std.grade !== 'S', '同一操作评级不同：轻松=S / 标准=' + sim.std.grade);

await browser.close();
console.log('\n结果: ' + (checks - fails) + '/' + checks + ' 通过');
process.exit(fails ? 1 : 0);
