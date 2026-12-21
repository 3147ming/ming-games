/**
 * U2 新手教学（纯逻辑）：L2 三步引导卡判定 + H 级首次情境提示账本。
 *
 * 分层纪律：
 *   - 零 DOM / 零 localStorage / 零 rng：不读屏幕、不写盘、不消耗随机序；
 *   - 持久化由调用方（main.js）在学生卡关闭 / 提示首次触发后 scheduleSave(save)；
 *   - 文案与参数只在 config.js（TUTORIAL_CARDS / TUTORIAL_HINTS），这里只做判定。
 *
 * 老存档判定：save.stats.raids > 0 视为「已学过」——不再弹 3 张引导卡，
 * 但四条情境提示仍然是首次触发（老玩家第一次搜箱 / 受伤也能看到有用提示）。
 */
import { TUTORIAL_CARDS, TUTORIAL_HINTS } from './config.js';

const CARD_COUNT = TUTORIAL_CARDS.length;
const HINT_BY_KEY = new Map(TUTORIAL_HINTS.map((h) => [h.key, h]));

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** 只读盘面：不信任脏档，缺字段按默认（未完成 / 未触发）处理。 */
function readFlags(save) {
  const flags = save && typeof save === 'object' && isObj(save.flags) ? save.flags : null;
  if (!flags) return { tutorialDone: false, hints: {} };
  return {
    tutorialDone: flags.tutorialDone === true,
    hints: isObj(flags.hints) ? flags.hints : {},
  };
}

/** 写路径：确保 save.flags / flags.hints 结构合法后再落键。 */
function ensureFlags(save) {
  if (!save || typeof save !== 'object') return null;
  if (!isObj(save.flags)) save.flags = { tutorialDone: false, hints: {} };
  if (!isObj(save.flags.hints)) save.flags.hints = {};
  if (typeof save.flags.tutorialDone !== 'boolean') save.flags.tutorialDone = false;
  return save.flags;
}

/**
 * 是否该弹 3 张引导卡。
 * 新档（未读完且没打过一局）→ true；读完了 / 老档（raids > 0）→ false。
 * @param {object} save 存档
 * @returns {boolean}
 */
export function shouldShowCards(save) {
  const raids = Number(save && save.stats && save.stats.raids);
  if (Number.isFinite(raids) && raids > 0) return false;
  const flags = readFlags(save);
  return !flags.tutorialDone;
}

/**
 * 取第 index 张卡（顺序固定 search → fight → extract）。
 * 越界 / 非整数 / 负数返回 null。
 * @param {number} index 下标
 * @returns {?object}
 */
export function cardAt(index) {
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= CARD_COUNT) return null;
  return TUTORIAL_CARDS[i];
}

/**
 * 学生卡已全部关闭（或跳过）：置 tutorialDone = true，返回同一个 save 供调用方 scheduleSave。
 * 已知的 hints 账本原样保留 —— 看过引导不代表情境提示已经出现过。
 * @param {object} save 存档
 * @returns {object} 需要落盘的 save
 */
export function dismissCards(save) {
  const flags = ensureFlags(save);
  if (!flags) return save;
  flags.tutorialDone = true;
  return save;
}

/**
 * 首次触发某条 H 级情境提示：返回 true 并把 key 写进 flags.hints；已触发返回 false。
 * 未知 key 直接抛错（防止触发点拼错 key 却静默吞掉）。
 * @param {string} key TUTORIAL_HINTS 中的 key
 * @param {object} save 存档
 * @returns {boolean} 本次是否首次触发
 */
export function fireHint(key, save) {
  if (!HINT_BY_KEY.has(key)) throw new Error(`Unknown tutorial hint key: ${String(key)}`);
  const flags = ensureFlags(save);
  if (!flags) throw new Error('fireHint requires a valid save object');
  if (flags.hints[key] === true) return false;
  flags.hints[key] = true;
  return true;
}

/**
 * 取某条情境提示的文案（纯字符串，唯一来源 config.TUTORIAL_HINTS）。
 * @param {string} key 提示 key
 * @returns {string}
 */
export function hintText(key) {
  const def = HINT_BY_KEY.get(key);
  if (!def) throw new Error(`Unknown tutorial hint key: ${String(key)}`);
  return String(def.text);
}

/**
 * 取某条情境提示的展示时长（ms，config 里的 2400）。
 * @param {string} key 提示 key
 * @returns {number}
 */
export function hintMs(key) {
  const def = HINT_BY_KEY.get(key);
  if (!def) throw new Error(`Unknown tutorial hint key: ${String(key)}`);
  return Number(def.ms) > 0 ? Number(def.ms) : 2400;
}
