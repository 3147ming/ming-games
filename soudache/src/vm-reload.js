/**
 * Q1 第一人称换弹关键帧（纯函数 · 零 THREE · 零 DOM · 零随机 · 不碰武器数值）
 *
 * 总时长仍然完全由 `weapon.reloadTime` 决定（本模块只读 `closedBolt` 布尔字段）。
 * 归一化进度 p ∈ [0,1] 分四段：
 *   0.00~0.15  卸弹匣：枪身前倾 + 右倾，弹匣沿 -Y 下移并向前 -Z 偏出
 *   0.15~0.40  插新弹匣：自 -0.12m 下方插回，0.33~0.40 上顶拍实（+0.010m 再回落）
 *   0.40~0.62  上膛/拍机：闭膛枪沿 +Z 后拉 0.026m 再弹回（两段半正弦）；
 *              closedBolt=true 时改为弹匣底部两次拍击（每次 0.006m 振幅）
 *   0.62~1.00  复位：枪身姿态平滑回正，左手回护木点
 *
 * 左手跟弹匣权重：0→0.10 升到 1（伸手抓弹匣），0.10→0.40 保持 1（随弹匣走），
 * 0.40→0.62 降回 0（松手回护木），之后保持 0。
 *
 * 中断语义：p 为 null / undefined / 非有限值 → 返回归位姿态（全部为 0），
 * 渲染层在 `reloading=false` 时按 reloadLerp 把当前姿态平滑衰减回这里。
 */

/** 事件边沿阈值（与任务规格一致：p 越过阈值时触发一次，只在边沿发） */
export const RELOAD_EVENT_THRESHOLDS = [
  { at: 0.03, name: 'mag_out' },
  { at: 0.35, name: 'mag_in' },
  { at: 0.44, name: 'bolt' },
];

/** 关键帧数值（长度单位：米；角度单位：弧度）——集中放这里便于测试与调参 */
export const RELOAD_KEY = {
  tiltX: 0.20, // 前倾下压（绕局部 X）
  tiltZ: -0.16, // 向右倾（绕局部 Z；负号 = 顶面转向 +X 屏幕右侧）
  magDownY: -0.10, // 卸弹匣：沿局部 -Y 下移 0.10m
  magFrontZ: -0.025, // 卸弹匣：向 -Z 前偏 0.025m
  magInsertY: -0.12, // 插新弹匣起点：下方 0.12m
  magTapY: 0.010, // 上顶拍实：额外上移 0.010m 再回落
  boltPullZ: 0.026, // 上膛：沿局部 +Z 后拉 0.026m
  magBeatY: 0.006, // closedBolt：弹匣底部拍击两次，每次 0.006m 振幅
  magBeatHz: 2, // closedBolt：拍击次数
};

const clamp01 = (v) => { const x = Math.max(0, Math.min(1, v)); return x < 1e-12 ? 0 : (x > 1 - 1e-12 ? 1 : x); };
const ss = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

/** 静止/归位姿态（也是中断后的目标） */
export function restReloadPose() {
  return {
    gunRot: { x: 0, y: 0, z: 0 },
    gunOffset: { x: 0, y: 0, z: 0 },
    magOffset: { x: 0, y: 0, z: 0 },
    leftHandWeight: 0,
  };
}

/**
 * 换弹姿态纯函数。
 * @param {object|null} weapon 武器定义（只需 `closedBolt` 布尔，可缺省）
 * @param {number|null} p 归一化进度 0~1；null/NaN（中断）→ 归位姿态
 * @returns {{gunRot:{x:number,y:number,z:number},gunOffset:{x:number,y:number,z:number},magOffset:{x:number,y:number,z:number},leftHandWeight:number}}
 */
