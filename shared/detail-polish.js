/* ming-games · 细节打磨层脚本
 * 只做三件无害的事：
 *   1) 把页面已有的 MG_SCREEN_FIT 配置里的 accent / light 同步给细节层 CSS；
 *   2) 合并"同一容器内重复的相同文案主按钮"的焦点冗余（aria 层面，不改视觉与逻辑）；
 *   3) 暴露只读诊断接口 window.__MG_DETAIL__ 供线上验证。
 * 不修改任何游戏状态、存档、计时器、DOM 结构或事件。
 */
(function () {
  'use strict';
  if (window.__MG_DETAIL_READY__) return;
  window.__MG_DETAIL_READY__ = true;

  var body = document.body;
  var cfg = window.MG_SCREEN_FIT || {};
  var accent = cfg.accent || '';

  /* 1) 主题同步：优先读 detail 专属配置，回退到 screen-fit 配置 */
  var dp = window.MG_DETAIL_POLISH || {};
  if (dp.accent || accent) body.style.setProperty('--dp-accent', dp.accent || accent);
  if (dp.focus) body.style.setProperty('--dp-focus', dp.focus);
  if (dp.light || cfg.light) body.classList.add('dp-light');

  /* 2) aria 级去重：同一容器里"文案完全相同且都触发主流程"的按钮，
        给后一个补 aria-label 以区分，读屏不再念出两个一样的"开始"。
        不改 DOM、不改 onclick、不改视觉。 */
  try {
    var groups = {};
    Array.prototype.forEach.call(document.querySelectorAll('button'), function (b) {
      var t = (b.textContent || '').trim();
      if (!t || t.length > 6) return;
      var p = b.parentElement ? (b.parentElement.className || b.parentElement.tagName) : 'root';
      var key = p + '|' + t;
      (groups[key] = groups[key] || []).push(b);
    });
    Object.keys(groups).forEach(function (k) {
      var list = groups[k];
      if (list.length < 2) return;
      list.slice(1).forEach(function (b, i) {
        if (!b.getAttribute('aria-label')) b.setAttribute('aria-label', b.textContent.trim() + '（备用入口 ' + (i + 2) + '）');
      });
    });
  } catch (e) { /* 静默：辅助增强失败不影响游戏 */ }

  window.__MG_DETAIL__ = {
    ready: true,
    accent: dp.accent || accent || null,
    light: !!(dp.light || cfg.light),
    dedup: true
  };
})();
