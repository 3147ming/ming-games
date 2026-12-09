// WILD 入口：标题页 → 开局 → 结算 → 再来一局
//
// 开发用 URL 参数（都不影响默认玩法）：
//   ?seed=XXX     指定种子（同种子同结果，用于复现某局）
//   ?dbg=1        画布左下角打印输入/帧率/手感读数
//   ?pilot=1      开启自动驾驶员（演示 / 无人值守跑满一局）
//   ?speed=N      开局局内倍速初值（N ∈ 0.5/1/2/3；非法值回落 1x；游戏内可用按钮/V 键切换）
//   ?t=SECONDS   开局先快进 SECONDS 秒（配合 ?pilot=1 用于"直接看后期满屏怪"）

import { Arena, ARENA, GAME_SPEEDS, ENEMY_TYPES, BOSS_TYPES, BOSS_ORDER } from './arena.js';
import { Rng, makeSeed } from './rng.js';
import { pilotDriver } from './pilot.js';
import { loadMeta, awardSouls, heroCatalog, selectHero, unlockHero,
  growthCatalog, buyGrowth, canRebirth, doRebirth, totalLevels, rebirthMul, titleOf as rebirthTitle,
  skinCatalog, selectSkin, loadoutCatalog, selectLoadout } from './meta.js';
import { heroById, CLASS_PASSIVES, WEAPONS, offerById, evoById, EVOLUTIONS } from './content.js';
import { loadBest, bestLines, submitRun, toNextGrade, scoreParts, gradeOf, scoreOf } from './best.js';
import { loadChallenge, submitChallenge, challengeSeed } from './challenge.js';
import { loadCodex, mergeCodex } from './codex.js';
import { SKINS } from './skins.js';
import { loadAccount, setName, submitRun as submitAccount, titleOf } from './account.js';
import { settleRun, dailyBoard, achievementBoard, loadDaily, DAILY_COUNT, streakOf } from './daily.js';
import { Sfx, Haptic } from './sfx.js';
import { createBgm, moodFromRunState } from './bgm.js';
import { BGM_MANIFEST } from './bgm-manifest.js';
// 音频设置：主音量 + 静音的读/写/校验（纯逻辑，可无头单测）。播放层只管"把值变成增益"。
import { createAudioSettings, bgmGain, toPercent, fromPercent } from './audio-settings.js';
import { WAVE_CHARS, DANGERS, DANGER_SOUL_MUL } from './wave-config.js';
// 波次模式自己的纪录（最高波次）；与旧 best.v1 分账，互不污染。
import { loadWaveBest, submitWaveBest, waveBestLine } from './wave-best.js';

const params = new URLSearchParams(location.search);
/** 安全获取 localStorage：沙箱 iframe / 禁用存储的浏览器里，读取 window.localStorage
 *  这个 getter 本身就会抛 SecurityError。若直接把 localStorage 当实参传给存档模块，
 *  参数求值发生在模块内部 try/catch 之外，会打断结算页渲染。这里统一兜住。 */
const safeStore = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const stage = document.getElementById('stage');
const titleMeta = document.getElementById('title-meta');
const metaPanel = document.getElementById('meta-panel');
const resTitle = document.getElementById('res-title');
const resSub = document.getElementById('res-sub');
const resStats = document.getElementById('res-stats');
const resSouls = document.getElementById('res-souls');
const bestPanel = document.getElementById('best-panel');
const challengePanel = document.getElementById('challenge-panel');
const dailyPanel = document.getElementById('daily-panel');
const achPanel = document.getElementById('ach-panel');
const codexPanel = document.getElementById('codex-panel');
const resGrade = document.getElementById('res-grade');
const resGradeLt = document.getElementById('res-grade-lt');
const resGradeSc = document.getElementById('res-grade-sc');
const resRecord = document.getElementById('res-record');
const resNext = document.getElementById('res-next');
const heroSelect = document.getElementById('hero-select');
const skinSelect = document.getElementById('skin-select');  // 阶段 6-2：皮肤选择行
const loadoutSelect = document.getElementById('loadout-select');  // 阶段 6-3：装备选择区
const acctName = document.getElementById('acct-name');
const acctTitle = document.getElementById('acct-title');
const resAccount = document.getElementById('res-account');
const resBuild = document.getElementById('res-build');      // 阶段10 · P0-4：结算复盘
const btnStart = document.getElementById('btn-start');
const btnRetry = document.getElementById('btn-retry');
const btnHome = document.getElementById('btn-home');        // 阶段10 · P0-1：结算 → 标题
const skinSum = document.getElementById('skin-sum');        // 阶段10 · P0-7：折叠摘要
const loadoutSum = document.getElementById('loadout-sum');
// 阶段11·P1-11：每日/成就/图鉴三块的折叠摘要
const dailySum = document.getElementById('daily-sum');
const achSum = document.getElementById('ach-sum');
const codexSum = document.getElementById('codex-sum');
// 音频设置面板（标题页折叠区）。缺元素时下面的渲染会自己跳过，不炸。
const audioSum = document.getElementById('audio-sum');
const audioVol = document.getElementById('audio-vol');
const audioVolVal = document.getElementById('audio-vol-val');
const audioMuteBtn = document.getElementById('audio-mute');
// 波次模式（Brotato 化）：标题页设置 + 开局配置。旧模式路径完全不变。
const btnStartWaves = document.getElementById('btn-start-waves');
const waveSum = document.getElementById('wave-sum');
const waveCharsEl = document.getElementById('wave-chars');
const waveDangersEl = document.getElementById('wave-dangers');
const waveEndlessEl = document.getElementById('wave-endless');
let waveChar = 'wanderer';
let waveDanger = 0;
let waveEndless = false;
let lastWaveOpts = null;

const usePilot = params.get('pilot') === '1';
// 阶段 9：?speed=N 现在设「开局局内倍速」初值（合法档见 GAME_SPEEDS；非法值回落 1x）。
//   旧语义（每帧补步快进）已改为游戏内倍速按钮 + V 键；tools 不读 ?speed，故改动无副作用。
const initSpeed = (() => {
  const v = Number(params.get('speed') || 1);
  return GAME_SPEEDS.includes(v) ? v : 1;
})();
// ?t 是探针/演示用的快进秒数。钳制到有限值且封顶 600s（一局上限）：
// 否则 ?t=1e309 会得到 Infinity，配合无尽波次模式（core.done 永不因通关置位）
// 会让 fastForward 的同步循环永不退出，直接把标签页主线程卡死。
const jumpSecRaw = Number(params.get('t') || 0);
const jumpSec = Number.isFinite(jumpSecRaw) ? Math.min(600, Math.max(0, jumpSecRaw)) : 0;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ============================================================
 *  B 包 · 音频升级：程序化 BGM 引擎（src/bgm.js）
 * ------------------------------------------------------------
 *  打底 = 现场合成（0 文件体积、无缝循环、可无限加时长）；关键场景可选挂 mp3
 *  （见 src/bgm-manifest.js，空对象 = 全合成；有文件才按需加载，不阻塞首屏）。
 *
 *  情绪映射全部收在 bgm.js 的 moodFromRunState（纯函数、可单测）：
 *    标题 = menu / 局内 = explore / 高波次或最后 3 分钟 = tension / Boss 在场 = boss / 结算 = settle
 * ========================================================== */

