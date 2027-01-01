/**
 * 输入：第一人称视角的指针锁定（Pointer Lock）与键位映射。
 *
 * 职责边界：本模块只把"原始输入"收敛成主循环需要的 input 状态
 * （yaw / pitch / ads / 移动键），不做任何游戏业务判定。
 * 开火、暂停、交互、换弹等业务动作仍由 main.js 统一处理。
 *
 * 坐标约定：yaw 为绕 Y 轴的水平朝向（弧度，与逻辑 2D 角一致），
 * pitch 为俯仰（弧度，正为上）。鼠标位移在锁定状态下累加到 yaw/pitch。
 */

import { VIEW3D } from './config.js';

/** Q3-feel 自动重锁：重试间隔与最长窗口（覆盖浏览器 ESC 退出指针锁后的约 1.25s 冷却期） */
export const AUTO_RELOCK_INTERVAL_MS = 150;
export const AUTO_RELOCK_WINDOW_MS = 2500;

/**
 * Q3-feel 受门控的自动重锁控制器（纯逻辑，可注入定时器单测）。
 * - schedule()：幂等；立即尝试一次 requestLock，此后每 intervalMs 重试一次，最长 windowMs；
 * - 每次重试前检查 isWanted()（是否仍该锁定）与 isLocked()：一旦不再需要或已锁定立即停止；
 * - 窗口耗尽后停止并置 gaveUp=true（保留原有 lock-hint 轻提示，不刷 toast、不抛 unhandled rejection）。
 * @param {object} opts 依赖注入
 * @returns {{schedule:Function, stop:Function, state:Function, readonly running:boolean}}
 */
export function createAutoRelock({
  requestLock,
  isWanted,
  isLocked,
  intervalMs = AUTO_RELOCK_INTERVAL_MS,
  windowMs = AUTO_RELOCK_WINDOW_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  now = () => Date.now(),
}) {
  let timer = null;
  let startedAt = 0;
  const state = { attempts: 0, running: false, gaveUp: false, startedAt: 0, lastAttemptAt: 0 };
  const lockedNow = () => !!(isLocked && isLocked());
  const safeRequest = () => {
    state.attempts += 1;
    state.lastAttemptAt = now();
    try {
      const r = requestLock();
      // requestLock 内部已吞掉 reject；这里再挂一层防御，注入桩返回 rejected promise 也不产生 unhandled rejection
      if (r && typeof r.then === 'function') r.then(() => {}, () => {});
    } catch { /* 忽略：重试由定时器兜底 */ }
  };
  const stop = () => {
    if (timer != null) { clearTimer(timer); timer = null; }
    state.running = false;
  };
  // 自排程单次定时器（等价于固定间隔轮询，但 stop() 后绝无残留回调）
  const tick = () => {
    timer = null;
    if (lockedNow() || !isWanted()) { stop(); return; }
    if (now() - startedAt >= windowMs) { stop(); state.gaveUp = true; return; }
    safeRequest();
    if (lockedNow()) { stop(); return; }
    if (state.running) timer = setTimer(tick, intervalMs);
  };
  return {
    schedule() {
      if (timer != null) return false; // 幂等：已有重试定时器
      if (lockedNow() || !isWanted()) return false;
      state.gaveUp = false;
      state.attempts = 0;
      startedAt = now();
      state.startedAt = startedAt;
      state.running = true;
      safeRequest(); // 立即尝试一次（利用按键自带的 transient user activation）
      if (lockedNow()) { stop(); return true; }
      timer = setTimer(tick, intervalMs);
      return true;
    },
    stop,
    state: () => ({ ...state }),
    get running() { return timer != null; },
  };
}

/**
 * 创建一份空的输入状态。
 * @returns {object} input 状态对象
 */
export function createInput() {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    sprint: false,
    crouch: false,
    // 卧倒：布尔**状态**（Z 切换 / 触屏「卧倒」键切换），不是边沿事件。
    // 蹲伏沿用它同一套语义：Ctrl 按住 / C 切换都写进 crouch，player 只读结果。
    prone: false,
    // 跳跃/翻越：边沿事件，由 player 在 update 里消费掉（长按空格不连跳）。
    // Q2-real：jumpPressed = 空格普通跳跃/跳拉；vaultPressed = V 键翻越掩体（与跳跃解耦）。
    jumpPressed: false,
    vaultPressed: false,
    lean: 0, // 探头方向：-1 左 / 0 不探 / +1 右（P19；键位 Alt+A / Alt+D）
    fire: false,
    firePressed: false,
    ads: false, // 瞄准（右键）
    yaw: 0, // 水平朝向（弧度）
    pitch: 0, // 俯仰（弧度，正为上）
    aim: { x: 0, y: 0 }, // 兼容旧逻辑的瞄准点（无指针锁定时回退用）
    locked: false, // 指针锁定是否激活
    invertMouseX: false, // 鼠标水平轴反转（由存档设置注入）
    invertY: false, // 视角 Y 轴反转（触屏/鼠标通用，由存档设置注入；默认 false = 自然：手指/鼠标上滑→视角上）
    sensitivityMul: 1, // 鼠标灵敏度倍率（由存档设置注入，1=默认）
  };
}

