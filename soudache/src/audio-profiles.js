/**
 * SOUDACHE — Q2 声学画像（武器分型 / 六类枪声画像 / 消音画像 / 单发声构建器）
 *
 * 职责边界：
 *  - 纯数据 + 纯函数：不 import three / 不碰 DOM，Node 单测可直接 import。
 *  - 六个主桶 profile key：rifle / smg / pistol / sniper / shotgun / lmg；
 *    SHOT_PROFILE 额外保留 enemy_ar / enemy_mdr 两个别名兼容旧引用。
 *  - 枪声坚持五层 WebAudio 合成（爆音 blast / 高通 crack / 低频 body / 机件 mech / 尾音 tail），
 *    不加载 CC0 小口径 WAV（见 audio.js 文件头注释的决策）。
 *  - createShotVoice(ctx, profile, opts) 是唯一的声音构建函数：线上（audio.js）传主 AudioContext，
 *    探针传 OfflineAudioContext 渲染真实 PCM —— 两侧没有第二套参数表。
 *  - 随机微扰只用注入的 rng（线上传 Math.random）：绝不碰 world.rng（玩法随机流，golden/regress 必须逐位不变）。
 */
import { WEAPONS, WEAPON_MODS } from './config.js';

/** 六个合法桶（顺序即画像表顺序） */
export const PROFILE_KEYS = ['rifle', 'smg', 'pistol', 'sniper', 'shotgun', 'lmg'];

/** 全武器 → 桶 映射（覆盖 config.WEAPONS 全部 11 把主武器；enemy_* 为旧引用别名） */
const WEAPON_BUCKETS = {
  rifle: 'rifle',
  carbine: 'rifle',
  battle: 'rifle',
  smg: 'smg',
  pdw: 'smg',
  vector9: 'smg',
  pistol: 'pistol',
  dmr: 'sniper',
  marksman: 'sniper',
  shotgun: 'shotgun',
  lmg: 'lmg',
  // 旧敌人武器 key（兼容旧测试/旧引用）
  enemy_ar: 'rifle',
  enemy_mdr: 'sniper',
};

/** 未知 id 兜底：按动作状态机 wclass 分桶 */
const WCLASS_BUCKETS = {
  ar: 'rifle',
  smg: 'smg',
  pistol: 'pistol',
  sniper: 'sniper',
  shotgun: 'shotgun',
  lmg: 'lmg',
};

/**
 * 武器 → 声学桶（纯函数）。
 * @param {string} weaponId 武器 id（config.WEAPONS 的 key）
 * @param {string} [wclass] P19 动作分档（'ar'|'smg'|'pistol'|'sniper'|'shotgun'|'lmg'）
 * @returns {'rifle'|'smg'|'pistol'|'sniper'|'shotgun'|'lmg'} 合法桶
 */
export function classifyWeapon(weaponId, wclass) {
  const byId = WEAPON_BUCKETS[weaponId];
  if (byId) return byId;
  const byClass = WCLASS_BUCKETS[wclass];
  if (byClass) return byClass;
  return 'rifle'; // 未知 id 兜底：中间威力步枪音色
}

/**
 * 六类枪声画像参数表（参数起点见 docs/TONE-BASELINE.md §10）。
 * 每层 gain 已是最终相对幅度（旧实现里的 p.gain 系数已折算进来）；wet 是湿声支路 send 比例。
 * blast / crack / mech / pump / tail 为 noise 层参数：{ type?, dur, freq, freq2?, q?, gain, delay? }
 * body 为 sine 振荡器层：{ freq, freq2, dur, gain }
 */
