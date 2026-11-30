/* ========== story.js — 数据驱动剧情引擎 ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};
  var E = Z.engine;

  var Story = {
    currentNode: null,
    pending: null,       // 战斗/谜题返回上下文
    dialogue: [],
    dialogueIdx: 0,
    dialogueDone: null,

    start: function () {
      E.newGame();
      Z.ui.showMainUI(true);
      Z.fx.setRain(false);
      var self = this;
      // 开场动画CG（可轻触跳过），播完进入第一章
      if (Z.cg) {
        Z.ui.showMainUI(false);
        Z.cg.playChapter(0, function () { self.goto('c1_gate', true); });
      } else {
        this.goto('c1_gate', true);
      }
    },

    continueGame: function () {
      E.loadGame();
      Z.ui.showMainUI(true);
      var s = E.state;
      if (s.ending) { Z.story.showEnding(s.ending); return; }
      this.goto(s.node || 'c1_gate', true);
    },

    /** 跳转到节点 */
    goto: function (id, instant) {
      var node = Z.CHAPTERS && Z.CHAPTERS[id];
      if (!node) {
        Z.ui.toast('剧本节点缺失：' + id, 2600);
        return;
      }
      var go = function () {
        Story.currentNode = node;
        E.visit(id);
        E.state.chapter = node.chapter != null ? node.chapter : E.state.chapter;
        E.state.lastChoice = null;
        E.persist();

        // 一次性事件：已触发过则跳过其 effect，但仍渲染节点
        var onceKey = node.once;
        var firstTime = !onceKey || E.state.once.indexOf(onceKey) < 0;
        if (node.effect && firstTime) {
          E.apply(node.effect);
          if (onceKey) E.state.once.push(onceKey);
        }

        Z.ui.setScene(node.scene || 'library', node.title || '',
          (node.hour ? node.hour + ' · ' : '') + (node.place || ''));
        Z.fx.setRain(!!node.rain);
        Z.fx.setPhase(node.title || '');

        // 对白逐句推进
        Story.dialogue = node.lines ? node.lines.slice() : [];
        Story.dialogueIdx = 0;
        if (Story.dialogue.length) {
          Story.dialogueDone = function () { Story.renderBody(node); };
          Story.nextLine();
        } else {
          Z.ui.setNarration('', node.narration || '');
          Story.renderBody(node);
        }
      };
      if (instant) go(); else Z.ui.transition(go);
    },

    nextLine: function () {
      if (this.dialogueIdx < this.dialogue.length) {
        var l = this.dialogue[this.dialogueIdx++];
        Z.ui.setNarration(l.who || '', l.text || '');
        Z.ui.renderChoices([{ text: '▶ 继续', icon: 'scroll', onClick: function () { Story.nextLine(); } }]);
      } else if (this.dialogueDone) {
        var fn = this.dialogueDone; this.dialogueDone = null; fn();
      }
    },

    /** 渲染场景热点与选项（对白结束后） */
    renderBody: function (node) {
      node = node || this.currentNode;
      if (!node) return; // 防御：直接打开覆盖层而无剧情节点时不应抛错
      Z.ui.clearHotspots();
      var hs = node.hotspots || [];
      hs.forEach(function (h) {
        if (!E.check(h.require)) return;
        Z.ui.addHotspot({
          x: h.x, y: h.y, icon: h.icon || 'help', label: h.label,
          onClick: function () { Story.onHotspot(h); }
        });
      });

      var opts = (node.choices || []).filter(function (c) { return E.check(c.require); })
        .map(function (c) {
          return {
            text: c.text, icon: c.icon,
            disabled: !!c.disabled,
            onClick: function () { Story.onChoice(c); }
          };
        });
      Z.ui.renderChoices(opts);
    },

    onHotspot: function (h) {
      if (!E.check(h.require)) { Z.ui.toast(h.lockText || '此处似乎还动不得。'); return; }
      Z.audio.play('click');
      if (h.effect) {
        var notes = E.apply(h.effect);
        if (notes.length) Z.ui.toast(notes.join(' · '), 1900);
      }
      if (h.flag) E.setFlag(h.flag.k, h.flag.v);
      if (h.look) {
        Z.ui.setNarration(h.who || '我', h.look);
        if (h.effect) Z.ui.renderChoices([]);
      }
      if (h.goto) { this.goto(h.goto); return; }
      if (h.battle) { this.startBattle(h.battle, { next: h.next || this.currentNode.id }); return; }
      if (h.puzzle) { this.startPuzzle(h.puzzle, { next: h.next || this.currentNode.id }); return; }
      if (h.craft) { Z.puzzle.openCraft(function () { Story.renderBody(Story.currentNode); }); return; }
      if (h.sound) Z.audio.play(h.sound);
    },

    onChoice: function (c) {
      Z.audio.play('click');
      if (c.effect) {
        var notes = E.apply(c.effect);
        if (notes.length) Z.ui.toast(notes.join(' · '), 1900);
      }
      if (c.flag) E.setFlag(c.flag.k, c.flag.v);
      if (c.text) E.state.lastChoice = c.text;
      E.persist();

      if (c.battle) { this.startBattle(c.battle, { next: c.next }); return; }
      if (c.puzzle) { this.startPuzzle(c.puzzle, { next: c.next }); return; }
      if (c.craft) { Z.puzzle.openCraft(function () { if (c.next) Story.goto(c.next); else Story.renderBody(Story.currentNode); }); return; }
      if (c.action === 'ending') { this.showEnding(E.resolveEnding()); return; }
      if (c.action === 'codex') { Z.ui.openCodex ? Z.ui.openCodex() : Z.ui.toast('图鉴将在通关后开放'); return; }
      if (c.next) {
        if (c.next === '@nextChapter') { this.nextChapter(); return; }
        this.goto(c.next);
      } else {
        this.renderBody(this.currentNode);
      }
    },

    /** 进入战斗 */
    startBattle: function (enemyId, opts) {
      this.pending = opts || {};
      Z.ui.transition(function () { Z.battle.start(enemyId); });
    },
    afterBattle: function (won) {
      var p = this.pending || {};
      var fallback = this.currentNode ? this.currentNode.id : 'c1_gate';
      if (!won) {
        // 战败：心灯保底，退回当前节点，不惩罚进度
        E.state.hp = Math.max(20, Math.round(E.state.hpMax * .3));
        E.persist();
        Z.ui.toast('心灯将熄，你踉跄退回原处……');
        this.goto(p.next || fallback, true);
        return;
      }
      E.unlock('first_blood');
      E.apply({ clue: 1 });
      if (p.next) this.goto(p.next); else this.renderBody(this.currentNode);
    },

    /** 进入谜题 */
    startPuzzle: function (pid, opts) {
      this.pending = opts || {};
      Z.ui.transition(function () { Z.puzzle.open(pid); });
    },
    afterPuzzle: function (ok) {
      var p = this.pending || {};
      if (ok && p.next) this.goto(p.next);
      else if (this.currentNode) this.renderBody(this.currentNode);
    },

    /** 章节推进：过场 → 下一章 */
    nextChapter: function () {
      var s = E.state;
      if (s.chapterDone.indexOf(s.chapter) < 0) s.chapterDone.push(s.chapter);
      var next = s.chapter + 1;
      if (next > 5) { this.showEnding(E.resolveEnding()); return; }
      E.persist();
      Z.ui.transition(function () { Story.showInterlude(next); });
    },

    showInterlude: function (chapter, skipCG) {
      var info = Z.CHAPTER_INFO[chapter];
      E.state.chapter = chapter;
      E.persist();

      // 先播动画CG，播完再显示「推门而入」入口（验收入口可跳过CG）
      function present() {
        var html =
          '<div class="interlude">' +
            '<div class="hour">' + (info.hour || '') + '</div>' +
            '<div class="place">' + (info.place || '') + '</div>' +
            '<div class="desc">' + (info.desc || '') + '</div>' +
            '<button class="wood-btn" id="into-chapter"><svg class="ico"><use href="#i-door"></use></svg>推门而入</button>' +
            '<div class="tip">' + (info.tip || '') + '</div>' +
          '</div>';
        var sheet = Z.ui.showSheet(html);
        Z.audio.play('page');
        sheet.querySelector('#into-chapter').addEventListener('click', function () {
          Z.audio.play('click');
          Z.ui.closeSheet();
          Story.goto(info.start, true);
        });
      }
      if (Z.cg && !skipCG) {
        Z.ui.closeSheet();
        Z.ui.showMainUI(false);
        Z.cg.playChapter(chapter, present);
      } else present();
    },

    /** 结局结算：先播结局CG，再出结算页 */
    showEnding: function (kind, skipCG) {
      var data = Z.ENDINGS[kind] || Z.ENDINGS.seal;
      E.state.ending = kind;
      E.unlock('ending_' + kind);
      if (E.state.clues >= 3) E.unlock('collector');
      E.persist();
      Z.ui.closeSheet();

      function present() {
        var s = E.state;
        var epilogue = {
          burn: '灯灭，书烬，长夜无痕。',
          seal: '钟声再起，井水不再翻涌。',
          live: '故事未完，灯为你留。'
        }[kind] || '';
        var html =
          '<div class="ending-wrap ending-kind-' + kind + '">' +
          '<div class="ending-seal">' + (data.seal || '終') + '</div>' +
          '<div class="ending-title">' + data.title + '</div>' +
          '<div class="ending-epilogue">' + epilogue + '</div>' +
          '<div class="ending-text">' + data.text + '</div>' +
          '<div class="result-stats">' +
            '<div class="result-stat">墨痕收集<b>' + s.clues + '</b></div>' +
            '<div class="result-stat">书妖伏诛<b>' + s.kills + '</b></div>' +
            '<div class="result-stat">战斗场次<b>' + s.battles + '</b></div>' +
            '<div class="result-stat">谜题破解<b>' + s.puzzleDone.length + '</b></div>' +
            '<div class="result-stat">子夜耗时<b>' + E.playTimeText() + '</b></div>' +
            '<div class="result-stat">心灯余量<b>' + Math.max(0, Math.round(s.hp)) + '</b></div>' +
          '</div>' +
          '<div class="reward-note">' + data.note + '</div>' +
          '<div class="sep"></div>' +
          '<button class="wood-btn" id="result-replay">重走子夜</button>' +
          '<button class="wood-btn small" id="result-codex" style="margin-top:8px">查看图鉴与成就</button>' +
          '</div>';
        var sheet = Z.ui.showSheet(html);
        Z.audio.play(kind === 'burn' ? 'lose' : 'win');
        sheet.querySelector('#result-replay').addEventListener('click', function () {
          Z.save.clear(); Story.start();
        });
        sheet.querySelector('#result-codex').addEventListener('click', function () {
          if (Z.ui.openCodex) Z.ui.openCodex();
        });
      }

      if (Z.cg && !skipCG) {
        Z.ui.showMainUI(false);
        Z.cg.playEnding(kind, present);
      } else present();
    }
  };

  Z.story = Story;

})(window);
