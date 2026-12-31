/**
 * Q2-real 真实采样发声的纯规则（Node 单测与 audio.js 共用，不碰 DOM/AudioContext）。
 *
 *  - 六桶 → 采样家族（rifle/smg/pistol/sniper/shotgun + lmg 用 mg_1..4），消音 → sup_1..3；
 *  - 开局随机起点 round-robin + 不连续重复同一变体（pickSampleIndex）；
 *  - 每次开火 playbackRate 0.95~1.05、增益 ±5% 抖动（只用 Math.random，绝不碰 world.rng）；
 *  - 全局同时活跃的枪声 BufferSource 上限 8（6~8 区间取 8，激增时对最旧一路 12ms 淡出）。
 */

/** 各桶采样数组（键名必须与 audio.js 的 SAMPLE_FILES 一一对应） */
export const SAMPLE_FAMILY_KEYS = {
  rifle: ['gun_rifle_1', 'gun_rifle_2', 'gun_rifle_3'],
  smg: ['gun_smg_1', 'gun_smg_2', 'gun_smg_3'],
  pistol: ['gun_pistol_1', 'gun_pistol_2', 'gun_pistol_3'],
  sniper: ['gun_sniper_1', 'gun_sniper_2', 'gun_sniper_3'],
  shotgun: ['gun_shotgun_1', 'gun_shotgun_2', 'gun_shotgun_3'],
  lmg: ['gun_mg_1', 'gun_mg_2', 'gun_mg_3', 'gun_mg_4'],
  sup: ['gun_sup_1', 'gun_sup_2', 'gun_sup_3'],
};

/** 22 个枪声采样 key（桶内变体并集，顺序稳定） */
export const SAMPLE_GUN_KEYS = [
  ...SAMPLE_FAMILY_KEYS.rifle,
  ...SAMPLE_FAMILY_KEYS.sniper,
  ...SAMPLE_FAMILY_KEYS.shotgun,
  ...SAMPLE_FAMILY_KEYS.lmg,
  ...SAMPLE_FAMILY_KEYS.smg,
  ...SAMPLE_FAMILY_KEYS.pistol,
  ...SAMPLE_FAMILY_KEYS.sup,
];

/** 换弹与切枪机械采样 key */
export const SAMPLE_MECH_KEYS = ['mech_mag_out', 'mech_mag_in', 'mech_bolt', 'mech_swap'];
/** 跳跃起落采样 key */
export const SAMPLE_JUMP_KEYS = ['jump_takeoff', 'jump_land'];
/** 本批新增 28 个采样 key 全集（22 枪声 + 4 机械 + 2 跳跃） */
export const Q2R_SAMPLE_KEYS = [...SAMPLE_GUN_KEYS, ...SAMPLE_MECH_KEYS, ...SAMPLE_JUMP_KEYS];

/** 全局同时活跃的枪声 BufferSource 上限（指令要求 6~8，取 8） */
export const MAX_ACTIVE_SHOT_SAMPLES = 8;

/**
 * 消音采样后级（只串在 gun_sup_* 采样 BufferSource 之后，绝不引入振荡器/合成层）：
 * 提供的 suppressed_1..3 录音偏亮偏响（实测质心 ~5968Hz、>2kHz 占 76.7%、RMS 0.0396，
 * 比部分未消音桶更亮更高），直接播会不像消音；后级低通 1200Hz + 整体 ×0.62，
 * 使同距离总 RMS 与高频能量都明显低于未消音采样，同时仍以消音实录为主声源。
 */
export const SUPPRESSED_SAMPLE_GAIN = 0.62;
export const SUPPRESSED_SAMPLE_LP_HZ = 1200;

/** 变体抽选状态（每个家族一份）：cursor=null 表示尚未开局随机起点 */
export function createVariantState() {
  return { cursor: null, last: -1 };
}

/**
 * 从 count 个变体里抽一个下标：开局随机起点 + round-robin + 不连续重复同一变体。
 * @param {number} count 变体数
 * @param {number|null} cursor 上次的下一顺位（null=尚未开局）
 * @param {number} lastIndex 上次抽到的下标（-1=无）
 * @param {() => number} [rng] 随机源（仅开局随机起点用一次）
 * @returns {{index:number, nextCursor:number|null}}
 */
export function pickSampleIndex(count, cursor, lastIndex, rng = Math.random) {
  const n = Math.floor(Number.isFinite(count) ? count : 0);
  if (n <= 0) return { index: -1, nextCursor: null };
  let idx;
  if (cursor == null || !Number.isFinite(cursor)) {
    const r = typeof rng === 'function' ? rng() : 0;
    idx = Math.floor((Number.isFinite(r) ? Math.abs(r) % 1 : 0) * n) % n;
  } else {
    idx = ((Math.floor(cursor) % n) + n) % n;
    if (n > 1 && idx === lastIndex) idx = (idx + 1) % n;
  }
  return { index: idx, nextCursor: (idx + 1) % n };
}

/**
 * 开火 playbackRate 抖动：0.95 ~ 1.05。
 * @param {() => number} [rng]
 * @returns {number}
 */
export function sampleRateJitter(rng = Math.random) {
  const r = typeof rng === 'function' ? rng() : 0;
  return 0.95 + Math.max(0, Math.min(1, Number.isFinite(r) ? r : 0)) * 0.10;
}

/**
 * 开火增益抖动：±5%（0.95 ~ 1.05）。
 * @param {() => number} [rng]
 * @returns {number}
 */
export function sampleGainJitter(rng = Math.random) {
  const r = typeof rng === 'function' ? rng() : 0;
  return 0.95 + Math.max(0, Math.min(1, Number.isFinite(r) ? r : 0)) * 0.10;
}

/**
 * 桶 key → 采样家族 key（消音走 sup；未知桶兜底 rifle）。
 * @param {string} bucket 'rifle'|'smg'|'pistol'|'sniper'|'shotgun'|'lmg'
 * @param {boolean} suppressed 是否消音
 * @returns {'rifle'|'smg'|'pistol'|'sniper'|'shotgun'|'lmg'|'sup'}
 */
export function sampleFamilyFor(bucket, suppressed) {
  if (suppressed) return 'sup';
  return SAMPLE_FAMILY_KEYS[bucket] ? bucket : 'rifle';
}
