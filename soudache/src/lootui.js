/**
 * 双栏搜刮界面（P18）——纯 DOM 控制器，不依赖 three / 画布。
 *
 * 设计铁律：
 * 1. UI 不写任何游戏规则。所有操作都只调 lootable.transferItem(ctx, uid, action)，
 *    占位预览只调 previewPlacement —— 与数据层共用同一套 canPlace，杜绝"预览合法、放下失败"。
 * 2. 所有失败都有可读提示（REASON_TEXT），相同原因短时间内合并，不刷屏。
 * 3. 任何不确定状态（拖拽中关闭 / 切换容器 / 失败放置）都回滚，物品不丢不复制。
 * 4. 价值提示只读，绝不写交易/出售数据。
 *
 * 快捷键：F 交互（由 main 接线）· 双击 快速拾取 · Ctrl+左键 快速转移 ·
 * Alt+左键 快速装备 · R 旋转 · Shift+左键 拆分 · Delete 丢弃 · T 自动整理 · Esc 关闭 ·
 * G 全部拾取。文本输入框聚焦时全部禁用（防误触）。
 *
 * ★ 纯键盘可用（不给鼠标玩家的专属界面）：
 *   方向键 在当前栏内按"方向 + 距离"挑下一件（不是格子步进，大件不会被跳过）、
 *   Tab / Shift+Tab 换栏、Enter 快速拾取/入库、F 装备、Shift+Enter 拆分、Delete 丢弃。
 *   焦点物会被滚进视野，所以整页不用碰鼠标也能搜完一个容器。
 */

import {
  itemW, itemH, itemValue, itemWeight, valuePerCell, displayUnits,
  usedCells, totalValue, REASON_TEXT,
} from './inventory.js';
import {
  transferItem, previewPlacement, findEquipSlot, entityContainers,
  entityValue, gearValue, gearWeight, REASON_TEXT as LOOT_REASON_TEXT,
  findItemInEntity, findGearItem, slotAccepts,
} from './lootable.js';
import { RARITY } from './config.js';
import { itemIconEl } from './icon-bitmap.js';
import { iconEl } from './ui-kit.js';
// 四区装备面板：搜刮右栏与战斗背包共用同一份「上身装备」视图
import { renderFourPane } from './loot-equip-panel.js';
// 方向键挑物：几何规则单独放纯逻辑层，单测锁死"大件不会被跳过"
import { pickByDirection } from './lootnav.js';

const HIGH_VALUE = 6000; // 高价值边框阈值（单件总值）
const TOAST_MS = 1100; // 相同失败原因合并窗口

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function money(n) { return `¥${Math.round(n).toLocaleString('en-US')}`; }

/**
 * 创建双栏搜刮 UI。
 * @param {HTMLElement} host 挂载容器（ui-root 下的一个新节点）
 * @param {object} hooks { toast(msg,type), sound(kind), onChange(), onDiscard(uid,item), onClose(), onEquip(slotType,item) }
 * @returns {object} 控制器
 */
