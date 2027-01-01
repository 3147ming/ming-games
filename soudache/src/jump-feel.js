/**
 * Q2-real 跳拉手感纯函数（不碰 DOM / 引擎 / 随机流，Node 单测与 player/renderer 共用）。
 *
 * 设计口径（见 docs/TONE-BASELINE.md §11）：
 *  - 空中水平惯性：起跳瞬间锁定上一帧地面速度；方向输入非零但地面速度未起来时，
 *    第一帧按 0.85×地面移速做起步助推；滞空有输入时用一阶指数逼近目标速度
 *    （τ=0.045s → 约 0.10~0.15s 到位），无输入保持惯性不衰减。
 *    Q3-feel 保速原则：同向输入时目标速度取 max(地面目标速度, 当前空中速率)，
 *    绝不把冲刺起跳速度往下压（只有反向急停或撞墙才降速）。
 *  - 落地：镜头下沉峰值按落地竖直速度 0.04m（轻）~0.08m（满跳 6.0m/s）取，
 *    用欠阻尼弹簧 k=180 / c=19.3（ζ≈0.72）平滑回弹，不硬切。
 *  - 跳跃落地声增益按落地竖直速度 0.55~0.85 缩放。
 *  - 起跳 FOV 冲量 +3°，指数衰减 τ=0.09s（约 0.25s 剩 6%），ADS 时减半；reducedMotion 归零。
 */

/** 空中速度逼近地面目标速度的一阶时间常数（秒） */
export const AIR_RESPONSE_TAU = 0.045;
/** 起跳起步助推：至少达到 0.85 × 地面移速 */
export const AIR_BOOST_MIN_MUL = 0.85;
/** 落地镜头下沉：轻落地 / 满跳峰值（米）——Q3-feel 满跳从 0.16m 减半到 0.08m，下限 0.04m */
export const LAND_DIP_MIN = 0.04;
export const LAND_DIP_MAX = 0.08;
/** 落地声增益范围（按落地竖直速度缩放） */
export const JUMP_LAND_GAIN_MIN = 0.55;
export const JUMP_LAND_GAIN_MAX = 0.85;
/** 落地回弹阻尼弹簧（k 刚度、c 阻尼；c = 2ζ√k，ζ≈0.72） */
export const LAND_SPRING_K = 180;
export const LAND_SPRING_C = 19.3;
/** 滞空期眼高跟随倍率（× VIEW3D.eyeLerp，减少"人跳了镜头没跳"的滞后） */
export const JUMP_EYE_FAST_MUL = 3;
/** 起跳 FOV 冲量（度）、衰减时间常数（秒）与总和上限保护（度） */
export const JUMP_FOV_IMPULSE_DEG = 3;
export const JUMP_FOV_DECAY_TAU = 0.09;
export const JUMP_FOV_MAX = 130;

const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

/**
 * 落地镜头下沉峰值（米）：0.04 + (0.08 − 0.04) × clamp(|v| / 满跳落地速度)，单调映射。
 * @param {number} verticalSpeed 落地瞬间竖直速度绝对值（m/s）
 * @param {number} [refSpeed] 满跳落地速度参考（m/s，默认 6.0 = JUMP.speed）
 * @returns {number} 米
 */
export function landDipFor(verticalSpeed, refSpeed = 6) {
  const r = clamp01(Math.abs(verticalSpeed) / Math.max(0.01, refSpeed));
  return LAND_DIP_MIN + (LAND_DIP_MAX - LAND_DIP_MIN) * r;
}

/**
 * 落地声增益：0.55 + (0.85 − 0.55) × clamp(|v| / 满跳落地速度)。
 * @param {number} verticalSpeed 落地瞬间竖直速度绝对值（m/s）
 * @param {number} [refSpeed] 满跳落地速度参考（m/s，默认 6.0 = JUMP.speed）
 * @returns {number} 0.55~0.85
 */
export function jumpLandGain(verticalSpeed, refSpeed = 6) {
  const r = clamp01(Math.abs(verticalSpeed) / Math.max(0.01, refSpeed));
  return JUMP_LAND_GAIN_MIN + (JUMP_LAND_GAIN_MAX - JUMP_LAND_GAIN_MIN) * r;
}

/**
 * 落地镜头下沉阻尼弹簧推进一步（半隐式欧拉，dt 上限 50ms 防大步长发散）。
 * @param {number} dip 当前下沉量（米）
 * @param {number} vel 当前下沉速度（米/秒）
 * @param {number} dt 帧间隔秒
 * @param {number} [k] 刚度
 * @param {number} [c] 阻尼
 * @returns {{dip:number, vel:number}}
 */
