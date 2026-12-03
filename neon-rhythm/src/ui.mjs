/**
 * 霓虹律动 NEON RHYTHM · UI 层
 * ============================================================================
 * 职责边界（与 music / chart / judge / game 的分工）：
 *   · 本文件是**唯一**碰 DOM、Canvas、localStorage、AudioContext 的地方；
 *   · 判定与谱面全部委托给纯逻辑模块，这里只做"画出来 + 收输入 + 存档"；
 *   · 所有时间都问 `engine.time()`（音频时钟），**不用帧计数**——
 *     这是音游手感的命根子：掉帧时音符该在哪就在哪。
 *
 * 手感约定：
 *   · 输入 → 判定 → 画面反馈 ≤ 1 帧（判定同步做，视觉用 transform 不触发重排）
 *   · 过渡统一 0.12~0.32s / cubic-bezier(.22,.61,.36,1)
 *   · `prefers-reduced-motion` 由 CSS 统一兜底，JS 侧额外关掉拖尾与爆闪
 * ============================================================================
 */

import {
  SONGS, DIFFICULTIES, DIFFICULTY_LABEL, songById, createMusicEngine, LEAD_IN,
} from './music.mjs';
import {
  LANES, chartKey, generateChart, validateChart, APPROACH_BY_DIFFICULTY,
} from './chart.mjs';
import { VERDICT_LABEL, MAX_OFFSET_MS, compareMetric, EASY_WINDOW_MS } from './judge.mjs';
import { createGame } from './game.mjs';
import {
  loadScores, saveScores, loadEasyScores, saveEasyScores,
  loadSettings, saveSettings, mergeResult, bestFor,
  emptyScores, summarizeScores, resolveStorage, clearAll, SPEED_PRESETS,
} from './save.mjs';

/* ============================ 小工具 ============================ */

const $ = (id) => document.getElementById(id);
const qs = (sel, root = document) => root.querySelector(sel);
const qsa = (sel, root = document) => [...root.querySelectorAll(sel)];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fmtScore = (n) => Math.round(n).toLocaleString('en-US');

const storage = resolveStorage(null);
let scores = loadScores(storage);           // 标准榜
let easyScores = loadEasyScores(storage);   // N-01 轻松榜（独立 key，互不污染）
let settings = loadSettings(storage);

const prefersReduced = window.matchMedia
  ? matchMedia('(prefers-reduced-motion: reduce)').matches
  : false;

/** 视觉特效开关：系统减弱动效 或 用户手动关掉，都关。 */
const fxOn = () => settings.flash !== false && !prefersReduced;

function haptic(ms) {
  if (!settings.vibrate || prefersReduced) return;
  try { navigator.vibrate && navigator.vibrate(ms); } catch { /* 忽略 */ }
}

/* ============================ 音频 ============================ */

/** 惰性创建 AudioContext：必须等用户手势后才能真正出声。 */
let audioCtx = null;
function ctx() {
  if (audioCtx) return audioCtx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try { audioCtx = new AC(); } catch { audioCtx = null; }
  return audioCtx;
}

function unlockAudio() {
  const c = ctx();
  if (!c) return;
  if (c.state === 'suspended' && c.resume) c.resume().catch(() => {});
}

const engine = createMusicEngine({
  bus: { ctxRef: ctx },
  isMuted: () => settings.muted === true,
  getVolume: () => (settings.muted ? 0 : settings.volume),
  autoTick: true,
});

/* ============================ 屏幕切换 ============================ */

const SCREENS = ['menu', 'select', 'game', 'result'];
let curScreen = 'menu';

function show(name) {
  curScreen = name;
  for (const s of SCREENS) {
    const el = $('screen-' + s);
    if (!el) continue;
    el.classList.toggle('active', s === name);
  }
}

/* ============================ 主菜单 ============================ */

function gradeChips(songId) {
  const out = [];
  for (const d of DIFFICULTIES) {
    const e = bestFor(scores, chartKey(songId, d));
    const cls = e ? ' has g-' + e.grade : '';
    out.push(`<span class="gchip${cls}">${DIFFICULTY_LABEL[d].slice(0, 4)} ${e ? e.grade : '—'}</span>`);
  }
  return out.join('');
}

function renderMenu() {
  const sum = summarizeScores(scores);
  $('menu-stats').innerHTML =
    `<span>已玩 <b>${sum.played}/${SONGS.length * DIFFICULTIES.length}</b> 张谱面</span>` +
    `<span>最高分 <b>${fmtScore(sum.bestScore)}</b></span>` +
    `<span>最长连击 <b>${sum.bestCombo}</b></span>`;

  const list = $('song-list');
  list.innerHTML = '';
  for (const s of SONGS) {
    const card = document.createElement('div');
    card.className = 'song-card';
    card.style.setProperty('--c1', s.accent);
    card.style.setProperty('--c2', s.accent2);
    card.innerHTML =
      `<div class="song-ico">${s.titleEn.slice(0, 2)}</div>` +
      `<div class="song-meta">` +
        `<div class="song-title">${s.title}<small>${s.titleEn}</small></div>` +
        `<div class="song-sub">${s.style} · ${s.bpm} BPM · ${s.bars} 小节</div>` +
        `<div class="song-grades">${gradeChips(s.id)}</div>` +
      `</div>`;
    card.addEventListener('click', () => { unlockAudio(); openSelect(s.id); });
    list.appendChild(card);
  }
}

/* ============================ 选难度 ============================ */

let selSongId = null;

function openSelect(songId) {
  selSongId = songId;
  const s = songById(songId);
  show('select');
  $('sel-title').innerHTML =
    `<div class="st" style="color:${s.accent}">${s.title}</div>` +
    `<div class="ss">${s.titleEn} · ${s.style} · ${s.bpm} BPM</div>`;

  const list = $('diff-list');
  list.innerHTML = '';
  for (const d of DIFFICULTIES) {
    const chart = generateChart(songId, d);
    const best = bestFor(scores, chartKey(songId, d));
    const card = document.createElement('div');
    card.className = 'diff-card';
    card.style.setProperty('--c1', s.accent);
    card.innerHTML =
      `<div class="diff-top">` +
        `<span class="diff-name ${d}">${DIFFICULTY_LABEL[d]}</span>` +
        `<span class="diff-num">${chart.notes.length} NOTES · 密度 ${chart.stats.density.toFixed(1)}/s</span>` +
      `</div>` +
      `<div class="diff-detail">${d === 'easy' ? '无长按 · 下落最慢' : d === 'normal' ? '含长按 · 中等密度' : '长按 + 高密度 · 下落最快'}</div>` +
      `<div class="diff-best">` +
        (best
          ? `最佳 <b>${fmtScore(best.score)}</b> · <b>${best.grade}</b> · 连击 <b>${best.maxCombo}</b> · 玩过 ${best.plays} 次`
          : `<span class="nograde">尚未挑战</span>`) +
      `</div>`;
    card.addEventListener('click', () => { unlockAudio(); startGame(songId, d); });
    list.appendChild(card);
  }
}