/**
 * 音频设置：**全游戏唯一的音量事实来源**。
 * 读档（含旧版 wild.muted 的迁移）、校验、持久化全在 audio-settings.js 里；
 * 本文件只做两件事：把值贴到播放层、把值画到设置面板。
 *
 * ★ 为什么必须在 createBgm 之前建：BGM 引擎的 getVolume / isMuted 是取值函数，
 *   一上来就要能读到"现在该多大声"，晚一拍就会出现起播瞬间满音量再掉下去。
 */
const audio = createAudioSettings();

const bgm = createBgm({
  // ★ BGM 与音效共用同一份设置、同一个总音量，且只乘一次：
  //   bgmGain() 已经把音量乘进 BGM 基准增益里；BGM 引擎内部不会再乘第二遍（否则是 volume²）。
  //   只静音 BGM 而音效还在响，是玩家最讨厌的"静音失灵" —— 所以两路的 mute 判定也来自同一处。
  getVolume: () => bgmGain(audio.get()),
  isMuted: () => audio.get().muted,
  manifest: BGM_MANIFEST,
  // 后端拿的是**取值函数**：AudioContext 要等用户手势才建，构造时它还不存在。
  bus: { ctxRef: () => Sfx.audioCtx(), busRef: () => Sfx.bgmBus() },
});

/**
 * 静音联动（所有入口都收敛到这里）：
 *   · 局内右上角的「音」键（arena.js）→ Sfx.setMuted → 本钩子
 *   · 标题页音频设置面板 → audio.setMuted → 订阅回调 → Sfx.setMuted → 本钩子
 * 两条路径最终都只改同一份 audio 设置，所以"面板显示开 / 实际已静音"这种分裂不会发生。
 */
Sfx.onMuteChange = (m) => {
  audio.setMuted(m);                        // 持久化 + 通知订阅者（设置面板随之重画）
  if (m) bgm.suspend(); else bgm.resume();  // 静音 = 真停振荡器（省电），不是只把音量拧到 0
};

/**
 * 设置变化 → 播放层 + 设置面板。
 * ★ 滑杆拖动的每一次 input 都会走到这里（见文件底部的接线），所以是**实时**生效：
 *   · 音效：Sfx.setVolume 直接改 _master.gain（volume × SFX_BASE，静音时由 channelGain 给 0）
 *   · BGM ：bgm.refreshVolume() 立刻 ramp 一次主总线（即使 tick 没跑到也不会有延迟）
 */
audio.subscribe((s) => {
  Sfx.setVolume(s.volume);
  Sfx.setMuted(s.muted);      // 幂等：值没变不会重复触发 onMuteChange
  bgm.refreshVolume();
  renderAudioSettings(s);
});

// 启动时把存档里的值贴到播放层。此刻 AudioContext 可能还没建（要等用户手势），
// 但 Sfx 会把音量/静音记在内部，_ensure() 建节点时直接按这两个值算增益。
Sfx.setVolume(audio.get().volume);
Sfx.setMuted(audio.get().muted);

// 诊断出口：`window.WILD_BGM.stats()` 在任何界面都能敲。为什么需要它：
// window.WILD 只在局内存在（标题页 / 结算页是 null），而那两个界面恰恰是最需要
// 排查"怎么没声"的地方 —— 与 night-shift 的 `__NS.sfx.stats()` 同一约定。
if (typeof window !== 'undefined') window.WILD_BGM = bgm;

/**
 * 当前该放什么情绪 —— 界面上唯一的状态采集点（判定规则本身在 bgm.js 里，纯函数）。
 *
 * ★ 必须读 `arena.core`：`arena` 是 Arena **包装层**（负责渲染/输入/音效转发），
 *   `wave() / bossRef / inClimax() / done` 全都在 core 上。这里的笔误曾经让
 *   `syncBgm` 每 250ms 抛一次 TypeError，BGM 永远停在 explore —— 而且**只有真浏览器
 *   跑一遍才看得见**（node 单测只测纯函数，静态检查也查不出属性挂在哪个对象上）。
 */
function bgmScene() {
  const active = (id) => {
    const el = document.getElementById(id);
    return !!(el && el.classList.contains('active'));
  };
  if (active('screen-title')) return { screen: 'title' };
  if (active('screen-result')) return { screen: 'result' };
  const c = arena && arena.core;
  return {
    screen: 'arena',
    bossAlive: !!(c && c.bossRef && !c.bossRef.dead),
    waveTier: c ? Math.max(0, ARENA.WAVES.indexOf(c.wave())) : 0,
    climax: !!(c && !c.done && c.inClimax()),
  };
}

/** 上一次真正下发的情绪（避免每 250ms 都调一次 setMood）。 */
let bgmLastMood = '';

/** 把"现在该是什么情绪"喂给引擎。整段包 try：定时器里的异常会每 4 秒刷一次控制台。 */
function syncBgm() {
  try {
    if (!bgm.started) return;
    const mood = moodFromRunState(bgmScene());
    if (mood === bgmLastMood) return;
    bgmLastMood = mood;
    bgm.setMood(mood, { fade: 0.5 });
  } catch (e) {
    if (bgmPoll !== null) stopBgmPoll();          // 出错就停轮询，别刷屏
    if (typeof console !== 'undefined') console.warn('[bgm] syncBgm 失败，已停止情绪轮询：', e);
  }
}

/** 局内轮询：Boss 出场 / 波次档位 / 高潮窗口的变化都靠它发现（250ms 一次足够）。 */
let bgmPoll = null;
function startBgmPoll() { stopBgmPoll(); bgmPoll = setInterval(syncBgm, 250); }
function stopBgmPoll() { if (bgmPoll !== null) { clearInterval(bgmPoll); bgmPoll = null; } }

/** 直接指定情绪（换界面时用，免得依赖 DOM class 的更新时机）。 */
function setBgmMood(mood) { bgmLastMood = mood; if (bgm.started) bgm.setMood(mood, { fade: 0.5 }); }

/**
 * 浏览器要求 AudioContext 必须在**用户手势**里才能出声。
 * 「进入荒野」按钮本身就是手势，但**标题页的 menu BGM 需要更早的一次手势** ——
 * 所以再挂一个一次性监听：第一次点击/按键就把音频解锁并起播 menu。
 * 已解锁过的（例如从结算页回标题）不会重复触发。
 */
function unlockAudio() {
  Sfx.resume();
  if (!bgm.started) bgm.start('menu');
  else bgm.resume();
  document.removeEventListener('pointerdown', unlockAudio);
  document.removeEventListener('keydown', unlockAudio);
}
document.addEventListener('pointerdown', unlockAudio);
document.addEventListener('keydown', unlockAudio);

let arena = null;
// 阶段10·P1-10：每日挑战。challengeMode 是"下一次 startRun 用挑战种子"的一次性开关；
// challengeRun 是本局是否挑战局（进局后固化，结算时用来决定"纪录另账"）。
let challengeMode = false;
let challengeRun = false;

function show(id) {
  for (const s of stage.querySelectorAll('.screen')) s.classList.toggle('active', s.id === id);
}

const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** HTML 转义：凡是**玩家可控文本**（账号名）拼进 innerHTML 前必须过一遍。
 *  ★ 存档里的名字可能来自导入/改档，直接拼进去就是一个注入点；
 *    模板字符串在这里只负责版式，不该承担信任边界。 */
