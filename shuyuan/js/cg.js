/* ========== cg.js — 全屏动画CG播放器（章节过场 / 结局） ==========
   依赖 Z.art。全屏 canvas 覆盖层，带镜头推近、光晕、粒子、标题浮现。
   api: Z.cg.playChapter(index, onDone) / playEnding(kind, onDone) / stop() */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  var CG = {
    canvas: null, ctx: null, w: 0, h: 0, dpr: 1,
    raf: 0, running: false, t0: 0, t: 0,
    mode: null, key: null, data: null, onDone: null,
    doneFired: false, skipped: false
  };

  function ensureCanvas() {
    if (CG.canvas) return CG.canvas;
    var c = document.createElement('canvas');
    c.id = 'cg-canvas';
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:8;display:none';
    var app = document.getElementById('app');
    (app || document.body).appendChild(c);
    CG.canvas = c; CG.ctx = c.getContext('2d');
    return c;
  }

  function resize() {
    if (!CG.canvas) return;
    CG.dpr = Math.min(root.devicePixelRatio || 1, 2);
    CG.w = CG.canvas.clientWidth; CG.h = CG.canvas.clientHeight;
    CG.canvas.width = Math.floor(CG.w * CG.dpr);
    CG.canvas.height = Math.floor(CG.h * CG.dpr);
    CG.ctx.setTransform(CG.dpr, 0, 0, CG.dpr, 0, 0);
  }

  function rgba(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  // 镜头缓动
  function ease(p) { return p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; }

  function frame(ts) {
    if (!CG.running) return;
    if (!CG.t0) CG.t0 = ts;
    CG.t = (ts - CG.t0) / 1000;
    var dur = CG.data && CG.data.duration ? CG.data.duration : 4.2;
    var p = Math.min(1, CG.t / dur);
    draw(CG.t, p);
    if (p >= 1 && !CG.doneFired) { CG.doneFired = true; finish(); return; }
    CG.raf = requestAnimationFrame(frame);
  }

  // ===== 多镜头分镜：每章由 3 个机位组成（全景推近→焦点特写→拉回）=====
  function buildShots(mode, key) {
    if (mode === 'chapter') {
      // 每章的视觉焦点不同，特写机位推向各自母题
      var f = {
        library: { x: .58, y: .36 }, // 格窗与月
        hall: { x: .5, y: .56 },    // 无面学子
        pool: { x: .3, y: .52 },    // 石碑
        bell: { x: .5, y: .48 },    // 巨钟
        study: { x: .3, y: .66 },   // 灶火
        well: { x: .5, y: .64 }     // 井口星图
      }[key] || { x: .5, y: .5 };
      return [
        { dur: 1.7, x0: .5, y0: .5, z0: 1.16, x1: .5, y1: .5, z1: 1.0 },
        { dur: 1.6, x0: .5, y0: .5, z0: 1.0, x1: f.x, y1: f.y, z1: 1.52, tint: '#b23a2f', ta: .05 },
        { dur: 1.3, x0: f.x, y0: f.y, z0: 1.52, x1: .5, y1: .5, z1: 1.06 }
      ];
    }
    return [
      { dur: 1.6, x0: .5, y0: .48, z0: 1.2, x1: .5, y1: .5, z1: 1.0 },
      { dur: 2.0, x0: .5, y0: .5, z0: 1.0, x1: .5, y1: .54, z1: 1.2, tint: '#b23a2f', ta: .04 }
    ];
  }
  function lerp(a, b, p) { return a + (b - a) * p; }
  function shotAt(t) {
    var shots = CG.shots || [{ dur: 99, x0: .5, y0: .5, z0: 1, x1: .5, y1: .5, z1: 1 }];
    var acc = 0;
    for (var i = 0; i < shots.length; i++) {
      if (t < acc + shots[i].dur || i === shots.length - 1) {
        return { s: shots[i], idx: i, local: Math.min(1, Math.max(0, (t - acc) / shots[i].dur)) };
      }
      acc += shots[i].dur;
    }
    return { s: shots[0], idx: 0, local: 0 };
  }
  // 镜头变换：把焦点 (fx,fy) 平移到画面中心并缩放
  function camera(g, w, h, z, fx, fy) {
    var px = (.5 - fx) * w * z, py = (.5 - fy) * h * z;
    g.translate(w / 2 + px, h / 2 + py); g.scale(z, z); g.translate(-w / 2, -h / 2);
  }

  function draw(t, p) {
    var g = CG.ctx, w = CG.w, h = CG.h;
    if (!g || !Z.art) return;
    var cur = shotAt(t), s = cur.s, lp = ease(cur.local);

    g.save();
    g.clearRect(0, 0, w, h);
    g.save();
    // 应用本镜头运镜
    camera(g, w, h, lerp(s.z0, s.z1, lp), lerp(s.x0, s.x1, lp), lerp(s.y0, s.y1, lp));
    // 底层插画
    if (CG.mode === 'chapter') Z.art.scene(CG.key, g, w, h, t);
    else if (CG.mode === 'ending') Z.art.ending(CG.key, g, w, h, t);
    g.restore();
    // 章节专属视觉母题（在镜头坐标系内、插画之上）
    if (CG.mode === 'chapter') drawMotif(g, w, h, t, CG.key);
    // 镜头专属色调（弦月般的朱砂晕，只在镜头中段显现）
    if (s.tint) {
      g.fillStyle = rgba(s.tint, s.ta * Math.sin(cur.local * Math.PI));
      g.fillRect(0, 0, w, h);
    }
    // 镜头切换的极淡暗场（模拟剪辑）
    if (cur.idx > 0) {
      var edge = Math.min(cur.local, 1 - cur.local);
      if (edge < .1) { g.fillStyle = rgba('#080605', .3 * (1 - edge / .1)); g.fillRect(0, 0, w, h); }
    }
    g.restore();

    // 顶部/底部压暗（文字可读）——加深中段过渡，确保描述文字不被插画吞没
    var sh = g.createLinearGradient(0, 0, 0, h);
    sh.addColorStop(0, 'rgba(8,6,5,.86)');
    sh.addColorStop(.3, 'rgba(8,6,5,.12)');
    sh.addColorStop(.58, 'rgba(8,6,5,.28)');
    sh.addColorStop(.78, 'rgba(8,6,5,.62)');
    sh.addColorStop(1, 'rgba(8,6,5,.94)');
    g.fillStyle = sh; g.fillRect(0, 0, w, h);
    // 暗角
    var vg = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .3, w / 2, h / 2, Math.max(w, h) * .72);
    vg.addColorStop(0, 'rgba(8,6,5,0)');
    vg.addColorStop(1, 'rgba(8,6,5,.55)');
    g.fillStyle = vg; g.fillRect(0, 0, w, h);

    // 墨迹粒子
    drawInkParticles(g, w, h, t);

    // 结局专属动态演出（在文字之下、插画之上）
    if (CG.mode === 'ending') drawEndingMotif(g, w, h, t, CG.key);

    // 文字层
    if (CG.mode === 'chapter') drawChapterText(g, w, h, t, p);
    else if (CG.mode === 'ending') drawEndingText(g, w, h, t, p);

    // 全屏淡入（前 300ms）
    if (t < .3) { g.fillStyle = rgba('#0e0b09', 1 - t / .3); g.fillRect(0, 0, w, h); }
  }

  function drawInkParticles(g, w, h, t) {
    for (var i = 0; i < 22; i++) {
      var seed = i * 3.7;
      var x = (Math.sin(seed) * .5 + .5) * w + Math.sin(t * .6 + i) * 12;
      var y = ((Math.cos(seed * 1.3) * .5 + .5) * h + t * (5 + (i % 4) * 3)) % h;
      var r = 1 + (i % 3);
      g.fillStyle = rgba(i % 4 === 0 ? '#b23a2f' : '#e8c07a', .08 + (i % 5) * .025);
      g.beginPath(); g.arc(x, y, r, 0, 6.284); g.fill();
    }
  }

  // 章节视觉母题：随章节变化的动态前景，强化"这一章"的记忆点
  function drawMotif(g, w, h, t, key) {
    g.save();
    if (key === 'library') {
      // 翻飞的书页
      for (var i = 0; i < 8; i++) {
        var x = ((Math.sin(i * 4.1) * .5 + .5) * w + Math.sin(t * .8 + i) * w * .05);
        var y = ((i / 8) * h + t * (14 + i * 2)) % (h * 1.1) - h * .05;
        g.save(); g.translate(x, y); g.rotate(Math.sin(t + i) * .9);
        g.fillStyle = rgba('#d8cbb0', .22);
        g.beginPath(); g.moveTo(-9, -6); g.lineTo(9, -6); g.lineTo(9, 7); g.lineTo(-7, 5); g.closePath(); g.fill();
        g.restore();
      }
    } else if (key === 'pool') {
      // 上浮的墨滴与晕开的墨圈
      for (var m = 0; m < 7; m++) {
        var mx = w * (.3 + Math.sin(m * 3) * .3 + .5);
        var my = h - ((t * 24 + m * 60) % (h * .8));
        var r = 3 + (m % 3) * 2;
        g.fillStyle = rgba('#3d4950', .28);
        g.beginPath(); g.arc(mx, my, r, 0, 6.284); g.fill();
      }
    } else if (key === 'bell') {
      // 扩散的声波环
      for (var b = 0; b < 3; b++) {
        var br = ((t * 80 + b * 110) % 340);
        g.strokeStyle = rgba('#e8c07a', .16 * (1 - br / 340)); g.lineWidth = 1.5;
        g.beginPath(); g.arc(w * .5, h * .48, br, 0, 6.284); g.stroke();
      }
    } else if (key === 'hall' || key === 'study') {
      // 飘落的纸灰
      for (var p = 0; p < 10; p++) {
        var px = ((Math.sin(p * 2.7) * .5 + .5) * w + Math.sin(t * .6 + p) * 14);
        var py = ((p / 10) * h + t * (10 + p % 4 * 3)) % (h * 1.05);
        g.fillStyle = rgba(p % 3 === 0 ? '#b23a2f' : '#d8cbb0', .18);
        g.fillRect(px, py, 3, 4);
      }
    } else if (key === 'well') {
      // 星轨：缓慢旋转的星点
      g.save(); g.translate(w * .5, h * .5); g.rotate(t * .06);
      for (var s = 0; s < 12; s++) {
        var a = s / 12 * 6.284, rr = h * (.28 + (s % 3) * .07);
        var sx = Math.cos(a) * rr, sy = Math.sin(a) * rr * .8;
        var tw = .5 + .5 * Math.sin(t * 3 + s);
        g.fillStyle = rgba('#e8c07a', .25 + tw * .35);
        g.beginPath(); g.arc(sx, sy, 1.5 + tw, 0, 6.284); g.fill();
      }
      g.restore();
    }
    g.restore();
  }

  function alphaPhase(t, start, dur) {
    if (t < start) return 0;
    if (t > start + dur) return 1;
    return (t - start) / dur;
  }

  function drawChapterText(g, w, h, t, p) {
    var d = CG.data || {};
    g.textAlign = 'center';
    // 时辰
    var a1 = ease(alphaPhase(t, .3, .7));
    g.fillStyle = rgba('#b23a2f', a1);
    g.font = (Math.max(12, w * .034)) + 'px "Songti SC",SimSun,serif';
    g.fillText(d.hour || '', w / 2, h * .2);
    // 地点（大字，字距）
    var a2 = ease(alphaPhase(t, .55, .9));
    g.font = (Math.max(26, w * .085)) + 'px "Songti SC",SimSun,serif';
    var place = d.place || '';
    var chars = place.split('');
    var cw = w * .095, startX = w / 2 - (chars.length - 1) * cw / 2;
    g.shadowColor = 'rgba(6,4,3,.9)'; g.shadowBlur = 12;
    chars.forEach(function (c, i) {
      var ay = h * .32 + (1 - ease(alphaPhase(t, .55 + i * .08, .7))) * 14;
      g.fillStyle = rgba('#f0cf8a', a2);
      g.fillText(c, startX + i * cw, ay);
    });
    g.shadowColor = 'transparent'; g.shadowBlur = 0;
    // 朱砂细线分隔
    var lw = w * .16 * a2;
    g.fillStyle = rgba('#b23a2f', a2 * .7);
    g.fillRect(w / 2 - lw / 2, h * .38, lw, 1.4);
    // 描述（两行，带阴影确保可读）
    var a3 = ease(alphaPhase(t, 1.15, .9));
    g.font = (Math.max(13, w * .036)) + 'px "Songti SC",SimSun,serif';
    g.shadowColor = 'rgba(6,4,3,.95)'; g.shadowBlur = 8; g.shadowOffsetY = 2;
    g.fillStyle = rgba('#f0e4c8', a3);
    var lines = (d.desc || '').split('\n');
    lines.forEach(function (ln, i) { g.fillText(ln, w / 2, h * .715 + i * h * .046); });
    g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
    // 跳过提示
    if (t > 1.8) {
      g.fillStyle = rgba('#6f7f86', .6);
      g.font = (Math.max(11, w * .029)) + 'px "Songti SC",SimSun,serif';
      g.fillText('轻触继续  ›', w / 2, h * .92);
    }
  }

  // 结局专属演出：三结局各有不同的收尾仪式
  function drawEndingMotif(g, w, h, t, kind) {
    g.save();
    if (kind === 'burn') {
      // 焚书：漫天飞灰与上升的火舌
      for (var i = 0; i < 40; i++) {
        var ax = ((Math.sin(i * 3.3) * .5 + .5) * w + Math.sin(t * 1.1 + i) * 16);
        var ay = (h - ((t * (30 + (i % 5) * 12) + i * 37) % (h * 1.2))) % h;
        var sz = 1.5 + (i % 4);
        g.fillStyle = rgba(i % 3 === 0 ? '#b23a2f' : '#e8c07a', .25 + (i % 6) * .08);
        g.fillRect(ax, ay, sz, sz);
      }
      // 底部火光呼吸
      g.fillStyle = rgba('#b23a2f', .1 + .08 * Math.sin(t * 4));
      g.fillRect(0, h * .7, w, h * .3);
    } else if (kind === 'seal') {
      // 镇妖：三道封印锁链收紧，符阵旋转
      var cx = w * .5, cy = h * .62;
      g.save(); g.translate(cx, cy); g.rotate(t * .15);
      g.strokeStyle = rgba('#e8c07a', .3); g.lineWidth = 1;
      g.beginPath(); g.arc(0, 0, h * .22, 0, 6.284); g.stroke();
      for (var s = 0; s < 8; s++) {
        var a = s / 8 * 6.284;
        var sx = Math.cos(a) * h * .22, sy = Math.sin(a) * h * .22;
        g.save(); g.translate(sx, sy); g.rotate(a);
        g.fillStyle = rgba('#b23a2f', .5);
        g.fillRect(-3, -7, 6, 14);
        g.restore();
      }
      g.restore();
      // 锁链收紧（随进度靠近中心）
      for (var c = 0; c < 3; c++) {
        var ang = -Math.PI / 2 + (c - 1) * .8;
        var reach = h * (.3 - .12 * Math.min(1, t / 3));
        g.strokeStyle = rgba('#e8c07a', .35); g.lineWidth = 2;
        g.setLineDash([5, 4]);
        g.beginPath(); g.moveTo(cx, cy);
        g.lineTo(cx + Math.cos(ang) * reach, cy + Math.sin(ang) * reach);
        g.stroke(); g.setLineDash([]);
      }
    } else if (kind === 'live') {
      // 共生：两道影子随呼吸靠近，桥接的微光
      var breathe = .5 + .5 * Math.sin(t * 1.4);
      var lx = w * (.42 + breathe * .03), rx = w * (.58 - breathe * .03);
      g.strokeStyle = rgba('#e8c07a', .2 + breathe * .2); g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(lx, h * .72); g.quadraticCurveTo(w * .5, h * .6, rx, h * .72); g.stroke();
      for (var d = 0; d < 6; d++) {
        var dx = lerp(lx, rx, d / 5), dy = h * .72 - Math.sin(d / 5 * Math.PI) * h * .09;
        g.fillStyle = rgba('#e8c07a', .3 + breathe * .3);
        g.beginPath(); g.arc(dx, dy, 2, 0, 6.284); g.fill();
      }
    }
    g.restore();
  }

  function drawEndingText(g, w, h, t, p) {
    var d = CG.data || {};
    g.textAlign = 'center';
    var a1 = ease(alphaPhase(t, .3, .9));
    // 印章式大字
    g.fillStyle = rgba('#b23a2f', a1);
    g.font = 'bold ' + (Math.max(34, w * .12)) + 'px "Songti SC",SimSun,serif';
    g.fillText(d.seal || '終', w / 2, h * .38 + (1 - a1) * 20);
    // 结局名
    var a2 = ease(alphaPhase(t, .7, .8));
    g.fillStyle = rgba('#e8c07a', a2);
    g.font = (Math.max(22, w * .062)) + 'px "Songti SC",SimSun,serif';
    g.fillText(d.title || '', w / 2, h * .52);
  }

  function finish() {
    CG.skipped = false;
    stop();
    var cb = CG.onDone; CG.onDone = null;
    if (cb) cb(CG.skipped);
  }

  function stop() {
    CG.running = false;
    if (CG.raf) cancelAnimationFrame(CG.raf);
    CG.raf = 0;
    if (CG.canvas) CG.canvas.style.display = 'none';
    CG.mode = null; CG.key = null; CG.data = null; CG.shots = null;
    if (Z.ui) Z.ui.showMainUI(true);
  }

  function begin(mode, key, data, duration, onDone) {
    var c = ensureCanvas();
    // 必须先显示再测量尺寸，否则 display:none 时 clientWidth 为 0
    c.style.display = 'block';
    resize();
    CG.mode = mode; CG.key = key; CG.data = data || {};
    CG.data.duration = duration;
    CG.shots = buildShots(mode, key);
    CG.onDone = onDone; CG.doneFired = false; CG.skipped = false;
    CG.t0 = 0; CG.t = 0;
    CG.running = true;
    CG.raf = requestAnimationFrame(frame);
    // 轻触跳过
    c.onclick = function () { if (Z.audio) Z.audio.play('click'); CG.skipped = true; finish(); };
  }

  var CHAPTER_KEYS = ['library', 'hall', 'pool', 'bell', 'study', 'well'];

  Z.cg = {
    playChapter: function (index, onDone) {
      var info = Z.CHAPTER_INFO && Z.CHAPTER_INFO[index];
      if (!info) { if (onDone) onDone(false); return; }
      begin('chapter', CHAPTER_KEYS[index] || 'library', {
        hour: info.hour, place: info.place, desc: info.desc
      }, 4.6, onDone);
    },
    playEnding: function (kind, onDone) {
      var d = Z.ENDINGS && Z.ENDINGS[kind];
      if (!d) { if (onDone) onDone(false); return; }
      // 三结局各有节奏：焚书悠长、镇妖庄重、共生舒缓
      var dur = kind === 'burn' ? 4.4 : (kind === 'seal' ? 4.0 : 3.8);
      begin('ending', kind, { seal: d.seal, title: d.title }, dur, onDone);
    },
    stop: stop,
    isPlaying: function () { return CG.running; }
  };

  root.addEventListener('resize', function () { if (CG.running) resize(); });

})(window);