/* ============================ 局内状态 ============================ */

const game = {
  chart: null,
  g: null,              // createGame 实例
  raf: 0,
  running: false,
  countdownShown: -1,
  lastJudgeId: -1,
  milestoneShown: -1,   // 已演出的连击里程碑数（comboEvents 游标）
  laneFlash: [0, 0, 0, 0],
  pressed: [false, false, false, false],
  startWallMs: 0,
};

const canvas = $('canvas');
const ctx2d = canvas.getContext('2d');

let view = { w: 0, h: 0, dpr: 1, laneW: 0, judgeY: 0, topY: 0 };

/* 命中特效（canvas 内绘制：判定线处的扩散环 + 中心闪光 + 粒子；Perfect 轻微震屏）。
   ★ 需求：点击反馈要更明显 —— 之前只有文字判定 + 泳道按压，落点处没有"打中了"的视觉爆点。 */
const hitFx = [];
let shake = 0;
function spawnHit(lane, verdict) {
  const col = laneColor(lane);
  hitFx.push({ lane, verdict, born: engine.time() * 1000, life: verdict === 'perfect' ? 540 : 380, color: col });
  if (verdict === 'perfect') shake = Math.min(7, shake + 6);
  else if (verdict === 'great') shake = Math.min(4, shake + 2.5);
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  view.w = w; view.h = h; view.dpr = dpr;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  view.laneW = w / LANES;
  view.judgeY = h - Math.max(78, h * 0.13);
  view.topY = 0;
}

window.addEventListener('resize', () => { if (curScreen === 'game') resize(); });
window.addEventListener('orientationchange', () => { setTimeout(() => { if (curScreen === 'game') resize(); }, 120); });

/* ---------- 开始一局 ---------- */

function startGame(songId, difficulty, practice = false) {
  const chart = generateChart(songId, difficulty);
  const problems = validateChart(chart);
  if (problems.length) {
    // 谱面坏了不能进游戏（宁可不玩也不能让玩家打着打着发现漏音符）
    console.error('[neon] 谱面自检失败：', problems);
    return;
  }

  settings.lastSong = songId;
  settings.lastDifficulty = difficulty;
  saveSettings(storage, settings);

  show('game');
  resize();

  const song = songById(songId);
  engine.load(song);

  const easy = settings.easyMode === true;
  game.chart = chart;
  game.g = createGame({
    chart,
    offsetMs: settings.offsetMs,
    practice,
    easy,
    leadInMs: LEAD_IN * 1000,
  });
  game.countdownShown = -1;
  game.lastJudgeId = -1;
  game.milestoneShown = -1;
  game.laneFlash = [0, 0, 0, 0];
  const msEl = $('hud-milestone');
  if (msEl) { msEl.className = 'hud-milestone'; msEl.textContent = ''; }
  game.pressed = [false, false, false, false];
  lastClockT = Number.NaN;
  stallStart = 0;
  clockNoteShown = false;
  const warnEl = $('clock-warning');
  if (warnEl) warnEl.hidden = true;

  paintHud(true);
  $('hud-judge').className = 'hud-judge';
  $('pause-mask').hidden = true;

  /* ★ 内容修订：进局**不再立刻开始下落**。
     原因是玩家从选曲界面点进来的那一刻还没准备好 ——
     音乐直接响起、音符立刻开始掉，等于强迫玩家在 1.2 秒准备段里手忙脚乱。
     现在改成停在一个「准备」层上，按空格 / 点击才开始，
     让"什么时候开始"由玩家自己决定。

     ⚠ 这里**不**调用 engine.start()：浏览器的音频解锁要求
     必须发生在用户手势的同一个调用栈里，所以真正的起播挪到 beginPlay()。
     如果在 startGame 里先 start 再立刻 pause，会留下一个已解锁但停在 0 秒的
     AudioContext —— 再按空格时时间轴对不上，音符会错位。 */
  game.pendingStart = { song, songId, difficulty, practice };
  showReady(song, songId, difficulty);
}

/* ---------- 开场准备层 ---------- */

/** 显示准备层（不开始下落） */
function showReady(song, songId, difficulty) {
  const songEl = $('ready-song');
  const diffEl = $('ready-diff');
  if (songEl) songEl.textContent = song?.title || song?.name || songId || '';
  if (diffEl) {
    const label = DIFFICULTY_LABEL?.[difficulty] || difficulty || '';
    diffEl.textContent = label;
  }
  game.running = false;
  cancelAnimationFrame(game.raf);
  $('ready-mask').hidden = false;
}

/**
 * 真正起播 —— 由空格键或点击准备层触发。
 * ★ 必须由**用户手势**直接调用（不能 setTimeout 里调），
 *   否则浏览器会拒绝解锁 AudioContext，整局变成无声。
 *
 * ⚠ 2026-11-16 实测修复：起播整段包了 try/catch。
 *   之前只要 `engine.start()` 抛一次（音频 context 被系统挂起、currentTime 返回异常值），
 *   准备层已经隐藏、raf 没启动、`game.running` 还是 false —— 玩家看到的就是
 *   "按了开始，什么都没发生"。现在起播失败一律降级为静音计时继续，并给一句提示。
 */