/**
 * 挂载 FPS 视角输入监听。
 * @param {HTMLCanvasElement} canvas 游戏画布（指针锁定目标）
 * @param {object} input createInput() 返回的状态对象
 * @returns {object} 控制器 { requestLock, exitLock }
 */
export function setupMouseLook(canvas, input, opts = {}) {
  // 触屏模式下，点击屏幕会合成 mousedown/mouseup：若 mouseup 仍清 fire，
  // 会把"按住虚拟开火键连射"打断成单发。触屏模式的开火只由触摸事件驱动。
  const isTouchMode = !!(opts && opts.touchMode);
  const clampPitch = () => {
    const lim = VIEW3D.pitchLimit;
    if (input.pitch > lim) input.pitch = lim;
    else if (input.pitch < -lim) input.pitch = -lim;
  };

  // 右键 = 瞄准（ADS），点击切换开镜/关镜（非按住）。仅在指针已锁定时生效，
  // 避免未锁定时的误触（例如进场首帧）。preventDefault 阻止右键长按触发浏览器前进/后退等系统手势。
  // Q3-feel：opts.isAdsBlocked() 为真（背包 / 搜刮 / 暂停 / 引导卡 / 任意右键菜单或确认框打开）时禁止偷切 ADS。
  canvas.addEventListener('mousedown', (ev) => {
    if (ev.button === 2 && input.locked && !(opts.isAdsBlocked && opts.isAdsBlocked())) {
      input.ads = !input.ads;
      ev.preventDefault?.();
    }
  });
  window.addEventListener('mouseup', (ev) => {
    if (isTouchMode) return;
    if (ev.button === 0) input.fire = false;
    // 右键 mouseup 不再清 ads：ADS 为点击切换，松手应保持当前状态
  });

  // 指针锁定状态变化
  document.addEventListener('pointerlockchange', () => {
    input.locked = document.pointerLockElement === canvas;
    // Q3-feel：锁定成功即通知上层停止自动重锁重试（不抢后续用户操作）
    if (input.locked && opts.onPointerLock) opts.onPointerLock(true);
  });

  // 锁定状态下累加视角（视角灵敏度在 VIEW3D.sensitivity）
  // invertMouseX=true 时水平方向取反，满足"鼠标 X 轴反转"的需求
  document.addEventListener('mousemove', (ev) => {
    if (!input.locked) return;
    const s = VIEW3D.sensitivity * (input.sensitivityMul || 1);
    const xSign = input.invertMouseX ? 1 : -1;
    input.yaw -= (ev.movementX || 0) * s * xSign;
    // invertY：默认 false = 自然（鼠标上滑→视角上）。开启后上下反转。
    const ySign = input.invertY ? -1 : 1;
    input.pitch -= (ev.movementY || 0) * s * ySign;
    clampPitch();
  });

  // 锁定请求的可观测计数（探针/调试读口；不吞状态，也不改变原有静默降级）
  const lockStats = { attempts: 0, ok: 0, rejected: 0, unsupported: 0, lastError: '', lastAt: 0 };

  return {
    /**
     * 请求指针锁定（须在用户手势内调用）。
     * Q3-feel：改为返回 Promise<boolean> 并记录 lockStats（attempts/ok/rejected/lastError），
     * 无头/移动端不支持时安全降级为 false；reject 全部在内部接住，绝不产生 unhandled rejection。
     */
    requestLock() {
      lockStats.attempts += 1;
      lockStats.lastAt = Date.now();
      if (!canvas.requestPointerLock) {
        lockStats.unsupported += 1;
        return Promise.resolve(false);
      }
      try {
        const p = canvas.requestPointerLock();
        if (p && typeof p.then === 'function') {
          return p.then(() => {
            lockStats.ok += 1;
            lockStats.lastError = '';
            return true;
          }, (err) => {
            lockStats.rejected += 1;
            lockStats.lastError = String((err && (err.name || err.message)) || err || 'rejected');
            return false;
          });
        }
        // 旧浏览器同步无返回值：以 pointerlockchange 为准，这里按已提交请求计
        lockStats.ok += 1;
        lockStats.lastError = '';
        return Promise.resolve(true);
      } catch (err) {
        lockStats.rejected += 1;
        lockStats.lastError = String((err && (err.name || err.message)) || err || 'threw');
        return Promise.resolve(false);
      }
    },
    /** 退出指针锁定 */
    exitLock() {
      if (document.exitPointerLock) {
        try {
          document.exitPointerLock();
        } catch {
          /* 忽略 */
        }
      }
    },
    /** 只读计数（探针用） */
    lockStats,
  };
}
