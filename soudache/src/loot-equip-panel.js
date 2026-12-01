/**
 * 四区装备面板（2026-11-29）：搜刮面板与战斗背包面板共用的「身上装备」视图。
 *
 * 从上到下固定四区（对标三角洲的信息架构，不抄任何素材）：
 *   01 武器：主武器 / 主武器 II / 副武器（手枪） / 近战
 *   02 防护：头盔 / 胸甲
 *   03 胸挂：按 rigSizeFor 的真实格数展开
 *   04 背包：按当前背包的 grid 展开
 *
 * 纯 DOM 渲染；交互事件仍由调用方（lootui / ui）的根级委托处理，
 * 生成的所有槽位与格都带 data-sid / data-cid / data-uid / data-side，
 * 这样拖拽、点击替换、键盘焦点走的是同一条 transferItem 事务路径。
 */
import { BACKPACKS } from './config.js';
import { rigSizeFor } from './inventory.js';
import { SLOT } from './lootable.js';

export const WEAPON_SLOTS = Object.freeze([
  { type: SLOT.PRIMARY, label: '主武器' },
  { type: SLOT.SECONDARY, label: '主武器 II' },
  { type: SLOT.SIDEARM, label: '副武器' },
  { type: SLOT.MELEE, label: '近战' },
]);

export const PROTECT_SLOTS = Object.freeze([
  { type: SLOT.HELMET, label: '头盔' },
  { type: SLOT.ARMOR, label: '胸甲' },
]);

const mk = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const itemCells = (it) => (it ? it.w * it.h : 0);

function section(index, label, extra) {
  const sec = mk('section', 'lg-eq-sec');
  const head = mk('div', 'lg-eq-head');
  head.appendChild(mk('span', 'lg-eq-num', index));
  head.appendChild(mk('span', 'lg-eq-label', label));
  if (extra) head.appendChild(mk('span', 'lg-eq-extra', extra));
  sec.appendChild(head);
  return sec;
}

/**
 * 渲染槽位区（武器 / 防护）。
 * @param {HTMLElement} host 容器（会被清空）
 * @param {Array} slots gear.slots
 * @param {Array} defs [{type,label}]
 * @param {Function} slotNode (slot, def)=>HTMLElement，由调用方生成 .lg-slot
 */
export function renderSlotSection(host, slots, defs, slotNode) {
  host.innerHTML = '';
  for (const def of defs) {
    const slot = slots.find((s) => s.type === def.type)
      || { type: def.type, name: def.label, item: null, accepted: null };
    host.appendChild(slotNode(slot, def));
  }
}

/**
 * 渲染四区面板主体。
 * @param {HTMLElement} host 容器（会被清空）
 * @param {object} view
 *   - slots: gear.slots
 *   - slotNode(slot, def): 槽位卡片
 *   - rigInv: 胸挂容器（可为 null）
 *   - backpackId: 当前背包 def.id（用于格数标题）
 *   - gridNode: 由调用方渲染好的胸挂网格（.lg-grid[data-cid=rig]）
 *   - itemNode: 仅 backpack 模式需要，背包格区渲染用
 *   - packInv: 仅 backpack 模式需要
 *   - mode: 'loot' | 'backpack'
 */
export function renderFourPane(host, view) {
  const slots = view.slots || [];
  const rigItem = slots.find((s) => s.type === SLOT.RIG)?.item;
  const packItem = slots.find((s) => s.type === SLOT.BACKPACK)?.item;
  const rigId = rigItem?.id || 'rig_lv1';
  const rigSize = rigSizeFor(rigId);
  const packDef = BACKPACKS[packItem?.id || view.backpackId || 'none'] || BACKPACKS.none;
  const packGrid = packDef.grid || { cols: 5, rows: 6 };

  host.innerHTML = '';
  host.classList.add('lg-equip');

  const wSec = section('01', '武器', '拖拽 / 单击替换');
  wSec.dataset.role = 'eq-weapons';
  const wRow = mk('div', 'lg-eq-row');
  renderSlotSection(wRow, slots, WEAPON_SLOTS, view.slotNode);
  wSec.appendChild(wRow);
  host.appendChild(wSec);

  const pSec = section('02', '防护');
  pSec.dataset.role = 'eq-protect';
  const pRow = mk('div', 'lg-eq-row lg-eq-row-protect');
  renderSlotSection(pRow, slots, PROTECT_SLOTS, view.slotNode);
  pSec.appendChild(pRow);
  host.appendChild(pSec);

  const rSec = section('03', '胸挂', `${rigSize.cols}×${rigSize.rows}`);
  rSec.dataset.role = 'eq-rig';
  if (view.rigInv) {
    const head = mk('div', 'lg-eq-grid-head', view.rigInv.name || '胸挂');
    rSec.appendChild(head);
    if (view.mode === 'loot' && view.gridNode) {
      rSec.appendChild(view.gridNode);
    } else {
      const used = view.rigInv.items.reduce((s, it) => s + itemCells(it), 0);
      rSec.appendChild(mk('div', 'lg-eq-grid-head',
        `${view.rigInv.items.length} 件 · ${used}/${view.rigInv.cols * view.rigInv.rows} 格`));
    }
  } else {
    rSec.appendChild(mk('div', 'lg-eq-empty', '— 未装备 —'));
  }
  host.appendChild(rSec);

  const bSec = section('04', '背包', `${packGrid.cols}×${packGrid.rows}`);
  bSec.dataset.role = 'eq-backpack';
  if (view.mode === 'backpack' && view.gridNode) {
    // 调用方把已有的背包网格节点搬进来：它的事件监听跟着节点走，不需要重建。
    bSec.appendChild(view.gridNode);
  } else if (view.packGridNode) {
    // 搜刮面板：真正的背包格区在模板里，搬进第四区，不再是个空壳标题。
    bSec.appendChild(view.packGridNode);
  } else if (view.mode === 'backpack' && view.packInv) {
    const head = mk('div', 'lg-eq-grid-head', view.packInv.name || '背包');
    bSec.appendChild(head);
    const grid = mk('div', 'lg-grid lg-eq-grid');
    grid.dataset.cid = view.packInv.cid || 'backpack';
    grid.dataset.role = 'lg-dst-grid';
    grid.style.setProperty('--cols', view.packInv.cols);
    grid.style.setProperty('--rows', view.packInv.rows);
    const overlay = mk('div', 'lg-previews');
    overlay.dataset.role = 'lg-previews';
    grid.appendChild(overlay);
    for (const it of view.packInv.items) {
      if (it && it.col >= 0 && it.row >= 0) grid.appendChild(view.itemNode(it, 'dst', view.packInv.cid || 'backpack'));
    }
    bSec.appendChild(grid);
  }
  host.appendChild(bSec);
}