function beginPlay() {
  if (curScreen !== 'game' || !game.pendingStart) return;
  if ($('ready-mask').hidden) return;   // 已经在播了，别重复起播

  const { song } = game.pendingStart;
  game.pendingStart = null;

  $('ready-mask').hidden = true;

  let audioOk = true;
  try {
    unlockAudio();
    engine.start();
  } catch (err) {
    audioOk = false;
    console.warn('[neon] 音频起播失败，改用静音计时：', err && err.message);
    try { engine.forceFallback(-LEAD_IN); } catch { /* 再失败就只剩静音计时 */ }
  }

  try {
    game.g.begin(0);
  } catch (err) {
    console.error('[neon] 局内状态机起播失败：', err);
  }
  game.startWallMs = performance.now();
  game.running = true;
  if (!audioOk) noteClockFallback();

  cancelAnimationFrame(game.raf);
  game.raf = requestAnimationFrame(frame);
}

/* ---------- 时钟看门狗 ----------
 * 症状（2026-11-16 反馈）："按开始后没反应"。
 * 根因：AudioContext 停在 suspended 时 currentTime 不前进，engine.time() 恒等于 -LEAD_IN，
 *       frame() 里 `phase === 'countdown' && timeMs >= 0` 永远不成立 —— 倒计时不动、音符不掉，
 *       但 raf 在跑、日志无异常，所以看起来像"卡死"。
 * 处置：连续 0.6 秒发现时间没走，就把时钟切成挂钟继续（有画面、无音乐），并告知玩家。
 */
let lastClockT = Number.NaN;
let stallStart = 0;
let lastFrameAt = 0;
let clockNoteShown = false;
let clockWarnTimer = 0;

function noteClockFallback() {
  if (clockNoteShown) return;
  clockNoteShown = true;
  const el = $('clock-warning');
  if (!el) return;
  el.hidden = false;
  const retry = $('clock-retry');
  const txt = $('clock-warning-text');
  if (retry && !retry._mgBound) {
    retry._mgBound = true;
    retry.addEventListener('click', function () {
      /* 必须在用户手势的调用栈里 resume，浏览器才放行 —— 本局已切挂钟，下一局恢复有声 */
      unlockAudio();
      if (txt) txt.textContent = '已开启，下一局会正常播放（本局仍为静音计时）';
      retry.hidden = true;
      clearTimeout(clockWarnTimer);
      clockWarnTimer = setTimeout(() => { el.hidden = true; }, 2600);
    });
  }
  clearTimeout(clockWarnTimer);
  clockWarnTimer = setTimeout(() => { el.hidden = true; }, 6000);
}

/**
 * 看门狗必须用「绝对时间差」而不是「每帧累加 dt」：
 *   无头/后台/省电模式下 rAF 可能只有 1~5fps，累加式计时要 8 秒才到 600ms，
 *   而真人看到的卡死不该等 8 秒。这里记"第一次发现时间没走的墙上时刻"，
 *   再用 wallNow - stallStart 判定，帧率多少都不影响灵敏度。
 */
function watchClock(nowMs, wallNow) {
  const prev = lastClockT;
  let advanced;
  if (!Number.isFinite(nowMs)) advanced = false;
  else if (!Number.isFinite(prev)) advanced = true;      // 首帧/刚切换过，先认作在走
  else advanced = Math.abs(nowMs - prev) >= 0.5;        // 0.5ms 以内视为没动
  lastClockT = nowMs;
  if (advanced) { stallStart = 0; return false; }
  if (!stallStart) stallStart = wallNow;
  if (wallNow - stallStart < 600) return false;

  stallStart = 0;
  const from = Number.isFinite(nowMs) ? Math.max(-LEAD_IN, nowMs / 1000) : -LEAD_IN;
  try { engine.forceFallback(from); } catch { /* 忽略 */ }
  lastClockT = Number.NaN;
  noteClockFallback();
  return true;
}

/* ---------- 主循环 ---------- */

