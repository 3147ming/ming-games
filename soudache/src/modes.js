/**
 * C2-01 行动模式层（纯逻辑 · 零 DOM · 零 THREE · 零随机流消耗）
 *
 * 三种模式：
 * - raid   常规撤离：与旧行为逐位一致；
 * - escort 护送行动：复用 ally.js 的友方实例，目标血量来自 config MODES.escort.targetHp
 *          （该值直接指向 ALLY.hp），倒地后限时内可由玩家靠近救起，超时阵亡；
 * - blitz  限时突袭：由地图几何决定占点（排序取点、零随机），站在点内按定步长累计，
 *          受伤或离开归零；每占 1 点通过 extract.openExtractEarly 开放 1 处撤离口。
 *
 * 本模块不碰渲染 / DOM / 战局随机流，也不保存第二份血量；HUD 的目标血量读世界里的友军实例。
 */

import { MODES, DEFAULT_MODE, ALLY } from './config.js';
import { OBJECTIVE_KIND, OBJECTIVE_TIER } from './objectives.js';
import { openExtractEarly } from './extract.js';

/** 浮点累计判定容差：定步长累加 12s / 90s 时不因浮点尾差漏判。 */
const ACC_EPS = 1e-6;

/** 配置合法性检查：缺字段 / 非正数 / 目标血量脱离 ALLY 真源都抛错。 */
function validateMode(id) {
  const def = MODES && Object.prototype.hasOwnProperty.call(MODES, id) ? MODES[id] : null;
  if (!def || typeof def !== 'object') throw new Error(`行动模式配置缺失：${id}`);
  const positive = (v) => Number.isFinite(Number(v)) && Number(v) > 0;
  if (!positive(def.bonusScore)) throw new Error(`行动模式 ${id}.bonusScore 配置非法`);
  if (id === 'escort') {
    if (!positive(def.targetHp) || Number(def.targetHp) !== ALLY.hp) {
      throw new Error(`行动模式 ${id}.targetHp 必须指向 ALLY.hp 真源`);
    }
    if (!positive(def.reviveGiveUpS)) throw new Error(`行动模式 ${id}.reviveGiveUpS 配置非法`);
  } else if (id === 'blitz') {
    if (!positive(def.windowS)) throw new Error(`行动模式 ${id}.windowS 配置非法`);
    if (!Number.isInteger(Number(def.points)) || Number(def.points) <= 0) {
      throw new Error(`行动模式 ${id}.points 配置非法`);
    }
    if (!positive(def.pointChannelS)) throw new Error(`行动模式 ${id}.pointChannelS 配置非法`);
    if (!positive(def.pointRadius)) throw new Error(`行动模式 ${id}.pointRadius 配置非法`);
  }
  return def;
}

/**
 * 解析模式 id：未知 id 回退 DEFAULT_MODE（'raid'）；配置非法抛错。
 * @param {string} id 模式 id
 * @returns {string} 合法模式 id
 */
export function resolveMode(id) {
  const key = typeof id === 'string' && Object.prototype.hasOwnProperty.call(MODES, id)
    ? id
    : DEFAULT_MODE;
  validateMode(key);
  return key;
}

/** 按 (y, x) 排序热点：完全由地图几何决定，同图必然同序。 */
function sortedHotspots(map) {
  const list = map && Array.isArray(map.hotspots) ? map.hotspots : [];
  return list
    .filter((h) => h && Number.isFinite(h.x) && Number.isFinite(h.y))
    .slice()
    .sort((a, b) => (a.y - b.y) || (a.x - b.x));
}

/** 终端兜底点：只在热点不足时按同规则补齐。 */
function sortedTerminals(map) {
  const list = map && Array.isArray(map.terminals) ? map.terminals : [];
  return list
    .filter((t) => t && Number.isFinite(t.x) && Number.isFinite(t.y))
    .slice()
    .sort((a, b) => (a.y - b.y) || (a.x - b.x));
}

