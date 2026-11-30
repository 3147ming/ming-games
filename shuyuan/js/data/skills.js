/* ========== data/skills.js — 符箓技能（≥6，各带独立 Canvas 表现） ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  // fx: inkBurst 墨爆 / halo 光晕 / shake 震屏 / rain 符雨 / beam 光柱
  Z.SKILLS = {
    zhusha: {
      id: 'zhusha', name: '朱砂点', icon: 'fu', cost: 6, power: 18,
      type: 'damage', fx: 'inkBurst', color: '#b23a2f',
      desc: '蘸朱砂一点，墨爆溅开，造成单体伤害。'
    },
    zhenhun: {
      id: 'zhenhun', name: '镇魂铃', icon: 'bell', cost: 9, power: 14,
      type: 'damage', fx: 'halo', color: '#e8c07a',
      desc: '铃声震荡，伤害敌人并短暂提升定力。',
      self: { composure: 2 }
    },
    zhaoyao: {
      id: 'zhaoyao', name: '照妖镜', icon: 'spark', cost: 12, power: 22,
      type: 'pierce', fx: 'beam', color: '#d8cbb0',
      desc: '镜光穿透，无视防御直照本相。', pierce: true
    },
    suodi: {
      id: 'suodi', name: '缩地符', icon: 'scroll', cost: 5, power: 6,
      type: 'evade', fx: 'afterimage', color: '#6f7f86',
      desc: '缩地成寸，闪避一击并恢复少量心灯。',
      self: { hp: 12 }, evade: true
    },
    huiqi: {
      id: 'huiqi', name: '回气诀', icon: 'lamp', cost: 0, power: 0,
      type: 'restore', fx: 'rise', color: '#e8c07a',
      desc: '静心回气，恢复 14 点灵力。',
      self: { mp: 14 }
    },
    randeng: {
      id: 'randeng', name: '燃灯咒', icon: 'lamp', cost: 15, power: 30,
      type: 'burn', fx: 'rain', color: '#b23a2f',
      desc: '燃灯为焰，符雨倾泻，造成高额伤害并震屏。',
      burn: 5, shake: true
    }
  };

  Z.SKILL_ORDER = ['zhusha', 'zhenhun', 'zhaoyao', 'suodi', 'huiqi', 'randeng'];

})(window);
