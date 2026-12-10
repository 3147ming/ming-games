/**
 * 波次模式“土豆兄弟化”局部机制守护测试（node --test）
 * 覆盖：固定竞技场、边界出生、波末经济与结转率，以及旧连续局不受影响。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WAVE_ARENA,
  waveArenaHalf,
  clampToWaveArena,
  waveEndMaterials,
  CARRY_KEEP,
  WAVE_GEM_MAGNET,
  WAVE_WEAPONS,
  weaponGoodById,
  weaponBaseOf,
  WAVE_STATS,
  WAVE_ITEMS,
  WAVE_CHARS,
  WAVE_PERKS,
  perkById,
  WAVE_MUTATORS,
  rollWaveMutator,
  waveMutatorById,
  killMaterialRate,
  waveWeights,
} from './wave-config.js';
import { ArenaCore, WAVE_ENEMY_TYPES, typeOf } from './arena.js';
import { WaveDirector } from './wave-director.js';
import { Rng } from './rng.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const arenaSrc = fs.readFileSync(path.join(here, 'arena.js'), 'utf8');
const directorSrc = fs.readFileSync(path.join(here, 'wave-director.js'), 'utf8');

test('固定竞技场尺寸与边界夹紧可用', () => {
  const h = waveArenaHalf();
  assert.equal(h.x, WAVE_ARENA.W / 2 - WAVE_ARENA.WALL);
  assert.equal(h.y, WAVE_ARENA.H / 2 - WAVE_ARENA.WALL);

  assert.deepEqual(clampToWaveArena(9999, -9999, 0), { x: h.x, y: -h.y });
  const withR = clampToWaveArena(-9999, 9999, 20);
  assert.equal(withR.x, -h.x + 20);
  assert.equal(withR.y, h.y - 20);
});

test('波次模式出生点在玩家周围环形，且不会落到墙外', () => {
  const core = Object.create(ArenaCore.prototype);
  core.waveMode = true;
  core.player = { x: 0, y: 0, r: 12 };
  const h = waveArenaHalf();

  // ★ 新口径（用户反馈「没有特效」后改）：怪从玩家周围 230~330px 环形出生，
  //   2~3 秒进入削半后的 120px 射程；旧实现贴场地边缘 500+px，11.7 秒才 5 次命中。
  const right = core.waveSpawnOffset(0, 360);
  assert.ok(right.dx >= 230 && right.dx <= 330, `出生环半径异常：${right.dx}`);
  assert.ok(right.dx <= h.x, `右侧出生越界：${right.dx}`);
  assert.ok(Math.abs(right.dy) < 1);

  // 玩家贴右边、朝外刷怪时，出生点被夹回场地内（不能再落到墙外）。
  core.player.x = h.x - 4;
  const outward = core.waveSpawnOffset(0, 360);
  const p = clampToWaveArena(core.player.x + outward.dx, core.player.y + outward.dy, 14);
  assert.ok(Math.abs(p.x) <= h.x + 1e-6);
  assert.ok(Math.abs(p.y) <= h.y + 1e-6);
});

test('波末经济与未拾取结转率按校准值执行', () => {
  assert.equal(waveEndMaterials(1, { harvest: 0 }), 32);
  assert.equal(waveEndMaterials(20, { harvest: 0 }), 222);
  assert.equal(CARRY_KEEP, 0.5, '漏捡仍全额结转会把商店经济冲垮');
});

test('击杀材料按波分段递减，避免后期材料洪水（阶段14经济校准）', () => {
  // 前 4 波 1:1 保起步（历史教训：一刀切压低会死亡螺旋）
  assert.equal(killMaterialRate(1), 1);
  assert.equal(killMaterialRate(4), 1);
  // 中期收紧
  assert.equal(killMaterialRate(5), 0.7);
  assert.equal(killMaterialRate(8), 0.7);
  assert.equal(killMaterialRate(9), 0.5);
  assert.equal(killMaterialRate(12), 0.5);
  // 13 波后最紧
  assert.equal(killMaterialRate(13), 0.35);
  assert.equal(killMaterialRate(20), 0.35);
  // 严格单调不增
  let prev = Infinity;
  for (let w = 1; w <= 20; w++) {
    const r = killMaterialRate(w);
    assert.ok(r <= prev, `第 ${w} 波折算率反弹：${r} > ${prev}`);
    prev = r;
  }
});

test('onPickup 使用分段折算率而非硬编码 1:1', () => {
  assert.match(directorSrc, /killMaterialRate,?\s*\}?\s*from '\.\/wave-config\.js'/,
    'wave-director 未 import killMaterialRate');
  assert.match(directorSrc, /const rate = killMaterialRate\(this\.wave\)/,
    'onPickup 仍在用固定折算率，材料洪水会回来');
  assert.doesNotMatch(directorSrc, /const rate = 1;/,
    '不应残留 1:1 固定折算率');
});

test('旧连续局的无界地图逻辑保留，波次模式才启用边界', () => {
  assert.match(arenaSrc, /if \(this\.waveMode\)[\s\S]{0,220}clampToWaveArena\(/, '玩家边界夹紧未接线');
  assert.match(arenaSrc, /this\.waveMode \? this\.waveSpawnOffset\(/, '波次刷怪未走边缘出生');
  assert.match(arenaSrc, /_clampWaveCam\(/, '相机没有跟随固定竞技场');
  assert.match(arenaSrc, /_renderWaveBoundary\(ctx\)/, '竞技场边界未渲染');
  assert.match(arenaSrc, /阶段 4-1：位移\*\*不再 clamp\*\*/, '旧模式无界地图注释丢失');
});