export function stepLandSpring(dip, vel, dt, k = LAND_SPRING_K, c = LAND_SPRING_C) {
  const d = Number.isFinite(dip) ? dip : 0;
  const v = Number.isFinite(vel) ? vel : 0;
  const step = Math.max(0, Math.min(0.05, Number.isFinite(dt) ? dt : 0));
  if (step === 0) return { dip: d, vel: v };
  const acc = -k * d - c * v;
  const nv = v + acc * step;
  const nd = d + nv * step;
  if (Math.abs(nd) < 1e-5 && Math.abs(nv) < 1e-4) return { dip: 0, vel: 0 };
  return { dip: nd, vel: nv };
}

/**
 * 空中一阶速度逼近：有方向输入时把水平速度拉向 dir × targetSpeed（τ≈0.045s）。
 * 保速原则（Q3-feel）：输入与当前空中速度同向时，有效目标速度取
 * max(targetSpeed, 当前空中速率) —— 冲刺起跳绝不因 airMoveMul / 松 Shift 被压慢；
 * 只有反向/侧向输入才会重新定向（主动急停），无输入保持惯性不衰减。
 * @param {number} vx 当前水平速度 x（逻辑单位/秒）
 * @param {number} vy 当前水平速度 y
 * @param {number} dx 输入方向 x（单位向量）
 * @param {number} dy 输入方向 y
 * @param {number} targetSpeed 目标速度大小
 * @param {number} dt 帧间隔秒
 * @param {number} [tau] 时间常数
 * @param {boolean} [hasInput] 是否有方向输入
 * @returns {{vx:number, vy:number}}
 */
export function airStepVelocity(vx, vy, dx, dy, targetSpeed, dt, tau = AIR_RESPONSE_TAU, hasInput = true) {
  const x = Number.isFinite(vx) ? vx : 0;
  const y = Number.isFinite(vy) ? vy : 0;
  if (!hasInput || !(targetSpeed > 0)) return { vx: x, vy: y };
  const mag = Math.hypot(dx, dy) || 1;
  const ux = dx / mag;
  const uy = dy / mag;
  const curSpeed = Math.hypot(x, y);
  // 同向（点积 > 0）时不低于当前空中速率：保速不压冲刺起跳
  const sameDir = curSpeed > 0 && (x * ux + y * uy) > 0;
  const effTarget = sameDir ? Math.max(targetSpeed, curSpeed) : targetSpeed;
  const step = Math.max(0, Number.isFinite(dt) ? dt : 0);
  const k = 1 - Math.exp(-step / Math.max(1e-4, tau));
  return { vx: x + (ux * effTarget - x) * k, vy: y + (uy * effTarget - y) * k };
}

/**
 * 起跳起步助推：当前惯性速度 < boostMul × groundSpeed 时，沿输入方向补到该大小。
 * @param {number} vx 当前惯性速度 x
 * @param {number} vy 当前惯性速度 y
 * @param {number} dx 输入方向 x
 * @param {number} dy 输入方向 y
 * @param {number} groundSpeed 地面移速（不含 airMoveMul）
 * @param {number} [boostMul=0.85]
 * @returns {{vx:number, vy:number}}
 */
export function airBoostVelocity(vx, vy, dx, dy, groundSpeed, boostMul = AIR_BOOST_MIN_MUL) {
  const x = Number.isFinite(vx) ? vx : 0;
  const y = Number.isFinite(vy) ? vy : 0;
  const want = Math.max(0, Number.isFinite(groundSpeed) ? groundSpeed : 0) * boostMul;
  if (!(want > 0)) return { vx: x, vy: y };
  const sp = Math.hypot(x, y);
  if (sp >= want) return { vx: x, vy: y };
  const mag = Math.hypot(dx, dy) || 1;
  return { vx: (dx / mag) * want, vy: (dy / mag) * want };
}

/**
 * 起跳 FOV 冲量（度）：ADS 开镜状态减半，reducedMotion 时完全关闭。
 * @param {number} adsBlend 开镜过渡 0~1
 * @param {boolean} reducedMotion 减少动态效果开关
 * @returns {number} 度
 */
export function fovImpulseFor(adsBlend, reducedMotion) {
  if (reducedMotion) return 0;
  return JUMP_FOV_IMPULSE_DEG * (1 - 0.5 * clamp01(adsBlend));
}
