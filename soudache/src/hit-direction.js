/**
 * U1 受击方向指示（纯逻辑）：把「玩家 → 伤害来源」的世界方位映射成 HUD 扇区弧段。
 *
 * 分层边界：combat.js 只上报 `world.onPlayerHit(dmg, srcX, srcY)`（数据），
 * 方位换算、4/8 向映射与 0.8s 衰减全部在 HUD 侧（本模块 + ui.js 绘制）完成；
 * combat.js 不做任何屏幕坐标换算。
 *
 * 角度口径（与 player.yaw / world.hitDir 一致）：
 *   相对角 `off = wrap(hitDir - player.yaw)`
 *   0 = 正前方（屏幕顶边）；+π/2 = 右侧；±π = 正后方（底边）；-π/2 = 左侧。
 * 扇区索引从正前方开始顺时针：0=前、+1 右前、+2 右、…（4 向时 0=前 1=右 2=后 3=左）。
 */

export const HIT_DIR = {
  sectors: 8,       // 常规档：8 向扇区弧段
  lowSectors: 4,    // low 档：弧段减半为 4 向
  life: 0.8,        // 衰减总时长（秒）
};

/** 把角度归一化到 (-π, π]。 */
export function wrapAngle(a) {
  let x = Number(a) || 0;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/**
 * 玩家 → 来源的方位角（世界坐标，弧度）。
 * @param {number} srcX 伤害源世界 x
 * @param {number} srcY 伤害源世界 y
 * @param {object} target 玩家（读 x/y）
 * @returns {number} 方位角
 */
export function sourceBearing(srcX, srcY, target) {
  return Math.atan2(Number(srcY) - Number(target.y), Number(srcX) - Number(target.x));
}

/**
 * 相对玩家朝向的偏移角：0 正前、+π/2 右、π 后、-π/2 左。
 * @param {number} bearing 世界方位角（玩家 → 来源）
 * @param {number} yaw 玩家朝向（player.yaw）
 * @returns {number} 相对角
 */
export function relativeBearing(bearing, yaw) {
  return wrapAngle((Number(bearing) || 0) - (Number(yaw) || 0));
}

/**
 * 相对角 → 扇区索引。
 * @param {number} off 相对角（relativeBearing）
 * @param {number} [sectors=8] 4 或 8
 * @returns {number} 0..sectors-1
 */
export function hitDirSector(off, sectors = HIT_DIR.sectors) {
  const n = Number(sectors) === 4 ? 4 : HIT_DIR.sectors;
  const step = (Math.PI * 2) / n;
  return ((Math.round((Number(off) || 0) / step) % n) + n) % n;
}

/**
 * 给定「来源 → 玩家」几何与朝向，直接得到扇区索引。
 * @param {number} srcX 来源世界 x
 * @param {number} srcY 来源世界 y
 * @param {{x:number,y:number,yaw:number}} target 玩家
 * @param {number} [sectors=8]
 * @returns {number}
 */
export function hitDirSectorOf(srcX, srcY, target, sectors = HIT_DIR.sectors) {
  return hitDirSector(relativeBearing(sourceBearing(srcX, srcY, target), target.yaw), sectors);
}

/**
 * 各扇区强度（0~1）：只有命中扇区随剩余时间线性衰减，其余为 0。
 * 衰减口径：remaining = life → 1；remaining = life/2 → 0.5；remaining ≤ 0 → 全部 0。
 * @param {number} off 相对角
 * @param {number} remaining 剩余存活秒数（world.hitDirT）
 * @param {number} [life=0.8] 总衰减时长
 * @param {number} [sectors=8]
 * @returns {number[]} 长度 = sectors 的强度数组
 */
export function hitDirIntensities(off, remaining, life = HIT_DIR.life, sectors = HIT_DIR.sectors) {
  const n = Number(sectors) === 4 ? 4 : HIT_DIR.sectors;
  const arr = new Array(n).fill(0);
  const t = Number(remaining) || 0;
  const span = Number(life) > 0 ? Number(life) : HIT_DIR.life;
  if (t <= 0) return arr;
  arr[hitDirSector(off, n)] = Math.max(0, Math.min(1, t / span));
  return arr;
}

/**
 * 默认扇区数（low 档弧段减半）。
 * @param {string} [quality='high'] 质量档
 * @returns {number}
 */
export function hitDirSectorsFor(quality) {
  return quality === 'low' ? HIT_DIR.lowSectors : HIT_DIR.sectors;
}

/** 扇区中心相对角（弧度），供 HUD 画对应弧段。 */
export function hitDirSectorAngle(index, sectors = HIT_DIR.sectors) {
  const n = Number(sectors) === 4 ? 4 : HIT_DIR.sectors;
  return ((Number(index) || 0) * Math.PI * 2) / n;
}
