/* ========== data/enemies.js — 敌人（≥8，Boss 分阶段换招） ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  // sil: 用于战斗剪影的图标名；moves: 招式名数组；phase2/phase3: 阶段切换阈值与招式
  Z.ENEMIES = {
    shudu: {
      id: 'shudu', name: '书蠹', rank: '小妖', hp: 42, atk: 8, def: 2, mp: 6,
      icon: 'book', sil: 'book', desc: '蛀书成精，口吐墨屑。',
      moves: ['啃咬', '书页乱飞']
    },
    wumian: {
      id: 'wumian', name: '无面学子', rank: '游魂', hp: 78, atk: 13, def: 4, mp: 9,
      icon: 'scroll', sil: 'door', desc: '面容被墨涂去，只余一卷空白试卷。',
      moves: ['质问', '挥毫刺字']
    },
    moguai: {
      id: 'moguai', name: '墨怪', rank: '精怪', hp: 110, atk: 16, def: 6, mp: 12,
      icon: 'inkstone', sil: 'inkstone', desc: '墨池积怨所化，浑身流淌浓墨。',
      moves: ['泼墨', '沉污'],
      phase2: { at: .5, moves: ['墨浪翻涌', '浸染'], atkBonus: 3 }
    },
    zhiren: {
      id: 'zhiren', name: '纸人', rank: '纸魅', hp: 60, atk: 11, def: 3, mp: 8,
      icon: 'fu', sil: 'fu', desc: '剪纸为躯，风一吹便轻飘飘地逼近。',
      moves: ['纸刃', '贴在背后']
    },
    tongzhong: {
      id: 'tongzhong', name: '铜钟魈', rank: '器灵', hp: 140, atk: 18, def: 10, mp: 14,
      icon: 'bell', sil: 'bell', desc: '钟楼古钟成精，一响便震得心神摇曳。',
      moves: ['钟鸣', '撞钟'],
      phase2: { at: .5, moves: ['惊魂钟', '荡音'], atkBonus: 4 }
    },
    zaozhonghui: {
      id: 'zaozhonghui', name: '灶下灰', rank: '灰灵', hp: 88, atk: 14, def: 5, mp: 10,
      icon: 'lamp', sil: 'lamp', desc: '斋房灶底积灰，遇火即燃。',
      moves: ['扬灰', '余烬灼人']
    },
    shangui: {
      id: 'shangui', name: '山鬼', rank: '山祟', hp: 170, atk: 21, def: 8, mp: 16,
      icon: 'help', sil: 'well', desc: '山中精怪，被院主唤来守井。',
      moves: ['藤缠', '啸山'],
      phase2: { at: .5, moves: ['披萝带荔', '山崩'], atkBonus: 5 }
    },
    yuanshu: {
      id: 'yuanshu', name: '书院院主', rank: 'BOSS', boss: true, hp: 300, atk: 24, def: 12, mp: 30,
      icon: 'well', sil: 'well', desc: '古井之下，书院真正的主人。三度变身，步步紧逼。',
      moves: ['训诫', '掷砚', '墨海无边'],
      phase2: { at: .5, moves: ['朱批勾魂', '镇纸压顶', '书山倾覆'], atkBonus: 6, name: '院主·怒相' },
      phase3: { at: .25, moves: ['化鬼', '万卷归墟', '与我同在'], atkBonus: 10, name: '院主·山鬼真形' }
    }
  };

  Z.BATTLE_INTRO = {
    shudu: '书页窸窣，一只蛀书的小虫从书脊后钻出，口边还沾着墨。',
    wumian: '那学子转过身——脸上空空如也，只有一片被墨涂平的纸。',
    moguai: '墨池翻涌，一团浓墨立起，滴落的墨珠在地面蚀出细烟。',
    zhiren: '剪纸人齐齐抬头，纸面上用朱砂画着歪斜的笑脸。',
    tongzhong: '铜钟无风自鸣，钟口幽幽探出一张铜锈铸成的脸。',
    zaozhonghui: '灶灰忽地扬起，在半空聚成一张模糊的人形。',
    shangui: '井边雾气裂开，山鬼披着萝荔走出，眼中绿光荧荧。',
    yuanshu: '井水倒卷而上，院主端坐水幕之中：「你读了我的书，便得留下来。」'
  };

})(window);