test('波次模式起手拾取半径 90，旧连续局仍是 280', () => {
  assert.equal(WAVE_GEM_MAGNET, 90, '固定竞技场里 280 等于全场自动吸宝石');
  const core = new ArenaCore({ rng: new Rng('magnet'), wave: { mode: '20' } });
  assert.equal(core.magnet, 90, 'WaveDirector 未覆盖起手拾取半径');
  const legacy = new ArenaCore({ rng: new Rng('magnet'), wave: null });
  assert.equal(legacy.magnet, 280, '旧连续局口径被污染');
});

test('波次武器池扩到 16 把，进阶型号映射回 6 个底层机制', () => {
  assert.equal(WAVE_WEAPONS.length, 16, '货架只有 12 把武器仍然谈不上 build 多样性');
  const ids = WAVE_WEAPONS.map((w) => w.id);
  assert.equal(new Set(ids).size, ids.length, '武器 id 有重复');
  const bases = new Set(WAVE_WEAPONS.map((w) => weaponBaseOf(w.id)));
  assert.deepEqual([...bases].sort(), ['laser', 'mist', 'orbit', 'projectile', 'sentry', 'sword']);
  for (const w of WAVE_WEAPONS) {
    assert.equal(weaponGoodById(w.id), w);
    assert.ok(w.label && w.desc && w.cost > 0, `${w.id} 缺少展示字段`);
  }
  assert.equal(weaponBaseOf('railgun'), 'laser');
  assert.equal(weaponBaseOf('smg'), 'projectile');
  assert.equal(weaponBaseOf('unknown'), 'unknown');
});

test('战斗中经验满只排队，波末倒计时结束后才弹升级，选完才进商店', () => {
  const core = new ArenaCore({ rng: new Rng('wave-upgrade'), wave: { mode: '20' } });
  assert.equal(core.waveMode, true);

  // 战斗中经验满：只排队，绝不弹窗
  core.xp = core.xpToLevel + 1;
  core.wd.queueLevelUps();
  assert.equal(core.pendingUpgrade, null, '战斗中弹窗会打断走位，必须延到波末');
  assert.equal(core.wd.pendingLevels, 1);
  assert.equal(core.level, 1, '等级应在排队时就结算，避免连升门槛错位');

  // 波末倒计时结束：先弹升级
  core.wd.endWave();
  assert.ok(core.pendingUpgrade, '波末应先弹出升级选择');
  assert.equal(core.wd.phase, 'battle', '选升级期间商店还没开');

  // 选完 → 才进商店
  assert.equal(core.chooseUpgrade(0), true);
  assert.equal(core.pendingUpgrade, null);
  assert.equal(core.wd.pendingLevels, 0);
  assert.equal(core.wd.phase, 'shop', '升级选完才允许进波间商店');
});

