/**
 * U1 统一提醒门面（TONE-BASELINE 3.7 三级提醒 · L1 瞬时层）。
 *
 * 纯逻辑模块：零 DOM / 零 THREE / 零 window，时钟可注入，便于单测与探针复算。
 * 渲染由表现层（ui.js）通过 sink 注册；`world.toast` / `ui.toast` 保留原签名，
 * 内部一律转发到这里的 `notify()`，不再各写一套去重 / 上限 / 合并计时。
 *
 * 规则：
 *   · 同一 key 在合并窗口（默认 1100ms，与 lootui TOAST_MS 同语义）内只保留 1 条；
 *   · 同屏最多 maxVisible（2）条，超出时替换最旧的一条，不排队堆积；
 *   · type 原样透传（info | warn | ok），可附带稀有度 / 物品卡字段供渲染层使用；
 *   · low 档只降频：合并窗口翻倍，不缩短存活、不吞掉新信息。
 */

export const NOTIFY = {
  mergeMs: 1100,     // 同 key 合并窗口（ms）
  maxVisible: 2,     // 同屏最多条数（超出替换最旧）
  ttlMs: 1400,       // L1 瞬时提醒默认存活上限（≤1.4s，见 TONE-BASELINE 3.7）
  maxTtlMs: 2400,    // 显式 ms 的硬上限：H 级情境提示 ≤2.4s（L1 不传 ms 仍走 ttlMs）
  lowMergeMul: 2,    // low 档合并窗口倍率（只降频）
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * 创建一个通知队列实例（纯逻辑）。
 * @param {object} [opts] { mergeMs, maxVisible, ttlMs, low, now, sink }
 * @returns {object} 队列实例
 */
export function createNotifyBus(opts = {}) {
  let baseMergeMs = Number(opts.mergeMs) > 0 ? Number(opts.mergeMs) : NOTIFY.mergeMs;
  let maxVisible = Number.isInteger(opts.maxVisible) && opts.maxVisible > 0
    ? opts.maxVisible : NOTIFY.maxVisible;
  let baseTtlMs = Number(opts.ttlMs) > 0 ? Number(opts.ttlMs) : NOTIFY.ttlMs;
  let low = !!opts.low;
  let now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  let sink = opts.sink && typeof opts.sink === 'object' ? opts.sink : null;
  let seq = 0;
  const entries = [];
  const lastByKey = new Map();
  const counters = { total: 0, merged: 0, replaced: 0, expired: 0 };

  const mergeWindowMs = () => (low ? baseMergeMs * NOTIFY.lowMergeMul : baseMergeMs);
  const ttlMs = () => baseTtlMs;
  const safeCall = (fn, ...args) => {
    if (typeof fn !== 'function') return;
    try { fn(...args); } catch { /* 渲染层异常不得打断通知队列 */ }
  };

  /** 从可见队列移除一条并通知 sink。 */
  function dropAt(idx, reason) {
    if (idx < 0 || idx >= entries.length) return false;
    const [entry] = entries.splice(idx, 1);
    safeCall(sink && sink.remove, entry, reason);
    return true;
  }

  /** 同 key 已在屏上条目被新条目取代时，先撤掉旧节点（避免同 key 双条）。 */
  function dropByKey(key, reason) {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].key === key) dropAt(i, reason);
    }
  }

  function pruneLast(t) {
    // 防止 map 无限膨胀：合并窗口外且早于 ttl 的记录可以安全忘记
    const keep = Math.max(mergeWindowMs(), ttlMs()) * 4;
    for (const [k, rec] of lastByKey) {
      if (t - rec.at > keep) lastByKey.delete(k);
    }
  }

  return {
    /**
     * 发送一条提醒。
     * @param {string} message 文案
     * @param {object} [o] { type='info', key, ms, rarity, item }
     * @returns {?object} 被接受 / 被合并到的条目
     */
    notify(message, o = {}) {
      const msg = String(message == null ? '' : message);
      if (!msg) return null;
      const type = o.type || 'info';
      const key = o.key != null ? String(o.key) : `msg:${type}:${msg}`;
      const t = now();
      pruneLast(t);
      // 同 key 合并：窗口内命中已接受记录 → 不新建条目、不刷新计时（沿用 lootui 语义）。
      const prev = lastByKey.get(key);
      if (prev && t - prev.at < mergeWindowMs()) {
        counters.merged += 1;
        if (prev.entry) prev.entry.merged = (prev.entry.merged || 0) + 1;
        return prev.entry;
      }
      // 同 key 旧条仍在屏上（越过合并窗口但尚未过期）：先替换，保证 1 key 1 条。
      dropByKey(key, 'superseded');
      // 同屏上限：超出时替换最旧，不排队。
      while (entries.length >= maxVisible) {
        counters.replaced += 1;
        dropAt(0, 'replaced');
      }
      // 默认走 L1 上限 1400ms；显式 ms 允许到 H 级上限 2400ms（供首次情境提示使用）。
      const ms = Number(o.ms) > 0 ? Math.min(Number(o.ms), NOTIFY.maxTtlMs) : ttlMs();
      const entry = {
        id: ++seq,
        msg,
        type,
        key,
        at: t,
        ttl: ms,
        merged: 0,
        rarity: o.rarity || null,
        item: o.item || null,
      };
      entries.push(entry);
      lastByKey.set(key, { at: t, entry });
      counters.total += 1;
      safeCall(sink && sink.mount, entry);
      return entry;
    },

    /** 主动移除一条（渲染计时器到点 / 外部 dismiss）。 */
    dismiss(id, reason = 'dismiss') {
      const idx = entries.findIndex((e) => e.id === id);
      if (idx < 0) return false;
      return dropAt(idx, reason);
    },

    /** 清空当前可见条目（L2 出现时先清 L1 避免叠字）；同时忘掉合并记录，清后同 key 可重新入队。 */
    clear(reason = 'clear') {
      const n = entries.length;
      for (let i = entries.length - 1; i >= 0; i -= 1) dropAt(i, reason);
      lastByKey.clear();
      return n;
    },

    /** 推进时钟：移除超过 ttl 的条目（测试 / 无定时器环境用）。 */
    expire(t = now()) {
      let n = 0;
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        if (t - entries[i].at >= entries[i].ttl) {
          counters.expired += 1;
          if (dropAt(i, 'timeout')) n += 1;
        }
      }
      return n;
    },

    /** 当前可见条目（按加入顺序，返回浅拷贝）。 */
    visible() {
      return entries.map((e) => ({ ...e }));
    },

    /** 统计快照（探针 / 单测用）。 */
    stats() {
      return {
        visible: entries.length,
        total: counters.total,
        merged: counters.merged,
        replaced: counters.replaced,
        expired: counters.expired,
        mergeWindowMs: mergeWindowMs(),
        ttlMs: ttlMs(),
        low,
      };
    },

    setSink(next) { sink = next && typeof next === 'object' ? next : null; },
    configure(next = {}) {
      if (next.now && typeof next.now === 'function') now = next.now;
      if (Number(next.mergeMs) > 0) baseMergeMs = Number(next.mergeMs);
      if (Number.isInteger(next.maxVisible) && next.maxVisible > 0) maxVisible = next.maxVisible;
      if (Number(next.ttlMs) > 0) baseTtlMs = Number(next.ttlMs);
      if (next.low != null) low = !!next.low;
    },
    reset(next = {}) {
      entries.length = 0;
      lastByKey.clear();
      seq = 0;
      counters.total = 0; counters.merged = 0; counters.replaced = 0; counters.expired = 0;
      baseMergeMs = Number(opts.mergeMs) > 0 ? Number(opts.mergeMs) : NOTIFY.mergeMs;
      maxVisible = Number.isInteger(opts.maxVisible) && opts.maxVisible > 0
        ? opts.maxVisible : NOTIFY.maxVisible;
      baseTtlMs = Number(opts.ttlMs) > 0 ? Number(opts.ttlMs) : NOTIFY.ttlMs;
      low = !!opts.low;
      now = typeof opts.now === 'function' ? opts.now : () => Date.now();
      if (next.sink !== undefined) sink = next.sink && typeof next.sink === 'object' ? next.sink : null;
      if (Object.keys(next).length) this.configure(next);
    },
    _setLowForTest(v) { low = !!v; },
    _setNowForTest(fn) { if (typeof fn === 'function') now = fn; },
  };
}

/* ---------------- 全局门面（world.toast / ui.toast 兼容转发到这里） ---------------- */

const defaultBus = createNotifyBus();

/** 统一提醒入口。 */
export function notify(message, opts) {
  return defaultBus.notify(message, opts);
}

export function dismissNotify(id, reason) {
  return defaultBus.dismiss(id, reason);
}

export function attachNotifySink(sink) {
  defaultBus.setSink(sink);
}

export function configureNotify(opts) {
  defaultBus.configure(opts);
}

export function resetNotify(opts = {}) {
  defaultBus.reset(opts);
}

export function clearNotify(reason) {
  return defaultBus.clear(reason);
}

export function notifyVisible() {
  return defaultBus.visible();
}

export function notifyStats() {
  return defaultBus.stats();
}

export { defaultBus as notifyBus };
export const clampNotifyMs = (ms) => clamp(Number(ms) || 0, 0, NOTIFY.ttlMs);
