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

test('画面完成度：宽屏媒体查询放宽设备框并给侧翼主题背景', () => {
  assert.match(css, /@media \(min-width: 520px\)/);
  const block = css.slice(css.indexOf('@media (min-width: 520px)'));
  assert.match(block, /max-width: 900px/, '宽屏应放宽到 900px，不再是 460px 竖带');
  assert.match(block, /repeating-linear-gradient/, '侧翼应有主题纹理，不是纯黑');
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
