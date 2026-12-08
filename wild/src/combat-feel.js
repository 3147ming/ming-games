/**
 * combat-feel.js —— 打击感增强层（纯渲染，零玩法耦合）
 *
 * 设计约束（必须遵守，否则会打穿 95 项守护测试）：
 *   1. 本模块**只吃 core 的只读增量**（hits / kills / enemies / player），
 *      绝不反写任何 core 字段、不消耗任何 rng、不改任何数值口径。
 *   2. 所有状态都在本模块自己的实例里，core / sim / 驾驶员完全看不见。
 *   3. 命中位置拿不到精确坐标时，就近取 core.enemies 里在 hitT 窗口内的敌人；
 *      拿不到就退化到玩家周围，绝不抛错。
 *   4. reducedMotion 下整体降级为「静态、无扩散」的最小反馈（可读性优先）。
 *
 * 对外只暴露三个方法：note(core) / step(dt) / draw(ctx, core, cam)。
 */

const TAU = Math.PI * 2;
const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;

/** 命中冲击环：命中瞬间在敌人处炸开的一圈亮弧，ease-out 扩散 + 淡出。 */
class ImpactRing {
  constructor(x, y, r, color, life, kind) {
    this.x = x; this.y = y;
    this.r0 = r; this.r1 = r + (kind === 'kill' ? 34 : 20);
    this.color = color;
    this.t = 0; this.life = life;
    this.kind = kind;               // 'hit' | 'kill' | 'crit'
  }
}

export class CombatFeel {
  constructor({ reduced = false } = {}) {
    this.reduced = !!reduced;
    this.rings = [];
    /** 命中计数快照：由外部喂入上一帧的值，本模块自己算增量。 */
    this._hits = null;
    this._kills = null;
    /** 连杀充能：0..1，随命中上升、随时间衰减，用于「手感升温」的屏幕边缘光。 */
    this.charge = 0;
    /** 顿帧视觉：>0 时给一个短暂的画面放大 + 高对比，营造"打实了"的一拍。 */
    this.hitStop = 0;
    this._hitStopMax = 0.075;
    /** 屏幕红边（受伤）之外的「击杀暖光」，与 core 的红闪分开，避免互相盖掉。 */
    this.warm = 0;
  }

  /** 每帧喂入 core（只读）。返回本帧是否发生了命中/击杀，供渲染层决定是否重绘。 */
  note(core) {
    if (!core) return false;
    const hits = core.hits | 0;
    const kills = core.kills | 0;
    const first = this._hits === null;
    const dh = first ? 0 : Math.max(0, hits - this._hits);
    const dk = first ? 0 : Math.max(0, kills - this._kills);
    this._hits = hits;
    this._kills = kills;
    if (dh <= 0 && dk <= 0) return false;

    // 命中环：从正在闪白的敌人里取位置（hitT 刚被 flashHit 置起），越近越好。
    // 一个命中就炸一个环；同帧多次命中只取最多个位数，避免满屏环叠成白雾。
    const n = Math.min(6, dh);
    const flashes = [];
    if (Array.isArray(core.enemies)) {
      for (const e of core.enemies) {
        if (e && e.hitT > 0 && !e.dead) flashes.push(e);
      }
      // 大的（Boss / 精英）优先，读起来"这一下更重"
      flashes.sort((a, b) => (b.r || 0) - (a.r || 0));
    }
    const cap = this.reduced ? ARENA_CAP.reduced : ARENA_CAP.full;
    for (let i = 0; i < n; i++) {
      const e = flashes[i % Math.max(1, flashes.length)] || null;
      const px = e ? e.x : (core.player ? core.player.x : 0);
      const py = e ? e.y : (core.player ? core.player.y : 0);
      const big = e && ((e.r || 0) >= 20 || e.elite || e.boss);
      this.rings.push(new ImpactRing(
        px, py,
        e ? (e.r || 8) : 8,
        big ? '#ffd76a' : '#fff6e2',
        this.reduced ? 0.10 : (big ? 0.26 : 0.18),
        big ? 'crit' : 'hit',
      ));
    }
    // 击杀环：金色、更大、更慢，给"割掉了"一个明确的句号。
    if (dk > 0) {
      const kn = Math.min(4, dk);
      for (let i = 0; i < kn; i++) {
        // 死亡动画队列里有精确坐标（core.deaths 是渲染层可读的纯视觉队列）
        const d = core.deaths && core.deaths.length ? core.deaths[core.deaths.length - 1 - i] : null;
        const px = d ? d.x : (core.player ? core.player.x : 0);
        const py = d ? d.y : (core.player ? core.player.y : 0);
        this.rings.push(new ImpactRing(px, py, d ? (d.r || 8) : 8, '#f0c064', this.reduced ? 0.12 : 0.30, 'kill'));
      }
      this.warm = Math.min(1, this.warm + 0.35 * dk);
    }
    // 充能：命中升温，读者能感到"手顺了"；击杀加得更多。
    this.charge = Math.min(1, this.charge + 0.045 * dh + 0.09 * dk);
    // 顿帧：只有明显的一下（大怪/击杀）才给，普通命中不每次都顿，否则整局发黏。
    if (!this.reduced && (dk > 0 || this.rings.some((r) => r.kind === 'crit'))) {
      this.hitStop = this._hitStopMax;
    }
    // 队列硬上限：极端同屏（200 只一起死）也不能让绘制失控。
    if (this.rings.length > cap) this.rings.splice(0, this.rings.length - cap);
    return true;
  }

