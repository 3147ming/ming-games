/* ========== engine.js — 游戏状态机 / 条件判定 / 效果应用 ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  var ACHIEVEMENTS = [
    { id: 'first_blood', name: '初战告捷', desc: '击退第一只书蠹' },
    { id: 'scholar', name: '博闻强识', desc: '解开第一道谜题' },
    { id: 'alchemist', name: '点石成金', desc: '完成第一次道具合成' },
    { id: 'night_owl', name: '通宵达旦', desc: '走到第四章' },
    { id: 'collector', name: '拾遗者', desc: '集齐三枚信物' },
    { id: 'ending_burn', name: '付之一炬', desc: '达成「焚书」结局' },
    { id: 'ending_seal', name: '镇妖定海', desc: '达成「镇妖」结局' },
    { id: 'ending_live', name: '与鬼谋皮', desc: '达成「共生」结局' }
  ];

  function initialState() {
    return {
      v: 1,
      chapter: 0,
      node: 'c1_gate',
      hp: 100, hpMax: 100,
      mp: 30, mpMax: 30,
      courage: 10, composure: 10,
      inventory: ['lantern', 'brush'],
      flags: {},
      once: [],
      visited: [],
      clues: 0,
      kills: 0,
      battles: 0,
      ending: null,
      playTime: 0,
      achievements: [],
      puzzleDone: [],
      chapterDone: [],
      hintLevel: {},
      lastChoice: null
    };
  }

  var Engine = {
    ACHIEVEMENTS: ACHIEVEMENTS,
    state: null,
    playStart: 0,

    /** 累计游玩秒数（跨存档恢复），由主循环每秒调用 */
    tickPlayTime: function () {
      var s = this.state; if (!s || s.ending) return;
      var now = Date.now();
      if (!this.playStart) this.playStart = now;
      var d = now - this.playStart;
      if (d >= 1000) {
        s.playTime = (s.playTime || 0) + Math.floor(d / 1000);
        this.playStart = now;
        // 每 30 秒轻量存档一次，避免频繁写盘
        if (s.playTime % 30 === 0) this.persist();
      }
    },
    /** 格式化游玩时长 */
    playTimeText: function () {
      var sec = (this.state && this.state.playTime) || 0;
      var m = Math.floor(sec / 60), ss = sec % 60;
      return m + '分' + (ss < 10 ? '0' : '') + ss + '秒';
    },

    newGame: function () {
      this.state = initialState();
      if (Z.save) Z.save.save(this.state);
      return this.state;
    },

    /** 从存档恢复；失败则开新局 */
    loadGame: function () {
      var s = Z.save ? Z.save.load() : null;
      this.state = s || initialState();
      return this.state;
    },

    persist: function () {
      if (this.state && Z.save) Z.save.save(this.state);
    },

    /** 条件判定：全部满足才通过。require 可为 null。 */
    check: function (req) {
      if (!req) return true;
      var s = this.state; if (!s) return false;
      if (req.item && s.inventory.indexOf(req.item) < 0) return false;
      if (req.notItem && s.inventory.indexOf(req.notItem) >= 0) return false;
      if (req.flag) {
        for (var k in req.flag) {
          if (Object.prototype.hasOwnProperty.call(req.flag, k) && s.flags[k] !== req.flag[k]) return false;
        }
      }
      if (req.once && s.once.indexOf(req.once) >= 0) return false;
      if (req.didOnce && s.once.indexOf(req.didOnce) < 0) return false;
      if (req.minClue != null && (s.clues || 0) < req.minClue) return false;
      if (req.minCourage != null && s.courage < req.minCourage) return false;
      if (req.minComposure != null && s.composure < req.minComposure) return false;
      if (req.minChapter != null && s.chapter < req.minChapter) return false;
      if (req.puzzle && s.puzzleDone.indexOf(req.puzzle) < 0) return false;
      if (req.achievement && s.achievements.indexOf(req.achievement) < 0) return false;
      return true;
    },

    /** 应用效果。返回变更摘要，供 UI 提示。 */
    apply: function (fx) {
      if (!fx || !this.state) return [];
      var s = this.state, notes = [];
      if (fx.hp) {
        s.hp = Math.max(0, Math.min(s.hpMax, s.hp + fx.hp));
        notes.push((fx.hp > 0 ? '心灯 +' : '心灯 ') + fx.hp);
      }
      if (fx.mp) {
        s.mp = Math.max(0, Math.min(s.mpMax, s.mp + fx.mp));
        notes.push((fx.mp > 0 ? '灵力 +' : '灵力 ') + fx.mp);
      }
      if (fx.hpMax) { s.hpMax += fx.hpMax; s.hp += fx.hpMax; notes.push('心灯上限 +' + fx.hpMax); }
      if (fx.mpMax) { s.mpMax += fx.mpMax; s.mp += fx.mpMax; notes.push('灵力上限 +' + fx.mpMax); }
      if (fx.courage) { s.courage += fx.courage; notes.push('胆识 +' + fx.courage); }
      if (fx.composure) { s.composure += fx.composure; notes.push('定力 +' + fx.composure); }
      if (fx.clue) { s.clues += fx.clue; notes.push('墨痕 +' + fx.clue); }
      if (fx.item && s.inventory.indexOf(fx.item) < 0) { s.inventory.push(fx.item); notes.push('获得道具'); }
      if (fx.removeItem) {
        var i = s.inventory.indexOf(fx.removeItem);
        if (i >= 0) { s.inventory.splice(i, 1); notes.push('失去道具'); }
      }
      if (fx.flag) { for (var k in fx.flag) if (Object.prototype.hasOwnProperty.call(fx.flag, k)) s.flags[k] = fx.flag[k]; }
      if (fx.once && s.once.indexOf(fx.once) < 0) s.once.push(fx.once);
      if (fx.puzzle && s.puzzleDone.indexOf(fx.puzzle) < 0) { s.puzzleDone.push(fx.puzzle); this.unlock('scholar'); }
      if (fx.achievement) this.unlock(fx.achievement);
      this.persist();
      return notes;
    },

    hasItem: function (id) { return this.state && this.state.inventory.indexOf(id) >= 0; },
    flag: function (k) { return this.state ? this.state.flags[k] : undefined; },
    setFlag: function (k, v) { if (this.state) { this.state.flags[k] = v; this.persist(); } },

    unlock: function (id) {
      if (!this.state || this.state.achievements.indexOf(id) >= 0) return false;
      var a = ACHIEVEMENTS.filter(function (x) { return x.id === id; })[0];
      if (!a) return false;
      this.state.achievements.push(id);
      if (Z.ui) Z.ui.toast('成就解锁 · ' + a.name, 2400);
      this.persist();
      return true;
    },

    visit: function (id) {
      if (!this.state) return;
      if (this.state.visited.indexOf(id) < 0) this.state.visited.push(id);
      this.state.node = id;
      this.persist();
    },

    /** 判定结局：由第五章关键选择 + 信物数决定 */
    resolveEnding: function () {
      var s = this.state;
      var choice = s.flags.finalChoice; // 'burn' | 'seal' | 'live'
      if (choice === 'burn') return 'burn';
      if (choice === 'live' || (choice === 'seal' && s.clues < 2)) return choice === 'live' ? 'live' : 'burn';
      return 'seal';
    }
  };

  Z.engine = Engine;

})(window);