function frame() {
  if (!game.running || !game.g) return;
  const wallNow = performance.now();
  const nowMs = engine.time() * 1000;   // 音频时钟（秒 → 毫秒）
  // 音频时钟冻结时（suspended / NaN）就地切换成挂钟，避免"按了开始没反应"
  watchClock(nowMs, wallNow);
  shake *= 0.82;
  const missed = game.g.tick(nowMs);

  if (missed.length) {
    for (const _ of missed) { /* 一次 miss 只放一次反馈 */ }
    flashJudge('miss');
    haptic(24);
  }

  const lv = game.g.lastVerdict;
  const stamp = game.g.history.length;
  if (lv && stamp !== game.lastJudgeId && lv.verdict !== 'empty') {
    game.lastJudgeId = stamp;
    if (lv.verdict !== 'miss') {
      flashJudge(lv.verdict);
      haptic(lv.verdict === 'perfect' ? 8 : lv.verdict === 'great' ? 6 : 4);
      try { engine.hitSound(lv.verdict); } catch { /* 忽略 */ }
    }
  }

  // 连击里程碑演出：逻辑层 COMBO_MILESTONES 已记好，这里只消费新增项。
  // 50 以上才演出（10/25 太密会稀释高光的稀缺感），与方案口径一致。
  const milestones = game.g.comboEvents || [];
  if (milestones.length > game.milestoneShown) {
    for (let i = game.milestoneShown + 1; i < milestones.length; i++) {
      const m = milestones[i];
      if (m.combo >= 50) flashMilestone(m.combo);
    }
    game.milestoneShown = milestones.length - 1;
  }

  draw(nowMs);
  paintHud(false);

  // 倒计时大字
  if (nowMs < 0) {
    const n = Math.ceil(-nowMs / 1000);
    if (n !== game.countdownShown && n > 0) {
      game.countdownShown = n;
      const el = $('hud-countdown');
      el.textContent = String(n);
      el.classList.remove('show');
      void el.offsetWidth;
      el.classList.add('show');
    }
  } else if (game.countdownShown !== 0) {
    game.countdownShown = 0;
    const el = $('hud-countdown');
    el.textContent = 'GO';
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  if (game.g.phase === 'result') { finishGame(); return; }
  game.raf = requestAnimationFrame(frame);
}

/* ---------- 渲染 ---------- */

function laneColor(i) {
  return ['#00e5ff', '#7c4dff', '#ff2fd0', '#00ffa3'][i] || '#00e5ff';
}

function draw(nowMs) {
  const { w, h, laneW, judgeY } = view;
  ctx2d.clearRect(0, 0, w, h);
  ctx2d.save();
  if (shake > 0.15) {
    ctx2d.translate((Math.random() * 2 - 1) * shake, (Math.random() * 2 - 1) * shake * 0.6);
  }

  // 四轨底
  for (let i = 0; i < LANES; i++) {
    const x = i * laneW;
    const c = laneColor(i);
    const g = ctx2d.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0.012)');
    g.addColorStop(0.72, 'rgba(255,255,255,0.03)');
    g.addColorStop(1, hexA(c, 0.1));
    ctx2d.fillStyle = g;
    ctx2d.fillRect(x, 0, laneW, h);

    // 轨线
    ctx2d.strokeStyle = 'rgba(255,255,255,0.055)';
    ctx2d.lineWidth = 1;
    ctx2d.beginPath();
    ctx2d.moveTo(x + 0.5, 0);
    ctx2d.lineTo(x + 0.5, h);
    ctx2d.stroke();

    // 按下反馈
    if (game.pressed[i]) {
      const g2 = ctx2d.createLinearGradient(0, judgeY - 140, 0, h);
      g2.addColorStop(0, hexA(c, 0));
      g2.addColorStop(1, hexA(c, 0.22));
      ctx2d.fillStyle = g2;
      ctx2d.fillRect(x + 1, judgeY - 140, laneW - 2, h - judgeY + 140);
    }
  }

  // 判定线
  const lg = ctx2d.createLinearGradient(0, 0, w, 0);
  lg.addColorStop(0, hexA('#00e5ff', 0.15));
  lg.addColorStop(0.5, hexA('#ff2fd0', 0.85));
  lg.addColorStop(1, hexA('#00e5ff', 0.15));
  ctx2d.strokeStyle = lg;
  ctx2d.lineWidth = 2;
  ctx2d.shadowBlur = 18;
  ctx2d.shadowColor = 'rgba(255,47,208,0.6)';
  ctx2d.beginPath();
  ctx2d.moveTo(0, judgeY + 0.5);
  ctx2d.lineTo(w, judgeY + 0.5);
  ctx2d.stroke();
  ctx2d.shadowBlur = 0;

  // 判定键盘位（四块）
  for (let i = 0; i < LANES; i++) {
    const x = i * laneW;
    const c = laneColor(i);
    const on = game.pressed[i];
    ctx2d.fillStyle = on ? hexA(c, 0.3) : 'rgba(255,255,255,0.05)';
    roundRect(ctx2d, x + laneW * 0.12, judgeY + 12, laneW * 0.76, 40, 9);
    ctx2d.fill();
    ctx2d.strokeStyle = on ? hexA(c, 0.9) : hexA(c, 0.28);
    ctx2d.lineWidth = on ? 2 : 1;
    roundRect(ctx2d, x + laneW * 0.12, judgeY + 12, laneW * 0.76, 40, 9);
    ctx2d.stroke();
  }

  if (!game.chart || !game.g) return;

  // 音符
  const approach = (APPROACH_BY_DIFFICULTY[game.chart.difficulty] || 1.45)
    * (SPEED_PRESETS[settings.speed] || 1);
  const topLimit = -0.05;
  const notes = game.chart.notes;

  for (const n of notes) {
    if (game.g.isConsumed(n.i)) continue;
    const dt = (n.timeMs - nowMs) / 1000;          // 还有多久到判定线
    if (dt > approach || dt < topLimit) continue;
    const c = laneColor(n.lane);
    const x = n.lane * view.laneW;
    const prog = 1 - dt / approach;                // 0（刚出现） → 1（到线）
    const y = (view.topY - 60) + prog * (judgeY + 60 - view.topY);
    const nh = Math.max(9, Math.min(16, view.h * 0.019));
    const nw = view.laneW * 0.8;
    const nx = x + (view.laneW - nw) / 2;

    if (n.kind === 'hold') {
      const tailDt = (n.timeMs + n.holdMs - nowMs) / 1000;
      const progTail = 1 - tailDt / approach;
      const yTail = (view.topY - 60) + progTail * (judgeY + 60 - view.topY);
      const yTop = Math.min(y, yTail);
      const yBot = Math.max(y, yTail);
      const hg = ctx2d.createLinearGradient(0, yTop, 0, yBot);
      hg.addColorStop(0, hexA(c, 0.22));
      hg.addColorStop(1, hexA(c, 0.55));
      ctx2d.fillStyle = hg;
      roundRect(ctx2d, nx, yTop, nw, Math.max(6, yBot - yTop), 6);
      ctx2d.fill();
    }

    const grd = ctx2d.createLinearGradient(nx, 0, nx + nw, 0);
    grd.addColorStop(0, hexA(c, 0.75));
    grd.addColorStop(0.5, '#ffffff');
    grd.addColorStop(1, hexA(c, 0.75));
    ctx2d.fillStyle = grd;
    ctx2d.shadowBlur = fxOn() ? 14 : 0;
    ctx2d.shadowColor = hexA(c, 0.9);
    roundRect(ctx2d, nx, y - nh / 2, nw, nh, nh / 2);
    ctx2d.fill();
    ctx2d.shadowBlur = 0;
  }
  drawEffects(nowMs);
  ctx2d.restore();
}

/** 命中特效渲染：扩散环 + 中心径向闪光 + 环形粒子；随 life 衰减。 */
function drawEffects(nowMs) {
  const { laneW, judgeY } = view;
  for (let i = hitFx.length - 1; i >= 0; i--) {
    const e = hitFx[i];
    const t = (nowMs - e.born) / e.life;
    if (t >= 1) { hitFx.splice(i, 1); continue; }
    const cx = e.lane * laneW + laneW / 2;
    const cy = judgeY + 30;
    const c = e.color;
    const ring = 10 + t * 48;
    ctx2d.beginPath();
    ctx2d.arc(cx, cy, ring, 0, Math.PI * 2);
    ctx2d.strokeStyle = hexA(c, (1 - t) * 0.9);
    ctx2d.lineWidth = 3 * (1 - t) + 1;
    ctx2d.stroke();
    const grd = ctx2d.createRadialGradient(cx, cy, 0, cx, cy, 28 * (1 - t * 0.5));
    grd.addColorStop(0, hexA(c, (1 - t) * 0.5));
    grd.addColorStop(1, hexA(c, 0));
    ctx2d.fillStyle = grd;
    ctx2d.beginPath();
    ctx2d.arc(cx, cy, 28 * (1 - t * 0.5), 0, Math.PI * 2);
    ctx2d.fill();
    const n = 6;
    for (let p = 0; p < n; p++) {
      const ang = (p / n) * Math.PI * 2 + t * 2.2;
      const rad = t * 32;
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad;
      ctx2d.fillStyle = hexA(c, (1 - t) * 0.9);
      ctx2d.beginPath();
      ctx2d.arc(px, py, 2.4 * (1 - t) + 0.6, 0, Math.PI * 2);
      ctx2d.fill();
    }
  }
}