const escHtml = (s) => String(s).replace(/[&<>"']/g, (ch) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function newSeed() {
  // 阶段10·P1-10：挑战局走固定种子（同一天所有人同一套刷怪序列）。
  if (challengeMode) return challengeSeed(todayKey());
  const given = params.get('seed');
  if (given) return given;
  return makeSeed(new Rng(String(Date.now())));
}

/** 本地日期键（YYYY-MM-DD），注入 settleRun 以便每日任务按天重置、且可测。 */
function todayKey() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** 宽屏站点壳的左右信息栏只在标题页有用；局内必须自动隐藏，否则会压住游戏框。 */
function setImmersive(on) {
  const fit = typeof window !== 'undefined' ? window.__MG_SCREEN_FIT__ : null;
  if (fit && typeof fit.immersive === 'function') fit.immersive(!!on);
}

function startRun(waveOpts = null) {
  lastWaveOpts = waveOpts;
  const seed = newSeed();
  titleMeta.textContent = `种子 ${seed}${reducedMotion ? ' · 已按系统偏好减弱动效' : ''}`;
  show('arena');
  setImmersive(true);
  // 阶段 3 音效：点「进入荒野」是首个用户手势，借此解锁 AudioContext
  Sfx.resume();
  // B 包：BGM 起播（同一个手势）；起播后由 bgmPoll 按波次/Boss/高潮自动换情绪
  if (!bgm.started) bgm.start('explore');
  else bgm.resume();
  bgmLastMood = '';
  syncBgm();
  startBgmPoll();
  // 阶段 3 元进度：把"已解锁且已启用"的解锁套进开局（默认空 → 行为不变）。
  // 阶段 5：把标题页选中的英雄 + 长期成长（属性等级 / 转生次数）经 meta 传进开局。
  const m0 = loadMeta();
  const meta = { levels: m0.levels, hero: m0.hero, rebirth: m0.rebirth, skin: m0.skin, loadout: m0.loadout };
  arena = new Arena({
    stage,
    rng: new Rng(seed),
    reducedMotion,
    onDone: showResult,
    meta,
    wave: waveOpts,
  });
  if (usePilot) arena.driver = pilotDriver;
  arena.gameSpeed = initSpeed;
  arena.start();
  // 阶段10·P1-10：挑战标记一次性固化 —— 回标题后再点「进入荒野」就是普通局。
  challengeRun = !!challengeMode;
  challengeMode = false;
  // 快进必须在 start() 之后：core 是 start() 里建的。此刻 rAF 还没跑到第一帧，
  // 所以"跳过去"的画面会直接是第一帧 —— 不会先闪一下开局。
  if (jumpSec > 0) arena.fastForward(jumpSec);
  // 暴露给探针 / 录制脚本的**唯一**入口（tools/probe-wild.mjs、tools/record-demo.mjs 都从这里拿）。
  // pilot 也放进来，是因为录制时需要在"前半段真人键盘操作"和"后半段自动驾驶员快进"之间切换，
  // 而切换点只能从页面外触发。
  window.WILD = { arena, ARENA, pilot: pilotDriver, seed, bgm };   // bgm：B 包引擎，探针可查 stats()
}

function showResult(res) {
  arena = null;
  // B 包：局结束了 —— 停止情绪轮询，切到结算情绪（settle）。
  // 这里**显式指定**而不是靠 syncBgm 读 DOM：show('screen-result') 在本函数后半段才调用，
  // 此刻页面上还是 arena，交给轮询会晚一拍、甚至在停止轮询后永远不生效。
  stopBgmPoll();
  setBgmMood('settle');
  const survived = res && res.survived;
  // 波次模式的结算口径是「到达波次」，不是「存活秒数」——两套模式不能混用同一套大字。
  const isWave = !!(res && res.mode === 'waves');
  // 波次纪录在**渲染前**结算：新纪录 / 距纪录差几波都要显示在副标题里。
  const wb = isWave ? submitWaveBest(safeStore(), res) : null;
  resTitle.textContent = isWave
    ? (survived ? (res.endless ? '无尽 · 已收工' : '20 波全部撑过') : `倒在第 ${res.wave} 波`)
    : (survived ? '你活到了天亮' : '荒野把你留下了');
  resSub.textContent = isWave
    ? `到达第 ${res.wave} 波 · 危险 ${res.danger} · 武器槽 ${(res.slots || []).length}/${res.maxWeapons || 6}`
      + ` · 累计材料 ${Math.round(Number(res.totalMaterials) || 0)} · 购买 ${res.purchases || 0} 次`
      + (wb ? `　·　${wb.isNew ? '★ 新纪录' : waveBestLine(wb.best)}` : '')
    : (survived ? '整整十分钟。' : '再来一次，这次走位再稳一点。');
  resStats.innerHTML = isWave
    ? `
    <div class="rs-row rs-main">
      <div class="rs-cell"><span class="rs-k">到达波次</span><span class="rs-v">${res.wave}</span></div>
      <div class="rs-cell"><span class="rs-k">总击杀</span><span class="rs-v">${res.kills}</span></div>
    </div>
    <div class="rs-row">
      <div class="rs-cell"><span class="rs-k">等级</span><span class="rs-v sm">${res.level}</span></div>
      <div class="rs-cell"><span class="rs-k">累计材料</span><span class="rs-v sm">${Math.round(Number(res.totalMaterials) || 0)}</span></div>
      <div class="rs-cell"><span class="rs-k">历史最高</span><span class="rs-v sm">${wb && wb.best ? `第 ${wb.best.wave} 波` : '—'}</span></div>
    </div>`
    : `
    <div class="rs-row rs-main">
      <div class="rs-cell"><span class="rs-k">存活时间</span><span class="rs-v">${fmt(res.survivalSec)}</span></div>
      <div class="rs-cell"><span class="rs-k">总击杀</span><span class="rs-v">${res.kills}</span></div>
    </div>
    <div class="rs-row">
      <div class="rs-cell"><span class="rs-k">等级</span><span class="rs-v sm">${res.level}</span></div>
      <!-- 阶段 8-2：结算页的「冲击波」格已删除（res.casts 这个读数也一并取消）。 -->
      <!-- 阶段11 顺手修：精英宝石的 xp 可能是小数，gainXp 原样累加 ⟹ 结算会显示 56441.42… -->
      <div class="rs-cell"><span class="rs-k">拾取宝石</span><span class="rs-v sm">${Math.round(Number(res.gems) || 0)}</span></div>
      <div class="rs-cell"><span class="rs-k">出场敌人</span><span class="rs-v sm">${res.spawned}</span></div>
    </div>`;
  // ── 阶段 4-3 目标感：评级 + 新纪录 ──
  // ★ submitRun 必须在**写档之前**比对旧纪录，所以先调它、再拿它返回的 best 去渲染。
  // ★ 阶段10·P1-10：挑战局**不写** wild.best.v1（固定种子的成绩混进"随便打"的历史最佳会失真）——
  //   只算评级与分数，纪录一律按"未破"处理；挑战成绩走 wild.challenge.v1 另账。
  const isChallenge = challengeRun;
  challengeRun = false;
  // 波次模式不写 wild.best.v1：整局 1100+ 秒会按「存活秒数」把旧纪录顶掉，
  // 两套模式口径不同，不能混进同一张榜（与挑战局同一处理）。
  const sub = (isChallenge || isWave)
    ? { grade: gradeOf(res), score: scoreOf(res), records: { sec: false, kills: false, level: false }, best: loadBest() }
    : submitRun(res);
  resGradeLt.textContent = sub.grade;
  resGrade.hidden = false;
  resGrade.dataset.g = sub.grade;
  // 阶段10·P1-13：总分 = 存活 + 击杀 + 行为分（Boss/进化/宝箱），把构成写清楚，
  //   否则玩家只看到"多杀 60 只涨 60 分"，不知道打得深也计分。
  {
    const p = scoreParts(res);
    resGradeSc.textContent = `总分 ${sub.score}（存活 ${p.sec}s + 击杀 ${p.kills} + 行为 ${p.behavior}`
      + (p.behavior ? `：Boss ${p.boss} · 进化 ${p.evo} · 宝箱 ${p.chests}` : '') + '）';
  }
  const broken = [
    sub.records.sec ? '最长存活' : null,
    sub.records.kills ? '最高击杀' : null,
    sub.records.level ? '最高等级' : null,
  ].filter(Boolean);
  if (broken.length) {
    resRecord.hidden = false;
    resRecord.textContent = `★ 新纪录 ★　${broken.join(' · ')}`;
  } else {
    resRecord.hidden = true;
  }
  // "再来一把"的具体目标：距下一档还差多少分（已是 S 就报本局分数）
  const gap = toNextGrade(res);
  resNext.textContent = gap > 0 ? `距下一档还差 ${gap} 分` : '已达最高评级 S';
  renderBestPanel();
  // 阶段10 · P0-4：本局构筑复盘（武器 / 进化 / 伤害构成 / 战果 / 升级）
  renderBuild(res);

  // 阶段 7 · 局外进度闭环：基础灵魂（击杀×0.5 + 存活×0.2）+ 每日任务奖励 + 成就解锁奖励。
  // awardSouls 记基础灵魂并 saveMeta；settleRun 记每日/成就奖励并 saveMeta —— 各改各的字段，加性不重算。
  // 波次模式整局约 1275s，按「存活秒数」发灵魂 / 记账号 / 判成就都会把旧口径刷爆
  // ⟹ 统一封顶到旧模式上限 600s（纪录本身另走「不写 best.v1」的隔离）。
  const soulSec = isWave ? Math.min(res.survivalSec || 0, 600) : (res.survivalSec || 0);
  // 危险等级奖励：每级 +15% 灵魂（Danger 5 = ×1.75）。旧模式 dangerMul 恒为 1，口径不变。
  const dangerMul = isWave ? 1 + (Number(res.danger) || 0) * DANGER_SOUL_MUL : 1;
  const { gained, souls } = awardSouls(res.level, res.kills, soulSec, dangerMul);
  const dateKey = todayKey();
  const acct0 = loadAccount();
  const best = loadBest();
  const meta = loadMeta();
  const settlement = settleRun(safeStore(), isWave ? { ...res, survivalSec: soulSec } : res, {
    dateKey,
    stats: {
      // ★ 修阶段7 遗留 bug：best.js 的字段叫 bestSec，原先写 bestSurvival ⟹ undefined ⟹
      //   「固守者/活到终局」两条存活类成就永远解不开。这里按真实字段名对齐。
      runs: acct0.runs, bestKills: best.bestKills, bestSurvival: best.bestSec,
      skinsUsed: acct0.skinsUsed, heroesUsed: acct0.heroesUsed, totalLevels: totalLevels(meta),
      // 阶段10·内容批P0-2：新 6 条成就的判据量
      totalKills: acct0.kills, bestLevel: best.bestLevel, bestBossKills: best.bestBossKills, rebirth: meta.rebirth,
    },
    totalLevels: totalLevels(meta),
  });
  const bonusSouls = settlement.souls;
  const dmTxt = dangerMul > 1 ? `危险 ×${dangerMul.toFixed(2)} · ` : '';
  resSouls.textContent = `${dmTxt}本局灵魂 +${gained}${bonusSouls ? `（含每日/成就 +${bonusSouls}）` : ''}（共 ${souls + bonusSouls}）`;
  // 结算页顺手展示"这一局长出了什么"：每日完成情况 + 新解锁的成就
  const extra = [];
  if (settlement.daily.done.length) extra.push(`每日任务完成 ${settlement.daily.done.length}/${DAILY_COUNT}`);
  if (settlement.achievements.fresh.length) extra.push(`解锁成就 ${settlement.achievements.fresh.length} 个`);
  // 阶段10·P1-11：图鉴增量（只读 res，不改 res）。
  const freshCodex = mergeCodex(res, BOSS_ORDER);
  if (freshCodex > 0) extra.push(`★ 图鉴 +${freshCodex} ★`);
  // 阶段10·P1-10：挑战成绩另账（同日同种子，本地榜）。
  if (isChallenge) {
    const ch = submitChallenge(res, dateKey, sub.score);
    extra.push(ch.record
      ? `今日挑战：新纪录 ${ch.best.score} 分`
      : `今日挑战：差 ${ch.gap} 分（最佳 ${ch.best.score}）`);
  }
  if (extra.length) resSub.textContent += `　·　${extra.join(' · ')}`;
  // 标题页进度面板（每日/成就/挑战/图鉴）在结算后顺手刷新，回到标题页即是最新状态
  renderDailyPanel();
  renderAchPanel();
  renderChallengePanel();
  renderCodexPanel();
  // 阶段10 · P0-4：原来这里把内部 id 直接拼给玩家看（「升级：wp_shots×3 · wo_count×2」），
  //   已删除 —— 中文名的完整复盘统一由上面的 renderBuild(res) 渲染进 #res-build。
  // ── 阶段 4-5：本地账号累计（总局数/总击杀/总存活 + 称号 + 距下个称号差额）──
  // ★ submitRun 必须在写档前比对旧纪录（与 best.js 同口径），返回 account/title/next/record。
  const acc = submitAccount(isWave ? { ...res, survivalSec: soulSec } : res);
  renderAccount(acc, res);
  show('screen-result');
  window.WILD = { result: res };
}

/**
 * 阶段 4-3 目标感：标题页三条本地纪录（大字）。
 * ★ 为什么要有它：玩家反馈「死了就死了不想再来」——缺的不是奖励，是**一个可再够一次的数字**。
 *   三条纪录把"上一局"变成一个具体目标；`—` 表示还没打过（第一局之前不显示 0）。
 */
function renderBestPanel() {
  if (!bestPanel) return;
  const b = loadBest();
  const cells = bestLines(b).map((x) => `<div class="best-cell"><span class="best-k">${x.k}</span><span class="best-v">${x.v}</span></div>`).join('');
  bestPanel.innerHTML = `${cells}<div class="best-foot">已打 ${b.runs} 局 · 本地存档</div>`;
}

// ───────── 阶段10 · 机制批 P0-4：结算复盘 ─────────
/** 武器 → 各阶进化线 id（下标 = 阶数 − 1）。剑是两级链，所以要两条。 */
const EVO_NAME = {
  projectile: ['ev_spiral'],
  orbit: ['ev_storm'],
  laser: ['ev_cleave'],
  sword: ['ev_sword_fan', 'ev_sword_ring'],
};
/** 伤害来源的中文名。★ 内部 id 一个都不许出现在玩家面前。 */
const SRC_NAME = {
  projectile: '投射物', orbit: '环绕刃', laser: '直斩', sword: '剑',
  thorn: '反伤', bossRain: '弹雨', mist: '毒雾',
};
/** 致死来源的中文名（P0-3 的 lastHit.src 只有这三种 + unknown）。 */
const HIT_SRC = { contact: '接触', ranged: '远程', rain: '弹雨', unknown: '未知' };

/** 结算复盘：这局拿了哪些武器、进化到哪一阶、伤害是谁打的、干了哪些大事。
 *  ★ 全部用中文名 —— 内部 id（wp_shots / ev_spiral）绝不能出现在玩家面前。
 *  ★ 进化是"每把武器一个阶数"，剑有两阶，所以按 stage 取对应那条进化线的名字。
 *  ★ 所有字段都带 `|| 0 / || []` 兜底：老版本录的 res 里没有 evolutions。
 */
function renderBuild(res) {
  if (!resBuild) return;
  if (!res) { resBuild.innerHTML = ''; return; }
  const w = (res.weapons || []).map((id) => (WEAPONS.find((x) => x.id === id) || {}).label || id);
  const evo = Object.entries(res.evolutions || {})
    .filter(([, st]) => st > 0)
    .map(([wid, st]) => (EVO_NAME[wid] || [])[st - 1])
    .filter(Boolean)
    .map((id) => (evoById(id) || {}).label || id);
  const up = {};
  for (const id of res.upgrades || []) up[id] = (up[id] || 0) + 1;
  const ups = Object.entries(up).map(([id, n]) => `${(offerById(id) || {}).label || id}×${n}`);
  const src = res.killSrc || {};
  const total = Object.values(src).reduce((s, n) => s + n, 0) || 1;
  const pct = Object.entries(src)
    .filter(([k, n]) => n > 0 && k !== 'other')
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${SRC_NAME[k] || k} ${Math.round((n / total) * 100)}%`);
  const bosses = (res.bossKills || []).reduce((s, n) => s + (Number(n) || 0), 0);
  // 阶段10 · P0-3：最后一击 —— 死了要知道为什么死。
  const hit = res.lastHit;
  const hitTxt = hit
    ? `${HIT_SRC[hit.src] || hit.src}${hit.kind ? ` · ${(ENEMY_TYPES[hit.kind] || {}).label || hit.kind}` : ''}（${fmt(Number(hit.at) || 0)}）`
    : '—';
  resBuild.innerHTML = `
    <div class="rb-row"><span class="rb-k">武器</span><span class="rb-v">${w.join(' · ') || '—'}</span></div>
    <div class="rb-row"><span class="rb-k">进化</span><span class="rb-v">${evo.join(' · ') || '未进化'}</span></div>
    <div class="rb-row"><span class="rb-k">伤害构成</span><span class="rb-v">${pct.join(' · ') || '—'}</span></div>
    <div class="rb-row"><span class="rb-k">战果</span><span class="rb-v">BOSS ${bosses} · 精英 ${res.elites || 0} · 宝箱 ${res.chests || 0} · 最高连杀 ${res.comboBest || 0}</span></div>
    <div class="rb-row"><span class="rb-k">最后一击</span><span class="rb-v">${res.survived ? '活到了天亮' : hitTxt}</span></div>
    <div class="rb-row"><span class="rb-k">升级</span><span class="rb-v">${ups.join(' · ') || '—'}</span></div>`;
}

// 标题页长期成长面板：属性树 / 职业线 / 特殊线，花灵魂买等级；满足门槛可转生。
// 纯渲染 + 事件绑定，不包括任何玩法逻辑（逻辑全在 meta.js）。
function renderMetaPanel() {
  if (!metaPanel) return;
  const m = loadMeta();
  const souls = m.souls;
  const cat = growthCatalog();
  // 距转生总进度：属性树取等级最高的 3 条（各按 25 级折算）+ 两条特殊线（各按已解锁折算）。
  const gen = cat.filter((L) => L.kind === 'generic').map((L) => Math.min(L.level, 25) / 25).sort((a, b) => b - a).slice(0, 3);
  const genProg = gen.length ? gen.reduce((s, x) => s + x, 0) / 3 : 0;
  const spec = cat.filter((L) => L.kind === 'special').map((L) => Math.min(L.level, 1));
  const specProg = spec.length ? spec.reduce((s, x) => s + x, 0) / spec.length : 0;
  const prog = Math.min(1, genProg * 0.7 + specProg * 0.3);
  const heroLabel = (id) => (heroById(id) && heroById(id).label) || id;
  const group = (kind, title) => {
    const rows = cat.filter((L) => L.kind === kind).map((L) => {
      const lvTxt = L.kind === 'special'
        ? (L.level >= 1 ? '已解锁' : '未解锁')
        : `Lv.${L.level}`;
      const heroTag = L.hero ? `<span class="g-tag">${heroLabel(L.hero)}</span>` : '';
      const btn = L.affordable
        ? `<button class="g-buy" data-id="${L.id}">升级 · ${L.cost}魂</button>`
        : `<button class="g-buy" data-id="${L.id}" disabled>还差 ${L.cost - souls}魂</button>`;
      return `<div class="g-row"><div class="g-info"><b>${L.label}</b>${heroTag}<span>${L.desc}　${lvTxt}</span></div>${btn}</div>`;
    }).join('');
    return `<div class="g-group"><div class="g-group-h">${title}</div>${rows}</div>`;
  };
  const rbReady = canRebirth(m);
  const rbLine = rbReady
    ? `<button class="g-rebirth" id="g-rebirth">转生 · 全局强度 ×${rebirthMul(m).toFixed(2)} → ×${(rebirthMul(m) + 0.10).toFixed(2)}</button>`
    : `<div class="g-rebirth-lock">转生需：任意 3 条属性线 ≥25 级，且两条特殊线已解锁（当前称号：${m.title}）</div>`;
  metaPanel.innerHTML =
    `<div class="meta-head">灵魂 <b>${souls}</b> · 总等级 <b>${totalLevels(m)}</b> · ${m.title}</div>`
    + `<div class="g-bar" title="距转生进度"><div class="g-bar-fill" style="width:${(prog * 100).toFixed(1)}%"></div></div>`
    + group('generic', '属性树（无限）')
    + group('class', '职业专属线')
    + group('special', '特殊线')
    + rbLine
    // 阶段10 · P0-6：把"转生到底保留什么"写清楚 —— 以前玩家不敢按，
    //   因为按下去四件装备会静默消失（已修：解锁改看历史峰值）。
    + `<div class="g-rebirth-note">转生保留：装备解锁 / 英雄 / 皮肤 / 灵魂；重置：全部属性等级</div>`;
  metaPanel.querySelectorAll('.g-buy').forEach((b) => {
    b.onclick = () => { buyGrowth(b.dataset.id); renderMetaPanel(); };
  });
  const rb = document.getElementById('g-rebirth');
  if (rb) rb.onclick = () => { doRebirth(); renderMetaPanel(); renderAcctBadge(); };
}

/**
 * 阶段10 · 机制批 P0-1：结算 → 标题。
 * 以前结算页只有一个「再来一局」，想换英雄/换装备只能刷新页面 —— 而这一局刚发的灵魂、
 * 刚破的纪录、刚完成的每日都只在内存里画过一次，刷新反而看不到。
 * 这里把六块面板按**最新存档**重画一遍（灵魂/纪录/每日/成就都刚变过）。
 */
function goTitle() {
  arena = null;
  // B 包：回标题 —— 停轮询，切回 menu 情绪
  stopBgmPoll();
  setBgmMood('menu');
  if (titleMeta) titleMeta.textContent = '点「进入荒野」开始 · 拖动屏幕移动，拾取绿色碎片升级';
  show('screen-title');
  setImmersive(false);
  renderMetaPanel(); renderBestPanel(); renderHeroSelect(); renderSkinSelect();
  renderLoadoutSelect(); renderDailyPanel(); renderAchPanel(); renderAcctBadge();
  renderChallengePanel(); renderCodexPanel();   // 阶段10·P1-10 / P1-11
  renderWaveSetup();   // 阶段12：回标题时刷新「最高 N 波」，否则纪录要等下次启动才更新
  // 标题页没有局可查：置 null 而不是留一份过期的 result。
  // ★ 读 window.WILD 的探针必须自己判空（tools/probe-wild.mjs 已做）。
  window.WILD = null;
}

btnStart.onclick = () => startRun();
btnRetry.onclick = () => startRun(lastWaveOpts);
if (btnStartWaves) btnStartWaves.onclick = () => startRun({ char: waveChar, danger: waveDanger, endless: waveEndless });

/** 波次模式设置：角色（正负特性）/ 危险 0-5 / 无尽。纯标题页 UI，不碰存档。 */
function renderWaveSetup() {
  if (!waveCharsEl || !waveDangersEl) return;
  waveCharsEl.innerHTML = WAVE_CHARS.map((c) =>
    `<button type="button" class="wave-chip${c.id === waveChar ? ' on' : ''}" data-char="${c.id}" title="${c.desc}">${c.label}</button>`).join('');
  waveDangersEl.innerHTML = DANGERS.map((d) =>
    `<button type="button" class="wave-chip${d.level === waveDanger ? ' on' : ''}" data-danger="${d.level}">${d.label}</button>`).join('');
  waveCharsEl.querySelectorAll('[data-char]').forEach((b) => {
    b.onclick = () => { waveChar = b.dataset.char; renderWaveSetup(); };
  });
  waveDangersEl.querySelectorAll('[data-danger]').forEach((b) => {
    b.onclick = () => { waveDanger = Number(b.dataset.danger); renderWaveSetup(); };
  });
  if (waveEndlessEl) {
    waveEndlessEl.checked = waveEndless;
    waveEndlessEl.onchange = () => { waveEndless = waveEndlessEl.checked; renderWaveSetup(); };
  }
  if (waveSum) {
    const ch = WAVE_CHARS.find((c) => c.id === waveChar);
    // 摘要行常驻「最高 N 波」：开局前就能看到自己的目标，不用点开面板。
    const wb = loadWaveBest();
    waveSum.textContent = `波次 · ${ch ? ch.label : '流浪者'} / ${DANGERS[waveDanger].label}${waveEndless ? ' · 无尽' : ''}`
      + (wb && wb.wave ? ` · 最高 ${wb.wave} 波` : '');
  }
}
renderWaveSetup();
if (btnHome) btnHome.onclick = () => goTitle();

// ── 阶段 4-5：标题页英雄选择 + 玩家名 ──
// 纯渲染 + 事件绑定；解锁花灵魂（meta.js），选择写 meta.hero，开局经 core 生效。

/** 渲染英雄卡：已解锁可"选择"，未解锁显示「解锁 · N魂」（买不起置灰）。 */
function renderHeroSelect() {
  if (!heroSelect) return;
  const cards = heroCatalog().map((h) => {
    const cls = ['hero-card', `tag-${h.tag}`];
    if (!h.unlocked) cls.push('locked');
    if (h.selected) cls.push('sel');
    const stat = `血×${h.hpMul}　攻×${h.dmgMul}　速×${h.moveMul}` + (h.atkMul !== 1 ? `　攻速×${h.atkMul}` : '');
    const action = h.unlocked
      ? (h.selected ? '<span class="hero-state">已选择</span>' : `<button class="hero-pick" data-id="${h.id}">选择</button>`)
      : `<button class="hero-buy" data-id="${h.id}" ${h.affordable ? '' : 'disabled'}>解锁 · ${h.cost}魂</button>`;
    const mech = (CLASS_PASSIVES[h.id] && CLASS_PASSIVES[h.id].label) || '';
    return `<div class="${cls.join(' ')}">
      <b class="hero-label">${h.label}</b><span class="hero-tag">${h.tag}</span>
      <span class="hero-mech">机制 · ${mech}</span>
      <p class="hero-desc">${h.desc}</p>
      <p class="hero-stat">${stat}</p>
      ${action}
    </div>`;
  }).join('');
  heroSelect.innerHTML = cards;
  heroSelect.querySelectorAll('.hero-pick').forEach((b) => {
    b.onclick = () => { selectHero(b.dataset.id); renderHeroSelect(); renderAcctBadge(); };
  });
  heroSelect.querySelectorAll('.hero-buy').forEach((b) => {
    b.onclick = () => { unlockHero(b.dataset.id); if (loadMeta().heroes.includes(b.dataset.id)) selectHero(b.dataset.id); renderMetaPanel(); renderHeroSelect(); };
  });
}

/** 渲染皮肤卡（阶段 6-2）：纯外观，全部恒可选，无解锁花费。点击即写 meta.skin。 */
function renderSkinSelect() {
  if (!skinSelect) return;
  const cat = skinCatalog();
  // 阶段10 · P0-7：摘要行常驻（选择区默认折叠），把"当前穿的哪套"写在外面
  if (skinSum) {
    const cur = cat.find((s) => s.selected);
    skinSum.textContent = `皮肤 · ${cur ? cur.name : '默认'}`;
  }
  const cards = cat.map((s) => {
    const cls = ['skin-card'];
    if (s.selected) cls.push('sel');
    if (!s.unlocked) cls.push('locked');   // 复用 .hero-card.locked 的灰化样式
    const swatch = s.color
      ? `<span class="skin-swatch" style="background:${s.color}"></span>`
      : `<span class="skin-swatch skin-swatch-default"></span>`;
    // 阶段10·P1-9：未解锁显示「N 阶解锁」（tier 是 0..3 的序号，界面按一阶..四阶称呼）。
    const action = !s.unlocked
      ? `<span class="skin-state">${(Number(s.tier) || 0) + 1} 阶解锁</span>`
      : (s.selected
        ? '<span class="skin-state">已选用</span>'
        : `<button class="skin-pick" data-id="${s.id}">选用</button>`);
    return `<div class="${cls.join(' ')}">
      ${swatch}
      <b class="skin-label">${s.name}</b>
      <p class="skin-desc">${s.desc}</p>
      ${action}
    </div>`;
  }).join('');
  skinSelect.innerHTML = cards;
  skinSelect.querySelectorAll('.skin-pick').forEach((b) => {
    b.onclick = () => { selectSkin(b.dataset.id); renderSkinSelect(); };
  });
}

/** 渲染装备选择区（阶段 6-3）：3 槽各一行，每件一个按钮（含「空」）。点击即写 meta.loadout。 */
function renderLoadoutSelect() {
  if (!loadoutSelect) return;
  const cat = loadoutCatalog();
  // 阶段10 · P0-7：摘要行显示三槽已选（折叠状态下也能看出自己带了什么）
  if (loadoutSum) {
    const picks = cat.flatMap((s) => s.items).filter((it) => it.selected && it.id).map((it) => it.name);
    loadoutSum.textContent = picks.length ? `装备 · ${picks.join(' / ')}` : '装备 · 未配置';
  }
  const rows = cat.map((slot) => {
    const items = slot.items.map((it) => {
      const cls = ['lo-pick'];
      if (it.selected) cls.push('sel');
      const label = it.id ? `${it.name}（${it.desc}）` : '空';
      return `<button class="${cls.join(' ')}" data-slot="${slot.slot}" data-id="${it.id || ''}">${label}</button>`;
    }).join('');
    return `<div class="lo-row"><span class="lo-slot-name">${slot.name}</span>${items}</div>`;
  }).join('');
  loadoutSelect.innerHTML = rows;
  loadoutSelect.querySelectorAll('.lo-pick').forEach((b) => {
    b.onclick = () => { selectLoadout(b.dataset.slot, b.dataset.id || null); renderLoadoutSelect(); };
  });
}

/** 左上角玩家名（可编辑，存 localStorage）+ 当前称号。 */
function renderAcctBadge() {
  const a = loadAccount();
  if (acctName && document.activeElement !== acctName) acctName.value = a.name || '';
  if (acctTitle) acctTitle.textContent = titleOf(a.kills);
}

/**
 * 音频设置面板（标题页）。
 * 三个地方同步：折叠行摘要 / 滑杆数值 / 静音键。
 * ★ 折叠行摘要必须在面板收起时也能看出当前状态 —— 面板 hidden 时玩家不会为了"看一眼音量"
 *   去展开它，摘要行就是那时唯一的信息出口。
 */
function renderAudioSettings(s) {
  const st = s || audio.get();
  const pct = toPercent(st.volume);
  if (audioVol) {
    // 只有用户没在拖它时才回写 value：拖动过程中回写会让滑杆"抢"手指，
    // 个别浏览器还会把拖动起点重置回写入值。
    if (document.activeElement !== audioVol) audioVol.value = String(pct);
    // 已填充的轨道用 CSS 变量画（伪元素无法直接读 JS 值），拖动时同步更新。
    audioVol.style.setProperty('--fill', `${pct}%`);
    audioVol.setAttribute('aria-valuetext', `${pct}%`);
  }
  if (audioVolVal) audioVolVal.textContent = `${pct}%`;
  if (audioMuteBtn) {
    // 静音状态要一眼看出来：颜色由 var(--blade) 标出，文字与 aria-pressed 同步给读屏。
    audioMuteBtn.classList.toggle('muted', st.muted);
    audioMuteBtn.setAttribute('aria-pressed', st.muted ? 'true' : 'false');
    const txt = audioMuteBtn.querySelector('.audio-mute-text');
    if (txt) txt.textContent = st.muted ? '已静音' : '声音开';
  }
  if (audioSum) audioSum.textContent = `音频 · ${st.muted ? '已静音' : `${pct}%`}`;
}

/** 结算页账号档案：累计 + 称号 + 距下个称号差额。 */
function renderAccount(acc, res) {
  if (!resAccount) return;
  const nt = acc.next;
  const heroLabel = (HERO_LABELS[res.hero] || res.hero);
  resAccount.innerHTML = `
    <div class="ra-head">${escHtml(acc.account.name || '荒野旅人')}（${heroLabel}）· <b>${acc.title}</b>${acc.record ? ' <span class="ra-rec">本角色新纪录</span>' : ''}</div>
    <div class="ra-row">
      <span>总局数 ${acc.account.runs}</span>
      <span>总击杀 ${acc.account.kills}</span>
      <span>总存活 ${fmt(acc.account.survival)}</span>
    </div>
    ${nt ? `<div class="ra-next">距「${nt.name}」还差 <b>${nt.gap}</b> 杀</div>` : `<div class="ra-next">已达最高称号「${acc.title}」</div>`}
    <div class="ra-local">本地存档 · 无云端同步</div>`;
}

/** 阶段 7：标题页每日任务面板（按日重置，完成奖励灵魂）。 */
function renderDailyPanel() {
  if (!dailyPanel) return;
  const dateKey = todayKey();
  const board = dailyBoard(safeStore(), dateKey);
  const streak = streakOf(safeStore(), dateKey);
  const cells = board.map((t) => {
    const tag = t.claimed ? '已领' : t.done ? '完成' : '进行中';
    const cls = t.claimed ? 'done' : t.done ? 'ready' : 'open';
    // 阶段10·P1-12：进度行（「900 / 1200」）。skin/hero 类的 target 是字符串，
    //   按 1 分制显示（progress 恒 0/1），不把 'gale' 这种内部值印到界面上。
    const target = typeof t.target === 'number' ? t.target : 1;
    const prog = Math.min(Number(t.progress) || 0, target);
    // ★ .prog-cell 是「name/desc + rew」两行网格，第二个 .pc-rew 会与第一个重叠 ⟹
    //   进度并入描述行；右侧仍留给奖励与状态。
    return `<div class="prog-cell ${cls}"><span class="pc-name">${t.name}</span>`
      + `<span class="pc-desc">${t.desc} · ${prog} / ${target}</span>`
      + `<span class="pc-rew">+${t.reward} 灵魂 · ${tag}</span></div>`;
  }).join('');
  dailyPanel.innerHTML =
    `<div class="prog-head">每日任务（${dateKey}）${streak > 0 ? ` · 连续 ${streak} 天` : ''}</div>${cells}`;
  // 阶段11·P1-11：折叠摘要（面板默认 hidden，摘要行常驻）
  if (dailySum) {
    dailySum.textContent = `每日任务 · ${board.filter((t) => t.claimed).length}/${board.length} 已领`
      + (streak > 0 ? ` · 连续 ${streak} 天` : '');
  }
}

/** 阶段 7：标题页成就面板（永久里程碑，奖励大额灵魂）。 */
function renderAchPanel() {
  if (!achPanel) return;
  const acc = loadAccount();
  const best = loadBest();
  const meta = loadMeta();
  const board = achievementBoard(safeStore(), {
    // ★ 同 showResult 那处：bestSurvival 要取 bestSec（字段名对齐），否则存活类成就永远不开。
    runs: acc.runs, bestKills: best.bestKills, bestSurvival: best.bestSec,
    skinsUsed: acc.skinsUsed, heroesUsed: acc.heroesUsed, totalLevels: totalLevels(meta),
    // 阶段10·内容批P0-2：新 6 条成就的判据量
    totalKills: acc.kills, bestLevel: best.bestLevel, bestBossKills: best.bestBossKills, rebirth: meta.rebirth,
  });
  const got = board.filter((a) => a.unlocked).length;
  const cells = board.map((a) => {
    const cls = a.unlocked ? 'done' : 'open';
    return `<div class="prog-cell ${cls}"><span class="pc-name">${a.name}</span>`
      + `<span class="pc-desc">${a.hint}</span>`
      + `<span class="pc-rew">+${a.reward} 灵魂 · ${a.unlocked ? '已解锁' : '未解锁'}</span></div>`;
  }).join('');
  achPanel.innerHTML = `<div class="prog-head">成就 ${got}/${board.length}</div>${cells}`;
  // 阶段11·P1-11：折叠摘要
  if (achSum) achSum.textContent = `成就 ${got}/${board.length}`;
}

/** 阶段10·P1-10：标题页「今日挑战」块（同一天同种子 + 本地榜）。 */
function renderChallengePanel() {
  if (!challengePanel) return;
  const dk = todayKey();
  const ch = loadChallenge(dk);
  challengePanel.innerHTML =
    `<div class="prog-head">今日挑战</div>`
    + `<div class="prog-cell open"><span class="pc-name">同一颗种子，比分数</span>`
    + `<span class="pc-desc">种子 daily-${dk} · 今日已打 ${ch.runs} 次 · 最佳 ${ch.best.score} 分</span>`
    + `<button class="g-buy" id="btn-challenge" type="button">开始今日挑战</button></div>`;
  const b = document.getElementById('btn-challenge');
  if (b) b.onclick = () => { challengeMode = true; startRun(); };
}

/** 阶段10·P1-11：标题页图鉴（敌人 / Boss / 进化；未见过的显示 ???）。 */
function renderCodexPanel() {
  if (!codexPanel) return;
  const c = loadCodex();
  const enemyKeys = Object.keys(ENEMY_TYPES);
  const bossKeys = Object.keys(BOSS_TYPES);
  const seenEnemies = enemyKeys.filter((k) => (c.kinds[k] || 0) > 0).length;
  const seenBosses = bossKeys.filter((k) => (c.kinds[k] || 0) > 0).length;
  const seenEvos = EVOLUTIONS.filter((e) => c.evolutions.includes(e.id)).length;
  const cell = (label, n, unit = '次') => (n > 0
    ? `<div class="prog-cell done"><span class="pc-name">${label}</span><span class="pc-desc">×${n} ${unit}</span></div>`
    : `<div class="prog-cell open"><span class="pc-name">???</span><span class="pc-desc">未遇见</span></div>`);
  // 阶段11·P1-10：图鉴只画了三类，而 codex.js 一直在收 weapons / skins ——
  //   收而不显 = 玩家永远不知道自己还差哪几套皮肤。
  const seenW = WEAPONS.filter((w) => c.weapons.includes(w.id)).length;
  const seenS = SKINS.filter((s) => c.skins.includes(s.id)).length;
  // 武器/皮肤都是"有没有"，不是次数 ⟹ 不用 cell() 的「×N 次」那套，另写一个二元格。
  const hasCell = (id, label, arr, yes, no) => (arr.includes(id)
    ? `<div class="prog-cell done"><span class="pc-name">${label}</span><span class="pc-desc">${yes}</span></div>`
    : `<div class="prog-cell open"><span class="pc-name">???</span><span class="pc-desc">${no}</span></div>`);
  const enemies = enemyKeys.map((k) => cell(ENEMY_TYPES[k].label || k, c.kinds[k] || 0)).join('');
  const bosses = bossKeys.map((k) => cell(BOSS_TYPES[k].label || k, c.kinds[k] || 0)).join('');
  const evos = EVOLUTIONS.map((e) => (c.evolutions.includes(e.id)
    ? `<div class="prog-cell done"><span class="pc-name">${e.label}</span><span class="pc-desc">已达成</span></div>`
    : `<div class="prog-cell open"><span class="pc-name">???</span><span class="pc-desc">未达成</span></div>`)).join('');
  const weapons = WEAPONS.map((w) => hasCell(w.id, w.label, c.weapons, '已持有', '未持有')).join('');
  const skins = SKINS.map((s) => hasCell(s.id, s.name, c.skins, '已穿过', '未穿过')).join('');
  codexPanel.innerHTML =
    `<div class="prog-head">图鉴 · 敌人 ${seenEnemies}/${enemyKeys.length} · Boss ${seenBosses}/${bossKeys.length}`
    + ` · 进化 ${seenEvos}/${EVOLUTIONS.length} · 武器 ${seenW}/${WEAPONS.length} · 皮肤 ${seenS}/${SKINS.length}</div>`
    + `<div class="prog-sub">敌人</div>${enemies}`
    + `<div class="prog-sub">Boss</div>${bosses}`
    + `<div class="prog-sub">进化</div>${evos}`
    + `<div class="prog-sub">武器</div>${weapons}`
    + `<div class="prog-sub">皮肤</div>${skins}`;
  // 阶段11·P1-11：折叠摘要（武器/皮肤也进摘要，否则收起后完全看不出收集度）
  if (codexSum) {
    codexSum.textContent = `图鉴 · 敌 ${seenEnemies}/${enemyKeys.length} · Boss ${seenBosses}/${bossKeys.length}`
      + ` · 进化 ${seenEvos}/${EVOLUTIONS.length} · 武器 ${seenW}/${WEAPONS.length} · 皮肤 ${seenS}/${SKINS.length}`;
  }
}

// 英雄 id → 中文名（结算页展示用，避免暴露内部 id）
const HERO_LABELS = { wanderer: '流浪者', bulwark: '重壳守卫', gale: '疾风行者' };

// 阶段10 · P0-7：皮肤/装备的折叠摘要 —— 点整行展开或收起。
//   ★ 用 hidden 切换而不是改 class：选择区内部的 .hero-card/.skin-pick/.lo-pick
//     是事件绑定依赖的类名，一个都不能碰（回归要求）。
for (const btn of document.querySelectorAll('.pick-h')) {
  btn.onclick = () => {
    const el = document.getElementById(btn.dataset.target);
    if (!el) return;
    el.hidden = !el.hidden;
    btn.classList.toggle('open', !el.hidden);
  };
}

// ── 音频设置面板接线（标题页）──
// 滑杆用 `input` 而不是 `change`：input 在拖动过程中持续触发 ⟹ 音量实时跟着手指走；
// change 只在松手时触发，玩家会以为"拖了没反应"。需求明确要求实时。
if (audioVol) {
  audioVol.addEventListener('input', () => {
    // fromPercent 接住 range 的字符串 value；非法值（自动化测试/手改 DOM）回默认档。
    audio.setVolume(fromPercent(audioVol.value));   // 订阅回调立刻贴到 Sfx / BGM
  });
}
if (audioMuteBtn) {
  // 走 toggleMuted：状态与存档都归 audio-settings 管；Sfx 的静音钩子负责停 BGM。
  audioMuteBtn.onclick = () => audio.toggleMuted();
}
// 首帧就按存档画一遍（此时 audio 的值来自 localStorage 或默认值）。
renderAudioSettings(audio.get());

// 阶段 3 音效的 `Sfx.loadMuted()` 已删除：静音偏好现在由上面的 audio-settings 读档，
// 并在文件顶部 Sfx.setMuted(audio.get().muted) 处贴到播放层 —— 只保留一个读档入口。
Haptic.load();      // 阶段11·P1-6：触觉偏好（默认开；reducedMotion 偏好由下式注入）
Haptic.setReduced(reducedMotion);
renderMetaPanel();
renderBestPanel(); // 阶段 4-3：标题页三条纪录
renderHeroSelect();
renderSkinSelect();   // 阶段 6-2：皮肤选择行
renderLoadoutSelect();  // 阶段 6-3：装备选择区
renderAcctBadge();
renderDailyPanel();     // 阶段 7：每日任务面板
renderAchPanel();       // 阶段 7：成就面板
renderChallengePanel(); // 阶段10·P1-10：今日挑战
renderCodexPanel();     // 阶段10·P1-11：图鉴
if (acctName) acctName.oninput = () => setName(acctName.value);
// 阶段 8-2：原「空格放冲击波」这句操作提示已随技能删除 —— 现在只剩"拖动屏幕移动"一条，
//   而移动**不需要**再教（摇杆/拖动是玩家自己会做的），所以整句收成一句开局引导。
titleMeta.textContent = '点「进入荒野」开始 · 拖动屏幕移动，拾取绿色碎片升级';
