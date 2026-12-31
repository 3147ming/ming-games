/**
 * 音效控制（WebAudio API：真实采样为主 + 程序化合成为辅）
 *
 * 采样层（CC0，assets/audio/**）：界面点击/面板开合/材质命中 + Q2-real 的 28 条真实录音
 * （枪声 22 / 换弹切枪机械 4 / 起跳落地 2）。主发声路径全部走采样，经同一套空间链输出。
 * 合成层（振荡器 + 噪声缓冲 + 滤波器 + 增益包络）：命中/撤离/UI 提示等短音，以及采样未就绪时的临时兜底。
 *
 * Q2：武器分型画像与单发声构建器拆到 audio-profiles.js（六桶 + 消音画像）；
 * 空间参数（距离增益 / 空气吸收 / 隔墙遮挡 / 声像）拆到 spatial-audio.js；
 * 采样抽变体纯规则拆到 audio-samples.js；
 * 本文件只负责 AudioContext 生命周期、采样解码/预热、总线接线、并发/节点清理与 onViewEvent 挂接。
 *
 * Q2-real（真实采样）：主发声路径改为 28 条 CC0 真实录音（assets/audio/{gunshots,mech,jump}）：
 *  - 枪声：按桶选采样数组做「随机起点 round-robin + 不重复相邻变体」+ rate 0.95~1.05 / gain ±5% 抖动，
 *    经 createSampleVoice 走与合成完全相同的空间链；**不创建振荡器**（旧的五层合成只在采样未就绪时兜底）。
 *  - 换弹（reloadStage 唯一入口）/切枪（onViewEvent('swap') 唯一入口）走真实机械采样；跳跃起落走 jump 采样。
 *  - 全局同时活跃枪声 BufferSource 上限 MAX_ACTIVE_SHOT_SAMPLES=8，超出对最旧一路 12ms 淡出后 stop。
 */
import { SWAP_PROFILE, createSampleVoice, createShotVoice, resolveShotSpec } from './audio-profiles.js';
import { MAX_ENEMY_SHOT_VOICES, planShotSpatial, trimEnemyVoices } from './spatial-audio.js';
import {
  MAX_ACTIVE_SHOT_SAMPLES, SAMPLE_FAMILY_KEYS, pickSampleIndex,
  createVariantState, sampleFamilyFor, sampleGainJitter, sampleRateJitter,
  SUPPRESSED_SAMPLE_GAIN, SUPPRESSED_SAMPLE_LP_HZ,
} from './audio-samples.js';

/**
 * 采样音效清单（CC0）。路径相对 assets/audio/。
 *
 * 原 9 条 Kenney 采样：界面点击/面板开合/材质命中；
 * Q2-real 追加 28 条真实录音：22 条枪声（六桶变体 + 消音）、4 条换弹/切枪机械声、2 条起跳/落地声。
 * 主发声路径全部走真实采样（见 shot / swap / jump / reloadStage），旧五层合成只在采样未就绪时兜底。
 * 导出是为了让 p24 护栏能在 Node 里直接核对"每个文件都真的在磁盘上"。
 */
export const SAMPLE_FILES = {
  click: 'kenney-interface-sounds/click_001.ogg',
  select: 'kenney-interface-sounds/select_001.ogg',
  open: 'kenney-interface-sounds/open_001.ogg',
  close: 'kenney-interface-sounds/close_001.ogg',
  error: 'kenney-interface-sounds/error_001.ogg',
  impactMetal: 'kenney-impact-sounds/impactMetal_medium_000.ogg',
  impactPlate: 'kenney-impact-sounds/impactPlate_heavy_000.ogg',
  impactWood: 'kenney-impact-sounds/impactGeneric_light_000.ogg',
  impactGlass: 'kenney-impact-sounds/impactGlass_heavy_000.ogg',
  // ---- Q2-real 真实采样（CC0 录音切分，出处见 assets/audio/CREDITS.md）：22 枪声 + 4 机械 + 2 跳跃 ----
  gun_rifle_1: 'gunshots/rifle_1.ogg',
  gun_rifle_2: 'gunshots/rifle_2.ogg',
  gun_rifle_3: 'gunshots/rifle_3.ogg',
  gun_sniper_1: 'gunshots/sniper_1.ogg',
  gun_sniper_2: 'gunshots/sniper_2.ogg',
  gun_sniper_3: 'gunshots/sniper_3.ogg',
  gun_shotgun_1: 'gunshots/shotgun_1.ogg',
  gun_shotgun_2: 'gunshots/shotgun_2.ogg',
  gun_shotgun_3: 'gunshots/shotgun_3.ogg',
  gun_mg_1: 'gunshots/mg_1.ogg',
  gun_mg_2: 'gunshots/mg_2.ogg',
  gun_mg_3: 'gunshots/mg_3.ogg',
  gun_mg_4: 'gunshots/mg_4.ogg',
  gun_smg_1: 'gunshots/smg_1.ogg',
  gun_smg_2: 'gunshots/smg_2.ogg',
  gun_smg_3: 'gunshots/smg_3.ogg',
  gun_pistol_1: 'gunshots/pistol_1.ogg',
  gun_pistol_2: 'gunshots/pistol_2.ogg',
  gun_pistol_3: 'gunshots/pistol_3.ogg',
  gun_sup_1: 'gunshots/suppressed_1.ogg',
  gun_sup_2: 'gunshots/suppressed_2.ogg',
  gun_sup_3: 'gunshots/suppressed_3.ogg',
  mech_mag_out: 'mech/mag_out.ogg',
  mech_mag_in: 'mech/mag_in.ogg',
  mech_bolt: 'mech/bolt.ogg',
  mech_swap: 'mech/swap.ogg',
  jump_takeoff: 'jump/jump_takeoff.ogg',
  jump_land: 'jump/jump_land.ogg',
};

/** 采样根目录（与 SAMPLE_FILES 的相对路径拼起来就是完整 URL） */
const SAMPLE_BASE = new URL('../assets/audio/', import.meta.url);

/**
 * 创建音频控制器。首次用户交互后调用 ensure() 初始化 AudioContext。
 * @returns {object} 音频控制器
 */
