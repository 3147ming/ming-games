/* ========== ui.js — Canvas 氛围层 + 通用 UI 工具 ==========
   全局命名空间 window.ZGSY，经典 script 加载，file:// 零 CORS。 */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function icon(name, cls) {
    return '<svg class="ico ' + (cls || '') + '"><use href="#i-' + name + '"></use></svg>';
  }
  function silhouette(name) {
    return '<svg viewBox="0 0 375 300" preserveAspectRatio="xMidYMid meet"><use href="#sil-' + name + '"></use></svg>';
  }
  Z.$ = $; Z.$$ = $$; Z.icon = icon; Z.silhouette = silhouette;

  /* ---------------- Canvas 氛围层 ---------------- */
  var FX = {
    canvas: null, ctx: null, w: 0, h: 0, dpr: 1,
    running: false, low: false, rain: false,
    t: 0, last: 0, raf: 0,
    fog: [], flames: [], drops: [],
    fiberCanvas: null, glowCanvas: null, fogCanvas: null,
    phaseName: ''
  };

  function makeOffscreen(w, h) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(w)); c.height = Math.max(1, Math.floor(h));
    return c;
  }

  // 纸纤维与旧痕：离屏预生成一次，禁止每帧重绘
  function buildFiber() {
    var c = makeOffscreen(FX.w, FX.h), g = c.getContext('2d');
    var i, n = Math.floor(FX.w * FX.h / 900);
    for (i = 0; i < n; i++) {
      var x = Math.random() * FX.w, y = Math.random() * FX.h;
      var a = 0.02 + Math.random() * 0.05;
      g.strokeStyle = 'rgba(232,192,122,' + a + ')';
      g.lineWidth = Math.random() < .2 ? 1.2 : .6;
      g.beginPath(); g.moveTo(x, y);
      g.lineTo(x + 4 + Math.random() * 16, y + (Math.random() - .5) * 2);
      g.stroke();
    }
    // 旧痕：几处淡淡的水渍圆
    for (i = 0; i < 5; i++) {
      var cx = Math.random() * FX.w, cy = Math.random() * FX.h, r = 30 + Math.random() * 90;
      var gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, 'rgba(111,127,134,0)');
      gr.addColorStop(.82, 'rgba(111,127,134,.035)');
      gr.addColorStop(1, 'rgba(111,127,134,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    }
    FX.fiberCanvas = c;
  }

  // 烛火光晕：预生成一张径向渐变图，每帧 drawImage + alpha 呼吸
  function buildGlow() {
    var s = 256, c = makeOffscreen(s, s), g = c.getContext('2d');
    var gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(232,192,122,.62)');
    gr.addColorStop(.28, 'rgba(232,192,122,.22)');
    gr.addColorStop(.65, 'rgba(178,58,47,.07)');
    gr.addColorStop(1, 'rgba(232,192,122,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
    FX.glowCanvas = c;
  }

  // 雾团：预生成柔和椭圆雾
  function buildFog() {
    var s = 360, c = makeOffscreen(s, s), g = c.getContext('2d');
    var gr = g.createRadialGradient(s / 2, s / 2, 10, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(111,127,134,.16)');
    gr.addColorStop(.55, 'rgba(111,127,134,.07)');
    gr.addColorStop(1, 'rgba(111,127,134,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
    FX.fogCanvas = c;
  }

  function resize() {
    if (!FX.canvas) return;
    FX.dpr = Math.min(root.devicePixelRatio || 1, 2);
    FX.w = FX.canvas.clientWidth; FX.h = FX.canvas.clientHeight;
    FX.canvas.width = Math.floor(FX.w * FX.dpr);
    FX.canvas.height = Math.floor(FX.h * FX.dpr);
    FX.ctx.setTransform(FX.dpr, 0, 0, FX.dpr, 0, 0);
    buildFiber(); buildGlow(); buildFog();
    layoutActors();
  }

  function layoutActors() {
    FX.flames = [
      { x: FX.w * .16, y: FX.h * .30, s: 150, ph: 0 },
      { x: FX.w * .84, y: FX.h * .38, s: 120, ph: 1.7 }
    ];
    FX.fog = [
      { y: FX.h * .22, s: 1.15, sp: .012, ph: 0 },
      { y: FX.h * .48, s: 1.35, sp: -.009, ph: 2 },
      { y: FX.h * .72, s: 1.0, sp: .017, ph: 4 }
    ];
    FX.drops = [];
    var n = FX.low ? 24 : 60;
    for (var i = 0; i < n; i++) {
      FX.drops.push({ x: Math.random() * FX.w, y: Math.random() * FX.h,
        len: 8 + Math.random() * 16, sp: 180 + Math.random() * 220, a: .08 + Math.random() * .14 });
    }
  }

  function frame(ts) {
    if (!FX.running) return;
    var dt = FX.last ? (ts - FX.last) / 1000 : 0; FX.last = ts;
    if (dt > .06) dt = .06;
    FX.t += dt;
    draw(dt);
    FX.raf = requestAnimationFrame(frame);
  }

  function draw(dt) {
    var g = FX.ctx, w = FX.w, h = FX.h;
    if (!g) return;
    g.clearRect(0, 0, w, h);

    // 底层墨色渐变
    var bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0e0b09'); bg.addColorStop(.6, '#100d0a'); bg.addColorStop(1, '#080605');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);

    // 夜雾多层平移
    if (!FX.low) {
      for (var i = 0; i < FX.fog.length; i++) {
        var f = FX.fog[i];
        var off = ((FX.t * f.sp * 100) + i * 90) % (w + 200) - 100;
        g.globalAlpha = .8;
        g.drawImage(FX.fogCanvas, off - 80, f.y - 120, 360 * f.s, 240 * f.s);
        g.drawImage(FX.fogCanvas, off + w - 60, f.y - 120, 360 * f.s, 240 * f.s);
      }
    } else {
      g.globalAlpha = .5;
      g.drawImage(FX.fogCanvas, 0, h * .45 - 100, w, 220);
    }

    // 烛火呼吸（径向渐变图 + 随机闪烁）
    for (var k = 0; k < FX.flames.length; k++) {
      var fl = FX.flames[k];
      var pulse = .62 + .38 * Math.sin(FX.t * 1.8 + fl.ph);
      var flick = .9 + Math.random() * .2;
      var a = Math.min(1, pulse * flick);
      var s = fl.s * (0.94 + .08 * Math.sin(FX.t * 2.6 + fl.ph));
      g.globalAlpha = a;
      g.drawImage(FX.glowCanvas, fl.x - s / 2, fl.y - s / 2, s, s);
      // 烛芯亮点
      g.globalAlpha = a * .9;
      g.fillStyle = '#f6dc9c';
      g.beginPath(); g.arc(fl.x, fl.y, 2.4, 0, Math.PI * 2); g.fill();
    }

    // 檐滴雨丝（按章节开关）
    if (FX.rain) {
      g.strokeStyle = 'rgba(111,127,134,.5)'; g.lineWidth = 1;
      g.beginPath();
      for (var d = 0; d < FX.drops.length; d++) {
        var dp = FX.drops[d];
        dp.y += dp.sp * dt; dp.x -= dp.sp * dt * .18;
        if (dp.y > h + 20) { dp.y = -20; dp.x = Math.random() * (w + 60); }
        if (dp.x < -20) dp.x = w + 20;
        g.moveTo(dp.x, dp.y); g.lineTo(dp.x - dp.len * .18, dp.y + dp.len);
      }
      g.stroke();
    }

    // 纸纤维与旧痕（离屏图，每帧一次 drawImage）
    g.globalAlpha = 1;
    if (FX.fiberCanvas) g.drawImage(FX.fiberCanvas, 0, 0, w, h);

    // 底部压暗，保证文字可读
    var shade = g.createLinearGradient(0, h * .55, 0, h);
    shade.addColorStop(0, 'rgba(8,6,5,0)'); shade.addColorStop(1, 'rgba(8,6,5,.55)');
    g.fillStyle = shade; g.fillRect(0, h * .55, w, h * .45);
  }

  var FXapi = {
    init: function (canvas) {
      FX.canvas = canvas; FX.ctx = canvas.getContext('2d');
      FX.low = (root.localStorage.getItem('zgsy_lowfx') === '1');
      root.addEventListener('resize', resize);
      resize();
      // 页面隐藏时暂停动画
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) FXapi.pause(); else FXapi.resume();
      });
    },
    start: function () {
      if (FX.running) return;
      FX.running = true; FX.last = 0; FX.raf = requestAnimationFrame(frame);
    },
    pause: function () {
      FX.running = false; if (FX.raf) cancelAnimationFrame(FX.raf); FX.raf = 0;
    },
    resume: function () {
      if (FX.running) return;
      FX.running = true; FX.last = 0; FX.raf = requestAnimationFrame(frame);
    },
    setLow: function (v) {
      FX.low = !!v;
      root.localStorage.setItem('zgsy_lowfx', FX.low ? '1' : '0');
      layoutActors();
    },
    getLow: function () { return FX.low; },
    setRain: function (v) { FX.rain = !!v; },
    setPhase: function (name) { FX.phaseName = name || ''; }
  };
  Z.fx = FXapi;

  /* ---------------- 通用 UI 工具 ---------------- */
  var toastTimer = 0;
  var UI = {
    toast: function (msg, ms) {
      var el = $('#toast'); if (!el) return;
      el.textContent = msg; el.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { el.classList.remove('show'); }, ms || 1600);
    },

    // 墨迹转场：≤400ms，中点执行回调
    transition: function (cb) {
      var el = $('#transition'); if (!el) { if (cb) cb(); return; }
      el.className = 'transition ink-in';
      setTimeout(function () {
        if (cb) cb();
        el.className = 'transition ink-out';
        setTimeout(function () { el.className = 'transition'; }, 400);
      }, 380);
    },

    updateStats: function (s) {
      var hp = $('#num-hp'), mp = $('#num-mp'), ink = $('#num-ink');
      var bh = $('#bar-hp'), bm = $('#bar-mp');
      if (bh) bh.style.width = Math.max(0, s.hp / s.hpMax * 100) + '%';
      if (bm) bm.style.width = Math.max(0, s.mp / s.mpMax * 100) + '%';
      if (hp) hp.textContent = Math.max(0, Math.round(s.hp)) + '/' + s.hpMax;
      if (mp) mp.textContent = Math.max(0, Math.round(s.mp)) + '/' + s.mpMax;
      if (ink) ink.textContent = s.clues || 0;
    },

    setScene: function (sil, title, chapter) {
      var st = $('#scene-title'), ct = $('#chapter-tag');
      // sil 参数沿用场景 key，驱动动态插画
      if (Z.scene) { Z.scene.set(sil || 'library'); Z.scene.start(); }
      if (st) st.textContent = title || '';
      if (ct) ct.textContent = chapter || '';
    },

    // 清理场景热点
    clearHotspots: function () { var h = $('#hotspots'); if (h) h.innerHTML = ''; },

    // 添加热点：pos 为 {x:0-100,y:0-100} 百分比
    addHotspot: function (opt) {
      var h = $('#hotspots'); if (!h) return;
      var b = document.createElement('button');
      b.className = 'hotspot';
      b.style.left = opt.x + '%'; b.style.top = opt.y + '%';
      b.setAttribute('aria-label', opt.label || '观察');
      b.innerHTML = icon(opt.icon || 'help') + (opt.label ? '<span class="hs-label">' + opt.label + '</span>' : '');
      b.addEventListener('click', function () { if (opt.onClick) opt.onClick(b); });
      h.appendChild(b);
      return b;
    },

    setNarration: function (speaker, text) {
      var sp = $('#speaker'), nr = $('#narration');
      if (sp) sp.textContent = speaker || '';
      if (!nr) return;
      // 逐字浮现：轻触旁白区可立即显示全文
      var self = this;
      var full = text || '';
      this.typeFull = full;
      var lowFx = Z.fx && Z.fx.getLow && Z.fx.getLow();
      var instant = lowFx || full.length <= 2;
      if (self.typeTimer) { clearInterval(self.typeTimer); self.typeTimer = 0; }
      self.isTyping = false;
      if (instant) { nr.textContent = full; return; }
      var i = 0;
      nr.textContent = '';
      self.isTyping = true;
      self.typeTimer = setInterval(function () {
        i += 1;
        nr.textContent = full.slice(0, i);
        if (i >= full.length) {
          clearInterval(self.typeTimer); self.typeTimer = 0; self.isTyping = false;
        }
      }, 24);
    },
    /** 轻触时补全当前旁白；返回是否确实补全了（调用方据此决定是否推进剧情） */
    finishTyping: function () {
      var nr = $('#narration');
      if (!this.isTyping) return false;
      if (this.typeTimer) { clearInterval(this.typeTimer); this.typeTimer = 0; }
      this.isTyping = false;
      if (nr) nr.textContent = this.typeFull || '';
      return true;
    },

    // 渲染旁白选项：choices=[{text,onClick,disabled,icon}]
    renderChoices: function (choices) {
      var box = $('#choices'); if (!box) return;
      box.innerHTML = '';
      (choices || []).forEach(function (c) {
        var b = document.createElement('button');
        b.className = 'wood-btn';
        b.innerHTML = (c.icon ? icon(c.icon) : '') + '<span>' + c.text + '</span>';
        if (c.disabled) b.disabled = true;
        b.addEventListener('click', function () { if (c.onClick) c.onClick(); });
        box.appendChild(b);
      });
    },

    // 覆盖层：content 为 HTML 字符串，返回 sheet 节点
    showSheet: function (html, opts) {
      var ov = $('#overlay'); if (!ov) return null;
      ov.innerHTML = '<div class="sheet">' + html + '</div>';
      ov.classList.add('show');
      if (opts && opts.dismissable) {
        ov.onclick = function (e) { if (e.target === ov) UI.closeSheet(); };
      } else ov.onclick = null;
      return ov.querySelector('.sheet');
    },
    closeSheet: function () {
      var ov = $('#overlay'); if (!ov) return;
      ov.classList.remove('show'); ov.innerHTML = ''; ov.onclick = null;
    },
    sheetOpen: function () { var ov = $('#overlay'); return ov && ov.classList.contains('show'); },

    // 战斗飘字
    floatText: function (text, kind, x, y) {
      var el = document.createElement('div');
      el.className = 'dmg-float' + (kind ? ' ' + kind : '');
      el.textContent = text;
      el.style.left = (x != null ? x : root.innerWidth / 2) + 'px';
      el.style.top = (y != null ? y : root.innerHeight / 2) + 'px';
      document.body.appendChild(el);
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 850);
    },
    shake: function () {
      var app = $('#app'); if (!app) return;
      app.classList.remove('screen-shake');
      void app.offsetWidth;
      app.classList.add('screen-shake');
      setTimeout(function () { app.classList.remove('screen-shake'); }, 320);
    },

    showMainUI: function (yes) {
      ['#topbar', '#stage', '#panel'].forEach(function (s) {
        var el = $(s); if (el) el.classList.toggle('hidden', !yes);
      });
    },

    /** 背包：查看与使用道具、进入合成 */
    openBag: function () {
      var E = Z.engine, s = E.state;
      if (!s) return;
      function render() {
        var cells = s.inventory.map(function (id) {
          var it = Z.ITEMS[id] || { name: id, icon: 'help', desc: '' };
          return '<button class="bag-cell" data-id="' + id + '">' + icon(it.icon) +
                 '<span class="nm">' + it.name + '</span></button>';
        }).join('') || '<div class="craft-result">背包空空如也。</div>';
        var html = '<h2>背包</h2><div class="sub">' + s.inventory.length + ' 件随身之物</div>' +
          '<div class="bag-grid">' + cells + '</div>' +
          '<div class="puzzle-fb" id="bag-desc" style="min-height:40px">点选一件查看</div>' +
          '<div class="sep"></div>' +
          '<button class="wood-btn" id="bag-craft">' + icon('inkstone') + '砚台合成</button>' +
          '<button class="wood-btn small" id="bag-close" style="margin-top:8px">收起</button>';
        var sheet = UI.showSheet(html);
        Array.prototype.forEach.call(sheet.querySelectorAll('.bag-cell'), function (b) {
          b.addEventListener('click', function () {
            var it = Z.ITEMS[b.dataset.id] || {};
            var d = sheet.querySelector('#bag-desc');
            d.textContent = (it.name || b.dataset.id) + '：' + (it.desc || '');
            Z.audio.play('click');
          });
        });
        sheet.querySelector('#bag-craft').addEventListener('click', function () {
          Z.puzzle.openCraft(function () { UI.openBag(); });
        });
        sheet.querySelector('#bag-close').addEventListener('click', function () { UI.closeSheet(); });
      }
      render();
    },

    /** 设置：低特效 / 音效 / 清档 */
    openSettings: function () {
      var low = Z.fx.getLow(), snd = Z.audio.isOn();
      var html = '<h2>设置</h2><div class="sub">静夜读书，宜简宜静</div>' +
        '<div class="setting-row"><div class="lbl">' + icon('spark') + '低特效模式</div>' +
          '<div class="toggle' + (low ? ' on' : '') + '" id="tg-fx"><i></i></div></div>' +
        '<div class="setting-row"><div class="lbl">' + icon('bell') + '合成音效</div>' +
          '<div class="toggle' + (snd ? ' on' : '') + '" id="tg-snd"><i></i></div></div>' +
        '<div class="setting-row"><div class="lbl">' + icon('scroll') + '存读档</div>' +
          '<span style="font-size:12px;color:var(--slate)">' +
            (Z.save.savedAt() ? new Date(Z.save.savedAt()).toLocaleString('zh-CN') : '暂无存档') +
          '</span></div>' +
        '<div class="sep"></div>' +
        '<button class="wood-btn" id="set-save">保存进度</button>' +
        '<button class="wood-btn" id="set-load" style="margin-top:8px">读取存档</button>' +
        '<button class="wood-btn danger" id="set-clear" style="margin-top:8px">清除存档</button>' +
        '<button class="wood-btn small" id="set-close" style="margin-top:8px">返回</button>';
      var sheet = UI.showSheet(html);
      function bindToggle(sel, get, set) {
        var t = sheet.querySelector(sel);
        t.addEventListener('click', function () { set(!get()); t.classList.toggle('on', !get()); });
      }
      bindToggle('#tg-fx', function () { return Z.fx.getLow(); }, function (v) { Z.fx.setLow(v); });
      bindToggle('#tg-snd', function () { return Z.audio.isOn(); }, function (v) { Z.audio.setOn(v); });
      sheet.querySelector('#set-save').addEventListener('click', function () {
        Z.engine.persist(); UI.toast('进度已保存'); Z.audio.play('item');
      });
      sheet.querySelector('#set-load').addEventListener('click', function () {
        if (!Z.save.has()) { UI.toast('暂无存档'); return; }
        UI.closeSheet(); Z.story.continueGame(); UI.toast('已读取存档');
      });
      sheet.querySelector('#set-clear').addEventListener('click', function () {
        if (sheet.querySelector('#confirm-clear')) return;
        var b = document.createElement('button');
        b.id = 'confirm-clear'; b.className = 'wood-btn danger'; b.textContent = '确定清除？此操作不可撤销';
        b.style.marginTop = '6px';
        b.addEventListener('click', function () { Z.save.clear(); UI.toast('存档已清除'); UI.closeSheet(); });
        sheet.insertBefore(b, sheet.querySelector('#set-close'));
      });
      sheet.querySelector('#set-close').addEventListener('click', function () { UI.closeSheet(); });
    },

    /** 图鉴：敌人 / 道具 / 成就 */
    openCodex: function () {
      var E = Z.engine, s = E.state;
      function enemyTab() {
        return Object.keys(Z.ENEMIES).map(function (k) {
          var e = Z.ENEMIES[k];
          return '<div class="codex-item"><b>' + e.name + '</b> · ' + e.rank + '<br>' + e.desc + '</div>';
        }).join('');
      }
      function itemTab() {
        return Object.keys(Z.ITEMS).map(function (k) {
          var it = Z.ITEMS[k];
          return '<div class="codex-item"><b>' + it.name + '</b><br>' + it.desc + '</div>';
        }).join('');
      }
      function achTab() {
        return E.ACHIEVEMENTS.map(function (a) {
          var got = s.achievements.indexOf(a.id) >= 0;
          return '<div class="ach-item' + (got ? ' got' : '') + '">' + icon(got ? 'fu' : 'lock') +
                 '<div><b>' + a.name + '</b><br>' + a.desc + '</div></div>';
        }).join('');
      }
      function endingTab() {
        var defs = {
          burn: { seal: '焚', title: '焚书', hint: '让一切烧成灰烬' },
          seal: { seal: '镇', title: '镇妖', hint: '以信物镇回井底' },
          live: { seal: '生', title: '共生', hint: '与院主各守一半' }
        };
        var got = 0;
        var html = Object.keys(defs).map(function (k) {
          var unlocked = s.achievements && s.achievements.indexOf('ending_' + k) >= 0;
          if (unlocked) got++;
          return '<div class="ach-item' + (unlocked ? ' got' : '') + '">' +
            '<div class="ending-codex-seal">' + (unlocked ? defs[k].seal : '？') + '</div>' +
            '<div><b>' + (unlocked ? defs[k].title : '未解锁') + '</b><br>' +
            (unlocked ? defs[k].hint : '—— 尚未抵达的结局 ——') + '</div></div>';
        }).join('');
        return '<div class="ending-progress">结局收集 ' + got + ' / 3</div>' + html;
      }
      var html = '<h2>图鉴</h2><div class="sub">所见所闻，皆成卷帙</div>' +
        '<div class="codex-tabs"><button class="codex-tab on" data-t="e">妖异</button>' +
        '<button class="codex-tab" data-t="i">器物</button>' +
        '<button class="codex-tab" data-t="a">成就</button>' +
        '<button class="codex-tab" data-t="o">结局</button></div>' +
        '<div class="codex-list" id="codex-list">' + enemyTab() + '</div>' +
        '<div class="sep"></div><button class="wood-btn small" id="codex-close">收起</button>';
      var sheet = UI.showSheet(html);
      Array.prototype.forEach.call(sheet.querySelectorAll('.codex-tab'), function (b) {
        b.addEventListener('click', function () {
          Array.prototype.forEach.call(sheet.querySelectorAll('.codex-tab'), function (x) { x.classList.remove('on'); });
          b.classList.add('on');
          var list = sheet.querySelector('#codex-list');
          var t = b.dataset.t;
          list.innerHTML = t === 'e' ? enemyTab() : t === 'i' ? itemTab() : t === 'a' ? achTab() : endingTab();
        });
      });
      sheet.querySelector('#codex-close').addEventListener('click', function () { UI.closeSheet(); });
    }
  };
  Z.ui = UI;

})(window);