export const SHOT_PROFILES = {
  // 中间威力自动步枪：均衡爆音 + 实心低频，机件 50ms 后到位
  rifle: {
    blast: { dur: 0.15, freq: 2600, freq2: 480, gain: 0.25 },
    crack: [
      { dur: 0.03, freq: 5800, gain: 0.10 },
      { dur: 0.05, freq: 5200, gain: 0.06, delay: 0.012 },
    ],
    body: { freq: 125, freq2: 52, dur: 0.14, gain: 0.17 },
    mech: { dur: 0.045, freq: 1500, freq2: 900, q: 2.6, gain: 0.11, delay: 0.05 },
    pump: null,
    tail: { dur: 0.30, freq: 700, freq2: 220, gain: 0.028 },
    wet: 0.20,
  },
  // 轻型高射速：短促明亮，尾音轻（连发不糊）
  smg: {
    blast: { dur: 0.10, freq: 3200, freq2: 800, gain: 0.21 },
    crack: [
      { dur: 0.025, freq: 6200, gain: 0.09 },
      { dur: 0.04, freq: 5600, gain: 0.05, delay: 0.01 },
    ],
    body: { freq: 155, freq2: 75, dur: 0.09, gain: 0.11 },
    mech: { dur: 0.04, freq: 1700, freq2: 1000, q: 2.8, gain: 0.08, delay: 0.04 },
    pump: null,
    tail: { dur: 0.22, freq: 800, freq2: 260, gain: 0.015 },
    wet: 0.12,
  },
  // 手枪：中频干脆，尾音中等偏干
  pistol: {
    blast: { dur: 0.12, freq: 3400, freq2: 850, gain: 0.22 },
    crack: [
      { dur: 0.025, freq: 6000, gain: 0.10 },
      { dur: 0.04, freq: 5400, gain: 0.055, delay: 0.011 },
    ],
    body: { freq: 170, freq2: 85, dur: 0.11, gain: 0.17 },
    mech: { dur: 0.04, freq: 1650, freq2: 980, q: 2.8, gain: 0.09, delay: 0.04 },
    pump: null,
    tail: { dur: 0.24, freq: 760, freq2: 240, gain: 0.026 },
    wet: 0.15,
  },
  // 精准射手/栓动狙击：低沉下扫冲击 + 更脆的 crack + 远回声（湿声 send 最大）
  sniper: {
    blast: { dur: 0.22, freq: 2200, freq2: 360, gain: 0.30 },
    crack: [
      { dur: 0.035, freq: 4200, gain: 0.18 },
      { dur: 0.06, freq: 3800, gain: 0.10, delay: 0.016 },
    ],
    body: { freq: 105, freq2: 38, dur: 0.24, gain: 0.46 },
    mech: { dur: 0.05, freq: 1300, freq2: 720, q: 2.4, gain: 0.13, delay: 0.09 },
    pump: null,
    tail: { dur: 0.40, freq: 600, freq2: 180, gain: 0.055 },
    wet: 0.38,
  },
  // 霰弹：厚重低频 + 16 后第二声轻泵动机械咔哒，尾音厚
  shotgun: {
    blast: { dur: 0.26, freq: 1700, freq2: 280, gain: 0.32 },
    crack: [
      { dur: 0.03, freq: 3600, gain: 0.14 },
      { dur: 0.05, freq: 3200, gain: 0.08, delay: 0.014 },
    ],
    body: { freq: 88, freq2: 34, dur: 0.28, gain: 0.36 },
    mech: { dur: 0.05, freq: 1150, freq2: 620, q: 2.2, gain: 0.14, delay: 0.05 },
    pump: { dur: 0.045, freq: 1100, freq2: 820, q: 2.2, gain: 0.07, delay: 0.16 },
    tail: { dur: 0.36, freq: 560, freq2: 160, gain: 0.045 },
    wet: 0.34,
  },
  // 机枪：尾短、低频收敛快（连发不糊），枪机感最强
  lmg: {
    blast: { dur: 0.105, freq: 2900, freq2: 650, gain: 0.30 },
    crack: [
      { dur: 0.028, freq: 5400, gain: 0.13 },
      { dur: 0.04, freq: 4900, gain: 0.07, delay: 0.011 },
    ],
    body: { freq: 135, freq2: 60, dur: 0.09, gain: 0.20 },
    mech: { dur: 0.04, freq: 1400, freq2: 850, q: 2.4, gain: 0.15, delay: 0.035 },
    pump: null,
    tail: { dur: 0.14, freq: 760, freq2: 260, gain: 0.018 },
    wet: 0.10,
  },
};

/** 兼容旧引用：六桶 + enemy_ar / enemy_mdr 别名 */
export const SHOT_PROFILE = {
  ...SHOT_PROFILES,
  enemy_ar: SHOT_PROFILES.rifle,
  enemy_mdr: SHOT_PROFILES.sniper,
};

