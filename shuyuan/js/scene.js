/* ========== scene.js — 场景区动态插画层 ==========
   用 art.js 持续绘制当前场景；怪物立绘层供战斗复用。
   api: Z.scene.set(key) / start() / stop() / setPaused() ;
        Z.scene.enemyCanvas(canvas, enemyId, opt) → 启动立绘动画 */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  var S = {
    canvas: null, ctx: null, w: 0, h: 0, dpr: 1,
    key: 'library', raf: 0, running: false, t0: 0,
    enemyRaf: 0, enemyCanvas: null, enemyId: null, enemyOpt: null
  };

  function resize(c, ctxObj) {
    var dpr = Math.min(root.devicePixelRatio || 1, 2);
    var w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    c.width = Math.floor(w * dpr); c.height = Math.floor(h * dpr);
    ctxObj.w = w; ctxObj.h = h; ctxObj.dpr = dpr;
    ctxObj.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function loop(ts) {
    if (!S.running) return;
    if (!S.t0) S.t0 = ts;
    var t = (ts - S.t0) / 1000;
    if (S.ctx && Z.art) Z.art.scene(S.key, S.ctx, S.w, S.h, t);
    S.raf = requestAnimationFrame(loop);
  }

  var Scene = {
    init: function () {
      S.canvas = document.getElementById('scene-canvas');
      if (!S.canvas) return;
      S.ctx = S.canvas.getContext('2d');
      resize(S.canvas, S);
      root.addEventListener('resize', function () { if (S.canvas) resize(S.canvas, S); });
    },
    set: function (key) {
      S.key = Z.art && Z.art.hasScene(key) ? key : 'library';
    },
    start: function () {
      if (!S.canvas || S.running) return;
      if (!S.ctx) this.init();
      if (!S.ctx) return;
      resize(S.canvas, S);
      S.running = true; S.t0 = 0;
      S.raf = requestAnimationFrame(loop);
    },
    stop: function () {
      S.running = false;
      if (S.raf) cancelAnimationFrame(S.raf);
      S.raf = 0;
    },
    setPaused: function (paused) {
      if (paused) this.stop(); else this.start();
    },

    /** 在给定 canvas 上持续绘制怪物立绘 */
    enemyCanvas: function (canvas, enemyId, opt) {
      if (S.enemyRaf) cancelAnimationFrame(S.enemyRaf);
      S.enemyCanvas = canvas; S.enemyId = enemyId; S.enemyOpt = opt || {};
      if (!canvas) return;
      var ctxObj = { w: 0, h: 0, dpr: 1, ctx: canvas.getContext('2d') };
      resize(canvas, ctxObj);
      var t0 = 0;
      function eloop(ts) {
        if (S.enemyCanvas !== canvas) return;
        if (!t0) t0 = ts;
        var t = (ts - t0) / 1000;
        var g = ctxObj.ctx;
        g.clearRect(0, 0, ctxObj.w, ctxObj.h);
        // 立绘放大：以画面中下方为锚点放大，令怪物更饱满
        g.save();
        var scale = 1.22;
        g.translate(ctxObj.w * .5, ctxObj.h * .58);
        g.scale(scale, scale);
        g.translate(-ctxObj.w * .5, -ctxObj.h * .58);
        if (Z.art) Z.art.enemy(S.enemyId, g, ctxObj.w, ctxObj.h, t, S.enemyOpt);
        g.restore();
        // 受击闪白叠层
        if (S.enemyOpt && S.enemyOpt.flash > 0) {
          g.globalCompositeOperation = 'source-atop';
          g.fillStyle = 'rgba(255,245,225,' + Math.min(.85, S.enemyOpt.flash) + ')';
          g.fillRect(0, 0, ctxObj.w, ctxObj.h);
          g.globalCompositeOperation = 'source-over';
          S.enemyOpt.flash -= .06;
        }
        S.enemyRaf = requestAnimationFrame(eloop);
      }
      S.enemyRaf = requestAnimationFrame(eloop);
    },
    stopEnemy: function () {
      if (S.enemyRaf) cancelAnimationFrame(S.enemyRaf);
      S.enemyRaf = 0; S.enemyCanvas = null;
    }
  };

  Z.scene = Scene;

  // 页面隐藏时暂停
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { Scene.stop(); if (S.enemyRaf) { cancelAnimationFrame(S.enemyRaf); S.enemyRaf = 0; } }
    else { Scene.start(); }
  });

})(window);
