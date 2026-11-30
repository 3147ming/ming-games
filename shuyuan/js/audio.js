/* ========== audio.js — Web Audio 合成音效（无外部音频，默认关闭） ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};
  var ctx = null, enabled = false;

  function ensure() {
    if (ctx) return ctx;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { ctx = null; }
    return ctx;
  }

  // 单个振荡器音符
  function tone(freq, dur, type, gain, when, slideTo) {
    if (!ctx) return;
    var t0 = ctx.currentTime + (when || 0);
    var osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain || .16, t0 + .012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + dur + .02);
  }

  // 噪声脉冲（用于墨爆、震屏）
  function noise(dur, gain, when) {
    if (!ctx) return;
    var len = Math.floor(ctx.sampleRate * dur);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf;
    g.gain.setValueAtTime(gain || .12, ctx.currentTime + (when || 0));
    g.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + (when || 0) + dur);
    src.connect(g); g.connect(ctx.destination);
    src.start(ctx.currentTime + (when || 0));
  }

  var patterns = {
    click:    function () { tone(520, .07, 'triangle', .10); },
    page:     function () { noise(.12, .07); tone(300, .1, 'sine', .05, 0, 220); },
    attack:   function () { tone(180, .16, 'sawtooth', .14, 0, 90); noise(.1, .08); },
    hit:      function () { noise(.16, .18); tone(90, .2, 'square', .1, 0, 55); },
    talisman: function () { tone(660, .22, 'sine', .13, 0, 1320); tone(880, .26, 'triangle', .08, .05); },
    heal:     function () { tone(440, .3, 'sine', .12, 0, 880); tone(660, .3, 'sine', .07, .08); },
    bell:     function () { tone(523, .9, 'sine', .16); tone(784, .7, 'sine', .09, .02); tone(1046, .6, 'sine', .05, .04); },
    item:     function () { tone(720, .12, 'triangle', .12); tone(960, .16, 'triangle', .1, .1); },
    win:      function () { [523, 659, 784, 1046].forEach(function (f, i) { tone(f, .4, 'sine', .12, i * .13); }); },
    lose:     function () { [392, 330, 262].forEach(function (f, i) { tone(f, .5, 'triangle', .12, i * .18); }); },
    unlock:   function () { tone(392, .18, 'sine', .12); tone(587, .22, 'sine', .12, .14); tone(784, .3, 'sine', .12, .28); }
  };

  var Audio = {
    init: function () {
      enabled = !!(Z.save && Z.save.getSound());
      if (enabled) ensure();
    },
    isOn: function () { return enabled; },
    setOn: function (v) {
      enabled = !!v;
      if (Z.save) Z.save.setSound(enabled);
      if (enabled) { ensure(); if (ctx && ctx.state === 'suspended') ctx.resume(); this.play('click'); }
    },
    /** 播放音效；未开启时静默返回 */
    play: function (name) {
      if (!enabled) return;
      if (!ctx) ensure();
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume();
      var p = patterns[name] || patterns.click;
      try { p(); } catch (e) {}
    }
  };

  Z.audio = Audio;

})(window);