/** 消音画像的改造系数（听感目标「噗 + 咔哒」，不是把原声调小） */
export const SUPPRESSED_FX = {
  blastCapHz: 1100, // 爆音低通上限（整段扫频都 ≤ 1100）
  crackScale: 0.2, // 高通 crack 层 ≤ 未消音的 25%
  bodyScale: 0.5, // 低频 body 增益减半
  wetScale: 0.5, // 混响 send 减半
  click: { dur: 0.04, freq: 2600, freq2: 2100, q: 5, delayMin: 0.035, delayMax: 0.05, gainMin: 0.10, gainMul: 0.95 },
};

/**
 * 由常规画像派生消音画像：低通爆音压到 ≤1100Hz、crack 大幅衰减、body 减半、
 * 突出 1800~3200Hz / Q 4~6 的清脆枪机金属声（delay 0.035~0.05s），湿声减半。
 * @param {object} base SHOT_PROFILES 的单桶画像
 * @returns {object} 消音画像（同结构，suppressed:true）
 */
export function makeSuppressedProfile(base) {
  const click = SUPPRESSED_FX.click;
  const baseDelay = base.mech ? base.mech.delay : click.delayMin;
  return {
    blast: {
      dur: Math.min(0.16, Math.max(0.1, base.blast.dur)),
      freq: Math.min(SUPPRESSED_FX.blastCapHz, base.blast.freq),
      freq2: Math.min(400, SUPPRESSED_FX.blastCapHz, base.blast.freq2),
      gain: base.blast.gain * 0.8,
    },
    crack: (Array.isArray(base.crack) ? base.crack : (base.crack ? [base.crack] : [])).map((c) => ({
      ...c,
      dur: Math.min(c.dur, 0.02),
      gain: c.gain * SUPPRESSED_FX.crackScale,
    })),
    body: { ...base.body, gain: base.body.gain * SUPPRESSED_FX.bodyScale },
    mech: {
      dur: click.dur,
      freq: click.freq,
      freq2: click.freq2,
      q: click.q,
      gain: Math.max(click.gainMin, (base.mech ? base.mech.gain : 0) * click.gainMul),
      delay: Math.min(click.delayMax, Math.max(click.delayMin, baseDelay)),
    },
    pump: base.pump ? { ...base.pump, gain: base.pump.gain * 0.6 } : null,
    tail: base.tail ? { ...base.tail, gain: base.tail.gain * 0.5 } : null,
    wet: base.wet * SUPPRESSED_FX.wetScale,
    suppressed: true,
  };
}

/** 六桶消音画像表 */
export const SUPPRESSED_PROFILES = Object.fromEntries(
  PROFILE_KEYS.map((k) => [k, makeSuppressedProfile(SHOT_PROFILES[k])]),
);

/** 切枪音画像（Q2）：布料/枪身提举 bandpass 900→1600Hz 0.08s(≤0.14) + 25ms 后 2.6kHz 金属轻碰(≤0.10) */
export const SWAP_PROFILE = {
  blast: { type: 'bandpass', q: 1.4, dur: 0.08, freq: 900, freq2: 1600, gain: 0.12 },
  crack: [{ type: 'bandpass', q: 6, dur: 0.035, freq: 2600, gain: 0.08, delay: 0.025 }],
  body: null,
  mech: null,
  pump: null,
  tail: null,
  wet: 0,
};

/**
 * 解析一把武器本次开火使用哪张画像。
 * @param {string} weaponId 武器 id
 * @param {{wclass?:string, suppressed?:boolean}} [opts]
 * @returns {{key:string, suppressed:boolean, profile:object}}
 */
export function resolveShotSpec(weaponId, opts = {}) {
  const key = classifyWeapon(weaponId, opts.wclass);
  const suppressed = !!opts.suppressed;
  return { key, suppressed, profile: suppressed ? SUPPRESSED_PROFILES[key] : SHOT_PROFILES[key] };
}

/* ---------------- 消音判定（纯函数） ---------------- */

/** 合成噪倍率阈值：≤0.55 视为消音（消音器 0.4 / 亚音速弹 0.42 命中；补偿器 1.12 / 消焰器 0.95 / 普通弹 1 不命中） */
export const SUPPRESSED_NOISE_RATIO = 0.55;

/**
 * 消音判定：枪口与弹种的合成噪倍率乘积 ≤ 0.55。
 * @param {{muzzleNoiseMul?:number, ammoNoiseMul?:number}} p
 * @returns {boolean}
 */
