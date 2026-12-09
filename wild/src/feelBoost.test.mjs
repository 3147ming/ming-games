// 守护：本轮「好玩」专项改动（打击感层 + 画面完成度 + HUD 不重叠 + 稀有度分层）。
// 这些断言只读源码/纯模块，不碰 DOM / WebGL，跑在 Node 里。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { CombatFeel } from './combat-feel.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const arena = fs.readFileSync(path.join(ROOT, 'arena.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, '..', 'styles.css'), 'utf8');

test('打击感层作为独立纯渲染模块存在，且不 import 任何玩法模块', () => {
  const src = fs.readFileSync(path.join(ROOT, 'combat-feel.js'), 'utf8');
  assert.match(src, /export class CombatFeel/);
  assert.doesNotMatch(src, /from '\.\/wave-director|from '\.\/content|from '\.\/sfx/);
});

test('Arena 已接线 CombatFeel：import / 构造 / note+step / 两个 draw 钩子', () => {
  assert.match(arena, /import \{ CombatFeel \} from '\.\/combat-feel\.js'/);
  assert.match(arena, /this\._feel = new CombatFeel\(/);
  assert.match(arena, /this\._feel\.note\(this\.core\);\s*\n\s*this\._feel\.step\(dt\)/,
    '暂停时仍须 step，否则顿帧白闪会冻在暂停画面上');
  assert.match(arena, /this\._feel\.draw\(ctx\)/);
  assert.match(arena, /this\._feel\.drawScreen\(ctx, w, h\)/);
});

test('打击感层：命中/击杀增量生成冲击环，且只读 core 不反写', () => {
  const f = new CombatFeel();
  const core = {
    hits: 0, kills: 0, player: { x: 0, y: 0 },
    enemies: [{ x: 10, y: 20, r: 8, hitT: 0.1, dead: false }],
    deaths: [],
  };
  f.note(core);                       // 首帧只记录基线
  assert.equal(f.rings.length, 0);
  core.hits = 3; core.kills = 1;
  core.deaths = [{ x: 30, y: 40, r: 8 }];
  const changed = f.note(core);
  assert.equal(changed, true);
  assert.ok(f.rings.length >= 2, '命中环 + 击杀环都要生成');
  assert.ok(f.charge > 0, '连杀充能应上升');
  assert.equal(core.hits, 3, 'core 不能被反写');
});

test('打击感层：reducedMotion 下不顿帧、不生成大量环', () => {
  const f = new CombatFeel({ reduced: true });
  const core = { hits: 0, kills: 0, player: { x: 0, y: 0 }, enemies: [], deaths: [] };
  f.note(core);
  core.hits = 20; core.kills = 8;
  f.note(core);
  assert.equal(f.hitStop, 0, '减弱动效下不应顿帧');
  assert.ok(f.rings.length <= 12, '减弱动效下环数量要封顶');
});

test('冲击环队列有硬上限，极端同屏不失控', () => {
  const f = new CombatFeel();
  const core = { hits: 0, kills: 0, player: { x: 0, y: 0 }, enemies: [], deaths: [] };
  f.note(core);
  core.hits = 500; core.kills = 200;
  f.note(core);
  assert.ok(f.rings.length <= 64, '环队列必须封顶 64');
});

test('卡顿修复：宽屏不放宽画布（曾放宽到 900px 导致卡死，已回退）', () => {
  assert.match(css, /@media \(min-width: 520px\)/);
  const block = css.slice(css.indexOf('@media (min-width: 520px)'), css.indexOf('@media (min-width: 520px)') + 500);
  assert.doesNotMatch(block, /max-width:\s*900px/, '不得放宽到 900px：DPR2 大画布 + 全屏渐变曾致用户卡死');
  assert.doesNotMatch(block, /repeating-linear-gradient/, '侧翼斜纹属于被回退的宽屏方案');
});

test('地面氛围：聚光暖晕 + 双尺度网格已接入', () => {
  assert.match(arena, /_renderGround\(ctx, w, h\)[\s\S]{0,700}createRadialGradient/);
  assert.match(arena, /每 4 格一条更亮的"分区线"/);
});

test('HUD 不重叠：波次模式不再画 canvas 倒计时，也不画 canvas 波次读数', () => {
  assert.match(arena, /if \(!c\.waveMode\) \{[\s\S]{0,420}fillText\(`\$\{mm\}:\$\{String\(ss\)/);
  assert.match(arena, /if \(!c\.waveMode\) \{[\s\S]{0,300}波次 \$\{ARENA\.WAVES\.findIndex/);
});

test('连击徽章：横向渲染，不再竖排三行', () => {
  assert.doesNotMatch(arena, /const lines = \['连', '击', `×\$\{c\.combo\}`\]/);
  assert.match(arena, /const label = `连击 ×\$\{c\.combo\}`/);
});

test('稀有度视觉分层：卡片带 rarity 属性，CSS 按档位上色', () => {
  assert.match(arena, /if \(up\.rarity\) btn\.dataset\.rarity = up\.rarity/);
  assert.match(css, /\.alu-choice\[data-rarity="legendary"\]/);
  assert.match(css, /\.alu-choice\[data-rarity="rare"\]/);
  assert.match(css, /\.alu-choice\[data-rarity="uncommon"\]/);
});

test('武器范围：viewClipHalf 在波次模式返回竞技场半宽、旧模式返回视口半宽', async () => {
  // 源码级：四处裁剪点必须统一走 viewClipHalf，不得再直接读 this.w/2 当裁剪边界
  assert.match(arena, /viewClipHalf\(\)\s*\{[\s\S]{0,260}return \{ x: h\.x, y: h\.y \}/);
  assert.match(arena, /const clipHalf = this\.viewClipHalf\(\)/);
  assert.doesNotMatch(arena, /const clipW = this\.w \/ 2, clipH = this\.h \/ 2/);

  // 行为级：用真实 core 验证两种模式返回不同边界
  const { ArenaCore } = await import('./arena.js');
  const { Rng } = await import('./rng.js');
  const { waveArenaHalf } = await import('./wave-config.js');

  const wave = new ArenaCore({ rng: new Rng('clip-wave'), wave: { mode: '20' } });
  wave.setBounds(390, 780); // 窄视口：半宽 195，会卡死射程 240
  const wh = wave.viewClipHalf();
  const hb = waveArenaHalf();
  assert.equal(wh.x, hb.x, '波次模式裁剪边界必须是场地半宽，不是窄视口半宽');
  assert.ok(wh.x > 240, '波次模式裁剪半宽必须大于射程 240，否则射程被削');

  const legacy = new ArenaCore({ rng: new Rng('clip-legacy'), wave: null });
  legacy.setBounds(390, 780);
  const lh = legacy.viewClipHalf();
  assert.equal(lh.x, 195, '旧连续局仍用视口半宽，保留原有裁定');
});

test('地图竖切修复：波次模式整场缩放 + 相机居中，且读 core 视口尺寸', () => {
  // 源码级守护：整场缩放的四个关键点都必须在
  assert.match(arena, /_waveZoom\(\)\s*\{[\s\S]{0,300}const vw = Number\(c\.w\) \|\| 1/,
    'zoom 必须读 core.w/core.h，不能读不存在的 this.w（曾因此锁死在下限 0.2）');
  assert.match(arena, /if \(c\.w >= c\.h \* 0\.8 && this\._camReady\)/,
    '横屏拉近视野后相机必须跟随玩家并夹在场地内');
  assert.match(arena, /this\.cam\.x = 0; this\.cam\.y = 0;/,
    '竖屏整场缩放时相机仍须锁定场地中心');
  assert.match(arena, /ctx\.translate\(w \/ 2 \+ this\._shakeX \* zoom[\s\S]{0,120}ctx\.scale\(zoom, zoom\)/,
    '世界层必须先居中再 scale');
  // ★ 用户反馈「相机太高」：横屏拉近 1.5 倍、竖屏保留整场缩放避免竖切。
  assert.match(arena, /if \(vw >= vh \* 0\.8\) return Math\.min\(1, fit \* 1\.5\) \* 2/,
    '横屏/方屏视野必须再减半：地图尺寸不变，相机向画面靠近一半');
  assert.match(arena, /return clamp\(fit, 0\.2, 1\);/, '竖屏仍须整场缩放');
  assert.match(arena, /const cvw = w \/ zoom, cvh = h \/ zoom/,
    '剔除边界必须按缩放后的可见世界范围放大，否则可见的怪被误剔');
});

test('波次射程再削一半：所有射程入口统一乘倍率，AoE 半径不受影响', async () => {
  // 源码级：漏掉任何一处都会出现"怪在射程外被清掉"或"射程买了没用"。
  assert.match(arena, /waveRangeMul\(\)\s*\{\s*return this\.waveMode \? 0\.5 : 1;\s*\}/);
  assert.match(arena, /const R = ARENA\.ATTACK_RANGE \* this\.waveRangeMul\(\), R2 = R \* R;/);
  assert.match(arena, /const reachDefault = ARENA\.ATTACK_RANGE \* this\.waveRangeMul\(\) \* ARENA\.PROJ_REACH_MUL/);
  assert.match(arena, /const range = ARENA\.LASER_RANGE \* this\.waveRangeMul\(\);/);
  assert.match(arena, /const range = ARENA\.SWORD_RANGE \* this\.waveRangeMul\(\);/);
  assert.match(arena, /range: ARENA\.SENTRY_RANGE \* this\.waveRangeMul\(\)/);
  // 远程精英必须同步靠近，否则玩家射程短了、它却还站在远处点玩家。
  assert.match(arena, /const keep = ARENA\.RANGED_KEEP_DIST \* rm, band = ARENA\.RANGED_BAND \* rm;/);
  assert.match(arena, /d <= ARENA\.RANGED_FIRE_RANGE \* rm/);

  // 行为级：波次 0.5、旧连续局 1（历史平衡不动）。
  const { ArenaCore } = await import('./arena.js');
  const { Rng } = await import('./rng.js');
  const wave = new ArenaCore({ rng: new Rng('range-wave'), wave: { mode: '20' } });
  const legacy = new ArenaCore({ rng: new Rng('range-legacy'), wave: null });
  assert.equal(wave.waveRangeMul(), 0.5);
  assert.equal(legacy.waveRangeMul(), 1);
});

test('打击感可见性：hitStopK 真正接入渲染，冲击环与白闪过肉眼阈值', () => {
  const feel = fs.readFileSync(path.join(ROOT, 'combat-feel.js'), 'utf8');
  // 上一版 hitStopK 定义了却没人用，是"没有效果"的根因之一。
  assert.match(arena, /this\._feel\.hitStopK \* 0\.05/, '渲染层必须用 hitStopK 做顿帧顶一下');
  assert.match(feel, /globalCompositeOperation = 'lighter'/);
  assert.match(feel, /this\.hitStopK \* 0\.10/, '顿帧必须有屏幕暖白闪');
  assert.match(feel, /this\.reduced \? 0\.12 : \(big \? 0\.42 : 0\.34\)/, '命中环寿命必须够长');
  assert.match(feel, /0\.52, 'kill'/, '击杀环寿命必须够长');
});

test('冲击环半径必须有限：r0 漏初始化会让 Canvas 静默不画（无特效根因）', () => {
  const f = new CombatFeel();
  f.note({ hits: 0, kills: 0, enemies: [], player: { x: 0, y: 0 } });
  f.note({
    hits: 1, kills: 0,
    enemies: [{ x: 10, y: 20, r: 13, hitT: 0.1, dead: false }],
    player: { x: 0, y: 0 },
  });
  assert.equal(f.rings.length, 1, '命中应生成一个冲击环');
  const ring = f.rings[0];
  assert.ok(Number.isFinite(ring.r0), 'r0 必须是有限数，不能是 undefined/NaN');
  assert.ok(ring.r1 > ring.r0, '冲击环必须向外扩散');

  const radii = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, stroke() {},
    arc(_x, _y, r) { radii.push(r); },
    set lineCap(_v) {}, set strokeStyle(_v) {}, set globalAlpha(_v) {},
    set lineWidth(_v) {}, set globalCompositeOperation(_v) {},
  };
  f.draw(ctx);
  assert.ok(radii.length >= 2, '应画外晕与锋线两层');
  assert.ok(radii.every(Number.isFinite), `Canvas 收到了非法半径：${radii.join(',')}`);
});

test('割草小怪不震动：小怪命中/击杀不顿帧，精英/Boss 才震', () => {
  const feelSrc = fs.readFileSync(path.join(ROOT, 'combat-feel.js'), 'utf8');
  assert.match(feelSrc, /if \(!this\.reduced && bigHit\)/, '顿帧必须只对大目标生效');

  const f = new CombatFeel();
  f.note({ hits: 0, kills: 0, enemies: [], player: { x: 0, y: 0 } });
  f.note({
    hits: 2, kills: 2,
    enemies: [
      { x: 0, y: 0, r: 11, hitT: 0.1, dead: false },
      { x: 20, y: 0, r: 12, hitT: 0.1, dead: false },
    ],
    deaths: [
      { x: 0, y: 0, r: 11, elite: false },
      { x: 20, y: 0, r: 12, elite: false },
    ],
    player: { x: 0, y: 0 },
  });
  assert.equal(f.hitStop, 0, '连杀小怪不得触发整场缩放抖动');
  assert.ok(f.rings.length >= 4, '小怪仍必须有命中/击杀冲击环');
  assert.ok(f.warm > 0, '小怪击杀仍必须有暖光');

  const g = new CombatFeel();
  g.note({ hits: 0, kills: 0, enemies: [], player: { x: 0, y: 0 } });
  g.note({
    hits: 1, kills: 1,
    enemies: [{ x: 0, y: 0, r: 28, hitT: 0.1, elite: true, dead: false }],
    deaths: [{ x: 0, y: 0, r: 28, elite: true }],
    player: { x: 0, y: 0 },
  });
  assert.ok(g.hitStop > 0, '精英/Boss 击杀仍要有顿帧');
  assert.ok(g.hitStopK > 0, '顿帧强度必须可读');
});

test('缓存版本：本轮改了 JS/CSS，SW 必须 bump 到 wild-v6', () => {
  const sw = fs.readFileSync(path.join(ROOT, '..', 'sw.js'), 'utf8');
  assert.match(sw, /var VERSION = 'wild-v6'/);
});

test('打击感层在真实 core 命中时确实生成冲击环/暖光/充能（小怪不顿帧）', async () => {
  const { ArenaCore } = await import('./arena.js');
  const { Rng } = await import('./rng.js');
  const core = new ArenaCore({ rng: new Rng('feel-real'), wave: { mode: '20' } });
  const f = new CombatFeel();
  f.note(core);                       // 基线帧
  let maxRings = 0, maxWarm = 0, maxCharge = 0;
  for (let i = 0; i < 600 && !core.done; i++) {
    if (core.pendingUpgrade) { core.chooseUpgrade(0); continue; }
    if (core.wd && core.wd.phase === 'shop') { core.wd.nextWave(); continue; }
    core.step(0.05, { x: 0, y: 0 });
    f.note(core);
    f.step(0.05);
    maxRings = Math.max(maxRings, f.rings.length);
    maxWarm = Math.max(maxWarm, f.warm);
    maxCharge = Math.max(maxCharge, f.charge);
  }
  assert.ok(core.hits > 0, '真实 core 应产生命中');
  assert.ok(maxRings > 0, '冲击环必须真的生成');
  assert.ok(maxWarm > 0, '击杀暖光必须真的生成');
  assert.ok(maxCharge > 0, '连杀充能必须真的累积');
});