test('连升攒 3 级，波末逐张弹完才开商店', () => {
  const core = new ArenaCore({ rng: new Rng('wave-multi'), wave: { mode: '20' } });
  core.xp = core.xpNeed(0) + core.xpNeed(1) + core.xpNeed(2) + 1;
  core.wd.queueLevelUps();
  assert.equal(core.wd.pendingLevels, 3);
  assert.equal(core.pendingUpgrade, null);

  core.wd.endWave();
  for (let i = 3; i > 0; i--) {
    assert.ok(core.pendingUpgrade, `第 ${4 - i} 张升级牌应弹出`);
    assert.equal(core.wd.phase, 'battle');
    core.chooseUpgrade(0);
    assert.equal(core.wd.pendingLevels, i - 1);
  }
  assert.equal(core.wd.phase, 'shop');
});

test('购买/卖出进阶武器按 base 开关底层机制', () => {
  const core = new ArenaCore({ rng: new Rng('wave-buy'), wave: { mode: '20' } });
  const d = core.wd;
  d.phase = 'shop';
  d.materials = 9999;
  d.shop = [{
    kind: 'weapon', id: 'smg', label: '连弩', desc: '', tag: 'ranged',
    rarity: 'common', cost: 1, locked: false, sold: false,
  }];
  assert.equal(d.buy(0), true);
  assert.equal(core.weapons.projectile, true, '连弩应开启投射物底层机制');
  assert.equal(core.weapons.smg, undefined, '不应写入不存在的底层武器 id');
  assert.ok(core.gUpMul > 1, '进阶型号 pow 应折算进伤害乘区');

  d.shop = [];
  // 流浪者起始就带一把投射物，所以卖掉连弩后底层机制仍要开着。
  assert.ok(d.sellSlot(1) > 0, '先卖掉连弩');
  assert.equal(core.weapons.projectile, true, '还有一把投射物在，机制不能关');
  assert.ok(d.sellSlot(0) > 0, '再卖掉初始投射物');
  assert.equal(core.weapons.projectile, false, '同 base 全卖光才关闭机制');
});