function hexA(hex, a) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

function roundRect(c, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

/* ---------- HUD ---------- */

let hudCache = { scoreTxt: '', combo: -1, acc: -1, prog: -1 };

function paintHud(force) {
  if (!game.g) return;
  const s = game.g.liveStats();

  if (force || s.combo !== hudCache.combo) {
    hudCache.combo = s.combo;
    const el = $('hud-combo');
    if (s.combo >= 2) {
      el.innerHTML = `${s.combo}<small>COMBO</small>`;
      el.classList.add('on');
    } else {
      el.classList.remove('on');
    }
  }
  // 实时分：与 judge.scoreOf 同口径（900000×准确率 + 100000×(最大连击/总音符)）
  const sc = s.judged > 0
    ? 900000 * s.accuracy + 100000 * (s.maxCombo / Math.max(1, game.chart.notes.length))
    : 0;
  const txt = fmtScore(Math.round(sc));
  if (force || txt !== hudCache.scoreTxt) {
    hudCache.scoreTxt = txt;
    $('hud-score').textContent = txt;
  }
  const accPct = s.judged > 0 ? s.accuracy * 100 : 100;
  if (force || Math.abs(accPct - hudCache.acc) > 0.05) {
    hudCache.acc = accPct;
    $('hud-acc').textContent = accPct.toFixed(2) + '%';
  }
  const progPct = s.progress * 100;
  if (force || Math.abs(progPct - hudCache.prog) > 0.3) {
    hudCache.prog = progPct;
    $('hud-prog-bar').style.width = progPct.toFixed(1) + '%';
  }
}

let judgeTimer = 0;
function flashJudge(verdict) {
  const el = $('hud-judge');
  el.textContent = VERDICT_LABEL[verdict] || verdict;
  el.className = 'hud-judge';
  void el.offsetWidth;
  el.classList.add('show', verdict);
  clearTimeout(judgeTimer);
  judgeTimer = setTimeout(() => { el.className = 'hud-judge'; }, 460);
}

/* 连击里程碑高光：50 / 100 / 200 / 400 一次性横幅，带震屏与音效。
   ★ 与判定字分层：判定字常驻中上方，里程碑横幅在偏下位置独立弹出，互不遮挡。 */
let milestoneTimer = 0;
function flashMilestone(combo) {
  const el = $('hud-milestone');
  if (!el) return;
  el.innerHTML = `<b>${combo}</b> COMBO<small>${combo >= 200 ? '无双' : combo >= 100 ? '狂热' : '绝佳'}</small>`;
  el.className = 'hud-milestone';
  void el.offsetWidth;
  el.classList.add('show');
  shake = Math.min(9, shake + 7);
  haptic(30);
  try { engine.hitSound('perfect'); } catch { /* 忽略 */ }
  clearTimeout(milestoneTimer);
  milestoneTimer = setTimeout(() => { el.className = 'hud-milestone'; }, 1100);
}

/* ---------- 结算 ---------- */

function finishGame() {
  game.running = false;
  cancelAnimationFrame(game.raf);
  try { engine.stop(); } catch { /* 忽略 */ }

  const r = game.g.result();                 // r.easy / r.mode 由 game 层给出
  const key = game.chart.key;
  const easyRun = r.easy === true;
  /* N-01：轻松模式读写独立榜，标准榜一个字节都不碰 */
  const board = easyRun ? easyScores : scores;
  const prev = bestFor(board, key);
  const merged = mergeResult(board, key, {
    score: r.score,
    maxCombo: r.maxCombo,
    accuracy: r.accuracy,
    grade: r.grade,
    fullCombo: r.fullCombo,
    cleared: r.cleared,
    counts: r.counts,
    mode: r.mode,
    at: Date.now(),
  }, { practice: game.g.practice });

  if (merged.wrote) {
    if (easyRun) {
      easyScores = merged.store;
      saveEasyScores(storage, easyScores);
    } else {
      scores = merged.store;
      saveScores(storage, scores);
    }
  }

  show('result');
  /* 结果页模式标记：轻松局明确标注，避免玩家误以为进了标准榜 */
  const modeEl = $('res-mode');
  if (modeEl) modeEl.hidden = !easyRun;

  const gradeEl = $('res-grade');
  gradeEl.textContent = r.grade;
  gradeEl.className = 'res-grade ' + r.grade;

  $('res-title').textContent = `${game.chart.title} · ${DIFFICULTY_LABEL[game.chart.difficulty]}`;
  $('res-score').textContent = fmtScore(r.score);

  const badges = [];
  if (r.allPerfect) badges.push('<span class="badge ap">ALL PERFECT</span>');
  else if (r.fullCombo) badges.push('<span class="badge fc">FULL COMBO</span>');
  if (r.cleared && !r.fullCombo && !r.allPerfect) badges.push('<span class="badge cl">CLEAR</span>');
  $('res-badges').innerHTML = badges.join('');

  // 与历史最佳的逐项对比（prev = merge 前的最佳那条，分数唯一权威）。
  // 只在有历史成绩时显示对比徽标，让每局都有可追赶的具体目标。
  const cmp = (cur, best, goodDir, decimals) => {
    if (!prev) return '';
    const c = compareMetric(cur, best, goodDir, decimals);
    if (c.dir === 'flat') return '';
    return `<i class="res-delta ${c.good ? 'good' : 'bad'}">${c.text}</i>`;
  };
  const rows = [
    ['准确率', r.accuracyPct.toFixed(2) + '%', cmp(r.accuracyPct, (prev ? prev.accuracy : 0) * 100, 'up', 2)],
    ['最大连击', r.maxCombo + ' / ' + game.chart.notes.length, cmp(r.maxCombo, prev ? prev.maxCombo : 0, 'up', 0)],
    ['分数', fmtScore(r.score), cmp(r.score, prev ? prev.score : 0, 'up', 0)],
    ['PERFECT', r.counts.perfect, cmp(r.counts.perfect, prev ? prev.counts.perfect : 0, 'up', 0)],
    ['GREAT', r.counts.great, cmp(r.counts.great, prev ? prev.counts.great : 0, 'up', 0)],
    ['GOOD', r.counts.good, cmp(r.counts.good, prev ? prev.counts.good : 0, 'up', 0)],
    ['MISS', r.counts.miss, cmp(r.counts.miss, prev ? prev.counts.miss : 0, 'down', 0)],
  ];
  $('res-rows').innerHTML = rows.map(
    ([k, v, delta]) => `<div class="res-row"><span>${k}</span><b>${v}${delta || ''}</b></div>`,
  ).join('');

  const isNew = merged.wrote && (!prev || r.score > prev.score);
  $('res-new').hidden = !isNew;
}

/* ---------- 输入 ---------- */

const KEYMAP = { d: 0, f: 1, j: 2, k: 3, D: 0, F: 1, J: 2, K: 3, KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3 };

/* 准备层：空格 / 回车 / 点击 都能开始 */
document.addEventListener('keydown', (e) => {
  if (curScreen !== 'game') return;
  const rm = $('ready-mask');
  if (!rm || rm.hidden) return;
  if (e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar' || e.code === 'Enter') {
    e.preventDefault();     // 空格默认会滚页面
    if (e.repeat) return;   // 按住不放不要连续触发
    beginPlay();
  }
});

(() => {
  const rm = $('ready-mask');
  if (!rm) return;
  // pointerdown 比 click 更靠前也更可靠：
  //   · 移动端某些浏览器在 canvas 覆盖层上会吞掉 click；
  //   · 起播必须落在"用户手势"的同一调用栈里，pointerdown 天然满足。
  // beginPlay 内部有 `ready-mask 已隐藏就返回` 的守卫，这里不会被触发两次。
  rm.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    beginPlay();
  });
  rm.addEventListener('click', (e) => {
    e.preventDefault();
    beginPlay();
  });
})();