export function createAudio() {
  let ctx = null;
  let master = null;
  let noiseBuffer = null;
  let volume = 0.6;
  let muted = false;
  let reverbSend = null; // 混响总线（send 端），不支持 ConvolverNode 时为 null
  let reverb = null; // P12 双 IR 湿声节点组（室外长尾 / 室内短尾）
  let interiorMix = -1; // 上次室内比例，用于 setInterior 节流，避免每帧写参数自动化
  let ambientWind = null; // 持续风声节点组
  let tension = null; // 战斗紧张层节点组

  /* ---------------- Q2：单发声枪声生命周期（活跃计数 / 并发裁剪 / 节点回收） ---------------- */
  const shotVoices = new Set(); // 活跃单发声记录 { id, enemy, gain, endAt, voice, released, timer }
  let shotVoiceSeq = 0;
  let shotCreated = 0;

  /** 释放一路单发声：断开全部临时节点并清计时器（幂等） */
  function releaseShotVoice(rec) {
    if (!rec || rec.released) return;
    rec.released = true;
    shotVoices.delete(rec);
    if (rec.timer) { try { clearTimeout(rec.timer); } catch (e) { /* ignore */ } rec.timer = 0; }
    const v = rec.voice;
    if (!v) return;
    for (const s of v.sources) { try { s.onended = null; } catch (e) { /* ignore */ } }
    for (const n of v.nodes) { try { n.disconnect(); } catch (e) { /* 已断开 */ } }
  }

  /** 兜底清理：时间已过的活跃记录直接回收（即使 onended/计时器被后台节流延迟） */
  function pruneShotVoices() {
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const rec of [...shotVoices]) {
      if (now >= rec.endAt + 0.05) releaseShotVoice(rec);
    }
  }

  /** 12ms 淡出并停止一路已登记枪声（偷声保护）：立即移出活跃集，节点延迟断开避免爆音 */
  function fadeOutShotVoice(rec, ms = 12) {
    if (!rec || rec.released) return;
    rec.released = true;
    rec.fading = true;
    shotVoices.delete(rec);
    if (rec.timer) { try { clearTimeout(rec.timer); } catch (e) { /* ignore */ } rec.timer = 0; }
    const v = rec.voice;
    if (!v || !ctx) return;
    const now = ctx.currentTime;
    const sec = Math.max(0.001, ms / 1000);
    try {
      if (v.out && v.out.gain) {
        const g = v.out.gain;
        const cur = Number.isFinite(g.value) ? g.value : 0;
        g.cancelScheduledValues(now);
        g.setValueAtTime(cur, now);
        g.linearRampToValueAtTime(0, now + sec);
      }
      for (const src of v.sources || []) { try { src.stop(now + sec + 0.003); } catch (e) { /* 已停止 */ } }
    } catch (e) { /* ignore */ }
    try {
      setTimeout(() => {
        for (const src of v.sources || []) { try { src.onended = null; } catch (e) { /* ignore */ } }
        for (const n of v.nodes || []) { try { n.disconnect(); } catch (e) { /* 已断开 */ } }
      }, ms + 60);
    } catch (e) {
      for (const n of v.nodes || []) { try { n.disconnect(); } catch (e2) { /* ignore */ } }
    }
  }

  /** 登记一路刚建好的单发声（枪声 / 切枪共用）：计数 + 收尾双保险（源 onended + 兜底计时） */
  function registerShotVoice(voice, gain, meta = {}) {
    shotCreated += 1;
    const rec = {
      id: (shotVoiceSeq += 1),
      enemy: !!meta.enemy,
      kind: meta.kind || 'shot',
      key: meta.key || '',
      gain: Number.isFinite(gain) ? gain : 0,
      endAt: voice.endAt,
      voice,
      released: false,
      fading: false,
      timer: 0,
    };
    shotVoices.add(rec);
    try {
      if (voice.longestSource) voice.longestSource.onended = () => releaseShotVoice(rec);
    } catch (e) { /* ignore */ }
    try {
      const ms = Math.max(80, (voice.endAt - ctx.currentTime) * 1000 + 140);
      rec.timer = setTimeout(() => releaseShotVoice(rec), ms);
    } catch (e) { rec.timer = 0; }
    return rec;
  }

  /**
   * 全局同时活跃的枪声上限（MAX_ACTIVE_SHOT_SAMPLES=8）：超出时对最旧一路 12ms 淡出后 stop。
   * 只统计 kind==='shot'（切枪音不占额度）；正在淡出的已移出活跃集，不重复计数。
   */
  function enforceShotCap(limit = MAX_ACTIVE_SHOT_SAMPLES) {
    const cap = Math.max(1, Math.floor(Number.isFinite(limit) ? limit : MAX_ACTIVE_SHOT_SAMPLES));
    for (;;) {
      const shots = [];
      for (const rec of shotVoices) if (rec.kind === 'shot' && !rec.released) shots.push(rec);
      if (shots.length < cap) return;
      fadeOutShotVoice(shots[0], 12);
    }
  }

  /* ---------------- Q2-real：真实采样选择与发声 ---------------- */
  const shotVariantState = new Map(); // familyId -> { cursor, last }（随机起点 round-robin 状态）

  /** 按家族抽一条已加载采样：round-robin + 不连续重复同一变体；该家族全未加载返回 null */
  function pickLoadedSample(keys, familyId) {
    const avail = [];
    for (let i = 0; i < keys.length; i += 1) {
      const buf = sampleBuf.get(keys[i]);
      if (buf) avail.push({ key: keys[i], buf });
    }
    if (!avail.length) return null;
    let st = shotVariantState.get(familyId);
    if (!st) { st = createVariantState(); shotVariantState.set(familyId, st); }
    const pick = pickSampleIndex(avail.length, st.cursor, st.last, Math.random);
    st.cursor = pick.nextCursor;
    st.last = pick.index;
    return avail[pick.index];
  }

  /**
   * 用真实采样发一声（枪声 / 切枪）：抽变体 → rate/gain 微抖动 → 走 createSampleVoice 空间链 → 登记。
   * 采样未加载时返回 false，由调用方决定是否走合成兜底。
   * @param {string[]} keys 候选采样 key 数组
   * @param {string} familyId round-robin 状态键
   * @param {object} spatial planShotSpatial 结果（或 {gain,pan,airCutoff,occCutoff,dryMul,wetMul}）
   * @param {boolean} enemy 是否计入敌人并发上限
   * @param {object} [opts] { kind, wetSend, rate, gain, jitterGain }
   * @returns {boolean}
   */
  function spawnSampleVoice(keys, familyId, spatial, enemy, opts = {}) {
    const picked = pickLoadedSample(keys, familyId);
    if (!picked) return false;
    const rate = Number.isFinite(opts.rate) ? opts.rate : sampleRateJitter(Math.random);
    const gainBase = Number.isFinite(opts.gain) ? opts.gain : spatial.gain;
    const gain = opts.jitterGain === false ? gainBase : gainBase * sampleGainJitter(Math.random);
    let voice = null;
    try {
      voice = playBufferSample(picked.buf, {
        spatial: true,
        dest: master,
        wetDest: reverbSend,
        wetSend: Number.isFinite(opts.wetSend) ? opts.wetSend : 0,
        gain,
        pan: spatial.pan,
        airCutoff: spatial.airCutoff,
        occCutoff: spatial.occCutoff,
        dryMul: spatial.dryMul,
        wetMul: spatial.wetMul,
        rate,
        toneLowpassHz: opts.toneLowpassHz,
      });
    } catch (e) {
      voice = null;
    }
    if (!voice) return false;
    noteSamplePlay(picked.key, picked.buf, voice, gain);
    registerShotVoice(voice, gain, { enemy, kind: opts.kind || 'shot', key: picked.key });
    return true;
  }

  /**
   * 创建并登记一路合成单发声（Q2-real 起仅作采样未就绪时的临时兜底 + 切枪兜底）。
   * @param {object} spec resolveShotSpec 结果或画像对象
   * @param {object} spatial planShotSpatial 结果
   * @param {boolean} enemy 是否计入敌人并发上限
   * @param {object} [opts] { kind: 'shot'|'swap' }
   * @returns {boolean}
   */
  function spawnShotVoice(spec, spatial, enemy, opts = {}) {
    const kind = opts.kind || 'shot';
    if (kind === 'shot') enforceShotCap(MAX_ACTIVE_SHOT_SAMPLES);
    let voice;
    try {
      voice = createShotVoice(ctx, spec, {
        noiseBuffer,
        dest: master,
        wetDest: reverbSend,
        gain: spatial.gain,
        airCutoff: spatial.airCutoff,
        occCutoff: spatial.occCutoff,
        pan: spatial.pan,
        dryMul: spatial.dryMul,
        wetMul: spatial.wetMul,
        wetSend: spec && spec.profile ? spec.profile.wet : (spec && spec.wet),
        rng: Math.random, // 绝不使用 world.rng：那是玩法随机流
      });
    } catch (e) {
      return false; // 节点创建失败静默返回，绝不影响游戏循环
    }
    registerShotVoice(voice, spatial.gain, { enemy, kind, key: '' });
    return true;
  }

  /**
   * 程序化生成一条脉冲响应（零外部音频文件）。
   * 噪声由整数哈希推导，同种子结果一致；bright 越低高频越少，室内反射更闷。
   * @param {number} dur 秒
   * @param {number} decay 衰减指数
   * @param {number} bright 一阶低通系数 0~1
   * @param {number} seed 种子
   * @returns {AudioBuffer}
   */
  function makeIR(dur, decay, bright, seed) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i += 1) {
        let h = Math.imul(i + seed + ch * 8191, 0x9e3779b1);
        h ^= h >>> 16;
        h = Math.imul(h, 0x7feb352d);
        h ^= h >>> 15;
        const white = ((h >>> 0) / 4294967296) * 2 - 1;
        lp += (white - lp) * bright;
        d[i] = lp * (1 - i / len) ** decay;
      }
    }
    return ir;
  }

  /**
   * 双路混响：室外 1.6s 长尾、室内 0.55s 短闷尾，共用一个 send 输入，
   * 由 setInterior() 交叉渐变两条湿声增益。任一节点不可用时整体降级为无混响。
   * @returns {object|null} { send, outdoorWet, indoorWet }
   */
  function buildReverb() {
    try {
      const send = ctx.createGain();
      send.gain.value = 0.9;
      const outdoor = ctx.createConvolver();
      outdoor.buffer = makeIR(1.6, 2.6, 0.85, 0x51a7);
      const indoor = ctx.createConvolver();
      indoor.buffer = makeIR(0.55, 3.6, 0.45, 0x7c31);
      const outdoorWet = ctx.createGain();
      outdoorWet.gain.value = 0.9;
      const indoorWet = ctx.createGain();
      indoorWet.gain.value = 0.2;
      send.connect(outdoor);
      outdoor.connect(outdoorWet);
      outdoorWet.connect(master);
      send.connect(indoor);
      indoor.connect(indoorWet);
      indoorWet.connect(master);
      return { send, outdoorWet, indoorWet };
    } catch {
      return null; // 某些环境没有 ConvolverNode，静默降级为无混响
    }
  }

  // resume() 返回 Promise；浏览器拒绝自动恢复时不能让每个 tone 都抛 unhandled rejection。
  let resumePromise = null;
  function tryResume() {
    if (!ctx || ctx.state !== 'suspended' || resumePromise) return;
    resumePromise = ctx.resume()
      .catch(() => {}) // 音频失败绝不能阻断游戏循环
      .then(() => { resumePromise = null; });
  }

  function ensure() {
    if (typeof window === 'undefined') return null; // Node 无头环境：直接降级，不碰 window
    if (!ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : volume;
      // P12 主总线：压缩器 + 软削波。多声源（枪声/爆炸/环境层）叠加时
      // 直接相加会削顶破音；这一层把峰值压住，同时保留瞬态冲击感。
      // 任一节点不可用时整条链静默降级为直连，不影响静音与音量设置。
      try {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.knee.value = 8;
        comp.ratio.value = 5;
        comp.attack.value = 0.003;
        comp.release.value = 0.16;
        const shaper = ctx.createWaveShaper();
        const curve = new Float32Array(2049);
        const k = Math.tanh(1.3);
        for (let i = 0; i < curve.length; i += 1) {
          const x = (i / 2048) * 2 - 1;
          curve[i] = Math.tanh(x * 1.3) / k;
        }
        shaper.curve = curve;
        try { shaper.oversample = '2x'; } catch (e) { /* 老实现不支持过采样 */ }
        const out = ctx.createGain();
        out.gain.value = 0.92;
        master.connect(comp);
        comp.connect(shaper);
        shaper.connect(out);
        out.connect(ctx.destination);
      } catch (e) {
        master.connect(ctx.destination);
      }
      // 1 秒白噪声，重复使用
      const len = Math.floor(ctx.sampleRate);
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
      reverb = buildReverb();
      reverbSend = reverb ? reverb.send : null;
    }
    tryResume();
    if (typeof window !== 'undefined' && window.addEventListener) {
      // 首次真实交互兜底恢复（iOS 低电量/自动播放策略）
      const wake = () => tryResume();
      window.addEventListener('pointerdown', wake, { once: true });
      window.addEventListener('keydown', wake, { once: true });
    }
    return ctx;
  }

  function ready() {
    if (!ctx) return false;
    tryResume();
    return true;
  }

  /**
   * 播放一段振荡器音调。
   * @param {object} o 参数 { type, freq, freq2, dur, gain, delay, attack, dest? }
   *   dest：可选目标总线（Q2 单发声枪声总线用），缺省直连 master，旧调用不受影响。
   * @returns {AudioScheduledSourceNode|null}
   */
  function tone(o) {
    if (!ready()) return null;
    const t0 = ctx.currentTime + (o.delay || 0);
    const dur = o.dur || 0.15;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(Math.max(20, o.freq || 440), t0);
    if (o.freq2) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freq2), t0 + dur);
    const peak = (o.gain == null ? 0.3 : o.gain);
    const attack = o.attack == null ? 0.005 : o.attack;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(o.dest || master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
    return osc;
  }

  /**
   * P12 空间化接线：pan ∈ [-1,1] 表示声源相对听者的左右方位，0 = 正前方。
   * 只给远处枪声这类环境声用；不支持 PannerNode 时静默回落为普通单声道。
   * @param {AudioNode} g 声源增益节点
   * @param {number} pan 方位
   * @returns {void}
   */
  function connectSpatial(g, pan) {
    if (!pan) { g.connect(master); return; }
    try {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = 6;
      p.maxDistance = 80;
      p.rolloffFactor = 0.35;
      const x = Math.max(-1, Math.min(1, pan)) * 9;
      if (p.positionX) {
        p.positionX.value = x;
        p.positionY.value = 0;
        p.positionZ.value = -6;
      } else {
        p.setPosition(x, 0, -6);
      }
      g.connect(p);
      p.connect(master);
    } catch (e) {
      g.connect(master);
    }
  }

  /**
   * 播放一段滤波噪声。
   * @param {object} o 参数 { dur, gain, type, freq, freq2, q, delay, send, pan, dest? }
   *   dest：可选目标总线（Q2 单发声枪声总线用）；传入时不再走默认直连/混响支路。
   * @returns {AudioBufferSourceNode|null}
   */
  function noise(o) {
    if (!ready()) return null;
    const t0 = ctx.currentTime + (o.delay || 0);
    const dur = o.dur || 0.1;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = o.type || 'lowpass';
    filter.frequency.setValueAtTime(Math.max(40, o.freq || 1200), t0);
    if (o.freq2) filter.frequency.exponentialRampToValueAtTime(Math.max(40, o.freq2), t0 + dur);
    filter.Q.value = o.q == null ? 1 : o.q;
    const g = ctx.createGain();
    const peak = o.gain == null ? 0.3 : o.gain;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    if (o.dest) {
      g.connect(o.dest);
    } else {
      connectSpatial(g, o.pan);
      // 可选混响支路：远处枪声之类需要空间感的音源才挂上去
      if (o.send && reverbSend) {
        const s = ctx.createGain();
        s.gain.value = o.send;
        g.connect(s);
        s.connect(reverbSend);
      }
    }
    src.start(t0);
    src.stop(t0 + dur + 0.02);
    return src;
  }

  /* ---------------- 采样音效（CC0，Kenney） ----------------
   * 程序化合成已经覆盖了"功能上必须有"的声音，采样只补合成做不像的两处：
   * 界面点击的实体感、以及不同材质的命中声（金属/玻璃/木板）。
   * 全部是"有就更好"：解码失败或还没加载完就退回原来的合成音，绝不静音或抛错。
   */
  /**
   * 命中材质 → 采样键。材质由调用方传入（`impact('metal')`），没传就按"硬表面"处理；
   * 采样没就绪时一律退回原来的合成噪声，所以这条映射永远不会让游戏变安静。
   */
  const IMPACT_SAMPLE = {
    wood: 'impactWood',
    metal: 'impactMetal',
    plate: 'impactPlate',
    glass: 'impactGlass',
  };
  const sampleBuf = new Map();
  const sampleReq = new Map();
  const sampleStat = { requested: 0, loaded: 0, failed: 0 };
  let preloadStarted = false;

  /**
   * 解码一条采样（同 key 只请求一次，失败也缓存，避免反复打网络）。
   * @param {string} key SAMPLE_FILES 的键
   * @returns {Promise<AudioBuffer|null>}
   */
  function loadSample(key) {
    if (sampleBuf.has(key)) return Promise.resolve(sampleBuf.get(key));
    if (sampleReq.has(key)) return sampleReq.get(key);
    const rel = SAMPLE_FILES[key];
    if (!rel || !ctx) return Promise.resolve(null);
    sampleStat.requested += 1;
    // 弱网下 fetch 可能挂住：8s 超时；失败从缓存里移除，下一次交互还能重试（不永久哑火）
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), 8000) : 0;
    const p = fetch(new URL(rel, SAMPLE_BASE), ac ? { signal: ac.signal } : undefined)
      .then((r) => { if (!r.ok) throw new Error('http ' + r.status); return r.arrayBuffer(); })
      .then((ab) => ctx.decodeAudioData(ab))
      .then((buf) => { sampleBuf.set(key, buf); sampleStat.loaded += 1; return buf; })
      .catch(() => { sampleStat.failed += 1; sampleReq.delete(key); return null; })
      .then((buf) => { if (timer) clearTimeout(timer); return buf; });
    sampleReq.set(key, p);
    return p;
  }

  /**
   * 播一条采样。未加载/失败/静音时返回 false，调用方据此回退到合成音。
   * @param {string} key SAMPLE_FILES 的键
   * @param {{gain?:number, rate?:number}} [opts] 增益与播放速率
   * @returns {boolean} 是否真的播放了采样
   */
  const sampleRetryAt = new Map();
  const samplePlays = new Map(); // key -> 播放次数（探针/调试只读）
  const sampleRecent = []; // 最近 64 次采样播放 { key, dur, rate, gain }

  /** 记录一次真实采样播放（探针用它核对换弹/切枪每段恰响 1 次） */
  function noteSamplePlay(key, buf, handle, gain) {
    samplePlays.set(key, (samplePlays.get(key) || 0) + 1);
    sampleRecent.push({
      key,
      dur: +((buf && buf.duration) || 0).toFixed(3),
      rate: +((handle && handle.rate) || 1).toFixed(3),
      gain: +(Number.isFinite(gain) ? gain : 1).toFixed(3),
    });
    if (sampleRecent.length > 64) sampleRecent.shift();
  }

  /**
   * 播一条已解码采样并返回句柄（Q2-real 扩展点）。
   * opts.spatial=true → 走 createSampleVoice 与合成枪声完全相同的空间链
   * （距离空气吸收 / 隔墙遮挡 / 立体声 pan / 干声 master + 湿声 reverbSend），枪声专用；
   * 否则直连 opts.out || master（UI / 换弹 / 跳跃等玩家自身无定位音）。
   * @param {AudioBuffer} buf 已解码缓冲
   * @param {object} [opts] { gain, rate, out, spatial, dest, wetDest, wetSend, pan, airCutoff, occCutoff, dryMul, wetMul, delay }
   * @returns {object|null} 句柄 { src, out, wet, panner, nodes, sources, sourceEnds, endAt, longestSource, buffer, rate }
   */
  function playBufferSample(buf, opts = {}) {
    if (!buf || !ctx || !master || muted) return null;
    const rate = Math.max(0.5, Math.min(2, Number.isFinite(opts.rate) ? opts.rate : 1));
    const gain = Math.max(0, Number.isFinite(opts.gain) ? opts.gain : 1);
    if (opts.spatial) {
      return createSampleVoice(ctx, buf, {
        dest: opts.dest || master,
        wetDest: opts.wetDest === undefined ? reverbSend : opts.wetDest,
        wetSend: opts.wetSend,
        gain,
        pan: opts.pan,
        airCutoff: opts.airCutoff,
        occCutoff: opts.occCutoff,
        dryMul: opts.dryMul,
        wetMul: opts.wetMul,
        rate,
        delay: opts.delay,
        toneLowpassHz: opts.toneLowpassHz,
      });
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = Math.min(4, gain);
    src.connect(g);
    g.connect(opts.out || master);
    src.start();
    const endAt = ctx.currentTime + ((Number.isFinite(buf.duration) ? buf.duration : 0.2) / rate) + 0.02;
    return {
      src, out: g, wet: null, panner: null, nodes: [src, g], sources: [src],
      sourceEnds: [endAt], endAt, longestSource: src, buffer: buf, rate,
    };
  }

  function playSample(key, opts = {}) {
    const buf = sampleBuf.get(key);
    if (!buf) {
      // preload 是一次性闸门，弱网失败后没有任何路径再拉这条采样。
      // 播放未命中时按 key 节流重试（2s），下一声就能用上恢复的采样。
      const now = Date.now();
      if (ctx && !sampleReq.has(key) && now >= (sampleRetryAt.get(key) || 0)) {
        sampleRetryAt.set(key, now + 2000);
        loadSample(key);
      }
    }
    if (!buf || !ctx || !master || muted) return false;
    const handle = playBufferSample(buf, opts);
    if (!handle) return false;
    noteSamplePlay(key, buf, handle, opts.gain == null ? 1 : opts.gain);
    return true;
  }

  return {
    ensure,

    /** 界面点击：有采样用采样，没有就用原来的合成短音（保证任何时刻都有反馈） */
    click() {
      if (!playSample('click', { gain: 0.32, rate: 0.98 })) {
        tone({ type: 'square', freq: 520, dur: 0.045, gain: 0.1 });
      }
    },

    /** 选中物品：有采样用采样，失败回落合成短音 */
    select() {
      if (!playSample('select', { gain: 0.28, rate: 1.02 })) this.ui(0.3);
    },
    /** 面板打开 / 关闭：给搜刮与背包一个实体开合手感 */
    panelOpen() {
      if (!playSample('open', { gain: 0.3 })) this.ui(0.4);
    },
    panelClose() {
      if (!playSample('close', { gain: 0.3 })) this.ui(0.3);
    },

    /** 预加载采样（首次交互后调用一次；失败静默） */
    preloadSamples() {
      if (preloadStarted || !ctx) return Promise.resolve();
      preloadStarted = true;
      return Promise.all(Object.keys(SAMPLE_FILES).map(loadSample));
    },

    /** 采样加载状态（探针/调试只读） */
    sampleStatus() {
      return {
        requested: sampleStat.requested,
        loaded: sampleStat.loaded,
        failed: sampleStat.failed,
        ready: [...sampleBuf.keys()],
        plays: Object.fromEntries(samplePlays),
        recent: sampleRecent.slice(),
      };
    },

    /**
     * 设置音量。
     * @param {number} v 0~1
     * @returns {void}
     */
    setVolume(v) {
      volume = Math.max(0, Math.min(1, v));
      // 平滑过渡：直接写 gain.value 在静音/高音量切换时会产生"咔"的爆音
      if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.02);
    },

    /** 获取当前音量 */
    getVolume() {
      return volume;
    },

    /**
     * 切换静音。
     * @returns {boolean} 静音状态
     */
    toggleMute() {
      muted = !muted;
      if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.02);
      return muted;
    },

    /** 是否静音 */
    isMuted() {
      return muted;
    },

    /**
     * 枪声（Q2 单发声总线版 · Q2-real 真实采样主路径）。
     *
     * 主路径：按桶选真实录音采样（消音 → sup_1..3，其余 → 该桶 3~4 变体），随机起点 round-robin
     * 不重复相邻变体，rate 0.95~1.05 / gain ±5% 抖动，经 createSampleVoice 走与合成完全相同的空间链
     * （距离低通 → 遮挡低通 → 声像 → 干声 master + 湿声 reverbSend），**不创建振荡器**。
     * 兜底：采样尚未解码完/加载失败时才回退旧的五层合成 createShotVoice。
     * 并发：全局活跃枪声上限 8（超出对最旧一路 12ms 淡出）；敌人另受 12 路裁剪。
     *
     * 兼容：旧调用 shot(id, volScale) 不带 opts → 视作玩家居中干声（pan=0、不套距离/遮挡）。
     *
     * @param {string} weaponId 武器 id
     * @param {number} [volScale=1] 玩家路径音量缩放 0~1；敌人路径由距离模型决定
     * @param {{isPlayer?:boolean, wclass?:string, distMeters?:number, pan?:number, occluded?:boolean, suppressed?:boolean}} [opts]
     * @returns {boolean} 是否真的建了发声（>55m / 并发拒绝 / 未就绪 / 静音 → false）
     */
    shot(weaponId, volScale = 1, opts = {}) {
      if (!ready() || muted) return false;
      const o = opts && typeof opts === 'object' ? opts : {};
      const isPlayer = o.isPlayer !== false;
      const spatial = planShotSpatial({
        isPlayer,
        volScale,
        distMeters: o.distMeters,
        pan: o.pan,
        occluded: !!o.occluded,
      });
      if (!spatial) return false; // >55m：超出听觉有效半径，早退且不创建任何节点
      pruneShotVoices();
      if (!isPlayer) {
        // 敌人并发上限 12 路：满了淘汰增益最低（最远）的一路；玩家不受限
        const enemyVoices = [];
        for (const rec of shotVoices) if (rec.enemy && rec.kind === 'shot') enemyVoices.push(rec);
        const pick = trimEnemyVoices(enemyVoices.map((r) => r.gain), spatial.gain, MAX_ENEMY_SHOT_VOICES);
        if (!pick.accept) return false;
        if (pick.evictIndex >= 0 && enemyVoices[pick.evictIndex]) fadeOutShotVoice(enemyVoices[pick.evictIndex], 12);
      }
      const spec = resolveShotSpec(weaponId, { wclass: o.wclass, suppressed: !!o.suppressed });
      // Q2-real 主路径：真实录音采样（消音 → sup_1..3；其余按桶 → 该桶 3~4 个变体）
      const fam = sampleFamilyFor(spec.key, spec.suppressed);
      const keys = SAMPLE_FAMILY_KEYS[fam] || SAMPLE_FAMILY_KEYS.rifle;
      enforceShotCap(MAX_ACTIVE_SHOT_SAMPLES);
      // 消音：仍在 gun_sup_1..3 实录上发声，仅串一层后级低通 + 增益（无振荡器/无噪声叠层），
      // 使总高频与 RMS 明显低于未消音同桶采样（素材本身偏亮，见 audio-samples.js 注释）
      if (spawnSampleVoice(keys, fam, spatial, !isPlayer, {
        kind: 'shot',
        wetSend: spec.profile ? spec.profile.wet : 0,
        gain: spatial.gain * (spec.suppressed ? SUPPRESSED_SAMPLE_GAIN : 1),
        toneLowpassHz: spec.suppressed ? SUPPRESSED_SAMPLE_LP_HZ : undefined,
      })) return true;
      // 兜底：采样还没解码完 / 加载失败 → 旧的合成五层（preload 完成后正常路径不会走到这里）
      return spawnShotVoice(spec, spatial, !isPlayer, { kind: 'shot' });
    },

    /**
     * 切枪音（Q2-real）：由 bindAudioViewEvents 在 world.onViewEvent('swap') 时调用。
     * 主路径播真实机械采样 mech_swap（gain≈0.45，rate 0.94~1.06 随机）；
     * 采样未就绪时才回退旧的 SWAP_PROFILE 合成。与换弹（reloadStage 单通道）和枪声（shot）互不重叠。
     * @returns {boolean}
     */
    swap() {
      if (!ready() || muted) return false;
      pruneShotVoices();
      const spatial = { gain: 0.45, pan: 0, airCutoff: null, occCutoff: null, dryMul: 1, wetMul: 1 };
      if (spawnSampleVoice(['mech_swap'], 'swap', spatial, false, {
        kind: 'swap', wetSend: 0, rate: 0.94 + Math.random() * 0.12, jitterGain: false,
      })) return true;
      return spawnShotVoice(SWAP_PROFILE, spatial, false, { kind: 'swap' });
    },

    /**
     * 玩家起跳 / 落地声（Q2-real 真实采样）。
     * takeoff → jump_takeoff（gain≈0.5）；land → jump_land（gain 由落地竖直速度映射 0.55~0.85，缺省 0.7）。
     * 采样未就绪时用极轻合成兜底，绝不静默。
     * @param {'takeoff'|'land'} kind 种类
     * @param {{gain?:number}} [opts]
     * @returns {boolean}
     */
    jump(kind, opts = {}) {
      if (!ready() || muted) return false;
      const isLand = kind === 'land';
      const key = isLand ? 'jump_land' : 'jump_takeoff';
      const gain = Number.isFinite(opts.gain) ? opts.gain : (isLand ? 0.7 : 0.5);
      const rate = isLand ? (0.96 + Math.random() * 0.08) : (0.97 + Math.random() * 0.06);
      if (playSample(key, { gain, rate })) return true;
      if (isLand) {
        noise({ dur: 0.07, freq: 620, freq2: 170, gain: 0.16 * gain, type: 'lowpass' });
        tone({ type: 'sine', freq: 95, freq2: 55, dur: 0.08, gain: 0.12 * gain });
      } else {
        noise({ dur: 0.06, freq: 900, freq2: 380, gain: 0.09, type: 'lowpass' });
      }
      return true;
    },

    /** Q2 探针/调试只读：活跃单发声与源计数（活跃声不在收尾兜底之外累积） */
    shotStats() {
      pruneShotVoices();
      let enemy = 0;
      let sources = 0;
      const now = ctx ? ctx.currentTime : 0;
      for (const rec of shotVoices) {
        if (rec.enemy) enemy += 1;
        const v = rec.voice;
        if (v && v.sourceEnds) for (const e of v.sourceEnds) if (e > now) sources += 1;
      }
      let shots = 0;
      for (const rec of shotVoices) if (rec.kind === 'shot') shots += 1;
      return {
        state: ctx ? ctx.state : 'none',
        activeVoices: shotVoices.size,
        activeEnemy: enemy,
        activeShots: shots,
        activeSources: sources,
        created: shotCreated,
      };
    },

    /**
     * 换弹分段音效（P4-C3）。由 combat.updateWeapon 在跨段时调用，一段一响。
     * @param {string} key 'mag-out' | 'mag-in' | 'charge'
     * @param {number} total 本次换弹总秒数（用于把"拉机柄滑轨"拉长到与动画同长）
     * @returns {void}
     */
    reloadStage(key, total = 2) {
      const span = Math.max(0.6, Math.min(4, Number(total) || 2));
      if (key === 'mag-out') {
        // Q2-real：真实金属拔匣采样；未加载才回退旧合成
        if (playSample('mech_mag_out', { gain: 0.6, rate: 0.96 + Math.random() * 0.08 })) return;
        // 弹匣释放钮：一声干脆的金属弹片 + 弹匣脱落的低频下坠
        noise({ dur: 0.04, freq: 2600, gain: 0.24, type: 'bandpass', q: 5 });
        tone({ type: 'triangle', freq: 180, freq2: 84, dur: 0.16, gain: 0.14, delay: 0.02 });
        noise({ dur: 0.1, freq: 900, freq2: 320, gain: 0.1, type: 'lowpass', delay: 0.06 });
        return;
      }
      if (key === 'mag-in') {
        // Q2-real：真实金属插匣卡入采样；未加载才回退旧合成
        if (playSample('mech_mag_in', { gain: 0.65, rate: 0.96 + Math.random() * 0.08 })) return;
        // 弹匣插入：闷实一记 + 卡榫锁死的高频"嗒"
        noise({ dur: 0.07, freq: 780, freq2: 340, gain: 0.2, type: 'lowpass' });
        tone({ type: 'square', freq: 150, freq2: 96, dur: 0.07, gain: 0.1 });
        noise({ dur: 0.04, freq: 3400, gain: 0.16, type: 'bandpass', q: 7, delay: 0.07 });
        return;
      }
      if (key === 'charge') {
        // Q2-real：真实拉栓上膛采样；未加载才回退旧合成
        if (playSample('mech_bolt', { gain: 0.7, rate: 0.96 + Math.random() * 0.08 })) return;
        // 拉机柄：滑轨摩擦（噪声扫频）→ 到位撞击。滑轨时长跟换弹总长成比例，
        // 长枪（3.4s）听起来就是更沉的一把，短枪（1.7s）干脆利落。
        const slide = Math.min(0.22, span * 0.07);
        noise({ dur: slide, freq: 900, freq2: 2400, gain: 0.13, type: 'bandpass', q: 1.4 });
        noise({ dur: 0.05, freq: 3000, gain: 0.2, type: 'bandpass', q: 6, delay: slide });
        tone({ type: 'triangle', freq: 260, freq2: 150, dur: 0.05, gain: 0.09, delay: slide });
        return;
      }
      // 未知段：按"弹匣落"保底，绝不静音（静音会被误当成音效系统坏了）
      noise({ dur: 0.05, freq: 2000, gain: 0.16, type: 'bandpass', q: 3 });
    },

    /** 换弹开始：两声机械咔哒 */
    reload() {
      noise({ dur: 0.05, freq: 2600, gain: 0.2, type: 'bandpass', q: 3 });
      noise({ dur: 0.06, freq: 1800, gain: 0.22, type: 'bandpass', q: 4, delay: 0.16 });
    },

    /** 换弹完成：上膛 */
    reloadDone() {
      noise({ dur: 0.05, freq: 3200, gain: 0.24, type: 'bandpass', q: 5 });
      tone({ type: 'square', freq: 220, freq2: 140, dur: 0.06, gain: 0.1 });
    },

    /**
     * 空仓咔哒。
     * @param {number} volScale 音量
     * @returns {void}
     */
    empty(volScale = 1) {
      noise({ dur: 0.035, freq: 4200, gain: 0.3 * volScale, type: 'bandpass', q: 6 });
      tone({ type: 'square', freq: 900, freq2: 400, dur: 0.04, gain: 0.06 * volScale });
    },

    /** 命中反馈（普通档，保留旧接口名，等价 hitConfirm('normal')） */
    hit() {
      noise({ dur: 0.05, freq: 1500, freq2: 700, gain: 0.22, type: 'bandpass', q: 2 });
      tone({ type: 'triangle', freq: 320, freq2: 180, dur: 0.06, gain: 0.14 });
    },

    /* ---------------- 近战（W2） ---------------- */

    /**
     * 近战挥击（W2）。
     *
     * 不给它枪声：刀是**静默**手段（不触发 emitNoise 的远场传播）。
     * 所以这里只有"布料破风"和刀刃擦过的金属味两层，音量压得比枪声低一档 ——
     * 玩家在交火里也能靠这一点点声音确认挥空了没有。
     * @param {boolean} [hit] 是否命中（命中补一记闷钝的入肉声）
     * @returns {void}
     */
    melee(hit = false) {
      // 破风：短促的高通噪声，从 2.6k 扫到 900，听起来像"咻"
      noise({ dur: 0.14, freq: 2600, freq2: 900, gain: 0.16, type: 'bandpass', q: 1.4 });
      // 刀身振鸣：极轻的高频金属，只有挥得动才听得到
      tone({ type: 'triangle', freq: 2400, freq2: 1500, dur: 0.08, gain: 0.035 });
      if (hit) {
        // 入肉：低频闷响 + 一点点布料的哑音，不喧哗
        tone({ type: 'sine', freq: 190, freq2: 70, dur: 0.11, gain: 0.2 });
        noise({ dur: 0.07, freq: 700, freq2: 260, gain: 0.14, type: 'lowpass' });
      }
    },

    /* ---------------- 投掷物（P5） ---------------- */

    /**
     * 出手：拔销的金属脆响 + 一记很轻的布料摩擦。
     * 刻意做得很轻 —— 它是"我已经扔出去了"的确认，不该盖住枪声。
     * @returns {void}
     */
    throwPin() {
      tone({ type: 'square', freq: 1600, freq2: 1050, dur: 0.045, gain: 0.055 });
      noise({ dur: 0.07, freq: 3800, freq2: 2000, gain: 0.09, type: 'highpass' });
    },

    /**
     * 落地闷响：距离越远越轻、越低。
     * @param {number} dist 距玩家（米）
     * @returns {void}
     */
    grenadeLand(dist = 0) {
      const v = Math.max(0, 1 - dist / 28);
      if (v <= 0.03) return;
      noise({ dur: 0.07, freq: 900, freq2: 320, gain: 0.1 * v });
      tone({ type: 'sine', freq: 130, freq2: 68, dur: 0.1, gain: 0.09 * v });
    },

    /**
     * 破片爆炸：低频冲击 + 高频碎片 + 长混响尾。
     * 三层分开是因为单层噪声听起来像"远处拍手"，没有"体内被推一下"的重量。
     * @param {number} dist 距玩家（米）
     * @returns {void}
     */
    explosion(dist = 0) {
      const v = Math.max(0, 1 - dist / 45);
      if (v <= 0.02) return;
      noise({ dur: 0.42, freq: 3200, freq2: 180, gain: 0.5 * v, send: 0.45 });
      noise({ dur: 0.85, freq: 640, freq2: 85, gain: 0.3 * v, send: 0.7 });
      tone({ type: 'sine', freq: 92, freq2: 30, dur: 0.5, gain: 0.46 * v });
      for (let i = 0; i < 3; i += 1) {
        noise({
          dur: 0.055, freq: 5200, freq2: 2400, gain: 0.06 * v,
          type: 'bandpass', q: 3, delay: 0.05 + i * 0.045,
        });
      }
    },

    /**
     * 烟幕起烟：一段"膨"的低频 + 持续的白噪嘶声。
     * @param {number} dist 距玩家（米）
     * @returns {void}
     */
    smokePop(dist = 0) {
      const v = Math.max(0, 1 - dist / 35);
      if (v <= 0.02) return;
      tone({ type: 'sine', freq: 160, freq2: 60, dur: 0.3, gain: 0.16 * v });
      noise({ dur: 0.5, freq: 2200, freq2: 900, gain: 0.09 * v, send: 0.3 });
    },

    /**
     * 震撼弹爆闪：极短的高频尖啸 + 一记闷响，模拟耳鸣。
     * @param {number} dist 距玩家（米）
     * @returns {void}
     */
    flashPop(dist = 0) {
      const v = Math.max(0, 1 - dist / 30);
      if (v <= 0.02) return;
      tone({ type: 'square', freq: 3200, freq2: 2600, dur: 0.09, gain: 0.1 * v });
      noise({ dur: 0.14, freq: 6000, freq2: 3000, gain: 0.16 * v, type: 'highpass' });
      tone({ type: 'sine', freq: 110, freq2: 60, dur: 0.16, gain: 0.14 * v });
      // 耳鸣：延时的一层持续高频，是最容易被认出来的"被闪了"
      tone({ type: 'sine', freq: 4200, dur: 0.7, gain: 0.035 * v, delay: 0.06, attack: 0.05 });
    },

    /**
     * 燃烧弹落地：一声"呼"的点燃 + 持续的细碎噼啪。
     * @param {number} dist 距玩家（米）
     * @returns {void}
     */
    combust(dist = 0) {
      const v = Math.max(0, 1 - dist / 35);
      if (v <= 0.02) return;
      noise({ dur: 0.5, freq: 1400, freq2: 420, gain: 0.18 * v, send: 0.25 });
      tone({ type: 'sine', freq: 120, freq2: 55, dur: 0.3, gain: 0.14 * v });
      for (let i = 0; i < 4; i += 1) {
        noise({
          dur: 0.04, freq: 4600, freq2: 2600, gain: 0.045 * v,
          type: 'bandpass', q: 6, delay: 0.12 + i * 0.09,
        });
      }
    },

    /**
     * 终结技释放：上行三音 + 低频铺底。是全局唯一的"权力时刻"提示音，
     * 所以刻意比击杀音更高更亮，避免和击杀反馈混淆。
     * @returns {void}
     */
    ultimate() {
      tone({ type: 'sine', freq: 70, freq2: 44, dur: 0.7, gain: 0.28 });
      tone({ type: 'triangle', freq: 330, dur: 0.16, gain: 0.14 });
      tone({ type: 'triangle', freq: 495, dur: 0.18, gain: 0.13, delay: 0.09 });
      tone({ type: 'triangle', freq: 660, dur: 0.3, gain: 0.12, delay: 0.18 });
      noise({ dur: 0.55, freq: 2600, freq2: 700, gain: 0.12, send: 0.6 });
    },

    /**
     * 首领进入新阶段（P16）：低频下潜 + 金属摩擦。
     *
     * 设计意图：玩家在枪声里要能"听出它变了"，所以低频压到 50Hz 附近，
     * 并用一段快速下滑的高通噪声做出液压/伺服机构的感觉。
     * @param {number} phase 新阶段号（2 / 3），越高越沉越急
     * @returns {void}
     */
    bossPhase(phase = 2) {
      const p3 = Number(phase) >= 3;
      tone({ type: 'sine', freq: p3 ? 58 : 72, freq2: p3 ? 30 : 40, dur: 0.95, gain: 0.32 });
      tone({ type: 'square', freq: p3 ? 118 : 148, dur: 0.22, gain: 0.08 });
      noise({ dur: 0.5, freq: p3 ? 3200 : 2400, freq2: 620, gain: 0.15, type: 'bandpass', q: 1.1 });
    },

    /**
     * 破甲（P16）：短促金属碎裂，必须与"打中护甲"的闷响区分开。
     * @returns {void}
     */
    armorBreak() {
      noise({ dur: 0.16, freq: 4200, freq2: 1300, gain: 0.24, type: 'highpass' });
      tone({ type: 'square', freq: 190, freq2: 88, dur: 0.2, gain: 0.16 });
    },

    /**
     * 分级命中确认音（P4-C3 / V-02）。与准星标记一一对应，让玩家不必盯着准星也知道打成了什么。
     * @param {string} kind 'normal' | 'armor' | 'blocked' | 'partial' | 'penetrated' | 'head' | 'kill'
     * @returns {void}
     */
    hitConfirm(kind) {
      if (kind === 'kill' || kind === 'bossKill') {
        // 击杀：低频落底 + 双音上扬。音量明显高于其他档，是"这波值了"的正反馈。
        tone({ type: 'sine', freq: 150, freq2: 70, dur: 0.14, gain: 0.2 });
        tone({ type: 'triangle', freq: 620, dur: 0.09, gain: 0.16 });
        tone({ type: 'triangle', freq: 930, dur: 0.14, gain: 0.16, delay: 0.07 });
        noise({ dur: 0.09, freq: 1800, freq2: 600, gain: 0.14, type: 'bandpass', q: 1.6 });
        // U1：Boss 击杀在普通击杀之上再叠一层低沉坠落 + 高频裁决铃（听感独立，不混淆普通击杀）
        if (kind === 'bossKill') {
          tone({ type: 'sawtooth', freq: 74, freq2: 36, dur: 0.42, gain: 0.26 });
          tone({ type: 'sine', freq: 1120, freq2: 1680, dur: 0.22, gain: 0.14, delay: 0.05 });
          noise({ dur: 0.3, freq: 620, freq2: 140, gain: 0.18, type: 'lowpass' });
        }
        return;
      }
      if (kind === 'blocked') {
        // V-02 弹开：低频闷响 + 一记很短的金属挡片声。读作"打中了，但没进去"。
        tone({ type: 'square', freq: 190, freq2: 95, dur: 0.07, gain: 0.14 });
        noise({ dur: 0.035, freq: 2200, gain: 0.09, type: 'bandpass', q: 5 });
        return;
      }
      if (kind === 'penetrated') {
        // V-02 完全击穿：高频裂响 + 低频落底。读作"甲穿了，肉进去了"。
        noise({ dur: 0.05, freq: 5200, freq2: 2400, gain: 0.16, type: 'highpass' });
        tone({ type: 'triangle', freq: 540, freq2: 260, dur: 0.08, gain: 0.13 });
        return;
      }
      if (kind === 'partial') {
        // V-02 半穿：介于护甲与肉体之间，金属声更短、低频更轻。
        tone({ type: 'triangle', freq: 1450, freq2: 760, dur: 0.06, gain: 0.11 });
        noise({ dur: 0.04, freq: 2600, gain: 0.1, type: 'bandpass', q: 6 });
        tone({ type: 'triangle', freq: 300, freq2: 190, dur: 0.05, gain: 0.08, delay: 0.02 });
        return;
      }
      if (kind === 'armor') {
        // 护甲：金属铛 + 硬质短噪。刻意"钝"，提示"这人还有壳"。
        tone({ type: 'triangle', freq: 1250, freq2: 830, dur: 0.09, gain: 0.13 });
        noise({ dur: 0.045, freq: 3400, gain: 0.13, type: 'bandpass', q: 8 });
        return;
      }
      if (kind === 'head') {
        // 爆头：清脆高频两连（P7 部位系统接入后才会有 kind='head' 写入）
        tone({ type: 'square', freq: 1750, dur: 0.05, gain: 0.1 });
        tone({ type: 'square', freq: 2400, dur: 0.07, gain: 0.08, delay: 0.04 });
        return;
      }
      // normal：短促钝响（与 hit() 同一音色；此处内联而非 this.hit()，防止被解构调用时丢 this）
      noise({ dur: 0.05, freq: 1500, freq2: 700, gain: 0.22, type: 'bandpass', q: 2 });
      tone({ type: 'triangle', freq: 320, freq2: 180, dur: 0.06, gain: 0.14 });
    },

    /** 玩家受伤 */
    hurt() {
      tone({ type: 'sawtooth', freq: 200, freq2: 90, dur: 0.25, gain: 0.22 });
      noise({ dur: 0.18, freq: 700, freq2: 200, gain: 0.2, type: 'lowpass' });
    },

    /**
     * 击中硬表面的碎屑声。
     * @param {'plate'|'metal'|'wood'|'glass'} [surface] 命中材质（默认硬表面）
     * @returns {void}
     */
    impact(surface = 'plate') {
      const key = IMPACT_SAMPLE[surface];
      // 采样每次换一点点速率：同一发连射时不会听出"复读机"
      if (key && playSample(key, { gain: 0.4, rate: 0.94 + Math.random() * 0.14 })) return;
      noise({ dur: 0.06, freq: 2600, freq2: 900, gain: 0.1, type: 'bandpass', q: 1.5 });
    },

    /** 子弹命中掩体箱的闷响（木箱被弹） */
    crateHit() {
      if (playSample('impactWood', { gain: 0.5, rate: 0.95 + Math.random() * 0.12 })) return;
      noise({ dur: 0.05, freq: 1900, freq2: 700, gain: 0.16, type: 'bandpass', q: 1.8 });
      tone({ type: 'triangle', freq: 260, freq2: 150, dur: 0.05, gain: 0.08 });
    },

    /** 掩体箱碎裂：低频爆裂 + 木质碎裂噪声（走一点混响更有空间感） */
    crateBreak() {
      noise({ dur: 0.18, freq: 1400, freq2: 240, gain: 0.22, type: 'lowpass' });
      noise({ dur: 0.1, freq: 3200, freq2: 900, gain: 0.1, type: 'highpass', send: 0.4 });
      tone({ type: 'sawtooth', freq: 160, freq2: 60, dur: 0.14, gain: 0.12 });
    },

    /** 上车：车门闷响 + 点火 */
    vehicleEnter() {
      noise({ dur: 0.16, freq: 500, freq2: 140, gain: 0.22, type: 'lowpass' });
      tone({ type: 'sawtooth', freq: 90, freq2: 160, dur: 0.22, gain: 0.1 });
    },

    /** 下车：熄火 + 关门 */
    vehicleExit() {
      noise({ dur: 0.14, freq: 420, freq2: 120, gain: 0.2, type: 'lowpass' });
      tone({ type: 'sawtooth', freq: 150, freq2: 60, dur: 0.2, gain: 0.09 });
    },

    /** 引擎：随车速变化的一次性轰鸣（0~1 的速度比） */
    engine(speedRatio = 0) {
      const f = 60 + speedRatio * 120;
      noise({ dur: 0.3, freq: 300 + speedRatio * 500, freq2: 200, gain: 0.05 + speedRatio * 0.06, type: 'lowpass' });
      tone({ type: 'sawtooth', freq: f, freq2: f * 1.15, dur: 0.3, gain: 0.03 + speedRatio * 0.04 });
    },

    /** 抛绳速降：绳索放出的摩擦声 + 一声下滑的呼啸 */
    rope() {
      noise({ dur: 0.5, freq: 900, freq2: 2600, gain: 0.1, type: 'bandpass', q: 1.2 });
      tone({ type: 'sine', freq: 420, freq2: 900, dur: 0.35, gain: 0.05 });
    },

    /** 速降落地：闷实的落地声 */
    ropeLand() {
      noise({ dur: 0.14, freq: 700, freq2: 120, gain: 0.26, type: 'lowpass', send: 0.25 });
      tone({ type: 'sine', freq: 110, freq2: 55, dur: 0.16, gain: 0.18 });
    },

    /** 开始搜索 */
    searchStart() {
      noise({ dur: 0.45, freq: 600, freq2: 1100, gain: 0.12, type: 'bandpass', q: 0.8 });
    },

    /** 搜索完成 */
    searchDone() {
      tone({ type: 'triangle', freq: 620, dur: 0.09, gain: 0.16 });
      tone({ type: 'triangle', freq: 820, dur: 0.12, gain: 0.16, delay: 0.08 });
    },

    /** 拾取物品 */
    pickup() {
      tone({ type: 'square', freq: 700, freq2: 1000, dur: 0.07, gain: 0.1 });
    },

    /** 开始撤离读条 */
    extractStart() {
      tone({ type: 'sawtooth', freq: 160, freq2: 420, dur: 0.6, gain: 0.12 });
    },

    /** 撤离成功 */
    extract() {
      const notes = [523, 659, 784, 1046];
      notes.forEach((f, i) => tone({ type: 'triangle', freq: f, dur: 0.28, gain: 0.18, delay: i * 0.11 }));
    },

    /** 阵亡 */
    death() {
      tone({ type: 'sawtooth', freq: 240, freq2: 60, dur: 0.9, gain: 0.24 });
      noise({ dur: 0.8, freq: 400, freq2: 90, gain: 0.16, type: 'lowpass', delay: 0.05 });
    },

    /** 使用医疗物资 */
    heal() {
      tone({ type: 'sine', freq: 440, freq2: 700, dur: 0.22, gain: 0.16 });
      tone({ type: 'sine', freq: 700, dur: 0.16, gain: 0.1, delay: 0.18 });
    },

    /**
     * 敌人发现玩家的提示音。
     * @param {number} distance 距离玩家距离
     * @returns {void}
     */
    enemyAlert(distance = 300) {
      const v = Math.max(0.15, 1 - distance / 800);
      tone({ type: 'square', freq: 880, dur: 0.07, gain: 0.1 * v });
      tone({ type: 'square', freq: 1180, dur: 0.09, gain: 0.1 * v, delay: 0.09 });
    },

    /**
     * UI 点击音。
     * @param {number} gain 音量
     * @returns {void}
     */
    ui(gain = 0.3) {
      tone({ type: 'square', freq: 660, freq2: 880, dur: 0.06, gain: 0.12 * gain });
    },

    /**
     * 脚步声（低频闷响 + 短噪声），音量按姿态：蹲行最轻、冲刺最响。
     * @param {number} volScale 0~1
     * @returns {void}
     */
    step(volScale = 1) {
      const v = Math.max(0, Math.min(1, volScale));
      noise({ dur: 0.07, freq: 900, freq2: 260, gain: 0.16 * v, type: 'lowpass' });
      tone({ type: 'sine', freq: 90, freq2: 55, dur: 0.06, gain: 0.08 * v });
    },

    /** 倒计时警告（撤离点即将关闭） */
    warn() {
      tone({ type: 'square', freq: 880, dur: 0.12, gain: 0.14 });
      tone({ type: 'square', freq: 660, dur: 0.16, gain: 0.14, delay: 0.16 });
    },

    /** 空投着陆：下行呼啸 + 落地闷响 */
    airdrop() {
      tone({ type: 'sine', freq: 1200, freq2: 260, dur: 0.55, gain: 0.14 });
      noise({ dur: 0.32, freq: 500, freq2: 120, gain: 0.2, type: 'lowpass', delay: 0.5 });
    },

    /** 错误提示音 */
    error() {
      tone({ type: 'square', freq: 300, freq2: 180, dur: 0.14, gain: 0.14 });
    },

    /** 购买 / 出售结算 */
    cash() {
      tone({ type: 'triangle', freq: 900, dur: 0.08, gain: 0.14 });
      tone({ type: 'triangle', freq: 1300, dur: 0.1, gain: 0.12, delay: 0.07 });
    },

    /* ================= 环境氛围（持续层） ================= */

    /**
     * 进场：启动风声底噪。
     * 持续 loop 噪声过低通，再叠一个极慢 LFO 让强弱起伏 —— 否则底噪听起来是"死"的。
     * @returns {void}
     */
    startAmbient() {
      if (!ensure() || ambientWind) return;
      try {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuffer;
        src.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 420;
        const g = ctx.createGain();
        g.gain.value = 0.05;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.08;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.028;
        lfo.connect(lfoGain);
        lfoGain.connect(g.gain);
        src.connect(filter);
        filter.connect(g);
        g.connect(master);
        src.start();
        lfo.start();
        ambientWind = { src, filter, g, lfo, lfoGain };
      } catch (e) {
        ambientWind = null;
      }
    },

    /** 离场 / 回菜单：停掉风声与紧张层，避免常驻节点泄漏 */
    stopAmbient() {
      if (ambientWind) {
        try { ambientWind.src.stop(); ambientWind.lfo.stop(); } catch (e) { /* 已停止 */ }
        ambientWind = null;
      }
      if (tension) {
        try { tension.osc.stop(); } catch (e) { /* 已停止 */ }
        tension = null;
      }
    },

    /**
     * 战斗紧张层：交战中的敌人越多，低频 drone 越明显。
     * 懒创建 —— 没打起来（level<=0）时完全不建节点。
     * @param {number} v 0~1 强度
     * @returns {void}
     */
    setCombatIntensity(v) {
      if (!ready()) return;
      const level = Math.max(0, Math.min(1, v || 0));
      if (!tension) {
        if (level <= 0) return;
        try {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.value = 55;
          const filter = ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.value = 180;
          const g = ctx.createGain();
          g.gain.value = 0;
          osc.connect(filter);
          filter.connect(g);
          g.connect(master);
          osc.start();
          tension = { osc, filter, g };
        } catch (e) {
          return;
        }
      }
      try {
        // setTargetAtTime 做平滑过渡，避免强度跳变时"咔"一声
        tension.g.gain.setTargetAtTime(level * 0.075, ctx.currentTime, 0.35);
        tension.filter.frequency.setTargetAtTime(150 + level * 220, ctx.currentTime, 0.35);
      } catch (e) { /* 忽略参数自动化失败 */ }
    },

    /** 远处传来的枪声：走混响支路 + 3D 声像、音量很低，营造"别处正在交火"的氛围 */
    distantShot(pan = 0) {
      if (!ready()) return;
      noise({ dur: 0.22, freq: 900, freq2: 180, gain: 0.05, type: 'lowpass', send: 0.6, pan });
      noise({ dur: 0.16, freq: 520, freq2: 140, gain: 0.028, type: 'lowpass', delay: 0.14, send: 0.5, pan });
    },

    /**
     * P12：按室内比例交叉渐变两条混响湿声（0 = 开阔室外长尾，1 = 封闭室内短闷尾）。
     * 只做听感，不参与任何玩法判定；变化小于 0.04 时跳过，避免每帧写参数自动化。
     * @param {number} v 0~1
     * @returns {void}
     */
    setInterior(v) {
      const x = Math.max(0, Math.min(1, Number(v) || 0));
      if (!ready() || !reverb) return;
      if (Math.abs(x - interiorMix) < 0.04) return;
      interiorMix = x;
      try {
        const t = ctx.currentTime;
        reverb.outdoorWet.gain.setTargetAtTime(0.9 * (1 - x * 0.72), t, 0.25);
        reverb.indoorWet.gain.setTargetAtTime(0.2 + x * 0.72, t, 0.25);
      } catch (e) { /* 参数自动化失败时保持当前湿声比例 */ }
    },

    /** P11：低血量心跳（lub-dub 两下低频），与 HUD 1.3Hz 视觉脉动同源节奏。 */
    heartbeat() {
      if (!ready()) return;
      tone({ type: 'sine', freq: 78, freq2: 48, dur: 0.12, gain: 0.11 });
      tone({ type: 'sine', freq: 64, freq2: 40, dur: 0.16, gain: 0.085, delay: 0.17 });
    },

    /** P11：连杀上扬音，连击数越高音高越高；只对 >= 2 连击调用。 */
    streak(n) {
      if (!ready()) return;
      const count = Math.max(2, Math.min(8, Math.floor(Number(n) || 2)));
      const base = 520 + (count - 2) * 90;
      tone({ type: 'triangle', freq: base, dur: 0.08, gain: 0.1 });
      tone({ type: 'triangle', freq: base * 1.5, dur: 0.11, gain: 0.09, delay: 0.07 });
    },
  };
}