test('gainXp 走排队路径，不再直接调用 openUpgrade', () => {
  assert.match(arenaSrc, /if \(this\.waveMode\) \{[\s\S]{0,240}queueLevelUps\(\)/,
    'gainXp 未把升级改为排队');
});

test('同类武器合成升阶写入 fusionFlash 高光提示（纯展示，不碰数值）', () => {
  // 收割者起始是毒雾而非投射物，才能干净地测「首把=新槽 / 第二把=合成」。
  const core = new ArenaCore({ rng: new Rng('wave-fusion'), wave: { mode: '20', char: 'harvester' } });
  const d = core.wd;
  d.phase = 'shop';
  d.materials = 9999;
  const mkGood = (rarity) => ({
    kind: 'weapon', id: 'projectile', label: '投射物', desc: '', tag: 'ranged',
    rarity, cost: 1, locked: false, sold: false,
  });
  // 第一次买：新槽，不应触发合成高光
  d.shop = [mkGood('common')];
  assert.equal(d.fusionFlash, null, '首把武器不是合成');
  assert.equal(d.buy(0), true);
  assert.equal(d.fusionFlash, null, '新槽不算合成');
  const slotsBefore = d.slots.length;
  // 第二次买同类同稀有度：合成升阶，应写入 fusionFlash
  d.shop = [mkGood('common')];
  assert.equal(d.buy(0), true);
  assert.equal(d.slots.length, slotsBefore, '合成不占新槽');
  const fused = d.slots.find((s) => s.id === 'projectile');
  assert.equal(fused.rarity, 1, '稀有度应升一阶');
  assert.ok(d.fusionFlash && d.fusionFlash.label === '投射物', '合成应写入高光提示');
  assert.equal(d.fusionFlash.rarityLabel, '精良');
  assert.equal(d.fusionFlash.stars, '★★');
  assert.ok(d.fusionFlash.color, '应带稀有度颜色');
});

test('商店 UI 渲染合成高光并在读取后清空，避免跨波残留', () => {
  const uiSrc = fs.readFileSync(path.join(here, 'wave-ui.js'), 'utf8');
  assert.match(uiSrc, /class="ws-fusion"/, '商店面板未渲染合成高光条');
  assert.match(uiSrc, /d\.fusionFlash = null/, 'UI 读取后未清空，提示会跨波残留');
  const cssSrc = fs.readFileSync(path.join(here, '..', 'styles.css'), 'utf8');
  assert.match(cssSrc, /\.ws-fusion\s*\{/, '缺少合成高光样式');
  assert.match(cssSrc, /prefers-reduced-motion/, '合成动画未尊重减少动态偏好');
});

test('精英波奖励选完继续打，不消耗待升级次数也不误开商店', () => {
  const core = new ArenaCore({ rng: new Rng('wave-elite'), wave: { mode: '20' } });
  const d = core.wd;
  core.xp = core.xpToLevel + 1;
  d.queueLevelUps();
  assert.equal(d.pendingLevels, 1);

  core.openUpgrade({ reason: 'elite' });
  assert.equal(core.pendingUpgradeKind, 'elite');
  core.chooseUpgrade(0);
  assert.equal(core.pendingUpgrade, null);
  assert.equal(d.phase, 'battle', '波内精英奖励选完应继续战斗，不能开商店');
  assert.equal(d.pendingLevels, 1, '精英奖励不能消耗波末待升级次数');

  // 波末升级仍要正常弹出并进商店
  d.endWave();
  assert.ok(core.pendingUpgrade);
  core.chooseUpgrade(0);
  assert.equal(d.phase, 'shop');
});

test('出生红圈预警：波次模式怪先亮红圈且不可被索敌/伤害，旧连续局无预警', () => {
  const wave = new ArenaCore({ rng: new Rng('warn-wave'), wave: { mode: '20' } });
  const legacy = new ArenaCore({ rng: new Rng('warn-legacy'), wave: null });
  wave.spawnEnemy();
  legacy.spawnEnemy();
  const e = wave.enemies[0];
  assert.ok(e.warnT > 0, '波次模式出生应有红圈预警倒计时');
  assert.ok(arenaSrc.includes('SPAWN_WARN'), '红圈时长必须是具名常量');
  assert.equal(legacy.enemies[0].warnT, 0, '旧连续局行为逐位不变');

  // 预警期：不可索敌、不可吃伤害（任何来源都打不到）
  assert.equal(wave.nearestEnemy(Infinity), null, '预警期怪不应被索敌');
  const hitsBefore = wave.hits;
  wave.applyHit(e, 999, null, true);
  assert.equal(wave.hits, hitsBefore, '预警期怪不应吃到伤害');
  assert.equal(e.dead, false);

  // 预警结束后正常现身
  for (let i = 0; i < 20; i++) wave.step(0.05, { x: 0, y: 0 });
  assert.equal(e.warnT, 0, '预警倒计时应走完');
  const hitsAfter = wave.hits;
  wave.applyHit(e, 1, null, true);
  assert.equal(wave.hits, hitsAfter + 1, '现身后应能正常命中');
});

test('内容池扩容：属性、道具、武器、角色、怪物词缀都有真实新增项', () => {
  assert.ok(WAVE_STATS.length >= 24, '属性仍只有 20 条，升级选项很快重复');
  assert.ok(WAVE_ITEMS.length >= 16, '商店道具仍只有 8 件');
  assert.ok(WAVE_WEAPONS.length >= 16, '武器货架仍太窄');
  assert.ok(WAVE_CHARS.length >= 10, '角色仍只有 6 个');
  assert.ok(WAVE_MUTATORS.length >= 4, '波次专属怪物词缀缺失');

  for (const [name, list] of [
    ['属性', WAVE_STATS], ['道具', WAVE_ITEMS], ['武器', WAVE_WEAPONS],
    ['角色', WAVE_CHARS], ['词缀', WAVE_MUTATORS],
  ]) {
    const ids = list.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length, `${name} id 有重复`);
  }
  assert.ok(WAVE_STATS.some((s) => s.id === 'killHeal'), '缺少嗜血属性');
  assert.ok(WAVE_ITEMS.some((s) => s.id === 'i_killheal'), '缺少吸血牙道具');
  assert.ok(WAVE_CHARS.some((c) => c.id === 'alchemist' && c.perk === 'killHeal'), '缺少机制型角色');
  assert.ok(WAVE_WEAPONS.some((w) => w.id === 'shardgun' && w.shots === 2), '缺少多弹武器');
  assert.ok(WAVE_MUTATORS.every((m) => m.label && m.color), '怪物词缀缺少可辨识信息');
});

test('嗜血：击杀立即回血；吸血仍只回一次，旧连续局默认 0', () => {
  const wave = new ArenaCore({ rng: new Rng('killheal-wave'), wave: { mode: '20' } });
  wave.hp = 40;
  wave.killHeal = 2;
  wave.lifesteal = 0;
  const e = wave.makeEnemy('normal', wave.player.x + 40, wave.player.y, 0, false);
  e.warnT = 0;
  wave.applyHit(e, 999, null, true, 'projectile');
  assert.equal(wave.hp, 42, '嗜血没有在击杀入口兑现');

  const legacy = new ArenaCore({ rng: new Rng('killheal-legacy'), wave: null });
  assert.equal(legacy.killHeal, 0, '旧连续局不能被波次机制污染');
});

test('散射铳：额外弹道真正打出来，且只作用于波次模式', () => {
  const wave = new ArenaCore({ rng: new Rng('shots-wave'), wave: { mode: '20' } });
  const e = wave.makeEnemy('normal', wave.player.x + 50, wave.player.y, 0, false);
  e.warnT = 0;
  wave.enemies = [e];
  wave.waveShotBonus = 0;
  wave.fireVolley();
  assert.equal(wave.projectiles.length, 1);

  wave.projectiles.length = 0;
  wave.waveShotBonus = 1;
  wave.fireVolley();
  assert.equal(wave.projectiles.length, 2, '散射铳的 +1 弹道没有生效');

  const legacy = new ArenaCore({ rng: new Rng('shots-legacy'), wave: null });
  const le = legacy.makeEnemy('normal', legacy.player.x + 50, legacy.player.y, 0, false);
  le.warnT = 0;
  legacy.enemies = [le];
  legacy.waveShotBonus = 99;
  legacy.fireVolley();
  assert.equal(legacy.projectiles.length, 1, '旧连续局弹道口径被污染');
});

test('波次怪物词缀：按波解锁、可复现；钢壳减伤与爆裂反伤真实生效', () => {
  assert.equal(rollWaveMutator(4, 318), null, '词缀不应在第 5 波前出现');
  const blink = rollWaveMutator(14, 317);
  assert.ok(blink && blink.id === 'blink', '第 14 波应解锁闪袭且结果可复现');
  assert.equal(waveMutatorById('blink'), blink);
  assert.equal(rollWaveMutator(14, 317).id, 'blink', '同种子必须得到同词缀');

  const wave = new ArenaCore({ rng: new Rng('mut-wave'), wave: { mode: '20' } });
  wave.hp = 80;
  wave.invulnT = 0;
  const legacy = new ArenaCore({ rng: new Rng('mut-legacy'), wave: null });
  const le = legacy.makeEnemy('normal', 100, 0, 0, false);
  assert.equal(le.mut, undefined, '旧连续局不能出现波次词缀');

  const bul = wave.makeEnemy('normal', wave.player.x + 200, wave.player.y, 0, false);
  bul.warnT = 0; bul.mut = 'bulwark'; bul.plateHits = 0; bul.plateBroken = false; bul.shield = 0;
  const hpBefore = bul.hp;
  wave.applyHit(bul, 10, null, false, 'projectile');
  assert.ok(hpBefore - bul.hp <= 10 * (1 - 0.4) + 1e-6, '钢壳没有减免前 4 次伤害');
  assert.equal(bul.plateHits, 1);

  const vol = wave.makeEnemy('normal', wave.player.x + 30, wave.player.y, 0, false);
  vol.warnT = 0; vol.mut = 'volatile';
  const playerHpBefore = wave.hp;
  wave.killEnemy(vol, 1, null, 'projectile');
  assert.ok(wave.hp < playerHpBefore, '爆裂怪近身死亡应波及玩家');
  assert.ok(arenaSrc.includes('汲血') && arenaSrc.includes('闪袭'), '词缀行为没有接入战斗层');
});

test('波次专属怪种：两种新怪按波解锁，旧连续局权重表永不出现', () => {
  assert.equal(Object.keys(WAVE_ENEMY_TYPES).length, 2, '应有两种波次专属基础怪种');
  for (const k of ['charger', 'bomber']) {
    const t = WAVE_ENEMY_TYPES[k];
    assert.ok(t && t.id === k && t.label && t.color, `${k} 字段不完整`);
    assert.equal(typeOf(k), t, `${k} 必须能被渲染层 typeOf() 统一查到`);
    assert.ok(t.speed > 0 && t.hp > 0 && t.r > 0, `${k} 基础数值非法`);
  }
  assert.equal(waveWeights(4).charger, undefined, '突刺者不应早于第 5 波');
  assert.ok(waveWeights(5).charger > 0, '第 5 波应解锁突刺者');
  assert.equal(waveWeights(8).bomber, undefined, '爆囊虫不应早于第 9 波');
  assert.ok(waveWeights(9).bomber > 0, '第 9 波应解锁爆囊虫');

  const legacy = new ArenaCore({ rng: new Rng('legacy-kind'), wave: null });
  const lw = legacy.wave();
  assert.ok(!('charger' in lw.w) && !('bomber' in lw.w), '旧连续局权重表不得含新怪种');
  assert.ok(arenaSrc.includes('WAVE_ENEMY_TYPES'), '新怪种必须接入 arena 类型解析');
});

test('突刺者：蓄力方向定死，冲刺沿原方向，硬直期给玩家输出窗口', () => {
  const wave = new ArenaCore({ rng: new Rng('charger-fsm'), wave: { mode: '20' } });
  const e = wave.makeEnemy('charger', wave.player.x + 150, wave.player.y, 0, false);
  e.warnT = 0;
  assert.equal(e.chargeState, 'idle');

  // 150px < 触发距离 210 → 第一步进入蓄力，冲刺方向锁死为朝左(-1,0)
  wave.stepCharger(e, -1, 0, 150, 0.05);
  assert.equal(e.chargeState, 'windup');
  assert.equal(e.chargeUX, -1, '冲刺方向必须在蓄力入口定死');
  const x0 = e.x;
  wave.stepCharger(e, 1, 0, 150, 0.05);
  assert.equal(e.x, x0, '蓄力期不得移动 —— 玩家必须有时间侧移躲开');

  // 蓄力满 → 冲刺；此刻故意传入反向，验证不会被改写（否则就是"无法反应的追踪偷袭"）
  for (let i = 0; i < 12; i++) wave.stepCharger(e, 1, 0, 150, 0.05);
  assert.equal(e.chargeState, 'dash');
  const x1 = e.x;
  wave.stepCharger(e, 1, 0, 150, 0.05);
  assert.ok(e.x < x1, '冲刺必须沿定死方向，不能被临时传入的反向覆盖');

  for (let i = 0; i < 8; i++) wave.stepCharger(e, -1, 0, 150, 0.05);
  assert.equal(e.chargeState, 'recover');
  const x2 = e.x;
  wave.stepCharger(e, -1, 0, 150, 0.05);
  assert.equal(e.x, x2, '硬直期不动 —— 这是玩家稳定输出窗口');
  // 硬直结束后：玩家还在触发距离内会立刻重新蓄力；拉开距离才回追击态。
  for (let i = 0; i < 12; i++) wave.stepCharger(e, -1, 0, 150, 0.05);
  assert.equal(e.chargeState, 'windup', '玩家仍在 210px 内应重新蓄力（持续压迫）');
  // 重新蓄力后要走完整轮（蓄力10+冲刺6+硬直9 步），给足 40 帧再断言
  for (let i = 0; i < 40; i++) wave.stepCharger(e, -1, 0, 300, 0.05);
  assert.equal(e.chargeState, 'idle', '玩家拉开距离后应回到追击态');
});

test('爆囊虫：近身击杀波及玩家，远处击杀不伤（给预判射击正反馈）', () => {
  const wave = new ArenaCore({ rng: new Rng('bomber-blast'), wave: { mode: '20' } });
  wave.hp = 90; wave.invulnT = 0;
  const near = wave.makeEnemy('bomber', wave.player.x + 20, wave.player.y, 0, false);
  near.warnT = 0;
  const hp0 = wave.hp;
  wave.killEnemy(near, 1, null, 'projectile');
  assert.ok(wave.hp < hp0, '近距离击杀爆囊虫应波及玩家');
  assert.equal(near.dead, true);

  const far = wave.makeEnemy('bomber', wave.player.x + 400, wave.player.y, 0, false);
  far.warnT = 0;
  wave.invulnT = 0;
  const hp1 = wave.hp;
  wave.killEnemy(far, 1, null, 'projectile');
  assert.equal(wave.hp, hp1, '远处击杀不应伤玩家 —— 提前点掉要有正反馈');
  assert.ok(arenaSrc.includes('WAVE_BOMBER_R') && arenaSrc.includes("e.kind === 'bomber'"),
    '自爆行为没有接入击杀结算');
});

test('角色机制被动：10 个角色全有真实生效的 perk，不再只是数值换皮', () => {
  assert.ok(WAVE_PERKS.steady && WAVE_PERKS.iron && WAVE_PERKS.swift, '三种基础被动必须在表中');
  assert.equal(WAVE_CHARS.length, 10);
  for (const ch of WAVE_CHARS) {
    assert.ok(ch.perk, `${ch.label} 缺 perk —— 仍是纯数值换皮`);
    assert.ok(perkById(ch.perk), `${ch.label} 的 perk ${ch.perk} 未在表中定义`);
    assert.ok(ch.desc && ch.desc.length > 6, `${ch.label} 文案过短`);
  }

  // 行为级：每条被动真的落到 core 字段上（不是只写在表里）
  const mk = (id) => {
    const core = new ArenaCore({ rng: new Rng('perk-' + id), wave: { mode: '20' } });
    const wd = new WaveDirector(core, { seed: 'perk-' + id, char: id });
    return { core, wd };
  };
  // 基准：不带任何 perk 的纯 wave core（直接 new，不经 director），避免自比恒真
  const bare = new ArenaCore({ rng: new Rng('perk-bare'), wave: { mode: '20' } });
  const baseMagnet = WAVE_GEM_MAGNET;   // director 会把 magnet 统一压到这个值
  // 稳健：生命回复
  assert.ok(mk('wanderer').core.regenRate > bare.regenRate, '稳健应给生命回复');
  // 铁壁：护甲
  assert.ok(mk('bulwark').core.armor >= bare.armor + 2, '铁壁应给护甲 +2');
  // 疾锋：暴击
  assert.ok(mk('gale').core.critRate > bare.critRate, '疾锋应给暴击率');
  // 手气：经验倍率
  assert.ok(mk('gambler').core.xpMul > bare.xpMul, '手气应给经验加成');
  // 贪婪：经验 + 收获
  assert.ok(mk('harvester').core.xpMul > bare.xpMul, '贪婪应给经验加成');
  // 专注：暴击 + 暴伤
  assert.ok(mk('onearm').core.critRate > bare.critRate, '专注应给暴击率');
  // 会心：暴击 + 暴伤
  assert.ok(mk('duelist').core.critMul > bare.critMul, '会心应给暴击伤害');
  // 荆棘：护甲 + 反伤
  assert.ok(mk('warden').core.thorn > bare.thorn, '荆棘应给反伤');
  // 拾荒：拾取范围
  assert.ok(mk('scavenger').core.magnet > baseMagnet, '拾荒应给拾取范围');
  // ★ 关键回归：炼金师 magnet+50 曾被 WAVE_GEM_MAGNET 覆盖（说了没生效）
  const alc = mk('alchemist');
  assert.ok(alc.core.magnet > baseMagnet + 40, '炼金师拾取范围被动被覆盖了');
  assert.ok(alc.core.killHeal > bare.killHeal, '炼金师应带回血被动');

  // 旧连续局不吃任何波次角色 perk
  const legacy = new ArenaCore({ rng: new Rng('perk-legacy'), wave: null });
  assert.equal(legacy.killHeal, 0);
  assert.equal(legacy.thorn, 0);
});