function pressLane(lane) {
  if (curScreen !== 'game' || !game.g || !game.running) return;
  if (game.g.phase !== 'playing') return;
  game.pressed[lane] = true;
  syncLaneHits();
  const nowMs = engine.time() * 1000;
  const res = game.g.press(lane, nowMs);
  if (!res) return;
  if (!res.pending && res.verdict && res.verdict !== 'miss') {
    // 命中即就地迸发特效（带泳道坐标，精准落在判定线该轨位置）
    spawnHit(lane, res.verdict);
  }
}

function releaseLane(lane) {
  game.pressed[lane] = false;
  syncLaneHits();
  if (curScreen !== 'game' || !game.g || !game.running) return;
  const nowMs = engine.time() * 1000;
  const res = game.g.release(lane, nowMs);
  if (res) flashJudge(res.verdict);
}

function syncLaneHits() {
  qsa('.lane-hit').forEach((el, i) => el.classList.toggle('on', !!game.pressed[i]));
}

document.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const lane = KEYMAP[e.code] ?? KEYMAP[e.key];
  if (lane === undefined) return;
  e.preventDefault();
  if (curScreen === 'game') pressLane(lane);
});

document.addEventListener('keyup', (e) => {
  const lane = KEYMAP[e.code] ?? KEYMAP[e.key];
  if (lane === undefined) return;
  e.preventDefault();
  if (curScreen === 'game') releaseLane(lane);
});

/* 触摸：整个游戏屏按 x 坐标分四段 */
const activeTouches = new Map();

function laneAt(clientX) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  return clamp(Math.floor(x / (rect.width / LANES)), 0, LANES - 1);
}

canvas.addEventListener('touchstart', (e) => {
  if (curScreen !== 'game') return;
  e.preventDefault();
  unlockAudio();
  for (const t of e.changedTouches) {
    const lane = laneAt(t.clientX);
    activeTouches.set(t.identifier, lane);
    pressLane(lane);
  }
}, { passive: false });

canvas.addEventListener('touchend', (e) => {
  if (curScreen !== 'game') return;
  e.preventDefault();
  for (const t of e.changedTouches) {
    const lane = activeTouches.get(t.identifier);
    if (lane === undefined) continue;
    activeTouches.delete(t.identifier);
    releaseLane(lane);
  }
}, { passive: false });

canvas.addEventListener('touchcancel', (e) => {
  for (const t of e.changedTouches) {
    const lane = activeTouches.get(t.identifier);
    if (lane === undefined) continue;
    activeTouches.delete(t.identifier);
    releaseLane(lane);
  }
}, { passive: true });

/* 鼠标（桌面调试） */
canvas.addEventListener('mousedown', (e) => {
  if (curScreen !== 'game') return;
  e.preventDefault();
  unlockAudio();
  pressLane(laneAt(e.clientX));
});
canvas.addEventListener('mouseup', (e) => {
  if (curScreen !== 'game') return;
  releaseLane(laneAt(e.clientX));
});

/* 触摸泳道反馈条 */
(function mountLaneHits() {
  const wrap = $('lane-hits');
  if (!wrap) return;
  for (let i = 0; i < LANES; i++) {
    const d = document.createElement('div');
    d.className = 'lane-hit';
    wrap.appendChild(d);
  }
})();

/* ---------- 暂停 / 退出 ---------- */

function pauseGame() {
  if (curScreen !== 'game' || !game.running) return;
  game.running = false;
  cancelAnimationFrame(game.raf);
  try { engine.pause(); } catch { /* 忽略 */ }
  game.g.pause(engine.time() * 1000);
  $('pause-mask').hidden = false;
}

function resumeGame() {
  if (curScreen !== 'game' || game.running) return;
  $('pause-mask').hidden = true;
  unlockAudio();
  try { engine.resume(); } catch { /* 忽略 */ }
  game.g.resume();
  game.running = true;
  game.lastJudgeId = -1;
  game.raf = requestAnimationFrame(frame);
}