export function reloadPoseAt(weapon, p) {
  if (p == null || !Number.isFinite(Number(p))) return restReloadPose();
  const t = clamp01(Number(p));
  const closedBolt = !!(weapon && weapon.closedBolt);

  // --- 枪身旋转：0→0.15 升到峰值，0.40~0.62 保持，0.62→1.0 平滑回正 ---
  const tiltOn = ss(0, 0.15, t) * (1 - ss(0.62, 1.0, t));
  const gunRot = { x: RELOAD_KEY.tiltX * tiltOn, y: 0, z: RELOAD_KEY.tiltZ * tiltOn };

  // --- 上膛后拉位移（仅非闭膛枪：栓动/泵动需要手动拉机柄）---
  let gunPullZ = 0;
  if (!closedBolt) {
    if (t > 0.40 && t <= 0.51) {
      // 第一段半正弦：0 → 0.026（后拉到底）
      gunPullZ = RELOAD_KEY.boltPullZ * Math.sin((Math.PI / 2) * ((t - 0.40) / 0.11));
    } else if (t > 0.51 && t <= 0.62) {
      // 第二段半正弦：0.026 → 0（回弹）
      gunPullZ = RELOAD_KEY.boltPullZ * Math.cos((Math.PI / 2) * ((t - 0.51) / 0.11));
    }
  }
  const gunOffset = { x: 0, y: 0, z: gunPullZ };

  // --- 弹匣位移 ---
  let magY = 0;
  let magZ = 0;
  if (t <= 0.15) {
    // 卸弹匣：0 → -0.10m（下移）
    magY = mix(0, RELOAD_KEY.magDownY, ss(0, 0.15, t));
    magZ = mix(0, RELOAD_KEY.magFrontZ, ss(0, 0.15, t));
  } else if (t <= 0.18) {
    // 旧弹匣脱手 → 新弹匣在 -0.12m 就位
    magY = mix(RELOAD_KEY.magDownY, RELOAD_KEY.magInsertY, (t - 0.15) / 0.03);
    magZ = mix(RELOAD_KEY.magFrontZ, 0, (t - 0.15) / 0.03);
  } else if (t <= 0.33) {
    // 插新弹匣：-0.12 → 0
    magY = mix(RELOAD_KEY.magInsertY, 0, ss(0.18, 0.33, t));
  } else if (t <= 0.365) {
    // 上顶拍实：0 → +0.010 再回落
    magY = mix(0, RELOAD_KEY.magTapY, ss(0.33, 0.365, t));
  } else if (t <= 0.40) {
    magY = mix(RELOAD_KEY.magTapY, 0, ss(0.365, 0.40, t));
  } else {
    magY = 0;
  }
  // closedBolt：0.40~0.62 弹匣底部拍击两次（每次 0.006m 振幅，向下为负）
  if (closedBolt && t > 0.40 && t < 0.62) {
    const u = (t - 0.40) / 0.22;
    magY += -RELOAD_KEY.magBeatY * Math.abs(Math.sin(Math.PI * RELOAD_KEY.magBeatHz * u));
  }
  const magOffset = { x: 0, y: magY, z: magZ };

  // --- 左手跟弹匣权重 ---
  let w = 0;
  if (t <= 0.10) w = t / 0.10; // 0→1 伸手抓弹匣
  else if (t <= 0.40) w = 1; // 保持 1：手随弹匣走
  else if (t <= 0.62) w = 1 - (t - 0.40) / 0.22; // 1→0 松手回护木
  // else 0

  // +0 归一化：消除 -0，保证 p=0/1 的归位姿态与 restReloadPose 逐位一致（deepEqual）
  return {
    gunRot: { x: gunRot.x + 0, y: gunRot.y + 0, z: gunRot.z + 0 },
    gunOffset: { x: gunOffset.x + 0, y: gunOffset.y + 0, z: gunOffset.z + 0 },
    magOffset: { x: magOffset.x + 0, y: magOffset.y + 0, z: magOffset.z + 0 },
    leftHandWeight: clamp01(w) + 0,
  };
}

/**
 * 进度从 prev 走到 next 跨过了哪些事件阈值（边沿触发，每个名字最多一次）。
 * prev >= next（重开 / 回退）时不触发任何事件。
 * @param {number} prev 上一帧进度
 * @param {number} next 当前进度
 * @returns {string[]} 本次跨越的事件名（按阈值升序）
 */
export function reloadEventsBetween(prev, next) {
  const a = Number(prev);
  const b = Number(next);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return [];
  const out = [];
  for (const ev of RELOAD_EVENT_THRESHOLDS) {
    if (a < ev.at && b >= ev.at) out.push(ev.name);
  }
  return out;
}