export function isSuppressed({ muzzleNoiseMul = 1, ammoNoiseMul = 1 } = {}) {
  const m = Number.isFinite(muzzleNoiseMul) ? muzzleNoiseMul : 1;
  const a = Number.isFinite(ammoNoiseMul) ? ammoNoiseMul : 1;
  return m * a <= SUPPRESSED_NOISE_RATIO;
}

/**
 * 取一把武器当前装配的“枪口噪倍率”。
 * 取值链路：
 *  1) 改枪台 computeEffectiveWeapon() 给 def 写入 installedMods（附件 id 列表）→
 *     逐件查 WEAPON_MODS[id].mods.noiseMul（仅 slot==='muzzle'）连乘；
 *     suppressor=0.4、compensator=1.12、flash=0.95、choke（无 noiseMul）=1。
 *  2) 没有 installedMods 字段（敌人武器 / 旧 def）：用合成后 def.noiseRadius / WEAPONS[id].noiseRadius 比值
 *     —— applyMods 不改 noiseRadius，该比值就是枪口噪倍率。
 * @param {object} def 武器定义
 * @returns {number} 枪口噪倍率（缺省 1）
 */
export function muzzleNoiseMulOf(def) {
  if (!def || typeof def !== 'object') return 1;
  if (Array.isArray(def.installedMods)) {
    let mul = 1;
    for (const id of def.installedMods) {
      const m = WEAPON_MODS[id];
      if (!m || m.slot !== 'muzzle') continue;
      if (m.mods && Number.isFinite(m.mods.noiseMul)) mul *= m.mods.noiseMul;
    }
    return mul;
  }
  const base = WEAPONS[def.id];
  if (base && Number.isFinite(base.noiseRadius) && base.noiseRadius > 0 && Number.isFinite(def.noiseRadius)) {
    return def.noiseRadius / base.noiseRadius;
  }
  return 1;
}

/**
 * 组合判定：武器 def + 本次弹药 noiseMul → 是否消音。
 * @param {object} def 武器定义（含 installedMods 或 noiseRadius）
 * @param {number} [ammoNoiseMul] 弹种 noiseMul（combat 已有 ammoNoiseMul）
 * @returns {boolean}
 */
export function classifySuppressed(def, ammoNoiseMul = 1) {
  return isSuppressed({ muzzleNoiseMul: muzzleNoiseMulOf(def), ammoNoiseMul });
}

/* ---------------- 单发声构建器（线上与离线探针共用） ---------------- */

const ambientNoiseCache = typeof WeakMap === 'function' ? new WeakMap() : null;

/** 距离空气吸收低通的串联级数（2 级 = 24dB/oct，模拟空气对高频的累积吸收） */
const AIR_LP_STAGES = 2;
/** WebAudio BiquadFilter 的 Q 对 lowpass 是 dB 值：负值＝阻尼无共振峰，避免级联在截止处堆出嗡嗡峰 */
const AIR_LP_Q_DB = -6;

/** 每个 ctx 一条白噪声缓冲（仅在调用方没有传入 noiseBuffer 时内部生成：离线探针 / 独立单测） */
function getNoiseBuffer(ctx) {
  if (ambientNoiseCache && ambientNoiseCache.has(ctx)) return ambientNoiseCache.get(ctx);
  const len = Math.max(1, Math.floor(ctx.sampleRate * 1.0));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
  if (ambientNoiseCache) ambientNoiseCache.set(ctx, buf);
  return buf;
}

/**
 * 构建单发声的空间链（合成枪声与真实采样枪声共用，保证两条路径的空间化完全一致）：
 *   bus → [2 级空气吸收 lowpass] → [遮挡 lowpass] → [StereoPanner|PannerNode 回落] → out → dest
 *                                                                                        → wet → wetDest
 * 全部节点 push 进 nodes，调用方（audio.js）负责收尾 disconnect。
 * @param {BaseAudioContext} ctx 主 AudioContext 或 OfflineAudioContext
 * @param {object} [opts] { dest, wetDest, gain, airCutoff, occCutoff, pan, dryMul, wetMul, wetSend, wet }
 * @param {AudioNode[]} [nodes] 节点收集数组
 * @returns {{bus:AudioNode, out:AudioNode, wet:AudioNode|null, panner:AudioNode|null, comp:number, wetSend:number}}
 */
