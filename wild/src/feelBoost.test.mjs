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
  assert.match(arena, /this\._feel\.note\(this\.core\); this\._feel\.step\(dt\)/);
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
  assert.match(arena, /if \(c\.waveMode\) \{\s*this\.cam\.x = 0; this\.cam\.y = 0/,
    '波次模式相机必须锁定场地中心，否则缩放会把画面推走');
  assert.match(arena, /ctx\.translate\(w \/ 2 \+ this\._shakeX \* zoom[\s\S]{0,120}ctx\.scale\(zoom, zoom\)/,
    '世界层必须先居中再 scale');
  assert.match(arena, /const cvw = w \/ zoom, cvh = h \/ zoom/,
    '剔除边界必须按缩放后的可见世界范围放大，否则可见的怪被误剔');
});
