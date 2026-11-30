/* ========== puzzle.js — 探索解谜 / 道具合成 / 凝神提示 ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};
  var E = Z.engine;

  Z.PUZZLES = {
    riddle: {
      title: '藏书阁·字谜', kicker: '墨痕初现 · 字谜', type: 'input',
      desc: '门框上刻着一行小字：「一点一横长，一撇到南洋，南洋有个人，只有一寸长。」\n打一字。',
      answers: ['墨', '磨'],
      hints: ['想想书院里最不缺的东西。', '「黑」加「土」，就是答案。'],
      ok: '石门无声滑开，墨香扑面而来。'
    },
    couplet: {
      title: '讲经堂·对联', kicker: '弦外之音 · 对联', type: 'choose',
      desc: '堂前对联只剩上联：「风声雨声读书声，声声入耳。」\n请补出下联。',
      options: ['家事国事天下事，事事关心', '山色水色月明色，色色入心', '琴音棋音笔墨音，音音悦耳'],
      answer: 0,
      hints: ['下联要与「声声入耳」相对，末四字是叠词结构。', '顾炎武的名联，下半句是「事事关心」。'],
      ok: '粉笔自行落下，补齐了下联。堂后传来一声轻笑。'
    },
    inkword: {
      title: '墨池·字谜', kicker: '水墨同源 · 字谜', type: 'input',
      desc: '池边石碑被墨糊住半边，只余一句：「水干为字，池满为墨。」\n被墨糊住的那个字，正是三点水所指。请填出它。',
      answers: ['水', '氵'],
      hints: ['三点水，加上一个「青」是清。', '答案就是水的偏旁。'],
      ok: '碑文显现：「水墨同源」，池底浮出一物。'
    },
    hour: {
      title: '钟楼·十二时辰', kicker: '晨钟初动 · 时序', type: 'order',
      desc: '钟楼铜盘上刻着十二时辰，但顺序被打乱了。\n请按正确时序依次点亮前四个时辰。',
      pool: ['寅', '子', '卯', '丑'],
      answer: ['子', '丑', '寅', '卯'],
      hints: ['十二时辰以「子」开头。', '子、丑、寅、卯——按这个顺序点。'],
      ok: '铜钟应声而鸣，钟腹里掉出一把铜钥。'
    },
    wuxing: {
      title: '斋房·五行相生', kicker: '灶火五行 · 相生', type: 'order',
      desc: '灶台旁摆着五枚木牌：木、火、土、金、水。\n请按「相生」之序摆放。',
      pool: ['金', '木', '水', '火', '土'],
      answer: ['木', '火', '土', '金', '水'],
      hints: ['木能生火，火能生土。', '木→火→土→金→水。'],
      ok: '灶火忽地转青，显出一条通往内室的路。'
    },
    star: {
      title: '古井·星图方位', kicker: '斗转星移 · 星图', type: 'star',
      desc: '残图上标着四枚星位，井沿刻着：「勺口朝北，斗柄南指，西为兑，东为震。」\n依残图顺序点亮：北、东、南、西。',
      nodes: [
        { k: '北', x: 50, y: 16 }, { k: '东', x: 84, y: 50 },
        { k: '南', x: 50, y: 84 }, { k: '西', x: 16, y: 50 }
      ],
      answer: ['北', '东', '南', '西'],
      hints: ['残图第一枚星在正上方。', '北、东、南、西，顺时针一圈。'],
      ok: '星图没入井水，井底传来沉重的脚步声。'
    }
  };

  var Puzzle = {
    current: null,
    hitTimer: 0,
    hintStep: 0,
    seq: [],

    open: function (pid) {
      var p = Z.PUZZLES[pid];
      if (!p) { Z.ui.toast('谜题数据缺失：' + pid); return; }
      this.current = p; this.currentId = pid;
      this.hintStep = 0; this.seq = [];
      var body = '';
      if (p.type === 'input') {
        body = '<input id="pz-input" class="puzzle-input" placeholder="输入答案" autocomplete="off">' +
               '<button class="wood-btn" id="pz-submit" style="margin-top:10px">核对</button>';
      } else if (p.type === 'choose') {
        body = '<div class="puzzle-opts">' + p.options.map(function (o, i) {
          return '<button class="puzzle-opt" data-i="' + i + '">' + o + '</button>';
        }).join('') + '</div>';
      } else if (p.type === 'order') {
        body = '<div class="puzzle-opts" id="pz-pool">' + p.pool.slice().sort(function(){return Math.random()-.5;}).map(function (o) {
          return '<button class="puzzle-opt" data-k="' + o + '">' + o + '</button>';
        }).join('') + '</div><button class="wood-btn small" id="pz-reset">重排</button>';
      } else if (p.type === 'star') {
        body = '<div class="star-map">' + p.nodes.map(function (n) {
          return '<button class="star-node" style="left:' + (n.x - 22) + 'px;top:' + (n.y - 22) + 'px" data-k="' + n.k + '">' + n.k + '</button>';
        }).join('') + '</div><button class="wood-btn small" id="pz-reset">重排</button>';
      }
      var html =
        '<h2>' + p.title + '</h2>' +
        '<div class="sub">' + (p.kicker || '字里行间 · 谜题') + '</div>' +
        '<div class="puzzle-box">' +
          '<div class="puzzle-desc">' + p.desc.replace(/\n/g, '<br>') + '</div>' +
          body +
          '<div class="puzzle-fb" id="pz-fb"></div>' +
          '<button class="wood-btn small hidden" id="pz-hint">' + Z.icon('help') + '凝神</button>' +
          '<button class="wood-btn small" id="pz-back" style="margin-top:10px">暂且离开</button>' +
        '</div>';
      var sheet = Z.ui.showSheet(html);
      Z.audio.play('page');
      this.bind(sheet, p);
      // 卡关 60 秒出现凝神按钮（两级提示，不影响结局评价）
      clearTimeout(this.hitTimer);
      this.hitTimer = setTimeout(function () {
        var b = Z.$('#pz-hint'); if (b) b.classList.remove('hidden');
      }, 60000);
    },

    bind: function (sheet, p) {
      var self = this, fb = sheet.querySelector('#pz-fb');
      function success() {
        clearTimeout(self.hitTimer);
        fb.className = 'puzzle-fb ok'; fb.textContent = p.ok || '解开了。';
        Z.audio.play('unlock');
        E.apply({ puzzle: self.currentId, mp: 4 });
        E.unlock('scholar');
        setTimeout(function () {
          Z.ui.closeSheet();
          Z.story.afterPuzzle(true);
        }, 900);
      }
      function fail(msg) {
        fb.className = 'puzzle-fb no'; fb.textContent = msg || '不对，再想想。';
        Z.audio.play('hit');
      }

      if (p.type === 'input') {
        var submit = function () {
          var v = (sheet.querySelector('#pz-input').value || '').trim();
          if (!v) { fail('先写下你的答案。'); return; }
          if (p.answers.indexOf(v) >= 0) success();
          else fail('墨迹未认，再仔细看看谜面。');
        };
        sheet.querySelector('#pz-submit').addEventListener('click', submit);
        sheet.querySelector('#pz-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
      } else if (p.type === 'choose') {
        Array.prototype.forEach.call(sheet.querySelectorAll('.puzzle-opt'), function (b) {
          b.addEventListener('click', function () {
            if (Number(b.dataset.i) === p.answer) success();
            else { b.classList.add('sel'); fail('这句似乎不太对。'); }
          });
        });
      } else if (p.type === 'order' || p.type === 'star') {
        var sel = sheet.querySelectorAll(p.type === 'order' ? '#pz-pool .puzzle-opt' : '.star-node');
        Array.prototype.forEach.call(sel, function (b) {
          b.addEventListener('click', function () {
            var k = b.dataset.k;
            self.seq.push(k);
            b.classList.add('sel');
            var idx = self.seq.length - 1;
            if (p.answer[idx] !== k) {
              self.seq = [];
              Array.prototype.forEach.call(sel, function (x) { x.classList.remove('sel'); });
              fail('顺序乱了，从头再来。');
            } else if (self.seq.length === p.answer.length) {
              success();
            } else {
              fb.className = 'puzzle-fb'; fb.textContent = '已点亮 ' + self.seq.length + '/' + p.answer.length;
            }
          });
        });
        var reset = sheet.querySelector('#pz-reset');
        if (reset) reset.addEventListener('click', function () {
          self.seq = [];
          Array.prototype.forEach.call(sel, function (x) { x.classList.remove('sel'); });
          fb.textContent = '';
        });
      }

      var hint = sheet.querySelector('#pz-hint');
      if (hint) hint.addEventListener('click', function () {
        if (self.hintStep < p.hints.length) {
          fb.className = 'puzzle-fb';
          fb.textContent = '凝神所得：' + p.hints[self.hintStep++];
          Z.audio.play('page');
          if (self.hintStep >= p.hints.length) hint.disabled = true;
        }
      });
      sheet.querySelector('#pz-back').addEventListener('click', function () {
        clearTimeout(self.hitTimer); Z.ui.closeSheet(); Z.story.afterPuzzle(false);
      });
    },

    /** 道具合成界面 */
    openCraft: function (onDone) {
      var self = this, picked = [];
      function render() {
        var inv = E.state.inventory;
        var cells = inv.map(function (id) {
          var it = Z.ITEMS[id] || { name: id, icon: 'help' };
          return '<button class="bag-cell' + (picked.indexOf(id) >= 0 ? ' sel' : '') + '" data-id="' + id + '">' +
            Z.icon(it.icon) + '<span class="nm">' + it.name + '</span></button>';
        }).join('');
        if (!cells) cells = '<div class="craft-result">背包空空如也。</div>';
        var html =
          '<h2>砚台·合成</h2><div class="sub">择二物，观其变</div>' +
          '<div class="craft-row"><div class="craft-slot" id="c1">' +
            (picked[0] ? Z.icon((Z.ITEMS[picked[0]]||{}).icon || 'help') + (Z.ITEMS[picked[0]]||{}).name : '择一物') +
            '</div><span class="craft-plus">＋</span><div class="craft-slot" id="c2">' +
            (picked[1] ? Z.icon((Z.ITEMS[picked[1]]||{}).icon || 'help') + (Z.ITEMS[picked[1]]||{}).name : '择一物') +
            '</div></div>' +
          '<div class="craft-result" id="craft-result">' +
            (picked.length === 2 ? (Z.findRecipe(picked[0], picked[1]) ? '似有异物将成……点下方「合」' : '两物并无呼应。') : '') +
          '</div>' +
          '<div class="bag-grid">' + cells + '</div>' +
          '<div class="sep"></div>' +
          '<button class="wood-btn" id="craft-do">合</button>' +
          '<button class="wood-btn small" id="craft-close" style="margin-top:8px">收起</button>';
        var sheet = Z.ui.showSheet(html);
        Array.prototype.forEach.call(sheet.querySelectorAll('.bag-cell'), function (b) {
          b.addEventListener('click', function () {
            var id = b.dataset.id;
            if (picked.indexOf(id) >= 0) {
              picked.splice(picked.indexOf(id), 1);
            } else {
              if (picked.length >= 2) picked.shift();
              picked.push(id);
            }
            Z.audio.play('click'); render();
          });
        });
        sheet.querySelector('#craft-do').addEventListener('click', function () {
          if (picked.length < 2) { Z.ui.toast('需择两物。'); return; }
          var r = Z.findRecipe(picked[0], picked[1]);
          if (!r) { Z.ui.toast('两物并无呼应。'); Z.audio.play('hit'); return; }
          var b = picked[1];
          E.apply({ removeItem: picked[0] });
          E.apply({ removeItem: b, item: r.result, achievement: 'alchemist' });
          Z.audio.play('item');
          Z.ui.toast('合成 · ' + (Z.ITEMS[r.result] || {}).name, 2000);
          picked = []; render();
        });
        sheet.querySelector('#craft-close').addEventListener('click', function () {
          Z.ui.closeSheet(); if (onDone) onDone();
        });
      }
      render();
    }
  };

  Z.puzzle = Puzzle;

})(window);
