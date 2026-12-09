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
 * ★ 2026-12 强化：用户反馈「打击还是没有效果」。根因不是没接线，而是三个参数
 *   都压在肉眼阈值以下——冲击环 life 0.18s / 锋线 1.5px / alpha 0.55，暖光只有
 *   0.14 alpha，且 hitStopK **从未被渲染层使用**。本版把反馈提到「一眼看得见」：
 *   环更大更亮更久、加 lighter 发光、普攻也顿半拍、屏幕加一层短促暖白闪；
 *   渲染层再用 hitStopK 做整场 5% 的顶一下（见 arena.js 世界层 transform）。
 *
 * 对外只暴露三个方法：note(core) / step(dt) / draw(ctx)。
 */

const TAU = Math.PI * 2;
const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;

/** 命中冲击环：命中瞬间在敌人处炸开的一圈亮弧，ease-out 扩散 + 淡出。 */
class ImpactRing {
  constructor(x, y, r, color, life, kind) {
    this.x = x; this.y = y;
    // ★ 关键回归：r0 必须初始化。旧版只写了 r1，draw() 里 `r.r0` 是 undefined，
    //   arc 半径算成 NaN，Canvas 静默不画 —— 这就是用户反复说「没有特效」的根因。
    this.r0 = r;
    // ★ 扩散半径加大：击杀 +46、暴击 +34、普通命中 +26（原为 +34/+20/+20）。
    //   整场缩放 zoom≈0.62 会把世界像素压到屏幕的 62%，半径不放大就又变成"看不见"。
    this.r1 = r + (kind === 'kill' ? 46 : kind === 'crit' ? 34 : 26);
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
    this._hitStopMax = 0.085;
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
    // ★ 2026-12-09 用户："杀小怪不要有震动反馈，一震一震烦死了"。
    //   抖动源是渲染层用 hitStopK 做整场 ctx.scale(punch) —— 每次命中都顶 5%，
    //   割草时连续触发就成了持续抖动。现在只有大目标才给顿帧；
    //   小怪保留冲击环与暖光（那是"特效"），但绝不触发整场缩放与暖白闪。
    let bigHit = false;
    for (const e of flashes) {
      if ((e.r || 0) >= 20 || e.elite || e.boss) { bigHit = true; break; }
    }
    const cap = this.reduced ? ARENA_CAP.reduced : ARENA_CAP.full;
    for (let i = 0; i < n; i++) {
      const e = flashes[i % Math.max(1, flashes.length)] || null;
      const px = e ? e.x : (core.player ? core.player.x : 0);
      const py = e ? e.y : (core.player ? core.player.y : 0);
      const big = e && ((e.r || 0) >= 20 || e.elite || e.boss);
      // ★ 寿命翻倍级提升：0.18→0.34（普攻）、0.26→0.42（暴击）、0.30→0.52（击杀）。
      //   0.18s 在 60fps 下只有 11 帧，且 ease-out 让大半寿命都只剩细线，等于没画。
      this.rings.push(new ImpactRing(
        px, py,
        e ? (e.r || 8) : 8,
        big ? '#ffd76a' : '#fff6e2',
        this.reduced ? 0.12 : (big ? 0.42 : 0.34),
        big ? 'crit' : 'hit',
      ));
    }
    // 击杀环：金色、更大、更慢，给"割掉了"一个明确的句号。
    if (dk > 0) {
      const kn = Math.min(4, dk);
      for (let i = 0; i < kn; i++) {
        // 死亡动画队列里有精确坐标（core.deaths 是渲染层可读的纯视觉队列）
        const d = core.deaths && core.deaths.length ? core.deaths[core.deaths.length - 1 - i] : null;
        if (d && ((d.r || 0) >= 20 || d.elite)) bigHit = true;   // 精英/Boss 的死才配"震一下"
        const px = d ? d.x : (core.player ? core.player.x : 0);
        const py = d ? d.y : (core.player ? core.player.y : 0);
        this.rings.push(new ImpactRing(px, py, d ? (d.r || 8) : 8, '#ffcf6a', this.reduced ? 0.14 : 0.52, 'kill'));
      }
      this.warm = Math.min(1, this.warm + 0.55 * dk);
    }
    // 充能：命中升温，读者能感到"手顺了"；击杀加得更多。
    this.charge = Math.min(1, this.charge + 0.055 * dh + 0.11 * dk);
    // ★ 顿帧只给大目标：小怪命中/击杀不再触发整场缩放（用户："一震一震烦死了"）。
    //   大目标（精英 / Boss / r≥20）仍保留完整 85ms 顿帧 + 暖白闪，
    //   小怪靠冲击环与充能暖光给反馈——看得见，但不抖。
    if (!this.reduced && bigHit) {
      if (this._hitStopMax > this.hitStop) this.hitStop = this._hitStopMax;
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
    // ★ lighter 叠加发光：深色地面上普通 source-over 的细线几乎看不见，
    //   叠加模式让环和其下的地面/敌人一起提亮，才是"打出一圈光"的观感。
    ctx.globalCompositeOperation = 'lighter';
    for (const r of this.rings) {
      const p = Math.min(1, r.t / r.life);
      const e = 1 - (1 - p) * (1 - p);          // ease-out：起步快、收尾慢
      const rad = r.r0 + (r.r1 - r.r0) * e;
      const base = r.kind === 'kill' ? 1 : r.kind === 'crit' ? 0.95 : 0.85;
      const a = (1 - p) * base;
      // 两层：宽而淡的外晕 + 细而亮的锋线。锋线 1.5→2.4px、外晕 5→7px。
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = a * 0.32;
      ctx.lineWidth = r.kind === 'kill' ? 11 : r.kind === 'crit' ? 9 : 7;
      ctx.beginPath(); ctx.arc(r.x, r.y, rad, 0, TAU); ctx.stroke();
      ctx.globalAlpha = a;
      ctx.lineWidth = r.kind === 'kill' ? 3.2 : r.kind === 'crit' ? 3 : 2.4;
      ctx.beginPath(); ctx.arc(r.x, r.y, rad, 0, TAU); ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * 画屏幕层反馈：连杀充能的四角暖光 + 击杀的一层薄金闪 + 顿帧暖白闪。
   * 必须传视口宽高（屏幕层不参与相机）。
   */
  drawScreen(ctx, w, h) {
    if (this.reduced) return;
    // ★ 顿帧也要能单独触发白闪，所以不能因为 charge/warm 都是 0 就提前 return。
    if (this.charge <= 0.01 && this.warm <= 0.01 && this.hitStop <= 0) return;
    const k = Math.min(1, this.charge * 0.85 + this.warm * 0.85);
    ctx.save();
    if (k > 0.01) {
      // 四角向内的暖色渐晕：越"手顺"越亮，但压得很淡，不盖住 HUD 数字。
      // ★ 卡顿修复：渐变对象缓存复用，不再每帧 createRadialGradient；强度用 globalAlpha
      //   调（原本靠改颜色 stop 的字符串，每帧都要重新解析一次颜色）。仅在尺寸变化时重建。
      if (!this._sg || this._sgW !== w || this._sgH !== h) {
        const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.34, w / 2, h / 2, Math.max(w, h) * 0.66);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(214,171,88,0.24)');   // 0.14 → 0.24
        this._sg = g; this._sgW = w; this._sgH = h;
      }
      ctx.globalAlpha = clamp01(k);
      ctx.fillStyle = this._sg;
      ctx.fillRect(0, 0, w, h);
    }
    // ★ 顿帧暖白闪：击杀/暴击那一拍叠一层很淡的暖白（峰值 10%），短促但一眼可见。
    //   hitStopK 在 85ms 内从 1 衰减到 0，所以闪一下就走，不会糊住画面。
    if (this.hitStop > 0) {
      ctx.globalAlpha = clamp01(this.hitStopK * 0.10);
      ctx.fillStyle = '#fff4dc';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }
}

const ARENA_CAP = { full: 64, reduced: 12 };
