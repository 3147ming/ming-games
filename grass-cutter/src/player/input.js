/**
 * 输入系统（模块 2）
 * ---------------------------------------------------------------------------
 * 只做三件事：**按住状态**、**按下沿（带输入缓冲）**、**鼠标增量**。
 * 为什么要把"按下沿 + 时间窗"做进输入层，而不是在控制器里各写一遍：
 *   · 跳跃/闪避必须容忍"早按了几十毫秒" —— 玩家在落地前 0.1s 按了空格，
 *     没有缓冲就是"没反应"，有了就是"丝滑"。这是动作游戏手感的基本盘。
 *   · 每个动作各写一遍时间窗，迟早在某个模块里漏掉一处，表现成"偶尔按键失灵"。
 *
 * 按键 → 动作 的映射集中在一张表里，模块 3/5 加攻击键时只改这张表，
 * 不要在业务代码里散落 `e.code === 'KeyN'`。
 */

export const ACTIONS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  dodge: ['ShiftLeft', 'ShiftRight'],
  // ── 战斗键位（2026-09-25 对齐燕云参考布局，主理人裁决）：
  //   轻攻击=鼠标左键（N 留作键盘备选）  重攻击/蓄力=R（C 留作备选）
  //   无双乱舞=TAB（原 R 让给重攻击）    武艺1=Q / 武艺2=E（数字键留作备选）
  //   防御=F（按住）                     卸势=鼠标右键（见 MOUSE_ACTIONS）
  lightAttack: ['KeyN'],
  heavyAttack: ['KeyR', 'KeyC'],
  musou: ['Tab'],
  // ── 模块 5 武艺：Q/E 释放两套技能（耗 20/35 斗气，见 config.ARTS）
  art1: ['KeyQ', 'Digit1', 'Numpad1'],
  art2: ['KeyE', 'Digit2', 'Numpad2'],
  // ── 防御/卸势：机制见 config.DEFENSE 与 combat/defense.js
  block: ['KeyF'],
  // 卸势原本只有鼠标右键（MOUSE_ACTIONS.parry=[2]），触屏没法触发。
  // 这里挂一个**虚拟码 'Parry'**：不绑定任何真实键盘键，只供触屏按钮的
  // data-code 使用 —— consumeActionPress('parry') 会同时读 ACTIONS 与鼠标，
  // 于是手机也能卸势，桌面键位与键位表完全不变。
  parry: ['Parry'],
};

/**
 * 鼠标键 → 动作（模块 3）。与键盘表**并列**而不是合并，因为键值是数字、键码是字符串，
 * 混在一张表里会让"到底是按键还是点鼠标"变得不可读。
 *   0 = 左键（轻攻击）  2 = 右键（卸势，2026-09-25 起；重攻击改到键盘 R）
 * ⚠ 鼠标攻击只在**指针已锁定**时生效：否则"点击画面锁指针"这一下会顺手砍一刀，
 *   而且右键还会弹出浏览器菜单，玩起来会很烦。
 */
export const MOUSE_ACTIONS = {
  lightAttack: [0],
  parry: [2],
};

/**
 * 这些键会触发浏览器默认行为（滚动 / 焦点移动 / 快捷键 / 后退），一律拦掉。
 * ★ 取 ACTIONS 全集而不是手抄几个：原来只列了 Space/方向键/Tab，
 *   结果 Q/E/R/F/N/C/数字键这些游戏键在某些浏览器里仍会触发浏览器动作，
 *   玩家描述为"玩着玩着浏览器自己动了"。
 * ★ 带 Ctrl/Meta/Alt 的组合键**不拦**：Ctrl+R 刷新、F12 开发者工具、Alt+Tab
 *   这些必须留给浏览器，否则出问题连调试都没法做。
 */
const SWALLOW = new Set([
  ...Object.values(ACTIONS).flat(),
  'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab',
  'Backspace', // 老版本浏览器仍是"后退"，拦掉不影响游戏
]);
/** 是否该吞掉这次按键的默认行为（系统组合键放行） */
const shouldSwallow = (e) => !e.ctrlKey && !e.metaKey && !e.altKey && SWALLOW.has(e.code);