export function createLootUI(host, hooks = {}) {
  const root = el('div', 'lg-overlay hidden');
  root.dataset.role = 'loot-grid';
  root.innerHTML = `
    <div class="lg-frame">
      <header class="lg-head">
        <div class="lg-head-l"><span class="lg-kicker">SALVAGE / 搜刮</span><h2 data-role="lg-title">物资</h2></div>
        <div class="lg-head-r">
          <div class="lg-stat"><span class="k">来源估值</span><span class="v" data-role="lg-src-value">¥0</span></div>
          <div class="lg-stat"><span class="k">携带估值</span><span class="v accent" data-role="lg-dst-value">¥0</span></div>
          <button class="lg-x" data-action="lg-close" aria-label="关闭">×</button>
        </div>
      </header>
      <div class="lg-body">
        <section class="lg-col" data-side="src">
          <div class="lg-col-head">
            <span class="lg-col-title" data-role="lg-src-name">来源</span>
            <div class="lg-tabs" data-role="lg-src-tabs"></div>
          </div>
          <div class="lg-slots" data-role="lg-src-slots"></div>
          <div class="lg-grid-scroll"><div class="lg-grid" data-role="lg-src-grid" data-cid=""></div></div>
          <div class="lg-col-foot"><span data-role="lg-src-foot"></span></div>
        </section>
        <section class="lg-col" data-side="dst">
          <div class="lg-col-head">
            <span class="lg-col-title">我的装备与背包</span>
            <div class="lg-tabs" data-role="lg-dst-tabs"></div>
          </div>
          <div class="lg-slots hidden" data-role="lg-dst-slots"></div>
          <div class="lg-eq-host" data-role="lg-eq-host"></div>
          <div class="lg-grid-scroll"><div class="lg-grid" data-role="lg-dst-grid" data-cid=""></div></div>
          <div class="lg-col-foot lg-foot-actions">
            <span data-role="lg-dst-foot"></span>
            <div class="lg-btns">
              <button class="lg-btn" data-action="lg-sort" title="T">整理</button>
              <button class="lg-btn primary" data-action="lg-takeall" title="G">全部拾取</button>
            </div>
          </div>
        </section>
      </div>
      <footer class="lg-hint">
        <span><kbd>↑↓←→</kbd> 选择 · <kbd>Enter</kbd> 拾取 · <kbd>Tab</kbd> 换栏 · <kbd>双击</kbd> 快拾 · <kbd>Esc</kbd> 关闭</span>
        <span><kbd>F</kbd> 装备 · <kbd>V</kbd> 换更优 · <kbd>右键</kbd> 装备菜单 · <kbd>G</kbd> 全拾 · <kbd>R</kbd> 旋转 · <kbd>T</kbd> 整理 · <kbd>Del</kbd> 丢弃 · <kbd>Ctrl</kbd> 快转</span>
      </footer>
    </div>
    <div class="lg-tip hidden" data-role="lg-tip"></div>
    <div class="lg-ghost hidden" data-role="lg-ghost"></div>
    <div class="lg-dialog hidden" data-role="lg-dialog"></div>
  `;
  host.appendChild(root);

  const q = (role) => root.querySelector(`[data-role="${role}"]`);
  const gridOf = (side) => q(side === 'src' ? 'lg-src-grid' : 'lg-dst-grid');

  let ctx = null; // { entity, gear }
  let open = false;
  let srcCid = null;
  let dstCid = null;
  let selected = null; // uid
  let focusSide = 'src'; // 键盘焦点所在栏（Tab 切换）
  let kbFocus = false; // 焦点是否来自键盘（决定是否自动滚进视野）
  let drag = null; // { uid, rotated, grabX, grabY, w, h, active }
  let suppressClick = false; // 拖拽结束后浏览器补发的 click 必须吞掉
  let lastFail = { reason: '', t: 0 };
  let dialogKind = null;
  let clickTimer = 0; // 单击智能替换延后执行，给双击快速拾取留出判定窗口
  let lastPointer = null; // 拖拽中最后已知指针位置：按 R 旋转后立刻重绘落点预览

  const isTextInput = () => {
    const a = document.activeElement;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
  };

  function toast(msg, type = 'info', extra) { if (hooks.toast) hooks.toast(msg, type, extra); }
  function sound(kind) { if (hooks.sound) hooks.sound(kind); }
  function changed() { if (hooks.onChange) hooks.onChange(); }

  function fail(result, fallback) {
    const reason = (result && result.reason) || fallback || 'UNKNOWN';
    const now = Date.now();
    if (reason === lastFail.reason && now - lastFail.t < TOAST_MS) return false;
    lastFail = { reason, t: now };
    // 具体原因优先（未找到 / 位置被占 / 空间不足 / 已满）；确实查不到的才保留兜底，且兜底也标 warn。
    const text = REASON_TEXT[reason] || LOOT_REASON_TEXT[reason] || '操作失败';
    toast(text, 'warn', { key: `loot-fail:${reason}` });
    sound('error');
    return true;
  }

  /** 统一操作入口：UI 只在这里调数据层（sort / takeAll 不需要 uid） */
  function act(uid, action, opts = {}) {
    if (!ctx || (!uid && action.kind !== 'sort' && action.kind !== 'takeAll')) {
      return { ok: false, reason: 'UNKNOWN' };
    }
    // 真换装：只有装备动作需要把战斗数值同步交给 main（它才持有 world）。
    // onApplied 失败时 equipIntoSlot 会整体回滚，UI 不会呈现"换了却没生效"。
    const runAction = action.kind === 'equip'
      ? { ...action, hooks: { onApplied: (sid, item) => (hooks.onEquip ? hooks.onEquip(sid, item) : { ok: true }) } }
      : action.kind === 'unequip'
        ? { ...action, hooks: { onRemoved: (sid) => (hooks.onUnequip ? hooks.onUnequip(sid) : { ok: true }) } }
        : action;
    const picked = action.kind === 'quickPickup' && ctx ? findItemByUid(uid) : null;
    const r = transferItem(ctx, uid, runAction);
    if (r.ok) {
      sound(action.kind === 'equip' || action.kind === 'quickPickup' ? 'pickup' : 'ui');
      changed();
      // ⚠ changed() 可能同步触发 onChange → main 的「搜空自动收面板」→ close() → ctx=null。
      // 面板已关就不要再修焦点/重绘/弹提示（否则操作一个已隐藏的 UI，甚至再读 ctx 崩溃）。
      if (!ctx) return r;
      reselectAfterAct(); // 先修焦点再重绘，避免 Enter 连按落到已消失的物品上
      render();
      // U1 拾取反馈：快拾成功给稀有度色 toast（ok）+ 物品卡（rarity/item 交给 notify 渲染层）
      if (action.kind === 'quickPickup' && picked && picked.item) {
        const it = picked.item;
        toast(`拾取 ${it.name}`, 'ok', { key: `pickup:${it.id}`, rarity: it.rarity, item: it.id });
      }
      if (opts.okToast) toast(opts.okToast, 'info');
    } else {
      // 空间不足时给出"建议替换"提示（替代平淡的一句"空间不足"）
      if (r.reason === 'NOT_ENOUGH_SPACE' && (action.kind === 'quickPickup' || action.kind === 'move')) {
        const s = suggest(uid);
        if (s) { toast(s, 'warn'); sound('error'); }
        else fail(r);
      } else fail(r);
    }
    return r;
  }

  function suggest(uid) {
    try {
      const found = findItemInEntity(ctx.entity, uid) || findGearItem(ctx.gear, uid);
      if (!found) return null;
      const inVal = valuePerCell(found.item);
      let worst = null;
      let worstVal = Infinity;
      for (const c of ctx.gear.containers || []) {
        for (const it of c.items) {
          if (it.locked || (it.tags || []).includes('task') || (it.tags || []).includes('secure')) continue;
          const v = valuePerCell(it);
          if (v < worstVal) { worstVal = v; worst = it; }
        }
      }
      if (!worst || worstVal >= inVal) return null;
      return `空间不足 · 该物品单格价值 ${money(inVal)}，建议替换：${worst.name}（${money(worstVal)}/格）`;
    } catch { return null; }
  }

  /** 当前显示的容器（按侧 + cid） */
  function activeContainer(side) {
    // 防御：onChange 回调可能在 transferItem 成功后**同步**关闭 UI（搜空自动收面板，
    // 见 main.js 的 loot-change），把 ctx 置 null。此时 act() 后续仍会走
    // reselectAfterAct → selectableItems → 这里，读 ctx.entity 会抛
    // "Cannot read properties of null (reading 'entity')" 让整个游戏暂停。
    // UI 已关就是没有当前容器，返回 null 让各调用方的 `if (!c)` 分支兜住。
    if (!ctx) return null;
    const cid = side === 'src' ? srcCid : dstCid;
    const list = side === 'src' ? entityContainers(ctx.entity) : (ctx.gear.containers || []);
    return list.find((c) => c.cid === cid) || list[0] || null;
  }

  function rarityColor(it) {
    return (RARITY[it.rarity] || RARITY.common).color;
  }

  /* ---------------- 键盘焦点 ---------------- */

  /** 当前栏里能当焦点的物品（排除没有落格的） */
  function selectableItems(side) {
    const c = activeContainer(side);
    if (!c) return [];
    return c.items.filter((it) => it.col >= 0 && it.row >= 0);
  }

  // 方向键几何规则见 lootnav.js（纯逻辑、可单测；这里只是接线）
  /** 把焦点格子滚进视野（键盘导航必需：大容器一屏放不下） */
  function revealSelected() {
    if (!kbFocus || !selected) return;
    // 用遍历比对 dataset 而不是拼属性选择器：uid 是数据层生成的，不赌它一定能安全进 CSS。
    const nodes = root.querySelectorAll ? root.querySelectorAll('.lg-item') : [];
    for (const node of nodes) {
      if (node.dataset && node.dataset.uid === selected) {
        // 只滚网格自己的滚动容器：scrollIntoView 会连带把整个页面/覆盖层拖着跳。
        const scroller = node.closest('.lg-grid-scroll');
        if (scroller) {
          const nr = node.getBoundingClientRect();
          const sr = scroller.getBoundingClientRect();
          if (nr.left < sr.left) scroller.scrollLeft -= sr.left - nr.left + 4;
          else if (nr.right > sr.right) scroller.scrollLeft += nr.right - sr.right + 4;
          if (nr.top < sr.top) scroller.scrollTop -= sr.top - nr.top + 4;
          else if (nr.bottom > sr.bottom) scroller.scrollTop += nr.bottom - sr.bottom + 4;
        }
        return;
      }
    }
  }

  /** 焦点落到某栏第一件（栏内为空则清空） */
  function focusFirst(side) {
    const list = selectableItems(side);
    focusSide = side;
    selected = list.length ? list[0].uid : null;
    return selected;
  }

  /** 操作后焦点自愈：拿走的物品没了就顺位落到同栏第一件，别让 Enter 变成空按 */
  function reselectAfterAct() {
    if (!selected) return;
    // 只认"当前栏的当前容器里还在不在"。物品被搬进胸挂/口袋（不在画面上）时，
    // 焦点必须留在来源栏继续搜 —— 去追一件已经装进别的容器的物品，等于按一次 Enter 焦点就消失。
    const list = selectableItems(focusSide);
    if (list.some((it) => it.uid === selected)) return;
    selected = list.length ? list[0].uid : null;
    if (!selected) {
      const other = focusSide === 'src' ? 'dst' : 'src';
      const list2 = selectableItems(other);
      if (list2.length) { focusSide = other; selected = list2[0].uid; }
    }
  }

  function itemNode(it, side, cid) {
    const n = el('div', `lg-item rar-${it.rarity || 'common'}`);
    n.dataset.uid = it.uid;
    n.dataset.side = side;
    n.dataset.cid = cid;
    n.style.gridColumn = `${it.col + 1} / span ${itemW(it)}`;
    n.style.gridRow = `${it.row + 1} / span ${itemH(it)}`;
    n.style.setProperty('--rar', rarityColor(it));
    const total = itemValue(it);
    if (total >= HIGH_VALUE) n.classList.add('hi-value');
    if (it.locked) n.classList.add('locked');
    if (it.rotated) n.classList.add('rotated');
    if (selected === it.uid) {
      n.classList.add('selected');
      if (kbFocus) n.classList.add('kb-focus'); // 键盘焦点：外圈再加一层，鼠标玩家看不到
    }
    const icon = el('div', 'lg-ico');
    icon.style.setProperty('--rar', rarityColor(it));
    // 与仓库/商店同一套位图图标；加载失败时回退矢量字形，不做"首字"退化。
    const iconSize = Math.min(30, 15 * Math.min(itemW(it), itemH(it)) + 12);
    icon.appendChild(itemIconEl(it.id, iconSize, () => iconEl(it.icon, rarityColor(it), iconSize)));
    n.appendChild(icon);
    n.appendChild(el('div', 'lg-name', it.name || it.id));
    const disp = displayUnits(it);
    const meta = el('div', 'lg-meta');
    meta.appendChild(el('span', 'lg-cells', `${itemW(it)}×${itemH(it)}格`));
    meta.appendChild(el('span', 'lg-vpc', `${money(valuePerCell(it))}/格`));
    n.appendChild(meta);
    if (it.qty > 1) n.appendChild(el('div', 'lg-qty', `×${disp.count}${disp.unit}`));
    return n;
  }

  function renderGrid(side) {
    const grid = gridOf(side);
    const c = activeContainer(side);
    grid.innerHTML = '';
    if (!c) {
      grid.classList.add('lg-empty');
      grid.appendChild(el('div', 'lg-empty-hint', '— 已搜空 —'));
      return;
    }
    grid.classList.remove('lg-empty');
    grid.dataset.cid = c.cid || '';
    grid.style.setProperty('--cols', c.cols);
    grid.style.setProperty('--rows', c.rows);
    // 格线由 CSS 背景绘制；这里只铺一层用于落点预览的定位层
    const overlay = el('div', 'lg-previews');
    overlay.dataset.role = 'lg-previews';
    grid.appendChild(overlay);
    for (const it of c.items) {
      if (it.col < 0 || it.row < 0) continue;
      grid.appendChild(itemNode(it, side, c.cid));
    }
    // 容器还在但已搜空：给格区一个明确说明，而不是让空背景看起来像加载失败
    if (!c.items.some((it) => it.col >= 0 && it.row >= 0)) {
      grid.appendChild(el('div', 'lg-empty-hint', '— 已搜空 —'));
    }
  }

  function renderTabs(side) {
    const host = q(side === 'src' ? 'lg-src-tabs' : 'lg-dst-tabs');
    host.innerHTML = '';
    const list = side === 'src' ? entityContainers(ctx.entity) : (ctx.gear.containers || []);
    const cid = side === 'src' ? srcCid : dstCid;
    for (const c of list) {
      const b = el('button', 'lg-tab', c.name || c.cid);
      b.dataset.cid = c.cid;
      if (c.cid === cid) b.classList.add('active');
      b.addEventListener('click', () => {
        if (side === 'src') srcCid = c.cid; else dstCid = c.cid;
        // 键盘玩家换容器后焦点要落在新容器的第一件上，否则 Enter 会按到旧容器的位置
        if (kbFocus) focusFirst(side);
        else { selected = null; focusSide = side; }
        render();
      });
      host.appendChild(b);
    }
  }

  function slotNode(s, side) {
    const n = el('div', `lg-slot${s.item ? ' filled' : ''}`);
    n.dataset.sid = s.type;
    n.dataset.side = side;
    n.appendChild(el('div', 'lg-slot-name', s.name || s.type));
    if (s.item) {
      n.style.setProperty('--rar', rarityColor(s.item));
      // 槽位物品也用 .lg-item：拖拽 / 双击 / Ctrl / Alt / Shift / 详情全套交互自动复用。
      const chip = el('div', 'lg-item lg-slot-chip');
      chip.dataset.uid = s.item.uid;
      chip.dataset.side = side;
      chip.dataset.cid = '__slot__';
      chip.style.setProperty('--rar', rarityColor(s.item));
      if (itemValue(s.item) >= HIGH_VALUE) chip.classList.add('hi-value');
      if (selected === s.item.uid) chip.classList.add('selected');
      chip.appendChild(el('div', 'lg-name', s.item.name));
      chip.appendChild(el('div', 'lg-meta', money(itemValue(s.item))));
      n.appendChild(chip);
    } else {
      n.appendChild(el('div', 'lg-slot-item empty', '— 空槽 —'));
    }
    return n;
  }

  function renderSlots(side) {
    const host = q(side === 'src' ? 'lg-src-slots' : 'lg-dst-slots');
    host.innerHTML = '';
    const slots = side === 'src' ? (ctx.entity.slots || []) : (ctx.gear.slots || []);
    if (!slots.length) { host.classList.add('empty'); return; }
    host.classList.remove('empty');
    for (const s of slots) host.appendChild(slotNode(s, side));
  }

  /** 四区装备面板：01 武器 / 02 防护 / 03 胸挂格区 / 04 背包（下方原网格） */
  function renderPlayerEquip() {
    const host = q('lg-eq-host');
    if (!host || !ctx) return;
    const rigInv = (ctx.gear.containers || []).find((c) => c.cid === 'rig') || null;
    const rigGrid = el('div', 'lg-grid lg-eq-grid');
    rigGrid.dataset.role = 'lg-eq-rig-grid';
    rigGrid.dataset.cid = 'rig';
    rigGrid.style.setProperty('--cols', rigInv ? rigInv.cols : 3);
    rigGrid.style.setProperty('--rows', rigInv ? rigInv.rows : 1);
    const overlay = el('div', 'lg-previews');
    overlay.dataset.role = 'lg-previews';
    rigGrid.appendChild(overlay);
    if (rigInv) {
      for (const it of rigInv.items) {
        if (it.col >= 0 && it.row >= 0) rigGrid.appendChild(itemNode(it, 'dst', 'rig'));
      }
    }
    renderFourPane(host, {
      slots: ctx.gear.slots || [],
      slotNode: (s) => slotNode(s, 'dst'),
      rigInv,
      gridNode: rigGrid,
      packGridNode: q('lg-dst-grid')?.parentElement || null,
      mode: 'loot',
    });
  }

  function renderStats() {
    const sv = q('lg-src-value');
    const dv = q('lg-dst-value');
    sv.textContent = money(entityValue(ctx.entity));
    dv.textContent = money(gearValue(ctx.gear));
    const sc = activeContainer('src');
    const dc = activeContainer('dst');
    q('lg-src-foot').textContent = sc
      ? `剩余 ${sc.items.length} 件 · ${usedCells(sc)}/${sc.cols * sc.rows} 格 · ${money(totalValue(sc))}`
      : '— 已搜空 —';
    const w = gearWeight(ctx.gear);
    const limit = ctx.weightLimit || 28;
    const foot = q('lg-dst-foot');
    foot.textContent = dc
      ? `${usedCells(dc)}/${dc.cols * dc.rows} 格 · ${money(totalValue(dc))} · 负重 ${w.toFixed(1)}/${limit}kg${w > limit ? ' · 超重减速' : ''}`
      : '';
    foot.classList.toggle('over', w > limit);
  }

  function render() {
    if (!ctx) return;
    renderTabs('src');
    renderTabs('dst');
    renderSlots('src');
    renderPlayerEquip();
    renderGrid('src');
    renderGrid('dst');
    renderStats();
    revealSelected();
  }

  /* ---------------- 详情浮层 ---------------- */
  function showTip(it, ev) {
    const tip = q('lg-tip');
    tip.innerHTML = '';
    const rows = [
      ['品质', (RARITY[it.rarity] || RARITY.common).name],
      ['类型', it.category || '物资'],
      ['占格', `${itemW(it)}×${itemH(it)}（${itemW(it) * itemH(it)} 格）${it.rotated ? ' · 已旋转' : ''}`],
      ['总价值', money(itemValue(it))],
      // 单格价值是判断"值不值得占格"的核心指标，紧跟总价值。
      ['单格价值', `${money(valuePerCell(it))}/格`],
      ['重量', `${itemWeight(it).toFixed(1)} kg`],
    ];
    // 普通白装不该占三行「否 / 否 / 可交易」，只在真的有标签时才展示。
    if (it.qty > 1) rows.splice(1, 0, ['数量', String(it.qty)]);
    const tags = it.tags || [];
    if (tags.includes('task')) rows.push(['任务物品', '是']);
    if (tags.includes('crafting')) rows.push(['制作材料', '是']);
    if (tags.includes('bound')) rows.push(['交易属性', '绑定 · 不可交易']);
    tip.appendChild(el('div', 'lg-tip-title', it.name || it.id));
    tip.style.setProperty('--rar', rarityColor(it));
    for (const [k, v] of rows) {
      const r = el('div', 'lg-tip-row');
      r.appendChild(el('span', 'k', k));
      r.appendChild(el('span', 'v', v));
      tip.appendChild(r);
    }
    if (it.desc) tip.appendChild(el('div', 'lg-tip-desc', it.desc));
    tip.classList.remove('hidden');
    placeTip(ev);
  }
  function placeTip(ev) {
    const tip = q('lg-tip');
    // 用实际尺寸而非硬编码 260/280；贴近右/下边缘时翻到光标另一侧，避免遮住指向的物品。
    const w = tip.offsetWidth || 232;
    const h = tip.offsetHeight || 220;
    const cx = ev.clientX || 0;
    const cy = ev.clientY || 0;
    let x = cx + 18;
    let y = cy + 14;
    if (x + w > window.innerWidth - 8) x = cx - w - 18;
    if (y + h > window.innerHeight - 8) y = window.innerHeight - h - 8;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  }
  function hideTip() { q('lg-tip').classList.add('hidden'); }

  /* ---------------- 拖拽 ---------------- */
  function findItemByUid(uid) {
    return findItemInEntity(ctx.entity, uid) || findGearItem(ctx.gear, uid);
  }

  function startDrag(uid, ev) {
    const found = findItemByUid(uid);
    if (!found) return;
    const it = found.item;
    drag = {
      uid,
      rotated: !!it.rotated,
      rotatable: !!it.rotate && it.w !== it.h,
      grabX: 0,
      grabY: 0,
      w: itemW(it),
      h: itemH(it),
      active: false,
      startX: ev.clientX,
      startY: ev.clientY,
    };
    // 抓取点在物品内的格子偏移（让物品跟随手感自然）
    const node = ev.target.closest('.lg-item');
    if (node) {
      const r = node.getBoundingClientRect();
      drag.grabX = Math.min(drag.w - 1, Math.max(0, Math.floor((ev.clientX - r.left) / Math.max(1, r.width / drag.w))));
      drag.grabY = Math.min(drag.h - 1, Math.max(0, Math.floor((ev.clientY - r.top) / Math.max(1, r.height / drag.h))));
    }
  }

  function updateGhost(ev) {
    const g = q('lg-ghost');
    if (!drag) return;
    g.classList.remove('hidden');
    g.style.left = `${ev.clientX}px`;
    g.style.top = `${ev.clientY}px`;
    g.textContent = (findItemByUid(drag.uid) || {}).item?.name || '';
    // ghost 挂在 .lg-overlay 下，继承 :root 的 46px，不继承 .lg-grid 的小屏覆盖。
    // 不写回实际 cell 时，手机上格子缩到 34/30px 而投影还是 46px，大 36%~53%。
    const grid = document.querySelector('.lg-grid');
    const cell = grid ? (parseFloat(getComputedStyle(grid).getPropertyValue('--cell')) || 46) : 46;
    g.style.setProperty('--cell', `${cell}px`);
    g.style.setProperty('--gw', drag.w);
    g.style.setProperty('--gh', drag.h);
  }

  function clearPreview() {
    for (const n of root.querySelectorAll('.lg-slot.drop-hover')) n.classList.remove('drop-hover');
    for (const side of ['src', 'dst']) {
      const p = gridOf(side).querySelector('[data-role="lg-previews"]');
      if (p) p.innerHTML = '';
      gridOf(side).classList.remove('lg-target-ok', 'lg-target-bad');
    }
  }

  function hoverPreview(ev) {
    clearPreview();
    if (!drag || !drag.active) return;
    const at = document.elementFromPoint(ev.clientX, ev.clientY);
    // 四区装备槽是合法落点：拖到武器/防护卡上直接替换（同规则校验，失败不动手）
    const slotNode = at?.closest?.('.lg-slot[data-sid][data-side="dst"]');
    if (slotNode) {
      const it = (findItemByUid(drag.uid) || {}).item;
      const ok = Boolean(it && slotAccepts(slotNode.dataset.sid, it));
      slotNode.classList.add('drop-hover');
      drag.preview = { slot: slotNode.dataset.sid, ok };
      return;
    }
    const grid = at?.closest?.('.lg-grid');
    // 拖到面板外/空白处 = 取消：必须清掉上一次的落点，否则松手会塞回旧格子。
    if (!grid) { drag.preview = null; return; }
    const r = grid.getBoundingClientRect();
    // 用真实格宽（cell + gap + border）而不是 r.width/cols：旧算法把 1px gap
    // 和 2px 边框摊进每格，10 列容器拖到第 8~10 列时误差累积超过一格。
    const cs = getComputedStyle(grid);
    const cell = parseFloat(cs.getPropertyValue('--cell')) || 46;
    const gx = parseFloat(cs.columnGap) || 0;
    const gy = parseFloat(cs.rowGap) || 0;
    const bw = parseFloat(cs.borderLeftWidth) || 0;
    const bh = parseFloat(cs.borderTopWidth) || 0;
    const cw = cell + gx;
    const ch = cell + gy;
    if (cw <= 0 || ch <= 0) return;
    const x = Math.floor((ev.clientX - r.left - bw) / cw) - drag.grabX;
    const y = Math.floor((ev.clientY - r.top - bh) / ch) - drag.grabY;
    const cid = grid.dataset.cid;
    const pv = previewPlacement(ctx, drag.uid, cid, x, y, drag.rotated);
    drag.preview = { cid, x, y, ok: pv.ok };
    const p = grid.querySelector('[data-role="lg-previews"]');
    if (p) {
      const box = el('div', `lg-prev ${pv.ok ? 'ok' : 'bad'}`);
      box.style.gridColumn = `${Math.max(1, x + 1)} / span ${Math.max(1, pv.w)}`;
      box.style.gridRow = `${Math.max(1, y + 1)} / span ${Math.max(1, pv.h)}`;
      p.appendChild(box);
    }
    grid.classList.add(pv.ok ? 'lg-target-ok' : 'lg-target-bad');
  }

  function endDrag(ev) {
    if (!drag) return;
    const d = drag;
    drag = null;
    q('lg-ghost').classList.add('hidden');
    clearPreview();
    // 真拖拽过 → 吞掉紧随其后的 click，避免"拖完又触发一次选中/快速拾取"
    if (d.active) {
      suppressClick = true;
      window.setTimeout(() => { suppressClick = false; }, 0);
    }
    if (d.active && d.preview) {
      if (d.preview.slot) {
        if (d.preview.ok) act(d.uid, { kind: 'equip', sid: d.preview.slot });
        else fail({ reason: 'SLOT_NOT_ALLOWED' });
      } else {
        const { cid, x, y } = d.preview;
        if (x >= 0 && y >= 0) {
          act(d.uid, { kind: 'move', toCid: cid, x, y, rotated: d.rotated });
        }
      }
    }
  }

  /* ---------------- 弹层（拆分 / 丢弃确认） ---------------- */
  function closeDialog() {
    q('lg-dialog').classList.add('hidden');
    q('lg-dialog').innerHTML = '';
    dialogKind = null;
  }

  function openSplit(it) {
    dialogKind = 'split';
    const d = q('lg-dialog');
    d.innerHTML = '';
    const card = el('div', 'lg-dialog-card');
    card.appendChild(el('div', 'lg-dialog-title', `拆分 ${it.name}`));
    card.appendChild(el('div', 'lg-dialog-sub', `当前 ${it.qty} 件 · 输入要分出的数量（1 ~ ${it.qty - 1}）`));
    const input = el('input', 'lg-input');
    input.type = 'number';
    input.min = '1';
    input.max = String(it.qty - 1);
    input.value = String(Math.max(1, Math.floor(it.qty / 2)));
    input.dataset.role = 'lg-split-input';
    card.appendChild(input);
    const btns = el('div', 'lg-dialog-btns');
    const yes = el('button', 'lg-btn primary', '拆分');
    const no = el('button', 'lg-btn', '取消');
    yes.addEventListener('click', () => {
      const n = Number(input.value);
      closeDialog();
      act(it.uid, { kind: 'split', n });
    });
    no.addEventListener('click', closeDialog);
    btns.appendChild(yes);
    btns.appendChild(no);
    card.appendChild(btns);
    d.appendChild(card);
    d.classList.remove('hidden');
    input.focus();
    input.select();
  }

  function openDiscard(it) {
    dialogKind = 'discard';
    const d = q('lg-dialog');
    d.innerHTML = '';
    const card = el('div', 'lg-dialog-card');
    const high = itemValue(it) >= HIGH_VALUE;
    card.appendChild(el('div', 'lg-dialog-title', high ? '确认丢弃高价值物品？' : `丢弃 ${it.name}？`));
    card.appendChild(el('div', 'lg-dialog-sub',
      high ? `${it.name} 价值 ${money(itemValue(it))}，丢弃后会掉在脚边（可按 E 捡回）。`
        : '物品会掉在脚边，可按 E 捡回。'));
    const btns = el('div', 'lg-dialog-btns');
    const yes = el('button', 'lg-btn danger', '丢弃');
    const no = el('button', 'lg-btn', '取消');
    yes.addEventListener('click', () => {
      closeDialog();
      if (hooks.onDiscard) hooks.onDiscard(it.uid, it);
      render();
    });
    no.addEventListener('click', closeDialog);
    btns.appendChild(yes);
    btns.appendChild(no);
    card.appendChild(btns);
    d.appendChild(card);
    d.classList.remove('hidden');
    no.focus(); // 危险操作默认落在安全项，Enter 不会误丢
  }

  /** 快速替换：只换真正更优的；旧装由 equipIntoSlot 自动归位，放不下整体回滚 */
  function bestEquip(uid) {
    if (!ctx) return;
    const f = uid ? findItemByUid(uid) : null;
    if (!f) { toast('先选中一件装备'); return; }
    const sid = findEquipSlot(ctx.gear, f.item, { replace: true });
    if (!sid) { toast('这件物品没有可用的装备槽', 'warn'); sound('error'); return; }
    const slot = (ctx.gear.slots || []).find((s) => s.type === sid);
    if (slot && slot.item && itemValue(slot.item) >= itemValue(f.item)) {
      toast('当前槽位装备更优，无需替换');
      return;
    }
    window.clearTimeout(clickTimer);
    act(f.item.uid, { kind: 'equip', sid });
  }

  /** 右键装备物品：装备 / 丢弃 / 取消（非装备仍走原丢弃确认框） */
  function openEquipMenu(it) {
    dialogKind = 'equip-menu';
    const d = q('lg-dialog');
    d.innerHTML = '';
    const card = el('div', 'lg-dialog-card');
    card.appendChild(el('div', 'lg-dialog-title', it.name));
    const sid = findEquipSlot(ctx.gear, it, { replace: true });
    const slot = (ctx.gear.slots || []).find((s) => s.type === sid);
    card.appendChild(el('div', 'lg-dialog-sub', slot && slot.item
      ? `替换 ${slot.name}：${slot.item.name}（${money(itemValue(slot.item))}）→ ${it.name}（${money(itemValue(it))}）`
      : `装备到 ${slot ? slot.name : '空槽'} · 旧装自动归位`));
    const btns = el('div', 'lg-dialog-btns');
    const eqBtn = el('button', 'lg-btn primary', '一键换装');
    eqBtn.addEventListener('click', () => { closeDialog(); act(it.uid, { kind: 'equip', sid }); });
    // 丢弃必须走同一条确认路径（高价值警示只有一份真值），不能和「一键换装」
    // 并列成同级按钮——误触一下，交火中东西就掉在地上了。
    const dropBtn = el('button', 'lg-btn danger', '丢弃');
    dropBtn.addEventListener('click', () => openDiscard(it));
    const cancel = el('button', 'lg-btn', '取消');
    cancel.addEventListener('click', closeDialog);
    btns.appendChild(eqBtn);
    btns.appendChild(dropBtn);
    btns.appendChild(cancel);
    card.appendChild(btns);
    d.appendChild(card);
    d.classList.remove('hidden');
    eqBtn.focus(); // 键盘玩家右键后直接 Enter 就能换装
  }

  /* ---------------- 事件 ---------------- */
  root.addEventListener('pointerdown', (ev) => {
    if (!open || dialogKind) return;
    const node = ev.target.closest('.lg-item');
    if (!node) return;
    const uid = node.dataset.uid;
    selected = uid;
    // 鼠标接管焦点：不再自动滚动（会跟玩家的拖拽抢滚动条）
    kbFocus = false;
    focusSide = node.dataset.side === 'dst' ? 'dst' : 'src';
    startDrag(uid, ev);
    // 只在真正移动超过阈值后才算拖拽，避免单击被吞
    drag.active = false;
    ev.preventDefault();
  });

  window.addEventListener('pointermove', (ev) => {
    if (!open || !drag) return;
    lastPointer = ev;
    if (!drag.active) {
      if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < 6) return;
      drag.active = true;
    }
    updateGhost(ev);
    hoverPreview(ev);
  });

  window.addEventListener('pointerup', (ev) => {
    if (!open || !drag) return;
    endDrag(ev);
  });
  // 系统手势 / 来电 / 旋转屏幕会发 pointercancel 而不是 pointerup：
  // 不清 drag 与 ghost 的话，落点绿框和 suppressClick 会残留，接下来几次点击被吞。
  function cancelDrag() {
    if (!drag) return;
    drag = null;
    q('lg-ghost').classList.add('hidden');
    clearPreview();
  }
  window.addEventListener('pointercancel', () => { if (open) cancelDrag(); });
  root.addEventListener('lostpointercapture', () => { if (open) cancelDrag(); });

  root.addEventListener('click', (ev) => {
    const action = ev.target.closest('[data-action]')?.dataset.action;
    if (action) {
      if (action === 'lg-close') { close(); return; }
      if (action === 'lg-sort') {
        const c = activeContainer('dst');
        if (c) act(null, { kind: 'sort', cid: c.cid }, {}); // sort 不用 uid
        return;
      }
      if (action === 'lg-takeall') { takeAll(); return; }
      return;
    }
    const node = ev.target.closest('.lg-item');
    if (!node || !open || dialogKind) return;
    // 拖拽结束后浏览器仍会补一个 click：忽略，避免"拖完又触发一次快速拾取"
    if (suppressClick) return;
    // 任何一次新的单击都取消上一次「单击装备」的延时：先点护甲（280ms 后装备）
    // 立刻改点弹药，旧定时器必须作废，否则玩家以为自己取消了却还是被穿上。
    window.clearTimeout(clickTimer);
    const uid = node.dataset.uid;
    const side = node.dataset.side;
    if (ev.shiftKey) {
      const f = findItemByUid(uid);
      if (f && f.item.stack > 1 && f.item.qty > 1) openSplit(f.item);
      else fail({ reason: 'NOT_STACKABLE' });
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      act(uid, { kind: side === 'src' ? 'quickPickup' : 'quickStore' });
      return;
    }
    if (ev.altKey) {
      const f = findItemByUid(uid);
      const sid = f && findEquipSlot(ctx.gear, f.item);
      if (sid) act(uid, { kind: 'equip', sid });
      else fail({ reason: 'SLOT_NOT_ALLOWED' });
      return;
    }
    // 单击已装备的槽位物品 → 卸下（进背包/胸挂），战斗数值同步回落
    if (node.dataset.cid === '__slot__') {
      const slot = (ctx.gear.slots || []).find((s) => s.type === node.dataset.sid);
      if (slot && slot.item) act(slot.item.uid, { kind: 'unequip', sid: slot.type });
      return;
    }
    // 单击装备类物品 → 智能替换（空槽优先，占用则同槽替换）。
    // 延后 220ms 让双击快速拾取仍然生效；双击时会 clearTimeout。
    const found = findItemByUid(uid);
    const equipSid = found && findEquipSlot(ctx.gear, found.item, { replace: true });
    // 第二次 click 直接交给 dblclick，避免「单击装备定时器已执行 + 双击拾取」双触发
    if (ev.detail >= 2) return;
    if (equipSid) {
      clickTimer = window.setTimeout(() => {
        if (open && ctx) act(uid, { kind: 'equip', sid: equipSid });
      }, 280);
      selected = uid;
      // 只切 class，不 render()：重建 DOM 会让紧随其后的 dblclick 落到已分离节点上，
      // root 收不到事件 → clearTimeout 失效 → 双击被误当成第一次单击装备。
      for (const n of root.querySelectorAll('.lg-item.selected')) n.classList.remove('selected');
      node.classList.add('selected');
      return;
    }
    selected = uid;
    render();
  });

  root.addEventListener('dblclick', (ev) => {
    window.clearTimeout(clickTimer); // 双击优先：取消单击智能替换，保持原有"快速拾取"手感
    const node = ev.target.closest('.lg-item');
    if (!node || !open || dialogKind) return;
    const uid = node.dataset.uid;
    const side = node.dataset.side;
    act(uid, { kind: side === 'src' ? 'quickPickup' : 'quickStore' });
  });

  root.addEventListener('mousemove', (ev) => {
    if (!open || dialogKind || (drag && drag.active)) { if (drag && drag.active) hideTip(); return; }
    const node = ev.target.closest('.lg-item');
    if (node) {
      const f = findItemByUid(node.dataset.uid);
      if (f) { showTip(f.item, ev); return; }
    }
    hideTip();
  });
  root.addEventListener('mouseleave', hideTip);

  root.addEventListener('contextmenu', (ev) => {
    if (!open) return;
    ev.preventDefault();
    const node = ev.target.closest('.lg-item');
    if (!node) return;
    const f = findItemByUid(node.dataset.uid);
    if (!f) return;
    if (findEquipSlot(ctx.gear, f.item, { replace: true })) openEquipMenu(f.item);
    else openDiscard(f.item);
  });

  /** 全部拾取（原子：任一放不下则整体不动） */
  function takeAll() {
    if (!ctx) return;
    const c = activeContainer('src');
    if (!c || !c.items.length) { toast('这里已经空了', 'warn'); return; }
    const r = transferItem(ctx, null, { kind: 'takeAll', cid: c.cid, atomic: true });
    if (r.ok) {
      toast(`拾取 ${r.taken} 件`, 'ok', { key: 'pickup:all' });
      sound('pickup');
      changed();
      render();
    } else {
      // 原子失败：给出"空间不足"，并尝试非原子模式让玩家能拿多少拿多少
      const partial = transferItem(ctx, null, { kind: 'takeAll', cid: c.cid, atomic: false });
      if (partial.taken > 0) {
        toast(`拾取 ${partial.taken} 件，剩余空间不足`, 'warn');
        sound('error'); // 部分成功也要有反馈，和双击拾取的确认音对齐
        changed();
        render();
      } else fail(r);
    }
  }

  /** 键盘快捷键（由 main 的 keydown 转发） */
  function onKey(key, ev) {
    if (!open) return false;
    if (dialogKind) {
      if (key === 'escape') { ev.preventDefault(); closeDialog(); return true; }
      if (key === 'enter') {
        ev.preventDefault();
        // 拆分仍走 input 提交；其它弹层点主按钮（丢弃框只有 danger，
        // 默认焦点已在「取消」上，不会误丢）。
        const input = q('lg-split-input');
        const btn = input ? root.querySelector('.lg-dialog-btns .primary')
          : root.querySelector('.lg-dialog-btns .primary, .lg-dialog-btns button:focus');
        if (btn && btn.click) btn.click();
        return true;
      }
      return true; // 弹层打开时吞掉其它键
    }
    if (isTextInput()) return false;
    switch (key) {
      case 'escape': ev.preventDefault(); close(); return true;
      // ---- 键盘导航：不给鼠标玩家的专属界面 ----
      case 'arrowleft':
      case 'arrowright':
      case 'arrowup':
      case 'arrowdown': {
        ev.preventDefault();
        kbFocus = true;
        const dx = key === 'arrowleft' ? -1 : (key === 'arrowright' ? 1 : 0);
        const dy = key === 'arrowup' ? -1 : (key === 'arrowdown' ? 1 : 0);
        const list = selectableItems(focusSide);
        if (!list.length) {
          // 当前栏空了就自动跳到另一栏，别让方向键变成死键
          const other = focusSide === 'src' ? 'dst' : 'src';
          if (selectableItems(other).length) focusFirst(other);
          render();
          return true;
        }
        const next = pickByDirection(list, selected, dx, dy) || list[0];
        selected = next.uid;
        render();
        return true;
      }
      case 'tab': {
        ev.preventDefault();
        kbFocus = true;
        const other = focusSide === 'src' ? 'dst' : 'src';
        focusFirst(other);
        render();
        return true;
      }
      case 'enter': {
        ev.preventDefault();
        if (!selected) { focusFirst(focusSide); render(); return true; }
        const f = findItemByUid(selected);
        if (!f) { reselectAfterAct(); render(); return true; }
        // Shift+Enter：拆堆（与 Shift+左键同一入口）
        if (ev.shiftKey) {
          if (f.item.stack > 1 && f.item.qty > 1) openSplit(f.item);
          else fail({ reason: 'NOT_STACKABLE' });
          return true;
        }
        act(selected, { kind: focusSide === 'src' ? 'quickPickup' : 'quickStore' });
        return true;
      }
      case 'f': {
        // 装备：目标槽位由 findEquipSlot 判定，装不上就给出可读原因（不是静默失败）
        ev.preventDefault();
        if (!selected) { focusFirst(focusSide); render(); return true; }
        const f = findItemByUid(selected);
        if (!f) { reselectAfterAct(); render(); return true; }
        const sid = findEquipSlot(ctx.gear, f.item);
        if (sid) { kbFocus = true; act(selected, { kind: 'equip', sid }); }
        else fail({ reason: 'SLOT_NOT_ALLOWED' });
        return true;
      }
      case 'v': {
        // 快速替换：选中装备 → 只在更优时换上（右键菜单也提供同一入口）
        ev.preventDefault();
        bestEquip(selected);
        return true;
      }
      case 'r': {
        ev.preventDefault();
        if (drag && drag.active && drag.rotatable) {
          drag.rotated = !drag.rotated;
          const t = drag.w; drag.w = drag.h; drag.h = t;
          // 抓取点也要换轴：抓着 2×3 右下角按 R 变 3×2 时，
          // 不换 grabX/grabY 落点会相对光标跳一格，像东西从手里滑走。
          const gx = drag.grabX;
          drag.grabX = Math.min(drag.w - 1, drag.grabY);
          drag.grabY = Math.min(drag.h - 1, gx);
          const g = q('lg-ghost');
          g.style.setProperty('--gw', drag.w);
          g.style.setProperty('--gh', drag.h);
          // 立即重绘落点预览：旋转→松手之间不再依赖鼠标再动一下
          if (lastPointer) hoverPreview(lastPointer);
        } else if (selected) act(selected, { kind: 'rotate' });
        return true;
      }
      case 't': {
        ev.preventDefault();
        const c = activeContainer('dst');
        if (c) {
          const r = transferItem(ctx, null, { kind: 'sort', cid: c.cid });
          if (r.ok) { toast('已整理当前容器', 'info'); sound('ui'); changed(); render(); }
          else fail(r);
        }
        return true;
      }
      case 'g': ev.preventDefault(); takeAll(); return true;
      case 'delete':
      case 'backspace': {
        ev.preventDefault();
        if (selected) {
          const f = findItemByUid(selected);
          if (f) openDiscard(f.item);
        }
        return true;
      }
      default: return true; // 面板打开时吞掉所有游戏按键（不再走动/开火）
    }
  }

  function openUI(entity, gear, opts = {}) {
    ctx = { entity, gear };
    ctx.weightLimit = opts.weightLimit || 28;
    open = true;
    selected = null;
    kbFocus = false;
    drag = null;
    const srcs = entityContainers(entity);
    srcCid = (srcs[0] && srcs[0].cid) || null;
    const dsts = gear.containers || [];
    const bp = dsts.find((c) => c.cid === 'backpack') || dsts[0];
    dstCid = bp ? bp.cid : null;
    q('lg-title').textContent = opts.title || entity.name || '物资';
    q('lg-src-name').textContent = entity.name || '来源';
    // 开箱即选中来源第一件：键盘玩家可以直接 Enter 拿，鼠标玩家也能一眼看到焦点圈。
    focusFirst('src');
    root.classList.remove('hidden');
    sound('open');
    render();
  }

  function close() {
    if (!open) return;
    // 关面板时一并撤销待执行的单击智能替换，避免隐藏面板上残留动作
    window.clearTimeout(clickTimer);
    // 拖拽中关闭 = 取消拖拽，状态不损坏（数据层本来就没提交）
    drag = null;
    q('lg-ghost').classList.add('hidden');
    clearPreview();
    hideTip();
    closeDialog();
    open = false;
    root.classList.add('hidden');
    ctx = null;
    sound('close');
    if (hooks.onClose) hooks.onClose();
  }

  return {
    open: openUI,
    close,
    isOpen: () => open,
    // Q3-feel：右键关闭路径需要知道是否有二级弹窗（装备菜单/丢弃确认/拆分框）打开
    hasDialog: () => !!dialogKind,
    closeDialog,
    onKey,
    render,
    getContext: () => ctx,
    getSelected: () => selected,
    activeContainer,
    takeAll,
  };
}
