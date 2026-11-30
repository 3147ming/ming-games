/* ========== data/items.js — 道具与合成配方 ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  Z.ITEMS = {
    lantern:   { id: 'lantern', name: '铜灯', icon: 'lamp', desc: '一盏旧铜灯，灯芯尚存余温。' },
    brush:     { id: 'brush', name: '毛笔', icon: 'brush', desc: '笔锋微秃，却沾着未干的朱砂味。' },
    zhusha:    { id: 'zhusha', name: '朱砂', icon: 'fu', desc: '一撮朱砂，画符必备。' },
    lampoil:   { id: 'lampoil', name: '灯油', icon: 'ink', desc: '半壶灯油，可续长明。' },
    fu:        { id: 'fu', name: '黄符', icon: 'fu', desc: '朱砂与毛笔所画，可镇邪祟。', craft: true },
    changming: { id: 'changming', name: '长明灯', icon: 'lamp', desc: '灯油注入铜灯，火光不再摇曳。', craft: true },
    paper:     { id: 'paper', name: '黄纸', icon: 'scroll', desc: '一叠黄纸，画符或抄经皆可用。' },
    ward:      { id: 'ward', name: '镇身符', icon: 'fu', desc: '黄纸蘸朱砂所制，可挡一次暗算。', craft: true },
    inkstone:  { id: 'inkstone', name: '古砚', icon: 'inkstone', desc: '砚底刻着「借墨还魂」四字。' },
    key:       { id: 'key', name: '铜钥', icon: 'lock', desc: '锈迹斑斑，似乎能开钟楼的锁。' },
    mirror:    { id: 'mirror', name: '残镜', icon: 'spark', desc: '半面铜镜，照人照鬼各不同。' },
    belltoy:   { id: 'belltoy', name: '小铜铃', icon: 'bell', desc: '铃舌已失，却仍能发出细响。' },
    hairpin:   { id: 'hairpin', name: '玉簪', icon: 'scroll', desc: '簪头刻着一个「同伴」的名字。', clue: true },
    tea:       { id: 'tea', name: '清茶', icon: 'lamp', desc: '一盏热茶，可平复心神（心灯 +25）。', use: { hp: 25 } },
    seal:      { id: 'seal', name: '院主印', icon: 'fu', desc: '朱文古印，是院主的信物。', clue: true },
    jade:      { id: 'jade', name: '半枚玉珏', icon: 'ink', desc: '与同伴那半枚本是一对。', clue: true },
    boneflute: { id: 'boneflute', name: '骨笛', icon: 'scroll', desc: '山鬼遗落的骨笛，吹声可召雾。', clue: true },
    map:       { id: 'map', name: '残图', icon: 'scroll', desc: '画着古井周围的星位。' }
  };

  // 合成：任选两件材料，顺序无关
  Z.RECIPES = [
    { a: 'zhusha', b: 'brush', result: 'fu', hint: '朱砂落于笔尖，可成一道黄符。' },
    { a: 'lampoil', b: 'lantern', result: 'changming', hint: '灯油续入铜灯，可燃长明。' },
    { a: 'paper', b: 'zhusha', result: 'ward', hint: '黄纸蘸朱砂，可画镇身之符。' }
  ];

  Z.findRecipe = function (x, y) {
    for (var i = 0; i < Z.RECIPES.length; i++) {
      var r = Z.RECIPES[i];
      if ((r.a === x && r.b === y) || (r.a === y && r.b === x)) return r;
    }
    return null;
  };

})(window);
