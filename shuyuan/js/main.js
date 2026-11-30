/* ========== main.js — 总入口：初始化 / 标题 / 事件 / 自动存档 ========== */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  function showTitle() {
    var hasSave = Z.save.has();
    var titleArt =
      '<svg class="title-art" viewBox="0 0 300 96" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' +
        '<defs><linearGradient id="taSky" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" stop-color="rgba(232,192,122,.10)"/><stop offset="1" stop-color="rgba(232,192,122,0)"/></linearGradient></defs>' +
        '<rect x="0" y="0" width="300" height="96" fill="url(#taSky)"/>' +
        '<circle cx="222" cy="26" r="15" fill="rgba(232,192,122,.28)"/>' +
        '<circle cx="222" cy="26" r="21" fill="none" stroke="rgba(232,192,122,.10)" stroke-width="1"/>' +
        // 远山
        '<path d="M0 78 Q40 52 78 70 Q118 44 158 68 Q196 50 232 66 Q268 48 300 72 L300 96 L0 96 Z" fill="rgba(111,127,134,.13)"/>' +
        '<path d="M0 86 Q52 68 96 82 Q150 62 200 80 Q256 66 300 84 L300 96 L0 96 Z" fill="rgba(14,11,9,.75)"/>' +
        // 书院飞檐
        '<path d="M84 84 L84 66 L104 52 L150 44 L196 52 L216 66 L216 84 Z" fill="rgba(27,20,16,.9)" stroke="rgba(232,192,122,.22)" stroke-width="1"/>' +
        '<path d="M78 66 Q150 34 222 66" fill="none" stroke="rgba(178,58,47,.55)" stroke-width="2"/>' +
        '<path d="M150 40 L150 30" stroke="rgba(232,192,122,.35)" stroke-width="1"/>' +
        // 窗灯
        '<rect x="140" y="62" width="20" height="16" fill="rgba(232,192,122,.16)" stroke="rgba(232,192,122,.35)" stroke-width="1"/>' +
        '<rect x="147" y="66" width="6" height="9" fill="rgba(232,192,122,.5)"/>' +
        // 檐下灯笼
        '<line x1="96" y1="62" x2="96" y2="70" stroke="rgba(232,192,122,.3)" stroke-width="1"/>' +
        '<ellipse cx="96" cy="74" rx="4" ry="5" fill="rgba(178,58,47,.5)"/>' +
        '<line x1="204" y1="62" x2="204" y2="70" stroke="rgba(232,192,122,.3)" stroke-width="1"/>' +
        '<ellipse cx="204" cy="74" rx="4" ry="5" fill="rgba(178,58,47,.5)"/>' +
      '</svg>';
    var html =
      '<div class="title-wrap">' +
        titleArt +
        '<div class="title-seal">志</div>' +
        '<h1 class="game-title">志怪书院</h1>' +
        '<div class="game-sub">子 夜 书</div>' +
        '<div class="title-menu">' +
          (hasSave ? '<button class="wood-btn" id="t-continue">' + Z.icon('book') + '续前夜之读</button>' : '') +
          '<button class="wood-btn' + (hasSave ? ' small' : '') + '" id="t-new">' + Z.icon('door') + '推门入书院</button>' +
          '<button class="wood-btn small" id="t-codex">' + Z.icon('scroll') + '图鉴与成就</button>' +
          '<button class="wood-btn small" id="t-settings">' + Z.icon('settings') + '设置</button>' +
        '</div>' +
        '<div class="title-foot">七时辰 · 六章 · 三结局　｜　无需联网 · 本地存档</div>' +
      '</div>';
    var sheet = Z.ui.showSheet(html);
    Z.ui.showMainUI(false);
    Z.fx.setRain(false);
    Z.audio.play('page');

    if (hasSave) sheet.querySelector('#t-continue').addEventListener('click', function () {
      Z.audio.play('click'); Z.ui.closeSheet(); Z.story.continueGame();
    });
    sheet.querySelector('#t-new').addEventListener('click', function () {
      Z.audio.play('click'); Z.ui.closeSheet(); Z.story.start();
    });
    sheet.querySelector('#t-codex').addEventListener('click', function () {
      Z.engine.loadGame(); Z.ui.openCodex();
    });
    sheet.querySelector('#t-settings').addEventListener('click', function () {
      Z.ui.openSettings();
    });
  }

  function bindGlobal() {
    var bag = Z.$('#btn-bag'), set = Z.$('#btn-settings');
    if (bag) bag.addEventListener('click', function () { Z.audio.play('click'); Z.ui.openBag(); });
    if (set) set.addEventListener('click', function () { Z.audio.play('click'); Z.ui.openSettings(); });

    // 点旁白区：先补全逐字动画，再推进对白
    var nar = Z.$('#narration');
    if (nar) nar.addEventListener('click', function () {
      if (Z.ui.finishTyping && Z.ui.finishTyping()) return;
      if (Z.story.dialogueIdx < Z.story.dialogue.length) Z.story.nextLine();
    });

    // 桌面键盘：Enter / Space 推进对白
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && !Z.ui.sheetOpen()) {
        if (Z.ui.finishTyping && Z.ui.finishTyping()) { e.preventDefault(); return; }
        if (Z.story.dialogueIdx < Z.story.dialogue.length) {
          e.preventDefault(); Z.story.nextLine();
        }
      }
    });

    // 离开前保存
    root.addEventListener('beforeunload', function () {
      if (Z.engine.state && !Z.engine.state.ending) Z.engine.persist();
    });
  }

  /** 隐藏调试参数：?ch=0..5 跳章，?ending=burn|seal|live 直达结局；正式入口不暴露 */
  function debugEntry() {
    var q = new URLSearchParams(root.location.search);
    if (q.has('ending')) {
      Z.engine.newGame();
      Z.story.showEnding(q.get('ending'), true); // 验收入口：跳过CG直出结算
      return true;
    }
    if (q.has('ch')) {
      var n = parseInt(q.get('ch'), 10);
      if (!isNaN(n) && n >= 0 && n < Z.CHAPTER_INFO.length) {
        Z.engine.newGame();
        Z.ui.showMainUI(true);
        Z.story.showInterlude(n, true); // 验收入口：跳过CG直出过场
        return true;
      }
    }
    return false;
  }

  function boot() {
    Z.fx.init(Z.$('#fx'));
    if (Z.scene) Z.scene.init();
    Z.audio.init();
    Z.fx.setLow(Z.save.getLowFx());
    Z.fx.start();
    bindGlobal();
    if (!debugEntry()) showTitle();

    // 每秒累计游玩时长；每分钟自动存档（不覆盖已通关的结局状态）
    setInterval(function () {
      if (Z.engine.tickPlayTime) Z.engine.tickPlayTime();
      if (Z.engine.state && !Z.engine.state.ending) Z.engine.persist();
    }, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

})(window);