/** 护送起点：出生点几何；没有出生点时回落到排序后的首个热点。 */
function pickEscortStart(map) {
  const sp = map && map.playerSpawn;
  if (sp && Number.isFinite(sp.x) && Number.isFinite(sp.y)) return { x: sp.x, y: sp.y };
  const hs = sortedHotspots(map);
  if (hs.length) return { x: hs[0].x, y: hs[0].y };
  return { x: 0, y: 0 };
}

/**
 * 限时突袭占点：按几何排序取点，禁止随机。
 * @param {object} map 地图
 * @param {number} count 需要点数（来自 config）
 * @returns {Array<{id:string,name:string,x:number,y:number,r:number,done:boolean,progress:number}>}
 */
function pickPoints(map, count) {
  const out = [];
  const seen = new Set();
  const radiusCfg = MODES.blitz.pointRadius;
  const push = (x, y, r, name) => {
    if (out.length >= count) return;
    const key = `${x}|${y}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      id: `mode-point-${out.length + 1}`,
      name: name || `突袭点 ${out.length + 1}`,
      x,
      y,
      r: Number.isFinite(Number(r)) && Number(r) > 0 ? Number(r) : radiusCfg,
      done: false,
      progress: 0,
    });
  };
  for (const h of sortedHotspots(map)) push(h.x, h.y, h.radius, h.name || `热点 ${out.length + 1}`);
  for (const t of sortedTerminals(map)) push(t.x, t.y, radiusCfg, t.name || '数据终端');
  if (out.length < count && map && map.playerSpawn) {
    push(map.playerSpawn.x, map.playerSpawn.y, radiusCfg, '出生区');
  }
  return out;
}

/**
 * 撤离口开放顺序：未开放的（openAt > 0）排在前，按 openAt 升序（再到坐标）稳定排序；
 * 开局就开放的常规点（openAt <= 0）排最后 —— 这样「每占 1 点开放 1 个」确实会
 * 逐个打开新的出口，占满 3 点时全部出口都已开放。
 */
function sortedExtractOrder(map) {
  const exs = map && Array.isArray(map.extracts) ? map.extracts : [];
  const openAtOf = (ex) => Number(ex && ex.openAt) || 0;
  return exs.map((ex, idx) => ({ idx, ex }))
    .sort((a, b) => {
      const al = openAtOf(a.ex) <= 0 ? 1 : 0;
      const bl = openAtOf(b.ex) <= 0 ? 1 : 0;
      if (al !== bl) return al - bl;
      const oa = openAtOf(a.ex);
      const ob = openAtOf(b.ex);
      if (oa !== ob) return oa - ob;
      const ay = Number(a.ex && a.ex.y) || 0;
      const by = Number(b.ex && b.ex.y) || 0;
      if (ay !== by) return ay - by;
      const ax = Number(a.ex && a.ex.x) || 0;
      const bx = Number(b.ex && b.ex.x) || 0;
      if (ax !== bx) return ax - bx;
      return a.idx - b.idx;
    })
    .map((v) => v.idx);
}

/**
 * 由模式 id 与地图几何创建确定性状态。
 * @param {string} id 模式 id
 * @param {object} map 地图
 * @returns {object} 模式状态
 */
export function createModeState(id, map) {
  const mode = resolveMode(id);
  if (mode === 'escort') {
    return {
      mode,
      time: 0,
      escort: {
        start: pickEscortStart(map),
        downed: false,
        downedT: 0,
        lost: false,
      },
    };
  }
  if (mode === 'blitz') {
    const points = pickPoints(map, MODES.blitz.points);
    return {
      mode,
      time: 0,
      points,
      pointsTotal: points.length,
      captured: 0,
      windowExpired: false,
      extractOrder: sortedExtractOrder(map),
      openedExtracts: 0,
    };
  }
  return { mode: 'raid', time: 0 };
}

/** 定步长推进护送状态。 */
function updateEscort(state, step, ctx) {
  const e = state.escort || (state.escort = {
    start: { x: 0, y: 0 }, downed: false, downedT: 0, lost: false,
  });
  const dead = Boolean(ctx && ctx.escortDead);
  if (dead) {
    if (e.lost) return { ok: false, changed: false, reason: 'escortLost' };
    e.downed = true;
    e.downedT = (Number(e.downedT) || 0) + step;
    if (e.downedT >= MODES.escort.reviveGiveUpS - ACC_EPS) {
      e.downedT = MODES.escort.reviveGiveUpS;
      e.lost = true;
      return { ok: false, changed: true, reason: 'escortLost' };
    }
    return { ok: true, changed: true, reason: 'escortDowned' };
  }
  if (e.lost) return { ok: false, changed: false, reason: 'escortLost' };
  if (e.downed || (Number(e.downedT) || 0) > 0) {
    e.downed = false;
    e.downedT = 0;
    return { ok: true, changed: true, reason: 'escortRevived' };
  }
  return { ok: true, changed: false, reason: 'idle' };
}

/** 占点成功后按顺序开放下一处撤离口（走 extract.js 闸门）。 */
function openNextExtract(state, ctx, time) {
  const exs = ctx && Array.isArray(ctx.extracts) ? ctx.extracts : null;
  const order = state.extractOrder || [];
  const at = Number(state.openedExtracts) || 0;
  if (!exs || at >= order.length) return false;
  const ex = exs[order[at]];
  if (!ex) return false;
  const r = openExtractEarly(ex, time);
  if (!r || !r.ok) return false;
  state.openedExtracts = at + 1;
  return true;
}

/** 定步长推进限时突袭状态。 */
function updateBlitz(state, step, ctx, t) {
  const pts = Array.isArray(state.points) ? state.points : [];
  const win = Number(MODES.blitz.windowS);
  const channel = Number(MODES.blitz.pointChannelS);
  const beforeCaptured = Number(state.captured) || 0;
  let changed = false;
  let capturedNow = false;
  let expiredNow = false;

  if (!state.windowExpired && t >= win) {
    state.windowExpired = true;
    changed = true;
    expiredNow = true;
  }

  // 计算这一步有多少秒落在抢点窗口内：大步长跨过 300s 也不多算。
  const startT = t - step;
  const activeSpan = Math.max(0, Math.min(t, win) - Math.max(startT, 0));
  const hurt = Boolean(ctx && ctx.hurt);
  const px = Number(ctx && ctx.x);
  const py = Number(ctx && ctx.y);
  const hasPos = Number.isFinite(px) && Number.isFinite(py);

  let active = -1;
  if (!hurt && hasPos && activeSpan > 0) {
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i];
      if (p.done) continue;
      if (Math.hypot(px - p.x, py - p.y) <= p.r) { active = i; break; }
    }
  }

  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    if (p.done) continue;
    if (i !== active) {
      if (p.progress) { p.progress = 0; changed = true; }
      continue;
    }
    const before = Number(p.progress) || 0;
    const next = Math.min(channel, before + activeSpan);
    if (next !== before) {
      p.progress = next;
      changed = true;
    }
    if (next >= channel - ACC_EPS) {
      p.done = true;
      p.progress = channel;
      state.captured = pts.filter((q) => q.done).length;
      capturedNow = state.captured > beforeCaptured;
      changed = true;
      openNextExtract(state, ctx, t);
    }
  }

  if (capturedNow) return { ok: true, changed: true, reason: 'pointCaptured' };
  if (expiredNow) {
    const ok = (Number(state.captured) || 0) >= pts.length;
    return { ok, changed: true, reason: 'windowClosed' };
  }
  if (changed) {
    const complete = pts.length > 0 && (Number(state.captured) || 0) >= pts.length;
    const ok = !state.windowExpired || complete;
    return { ok, changed: true, reason: 'pointProgress' };
  }
  const complete = pts.length > 0 && (Number(state.captured) || 0) >= pts.length;
  return { ok: !state.windowExpired || complete, changed: false, reason: 'idle' };
}

/**
 * 定步长推进模式状态。
 * ctx: { time, x, y, hurt, extracts, escortDead }
 * 返回 { ok, changed, reason }；ok=false 表示模式目标已失败（仍允许玩家正常撤离）。
 * @param {object} state 模式状态
 * @param {number} dt 帧间隔秒
 * @param {object} [ctx] 上下文
 * @returns {{ok:boolean, changed:boolean, reason:string}}
 */
export function updateMode(state, dt, ctx = {}) {
  if (!state || !state.mode) return { ok: false, changed: false, reason: 'invalid' };
  const step = Number(dt);
  if (!Number.isFinite(step) || step <= 0) {
    return { ok: true, changed: false, reason: 'idle' };
  }
  const prevTime = Number(state.time) || 0;
  const hasTime = ctx && ctx.time != null && Number.isFinite(Number(ctx.time));
  const t = hasTime ? Number(ctx.time) : prevTime + step;
  state.time = t;
  if (state.mode === 'escort') return updateEscort(state, step, ctx);
  if (state.mode === 'blitz') return updateBlitz(state, step, ctx, t);
  return { ok: true, changed: false, reason: 'raid' };
}

/**
 * 模式主目标（1 条），复用 objectives.js 的 kind/tier 结构与结算管线。
 * 分数记 0：模式奖励由 MODES.*.bonusScore 作为结算评分倍率结算，不在这里再造一份奖励口径。
 * @param {object} state 模式状态
 * @returns {Array<object>} 1 条目标（raid 返回空数组）
 */
export function modeObjectives(state) {
  const mode = state && state.mode;
  if (mode === 'escort') {
    return [{
      id: 'mode-escort',
      tier: OBJECTIVE_TIER.HIGH,
      kind: OBJECTIVE_KIND.ESCORT,
      target: 1,
      name: '护送目标撤离',
      desc: '保护护送目标直至撤离成功（目标阵亡则失败）',
      score: 0,
    }];
  }
  if (mode === 'blitz') {
    const total = Number(state.pointsTotal) || MODES.blitz.points;
    return [{
      id: 'mode-blitz',
      tier: OBJECTIVE_TIER.HIGH,
      kind: OBJECTIVE_KIND.CAPTURE,
      target: total,
      name: '占满突袭点',
      desc: '抢点窗口内站定占满全部突袭点（每点按读条时长累计）',
      score: 0,
    }];
  }
  return [];
}

/** 模式是否达成（参与评分加成判定）。 */
export function modeSucceeded(state, success) {
  if (!state) return false;
  if (state.mode === 'escort') {
    return Boolean(success) && !(state.escort && state.escort.lost);
  }
  if (state.mode === 'blitz') {
    const total = Number(state.pointsTotal) || MODES.blitz.points;
    return Boolean(success) && (Number(state.captured) || 0) >= total;
  }
  if (state.mode === 'raid') return Boolean(success);
  return false;
}

/** 模式评分倍率：失败或未达成时为 1（只取消加成，不额外惩罚）。 */
export function modeBonus(state, success) {
  if (!state || state.mode === 'raid') return 1;
  if (!modeSucceeded(state, success)) return 1;
  const def = MODES[state.mode];
  const mul = def ? Number(def.bonusScore) : 1;
  return Number.isFinite(mul) && mul > 0 ? mul : 1;
}

/**
 * 结算行文案（纯字符串）。
 * @param {object} state 模式状态
 * @param {boolean} [success] 本局是否撤离成功（缺省 true）
 * @returns {string} 结算行文案
 */
export function modeSummary(state, success) {
  const mode = state && state.mode;
  if (mode === 'escort') {
    if (state.escort && state.escort.lost) return '目标阵亡';
    const ok = success === undefined ? true : Boolean(success);
    return ok ? '护送成功' : '未撤离';
  }
  if (mode === 'blitz') {
    const total = Number(state.pointsTotal) || MODES.blitz.points;
    return `占点 ${Number(state.captured) || 0}/${total}`;
  }
  return '常规撤离';
}
