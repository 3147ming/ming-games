/**
 * SOUDACHE — Q2 空间声学纯函数（距离 / 空气吸收 / 隔墙遮挡 / 左右声像 / 并发裁剪）
 *
 * 全部纯函数、不依赖浏览器 DOM（hasLineOfSight 直接 import mapgen 的真值实现）：
 * Node 单测与浏览器探针、audio.js 运行时共用同一份公式，不存在第二套口径。
 *
 * 单位换算依据：地图逻辑坐标以 TILE=40 单位为一格，terrainHeightAt 注释与 VIEW3D.metersToUnits=20
 * 均按「1 格 ≈ 2m」换算（40 单位 = 2m）→ 1 单位 = 2 / tile 米。禁止再用旧的「世界坐标 / 900」当距离。
 */
import { hasLineOfSight } from './mapgen.js';
import { TILE } from './config.js';

/** 敌人枪声听觉有效半径（米）：>55m 直接不发声（早退，不建任何音频节点） */
export const SHOT_MAX_METERS = 55;
/** 距离增益参考距离（米）与幂指数：gain = 1 / (1 + (m / 7) ** 1.35) */
export const SHOT_REF_METERS = 7;
export const SHOT_GAIN_EXP = 1.35;
/** 同时活跃的敌人枪声上限；玩家自身枪声不受此限 */
export const MAX_ENEMY_SHOT_VOICES = 12;
/** 隔墙遮挡：干声额外 ×0.72、湿声 send ×1.25 */
export const OCC_DRY_MUL = 0.72;
export const OCC_WET_MUL = 1.25;

/**
 * 两点间距离（米）。逻辑单位 × (2 / tile)；tile 缺失时用 config.TILE。
 * @param {number} ax 点 A x（逻辑单位）
 * @param {number} ay 点 A y
 * @param {number} bx 点 B x
 * @param {number} by 点 B y
 * @param {number} [tile] 地图格宽（map.tile）
 * @returns {number} 米
 */
export function metersBetween(ax, ay, bx, by, tile) {
  const t = Number.isFinite(tile) && tile > 0 ? tile : TILE;
  return Math.hypot(bx - ax, by - ay) * (2 / t);
}

/**
 * 距离增益：gain = 1 / (1 + (m / 7) ** 1.35)；m > 55 返回 0（早退）。
 * 严格单调递减（0..55）。
 * @param {number} meters 米
 * @returns {number} 0~1
 */
export function distanceGain(meters) {
  const m = Number.isFinite(meters) ? Math.max(0, meters) : 0;
  if (m > SHOT_MAX_METERS) return 0;
  return 1 / (1 + Math.pow(m / SHOT_REF_METERS, SHOT_GAIN_EXP));
}

/**
 * 距离空气吸收低通截止：clamp(14000 * exp(-m / 22), 1100, 14000) Hz。
 * 远处枪声是"自然变闷"，不是只砍音量。
 * @param {number} meters 米
 * @returns {number} Hz
 */
export function airAbsorbCutoff(meters) {
  const m = Number.isFinite(meters) ? Math.max(0, meters) : 0;
  return Math.max(1100, Math.min(14000, 14000 * Math.exp(-m / 22)));
}

/**
 * 隔墙遮挡低通截止：max(380, min(950, airCutoffHz * 0.18)) Hz。
 * @param {number} airCutoffHz 距离空气吸收后的截止频率
 * @returns {number} Hz
 */
export function occlusionCutoff(airCutoffHz) {
  const c = Number.isFinite(airCutoffHz) ? airCutoffHz : 14000;
  return Math.max(380, Math.min(950, c * 0.18));
}

/**
 * 隔墙遮挡：玩家与声源之间被实体（墙 / 掩体箱）阻挡返回 true。
 * 显式 seeOverCover:false —— 默认的高程判定会让站在高台上的听者"越过掩体"，
 * 隔墙听感会变成直视；声学遮挡不吃高地视野那一套。
 * @param {object} map 地图（mapgen 结构）
 * @param {number} px 听者 x
 * @param {number} py 听者 y
 * @param {number} sx 声源 x
 * @param {number} sy 声源 y
 * @returns {boolean}
 */
export function computeOcclusion(map, px, py, sx, sy) {
  if (!map || !map.grid) return false;
  return !hasLineOfSight(map, px, py, sx, sy, { seeOverCover: false });
}