function quitToMenu() {
  game.running = false;
  game.pendingStart = null;           // 准备层没开始就退出时，别留下悬空的起播状态
  cancelAnimationFrame(game.raf);
  try { engine.stop(); } catch { /* 忽略 */ }
  $('pause-mask').hidden = true;
  const rm = $('ready-mask');
  if (rm) rm.hidden = true;
  show('menu');
  renderMenu();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (curScreen === 'game' && game.running) pauseGame();
    try { engine.pause(); } catch { /* 忽略 */ }
  } else if (curScreen === 'game' && !game.running && $('pause-mask').hidden === false) {
    // 回来不自动继续：让玩家自己点，避免"回来就掉一串 miss"
  }
});

/* ============================ 设置面板 ============================ */

function paintSettings() {
  $('set-offset').value = String(settings.offsetMs);
  $('set-offset-val').textContent = (settings.offsetMs > 0 ? '+' : '') + settings.offsetMs + ' ms';
  $('set-volume').value = String(Math.round((settings.volume || 0) * 100));
  $('set-volume-val').textContent = Math.round((settings.volume || 0) * 100) + '%';
  qsa('#set-speed button').forEach((b) => b.classList.toggle('on', b.dataset.speed === settings.speed));
  $('set-fx').dataset.on = settings.flash === false ? '0' : '1';
  $('set-fx').textContent = settings.flash === false ? '关' : '开';
  /* N-01：轻松模式开关态 */
  const easyEl = $('set-easy');
  if (easyEl) {
    easyEl.dataset.on = settings.easyMode === true ? '1' : '0';
    easyEl.textContent = settings.easyMode === true ? '开' : '关';
    easyEl.setAttribute('aria-expanded', settings.easyMode === true ? 'true' : 'false');
  }
}

function persistSettings() {
  saveSettings(storage, settings);
  paintSettings();
}

$('btn-settings').addEventListener('click', () => { paintSettings(); $('overlay-settings').hidden = false; });
$('btn-close-settings').addEventListener('click', () => { $('overlay-settings').hidden = true; });
$('overlay-settings').addEventListener('click', (e) => {
  if (e.target === $('overlay-settings')) $('overlay-settings').hidden = true;
});

$('btn-help').addEventListener('click', () => { $('overlay-help').hidden = false; });
$('btn-close-help').addEventListener('click', () => { $('overlay-help').hidden = true; });
$('overlay-help').addEventListener('click', (e) => {
  if (e.target === $('overlay-help')) $('overlay-help').hidden = true;
});

$('set-offset').addEventListener('input', (e) => {
  settings.offsetMs = clamp(Math.round(Number(e.target.value) || 0), -MAX_OFFSET_MS, MAX_OFFSET_MS);
  $('set-offset-val').textContent = (settings.offsetMs > 0 ? '+' : '') + settings.offsetMs + ' ms';
});
$('set-offset').addEventListener('change', persistSettings);

$('set-volume').addEventListener('input', (e) => {
  settings.volume = clamp((Number(e.target.value) || 0) / 100, 0, 1);
  $('set-volume-val').textContent = Math.round(settings.volume * 100) + '%';
});
$('set-volume').addEventListener('change', persistSettings);

qsa('#set-speed button').forEach((b) => {
  b.addEventListener('click', () => {
    settings.speed = b.dataset.speed;
    persistSettings();
  });
});

$('set-fx').addEventListener('click', () => {
  settings.flash = settings.flash === false;
  persistSettings();
});

/* N-01：轻松模式开关。开关只改设置，下一局生效；不改正在进行的对局。 */
$('set-easy').addEventListener('click', () => {
  settings.easyMode = settings.easyMode !== true;
  persistSettings();
});

$('btn-clear').addEventListener('click', () => {
  if (!confirm('清除全部成绩？（含标准榜与轻松榜，不可恢复）')) return;
  scores = emptyScores();
  easyScores = emptyScores();
  clearAll(storage);
  saveScores(storage, scores);
  saveEasyScores(storage, easyScores);
  $('overlay-settings').hidden = true;
  renderMenu();
});

/* ============================ 其它按钮 ============================ */

$('btn-back-menu').addEventListener('click', () => { show('menu'); renderMenu(); });
$('btn-pause').addEventListener('click', pauseGame);
$('btn-quit').addEventListener('click', pauseGame);
$('btn-resume').addEventListener('click', resumeGame);
$('btn-restart').addEventListener('click', () => {
  if (!game.chart) return;
  startGame(game.chart.songId, game.chart.difficulty, game.g && game.g.practice);
});
$('btn-to-menu').addEventListener('click', quitToMenu);
$('btn-again').addEventListener('click', () => {
  if (!game.chart) return show('menu');
  startGame(game.chart.songId, game.chart.difficulty, game.g && game.g.practice);
});
$('btn-res-menu').addEventListener('click', () => { show('menu'); renderMenu(); });

/* ============================ 自动校准 V-08 ============================
 * 8 拍跟随点击：用固定节拍（600ms / 100BPM）视觉打点，玩家跟着点，
 * 取「点击时刻 - 节拍时刻」的中位数作为建议 offset（正值=习惯偏晚）。
 * 纯 performance.now() 计时，不碰 AudioContext / beginPlay / 看门狗。
 * 幂等：所有监听只绑一次（dataset.bound 守卫），状态存在闭包对象里，
 *       重复开关面板会 reset，绝不累积拍子或监听。
 */
const BEAT_MS = 600;
const BEATS = 8;
const calib = {
  running: false,
  startAt: 0,
  nextBeat: 0,
  beatIndex: 0,
  deltas: [],
  raf: 0,
  timer: 0,
  prevOffset: 0,
  suggestion: null,
};

function calibReset() {
  calib.running = false;
  calib.beatIndex = 0;
  calib.deltas = [];
  calib.suggestion = null;
  if (calib.raf) { cancelAnimationFrame(calib.raf); calib.raf = 0; }
  if (calib.timer) { clearTimeout(calib.timer); calib.timer = 0; }
  const dots = $('calib-dots');
  if (dots) dots.textContent = '';
  const beat = $('calib-beat');
  if (beat) beat.textContent = '准备开始…';
  const tap = $('calib-tap');
  if (tap) { tap.disabled = false; tap.textContent = '点我开始'; }
  const result = $('calib-result');
  if (result) result.textContent = '';
  const apply = $('calib-apply');
  if (apply) apply.hidden = true;
  const undo = $('calib-undo');
  if (undo) undo.hidden = true;
}