export function buildShotChain(ctx, opts = {}, nodes = []) {
  // 1) 单发声输入总线
  const bus = ctx.createGain();
  bus.gain.value = 1;
  nodes.push(bus);
  let cursor = bus;

  // 2) 距离空气吸收低通（仅敌人枪声传入）：两级同截止串联（24dB/oct）——
  //    空气吸收按距离成比例吃掉高频，单级 12dB/oct 在 30m 时 >2kHz 能量占比几乎不降。
  const airCutoff = Number.isFinite(opts.airCutoff) ? opts.airCutoff : null;
  if (airCutoff != null) {
    for (let k = 0; k < AIR_LP_STAGES; k += 1) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = Math.max(200, Math.min(20000, airCutoff));
      lp.Q.value = AIR_LP_Q_DB;
      cursor.connect(lp);
      cursor = lp;
      nodes.push(lp);
    }
  }

  // 3) 隔墙遮挡低通（被建筑实体挡住时串上去）
  const occCutoff = Number.isFinite(opts.occCutoff) ? opts.occCutoff : null;
  if (occCutoff != null) {
    const occ = ctx.createBiquadFilter();
    occ.type = 'lowpass';
    occ.frequency.value = Math.max(200, Math.min(20000, occCutoff));
    occ.Q.value = AIR_LP_Q_DB;
    cursor.connect(occ);
    cursor = occ;
    nodes.push(occ);
  }

  // 4) 声像：StereoPanner 优先；不可用时回落 PannerNode（挂在 listener 正前 -10 单位）
  const pan = Math.max(-1, Math.min(1, Number.isFinite(opts.pan) ? opts.pan : 0));
  let panner = null;
  let comp = 1; // StereoPanner 居中每声道 0.707×：干/湿声补 √2，保证 pan=0 与旧单声道直连同电平
  try {
    if (typeof ctx.createStereoPanner === 'function') {
      panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      comp = Math.SQRT2;
    }
  } catch (e) {
    panner = null;
  }
  if (!panner) {
    try {
      panner = ctx.createPanner();
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = 6;
      panner.rolloffFactor = 0.35;
      panner.maxDistance = 80;
      const x = pan * 10;
      if (panner.positionX) {
        panner.positionX.value = x;
        panner.positionY.value = 0;
        panner.positionZ.value = -10;
      } else {
        panner.setPosition(x, 0, -10);
      }
    } catch (e) {
      panner = null;
    }
  }
  if (panner) {
    cursor.connect(panner);
    cursor = panner;
    nodes.push(panner);
  }

  // 5) 上下文增益 → 干声 dest / 湿声支路（复用现有室内外自动 crossfade 混响总线，不新建 Convolver）
  const baseGain = Number.isFinite(opts.gain) ? Math.max(0, opts.gain) : 1;
  const dryMul = Number.isFinite(opts.dryMul) ? Math.max(0, opts.dryMul) : 1;
  const wetMul = Number.isFinite(opts.wetMul) ? Math.max(0, opts.wetMul) : 1;
  const out = ctx.createGain();
  out.gain.value = baseGain * dryMul * comp;
  cursor.connect(out);
  nodes.push(out);
  if (opts.dest) out.connect(opts.dest);

  let wet = null;
  const wetSend = Number.isFinite(opts.wetSend) ? opts.wetSend : (Number.isFinite(opts.wet) ? opts.wet : 0);
  if (opts.wetDest && wetSend > 0) {
    wet = ctx.createGain();
    wet.gain.value = wetSend * wetMul;
    out.connect(wet);
    wet.connect(opts.wetDest);
    nodes.push(wet);
  }
  return { bus, out, wet, panner, comp, wetSend };
}

/**
 * 构建一声真实采样枪声（Q2-real 主发声路径）。
 *
 * 结构：BufferSource(真实录音采样) → buildShotChain（与合成枪声完全相同的空间链：
 * 空气吸收 / 遮挡 / 声像 / 干湿分支）。**不创建任何振荡器** —— 枪声 100% 来自采样缓冲。
 * 返回结构与 createShotVoice 兼容（nodes/sources/sourceEnds/endAt/longestSource），audio.js 的收尾逻辑共用。
 * @param {BaseAudioContext} ctx 主 AudioContext 或 OfflineAudioContext
 * @param {AudioBuffer} buffer 已解码的采样缓冲
 * @param {object} [opts] { dest, wetDest, wetSend, gain, airCutoff, occCutoff, pan, dryMul, wetMul, rate, delay }
 * @returns {object}
 */
