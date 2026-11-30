/* ========== art.js — 程序化插画库（Canvas 2D） ==========
   6 章场景 / 8 怪物立绘 / 3 结局CG，全部相对坐标，四色系。
   api: Z.art.scene(key,g,w,h,t) / enemy(key,g,w,h,t,opt) / ending(key,g,w,h,t) */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  var C = {
    ink: '#0e0b09', ink2: '#1b1410', cinnabar: '#b23a2f', cinnabarD: '#7d281f',
    candle: '#e8c07a', candleD: '#a98a52', slate: '#6f7f86', slateD: '#3d4950',
    paper: '#d8cbb0'
  };

  /* ---------- 绘图工具 ---------- */
  function rgba(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  function grad(g, x0, y0, x1, y1, stops) {
    var gr = g.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(function (s) { gr.addColorStop(s[0], s[1]); });
    return gr;
  }
  function glow(g, x, y, r, color, a0) {
    var gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, rgba(color, a0 == null ? .5 : a0));
    gr.addColorStop(.5, rgba(color, (a0 == null ? .5 : a0) * .28));
    gr.addColorStop(1, rgba(color, 0));
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.284); g.fill();
  }
  function poly(g, pts, fill, stroke, lw) {
    g.beginPath();
    pts.forEach(function (p, i) { i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); });
    g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw || 1; g.stroke(); }
  }
  function line(g, x0, y0, x1, y1, color, lw) {
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1);
    g.strokeStyle = color; g.lineWidth = lw || 1; g.stroke();
  }
  function rect(g, x, y, w, h, fill) { g.fillStyle = fill; g.fillRect(x, y, w, h); }
  function ellipse(g, cx, cy, rx, ry, fill, stroke, lw) {
    g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 6.284);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw || 1; g.stroke(); }
  }
  function arc(g, cx, cy, r, a0, a1, fill, stroke, lw) {
    g.beginPath(); g.arc(cx, cy, r, a0, a1);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw || 1; g.stroke(); }
  }
  // 稳定伪随机（不依赖 Math.random，动画不抖动）
  function hn(n) { var s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); }
  // 火焰：多层跳动三角
  function flame(g, x, y, s, t, ph) {
    var flick = Math.sin(t * 7 + ph) * .12 + Math.sin(t * 13 + ph * 2) * .08;
    var hh = s * (1 + flick);
    glow(g, x, y - hh * .4, s * 2.2, C.candle, .34);
    poly(g, [[x - s * .42, y], [x, y - hh], [x + s * .42, y]], rgba(C.cinnabar, .82));
    poly(g, [[x - s * .22, y], [x, y - hh * .74], [x + s * .22, y]], rgba(C.candle, .92));
    ellipse(g, x, y, s * .5, s * .14, rgba(C.candleD, .5));
  }
  // 光柱
  function shaft(g, x0, y0, x1, y1, w0, w1, color, a) {
    poly(g, [[x0 - w0, y0], [x0 + w0, y0], [x1 + w1, y1], [x1 - w1, y1]], rgba(color, a));
  }
  // 尘埃粒子
  function dust(g, w, h, t, n, color, a) {
    for (var i = 0; i < n; i++) {
      var x = hn(i * 3.1) * w + Math.sin(t * .4 + i) * 8;
      var y = ((hn(i * 7.7) * h + t * (6 + hn(i) * 10)) % h);
      var r = .6 + hn(i * 2.3) * 1.6;
      g.fillStyle = rgba(color, a * (.3 + hn(i * 5) * .7));
      g.beginPath(); g.arc(x, y, r, 0, 6.284); g.fill();
    }
  }
  // 月
  function moon(g, x, y, r, t) {
    glow(g, x, y, r * 4, C.candle, .16);
    ellipse(g, x, y, r, r, rgba(C.candle, .9));
    ellipse(g, x - r * .35, y - r * .2, r * .78, r * .78, rgba(C.candleD, .25));
  }
  // 夜空通用底
  function sky(g, w, h, t, top, bot, starN) {
    g.fillStyle = grad(g, 0, 0, 0, h, [[0, top], [1, bot]]);
    g.fillRect(0, 0, w, h);
    if (starN) {
      for (var i = 0; i < starN; i++) {
        var x = hn(i * 9.3) * w, y = hn(i * 4.7) * h * .6;
        var tw = .3 + .5 * (.5 + .5 * Math.sin(t * 2 + i));
        g.fillStyle = rgba(C.candle, tw * .5);
        g.fillRect(x, y, 1.3, 1.3);
      }
    }
  }
  // 远山剪影
  function mountains(g, w, h, base, color, a) {
    poly(g, [[0, h], [0, base], [w * .18, base - h * .12], [w * .38, base + h * .02],
      [w * .6, base - h * .16], [w * .82, base - h * .03], [w, base - h * .1], [w, h]], rgba(color, a));
  }

  /* ---------- 中式建筑构件库（第四轮：从色块到建筑） ---------- */
  // 木梁/立柱：暗底 + 主体 + 高光边，营造立体感
  function beam(g, x0, y0, x1, y1, thick, a) {
    a = a == null ? .5 : a;
    line(g, x0, y0, x1, y1, rgba(C.ink, a * .95), thick + 2);
    line(g, x0, y0, x1, y1, rgba(C.slateD, a), thick);
    line(g, x0 - 1, y0 - thick * .3, x1 - 1, y1 - thick * .3, rgba(C.slate, a * .4), Math.max(1, thick * .22));
  }
  function pillar(g, x, yTop, yBot, bw, a) {
    a = a == null ? .5 : a;
    rect(g, x - bw / 2 - 1, yTop, bw + 2, yBot - yTop, rgba(C.ink, a));
    rect(g, x - bw / 2, yTop, bw, yBot - yTop, rgba(C.slateD, a * .9));
    rect(g, x - bw / 2, yTop, bw * .28, yBot - yTop, rgba(C.slate, a * .28));
    // 柱础
    rect(g, x - bw * .7, yBot - hClamp(yBot - yTop, 4), bw * 1.4, 4, rgba(C.slate, a * .5));
  }
  function hClamp(v, max) { return Math.min(max, Math.max(2, v * .06)); }
  // 飞檐：两端起翘的屋檐（中式屋顶的灵魂）
  function eave(g, cx, y, halfW, lift, a, color) {
    color = color || C.slateD;
    g.beginPath();
    g.moveTo(cx - halfW, y - lift);
    g.quadraticCurveTo(cx, y + halfW * .10, cx + halfW, y - lift);
    g.lineTo(cx + halfW * .9, y - lift - halfW * .075);
    g.quadraticCurveTo(cx, y - halfW * .03, cx - halfW * .9, y - lift - halfW * .075);
    g.closePath();
    g.fillStyle = rgba(color, a); g.fill();
    // 檐口亮线
    g.beginPath();
    g.moveTo(cx - halfW, y - lift);
    g.quadraticCurveTo(cx, y + halfW * .10, cx + halfW, y - lift);
    g.strokeStyle = rgba(C.candle, a * .55); g.lineWidth = 1.6; g.stroke();
    // 翘角吻兽
    [[-1, cx - halfW, y - lift], [1, cx + halfW, y - lift]].forEach(function (p) {
      line(g, p[1], p[2], p[1] + p[0] * halfW * .05, p[2] - halfW * .07, rgba(C.candle, a * .6), 2);
    });
  }
  // 斗拱：梁柱间的层叠木构
  function dougong(g, x, y, s, a) {
    a = a == null ? .5 : a;
    for (var i = 0; i < 3; i++) {
      var ww = s * (1 + i * .45);
      rect(g, x - ww / 2, y - i * s * .22, ww, s * .12, rgba(C.slateD, a * .85));
      line(g, x - ww / 2, y - i * s * .22, x + ww / 2, y - i * s * .22, rgba(C.candle, a * .3), 1);
    }
  }
  // 窗棂格栅：回纹格 + 透出的光
  function lattice(g, x, y, ww, hh, cols, rows, light, a) {
    a = a == null ? .5 : a;
    rect(g, x, y, ww, hh, rgba(light || C.candle, (a * .1)));
    // 外框
    g.strokeStyle = rgba(C.slateD, a * .9); g.lineWidth = 3; g.strokeRect(x, y, ww, hh);
    // 竖棂
    for (var i = 1; i < cols; i++) line(g, x + ww * i / cols, y, x + ww * i / cols, y + hh, rgba(C.slateD, a * .65), 2);
    // 横棂
    for (var j = 1; j < rows; j++) line(g, x, y + hh * j / rows, x + ww, y + hh * j / rows, rgba(C.slateD, a * .65), 2);
    // 每格内的斜十字（冰裂纹意象）
    for (var ii = 0; ii < cols; ii++) for (var jj = 0; jj < rows; jj++) {
      var gx = x + ww * ii / cols, gy = y + hh * jj / rows;
      var cw = ww / cols, ch = hh / rows;
      line(g, gx + cw * .18, gy + ch * .18, gx + cw * .82, gy + ch * .82, rgba(C.slate, a * .22), 1);
      line(g, gx + cw * .82, gy + ch * .18, gx + cw * .18, gy + ch * .82, rgba(C.slate, a * .22), 1);
    }
  }
  // 宫灯：灯身 + 顶盖 + 流苏，随时间轻摆
  function lantern(g, x, y, s, t, color) {
    color = color || C.cinnabar;
    var sway = Math.sin(t * 1.2 + x) * s * .05;
    g.save(); g.translate(x + sway, y); g.rotate(sway / (s * 3));
    line(g, 0, -s * 2.4, 0, -s * .8, rgba(C.slate, .5), 1.4); // 吊绳
    glow(g, 0, 0, s * 2.6, C.candle, .3);
    // 顶盖与底座
    poly(g, [[-s * .7, -s * .8], [s * .7, -s * .8], [s * .5, -s * .55], [-s * .5, -s * .55]], rgba(C.slateD, .9));
    ellipse(g, 0, 0, s * .62, s * .8, rgba(color, .6), rgba(C.candle, .5), 1.5);
    ellipse(g, 0, 0, s * .4, s * .8, rgba(C.candle, .28));
    line(g, 0, -s * .7, 0, s * .7, rgba(C.candle, .4), 1);
    for (var i = -1; i <= 1; i++) line(g, i * s * .3, -s * .74, i * s * .3, s * .74, rgba(color, .35), 1);
    poly(g, [[-s * .5, s * .55], [s * .5, s * .55], [s * .7, s * .8], [-s * .7, s * .8]], rgba(C.slateD, .9));
    // 流苏
    for (var k = -2; k <= 2; k++) line(g, k * s * .12, s * .8, k * s * .14 + Math.sin(t * 2 + k) * 2, s * 1.5, rgba(C.cinnabar, .55), 1.4);
    g.restore();
  }
  // 地面透视砖：向消失点收束的网格
  function floorTiles(g, w, h, horizon, a) {
    a = a == null ? .16 : a;
    var vx = w * .5;
    line(g, 0, horizon, w, horizon, rgba(C.slate, a * .8), 1);
    for (var i = -6; i <= 6; i++) {
      line(g, vx + i * w * .06, horizon, vx + i * w * .35, h, rgba(C.slate, a * (.5 + .5 * Math.abs(i) / 6)), 1);
    }
    for (var r = 1; r <= 5; r++) {
      var y = horizon + (h - horizon) * Math.pow(r / 5, 1.7);
      line(g, 0, y, w, y, rgba(C.slate, a * .6), 1);
    }
  }
  // 书架函套与卷轴：带细节的藏书
  function books(g, x, y, bw, bh, seed, a) {
    a = a == null ? .5 : a;
    var n = Math.max(3, Math.floor(bw / 9));
    var step = (bw - 6) / n;
    for (var i = 0; i < n; i++) {
      var bh2 = bh * (.62 + hn(seed + i * 1.7) * .36);
      var bx = x + 3 + i * step;
      var col = i % 6 === 0 ? C.cinnabar : (i % 4 === 0 ? C.candle : C.slate);
      var al = a * (.5 + hn(seed + i * 2.3) * .5);
      rect(g, bx, y + bh - bh2, Math.max(2, step - 2), bh2, rgba(col, al * .5));
      // 书脊上的烫金横线
      line(g, bx + 1, y + bh - bh2 + bh2 * .18, bx + step - 3, y + bh - bh2 + bh2 * .18, rgba(C.candle, al * .35), .8);
      line(g, bx + 1, y + bh - bh2 + bh2 * .78, bx + step - 3, y + bh - bh2 + bh2 * .78, rgba(C.candle, al * .25), .8);
    }
  }
  // 体积光（丁达尔）：多层柔光锥
  function volLight(g, xTop, yTop, xBot, h, spread, a, t) {
    for (var i = 0; i < 3; i++) {
      var wob = Math.sin(t * .4 + i) * spread * .06;
      shaft(g, xTop, yTop, xBot + wob, h * 1.1, spread * .3, spread, C.candle, a * (.5 - i * .12));
    }
  }
  // 前景剪影：虚化的边框构件，制造景深
  function foreground(g, w, h, key, t) {
    if (key === 'library' || key === 'hall') {
      // 前景立柱与垂帘
      var drift = Math.sin(t * .5) * 2;
      rect(g, 0, 0, w * .055, h, rgba(C.ink, .82));
      rect(g, w * .945, 0, w * .055, h, rgba(C.ink, .82));
      poly(g, [[0, 0], [w * .16, 0], [w * .1 + drift, h * .22], [0, h * .16]], rgba(C.ink, .6));
      poly(g, [[w, 0], [w * .84, 0], [w * .9 - drift, h * .22], [w, h * .16]], rgba(C.ink, .6));
    } else if (key === 'bell' || key === 'well') {
      // 前景枝叶剪影
      g.strokeStyle = rgba(C.ink, .8); g.lineWidth = 3;
      g.beginPath(); g.moveTo(0, h * .1); g.quadraticCurveTo(w * .2, h * .18, w * .12, h * .42); g.stroke();
      for (var i = 0; i < 6; i++) {
        var lx = w * (.03 + hn(i * 3) * .12), ly = h * (.14 + hn(i * 7) * .3);
        ellipse(g, lx, ly, w * .035, h * .018, rgba(C.ink, .7));
      }
    }
  }

  /* ================= 六章场景插画 ================= */
  function sLibrary(g, w, h, t) {
    sky(g, w, h, t, '#120e0c', '#0a0807', 0);
    floorTiles(g, w, h, h * .6, .12);
    // 屋架：飞檐 + 斗拱 + 横梁
    eave(g, w * .5, h * .055, w * .62, h * .04, .5);
    beam(g, 0, h * .1, w, h * .1, 5, .5);
    for (var d = 0; d < 4; d++) dougong(g, w * (.18 + d * .22), h * .1, w * .028, .45);
    // 高窗：月色透进格栅
    var wx = w * .66, wy = h * .13, ww = w * .2, wh = h * .24;
    lattice(g, wx, wy, ww, wh, 3, 2, C.candle, .42);
    moon(g, wx + ww * .5, wy + wh * .42, w * .045, t);
    volLight(g, wx + ww * .5, wy + wh * .3, w * .42, h, w * .2, .075, t);
    // 透视书柜：三层，越近越大，带立柱分隔
    for (var row = 0; row < 3; row++) {
      var scale = .82 + row * .1;
      var yTop = h * (.30 + row * .125), yBot = h * (.42 + row * .125);
      var inset = w * (.05 + row * .022), bw = w - inset * 2;
      var shelfH = (yBot - yTop) / 2;
      // 柜体外框
      rect(g, inset, yTop, bw, yBot - yTop, rgba(C.ink2, .45));
      for (var sh = 0; sh < 2; sh++) {
        var sy = yTop + sh * shelfH;
        books(g, inset, sy, bw, shelfH - 3, row * 13 + sh * 7, .55 * scale);
        beam(g, inset, sy + shelfH - 2, inset + bw, sy + shelfH - 2, 3, .5);
      }
      // 柜柱与顶部飞檐式 bookshelf crown
      pillar(g, inset, yTop, yBot, 5, .5);
      pillar(g, inset + bw, yTop, yBot, 5, .5);
      beam(g, inset - 3, yTop, inset + bw + 3, yTop, 4, .55);
    }
    // 宫灯两盏（悬于前景）
    lantern(g, w * .2, h * .2, h * .032, t, C.cinnabar);
    lantern(g, w * .84, h * .17, h * .026, t + 2, C.cinnabar);
    // 飘落书页
    for (var p = 0; p < 7; p++) {
      var px = ((hn(p * 3.7) * w + Math.sin(t * .7 + p) * w * .06) % w);
      var py = ((hn(p * 8.1) * h + t * (10 + p * 2)) % (h * 1.1)) - h * .05;
      g.save(); g.translate(px, py); g.rotate(Math.sin(t + p) * .8);
      rect(g, -8, -6, 16, 12, rgba(C.paper, .2));
      line(g, -5, -2, 5, -2, rgba(C.paper, .28), .6);
      line(g, -5, 1, 3, 1, rgba(C.paper, .2), .6);
      g.restore();
    }
    // 前景烛台
    var cx = w * .16, cy = h * .8;
    line(g, cx, cy, cx, cy + h * .1, rgba(C.slate, .5), 3);
    ellipse(g, cx, cy, w * .045, h * .012, rgba(C.slateD, .8));
    flame(g, cx, cy, h * .055, t, 0);
    foreground(g, w, h, 'library', t);
    dust(g, w, h, t, 30, C.candle, .35);
  }

  function sHall(g, w, h, t) {
    sky(g, w, h, t, '#100d0b', '#090706', 0);
    floorTiles(g, w, h, h * .58, .1);
    // 屋架：飞檐 + 斗拱 + 编钟式横梁
    eave(g, w * .5, h * .05, w * .66, h * .035, .55);
    beam(g, 0, h * .095, w, h * .095, 5, .55);
    for (var d = 0; d < 5; d++) dougong(g, w * (.1 + d * .2), h * .095, w * .025, .5);
    // 四扇纸格窗 + 透进的月光
    for (var i = 0; i < 4; i++) {
      var wx = w * (.08 + i * .235), ww = w * .18;
      lattice(g, wx, h * .12, ww, h * .17, 3, 2, C.candle, .32);
    }
    volLight(g, w * .5, h * .12, w * .44, h, w * .16, .06, t);
    // 无面学子：三排，越远越小，长袍摇曳
    for (var r = 0; r < 3; r++) {
      var sc = .62 + r * .19, by = h * (.6 + r * .12);
      for (var k = 0; k < 3; k++) {
        var bx = w * (.2 + k * .3) + Math.sin(t * .5 + k + r) * 2;
        var hh = h * .3 * sc, bw = w * .1 * sc;
        var sway = Math.sin(t * 1.1 + k + r * 2) * bw * .12;
        poly(g, [[bx - bw, by], [bx - bw * .7, by - hh * .62], [bx, by - hh],
          [bx + bw * .7, by - hh * .62], [bx + bw, by]], rgba(C.slate, .12 + r * .06));
        // 空白面庞（无面）
        ellipse(g, bx + sway, by - hh * .78, bw * .42, bw * .5, rgba(C.ink2, .96), rgba(C.slate, .3), 1);
        // 袖口
        line(g, bx - bw * .8, by - hh * .4, bx - bw * 1.15, by - hh * .15, rgba(C.slate, .12 + r * .05), bw * .35);
        line(g, bx + bw * .8, by - hh * .4, bx + bw * 1.15, by - hh * .15, rgba(C.slate, .12 + r * .05), bw * .35);
      }
    }
    // 讲坛：带回纹木台
    rect(g, w * .34, h * .74, w * .32, h * .035, rgba(C.slateD, .7));
    beam(g, w * .34, h * .775, w * .66, h * .775, 3, .5);
    // 悬浮粉笔（先生之笔）
    ellipse(g, w * .5, h * .62 + Math.sin(t * 2) * 3, 3.5, 3.5, rgba(C.candle, .95));
    glow(g, w * .5, h * .62, 22, C.candle, .35);
    // 朱红对联（带字痕）
    [w * .045, w * .9].forEach(function (lx, idx) {
      rect(g, lx, h * .28, w * .05, h * .36, rgba(C.cinnabar, .38));
      line(g, lx, h * .28, lx, h * .64, rgba(C.candle, .3), 1.5);
      for (var c = 0; c < 4; c++) {
        line(g, lx + w * .012, h * .32 + c * h * .075, lx + w * .038, h * .32 + c * h * .075, rgba(C.candle, .22), 1);
      }
    });
    // 高悬宫灯
    lantern(g, w * .5, h * .2, h * .03, t, C.cinnabar);
    foreground(g, w, h, 'hall', t);
    dust(g, w, h, t, 22, C.candle, .28);
  }

  function sPool(g, w, h, t) {
    sky(g, w, h, t, '#0d1114', '#080a0b', 2);
    // 远岸水榭：飞檐 + 立柱 + 格窗
    eave(g, w * .28, h * .2, w * .26, h * .03, .32);
    beam(g, w * .08, h * .23, w * .48, h * .23, 3, .34);
    pillar(g, w * .12, h * .23, h * .5, 4, .3);
    pillar(g, w * .44, h * .23, h * .5, 4, .3);
    lattice(g, w * .18, h * .27, w * .2, h * .16, 3, 2, C.candle, .22);
    // 月与月华
    moon(g, w * .74, h * .16, w * .055, t);
    // 池水
    var py = h * .52;
    g.fillStyle = grad(g, 0, py, 0, h, [[0, rgba('#182026', .92)], [1, C.ink]]);
    g.fillRect(0, py, w, h - py);
    // 水面倒影：水榭与月
    g.save(); g.globalAlpha = .18; g.translate(0, py * 2); g.scale(1, -1);
    eave(g, w * .28, h * .2, w * .26, h * .03, .3);
    lattice(g, w * .18, h * .27, w * .2, h * .16, 3, 2, C.candle, .2);
    g.restore();
    // 涟漪（交叠同心）
    for (var i = 0; i < 6; i++) {
      var rr = ((t * 14 + i * 30) % 170) + 10;
      ellipse(g, w * .5, py + 40, rr, rr * .2, null, rgba(C.slate, .16 * (1 - rr / 180)), 1);
    }
    // 月影碎光
    glow(g, w * .74, py + 24, w * .16, C.candle, .14);
    for (var k = 0; k < 10; k++) {
      var lx = w * .74 + Math.sin(t * 1.4 + k) * w * .06;
      ellipse(g, lx, py + 14 + k * 6, w * (.02 + hn(k) * .025), 1.6, rgba(C.candle, .13));
    }
    // 石碑：碑首云纹 + 碑文
    var mx = w * .18;
    poly(g, [[mx - w * .075, h * .84], [mx - w * .065, h * .38], [mx + w * .065, h * .38], [mx + w * .075, h * .84]], rgba(C.slateD, .75), rgba(C.slate, .35), 1.5);
    arc(g, mx, h * .38, w * .075, Math.PI, 0, rgba(C.slateD, .75), rgba(C.slate, .3), 1.5);
    for (var l = 0; l < 5; l++) {
      line(g, mx - w * .032, h * .44 + l * h * .045, mx + w * .032, h * .44 + l * h * .045, rgba(C.candle, .2), 1);
    }
    // 墨气上升（更浓）
    for (var m = 0; m < 8; m++) {
      var gx = w * (.25 + hn(m * 4) * .62), gy = h - ((t * 18 + hn(m) * h) % h * .75);
      glow(g, gx, gy, 30 + hn(m * 2) * 24, C.slate, .08);
    }
    dust(g, w, h, t, 16, C.slate, .3);
  }

  function sBell(g, w, h, t) {
    sky(g, w, h, t, '#120f0d', '#080706', 1);
    floorTiles(g, w, h, h * .62, .1);
    // 八角塔身：两层飞檐 + 立柱 + 斗拱
    eave(g, w * .5, h * .14, w * .5, h * .04, .55);
    eave(g, w * .5, h * .04, w * .4, h * .035, .4);
    pillar(g, w * .2, h * .16, h * .82, 8, .5);
    pillar(g, w * .8, h * .16, h * .82, 8, .5);
    dougong(g, w * .2, h * .17, w * .03, .5);
    dougong(g, w * .8, h * .17, w * .03, .5);
    // 塔身格窗（透出天光）
    lattice(g, w * .3, h * .2, w * .16, h * .18, 3, 2, C.candle, .3);
    lattice(g, w * .54, h * .2, w * .16, h * .18, 3, 2, C.candle, .3);
    volLight(g, w * .6, h * .2, w * .46, h, w * .1, .055, t);
    // 钟梁与悬索
    beam(g, w * .28, h * .24, w * .72, h * .24, 5, .55);
    // 大钟：摆动 + 铜锈渐变 + 钟乳纹
    var sw = Math.sin(t * 1.1) * .05, cx = w * .5 + Math.sin(t * 1.1) * 6, cy = h * .5;
    g.save(); g.translate(cx, cy); g.rotate(sw);
    line(g, 0, -h * .26, 0, -h * .2, rgba(C.candle, .5), 2.5);
    ellipse(g, 0, -h * .2, w * .03, h * .012, rgba(C.slate, .6)); // 钟钮
    g.fillStyle = grad(g, -w * .13, 0, w * .13, 0, [[0, rgba(C.slateD, .95)], [.35, rgba(C.slate, .62)], [.6, rgba(C.candle, .18)], [1, rgba(C.ink2, .95)]]);
    g.beginPath();
    g.moveTo(-w * .06, -h * .2); g.lineTo(w * .06, -h * .2);
    g.quadraticCurveTo(w * .17, -h * .1, w * .18, h * .1);
    g.lineTo(-w * .18, h * .1);
    g.quadraticCurveTo(-w * .17, -h * .1, -w * .06, -h * .2);
    g.closePath(); g.fill();
    // 钟口与钟乳
    ellipse(g, 0, h * .1, w * .18, h * .018, rgba(C.candle, .4));
    for (var i = 0; i < 6; i++) {
      var nx = -w * .14 + i * w * .056;
      ellipse(g, nx, h * .045, 2.5, 3, rgba(C.candle, .16));
    }
    for (var b = 0; b < 3; b++) line(g, -w * .12, -h * .1 + b * h * .06, w * .12, -h * .1 + b * h * .06, rgba(C.candle, .13), 1);
    ellipse(g, 0, h * .13, w * .022, w * .022, rgba(C.cinnabar, .55)); // 钟舌
    g.restore();
    // 钟声波纹
    for (var r = 0; r < 3; r++) {
      var rr = ((t * 70 + r * 90) % 270);
      g.strokeStyle = rgba(C.candle, .12 * (1 - rr / 270)); g.lineWidth = 1.5;
      g.beginPath(); g.arc(cx, cy, rr, 0, 6.284); g.stroke();
    }
    foreground(g, w, h, 'bell', t);
    dust(g, w, h, t, 22, C.candle, .3);
  }

  function sStudy(g, w, h, t) {
    sky(g, w, h, t, '#100c0a', '#090705', 0);
    floorTiles(g, w, h, h * .6, .1);
    // 屋檐与梁
    eave(g, w * .5, h * .07, w * .6, h * .03, .4);
    beam(g, 0, h * .11, w, h * .11, 4, .45);
    // 格窗（午时但阴冷的天光）
    lattice(g, w * .68, h * .14, w * .22, h * .2, 3, 2, C.slate, .28);
    volLight(g, w * .78, h * .16, w * .44, h, w * .12, .045, t);
    // 灶台：砖石纹理 + 灶膛
    rect(g, w * .1, h * .6, w * .36, h * .24, rgba(C.slateD, .75));
    for (var br = 0; br < 4; br++) line(g, w * .1, h * (.62 + br * .055), w * .46, h * (.62 + br * .055), rgba(C.ink, .3), 1);
    rect(g, w * .08, h * .58, w * .4, h * .028, rgba(C.slate, .45));
    // 灶膛青火 + 烟气
    arc(g, w * .26, h * .72, w * .07, Math.PI, 0, rgba(C.ink, .8));
    flame(g, w * .26, h * .73, h * .065, t, 1);
    glow(g, w * .26, h * .68, h * .2, C.slate, .22);
    for (var sm = 0; sm < 4; sm++) {
      var sy = h * .58 - ((t * 20 + sm * 30) % (h * .3));
      glow(g, w * .26 + Math.sin(t + sm) * 8, sy, 24, C.slate, .06);
    }
    // 案几与碗筷（带木纹）
    rect(g, w * .54, h * .67, w * .36, h * .02, rgba(C.slateD, .6));
    line(g, w * .54, h * .69, w * .9, h * .69, rgba(C.candle, .2), 1);
    pillar(g, w * .58, h * .69, h * .78, 3, .4);
    pillar(g, w * .86, h * .69, h * .78, 3, .4);
    ellipse(g, w * .63, h * .655, w * .035, h * .009, rgba(C.paper, .3));
    ellipse(g, w * .8, h * .655, w * .03, h * .008, rgba(C.slate, .25));
    // 纸人阵（飘动，带朱砂点晴）
    for (var p = 0; p < 4; p++) {
      var px = w * (.38 + p * .15) + Math.sin(t * 1.2 + p * 2) * 5;
      var py = h * (.36 + hn(p) * .14);
      var sw2 = Math.sin(t * 1.6 + p) * .14;
      g.save(); g.translate(px, py); g.rotate(sw2);
      poly(g, [[-w * .04, h * .17], [-w * .028, 0], [w * .028, 0], [w * .04, h * .17]], rgba(C.paper, .2));
      ellipse(g, 0, -h * .014, w * .026, h * .032, rgba(C.paper, .26));
      ellipse(g, -w * .009, -h * .016, 1.5, 1.5, rgba(C.cinnabar, .7)); // 朱砂眼
      ellipse(g, w * .009, -h * .016, 1.5, 1.5, rgba(C.cinnabar, .7));
      g.restore();
    }
    lantern(g, w * .14, h * .18, h * .026, t, C.cinnabar);
    dust(g, w, h, t, 24, C.candle, .3);
  }

  function sWell(g, w, h, t) {
    sky(g, w, h, t, '#0a0d10', '#050607', 6);
    moon(g, w * .8, h * .13, w * .045, t);
    mountains(g, w, h, h * .55, C.ink2, .9);
    // 残破的井亭：断裂飞檐 + 残柱
    eave(g, w * .26, h * .26, w * .22, h * .03, .3);
    beam(g, w * .06, h * .29, w * .48, h * .29, 3, .34);
    pillar(g, w * .1, h * .29, h * .6, 5, .32);
    dougong(g, w * .1, h * .3, w * .022, .3);
    // 星图：四象连线 + 呼吸节点
    var stars = [[.5, .18], [.78, .4], [.5, .64], [.22, .4]];
    var pulse = .5 + .5 * Math.sin(t * 1.6);
    g.strokeStyle = rgba(C.candle, .1 + pulse * .06); g.lineWidth = 1;
    g.beginPath();
    stars.forEach(function (s, i) { i ? g.lineTo(w * s[0], h * s[1]) : g.moveTo(w * s[0], h * s[1]); });
    g.closePath(); g.stroke();
    stars.forEach(function (s, i) {
      var bx = w * s[0], by = h * s[1];
      var tw = .5 + .5 * Math.sin(t * 2 + i * 1.5);
      glow(g, bx, by, 22, C.candle, .18 * tw);
      ellipse(g, bx, by, 3, 3, rgba(C.candle, .55 + tw * .4));
      // 星芒
      line(g, bx - 7 * tw, by, bx + 7 * tw, by, rgba(C.candle, .4 * tw), 1);
      line(g, bx, by - 7 * tw, bx, by + 7 * tw, rgba(C.candle, .4 * tw), 1);
    });
    // 井栏：石砌纹理 + 雕纹
    var cx = w * .5, cy = h * .66, rw = w * .26, rh = h * .07;
    ellipse(g, cx, cy + h * .15, rw * 1.12, rh, rgba(C.ink, .5));
    // 井壁分层石块
    for (var br = 0; br < 3; br++) {
      var by = cy + br * h * .05;
      rect(g, cx - rw, by, rw * 2, h * .05, rgba(C.slateD, .7 - br * .08));
      for (var st = 0; st < 3; st++) {
        var sx = cx - rw + st * rw * .7 + (br % 2 ? rw * .3 : 0);
        line(g, sx, by, sx, by + h * .05, rgba(C.ink, .35), 1);
      }
      line(g, cx - rw, by, cx + rw, by, rgba(C.slate, .18), 1);
    }
    // 井口雕纹（回纹）
    for (var d = 0; d < 12; d++) {
      var a = d / 12 * 6.284;
      var dx = cx + Math.cos(a) * rw * 1.05, dy = cy + Math.sin(a) * rh * 1.1;
      line(g, dx - 2, dy, dx + 2, dy, rgba(C.candle, .18), 1);
    }
    // 井水漩涡 + 幽光
    ellipse(g, cx, cy, rw, rh, rgba('#0a1014', .97), rgba(C.slate, .4), 2);
    for (var r = 0; r < 5; r++) {
      var rr = ((t * 20 + r * 19) % 95) / 95;
      ellipse(g, cx, cy, rw * (1 - rr) * .92, rh * (1 - rr) * .92, null, rgba(C.slate, .24 * (1 - rr)), 1);
    }
    glow(g, cx, cy, rw * 1.5, C.cinnabar, .09 + pulse * .05);
    // 井中升起的幽影
    for (var sh = 0; sh < 3; sh++) {
      var sy = cy - ((t * 12 + sh * 40) % (h * .35));
      glow(g, cx + Math.sin(t + sh) * 12, sy, 30, C.slate, .07);
    }
    // 雾气
    for (var f = 0; f < 5; f++) {
      var fx = ((hn(f * 2) * w + t * (8 + f * 3)) % (w + 120)) - 60;
      glow(g, fx, h * (.5 + f * .09), 74, C.slate, .05);
    }
    foreground(g, w, h, 'well', t);
    dust(g, w, h, t, 18, C.candle, .28);
  }

  var SCENES = {
    library: sLibrary, hall: sHall, pool: sPool, bell: sBell, study: sStudy, well: sWell
  };

  // 场景统一氛围后期：纸纹颗粒 / 光晕层 / 暗角 / 墨点飞白 —— 一次性提升所有场景质感
  var paperTex = null;
  function getPaperTex(w, h) {
    if (paperTex && paperTex.w === w && paperTex.h === h) return paperTex;
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(w)); c.height = Math.max(1, Math.floor(h));
    var g = c.getContext('2d');
    var img = g.createImageData(c.width, c.height);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      var v = hn(i * .37) * 255;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 12; // 极淡颗粒
    }
    g.putImageData(img, 0, 0);
    paperTex = { canvas: c, w: w, h: h };
    return paperTex;
  }
  function postAtmosphere(g, w, h, t, key) {
    // 纸纤维颗粒（离屏预生成，缓存）
    try {
      var tex = getPaperTex(Math.round(w), Math.round(h));
      g.globalAlpha = .55;
      g.drawImage(tex.canvas, 0, 0, w, h);
      g.globalAlpha = 1;
    } catch (e) { /* canvas 不可用时跳过 */ }
    // 柔和光晕（章节主色）
    var tint = key === 'pool' || key === 'well' ? C.slate : C.candle;
    glow(g, w * (key === 'hall' || key === 'bell' ? .5 : .62), h * .34, Math.max(w, h) * .5, tint, .05);
    // 缓慢游走的雾带
    for (var f = 0; f < 3; f++) {
      var fy = h * (.28 + f * .22) + Math.sin(t * .25 + f) * h * .03;
      var fx = ((t * (6 + f * 3) + f * w * .5) % (w + 200)) - 100;
      var gr = g.createRadialGradient(fx, fy, 0, fx, fy, w * .45);
      gr.addColorStop(0, rgba(C.slate, .05));
      gr.addColorStop(1, rgba(C.slate, 0));
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
    // 暗角
    var vg = g.createRadialGradient(w * .5, h * .48, Math.min(w, h) * .35, w * .5, h * .5, Math.max(w, h) * .78);
    vg.addColorStop(0, 'rgba(8,6,5,0)');
    vg.addColorStop(1, 'rgba(8,6,5,.62)');
    g.fillStyle = vg; g.fillRect(0, 0, w, h);
  }

  /* ================= 八种怪物立绘 ================= */
  // 通用：影子 + 呼吸浮动 + 圆形眼（带高光）
  function baseFigure(g, w, h, t, opt) {
    ellipse(g, w * .5, h * .94, w * .26, h * .026, rgba(C.ink, .7));
    glow(g, w * .5, h * .5, w * .48, opt && opt.color ? opt.color : C.slate, .1);
  }
  function eye(g, x, y, r, color) {
    glow(g, x, y, r * 3.4, color, .75);
    ellipse(g, x, y, r, r * .82, rgba(color, 1));
    ellipse(g, x + r * .18, y - r * .2, r * .3, r * .3, rgba('#fff4dc', .95));
  }
  // 触须 / 墨藤
  function tendril(g, x0, y0, x1, y1, bend, color, a, lw) {
    g.beginPath(); g.moveTo(x0, y0);
    g.quadraticCurveTo((x0 + x1) / 2 + bend, (y0 + y1) / 2, x1, y1);
    g.strokeStyle = rgba(color, a); g.lineWidth = lw || 2; g.lineCap = 'round'; g.stroke();
  }
  // 悬浮符纸
  function talisman(g, x, y, s, rot, t) {
    g.save(); g.translate(x, y); g.rotate(rot + Math.sin(t * 1.3 + x) * .08);
    rect(g, -s * .34, -s, s * .68, s * 2, rgba(C.paper, .82));
    line(g, 0, -s * .7, 0, s * .7, rgba(C.cinnabar, .85), 2);
    line(g, -s * .2, -s * .35, s * .2, -s * .35, rgba(C.cinnabar, .7), 1.4);
    line(g, -s * .16, s * .2, s * .16, s * .2, rgba(C.cinnabar, .7), 1.4);
    g.restore();
  }

  function eShudu(g, w, h, t, o) {
    baseFigure(g, w, h, t, o);
    var bob = Math.sin(t * 2.6) * h * .012;
    var cx = w * .5, cy = h * .57 + bob;
    // 展开的巨书（背后）
    g.save(); g.translate(cx, cy - h * .02); g.rotate(-.06 + Math.sin(t * 1.2) * .03);
    var bk = h * .2;
    poly(g, [[-bk * 1.5, bk * .5], [-bk * .1, bk * .3], [-bk * .1, -bk * .5], [-bk * 1.5, -bk * .3]], rgba(C.slateD, .9), rgba(C.candle, .4), 1.5);
    poly(g, [[bk * 1.5, bk * .5], [bk * .1, bk * .3], [bk * .1, -bk * .5], [bk * 1.5, -bk * .3]], rgba(C.slateD, .9), rgba(C.candle, .4), 1.5);
    line(g, 0, bk * .3, 0, -bk * .5, rgba(C.candle, .6), 2);
    for (var pg = 0; pg < 4; pg++) {
      line(g, -bk * 1.35, -bk * .3 + pg * bk * .17, -bk * .25, -bk * .4 + pg * bk * .17, rgba(C.paper, .3), 1);
      line(g, bk * .25, -bk * .4 + pg * bk * .17, bk * 1.35, -bk * .3 + pg * bk * .17, rgba(C.paper, .3), 1);
    }
    g.restore();
    // 肥硕分节的虫身
    var segs = 6;
    for (var i = segs - 1; i >= 0; i--) {
      var sy = cy + (i - 2) * h * .055;
      var sr = h * (.085 - i * .006);
      ellipse(g, cx, sy, sr * 1.15, sr, rgba(i % 2 ? '#2a2018' : C.ink2, .98), rgba(C.cinnabar, .35), 1);
    }
    // 头部
    var hy = cy - h * .16;
    ellipse(g, cx, hy, h * .1, h * .085, rgba('#33261c', 1), rgba(C.cinnabar, .6), 1.5);
    // 复眼（多枚）
    eye(g, cx - h * .045, hy - h * .02, h * .016, C.cinnabar);
    eye(g, cx + h * .045, hy - h * .02, h * .016, C.cinnabar);
    eye(g, cx, hy - h * .045, h * .012, C.cinnabar);
    // 口器（朱砂大颚）
    var bite = Math.sin(t * 5) * h * .012;
    poly(g, [[cx - h * .04, hy + h * .04], [cx - h * .01, hy + h * .08 + bite], [cx - h * .005, hy + h * .04]], rgba(C.cinnabar, .9));
    poly(g, [[cx + h * .04, hy + h * .04], [cx + h * .01, hy + h * .08 + bite], [cx + h * .005, hy + h * .04]], rgba(C.cinnabar, .9));
    // 触角
    tendril(g, cx - h * .03, hy - h * .07, cx - h * .09, hy - h * .18, -h * .05, C.cinnabar, .7, 2);
    tendril(g, cx + h * .03, hy - h * .07, cx + h * .09, hy - h * .18, h * .05, C.cinnabar, .7, 2);
    // 足
    for (var lg = 0; lg < 3; lg++) {
      var ly = cy + (lg - 1) * h * .06;
      tendril(g, cx - h * .07, ly, cx - h * .17, ly + h * .05, -h * .03, C.slateD, .8, 2.4);
      tendril(g, cx + h * .07, ly, cx + h * .17, ly + h * .05, h * .03, C.slateD, .8, 2.4);
    }
    // 墨屑飘落
    for (var d = 0; d < 7; d++) {
      var dx = cx + Math.sin(d * 2.1) * h * .12;
      var dy = hy + ((t * 26 + d * h * .06) % (h * .4));
      ellipse(g, dx, dy, 1.6, 2.4, rgba(C.ink, .8));
    }
  }

  function eWumian(g, w, h, t, o) {
    baseFigure(g, w, h, t, o);
    var bob = Math.sin(t * 1.4) * h * .01;
    var cx = w * .5, cy = h * .56 + bob, hh = h * .56;
    // 飘动长袍（多层）
    g.beginPath();
    g.moveTo(cx - h * .17, cy + hh * .42);
    g.quadraticCurveTo(cx - h * .2, cy - hh * .1, cx - h * .1, cy - hh * .42);
    g.lineTo(cx + h * .1, cy - hh * .42);
    g.quadraticCurveTo(cx + h * .2, cy - hh * .1, cx + h * .17, cy + hh * .42);
    for (var f = 5; f >= 0; f--) {
      var fx = cx - h * .17 + f * h * .068;
      g.lineTo(fx + Math.sin(t * 1.6 + f) * h * .018, cy + hh * .5 + Math.sin(t * 2 + f) * h * .02);
    }
    g.closePath();
    g.fillStyle = grad(g, cx, cy - hh * .4, cx, cy + hh * .5, [[0, rgba(C.slateD, .95)], [1, rgba(C.ink2, .9)]]);
    g.fill();
    g.strokeStyle = rgba(C.slate, .4); g.lineWidth = 1.5; g.stroke();
    // 衣襟交叠
    poly(g, [[cx - h * .08, cy - hh * .4], [cx, cy - hh * .12], [cx + h * .08, cy - hh * .4]], null, rgba(C.candle, .3), 1.2);
    // 无面头颅
    var hy = cy - hh * .58;
    ellipse(g, cx, hy, h * .095, h * .115, rgba('#161310', 1), rgba(C.slate, .5), 1.5);
    // 面部墨流（缓缓淌下）
    for (var m = 0; m < 6; m++) {
      var mx = cx + (m - 2.5) * h * .028;
      var drop = ((t * 12 + m * h * .05) % (h * .16));
      tendril(g, mx, hy - h * .05, mx + Math.sin(t + m) * h * .008, hy + h * .02 + drop, 0, C.ink, .9, 2.2 + (m % 2));
    }
    // 空洞里两点幽光
    eye(g, cx - h * .035, hy - h * .01, h * .012, C.cinnabar);
    eye(g, cx + h * .035, hy - h * .01, h * .012, C.cinnabar);
    // 执笔的手
    tendril(g, cx - h * .14, cy, cx - h * .22, cy + hh * .12, -h * .04, C.slateD, .9, 7);
    line(g, cx - h * .22, cy + hh * .12, cx - h * .28, cy - hh * .06, rgba(C.candle, .7), 3);
    tendril(g, cx + h * .14, cy, cx + h * .24, cy + hh * .16, h * .04, C.slateD, .9, 7);
    // 悬浮空白试卷
    talisman(g, cx + h * .26, cy - hh * .1, h * .1, .2, t);
  }

  function eMoguai(g, w, h, t, o) {
    baseFigure(g, w, h, t, o);
    var cx = w * .5, cy = h * .56;
    // 翻涌墨浪底座
    for (var wv = 0; wv < 3; wv++) {
      g.beginPath(); g.moveTo(cx - h * .3, cy + h * .3);
      for (var k = 0; k <= 12; k++) {
        var kx = cx - h * .3 + k * h * .05;
        var ky = cy + h * .2 + Math.sin(k * .9 + t * 2 + wv) * h * .035 - wv * h * .03;
        g.lineTo(kx, ky);
      }
      g.lineTo(cx + h * .3, cy + h * .35); g.closePath();
      ellipse(g, cx, cy + h * .28, h * .3, h * .06, rgba('#101519', .8));
    }
    // 墨团主体（沸腾波动）
    g.beginPath();
    for (var i = 0; i <= 48; i++) {
      var a = i / 48 * 6.284;
      var rr = h * .24 * (1 + Math.sin(a * 5 + t * 2.2) * .1 + Math.sin(a * 3 - t * 1.6) * .07 + Math.sin(a * 8 + t) * .03);
      var x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr * 1.02;
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.closePath();
    g.fillStyle = grad(g, cx, cy - h * .24, cx, cy + h * .24, [[0, rgba('#232b30', 1)], [.55, rgba('#12181c', 1)], [1, C.ink]]);
    g.fill();
    g.strokeStyle = rgba(C.slate, .3); g.lineWidth = 1; g.stroke();
    // 墨面高光
    ellipse(g, cx - h * .07, cy - h * .12, h * .06, h * .025, rgba('#3d4a52', .5));
    // 多条墨藤向外伸展
    for (var tn = 0; tn < 6; tn++) {
      var ang = tn / 6 * 6.284 + Math.sin(t + tn) * .15;
      tendril(g, cx + Math.cos(ang) * h * .18, cy + Math.sin(ang) * h * .18,
        cx + Math.cos(ang) * h * .34, cy + Math.sin(ang) * h * .3 + h * .06,
        Math.sin(t * 1.5 + tn) * h * .05, '#0f1418', .85, 4);
    }
    // 三只眼（形态渐变）
    eye(g, cx - h * .075, cy - h * .02, h * .016, C.cinnabar);
    eye(g, cx + h * .075, cy - h * .02, h * .016, C.cinnabar);
    eye(g, cx, cy - h * .1, h * .013, C.candle);
    // 滴落墨珠
    for (var d = 0; d < 7; d++) {
      var dx = cx + Math.sin(d * 2.3) * h * .24;
      var dy = cy + h * .16 + ((t * 26 + d * h * .06) % (h * .3));
      ellipse(g, dx, dy, 2 + hn(d) * 3, 3 + hn(d) * 4, rgba('#0f1418', .9));
    }
  }

  function eZhiren(g, w, h, t, o) {
    baseFigure(g, w, h, t, o);
    var sway = Math.sin(t * 1.8) * .1;
    var cx = w * .5, cy = h * .56;
    // 三个纸人（前大后小，阵）
    var figs = [
      { x: -h * .19, y: h * .03, s: .66 },
      { x: h * .19, y: h * .05, s: .7 },
      { x: 0, y: -h * .02, s: 1 }
    ];
    figs.forEach(function (f, idx) {
      g.save(); g.translate(cx + f.x, cy + f.y); g.rotate(sway * (idx === 2 ? 1 : -.6));
      var s = f.s;
      // 纸身（带折角）
      poly(g, [[-h * .11 * s, h * .32 * s], [-h * .09 * s, -h * .1 * s], [0, -h * .18 * s],
        [h * .09 * s, -h * .1 * s], [h * .11 * s, h * .32 * s], [h * .06 * s, h * .29 * s],
        [0, h * .32 * s], [-h * .06 * s, h * .29 * s]],
        rgba(C.paper, idx === 2 ? .78 : .5), rgba(C.candle, .6), 1.2);
      // 折痕
      line(g, 0, -h * .15 * s, 0, h * .3 * s, rgba(C.slate, .25), 1);
      line(g, -h * .08 * s, h * .04 * s, h * .08 * s, h * .06 * s, rgba(C.slate, .2), 1);
      // 头
      ellipse(g, 0, -h * .24 * s, h * .085 * s, h * .095 * s, rgba(C.paper, .82), rgba(C.cinnabar, .6), 1.4);
      // 朱砂笑脸（歪斜）
      eye(g, -h * .032 * s, -h * .255 * s, h * .012 * s, C.cinnabar);
      eye(g, h * .032 * s, -h * .255 * s, h * .012 * s, C.cinnabar);
      g.beginPath(); g.arc(0, -h * .225 * s, h * .035 * s, .15, Math.PI - .15);
      g.strokeStyle = rgba(C.cinnabar, .85); g.lineWidth = 1.6; g.stroke();
      // 纸臂
      line(g, -h * .09 * s, -h * .02 * s, -h * .2 * s, h * .08 * s, rgba(C.paper, .7), 3);
      line(g, h * .09 * s, -h * .02 * s, h * .2 * s, h * .08 * s, rgba(C.paper, .7), 3);
      g.restore();
    });
    // 飘散纸屑
    for (var p = 0; p < 6; p++) {
      var px = cx + Math.sin(p * 2 + t) * h * .3;
      var py = cy + ((t * 18 + p * h * .07) % (h * .5)) - h * .2;
      g.save(); g.translate(px, py); g.rotate(t + p);
      rect(g, -3, -2, 6, 4, rgba(C.paper, .5)); g.restore();
    }
  }

  function eTongzhong(g, w, h, t, o) {
    baseFigure(g, w, h, t, o);
    var cx = w * .5, cy = h * .55 + Math.sin(t * 1.3) * h * .008;
    // 钟纽与悬链
    line(g, cx, cy - h * .42, cx, cy - h * .32, rgba(C.candle, .5), 3);
    ellipse(g, cx, cy - h * .4, h * .03, h * .03, null, rgba(C.slate, .6), 2);
    // 声波纹（背景）
    for (var r = 0; r < 3; r++) {
      var rr = ((t * 46 + r * 76) % 230);
      ellipse(g, cx, cy, rr, rr * .36, null, rgba(C.candle, .13 * (1 - rr / 230)), 1.5);
    }
    // 钟体（带腰线与纹饰）
    g.fillStyle = grad(g, cx - h * .24, 0, cx + h * .24, 0, [[0, rgba(C.slateD, 1)], [.32, rgba(C.slate, .72)], [.55, rgba('#5c6a70', .8)], [1, rgba(C.ink2, 1)]]);
    g.beginPath();
    g.moveTo(cx - h * .12, cy - h * .3); g.lineTo(cx + h * .12, cy - h * .3);
    g.quadraticCurveTo(cx + h * .19, cy - h * .18, cx + h * .2, cy + h * .2);
    g.quadraticCurveTo(cx + h * .2, cy + h * .26, cx + h * .24, cy + h * .27);
    g.lineTo(cx - h * .24, cy + h * .27);
    g.quadraticCurveTo(cx - h * .2, cy + h * .26, cx - h * .2, cy + h * .2);
    g.quadraticCurveTo(cx - h * .19, cy - h * .18, cx - h * .12, cy - h * .3);
    g.closePath(); g.fill();
    g.strokeStyle = rgba(C.candle, .35); g.lineWidth = 1.4; g.stroke();
    // 钟口边缘
    ellipse(g, cx, cy + h * .27, h * .24, h * .035, rgba(C.ink, .9), rgba(C.candle, .4), 1.5);
    // 环纹与乳钉
    for (var i = 0; i < 3; i++) line(g, cx - h * .19, cy - h * .12 + i * h * .1, cx + h * .19, cy - h * .12 + i * h * .1, rgba(C.candle, .16), 1.2);
    for (var n = 0; n < 8; n++) ellipse(g, cx - h * .16 + n * h * .045, cy + h * .1, 2, 2, rgba(C.candle, .3));
    // 锈脸
    ellipse(g, cx, cy - h * .02, h * .09, h * .11, rgba(C.cinnabarD, .6), rgba(C.cinnabar, .4), 1);
    eye(g, cx - h * .035, cy - h * .04, h * .016, C.cinnabar);
    eye(g, cx + h * .035, cy - h * .04, h * .016, C.cinnabar);
    // 龇牙的嘴
    poly(g, [[cx - h * .04, cy + h * .03], [cx + h * .04, cy + h * .03], [cx + h * .02, cy + h * .07], [cx - h * .02, cy + h * .07]], rgba(C.ink, .9));
    line(g, cx - h * .02, cy + h * .03, cx - h * .01, cy + h * .07, rgba(C.candle, .5), 1);
    line(g, cx + h * .01, cy + h * .03, cx + h * .02, cy + h * .07, rgba(C.candle, .5), 1);
  }

  function eHui(g, w, h, t, o) {
    baseFigure(g, w, h, t, o);
    var cx = w * .5, cy = h * .58;
    // 底部灰堆
    ellipse(g, cx, cy + h * .3, h * .3, h * .06, rgba(C.slateD, .7));
    // 灰烬聚成的人形（密集粒子）
    for (var i = 0; i < 60; i++) {
      var a = hn(i * 3) * 6.284, rr = hn(i * 7);
      // 人形分布：下宽上窄
      var bodyY = cy + h * .26 - rr * h * .5;
      var spread = bodyY < cy - h * .05 ? h * .1 : h * .22;
      var x = cx + Math.cos(a) * spread * rr + Math.sin(t * 1.6 + i) * h * .012;
      var y = bodyY + Math.sin(t * 2 + i * .7) * h * .012;
      var shade = i % 4 === 0 ? C.cinnabar : C.slate;
      ellipse(g, x, y, 2 + hn(i) * h * .018, 2 + hn(i * 2) * h * .018, rgba(shade, .16 + hn(i) * .3));
    }
    // 炽热核心
    glow(g, cx, cy - h * .02, h * .2, C.cinnabar, .28 + Math.sin(t * 3) * .08);
    ellipse(g, cx, cy - h * .02, h * .06, h * .08, rgba(C.cinnabarD, .5));
    // 火眼
    eye(g, cx - h * .04, cy - h * .05, h * .014, C.candle);
    eye(g, cx + h * .04, cy - h * .05, h * .014, C.candle);
    // 上升火星
    for (var s = 0; s < 16; s++) {
      var sx = cx + Math.sin(s * 2.3 + t) * h * .22;
      var sy = cy + h * .2 - ((t * (30 + hn(s) * 30) + s * h * .05) % (h * .55));
      var sr = 1 + hn(s * 3) * 2;
      glow(g, sx, sy, sr * 3, s % 3 === 0 ? C.candle : C.cinnabar, .5);
      ellipse(g, sx, sy, sr, sr, rgba(s % 3 === 0 ? C.candle : C.cinnabar, .6 + .4 * Math.sin(t * 3 + s)));
    }
  }

  function eShangui(g, w, h, t, o) {
    baseFigure(g, w, h, t, o);
    var cx = w * .5, cy = h * .55 + Math.sin(t * 1) * h * .008;
    // 山形肩背（层叠）
    poly(g, [[cx - h * .28, h * .92], [cx - h * .24, cy - h * .16], [cx - h * .1, cy - h * .32],
      [cx, cy - h * .38], [cx + h * .1, cy - h * .3], [cx + h * .24, cy - h * .16], [cx + h * .28, h * .92]],
      rgba('#1c2c24', .95), rgba(C.slate, .35), 1.5);
    poly(g, [[cx - h * .16, h * .92], [cx - h * .13, cy - h * .1], [cx, cy - h * .24],
      [cx + h * .13, cy - h * .1], [cx + h * .16, h * .92]], rgba('#26382d', .85));
    // 头面（木石质感）
    var hy = cy - h * .24;
    ellipse(g, cx, hy, h * .1, h * .11, rgba('#2b3a30', 1), rgba('#4a5c4d', .7), 1.5);
    // 犄角
    poly(g, [[cx - h * .07, hy - h * .08], [cx - h * .12, hy - h * .22], [cx - h * .03, hy - h * .11]], rgba('#3a4a3e', .95));
    poly(g, [[cx + h * .07, hy - h * .08], [cx + h * .12, hy - h * .22], [cx + h * .03, hy - h * .11]], rgba('#3a4a3e', .95));
    // 绿光眼
    eye(g, cx - h * .042, hy - h * .01, h * .016, C.candle);
    eye(g, cx + h * .042, hy - h * .01, h * .016, C.candle);
    // 被萝荔缠绕（动态藤蔓）
    for (var i = 0; i < 9; i++) {
      var vx = cx - h * .22 + i * h * .055;
      var sw = Math.sin(t * 1.2 + i) * h * .02;
      tendril(g, vx, cy - h * .3, vx + sw, cy + h * .3, h * .04, '#3f5442', .75, 2.5);
      for (var lf = 0; lf < 3; lf++) {
        var ly = cy - h * .2 + lf * h * .18;
        ellipse(g, vx + sw * .5 + (lf % 2 ? h * .02 : -h * .02), ly, h * .022, h * .01, rgba('#4a604b', .7));
      }
    }
    // 肩头小花
    for (var fl = 0; fl < 4; fl++) {
      var fx = cx - h * .18 + fl * h * .12, fy = cy - h * .28 + Math.sin(fl) * h * .03;
      glow(g, fx, fy, h * .02, C.cinnabar, .5);
      ellipse(g, fx, fy, h * .008, h * .008, rgba(C.cinnabar, .8));
    }
  }

  function eYuanshu(g, w, h, t, o) {
    baseFigure(g, w, h, t, o);
    var ph = o && o.phase ? o.phase : 1;
    var cx = w * .5, cy = h * .55, hh = h * .5;
    var robeMain = ph >= 3 ? '#3a1410' : (ph >= 2 ? C.cinnabarD : C.slateD);
    var robeEdge = ph >= 3 ? C.cinnabar : (ph >= 2 ? C.cinnabar : C.slate);
    // 背后万卷书（光轮）
    if (ph >= 2) {
      for (var bk = 0; bk < 12; bk++) {
        var ba = bk / 12 * 6.284 + t * .1;
        var bx = cx + Math.cos(ba) * h * .3, by = cy - h * .05 + Math.sin(ba) * h * .22;
        g.save(); g.translate(bx, by); g.rotate(ba);
        rect(g, -h * .012, -h * .045, h * .024, h * .09, rgba(robeEdge, .3));
        g.restore();
      }
    }
    // 背光
    glow(g, cx, cy - h * .1, h * .5, ph >= 3 ? C.cinnabar : C.candle, .18);
    // 宽大袍袖（飘动）
    g.beginPath();
    g.moveTo(cx - h * .19, cy + hh * .42);
    g.quadraticCurveTo(cx - h * .26, cy - h * .1, cx - h * .12, cy - hh * .42);
    g.lineTo(cx + h * .12, cy - hh * .42);
    g.quadraticCurveTo(cx + h * .26, cy - h * .1, cx + h * .19, cy + hh * .42);
    for (var ff = 6; ff >= 0; ff--) {
      var fx = cx - h * .19 + ff * h * .063;
      g.lineTo(fx + Math.sin(t * 1.4 + ff) * h * .02, cy + hh * .5 + Math.sin(t * 1.8 + ff) * h * .02);
    }
    g.closePath();
    g.fillStyle = grad(g, cx, cy - hh * .4, cx, cy + hh * .5, [[0, rgba(robeMain, 1)], [1, rgba(C.ink2, .96)]]);
    g.fill(); g.strokeStyle = rgba(robeEdge, .55); g.lineWidth = 2; g.stroke();
    // 玉带
    rect(g, cx - h * .13, cy + h * .06, h * .26, h * .03, rgba(C.candle, .4));
    ellipse(g, cx, cy + h * .075, h * .025, h * .025, rgba(C.candle, .6), rgba(C.cinnabar, .5), 1);
    // 交领
    poly(g, [[cx - h * .1, cy - hh * .42], [cx, cy - hh * .14], [cx + h * .1, cy - hh * .42]], null, rgba(C.candle, .45), 1.4);
    // 头
    var hy = cy - hh * .58;
    ellipse(g, cx, hy, h * .095, h * .11, rgba(C.ink, .98), rgba(C.candle, .5), 1.5);
    // 高冠
    poly(g, [[cx - h * .07, hy - h * .08], [cx, hy - h * .26], [cx + h * .07, hy - h * .08]], rgba('#2a2118', 1), rgba(C.candle, .55), 1.5);
    line(g, cx, hy - h * .24, cx, hy - h * .1, rgba(C.candle, .4), 1);
    // 三阶段眼
    var eyeColor = ph >= 3 ? C.cinnabar : (ph >= 2 ? '#d9533f' : C.candle);
    eye(g, cx - h * .04, hy, h * .016, eyeColor);
    eye(g, cx + h * .04, hy, h * .016, eyeColor);
    if (ph >= 3) { eye(g, cx, hy - h * .05, h * .012, C.cinnabar); }
    // 悬浮朱印（旋转）
    var sx = cx + h * .28 + Math.sin(t * 1.5) * h * .02, sy = cy - h * .1;
    g.save(); g.translate(sx, sy); g.rotate(Math.sin(t) * .16);
    rect(g, -h * .05, -h * .05, h * .1, h * .1, rgba(C.cinnabar, .75));
    rect(g, -h * .05, -h * .05, h * .1, h * .1, null, rgba(C.candle, .5), 1);
    g.restore();
    // 阶段光环
    if (ph >= 2) {
      for (var r = 0; r < 3; r++) {
        var rr = ((t * 44 + r * 76) % 230);
        ellipse(g, cx, cy, rr, rr * .5, null, rgba(C.cinnabar, .2 * (1 - rr / 230)), 1.5);
      }
    }
    // 真形：井水倒卷
    if (ph >= 3) {
      for (var wl = 0; wl < 5; wl++) {
        tendril(g, cx - h * .28 + wl * h * .14, cy + hh * .4,
          cx - h * .3 + wl * h * .15, cy - hh * .5, Math.sin(t * 2 + wl) * h * .05, C.cinnabar, .4, 3);
      }
    }
  }

  var ENEMIES = {
    shudu: eShudu, wumian: eWumian, moguai: eMoguai, zhiren: eZhiren,
    tongzhong: eTongzhong, zaozhonghui: eHui, shangui: eShangui, yuanshu: eYuanshu
  };

  /* ================= 三幅结局CG ================= */
  function endBurn(g, w, h, t) {
    sky(g, w, h, t, '#1a0c08', '#080503', 0);
    // 书堆
    for (var i = 0; i < 5; i++) rect(g, w * .1 + i * w * .17, h * .62, w * .16, h * .2, rgba(C.ink2, .9));
    // 火焰
    for (var f = 0; f < 7; f++) {
      var fx = w * (.14 + f * .12);
      flame(g, fx, h * .64, h * (.12 + hn(f) * .08), t, f);
    }
    glow(g, w * .5, h * .56, w * .5, C.cinnabar, .22);
    // 飞灰
    for (var a = 0; a < 30; a++) {
      var ax = hn(a * 3) * w + Math.sin(t + a) * 10;
      var ay = h - ((t * (20 + hn(a) * 30) + hn(a * 7) * h) % h);
      g.fillStyle = rgba(a % 4 === 0 ? C.cinnabar : C.candle, .3 + hn(a) * .5);
      g.fillRect(ax, ay, 2 + hn(a) * 3, 2 + hn(a) * 3);
    }
  }
  function endSeal(g, w, h, t) {
    sky(g, w, h, t, '#0d1013', '#050708', 0);
    // 井
    var cx = w * .5, cy = h * .66;
    ellipse(g, cx, cy, w * .28, h * .07, rgba('#0a1014', .95), rgba(C.slate, .4), 2);
    poly(g, [[cx - w * .28, cy], [cx - w * .28, cy + h * .16], [cx + w * .28, cy + h * .16], [cx + w * .28, cy]], rgba(C.slateD, .7));
    // 三道锁链
    for (var i = 0; i < 3; i++) {
      var ang = -Math.PI / 2 + (i - 1) * .7;
      var ex = cx + Math.cos(ang) * w * .3, ey = cy + Math.sin(ang) * h * .4;
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(ex, ey);
      g.strokeStyle = rgba(C.candle, .4); g.lineWidth = 3; g.setLineDash([6, 5]); g.stroke(); g.setLineDash([]);
      glow(g, ex, ey, 16, C.cinnabar, .5);
    }
    // 封印符
    for (var s = 0; s < 5; s++) {
      var sx = w * (.15 + s * .18), sy = h * (.3 + Math.sin(t + s) * h * .02);
      g.save(); g.translate(sx, sy); g.rotate(Math.sin(t * .8 + s) * .15);
      rect(g, -8, -14, 16, 28, rgba(C.cinnabar, .5));
      line(g, 0, -10, 0, 10, rgba(C.candle, .7), 1);
      g.restore();
    }
  }
  function endLive(g, w, h, t) {
    sky(g, w, h, t, '#111014', '#070608', 0);
    // 阴阳半月
    var cx = w * .5, cy = h * .34, r = w * .17;
    glow(g, cx - r * .5, cy, r * 1.6, C.candle, .18);
    glow(g, cx + r * .5, cy, r * 1.6, C.slate, .18);
    ellipse(g, cx - r * .5, cy, r * .8, r * .8, rgba(C.candle, .35));
    ellipse(g, cx + r * .5, cy, r * .8, r * .8, rgba(C.slate, .3));
    // 双影
    poly(g, [[cx - w * .2, h * .82], [cx - w * .16, h * .48], [cx - w * .1, h * .46], [cx - w * .07, h * .82]], rgba(C.candle, .22));
    poly(g, [[cx + w * .07, h * .82], [cx + w * .1, h * .46], [cx + w * .16, h * .48], [cx + w * .2, h * .82]], rgba(C.slate, .25));
    // 灯笼
    var lx = w * .5, ly = h * .62 + Math.sin(t * 1.2) * 4;
    line(g, lx, h * .44, lx, ly - h * .04, rgba(C.candle, .3), 1);
    ellipse(g, lx, ly, w * .035, h * .045, rgba(C.cinnabar, .5), rgba(C.candle, .5), 1);
    flame(g, lx, ly + h * .04, h * .03, t, 0);
    dust(g, w, h, t, 22, C.candle, .35);
  }
  var ENDINGS = { burn: endBurn, seal: endSeal, live: endLive };

  /* ================= 导出 ================= */
  Z.art = {
    colors: C,
    scene: function (key, g, w, h, t) {
      var fn = SCENES[key] || SCENES.library;
      var k = SCENES[key] ? key : 'library';
      g.save(); fn(g, w, h, t || 0); g.restore();
      g.save(); postAtmosphere(g, w, h, t || 0, k); g.restore();
    },
    enemy: function (key, g, w, h, t, opt) {
      var fn = ENEMIES[key] || eShudu;
      g.save(); fn(g, w, h, t || 0, opt || {}); g.restore();
    },
    ending: function (key, g, w, h, t) {
      var fn = ENDINGS[key] || ENDINGS.seal;
      g.save(); fn(g, w, h, t || 0); g.restore();
    },
    hasScene: function (k) { return !!SCENES[k]; }
  };

})(window);