/**
 * Q2：每局初始化时给 world.onViewEvent 挂接一次（幂等，链式保留旧回调）。
 *
 * 只订阅 'swap'（切枪音，走 world.audio.swap()）：
 *  - 'mag_out' / 'mag_in' / 'bolt'：换弹音已由 combat.updateWeapon → audio.reloadStage/reloadDone 单通道发声，这里绝不补音（不双响）；
 *  - 'shot'：枪声唯一入口是 combat → world.audio.shot(...)，这里绝不订阅（不双响）。
 * 测试/调试若在挂接前已给 world.onViewEvent 赋了 mock，本函数会先调用 prev 再放切枪音，mock 照常收到每次调用。
 * @param {object} world 战局对象
 * @returns {boolean} 本次是否新挂接（重复调用返回 false，不叠加回调）
 */
export function bindAudioViewEvents(world) {
  if (!world || typeof world !== 'object') return false;
  if (world.__audioHookBound) return false; // 同一 world 重复挂接：幂等，不叠回调
  world.__audioHookBound = true;
  const prev = world.onViewEvent;
  world.onViewEvent = (type, payload) => {
    if (typeof prev === 'function') prev(type, payload);
    if (type === 'swap' && world.audio && typeof world.audio.swap === 'function') {
      world.audio.swap(payload);
    }
  };
  return true;
}