export function createSampleVoice(ctx, buffer, opts = {}) {
  const nodes = [];
  const sources = [];
  const sourceEnds = [];
  const chain = buildShotChain(ctx, opts, nodes);
  const t0 = ctx.currentTime + (Number.isFinite(opts.delay) ? opts.delay : 0);
  const rate = Math.max(0.5, Math.min(2, Number.isFinite(opts.rate) ? opts.rate : 1));
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  let head = src;
  // 可选后级低通：消音采样（gun_sup_*）在进空间链前压暗高频（BufferSource → biquad → bus，仍无振荡器）
  const toneLp = Number.isFinite(opts.toneLowpassHz) ? opts.toneLowpassHz : 0;
  if (toneLp > 0) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.max(200, Math.min(20000, toneLp));
    lp.Q.value = 0.7;
    src.connect(lp);
    head = lp;
    nodes.push(lp);
  }
  head.connect(chain.bus);
  const bufDur = buffer && Number.isFinite(buffer.duration) ? buffer.duration : 0.2;
  const stopAt = t0 + Math.max(0.02, bufDur / rate) + 0.02;
  src.start(t0);
  src.stop(stopAt);
  nodes.push(src);
  sources.push(src);
  sourceEnds.push(stopAt);
  return {
    bus: chain.bus,
    out: chain.out,
    wet: chain.wet,
    panner: chain.panner,
    nodes,
    sources,
    sourceEnds,
    endAt: stopAt + 0.02,
    longestSource: src,
    buffer,
    src,
    rate,
    profile: { wet: chain.wetSend },
  };
}

/**
 * 构建一声枪响（或切枪音）的完整节点图并排好五层合成。
 * Q2-real 起：合成路径只在「采样未加载完成/失败」时作临时兜底；主路径走 createSampleVoice。
 *
 * 图结构：
 *   五层源 → bus → [距离空气吸收 lowpass] → [遮挡 lowpass] → [声像 StereoPanner|Panner]
 *          → outGain(增益 × 遮挡干声系数 × 声像补偿) → dest（干声）
 *                                                        → wetGain(wetSend × 遮挡湿声系数) → wetDest（现有混响总线）
 *
 * 全部节点由本函数创建并返回在 nodes/sources 里，调用方（audio.js）负责收尾 disconnect。
 * @param {BaseAudioContext} ctx 主 AudioContext 或 OfflineAudioContext
 * @param {object} specOrProfile resolveShotSpec 的返回值，或单张画像对象
 * @param {object} [opts]
 * @param {AudioNode} [opts.dest] 干声去向（必需才出声）
 * @param {AudioNode} [opts.wetDest] 湿声去向（现有 reverbSend；离线干声渲染不传）
 * @param {AudioBuffer} [opts.noiseBuffer] 白噪声缓冲（缺省按 ctx 懒建）
 * @param {() => number} [opts.rng] 随机源（线上 Math.random，绝不传 world.rng）
 * @param {number} [opts.gain=1] 上下文增益（玩家 volScale / 敌人距离增益）
 * @param {number|null} [opts.airCutoff=null] 距离空气吸收低通 Hz（null = 不建此级）
 * @param {number|null} [opts.occCutoff=null] 遮挡低通 Hz（null = 不建此级）
 * @param {number} [opts.pan=0] 声像 ∈[-1,1]（负左正右）
 * @param {number} [opts.dryMul=1] 遮挡干声系数
 * @param {number} [opts.wetMul=1] 遮挡湿声系数
 * @param {number} [opts.wetSend] 湿声 send 比例（缺省取画像的 wet）
 * @returns {{bus:AudioNode, out:AudioNode, wet:AudioNode|null, nodes:AudioNode[], sources:AudioScheduledSourceNode[], sourceEnds:number[], endAt:number, longestSource:AudioScheduledSourceNode|null, profile:object}}
 */
