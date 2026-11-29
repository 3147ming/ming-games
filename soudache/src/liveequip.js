/**
 * 局内真换装（2026-11-29）：把四区面板的替换动作同步到真实战斗数值。
 *
 * 纯逻辑（零 DOM / 零 three / 零随机）。所有会失败的动作（背包缩容放不下）
 * **先预演再提交**，失败时绝不改动 world —— 外层 transferItem 事务负责回滚物品。
 * 撤离/死亡结算读的是 player.armorDef / weapons / meleeDef / backpackDef / rigDef，
 * 所以这里改完，结算自动跟随，不需要第二份清单。
 */
import { WEAPONS, ARMORS, BACKPACKS, RIGS, MELEE, ITEMS } from './config.js';
import { createWeaponState } from './combat.js';
import { createInventory, findFirstFit } from './inventory.js';
import { ammoIdsForWeapon } from './ammo.js';
import { rigSizeFor } from './inventory.js';
import { SLOT } from './lootable.js';

export const LIVE_REASON = Object.freeze({
  OK: 'ok',
  UNKNOWN_SLOT: 'unknown-slot',
  UNKNOWN_ITEM: 'unknown-item',
  NO_SPACE: 'not-enough-space',
});

/** 旧网格整体搬进新尺寸的容器；放不下就整体放弃（不改任何入参）。 */
function regrid(inv, cols, rows) {
  if (!inv) return null;
  const next = createInventory(cols, rows, {
    name: inv.name, kind: inv.kind, containerType: inv.containerType,
    accepted: inv.accepted, readonly: inv.readonly,
  });
  const saved = inv.items.map((it) => ({ it, col: it.col, row: it.row, rotated: it.rotated }));
  for (const s of saved) {
    const fit = findFirstFit(next, s.it, { rotate: true });
    if (!fit) {
      for (const r of saved) {
        r.it.col = r.col;
        r.it.row = r.row;
        r.it.rotated = r.rotated;
      }
      return null;
    }
    if (!next.items.includes(s.it)) next.items.push(s.it);
  }
  return next;
}

/**
 * 把一件物品装上身。
 * @param {object} world 运行时世界（读 player）
 * @param {string} slotType SLOT.*
 * @param {object} item 已经装备进 gear.slots 的物品实例
 * @returns {{ok:boolean, reason:string, weaponIndex?:number, viewmodel?:boolean}}
 */
export function applyLiveEquip(world, slotType, item) {
  const p = world && world.player;
  if (!p || !item) return { ok: false, reason: LIVE_REASON.UNKNOWN_ITEM };
  const id = item.id;

  if (slotType === SLOT.PRIMARY || slotType === SLOT.SECONDARY || slotType === SLOT.SIDEARM) {
    const def = WEAPONS[id] || ITEMS[id];
    if (!def || !def.magSize) return { ok: false, reason: LIVE_REASON.UNKNOWN_ITEM };
    const index = slotType === SLOT.PRIMARY ? 0 : slotType === SLOT.SECONDARY ? 1 : 2;
    const old = p.weapons[index];
    const next = createWeaponState(def);
    const list = ammoIdsForWeapon(def.id, WEAPONS);
    next.ammoId = old && list.includes(old.ammoId) ? old.ammoId : (def.ammoItem || list[0] || null);
    p.weapons[index] = next;
    return { ok: true, reason: LIVE_REASON.OK, weaponIndex: index, viewmodel: index === p.weaponIndex };
  }

  if (slotType === SLOT.HELMET || slotType === SLOT.ARMOR) {
    const def = ARMORS[id];
    if (!def) return { ok: false, reason: LIVE_REASON.UNKNOWN_ITEM };
    if (slotType === SLOT.HELMET) {
      p.helmetDef = def;
      p.helmet = def.armor || 0;
      p.maxHelmet = def.armor || 0;
      p.helmetLevel = def.level || 0;
    } else {
      p.armorDef = def;
      p.armor = def.armor || 0;
      p.maxArmor = def.armor || 0;
      p.armorLevel = def.level || 0;
    }
    return { ok: true, reason: LIVE_REASON.OK };
  }

  if (slotType === SLOT.MELEE) {
    const def = MELEE[id] || ITEMS[id];
    if (!def) return { ok: false, reason: LIVE_REASON.UNKNOWN_ITEM };
    p.meleeDef = def;
    p.meleeCd = 0;
    return { ok: true, reason: LIVE_REASON.OK };
  }

  if (slotType === SLOT.BACKPACK) {
    const def = BACKPACKS[id];
    if (!def || !def.grid) return { ok: false, reason: LIVE_REASON.UNKNOWN_ITEM };
    const next = regrid(p.inventory, def.grid.cols, def.grid.rows);
    if (!next) return { ok: false, reason: LIVE_REASON.NO_SPACE };
    p.inventory = next;
    p.backpackDef = def;
    return { ok: true, reason: LIVE_REASON.OK, regrid: 'backpack' };
  }

  if (slotType === SLOT.RIG) {
    const def = RIGS[id];
    if (!def) return { ok: false, reason: LIVE_REASON.UNKNOWN_ITEM };
    const size = rigSizeFor(id);
    const next = regrid(p.extraContainers[0], size.cols, size.rows);
    if (!next) return { ok: false, reason: LIVE_REASON.NO_SPACE };
    p.extraContainers[0] = next;
    p.rigDef = def;
    return { ok: true, reason: LIVE_REASON.OK, regrid: 'rig' };
  }

  return { ok: false, reason: LIVE_REASON.UNKNOWN_SLOT };
}

/** 卸下：把战斗数值回落到「无」档（物品本身由 unequipSlot 放进容器）。 */
export function applyLiveUnequip(world, slotType) {
  const p = world && world.player;
  if (!p) return { ok: false, reason: LIVE_REASON.UNKNOWN_SLOT };
  if (slotType === SLOT.HELMET || slotType === SLOT.ARMOR) {
    const none = ARMORS.none;
    if (slotType === SLOT.HELMET) {
      p.helmetDef = none; p.helmet = 0; p.maxHelmet = 0; p.helmetLevel = 0;
    } else {
      p.armorDef = none; p.armor = 0; p.maxArmor = 0; p.armorLevel = 0;
    }
    return { ok: true, reason: LIVE_REASON.OK };
  }
  if (slotType === SLOT.MELEE) {
    p.meleeDef = null;
    return { ok: true, reason: LIVE_REASON.OK };
  }
  // 武器槽不允许卸到"空手"：至少保留当前武器状态，避免 HUD / 开火路径拿到 null。
  return { ok: true, reason: LIVE_REASON.OK };
}
