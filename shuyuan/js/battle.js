/* ========== battle.js — 回合战斗（结印 / 符箓 / 器物） ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};
  var E = Z.engine;

  var Battle = {
    enemy: null, logs: [], busy: false, evade: false, ward: false, burn: 0,
    fxCanvas: null, fxCtx: null, intent: null, observed: false,

    /** 预告敌人下一招：让玩家据此决定防守/抢攻 */
    rollIntent: function () {
      var en = this.enemy, def = en.def;
      var moves = en.phase >= 3 && def.phase3 ? def.phase3.moves
        : en.phase === 2 && def.phase2 ? def.phase2.moves : def.moves;
      var mv = moves[Math.floor(Math.random() * moves.length)];
      var heavy = /倾|崩|覆|啸|浪|钟|压|海/.test(mv);
      this.intent = { move: mv, heavy: heavy };
    },

    start: function (enemyId) {
      var def = Z.ENEMIES[enemyId];
      if (!def) { Z.ui.toast('敌人数据缺失：' + enemyId); return; }
      this.enemy = {
        id: enemyId, def: def, hp: def.hp, max: def.hp,
        atk: def.atk, defen: def.def, phase: 1, name: def.name
      };
      this.logs = []; this.busy = false; this.evade = false; this.ward = false; this.burn = 0;
      this.intent = null; this.observed = false; this.rollIntent();
      Z.ui.closeSheet();
      var intro = Z.BATTLE_INTRO[enemyId] || (def.name + '挡在前方。');
      this.log(def.name + ' · ' + def.rank);
      this.log(intro);
      E.state.battles++; E.persist();
      this.render();
      Z.audio.play(def.boss ? 'bell' : 'hit');
    },

    log: function (txt) {
      this.logs.push(txt);
      if (this.logs.length > 12) this.logs.shift();
    },

    render: function (extra) {
      var en = this.enemy, s = E.state, self = this;
      var phaseTxt = en.def.boss
        ? (en.phase === 1 ? '一相' : en.phase === 2 ? '二相 · 怒' : '三相 · 真形')
        : en.phase > 1 ? '二相' : en.def.rank;
      var barW = Math.max(0, en.hp / en.max * 100);
      var hpW = Math.max(0, s.hp / s.hpMax * 100);
      var mpW = Math.max(0, s.mp / s.mpMax * 100);
      var html =
        '<div class="battle-hud">' +
          '<div class="enemy-name">' + en.name + '</div>' +
          '<div class="enemy-phase">' + phaseTxt + '</div>' +
          '<div class="enemy-art" id="enemy-art"><canvas id="enemy-canvas"></canvas><div class="enemy-art-title">' + (en.def.name || '') + '</div></div>' +
          '<div class="enemy-bar"><i style="width:' + barW + '%"></i><span>' + Math.max(0, Math.round(en.hp)) + '/' + en.max + '</span></div>' +
          '<div class="intent-line' + (this.observed ? ' observed' : '') + '">' +
            (this.observed
              ? '<span class="intent-tag">意图</span> 下一招 · <b>' + (this.intent ? this.intent.move : '——') + '</b>' + (this.intent && this.intent.heavy ? ' <em>杀势甚重</em>' : '')
              : '<span class="intent-tag">意图</span> 迷雾未散，静观其变') +
          '</div>' +
          '<div class="enemy-phase" style="margin-top:8px">心灯 <b style="color:var(--cinnabar)">' + Math.round(s.hp) + '</b>' +
            ' · 灵力 <b style="color:var(--slate)">' + Math.round(s.mp) + '</b>' +
            ' · 胆识 ' + s.courage + ' · 定力 ' + s.composure + '</div>' +
          '<div style="display:flex;gap:6px;margin-top:6px">' +
            '<div class="enemy-bar" style="flex:1"><i style="width:' + hpW + '%;background:linear-gradient(90deg,#7d281f,#b23a2f)"></i></div>' +
            '<div class="enemy-bar" style="flex:1"><i style="width:' + mpW + '%;background:linear-gradient(90deg,#48565c,#6f7f86)"></i></div>' +
          '</div>' +
          '<div class="battle-log" id="battle-log">' + this.logs.map(function (l) { return '<div>' + l + '</div>'; }).join('') + '</div>' +
          (extra || '') +
          '<div class="turn-actions" id="turn-actions">' +
            '<button class="wood-btn" data-act="attack">' + Z.icon('brush') + '结印<small>普攻·回灵</small></button>' +
            '<button class="wood-btn" data-act="skill">' + Z.icon('fu') + '符箓<small>耗灵力·六法</small></button>' +
            '<button class="wood-btn" data-act="item">' + Z.icon('bag') + '器物<small>用道具</small></button>' +
          '</div>' +
          '<button class="observe-btn" data-act="observe">' + Z.icon('help') + (this.observed ? '已窥破其意图' : '凝目 · 窥其下一步') + '</button>' +
        '</div>';
      var sheet = Z.ui.showSheet(html);
      self.sheet = sheet;
      if (!this.busy) {
        Array.prototype.forEach.call(sheet.querySelectorAll('[data-act]'), function (b) {
          b.addEventListener('click', function () { self.choose(b.dataset.act); });
        });
      }
      // 启动怪物立绘动画（含阶段变化）
      var artCanvas = sheet.querySelector('#enemy-canvas');
      if (artCanvas && Z.scene) {
        Z.scene.enemyCanvas(artCanvas, en.id, { phase: en.phase, flash: 0 });
      }
      var log = sheet.querySelector('#battle-log'); if (log) log.scrollTop = log.scrollHeight;
      Z.ui.updateStats(s);
    },

    choose: function (act) {
      if (this.busy) return;
      Z.audio.play('click');
      if (act === 'attack') this.doAttack();
      else if (act === 'skill') this.showSkills();
      else if (act === 'item') this.showItems();
      else if (act === 'observe') {
        this.observed = true;
        Z.audio.play('page');
        this.log('你凝神窥视，看破了它的下一步。');
        this.render();
      }
    },

    doAttack: function () {
      var s = E.state, self = this;
      var dmg = Math.max(1, Math.round(s.courage + 2 + Math.random() * 6 - this.enemy.defen * .4));
      s.mp = Math.min(s.mpMax, s.mp + 3);
      this.dealDamage(dmg, '结印', 'inkBurst', '#b23a2f');
      this.log('你结印推掌，造成 ' + dmg + ' 点伤害，灵力 +3。');
      Z.ui.updateStats(s);
      // 普攻也要结算击杀与敌人回合
      if (this.enemy.hp <= 0) this.win();
      else this.enemyTurn();
    },

    showSkills: function () {
      var s = E.state, self = this;
      var cards = Z.SKILL_ORDER.map(function (id) {
        var sk = Z.SKILLS[id];
        var ok = s.mp >= sk.cost;
        return '<button class="skill-card" data-sk="' + id + '"' + (ok ? '' : ' disabled') + '>' +
          '<div class="sk-name">' + Z.icon(sk.icon) + sk.name + '</div>' +
          '<div class="sk-desc">' + sk.desc + '</div>' +
          '<div class="sk-cost">灵力 ' + sk.cost + (ok ? '' : ' · 不足') + '</div>' +
          '</button>';
      }).join('');
      this.render('<div class="skill-grid">' + cards + '</div>' +
        '<button class="wood-btn small" id="cancel-panel" style="margin:8px 0">返回</button>');
      Array.prototype.forEach.call(this.sheet.querySelectorAll('.skill-card'), function (b) {
        b.addEventListener('click', function () { self.useSkill(b.dataset.sk); });
      });
      this.sheet.querySelector('#cancel-panel').addEventListener('click', function () { self.render(); });
    },

    useSkill: function (id) {
      var sk = Z.SKILLS[id], s = E.state;
      if (s.mp < sk.cost) { Z.ui.toast('灵力不足'); return; }
      s.mp -= sk.cost;
      E.persist();
      this.log('你施展「' + sk.name + '」。');
      Z.audio.play('talisman');

      var self = this;
      this.playFx(sk.fx, sk.color, function () {
        var notes = [];
        if (sk.self) {
          if (sk.self.hp) { s.hp = Math.min(s.hpMax, s.hp + sk.self.hp); notes.push('心灯 +' + sk.self.hp); }
          if (sk.self.mp) { s.mp = Math.min(s.mpMax, s.mp + sk.self.mp); notes.push('灵力 +' + sk.self.mp); }
          if (sk.self.composure) { s.composure += sk.self.composure; notes.push('定力 +' + sk.self.composure); }
        }
        if (sk.evade) self.evade = true;
        if (sk.shake) Z.ui.shake();
        if (sk.power > 0) {
          var dmg = sk.pierce
            ? Math.round(sk.power + s.courage * .5 + Math.random() * 6)
            : Math.max(1, Math.round(sk.power + s.courage * .6 + Math.random() * 6 - self.enemy.defen * (sk.pierce ? 0 : .5)));
          if (sk.burn) self.burn = Math.max(self.burn, sk.burn);
          self.dealDamage(dmg, sk.name, sk.fx, sk.color);
          self.log('「' + sk.name + '」造成 ' + dmg + ' 点伤害' + (sk.pierce ? '（无视防御）' : '') + '。');
        }
        if (notes.length) { self.log(notes.join(' · ')); Z.ui.floatText(notes.join(' '), 'heal'); }
        Z.ui.updateStats(s);
        if (self.enemy.hp <= 0) self.win();
        else self.enemyTurn();
      });
    },

    showItems: function () {
      var s = E.state, self = this;
      var usable = s.inventory.filter(function (id) {
        return id === 'tea' || id === 'fu' || id === 'ward' || id === 'changming';
      });
      if (!usable.length) {
        this.render('<div class="puzzle-fb">没有可在战斗中使用的器物。</div>' +
          '<button class="wood-btn small" id="cancel-panel" style="margin:8px 0">返回</button>');
      } else {
        var cards = usable.map(function (id) {
          var it = Z.ITEMS[id];
          return '<button class="skill-card" data-item="' + id + '">' +
            '<div class="sk-name">' + Z.icon(it.icon) + it.name + '</div>' +
            '<div class="sk-desc">' + it.desc + '</div></button>';
        }).join('');
        this.render('<div class="skill-grid">' + cards + '</div>' +
          '<button class="wood-btn small" id="cancel-panel" style="margin:8px 0">返回</button>');
        Array.prototype.forEach.call(this.sheet.querySelectorAll('.skill-card'), function (b) {
          b.addEventListener('click', function () { self.useItem(b.dataset.item); });
        });
      }
      this.sheet.querySelector('#cancel-panel').addEventListener('click', function () { self.render(); });
    },

    useItem: function (id) {
      var s = E.state, self = this;
      E.apply({ removeItem: id });
      Z.audio.play('item');
      if (id === 'tea') {
        s.hp = Math.min(s.hpMax, s.hp + 25);
        this.log('饮下清茶，心灯 +25。'); Z.ui.floatText('+25', 'heal');
      } else if (id === 'changming') {
        s.mp = Math.min(s.mpMax, s.mp + 20); s.hp = Math.min(s.hpMax, s.hp + 10);
        this.log('长明灯照，灵力 +20，心灯 +10。'); Z.ui.floatText('+20', 'heal');
      } else if (id === 'ward') {
        this.ward = true; this.log('镇身符护体，可挡下次暗算。'); Z.ui.floatText('护', 'heal');
      } else if (id === 'fu') {
        this.playFx('inkBurst', '#b23a2f', function () {
          var dmg = Math.round(26 + s.courage * .4 - self.enemy.defen * .4);
          self.dealDamage(dmg, '黄符', 'inkBurst', '#b23a2f');
          self.log('黄符燃起，造成 ' + dmg + ' 点伤害。');
          if (self.enemy.hp <= 0) self.win(); else self.enemyTurn();
        });
        return;
      }
      Z.ui.updateStats(s);
      this.render();
      this.enemyTurn();
    },

    /** 统一伤害结算：攻击方 → 受击方 → 减伤 → 最终伤害 */
    dealDamage: function (dmg, source, fx, color) {
      this.enemy.hp = Math.max(0, this.enemy.hp - dmg);
      this.playFx(fx || 'inkBurst', color || '#b23a2f');
      Z.ui.floatText('-' + dmg, dmg >= 25 ? 'crit' : '');
      var art = this.sheet && this.sheet.querySelector('#enemy-art');
      if (art) { art.classList.remove('hit'); void art.offsetWidth; art.classList.add('hit'); }
      Z.audio.play('attack');
      this.checkPhase();
      this.refreshArt(0.75); // 受击闪白 + 阶段同步
      if (this.sheet) {
        var bar = this.sheet.querySelector('.enemy-bar i');
        if (bar) bar.style.width = Math.max(0, this.enemy.hp / this.enemy.max * 100) + '%';
        var sp = this.sheet.querySelector('.enemy-bar span');
        if (sp) sp.textContent = Math.max(0, Math.round(this.enemy.hp)) + '/' + this.enemy.max;
      }
    },

    /** 刷新怪物立绘（阶段变化 / 受击闪白） */
    refreshArt: function (flash) {
      if (!this.sheet || !Z.scene) return;
      var c = this.sheet.querySelector('#enemy-canvas');
      if (c) Z.scene.enemyCanvas(c, this.enemy.id, { phase: this.enemy.phase, flash: flash || 0 });
    },

    checkPhase: function () {
      var en = this.enemy, def = en.def;
      if (en.phase === 1 && def.phase2 && en.hp <= en.max * def.phase2.at) {
        en.phase = 2; en.name = def.phase2.name || en.name; en.atk += def.phase2.atkBonus || 0;
        this.log('【' + en.name + '】招式一变，攻势更急！');
        Z.ui.shake(); Z.ui.toast(en.name + ' · 二相', 1800);
      }
      if (en.phase === 2 && def.phase3 && en.hp <= en.max * def.phase3.at) {
        en.phase = 3; en.name = def.phase3.name || en.name; en.atk += def.phase3.atkBonus || 0;
        this.log('【' + en.name + '】现出真形，井水倒卷！');
        Z.ui.shake(); Z.ui.toast(en.name + ' · 真形', 1800);
      }
    },

    enemyTurn: function () {
      var self = this, s = E.state, en = this.enemy;
      this.busy = true; this.render();
      setTimeout(function () {
        if (self.burn > 0) {
          en.hp = Math.max(0, en.hp - self.burn);
          self.log('灼烧持续，敌人失去 ' + self.burn + ' 点心灯。');
          if (en.hp <= 0) { self.win(); return; }
        }
        if (self.evade) {
          self.log('你身形一缩，躲过了「' + ((self.intent && self.intent.move) || '这一击') + '」。');
          self.evade = false;
          self.rollIntent(); self.observed = false;
          self.busy = false; self.render(); return;
        }
        if (self.ward) {
          self.ward = false;
          self.log('镇身符碎裂，替你挡下「' + ((self.intent && self.intent.move) || '这一击') + '」。');
          Z.ui.floatText('挡下', 'heal');
          self.rollIntent(); self.observed = false;
          self.busy = false; self.render(); return;
        }
        // 使用已预告的招式（若存在），使「凝目」窥得的意图真实有效
        var mv = (self.intent && self.intent.move) || en.def.moves[0];
        var dmg = Math.max(1, Math.round(en.atk + Math.random() * 6 - s.composure * .55));
        if (self.intent && self.intent.heavy) dmg = Math.round(dmg * 1.35);
        s.hp = Math.max(0, s.hp - dmg);
        E.persist();
        self.log('【' + en.name + '】使出「' + mv + '」，你受到 ' + dmg + ' 点伤害。');
        Z.ui.floatText('-' + dmg, 'crit');
        Z.ui.shake(); Z.audio.play('hit');
        Z.ui.updateStats(s);
        if (s.hp <= 0) { self.lose(); return; }
        self.rollIntent();       // 预告下一招
        self.observed = false;   // 意图需重新窥视
        self.busy = false;
        self.render();
      }, 520);
    },

    win: function () {
      var self = this, en = this.enemy;
      this.busy = true;
      this.log('【' + en.name + '】化作墨烟散去。');
      E.state.kills++;
      E.apply({ mp: 8 });
      E.persist();
      Z.audio.play('win');
      this.render('<div class="puzzle-fb ok" style="text-align:center;font-size:15px">胜 · 获得墨痕与灵力</div>');
      setTimeout(function () { Z.ui.closeSheet(); Z.story.afterBattle(true); }, 1100);
    },

    lose: function () {
      Z.audio.play('lose');
      this.log('你眼前一黑，心灯将熄……');
      this.render('<div class="puzzle-fb no" style="text-align:center;font-size:15px">败 · 心灯重燃</div>');
      var self = this;
      setTimeout(function () { Z.ui.closeSheet(); Z.story.afterBattle(false); }, 1300);
    },

    /** 技能专属 Canvas 表现：6 技能各异 + 命中停顿，≤400ms */
    playFx: function (type, color, cb) {
      var c = this.fxCanvas;
      if (!c) {
        c = document.createElement('canvas');
        c.id = 'battle-fx';
        c.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:15;pointer-events:none';
        document.body.appendChild(c); this.fxCanvas = c;
      }
      var dpr = Math.min(root.devicePixelRatio || 1, 2);
      var w = root.innerWidth, h = root.innerHeight;
      c.width = Math.floor(w * dpr); c.height = Math.floor(h * dpr); c.style.display = 'block';
      var g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      var t0 = 0, dur = 400, done = false;
      var cx = w / 2, cy = h * .42;
      type = type || 'inkBurst';
      var col = color || '#b23a2f';

      function C2(hex, a) {
        var n = parseInt(hex.replace('#', ''), 16);
        return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
      }
      function rad(g2, x, y, r, hex, a) {
        var gr = g2.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, C2(hex, a)); gr.addColorStop(1, C2(hex, 0));
        g2.fillStyle = gr; g2.fillRect(x - r, y - r, r * 2, r * 2);
      }

      function frame(now) {
        if (!t0) t0 = now;
        var p = Math.min(1, (now - t0) / dur);
        g.clearRect(0, 0, w, h);

        if (type === 'halo') {
          // 镇魂铃：扩散铃波 + 符文环
          rad(g, cx, cy, 120 * (.4 + p), col, .35 * (1 - p));
          for (var k = 0; k < 3; k++) {
            var rr = (24 + p * 170) - k * 22;
            g.strokeStyle = C2(col, (1 - p) * (.7 - k * .18));
            g.lineWidth = 4 - k;
            g.beginPath(); g.arc(cx, cy, Math.max(2, rr), 0, 6.284); g.stroke();
          }
          for (var s = 0; s < 8; s++) {
            var a = s / 8 * 6.284 + p;
            var rx = cx + Math.cos(a) * (60 + p * 60), ry = cy + Math.sin(a) * (60 + p * 60);
            g.fillStyle = C2('#e8c07a', (1 - p) * .8);
            g.fillRect(rx - 3, ry - 8, 6, 16);
          }
        } else if (type === 'beam') {
          // 照妖镜：竖直光柱 + 镜面闪
          rad(g, cx, cy, 100, '#d8cbb0', .3 * (1 - p));
          var bw = 48 * (1 - p * .5);
          var lg = g.createLinearGradient(cx - bw, 0, cx + bw, 0);
          lg.addColorStop(0, C2('#d8cbb0', 0)); lg.addColorStop(.5, C2('#f6e6c0', (1 - p) * .9)); lg.addColorStop(1, C2('#d8cbb0', 0));
          g.fillStyle = lg; g.fillRect(cx - bw, 0, bw * 2, h);
          g.strokeStyle = C2('#e8c07a', (1 - p) * .8); g.lineWidth = 2;
          g.beginPath(); g.ellipse(cx, cy, 30 + p * 40, (30 + p * 40) * .6, 0, 0, 6.284); g.stroke();
        } else if (type === 'rain') {
          // 燃灯咒：符雨 + 火光
          rad(g, cx, cy, 160, '#b23a2f', .4 * (1 - p));
          for (var i = 0; i < 26; i++) {
            var fx = (i * 137) % w, fy = ((i * 61) + p * h * 1.3) % (h + 40) - 20;
            g.save(); g.translate(fx, fy); g.rotate(Math.sin(i + p * 4) * .3);
            g.fillStyle = C2(i % 3 === 0 ? '#e8c07a' : '#b23a2f', (1 - p) * .9);
            g.fillRect(-5, -11, 10, 22);
            g.fillStyle = C2('#0e0b09', (1 - p) * .6);
            g.fillRect(-1, -7, 2, 14);
            g.restore();
          }
        } else if (type === 'afterimage') {
          // 缩地符：多重残影
          for (var q = 0; q < 4; q++) {
            var ox = (q - 1.5) * 60 * p;
            g.globalAlpha = (1 - p) * (.5 - q * .1);
            rad(g, cx + ox, cy, 50, col, .5);
            g.strokeStyle = C2(col, (1 - p) * .7); g.lineWidth = 2;
            g.beginPath(); g.ellipse(cx + ox, cy, 30, 50, 0, 0, 6.284); g.stroke();
          }
          g.globalAlpha = 1;
        } else if (type === 'rise') {
          // 回气诀：上升符文
          for (var u = 0; u < 12; u++) {
            var ux = cx + Math.sin(u * 2.1) * 90;
            var uy = cy + 60 - ((p * 180 + u * 16) % 200);
            g.fillStyle = C2('#e8c07a', (1 - p) * (.5 + .4 * Math.sin(u)));
            g.font = '16px serif'; g.fillText('气', ux, uy);
          }
          rad(g, cx, cy, 90, '#e8c07a', .3 * (1 - p));
        } else {
          // 朱砂点 / 结印：墨爆粒子
          rad(g, cx, cy, 90 * (.5 + p), col, .5 * (1 - p));
          for (var j = 0; j < 26; j++) {
            var a2 = (6.284 / 26) * j + hn2(j) * .2;
            var dist = p * (50 + hn2(j + 7) * 120);
            var bx = cx + Math.cos(a2) * dist, by = cy + Math.sin(a2) * dist;
            var br = (1 - p) * (3 + hn2(j) * 9) + 1;
            g.fillStyle = C2(j % 4 === 0 ? '#e8c07a' : col, (1 - p) * .95);
            g.beginPath(); g.arc(bx, by, br, 0, 6.284); g.fill();
          }
          g.strokeStyle = C2('#e8c07a', (1 - p) * .5); g.lineWidth = 2;
          g.beginPath(); g.arc(cx, cy, p * 90, 0, 6.284); g.stroke();
        }
        if (p < 1) requestAnimationFrame(frame);
        else if (!done) { done = true; c.style.display = 'none'; if (cb) cb(); }
      }
      function hn2(n) { var s = Math.sin(n * 91.7) * 43758.5; return s - Math.floor(s); }
      requestAnimationFrame(frame);
    }
  };

  Z.battle = Battle;

})(window);