export function createShotVoice(ctx, specOrProfile, opts = {}) {
  const prof = specOrProfile && specOrProfile.profile ? specOrProfile.profile : specOrProfile;
  const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
  const noiseBuffer = opts.noiseBuffer || getNoiseBuffer(ctx);
  const nodes = [];
  const sources = [];
  const sourceEnds = [];
  let endAt = ctx.currentTime;

  // —— 每发独立随机微扰：频率/音高 ±2.5%，噪声增益 ±5%（只用注入 rng，不碰 world.rng）——
  const pf = () => 1 + (rng() * 2 - 1) * 0.025;
  const pg = () => 1 + (rng() * 2 - 1) * 0.05;

  const t0 = ctx.currentTime + (Number.isFinite(opts.delay) ? opts.delay : 0);

  // 1~5) 空间链：bus → 空气吸收 → 遮挡 → 声像 → out → 干声/湿声（与真实采样枪声共用 buildShotChain）
  const chain = buildShotChain(ctx, {
    ...opts,
    wetSend: Number.isFinite(opts.wetSend) ? opts.wetSend : (Number.isFinite(prof.wet) ? prof.wet : 0),
  }, nodes);
  const { bus, out, wet, panner } = chain;

  // 6) 五层合成：全部汇入 bus
  let longestSource = null;
  let longestEnd = -Infinity;

  /** 噪声层：白噪声 → biquad → 增益包络（4ms 起音 + 指数衰减） */
  const addNoise = (o) => {
    if (!o || !(o.gain > 0)) return;
    const ts = t0 + (o.delay || 0);
    const dur = o.dur || 0.06;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = o.type || 'lowpass';
    filter.frequency.setValueAtTime(Math.max(40, (o.freq || 1200) * pf()), ts);
    if (o.freq2) filter.frequency.exponentialRampToValueAtTime(Math.max(40, o.freq2 * pf()), ts + dur);
    filter.Q.value = o.q == null ? 1 : o.q;
    const g = ctx.createGain();
    const peak = Math.max(0.0001, o.gain * pg());
    g.gain.setValueAtTime(0.0001, ts);
    g.gain.linearRampToValueAtTime(peak, ts + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, ts + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(bus);
    const stopAt = ts + dur + 0.02;
    src.start(ts);
    src.stop(stopAt);
    nodes.push(src, filter, g);
    sources.push(src);
    sourceEnds.push(stopAt);
    endAt = Math.max(endAt, stopAt);
    if (stopAt > longestEnd) { longestEnd = stopAt; longestSource = src; }
  };

  /** 振荡器层（低频 body）：sine 下扫 + 增益包络 */
  const addTone = (o) => {
    if (!o || !(o.gain > 0)) return;
    const ts = t0 + (o.delay || 0);
    const dur = o.dur || 0.12;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(Math.max(20, (o.freq || 100) * pf()), ts);
    if (o.freq2) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freq2 * pf()), ts + dur);
    const g = ctx.createGain();
    const peak = Math.max(0.0001, o.gain);
    g.gain.setValueAtTime(0.0001, ts);
    g.gain.linearRampToValueAtTime(peak, ts + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, ts + dur);
    osc.connect(g);
    g.connect(bus);
    const stopAt = ts + dur + 0.02;
    osc.start(ts);
    osc.stop(stopAt);
    nodes.push(osc, g);
    sources.push(osc);
    sourceEnds.push(stopAt);
    endAt = Math.max(endAt, stopAt);
    if (stopAt > longestEnd) { longestEnd = stopAt; longestSource = osc; }
  };

  // ① 爆音主体（低通噪声；消音画像已压到 ≤1100Hz）
  addNoise(prof.blast);
  // ② 高通 crack（近场"啪"；消音时衰减到 20%）
  for (const c of (Array.isArray(prof.crack) ? prof.crack : (prof.crack ? [prof.crack] : []))) addNoise({ type: 'highpass', ...c });
  // ③ 低频 body 冲击
  addTone(prof.body);
  // ④ 机件往复（玩家枪机感 / 消音后变成清脆金属咔哒）
  if (prof.mech) addNoise({ type: 'bandpass', ...prof.mech });
  // ⑤ 霰弹泵动第二声轻咔哒（约 0.16s 后）
  if (prof.pump) addNoise({ type: 'bandpass', ...prof.pump });
  // ⑥ 尾音源（暗噪声，并入总线后随干/湿分支走）
  if (prof.tail) addNoise({ type: 'lowpass', ...prof.tail });

  return {
    bus,
    out,
    wet,
    panner,
    nodes,
    sources,
    sourceEnds,
    endAt: endAt + 0.02,
    longestSource,
    profile: prof,
  };
}
