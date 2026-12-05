/**
 * A-03 · 成就分享图（只读）
 *
 * 数据源只有 achievements.list() / achievements.count()：既有的夜班便利店内部成就。
 * 本模块不碰 state、不写 localStorage、不改任何成就判定，只在 Canvas 上画一张可截图/下载的卡片。
 */

const CARD = { w: 900, h: 1200 };
const GROUPS = { store: '🏪 经营', arcade: '🎮 街机' };

/** 把成就 API 的快照压成一张卡片需要的数据；纯函数，方便单测。 */
export function achievementShareData(api = {}, now = new Date()) {
  const list = typeof api.list === 'function' ? (api.list() || []) : [];
  const counted = typeof api.count === 'function' ? (api.count() || {}) : {};
  const done = list.filter((a) => a && a.done);
  const data = {
    title: '夜班便利店 · 成就',
    done: Math.max(0, Number(counted.done ?? done.length) || 0),
    total: Math.max(0, Number(counted.total ?? list.length) || 0),
    unlocked: done.slice(0, 8).map((a) => ({
      name: String(a.name ?? '未命名成就'),
      emoji: String(a.emoji ?? '🏆'),
      group: GROUPS[a.group] ?? GROUPS.store,
      tokens: Math.max(0, Number(a.tokens) || 0),
    })),
    generatedAt: '',
  };
  const y = Number(now.getFullYear());
  if (Number.isFinite(y)) {
    const p = (n) => String(n).padStart(2, '0');
    data.generatedAt = `${y}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}`;
  }
  return data;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * 把数据画到 canvas。调用方负责把 canvas 放进 DOM；这里只绘制，不产生任何副作用。
 * @returns {HTMLCanvasElement} 同一个 canvas，便于链式使用
 */
export function drawAchievementShare(canvas, data) {
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) throw new Error('Canvas 2D 不可用');

  canvas.width = CARD.w;
  canvas.height = CARD.h;
  const { w, h } = CARD;
  const d = data || {};

  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#111826');
  bg.addColorStop(0.55, '#1B2340');
  bg.addColorStop(1, '#2A2147');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(232,169,78,.28)';
  ctx.lineWidth = 3;
  roundRect(ctx, 26, 26, w - 52, h - 52, 24);
  ctx.stroke();

  ctx.fillStyle = '#E8A94E';
  ctx.font = '700 34px system-ui, "Segoe UI", sans-serif';
  ctx.fillText(String(d.title ?? '夜班便利店 · 成就'), 62, 102);
  ctx.fillStyle = '#E6E2D6';
  ctx.font = '800 96px system-ui, "Segoe UI", sans-serif';
  ctx.fillText(`${d.done ?? 0}/${d.total ?? 0}`, 62, 210);
  ctx.fillStyle = '#A9B0C2';
  ctx.font = '500 24px system-ui, "Segoe UI", sans-serif';
  ctx.fillText('本地成就 · 只读快照 · 不影响存档', 62, 250);

  const rows = Array.isArray(d.unlocked) ? d.unlocked : [];
  if (!rows.length) {
    ctx.fillStyle = 'rgba(233,232,220,.08)';
    roundRect(ctx, 62, 300, w - 124, 420, 20);
    ctx.fill();
    ctx.fillStyle = '#E6E2D6';
    ctx.font = '600 34px system-ui, "Segoe UI", sans-serif';
    ctx.fillText('还没有已解锁成就', 92, 470);
    ctx.fillStyle = '#A9B0C2';
    ctx.font = '400 23px system-ui, "Segoe UI", sans-serif';
    ctx.fillText('先去夜班里赚到第一桶金吧', 92, 520);
  } else {
    rows.forEach((a, i) => {
      const y = 300 + i * 96;
      ctx.fillStyle = i % 2 ? 'rgba(233,232,220,.055)' : 'rgba(233,232,220,.09)';
      roundRect(ctx, 62, y, w - 124, 82, 16);
      ctx.fill();
      ctx.fillStyle = '#E6E2D6';
      ctx.font = '700 36px system-ui, "Segoe UI", sans-serif';
      ctx.fillText(String(a.emoji ?? '🏆'), 84, y + 55);
      ctx.font = '700 28px system-ui, "Segoe UI", sans-serif';
      ctx.fillText(String(a.name ?? '未命名成就').slice(0, 16), 142, y + 38);
      ctx.fillStyle = '#A9B0C2';
      ctx.font = '400 21px system-ui, "Segoe UI", sans-serif';
      ctx.fillText(`${String(a.group ?? GROUPS.store)} · +${Number(a.tokens) || 0} 代币`, 142, y + 68);
    });
  }

  ctx.fillStyle = 'rgba(232,169,78,.85)';
  ctx.font = '700 23px system-ui, "Segoe UI", sans-serif';
  ctx.fillText('🏆 夜班便利店 · ming-games.pages.dev', 62, h - 108);
  ctx.fillStyle = '#8E97AB';
  ctx.font = '400 20px system-ui, "Segoe UI", sans-serif';
  ctx.fillText(String(d.generatedAt ?? ''), 62, h - 72);
  return canvas;
}

export default { achievementShareData, drawAchievementShare };
