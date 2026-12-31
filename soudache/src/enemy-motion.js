/**
 * Q1 B1 敌人程序化动作（纯函数 · 零 THREE · 零 DOM · 零随机）
 *
 * 三个动作：受击后仰 / 死亡倒地 / 换弹侧倾；优先级：死亡 > 受击 > 换弹，
 * 低优先级动作不覆盖高优先级动作的最终位姿（composeEnemyPose 统一裁决）。
 * 数值来自 config.ENEMY_MOTION / config.CRANE_MODEL，不在本文件另写一套。
 */

import { ENEMY_MOTION, CRANE_MODEL } from './config.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (t) => { const x = clamp01(t); return x * x * (3 - 2 * x); };

/**
 * 受击后仰包络：0~rise 快速到位，rise~duration 回弹；其余时间 0。
 * @param {number} age 距本次受击的秒数（null/undefined/负数视为无受击）
 * @returns {{torsoX:number, headX:number, k:number}} 躯干后仰角 / 头部额外后仰 / 包络系数 0~1
 */
export function hitLeanAt(age) {
  const a = Number(age);
  const { duration, rise, peak, headExtra } = ENEMY_MOTION.hit;
  if (!Number.isFinite(a) || a < 0 || a >= duration) return { torsoX: 0, headX: 0, k: 0 };
  let k;
  if (a <= rise) k = smooth(a / rise);
  else k = 1 - smooth((a - rise) / (duration - rise));
  return { torsoX: peak * k, headX: headExtra * k, k };
}

/**
 * 受击计时推进：命中瞬间归零；0.12s 内连续受击只刷新计时，角度不叠加（包络上限恒为 peak）。
 * @param {number} age 当前受击年龄（秒）
 * @param {number} dt 帧间隔秒
 * @param {boolean} hit 本帧是否被命中
 * @returns {number} 新年龄（秒）
 */
export function advanceHitReact(age, dt, hit) {
  if (hit) return 0;
  const a = Number.isFinite(Number(age)) ? Number(age) : ENEMY_MOTION.hit.duration;
  return Math.min(ENEMY_MOTION.hit.duration, a + Math.max(0, Number(dt) || 0));
}

/**
 * 死亡倒地：0~duration 内单调旋转到水平（目标 angle），并平滑下沉 sink。
 * @param {number} t 死亡后经过秒数
 * @returns {{progress:number, angle:number, sink:number}}
 */
export function deathFallAt(t) {
  const { duration, angle, sink } = ENEMY_MOTION.death;
  const tt = Number(t);
  if (!Number.isFinite(tt) || tt <= 0) return { progress: 0, angle: 0, sink: 0 };
  const p = clamp01(tt / duration);
  const k = smooth(p); // 单调递增
  return { progress: p, angle: angle * k, sink: sink * k };
}

/**
 * 换弹侧倾：激活时武器节点绕局部 Z 倾 gunZ、躯干倾 torsoZ，叠加 4Hz / 0.02rad 正弦晃动。
 * 未换弹时（CD 外/未开始）全部归零。
 * @param {number} timeS 世界时间（秒）
 * @param {boolean} reloading 是否处于换弹状态
 * @returns {{gunZ:number, torsoZ:number, wobble:number}}
 */
export function reloadLeanAt(timeS, reloading) {
  const { gunZ, torsoZ, hz, wobble } = ENEMY_MOTION.reload;
  if (!reloading) return { gunZ: 0, torsoZ: 0, wobble: 0 };
  const w = Math.sin((Number(timeS) || 0) * Math.PI * 2 * hz) * wobble;
  return { gunZ: gunZ + w, torsoZ, wobble: w };
}

/**
 * 动作合成（单点裁决优先级）：死亡 > 受击 > 换弹。
 * @param {{dead?:boolean, deathT?:number, hitAge?:number, reloading?:boolean, timeS?:number}} s 状态
 * @returns {{mode:'death'|'hit'|'reload'|'none', torsoX:number, torsoZ:number, headX:number, gunZ:number, death:{progress:number,angle:number,sink:number}}}
 */
export function composeEnemyPose(s = {}) {
  const death = deathFallAt(s.deathT);
  const none = { torsoX: 0, torsoZ: 0, headX: 0, gunZ: 0, death };
  if (s.dead) return { mode: 'death', ...none };
  const hit = hitLeanAt(s.hitAge);
  if (hit.k > 0) {
    // 受击优先：躯干/头的最终位姿只由后仰包络决定，换弹姿态不得覆盖
    return { mode: 'hit', ...none, torsoX: hit.torsoX, headX: hit.headX };
  }
  const lean = reloadLeanAt(s.timeS, !!s.reloading);
  if (s.reloading) {
    return { mode: 'reload', ...none, torsoZ: lean.torsoZ, gunZ: lean.gunZ };
  }
  return { mode: 'none', ...none };
}

/**
 * 吊臂右臂抬角：基准 armBase（+0.15rad 略前伸），落箱警示期（dropWarn）抬到 armLift（-0.55rad，差 0.70rad）；
 * 落箱判定瞬间（dropSlamT 从 0 起）在 dropBackS（0.2s）内回落至基准。
 * @param {boolean} warn 是否处于落箱警示期
 * @param {number} dropSlamT 落箱判定后经过秒数（未发生传负数）
 * @returns {number} 右臂绕肩 X 旋转角（rad）
 */
export function craneArmAngle(warn, dropSlamT) {
  const base = CRANE_MODEL.armBase;
  const lift = CRANE_MODEL.armLift;
  const back = CRANE_MODEL.dropBackS;
  if (warn) return lift;
  const t = Number(dropSlamT);
  if (!Number.isFinite(t) || t < 0 || t >= back) return base;
  return base + (lift - base) * (1 - smooth(t / back));
}

/**
 * 吊臂横扫前摆：slam 触发瞬间躯干水平扭转 slamTwist（0.35rad）再回，0.3s 内完成。
 * @param {number} t 触发后经过秒数
 * @returns {number} 躯干绕 Y 扭转角（rad）
 */
export function craneSlamTwistAt(t) {
  const dur = CRANE_MODEL.slamS;
  const tt = Number(t);
  if (!Number.isFinite(tt) || tt < 0 || tt >= dur) return 0;
  return CRANE_MODEL.slamTwist * Math.sin((Math.PI * tt) / dur);
}