export class InputState {
  constructor(target = typeof window !== 'undefined' ? window : null) {
    this.target = target;
    this.held = new Set();
    this.pressedAt = new Map(); // code → 按下时刻（秒）
    this.mouse = { dx: 0, dy: 0, buttons: new Set(), pressedAt: new Map() };
    this.pointerLocked = false;
    this.lookEvents = 0;
    this.bound = false;
    this.canvas = null;
    this._t = 0; // 由 update() 推进的内部时钟（秒），比每次读 performance.now() 稳定
    this.onKey = null; // 供调试面板/后续模块挂钩

    // ── 触屏（第 3 批 P0-1）：必须在构造里初始化，否则 axis() 会读到 undefined。
    this.touch = false;        // 当前是否走触屏（main 用它判断要不要开自动朝向）
    this.stick = null;         // { x, y } ∈ [-1,1]，y 向下为正；没接触屏时为 null
    this.touchBound = false;
    this.lastLookAt = -Infinity; // 最近一次"手指正在转视角"的时刻（秒），P0-2 用
    this._drag = null;             // 桌面未锁定时按住左键拖拽转视角的会话
    this._dragConsumedClick = false;
  }

  attach(canvas) {
    if (this.bound || !this.target) return this;
    this.canvas = canvas;
    const t = this.target;

    this._onKeyDown = (e) => {
      // 重复触发（长按）不该刷新"按下时刻"，否则按住空格会一直重新起跳
      if (!e.repeat) this.pressedAt.set(e.code, this._t);
      this.held.add(e.code);
      if (shouldSwallow(e)) e.preventDefault();
      this.onKey?.(e.code, true, e);
    };
    this._onKeyUp = (e) => {
      this.held.delete(e.code);
      // keyup 也要拦：部分默认行为（如按钮上的空格/回车）是在松手时才触发的。
      if (shouldSwallow(e)) e.preventDefault();
      this.onKey?.(e.code, false, e);
    };
    // 右键在游戏里是「卸势」，浏览器菜单会瞬间抢走焦点、手感全断。
    this._onContextMenu = (e) => e.preventDefault();
    this._onBlur = () => {
      // 失焦时把按键全松开：否则"切出去再回来还在往前走"会非常迷惑
      this.held.clear();
      this.mouse.buttons.clear();
    };
    this._onMouseMove = (e) => {
      if (!this.pointerLocked) return;
      this.lookEvents++;
      this.mouse.dx += e.movementX || 0;
      this.mouse.dy += e.movementY || 0;
    };
    this._onMouseDown = (e) => {
      // 未锁定指针时点一下只是"去锁指针"，不该被当成攻击
      if (!this.pointerLocked) return;
      this.mouse.buttons.add(e.button);
      this.mouse.pressedAt.set(e.button, this._t);
    };
    this._onMouseUp = (e) => this.mouse.buttons.delete(e.button);
    this._onLockChange = () => {
      this.pointerLocked = !!canvas && this.target.document?.pointerLockElement === canvas;
      this.target.document?.body?.classList.toggle('locked', this.pointerLocked);
    };

    // ── 第 4 批（2026-11-16 修复）：桌面端**没有指针锁定也要能转视角**。
    //    症状：点一下画面，浏览器拒绝/被 Esc 解除锁定后，鼠标彻底失效 ——
    //    玩家描述为"屏幕锁定了，鼠标怎么上下都不动"。
    //    处置：未锁定时按住左键拖动 = 转视角（与触屏那套同一链路，都走 mouse.dx/dy）。
    //    拖拽超过 10px 会吃掉紧随其后的 click，避免"想看上面"结果被反手锁了指针。
    this._onDragDown = (e) => {
      if (this.pointerLocked || e.pointerType === 'touch' || e.button !== 0) return;
      this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
    };
    this._onDragMove = (e) => {
      const d = this._drag;
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.x = e.clientX; d.y = e.clientY;
      d.moved += Math.abs(dx) + Math.abs(dy);
      this.mouse.dx += dx;
      this.mouse.dy += dy;
      this.lastLookAt = this._t;
    };
    this._onDragUp = (e) => {
      const d = this._drag;
      if (!d || e.pointerId !== d.id) return;
      this._dragConsumedClick = d.moved > 10;
      this._drag = null;
    };
    // capture 阶段抢先执行：拖动过就别把这一下 click 当成"请求锁定指针"
    this._onClickGuard = (e) => {
      if (!this._dragConsumedClick) return;
      this._dragConsumedClick = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    };

    t.addEventListener('keydown', this._onKeyDown);
    t.addEventListener('keyup', this._onKeyUp);
    t.addEventListener('contextmenu', this._onContextMenu);
    t.addEventListener('blur', this._onBlur);
    t.addEventListener('mousemove', this._onMouseMove);
    t.addEventListener('mousedown', this._onMouseDown);
    t.addEventListener('mouseup', this._onMouseUp);
    if (canvas) {
      canvas.addEventListener('pointerdown', this._onDragDown);
      canvas.addEventListener('pointermove', this._onDragMove);
      canvas.addEventListener('pointerup', this._onDragUp);
      canvas.addEventListener('pointercancel', this._onDragUp);
      canvas.addEventListener('click', this._onClickGuard, true);
    }
    t.document?.addEventListener('pointerlockchange', this._onLockChange);
    this.bound = true;
    return this;
  }