function calibOpen() {
  calib.prevOffset = settings.offsetMs;      // 记住原值，供撤销
  calib.suggestion = null;
  calibReset();
  $('overlay-calib').hidden = false;
}

function calibClose() {
  calibReset();
  $('overlay-calib').hidden = true;
  $('overlay-settings').hidden = false;
}

/** 中位数（抗离群：偶尔一次手抖不影响结果）。 */
function medianOf(nums) {
  if (!nums.length) return 0;
  const s = nums.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function calibTick() {
  if (!calib.running) return;
  const now = performance.now();
  const beat = $('calib-beat');
  /* 逐拍推进：到点就闪一下 */
  while (calib.beatIndex < BEATS && now >= calib.startAt + calib.beatIndex * BEAT_MS) {
    if (beat) {
      beat.textContent = '哒';
      beat.classList.remove('flash');
      void beat.offsetWidth;              // 重启动画（幂等：先 remove 再 reflow）
      beat.classList.add('flash');
    }
    try { if (navigator.vibrate) navigator.vibrate(12); } catch { /* 忽略 */ }
    calib.beatIndex++;
  }
  if (calib.beatIndex >= BEATS) {
    /* 最后一拍后再留一个 BEAT_MS 收尾（仍接受点击），然后结算 */
    if (!calib.timer) calib.timer = setTimeout(calibFinish, BEAT_MS);
    calib.raf = requestAnimationFrame(calibTick);   // 保持循环，靠 timer 收尾
    return;
  }
  calib.raf = requestAnimationFrame(calibTick);
}

function calibFinish() {
  const raw = medianOf(calib.deltas.map((d) => d.delta));
  /* 建议偏移 = 中位差，夹到 ±200ms（与 clampOffset 同口径），取整到 5ms 步长 */
  const suggestion = clamp(Math.round(raw / 5) * 5, -MAX_OFFSET_MS, MAX_OFFSET_MS);
  calib.suggestion = suggestion;
  const result = $('calib-result');
  if (result) {
    result.textContent = calib.deltas.length
      ? `建议偏移 ${suggestion > 0 ? '+' : ''}${suggestion} ms（基于 ${calib.deltas.length} 次点击中位数）`
      : '没记录到点击，请跟随节拍再试一次';
  }
  const apply = $('calib-apply');
  if (apply) apply.hidden = !calib.deltas.length;
  const tap = $('calib-tap');
  if (tap) { tap.disabled = true; tap.textContent = '已完成'; }
  const beat = $('calib-beat');
  if (beat) beat.textContent = '完成';
}

function calibStart() {
  calibReset();
  calib.running = true;
  calib.startAt = performance.now() + 400;   // 400ms 预备
  const tap = $('calib-tap');
  if (tap) { tap.textContent = '跟着「哒」点我'; }
  const result = $('calib-result');
  if (result) result.textContent = '听到「哒」就点，共 8 次…';
  calib.raf = requestAnimationFrame(calibTick);
}

function calibOnTap() {
  if (!calib.running) return;
  const now = performance.now();
  /* 找最近一拍的时刻 */
  let nearest = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < BEATS; i++) {
    const t = calib.startAt + i * BEAT_MS;
    const diff = Math.abs(now - t);
    if (diff < bestDiff) { bestDiff = diff; nearest = i; }
  }
  if (nearest < 0 || bestDiff > BEAT_MS / 2) return;  // 点得太偏，忽略
  /* 同一拍只记一次，防止连点刷数据 */
  if (calib.deltas.some((d) => d.idx === nearest)) return;
  calib.deltas.push({ idx: nearest, delta: now - (calib.startAt + nearest * BEAT_MS) });
  const dots = $('calib-dots');
  if (dots) dots.textContent = '●'.repeat(calib.deltas.length) + '○'.repeat(Math.max(0, BEATS - calib.deltas.length));
}

/* 绑定一次（幂等守卫） */
(function bindCalib() {
  const open = $('btn-calibrate');
  if (!open || open.dataset.bound) return;
  open.dataset.bound = '1';
  open.addEventListener('click', () => { calibOpen(); });
  $('calib-tap').addEventListener('click', () => {
    if (!calib.running && calib.beatIndex === 0) calibStart();
    else calibOnTap();
  });
  $('calib-close').addEventListener('click', calibClose);
  $('overlay-calib').addEventListener('click', (e) => {
    if (e.target === $('overlay-calib')) calibClose();
  });
  $('calib-apply').addEventListener('click', () => {
    if (calib.suggestion == null) return;
    settings.offsetMs = calib.suggestion;
    persistSettings();
    const result = $('calib-result');
    if (result) result.textContent = `已应用 ${settings.offsetMs > 0 ? '+' : ''}${settings.offsetMs} ms，可随时撤销或手动拖动`;
    $('calib-apply').hidden = true;
    $('calib-undo').hidden = false;
  });
  $('calib-undo').addEventListener('click', () => {
    settings.offsetMs = calib.prevOffset;
    persistSettings();
    const result = $('calib-result');
    if (result) result.textContent = `已撤销，恢复为 ${settings.offsetMs > 0 ? '+' : ''}${settings.offsetMs} ms`;
    $('calib-undo').hidden = true;
  });
})();

/* ============================ 启动 ============================ */

function boot() {
  // 首帧后移除加载指示
  /* 主菜单阶段也先把画布尺寸理顺：canvas 默认是 300×150，
     不初始化的话菜单阶段是个未定义尺寸的画布，且从菜单进游戏时会有一次布局跳变。 */
  resize();
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const b = $('boot');
      if (b) {
        b.classList.add('gone');
        setTimeout(() => b.remove(), 400);
      }
    });
  });

  if (settings.muted === false && settings.volume === 0) settings.volume = 0.8;
  renderMenu();
  paintSettings();
  show('menu');

  // 首次交互解锁音频
  const once = () => {
    unlockAudio();
    document.removeEventListener('pointerdown', once);
    document.removeEventListener('keydown', once);
  };
  document.addEventListener('pointerdown', once, { passive: true });
  document.addEventListener('keydown', once);

  // 诊断出口（探针与手测用）
  window.NEON = {
    engine, get scores() { return scores; }, get settings() { return settings; },
    get game() { return game.g; }, get chart() { return game.chart; },
    startGame, show, renderMenu, pauseGame, resumeGame,
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