/**
 * 左右声像 pan ∈ [-1, 1]（负左正右，StereoPanner 约定）。
 *
 * 符号推导（以游戏真实相机为准）：
 *  - 相机前向水平分量 = (cos a, 0, sin a)（a = player.angle；世界 z 即地图 y），上 = +Y。
 *  - 相机右向 = 前向 × 上 = (-sin a, 0, cos a)（three.js 相机局部 +X）。
 *  - 声源相对听者的右向量 = dx * (-sin a) + dy * cos a，除以距离得正弦值：>0 在屏幕右 → 正数 → pan>0。
 *  探针另用真实相机 project() 的 NDC.x 做金标准复核（NDC.x<0 ⇔ pan<0）。
 * @param {number} px 听者 x
 * @param {number} py 听者 y
 * @param {number} sx 声源 x
 * @param {number} sy 声源 y
 * @param {number} angle 听者朝向（player.angle，rad）
 * @returns {number} pan ∈ [-1, 1]
 */
export function panOf(px, py, sx, sy, angle) {
  const dx = sx - px;
  const dy = sy - py;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return 0;
  const a = Number.isFinite(angle) ? angle : 0;
  const right = -Math.sin(a) * dx + Math.cos(a) * dy;
  return Math.max(-1, Math.min(1, right / d));
}

/**
 * 一次开火的空间参数规划（audio.shot 与探针共用）。
 * 玩家自身：pan 恒 0、不套距离/遮挡低通、增益 = volScale（不被距离曲线衰减）。
 * 敌人：>55m 返回 null（调用方据此早退，不创建任何节点）。
 * @param {object} opts { isPlayer, volScale, distMeters, pan, occluded }
 * @returns {null|{isPlayer:boolean, meters:number, gain:number, pan:number, airCutoff:number|null, occCutoff:number|null, dryMul:number, wetMul:number}}
 */
export function planShotSpatial(opts = {}) {
  const isPlayer = opts.isPlayer !== false;
  if (isPlayer) {
    const v = Number.isFinite(opts.volScale) ? Math.max(0, Math.min(1, opts.volScale)) : 1;
    return { isPlayer: true, meters: 0, gain: v, pan: 0, airCutoff: null, occCutoff: null, dryMul: 1, wetMul: 1 };
  }
  const meters = Number.isFinite(opts.distMeters) ? Math.max(0, opts.distMeters) : 0;
  if (meters > SHOT_MAX_METERS) return null;
  const airCutoff = airAbsorbCutoff(meters);
  const occluded = !!opts.occluded;
  return {
    isPlayer: false,
    meters,
    gain: distanceGain(meters),
    pan: Math.max(-1, Math.min(1, Number.isFinite(opts.pan) ? opts.pan : 0)),
    airCutoff,
    occCutoff: occluded ? occlusionCutoff(airCutoff) : null,
    dryMul: occluded ? OCC_DRY_MUL : 1,
    wetMul: occluded ? OCC_WET_MUL : 1,
  };
}

/**
 * 并发裁剪（纯逻辑）：活跃的敌人枪声按增益（距离先验）去留。
 *  - 未满 max：接收，不淘汰；
 *  - 已满：新声增益 > 最轻那一路 → 淘汰最轻者并接收；否则拒绝新声。
 * @param {number[]} liveGains 当前活跃敌人枪声的增益列表
 * @param {number} newGain 新枪声增益
 * @param {number} [max] 上限（默认 12）
 * @returns {{accept:boolean, evictIndex:number}} evictIndex 为 -1 表示不淘汰
 */
export function trimEnemyVoices(liveGains, newGain, max = MAX_ENEMY_SHOT_VOICES) {
  const list = Array.isArray(liveGains) ? liveGains : [];
  const cap = Math.max(1, Math.floor(Number.isFinite(max) ? max : MAX_ENEMY_SHOT_VOICES));
  const g = Number.isFinite(newGain) ? newGain : 0;
  if (list.length < cap) return { accept: true, evictIndex: -1 };
  let minIdx = -1;
  let minVal = Infinity;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] < minVal) { minVal = list[i]; minIdx = i; }
  }
  if (g > minVal) return { accept: true, evictIndex: minIdx };
  return { accept: false, evictIndex: -1 };
}