  /** 表现层时间推进（走墙上时间，与倍速无关）。 */
  step(dt) {
    for (const r of this.rings) r.t += dt;
    this.rings = this.rings.filter((r) => r.t < r.life);
    this.charge = Math.max(0, this.charge - dt * 0.55);
    this.hitStop = Math.max(0, this.hitStop - dt);
    this.warm = Math.max(0, this.warm - dt * 2.2);
  }

  /** 顿帧强度 0..1：渲染层拿去做短暂放大/高对比，不改世界时钟。 */
  get hitStopK() { return this.hitStop > 0 ? this.hitStop / this._hitStopMax : 0; }

  /**
   * 画冲击环（世界层，调用点已在相机 translate 之后）。
   * 屏幕层的充能光 / 暖光由 drawScreen() 单独画，避免混进世界坐标。
   */
  draw(ctx) {
    if (!this.rings.length) return;
    ctx.save();
    ctx.lineCap = 'round';
    for (const r of this.rings) {
      const p = Math.min(1, r.t / r.life);
      const e = 1 - (1 - p) * (1 - p);          // ease-out：起步快、收尾慢
      const rad = r.r0 + (r.r1 - r.r0) * e;
      const a = (1 - p) * (r.kind === 'kill' ? 0.72 : 0.55);
      // 两层：宽而淡的外晕 + 细而亮的锋线。两层共用半径，只多一次 stroke。
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = a * 0.28;
      ctx.lineWidth = r.kind === 'crit' ? 7 : 5;
      ctx.beginPath(); ctx.arc(r.x, r.y, rad, 0, TAU); ctx.stroke();
      ctx.globalAlpha = a;
      ctx.lineWidth = r.kind === 'crit' ? 2.2 : 1.5;
      ctx.beginPath(); ctx.arc(r.x, r.y, rad, 0, TAU); ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * 画屏幕层反馈：连杀充能的四角暖光 + 击杀的一层薄金闪。
   * 必须传视口宽高（屏幕层不参与相机）。
   */
  drawScreen(ctx, w, h) {
    if (this.reduced || (this.charge <= 0.01 && this.warm <= 0.01)) return;
    const k = Math.min(1, this.charge * 0.7 + this.warm * 0.6);
    if (k <= 0.01) return;
    ctx.save();
    // 四角向内的暖色渐晕：越"手顺"越亮，但压得很淡，不盖住 HUD 数字。
    // ★ 卡顿修复：渐变对象缓存复用，不再每帧 createRadialGradient；强度用 globalAlpha
    //   调（原本靠改颜色 stop 的字符串，每帧都要重新解析一次颜色）。仅在尺寸变化时重建。
    if (!this._sg || this._sgW !== w || this._sgH !== h) {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.34, w / 2, h / 2, Math.max(w, h) * 0.66);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(214,171,88,0.14)');
      this._sg = g; this._sgW = w; this._sgH = h;
    }
    ctx.globalAlpha = clamp01(k);
    ctx.fillStyle = this._sg;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
}

const ARENA_CAP = { full: 64, reduced: 12 };
