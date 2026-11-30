/* ========== save.js — localStorage 存档 / 设置 ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};
  var KEY = 'zgsy_save_v1';

  function safeGet(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { root.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function safeDel(k) { try { root.localStorage.removeItem(k); } catch (e) {} }

  var Save = {
    /** 保存完整游戏状态 */
    save: function (state) {
      if (!state) return false;
      var data = { v: 1, t: Date.now(), state: state };
      return safeSet(KEY, JSON.stringify(data));
    },

    /** 读取存档；无存档或版本不符返回 null */
    load: function () {
      var raw = safeGet(KEY);
      if (!raw) return null;
      try {
        var d = JSON.parse(raw);
        if (!d || d.v !== 1 || !d.state) return null;
        return d.state;
      } catch (e) { return null; }
    },

    has: function () { return !!safeGet(KEY); },

    /** 清档：删除存档与本周目临时进度 */
    clear: function () {
      safeDel(KEY);
      safeDel('zgsy_progress');
    },

    /** 存档时间（毫秒），无存档返回 0 */
    savedAt: function () {
      var raw = safeGet(KEY);
      if (!raw) return 0;
      try { return JSON.parse(raw).t || 0; } catch (e) { return 0; }
    },

    /* ---- 设置项（独立于存档，清档不清除） ---- */
    getSetting: function (name, def) {
      var v = safeGet('zgsy_' + name);
      return v === null ? def : v;
    },
    setSetting: function (name, v) { return safeSet('zgsy_' + name, String(v)); },
    getSound: function () { return this.getSetting('sound', '0') === '1'; },
    setSound: function (v) { this.setSetting('sound', v ? '1' : '0'); },
    getLowFx: function () { return this.getSetting('lowfx', '0') === '1'; },
    setLowFx: function (v) { this.setSetting('lowfx', v ? '1' : '0'); }
  };

  Z.save = Save;

})(window);