  /**
   * 触屏层接线（第 3 批 P0-1，新增）。刻意不新建输入类、不改已有事件：
   * 手指按下 = 往 held 里塞一个"键码"，于是按住防御/蓄力这些语义天然继承。
   * 三块：动作按钮（8 颗）→ held + pressedAt；左摇杆 → this.stick；空白拖拽 → mouse.dx/dy。
   */
  attachTouch(root) {
    if (this.touchBound || !root) return this;
    this.touchBound = true;
    this.touch = true;
    this.stick = { x: 0, y: 0 };

    // ── 1) 动作按钮：pointerdown/up → held + pressedAt（走已有的 0.12~0.2s 输入缓冲）
    for (const b of root.querySelectorAll('[data-code]')) {
      const code = b.dataset.code;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        // 捕获指针：手指在按钮上轻微滑动离开时不会触发 pointerleave，
        // 避免"按住防御/蓄力"被打断；释放只认 pointerup/pointercancel。
        try { b.setPointerCapture(e.pointerId); } catch (_) {}
        this.held.add(code);
        this.pressedAt.set(code, this._t);
        b.classList.add('on');
      });
      const up = () => { this.held.delete(code); b.classList.remove('on'); };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
    }

    // ── 2) 左摇杆：相对圆心归一化到 [-1,1]，直接写进 this.stick
    const el = root.querySelector('#t-stick');
    const knob = el.querySelector('.t-knob');
    const R = 52;
    let id = null, cx = 0, cy = 0;
    el.addEventListener('pointerdown', (e) => {
      id = e.pointerId;
      el.setPointerCapture(id);
      const r = el.getBoundingClientRect();
      cx = r.left + r.width / 2;
      cy = r.top + r.height / 2;
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - cx, dy = e.clientY - cy;
      const len = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, len / R);
      this.stick.x = (dx / len) * k;
      this.stick.y = (dy / len) * k;
      knob.style.transform = `translate(${(dx / len) * k * R}px, ${(dy / len) * k * R}px)`;
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      this.stick.x = 0;
      this.stick.y = 0;
      knob.style.transform = 'translate(0,0)';
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);

    // ── 3) 空白处拖拽 = 转视角。⚠ 不走 _onMouseMove（它要求 pointerLocked），
    //    直接累加 mouse.dx/dy，main 的 consumeMouseDelta → rig.addLook 链路原样复用。
    let lookId = null, lx = 0, ly = 0;
    const t = this.target;
    t.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      if (e.target.closest && e.target.closest('.t-b, .t-stick')) return;
      lookId = e.pointerId;
      lx = e.clientX;
      ly = e.clientY;
    });
    t.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookId) return;
      // 手指滑 100px → 增量 160 → yaw 变化 160×0.0022 ≈ 0.35rad ≈ 20°（与桌面手速接近）
      this.mouse.dx += (e.clientX - lx) * 1.6;
      this.mouse.dy += (e.clientY - ly) * 1.6;
      this.lastLookAt = this._t;
      lx = e.clientX;
      ly = e.clientY;
    });
    t.addEventListener('pointerup', (e) => { if (e.pointerId === lookId) lookId = null; });
    t.addEventListener('pointercancel', (e) => { if (e.pointerId === lookId) lookId = null; });
    return this;
  }

  /** 每帧先调它，推进内部时钟 */
  update(dt) {
    this._t += Number.isFinite(dt) && dt > 0 ? dt : 0;
    return this;
  }

  requestPointerLock() {
    // 无头环境 / iframe 里指针锁定必然失败，且**返回 Promise**，不 catch 就是未捕获拒绝
    try {
      const p = this.canvas?.requestPointerLock?.({ unadjustedMovement: false });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* 环境不支持就算了，不该让游戏崩掉 */
    }
  }

  isDown(code) {
    return this.held.has(code);
  }

  isActionDown(action) {
    const codes = ACTIONS[action];
    if (codes && codes.some((c) => this.held.has(c))) return true;
    const btns = MOUSE_ACTIONS[action];
    return !!btns && btns.some((b) => this.mouse.buttons.has(b));
  }

  /**
   * 轴：按下为正方向，未按为 0；同时按相反键时抵消。
   * 第 3 批 P0-1：再叠加触屏摇杆的模拟量（stick 为 null 时与旧实现逐字等价）。
   */
  axis(negAction, posAction) {
    const digital = Number(this.isActionDown(posAction)) - Number(this.isActionDown(negAction));
    const s = this.stick;
    if (!s) return digital;
    const analog =
      posAction === 'forward' ? -s.y :
      posAction === 'back' ? s.y :
      posAction === 'right' ? s.x :
      posAction === 'left' ? -s.x : 0;
    return Math.max(-1, Math.min(1, digital + analog));
  }

  /** 非破坏性地查"窗口内是否有按下沿"（不清除）。用于资源不足时检测按键但不吞缓冲。 */
  hasActionPress(action, windowSec = 0.12) {
    const codes = ACTIONS[action] || [];
    const btns = MOUSE_ACTIONS[action] || [];
    for (const c of codes) {
      const at = this.pressedAt.get(c);
      if (at !== undefined && this._t - at <= windowSec) return true;
    }
    for (const b of btns) {
      const at = this.mouse.pressedAt.get(b);
      if (at !== undefined && this._t - at <= windowSec) return true;
    }
    return false;
  }

  /**
   * 消费一次"按下沿"。windowSec 内按下过就算数（输入缓冲），消费后清掉，
   * 所以同一次按下不会触发两次。
   */
  consumeActionPress(action, windowSec = 0.12) {
    const codes = ACTIONS[action] || [];
    const btns = MOUSE_ACTIONS[action] || [];
    let best = -Infinity;
    let hit = false;
    for (const c of codes) {
      const at = this.pressedAt.get(c);
      if (at === undefined) continue;
      if (this._t - at <= windowSec && at > best) {
        best = at;
        hit = true;
      }
    }
    for (const b of btns) {
      const at = this.mouse.pressedAt.get(b);
      if (at === undefined) continue;
      if (this._t - at <= windowSec && at > best) {
        best = at;
        hit = true;
      }
    }
    if (!hit) return false;
    // 一次按下只算一次：键盘与鼠标两路都要清掉
    for (const c of codes) this.pressedAt.delete(c);
    for (const b of btns) this.mouse.pressedAt.delete(b);
    return true;
  }

  consumeMouseDelta() {
    const d = { dx: this.mouse.dx, dy: this.mouse.dy };
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    return d;
  }

  detach() {
    if (!this.bound || !this.target) return;
    const t = this.target;
    t.removeEventListener('keydown', this._onKeyDown);
    t.removeEventListener('keyup', this._onKeyUp);
    t.removeEventListener('contextmenu', this._onContextMenu);
    t.removeEventListener('blur', this._onBlur);
    t.removeEventListener('mousemove', this._onMouseMove);
    t.removeEventListener('mousedown', this._onMouseDown);
    t.removeEventListener('mouseup', this._onMouseUp);
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this._onDragDown);
      this.canvas.removeEventListener('pointermove', this._onDragMove);
      this.canvas.removeEventListener('pointerup', this._onDragUp);
      this.canvas.removeEventListener('pointercancel', this._onDragUp);
      this.canvas.removeEventListener('click', this._onClickGuard, true);
    }
    t.document?.removeEventListener('pointerlockchange', this._onLockChange);
    this.bound = false;
  }
}
