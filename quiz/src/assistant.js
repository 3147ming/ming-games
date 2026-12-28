/* =============================================================
   🎒 随身助手：16 科专属概念库 + 做题技巧库 + 双免费 AI 通道 + 本地离线兜底
   UMD：浏览器挂 window.QAAssistant；Node 探针可直接 require 做纯函数单测。
   不污染全局符号，所有文本渲染走 textContent（禁止 innerHTML 拼接用户输入）。
   ============================================================= */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.QAAssistant = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SUBJECT_KEYS = ['math','geo','history','code','circuit','de','dm','prob',
    'science','english','common','literature','sports','animals','astronomy','food'];
  var AI_SYSTEM_PROMPT = '你是严谨、通俗的大学/中学学科随身助教，用中文作答。回答必须优先保证事实和公式准确：若提供了【已核对知识卡片】，卡片中的定义、公式和适用条件为最高依据，不得编造与之冲突的公式、符号或英文缩写；若卡片未覆盖该问题，只给严谨通用回答，拿不准时明确建议对照教材或讲义核对，严禁编造阻抗/电源等物理模型公式。';
  var MAX_PROMPT = 3500;
  var MAX_CONTEXT = 1200;
  var AI_MODES = {
    explain: '用通俗、适合期末速成的语言分步骤讲解下面这道题：①考点是什么；②怎么一步步推出答案（给出明确结论与计算过程）；③最容易错的坑是什么。控制在 500 字以内，重点突出。',
    variant: '根据当前题的考点出 2 道同类型、难度相近但数字/条件不同的变式题，每题先给完整题干，最后统一附参考答案与简要解析。若是编程题按 C 语言（Dev-C++，C89）出。',
    hint: '不要直接说出最终答案，只给 3 步解题思路提示和 1 个关键公式/概念提醒，让学生自己想出答案。',
    card: '结合下面这张概念卡，用一道典型例题把概念讲透：先说明概念要点，再分步演示并指出易错坑。',
    tip: '请出一道适用下面这个做题技巧的典型题，并用该技巧分步骤完整示范如何解题，最后点明技巧的关键动作。',
    chat: '请针对学生的问题给出准确、通俗的解答；涉及公式请写清符号含义与适用条件。'
  };

  var state = {
    inited: false,
    observer: null,
    bar: null,
    data: null,
    loadPromise: null,
    subject: 'dm',
    tab: 'ai',
    chat: [],
    history: [],
    ov: null,
    ui: null,
    ctx: null,
    dataErr: ''
  };

  /* ---------- 纯函数：关键词提取 / 检索 / prompt 构造 ---------- */
  function unique(a) {
    var seen = Object.create(null), out = [];
    for (var i = 0; i < a.length; i++) {
      var k = String(a[i] || '');
      if (k && !seen[k]) { seen[k] = 1; out.push(k); }
    }
    return out;
  }
  function tokenize(text) {
    var s = String(text == null ? '' : text).toLowerCase();
    var out = s.match(/[a-z0-9_+#.]+/g) || [];
    var zh = s.match(/[\u4e00-\u9fff]+/g) || [];
    for (var i = 0; i < zh.length; i++) {
      var seg = zh[i];
      if (seg.length <= 4) { out.push(seg); continue; }
      for (var j = 0; j < seg.length - 1; j++) out.push(seg.slice(j, j + 2));
      for (var k = 0; k < seg.length - 2; k++) out.push(seg.slice(k, k + 3));
    }
    return unique(out);
  }
  function extractKeywords(text) { return tokenize(text).slice(0, 24); }

  function scoreCard(card, query, kind) {
    var q = String(query == null ? '' : query).trim().toLowerCase();
    if (!q) return 0;
    var parts = unique(q.split(/[\s,，;；、/|]+/).filter(Boolean));
    var t = String(card.t || '').toLowerCase();
    var tag = String((kind === 'tip' ? card.when : card.tag) || '').toLowerCase();
    var d = String(card.d || '').toLowerCase();
    var ex = String(card.ex || '').toLowerCase();
    var pit = String(card.pit || '').toLowerCase();
    var kws = (card.kw || []).map(function (x) { return String(x || '').toLowerCase(); });
    var total = 0, hitAll = true;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i], s = 0;
      if (t === p) s += 100;
      else if (t.indexOf(p) >= 0) s += 60;
      for (var j = 0; j < kws.length; j++) {
        if (kws[j] === p) s += 40;
        else if (kws[j].indexOf(p) >= 0 || p.indexOf(kws[j]) >= 0) s += 22;
      }
      if (tag.indexOf(p) >= 0) s += 25;
      if (d.indexOf(p) >= 0) s += 10;
      if (ex.indexOf(p) >= 0) s += 8;
      if (pit.indexOf(p) >= 0) s += 6;
      if (!s) hitAll = false;
      total += s;
    }
    if (parts.length > 1 && hitAll) total += 50;
    return total;
  }
  function searchConcepts(list, query, opts) {
    opts = opts || {};
    var q = String(query == null ? '' : query).trim();
    var scored = (Array.isArray(list) ? list : []).map(function (c) {
      return { card: c, s: scoreCard(c, q, 'concept') };
    });
    if (q) scored = scored.filter(function (x) { return x.s > 0; });
    scored.sort(function (a, b) { return b.s - a.s; });
    var out = scored.map(function (x) { return x.card; });
    return opts.limit > 0 ? out.slice(0, opts.limit) : out;
  }
  function searchTips(list, query, opts) {
    opts = opts || {};
    var q = String(query == null ? '' : query).trim();
    var scored = (Array.isArray(list) ? list : []).map(function (c) {
      return { card: c, s: scoreCard(c, q, 'tip') };
    });
    if (q) scored = scored.filter(function (x) { return x.s > 0; });
    scored.sort(function (a, b) { return b.s - a.s; });
    var out = scored.map(function (x) { return x.card; });
    return opts.limit > 0 ? out.slice(0, opts.limit) : out;
  }
  function formatContextText(ctx, maxLen) {
    var limit = maxLen || MAX_CONTEXT;
    var parts = [];
    ctx = ctx || {};
    if (ctx.subjectName) parts.push('学科：' + ctx.subjectName);
    if (ctx.type) parts.push('题型：' + ctx.type);
    if (ctx.tag) parts.push('考点：' + ctx.tag);
    if (ctx.q) parts.push('题干：' + ctx.q);
    if (ctx.a) parts.push('参考答案：' + ctx.a);
    if (ctx.exp) parts.push('解析摘要：' + ctx.exp);
    var s = parts.join('\n');
    return s.length > limit ? s.slice(0, limit) + '…' : s;
  }
  function buildAiPrompt(mode, ctx, extra) {
    var instr = AI_MODES[mode] || AI_MODES.chat;
    var blocks = [AI_SYSTEM_PROMPT, instr];
    ctx = ctx || {};
    if (ctx.subjectName) blocks.push('当前学科：' + ctx.subjectName);
    if (extra) blocks.push(String(extra).slice(0, 800));
    if (ctx.useContext !== false) {
      var c = formatContextText(ctx, MAX_CONTEXT);
      if (c) blocks.push('【当前题上下文】\n' + c);
    }
    if (Array.isArray(ctx.history) && ctx.history.length) {
      var hist = ctx.history.slice(-4).map(function (t) { return String(t || '').slice(0, 400); }).join('\n');
      if (hist) blocks.push('【最近对话摘要】\n' + hist.slice(0, 1600));
    }
    var s = blocks.join('\n\n');
    return s.length > MAX_PROMPT ? s.slice(0, MAX_PROMPT - 1) + '…' : s;
  }

  /* ---------- DOM 小工具（一律 textContent，杜绝 XSS） ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function btn(label, cls, fn) {
    var b = el('button', cls || '', label);
    b.type = 'button';
    b.onclick = function (e) { e.stopPropagation(); try { b.blur(); } catch (_) {} fn && fn.call(b, e); };
    return b;
  }
  function clear(n) { while (n && n.firstChild) n.removeChild(n.firstChild); }
  function subjName(key) {
    var d = state.data && state.data.subjects && state.data.subjects[key];
    if (d && d.name) return (d.icon ? d.icon + ' ' : '') + d.name;
    var t = (typeof QA_TYPES !== 'undefined') ? QA_TYPES[key] : null;
    return t ? (t.icon + ' ' + t.name) : key;
  }
  function subjPlainName(key) {
    var d = state.data && state.data.subjects && state.data.subjects[key];
    if (d && d.name) return d.name;
    var t = (typeof QA_TYPES !== 'undefined') ? QA_TYPES[key] : null;
    return t ? t.name : key;
  }

  /* ---------- 当前题上下文（双保险，绝不抛异常） ---------- */
  function safeGlobal(name) {
    try { return (typeof window !== 'undefined') ? window[name] : undefined; } catch (e) { return undefined; }
  }
  function curQuestion() {
    try {
      var list = safeGlobal('qlist'), idx = safeGlobal('qidx');
      var it = (Array.isArray(list) && list[idx]) ? list[idx] : null;
      if (it) {
        var meta = (it.meta && typeof it.meta === 'object') ? it.meta : null;
        var raw4 = Array.isArray(it) ? it[4] : null;
        var m4 = (raw4 && typeof raw4 === 'object') ? raw4 : null;
        return {
          q: String(it.q || it.text || it.stem || it[0] || '').slice(0, 1200),
          a: String(it.a || it.ans || it.answer || it[1] || '').slice(0, 600),
          exp: String(it.exp || (meta && meta.exp) || (m4 && m4.exp) || '').slice(0, 600),
          tag: String(it.tag || (meta && meta.tag) || it[2] || '').slice(0, 120),
          type: String(it.type || (meta && meta.type) || '')
        };
      }
    } catch (e) {}
    try {
      var st = document.getElementById('stage');
      var card = st && st.querySelector('.qcard');
      if (card) {
        var txt = String(card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim();
        return { q: txt.slice(0, 1200), a: '', exp: '', tag: '', type: '' };
      }
    } catch (e2) {}
    return { q: '', a: '', exp: '', tag: '', type: '' };
  }
  function getCurrentContext() {
    var q = curQuestion();
    q.subject = state.subject;
    q.subjectName = subjPlainName(state.subject);
    if (!q.type) {
      var tl = safeGlobal('typeLabel');
      q.type = String(tl || '').slice(0, 80);
    }
    state.ctx = q;
    return q;
  }
  function historySummaries() {
    return state.history.slice(-4).map(function (t) { return String(t || '').slice(0, 400); });
  }
  function detectFromTypeKey() {
    var tk = String(safeGlobal('typeKey') || '');
    var re = new RegExp('(?:^|[:/\\-_\\s|])(' + SUBJECT_KEYS.join('|') + ')(?:$|[:/\\-_\\s|])', 'i');
    var m = tk.match(re);
    return m ? m[1].toLowerCase() : '';
  }
  function resolveSubjectKey() {
    var byType = detectFromTypeKey();
    if (byType) return byType;
    var ctx = getCurrentContext();
    var text = (ctx.q + ' ' + ctx.tag + ' ' + ctx.exp + ' ' + (safeGlobal('typeLabel') || '')).toLowerCase();
    var best = null, bestScore = 0;
    for (var i = 0; i < SUBJECT_KEYS.length; i++) {
      var k = SUBJECT_KEYS[i], s = 0;
      if (text.indexOf(k) >= 0) s += 8;
      var nm = subjPlainName(k).toLowerCase();
      if (nm && text.indexOf(nm) >= 0) s += 12;
      var qa = (typeof QA_TYPES !== 'undefined') ? QA_TYPES[k] : null;
      if (qa && Array.isArray(qa.alias)) {
        for (var j = 0; j < qa.alias.length; j++) {
          var al = String(qa.alias[j] || '').toLowerCase();
          if (al.length >= 2 && text.indexOf(al) >= 0) s += 4;
        }
      }
      if (s > bestScore) { bestScore = s; best = k; }
    }
    if (best) return best;
    var saved = '';
    try { saved = String((typeof S !== 'undefined' && S.getItem('bt_qa_assistant_subj')) || ''); } catch (e) {}
    return SUBJECT_KEYS.indexOf(saved) >= 0 ? saved : 'dm';
  }
  function setSubject(key) {
    if (SUBJECT_KEYS.indexOf(key) < 0) return;
    state.subject = key;
    try { if (typeof S !== 'undefined') S.setItem('bt_qa_assistant_subj', key); } catch (e) {}
    getCurrentContext();
    if (state.ui && state.data) {
      state.ui.sel.value = key;
      renderConceptPane();
      renderTipPane();
      renderRelatedQuestions();
    }
  }

  /* ---------- 数据按需加载（首次打开才请求） ---------- */
  function loadData() {
    if (state.data) return Promise.resolve(state.data);
    if (state.loadPromise) return state.loadPromise;
    state.dataErr = '';
    state.loadPromise = fetch('./data/assistant.json').then(function (r) {
      if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
      return r.json();
    }).then(function (d) {
      if (!d || !d.subjects) throw new Error('bad data');
      state.data = d;
      if (state.ui) {
        state.ui.sel.value = state.subject;
        renderConceptPane();
        renderTipPane();
        renderRelatedQuestions();
      }
      return d;
    }).catch(function (e) {
      state.dataErr = String((e && e.message) || e);
      state.loadPromise = null;
      if (state.ui) {
        renderConceptPane();
        renderTipPane();
      }
      throw e;
    });
    return state.loadPromise;
  }

  /* ---------- AI 调用：本站网关 quiz-pro（带概念卡）→ quiz-fast → 本地兜底 ---------- */
  function buildGroundingNotes(queryText, subjectKey, dataObj) {
    var rootData = dataObj || state.data;
    if (!rootData || !rootData.subjects) return '';
    var subj = rootData.subjects[subjectKey];
    if (!subj) return '';
    var kws = extractKeywords(String(queryText || '')).slice(0, 12).join(' ');
    var cs = searchConcepts(subj.concepts || [], kws || String(queryText || ''), { limit: 3 });
    var ts = searchTips(subj.tips || [], kws || String(queryText || ''), { limit: 1 });
    if (!cs.length && !ts.length) return '';
    var blocks = ['【已核对知识卡片】（以下定义与公式已由本地知识库核对，请严格遵循）'];
    cs.forEach(function (c, i) {
      var s = (i + 1) + '. 《' + c.t + '》\n定义：' + (c.d || '');
      if (c.pit) s += '\n易错坑：' + c.pit;
      if (c.ex) s += '\n小例子：' + c.ex;
      blocks.push(s);
    });
    ts.forEach(function (t) {
      blocks.push('相关技巧：《' + t.t + '》（适用：' + (t.when || '') + '）' + (t.d || ''));
    });
    var out = blocks.join('\n');
    return out.length > 2200 ? out.slice(0, 2200) + '…' : out;
  }
  function isPagesHost() {
    return (typeof location !== 'undefined') && /\.pages\.dev$/i.test(location.hostname);
  }
  function postGateway(model, system, prompt, timeoutMs, useAbsolute, cb) {
    var w = window;
    if (!w || typeof w.fetch !== 'function') return cb(false, '');
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs) : null;
    var init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
        temperature: 0, task: 'chat'
      })
    };
    if (ctrl) init.signal = ctrl.signal;
    var url = useAbsolute ? 'https://ming-games.pages.dev/quiz/api/ai' : '/quiz/api/ai';
    var settled = false;
    function done(ok, text) { if (settled) return; settled = true; if (timer) clearTimeout(timer); cb(ok, text); }
    try {
      w.fetch(url, init).then(function (r) {
        if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
        return r.json();
      }).then(function (d) {
        var t = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
        if (!t || !String(t).trim()) throw new Error('empty');
        done(true, String(t));
      }).catch(function () { done(false, ''); });
    } catch (e) { done(false, ''); }
  }
  function tryPrimary(system, prompt, onStatus, cb) {
    postGateway('quiz-pro', system, prompt, 12000, !isPagesHost(), cb);
  }
  function tryBackup(system, prompt, cb) {
    postGateway('quiz-fast', system, prompt, 10000, !isPagesHost(), function (ok, text) {
      if (ok || isPagesHost()) return cb(ok, text);
      postGateway('quiz-fast', system, prompt, 10000, true, cb);
    });
  }
  function callAI(system, prompt, onStatus, cb) {
    tryPrimary(system, prompt, onStatus, function (ok, text) {
      if (ok) return cb(text, '免费 AI 主通道（已核对概念卡）');
      try { onStatus('主通道响应较慢，正在切换备用 AI…'); } catch (e) {}
      tryBackup(system, prompt, function (ok2, text2) {
        if (ok2) return cb(text2, '免费 AI 备用通道（已核对概念卡）');
        cb(null, null);
      });
    });
  }
  function localFallback(query, ctx, subjectKey) {
    var d = state.data && state.data.subjects && state.data.subjects[subjectKey];
    var q = String(query || '') + ' ' + extractKeywords(ctx && ctx.q).slice(0, 6).join(' ');
    var cs = searchConcepts(d ? d.concepts : [], q, { limit: 2 });
    var ts = searchTips(d ? d.tips : [], q, { limit: 1 });
    var lines = ['AI 暂不可用（网络请求超时或当前站点跨域受限），先为你展示本地速查：'];
    cs.forEach(function (c) {
      lines.push('【概念】' + c.t + '：' + c.d + '\n⚠️ 易错坑：' + c.pit + '\n✏️ 小例子：' + c.ex);
    });
    ts.forEach(function (t) { lines.push('【技巧】' + t.t + '（' + t.when + '）：' + t.d); });
    if (!cs.length && !ts.length) lines.push('本地概念库暂未加载完成，请联网打开一次后重试。');
    return lines.join('\n\n');
  }

  /* ---------- 题库真题扁平化与检索 ---------- */
  function flattenPool(obj) {
    var out = [];
    (function walk(x) {
      if (Array.isArray(x)) {
        if (x.length && typeof x[0] === 'string') { out.push(x); return; }
        for (var i = 0; i < x.length; i++) walk(x[i]);
      } else if (x && typeof x === 'object') {
        Object.keys(x).forEach(function (k) { walk(x[k]); });
      }
    })(obj);
    return out;
  }
  function findRelatedQuestions(cat, kwText) {
    if (cat === 'math') return Promise.resolve({ skip: true });
    var POOLS = safeGlobal('POOLS'), Pool = safeGlobal('Pool');
    var ready = !!(POOLS && POOLS[cat] && flattenPool(POOLS[cat]).length);
    var p = Promise.resolve();
    if (!ready && Pool && typeof Pool.ensure === 'function') {
      p = Promise.resolve(Pool.ensure(cat)).catch(function () {});
    }
    return p.then(function () {
      var list = flattenPool((safeGlobal('POOLS') || {})[cat]);
      if (!list.length) return { list: [] };
      var kws = extractKeywords(kwText).slice(0, 10);
      var scored = list.map(function (it) {
        var stem = String(it[0] || '').toLowerCase();
        var s = 0;
        for (var i = 0; i < kws.length; i++) if (stem.indexOf(kws[i]) >= 0) s++;
        return { it: it, s: s };
      }).filter(function (x) { return x.s > 0; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 8);
      return { list: scored.map(function (x) { return x.it; }) };
    });
  }
  function rankByCurrent(list, isTip) {
    var ctx = getCurrentContext();
    var kw = extractKeywords((ctx.q || '') + ' ' + (ctx.tag || '') + ' ' + (ctx.exp || '') + ' ' + (ctx.type || '')).slice(0, 14);
    return (list || []).map(function (c) {
      var base = String(c.t || '') + ' ' + (c.kw || []).join(' ') + ' ' + (isTip ? (c.when || '') : (c.tag || ''));
      var low = base.toLowerCase(), s = 0;
      for (var i = 0; i < kw.length; i++) if (low.indexOf(kw[i]) >= 0) s += (kw[i].length >= 3 ? 3 : 1);
      if (ctx.type && String(isTip ? c.when : c.tag).toLowerCase().indexOf(String(ctx.type).toLowerCase()) >= 0) s += 6;
      return { c: c, s: s };
    }).sort(function (a, b) { return b.s - a.s; }).map(function (x) { return x.c; });
  }

  /* ---------- UI 渲染 ---------- */
  function makeBar() {
    if (state.bar && state.bar.parentNode) return state.bar;
    var bar = el('div', 'qas-bar');
    bar.id = 'qaAssistantBar';
    bar.appendChild(el('span', 'qas-bar-title', '🎒 随身助手'));
    var btns = el('span', 'qas-bar-btns');
    btns.appendChild(btn('问 AI', 'qas-bar-btn', function () { openAssistant('ai'); }));
    btns.appendChild(btn('查概念', 'qas-bar-btn', function () { openAssistant('concept'); }));
    btns.appendChild(btn('技巧', 'qas-bar-btn', function () { openAssistant('tip'); }));
    btns.appendChild(btn('📌 当前题提示', 'qas-bar-btn qas-bar-btn-hi', function () {
      openAssistant('ai', function () { sendQuestion('hint'); });
    }));
    bar.appendChild(btns);
    state.bar = bar;
    return bar;
  }
  function ensureBar() {
    var stage = document.getElementById('stage');
    if (!stage || stage.hidden) return;
    try { if (getComputedStyle(stage).display === 'none') return; } catch (e) {}
    var bar = makeBar();
    stage.classList.add('qas-has-bar');
    if (bar.parentNode !== stage || stage.firstElementChild !== bar) {
      if (state.observer) state.observer.disconnect();
      stage.insertBefore(bar, stage.firstChild);
      if (state.observer) state.observer.observe(stage, { childList: true });
    }
  }
  function setupObserver() {
    var stage = document.getElementById('stage');
    if (!stage || state.observer) return;
    state.observer = new MutationObserver(function () { ensureBar(); });
    state.observer.observe(stage, { childList: true });
    ensureBar();
  }

  function pushChat(role, text, source) {
    state.chat.push({ role: role, text: String(text || ''), source: source || '' });
    if (state.chat.length > 40) state.chat = state.chat.slice(-40);
    var ui = state.ui;
    if (!ui || !ui.chat || !document.getElementById('curOverlay')) return;
    var b = el('div', 'qas-bubble ' + (role === 'user' ? 'qas-bubble-u' : 'qas-bubble-a'));
    b.appendChild(el('div', 'qas-bubble-text', text));
    if (source) b.appendChild(el('div', 'qas-bubble-src', '来源：' + source));
    ui.chat.appendChild(b);
    ui.chat.scrollTop = ui.chat.scrollHeight;
  }
  function renderChatHistory() {
    var ui = state.ui;
    if (!ui || !ui.chat) return;
    clear(ui.chat);
    state.chat.forEach(function (m) {
      var b = el('div', 'qas-bubble ' + (m.role === 'user' ? 'qas-bubble-u' : 'qas-bubble-a'));
      b.appendChild(el('div', 'qas-bubble-text', m.text));
      if (m.source) b.appendChild(el('div', 'qas-bubble-src', '来源：' + m.source));
      ui.chat.appendChild(b);
    });
    ui.chat.scrollTop = ui.chat.scrollHeight;
  }
  function setAiStatus(text) {
    if (state.ui && state.ui.aiStatus) state.ui.aiStatus.textContent = text || '';
  }
  function sendQuestion(mode, customText, extra) {
    var ui = state.ui;
    if (!ui) return;
    var ctx = getCurrentContext();
    var include = ui.chkInCtx ? ui.chkInCtx.checked : true;
    var qText = String(customText || (ui.input ? ui.input.value : '') || '').trim();
    if (!qText && !customText) {
      if (mode) qText = (mode === 'explain' ? '📖 讲这道题' : (mode === 'variant' ? '🔀 出 2 道变式' : '💡 只给提示'));
      else return;
    }
    if (ui.input) ui.input.value = '';
    ctx.useContext = include;
    ctx.subjectName = subjPlainName(state.subject);
    ctx.history = historySummaries();
    var userBlock = extra ? (String(extra) + '\n\n学生问题：' + qText) : qText;
    var prompt = buildAiPrompt(mode || 'chat', ctx, userBlock);
    pushChat('user', qText);
    ui.sendBtn.disabled = true;
    setAiStatus('主通道思考中…');
    var sendBtn = ui.sendBtn;
    var grounding = buildGroundingNotes(qText + ' ' + (ctx.q || '') + ' ' + (ctx.tag || '') + ' ' + String(extra || '').slice(0, 120), state.subject);
    var sysText = grounding ? (AI_SYSTEM_PROMPT + '\n\n' + grounding) : AI_SYSTEM_PROMPT;
    callAI(sysText, prompt, setAiStatus, function (text, source) {
      sendBtn.disabled = false;
      setAiStatus('');
      if (text) {
        pushChat('assistant', text, source);
        state.history.push((qText + ' → ' + text).slice(0, 400));
        if (state.history.length > 8) state.history = state.history.slice(-8);
      } else {
        var fb = localFallback(qText + ' ' + (extra || '') + ' ' + (ctx.q || ''), ctx, state.subject);
        pushChat('assistant', fb, '本地离线速查');
        setAiStatus('当前站点跨域受限或网络不可用，已为你展示本地速查；联网 AI 答疑可访问 ming-games.pages.dev/quiz/');
      }
    });
  }

  function conceptCard(c, idx, isRec) {
    var box = el('div', 'qas-card' + (isRec ? ' qas-card-rec' : ''));
    var head = el('div', 'qas-card-head');
    head.appendChild(el('span', 'qas-card-title', c.t));
    if (c.tag) head.appendChild(el('span', 'qas-pill', c.tag));
    box.appendChild(head);
    box.appendChild(el('div', 'qas-card-d', c.d));
    if (c.pit) box.appendChild(el('div', 'qas-pit', '⚠️ 易错坑：' + c.pit));
    if (c.ex) box.appendChild(el('div', 'qas-ex', '✏️ 小例子：' + c.ex));
    var foot = el('div', 'qas-card-foot');
    foot.appendChild(btn('🤖 让 AI 结合此卡讲透', 'qas-mini-btn', function () {
      var extra = '概念卡：' + c.t + '\n讲解：' + c.d + '\n易错坑：' + c.pit + '\n小例子：' + c.ex;
      switchTab('ai');
      sendQuestion('card', '结合这张「' + c.t + '」概念卡讲透', extra);
    }));
    foot.appendChild(btn('📚 相关真题', 'qas-mini-btn', function () {
      showRelatedQuestions(c.t + ' ' + (c.kw || []).join(' '), c.t);
    }));
    box.appendChild(foot);
    return box;
  }
  function tipCard(t, isRec) {
    var box = el('div', 'qas-card' + (isRec ? ' qas-card-rec' : ''));
    var head = el('div', 'qas-card-head');
    head.appendChild(el('span', 'qas-card-title', t.t));
    if (t.when) head.appendChild(el('span', 'qas-pill', t.when));
    box.appendChild(head);
    box.appendChild(el('div', 'qas-card-d', t.d));
    var foot = el('div', 'qas-card-foot');
    foot.appendChild(btn('🤖 让 AI 出题示范这个技巧', 'qas-mini-btn', function () {
      var extra = '技巧：' + t.t + '\n适用：' + t.when + '\n做法：' + t.d;
      switchTab('ai');
      sendQuestion('tip', '用「' + t.t + '」这个技巧出一道题并示范', extra);
    }));
    box.appendChild(foot);
    return box;
  }

  function renderRelatedQuestions() {
    var ui = state.ui;
    if (!ui || !ui.relBox) return;
    if (!ui.relQuery) { ui.relBox.hidden = true; return; }
    var cat = state.subject;
    if (cat === 'math') {
      ui.relBox.hidden = false;
      clear(ui.relBox);
      ui.relBox.appendChild(el('div', 'qas-empty', '本科目为随机生成题，暂不提供固定真题检索。'));
      return;
    }
    ui.relBox.hidden = false;
    clear(ui.relBox);
    ui.relBox.appendChild(el('div', 'qas-rel-title', '📚 题库相关真题' + (ui.relLabel ? '（' + ui.relLabel + '）' : '')));
    ui.relBox.appendChild(el('div', 'qas-empty', '正在检索本科目题库…'));
    var query = ui.relQuery;
    var token = ++state.relToken;
    findRelatedQuestions(cat, query).then(function (res) {
      if (!state.ui || state.ui.relBox !== ui.relBox || token !== state.relToken) return;
      clear(ui.relBox);
      ui.relBox.appendChild(el('div', 'qas-rel-title', '📚 题库相关真题' + (ui.relLabel ? '（' + ui.relLabel + '）' : '')));
      if (res.skip) {
        ui.relBox.appendChild(el('div', 'qas-empty', '本科目为随机生成题，暂不提供固定真题检索。'));
        return;
      }
      if (!res.list || !res.list.length) {
        ui.relBox.appendChild(el('div', 'qas-empty', '未找到相关真题，可换个关键词试试。'));
        return;
      }
      var cur = getCurrentContext();
      res.list.forEach(function (it) {
        var stem = String(it[0] || '');
        var row = el('div', 'qas-rel-row');
        var line = el('div', 'qas-rel-stem', stem.length > 90 ? stem.slice(0, 90) + '…' : stem);
        if (cur.q && stem.slice(0, 40) === String(cur.q).slice(0, 40)) {
          line.appendChild(el('span', 'qas-cur-tag', '（当前正在做的题）'));
        }
        row.appendChild(line);
        var ans = el('div', 'qas-rel-ans');
        ans.hidden = true;
        ans.appendChild(el('div', 'qas-rel-answer', '正确答案：' + String(it[1] == null ? '' : it[1])));
        var meta = (it[4] && typeof it[4] === 'object') ? it[4] : null;
        if (meta && meta.exp) ans.appendChild(el('div', 'qas-rel-exp', '解析：' + meta.exp));
        if (meta && typeof meta.img === 'string' && meta.img) {
          var img = document.createElement('img');
          img.className = 'qas-rel-img';
          img.src = meta.img;
          img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); };
          ans.appendChild(img);
        }
        row.appendChild(ans);
        row.appendChild(btn('展开答案', 'qas-mini-btn', function () {
          ans.hidden = !ans.hidden;
          this.textContent = ans.hidden ? '展开答案' : '收起答案';
        }));
        ui.relBox.appendChild(row);
      });
    }).catch(function () {});
  }
  function showRelatedQuestions(query, label) {
    var ui = state.ui;
    if (!ui) return;
    ui.relQuery = query;
    ui.relLabel = label || '';
    renderRelatedQuestions();
    setTimeout(function () { if (ui.relBox && ui.relBox.scrollIntoView) ui.relBox.scrollIntoView({ block: 'nearest' }); }, 60);
  }

  function renderConceptPane() {
    var ui = state.ui;
    if (!ui || !ui.conceptList) return;
    clear(ui.conceptList);
    var d = state.data && state.data.subjects && state.data.subjects[state.subject];
    if (state.dataErr || !d) {
      var box = el('div', 'qas-empty', '本地概念库暂未加载完成，请联网打开一次后重试；AI 答疑可继续使用。');
      box.appendChild(btn('重试加载', 'qas-mini-btn', function () {
        ui.loading.textContent = '正在重新加载本地概念库…';
        loadData().catch(function () {});
      }));
      ui.conceptList.appendChild(box);
      return;
    }
    var q = ui.conceptSearch ? ui.conceptSearch.value.trim() : '';
    ui.conceptClear.hidden = !q;
    if (q) {
      var hits = searchConcepts(d.concepts, q, { limit: 40 });
      if (!hits.length) {
        ui.conceptList.appendChild(el('div', 'qas-empty', '没有找到与「' + q + '」相关的概念，换个关键词试试吧。'));
      } else {
        ui.conceptList.appendChild(el('div', 'qas-rel-title', '搜索结果 ' + hits.length + ' 条'));
        hits.forEach(function (c) { ui.conceptList.appendChild(conceptCard(c, 0, false)); });
      }
      showRelatedQuestions(q, '搜索词');
      return;
    }
    var rec = rankByCurrent(d.concepts, false).slice(0, 4);
    if (rec.length) {
      ui.conceptList.appendChild(el('div', 'qas-sec-title', '🎯 与当前题相关'));
      rec.forEach(function (c) { ui.conceptList.appendChild(conceptCard(c, 0, true)); });
    }
    ui.conceptList.appendChild(el('div', 'qas-sec-title', '本科目核心概念（共 ' + d.concepts.length + ' 张）'));
    var limit = ui.showAllConcepts ? d.concepts.length : 20;
    d.concepts.slice(0, limit).forEach(function (c) { ui.conceptList.appendChild(conceptCard(c, 0, false)); });
    if (!ui.showAllConcepts && d.concepts.length > 20) {
      ui.conceptList.appendChild(btn('显示全部 ' + d.concepts.length + ' 张', 'qas-more-btn', function () {
        ui.showAllConcepts = true;
        renderConceptPane();
      }));
    }
    showRelatedQuestions((getCurrentContext().q || '') + ' ' + (getCurrentContext().tag || ''), '当前题');
  }
  function renderTipPane() {
    var ui = state.ui;
    if (!ui || !ui.tipList) return;
    clear(ui.tipList);
    var d = state.data && state.data.subjects && state.data.subjects[state.subject];
    if (state.dataErr || !d) {
      var box = el('div', 'qas-empty', '本地概念库暂未加载完成，请联网打开一次后重试；AI 答疑可继续使用。');
      box.appendChild(btn('重试加载', 'qas-mini-btn', function () {
        ui.loading.textContent = '正在重新加载本地概念库…';
        loadData().catch(function () {});
      }));
      ui.tipList.appendChild(box);
      return;
    }
    var q = ui.tipSearch ? ui.tipSearch.value.trim() : '';
    ui.tipClear.hidden = !q;
    var src = q ? searchTips(d.tips, q, { limit: 40 }) : d.tips;
    if (!src.length) {
      ui.tipList.appendChild(el('div', 'qas-empty', '没有找到与「' + q + '」相关的技巧，换个关键词试试吧。'));
      return;
    }
    if (!q) {
      var rec = rankByCurrent(src, true).slice(0, 3);
      if (rec.length) {
        ui.tipList.appendChild(el('div', 'qas-sec-title', '🎯 当前题型/考点适用'));
        rec.forEach(function (t) { ui.tipList.appendChild(tipCard(t, true)); });
      }
      ui.tipList.appendChild(el('div', 'qas-sec-title', '本科目全部技巧（共 ' + src.length + ' 条）'));
    } else {
      ui.tipList.appendChild(el('div', 'qas-rel-title', '搜索结果 ' + src.length + ' 条'));
    }
    src.forEach(function (t) { ui.tipList.appendChild(tipCard(t, false)); });
  }
  function switchTab(tab) {
    state.tab = tab;
    var ui = state.ui;
    if (!ui) return;
    ui.tabBtns.forEach(function (b) {
      var on = b.getAttribute('data-tab') === tab;
      b.className = 'qas-tab' + (on ? ' qas-tab-on' : '');
    });
    ui.panes.ai.hidden = tab !== 'ai';
    ui.panes.concept.hidden = tab !== 'concept';
    ui.panes.tip.hidden = tab !== 'tip';
  }

  function buildOverlay(p) {
    var ui = {};
    var wrap = el('div', 'qas-wrap');
    /* 学科行 */
    var row = el('div', 'qas-subj-row');
    row.appendChild(el('label', 'qas-label', '当前学科'));
    var sel = document.createElement('select');
    sel.className = 'qas-select';
    SUBJECT_KEYS.forEach(function (k) {
      var opt = document.createElement('option');
      opt.value = k;
      opt.textContent = subjName(k);
      sel.appendChild(opt);
    });
    sel.value = state.subject;
    sel.onchange = function () { setSubject(sel.value); };
    row.appendChild(sel);
    row.appendChild(btn('同步当前题', 'qas-sync-btn', function () {
      var k = resolveSubjectKey();
      setSubject(k);
      if (window.QAUI && window.QAUI.toast) window.QAUI.toast('已同步当前题学科：' + subjPlainName(k));
    }));
    ui.sel = sel;
    wrap.appendChild(row);
    /* 页签 */
    var tabs = el('div', 'qas-tabs');
    ui.tabBtns = [];
    [['ai', '🤖 问 AI'], ['concept', '🔍 查概念'], ['tip', '💡 技巧方法']].forEach(function (pair) {
      var b = btn(pair[1], 'qas-tab', function () { switchTab(pair[0]); });
      b.setAttribute('data-tab', pair[0]);
      ui.tabBtns.push(b);
      tabs.appendChild(b);
    });
    wrap.appendChild(tabs);
    ui.loading = el('div', 'qas-loading', '正在加载本地概念库…');
    wrap.appendChild(ui.loading);

    /* 页签 1：问 AI */
    var aiPane = el('div', 'qas-pane qas-ai-pane');
    var ctxRow = el('div', 'qas-ctx-row');
    var chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = true;
    chk.className = 'qas-chk';
    ctxRow.appendChild(chk);
    ctxRow.appendChild(el('span', 'qas-ctx-label', '带入当前题目（题干与解析摘要）'));
    ui.chkInCtx = chk;
    var ctx = getCurrentContext();
    var preview = formatContextText(ctx, 180);
    ui.ctxPreview = el('div', 'qas-ctx-preview', preview || '（当前未识别到题目，仍可直接提问）');
    var quick = el('div', 'qas-quick');
    quick.appendChild(btn('📖 讲这道题', 'qas-quick-btn', function () { sendQuestion('explain'); }));
    quick.appendChild(btn('🔀 出 2 道变式', 'qas-quick-btn', function () { sendQuestion('variant'); }));
    quick.appendChild(btn('💡 只给提示', 'qas-quick-btn', function () { sendQuestion('hint'); }));
    ui.chat = el('div', 'qas-chat');
    ui.aiStatus = el('div', 'qas-status', '');
    var inputRow = el('div', 'qas-input-row');
    var input = document.createElement('textarea');
    input.rows = 2;
    input.className = 'qas-input';
    input.placeholder = '输入你的问题，Enter 发送，Shift+Enter 换行…';
    input.onkeydown = function (e) {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendQuestion('chat'); }
    };
    ui.input = input;
    var sendBtn = btn('发送', 'qas-send-btn', function () { sendQuestion('chat'); });
    ui.sendBtn = sendBtn;
    inputRow.appendChild(input);
    inputRow.appendChild(sendBtn);
    aiPane.appendChild(ctxRow);
    aiPane.appendChild(ui.ctxPreview);
    aiPane.appendChild(quick);
    aiPane.appendChild(ui.chat);
    aiPane.appendChild(ui.aiStatus);
    aiPane.appendChild(inputRow);

    /* 页签 2：查概念 */
    var conPane = el('div', 'qas-pane qas-concept-pane');
    var cbar = el('div', 'qas-search-row');
    var cSearch = document.createElement('input');
    cSearch.type = 'search';
    cSearch.className = 'qas-search';
    cSearch.placeholder = '搜概念/公式/关键词，如：哈斯图 上确界、主析取范式…';
    ui.conceptSearch = cSearch;
    var cClear = btn('✕ 清空', 'qas-clear-btn', function () { cSearch.value = ''; renderConceptPane(); });
    cClear.hidden = true;
    ui.conceptClear = cClear;
    cSearch.oninput = function () { renderConceptPane(); };
    cSearch.onkeydown = function (e) { e.stopPropagation(); };
    cbar.appendChild(cSearch);
    cbar.appendChild(cClear);
    ui.conceptList = el('div', 'qas-list');
    ui.relBox = el('div', 'qas-rel-box');
    ui.relBox.hidden = true;
    conPane.appendChild(cbar);
    conPane.appendChild(ui.conceptList);
    conPane.appendChild(ui.relBox);

    /* 页签 3：技巧方法 */
    var tipPane = el('div', 'qas-pane qas-tip-pane');
    var tbar = el('div', 'qas-search-row');
    var tSearch = document.createElement('input');
    tSearch.type = 'search';
    tSearch.className = 'qas-search';
    tSearch.placeholder = '搜技巧/适用题型/关键词，如：大题 检验、选择排除…';
    ui.tipSearch = tSearch;
    var tClear = btn('✕ 清空', 'qas-clear-btn', function () { tSearch.value = ''; renderTipPane(); });
    tClear.hidden = true;
    ui.tipClear = tClear;
    tSearch.oninput = function () { renderTipPane(); };
    tSearch.onkeydown = function (e) { e.stopPropagation(); };
    tbar.appendChild(tSearch);
    tbar.appendChild(tClear);
    ui.tipList = el('div', 'qas-list');
    tipPane.appendChild(tbar);
    tipPane.appendChild(ui.tipList);

    ui.panes = { ai: aiPane, concept: conPane, tip: tipPane };
    wrap.appendChild(aiPane);
    wrap.appendChild(conPane);
    wrap.appendChild(tipPane);
    p.appendChild(wrap);
    state.ui = ui;
    state.relToken = (state.relToken || 0) + 1;
    switchTab(state.tab || 'ai');
    renderChatHistory();
    if (state.data) {
      ui.loading.hidden = true;
      renderConceptPane();
      renderTipPane();
    } else {
      loadData().then(function () {
        ui.loading.hidden = true;
        if (state.ui === ui) { renderConceptPane(); renderTipPane(); }
      }).catch(function () {
        ui.loading.hidden = true;
        if (state.ui === ui) { renderConceptPane(); renderTipPane(); }
      });
    }
  }

  function openAssistant(tab, afterOpen) {
    if (!window.QAUI || typeof window.QAUI.overlayPanel !== 'function') return;
    var k = detectFromTypeKey();
    if (SUBJECT_KEYS.indexOf(k) >= 0) setSubject(k);
    else if (SUBJECT_KEYS.indexOf(state.subject) < 0) state.subject = resolveSubjectKey();
    else getCurrentContext();
    state.tab = tab || 'ai';
    var o = window.QAUI.overlayPanel('🎒 随身助手', 'overlay');
    state.ov = o;
    state.ui = null;
    buildOverlay(o.p);
    if (afterOpen) {
      try { afterOpen(); } catch (e) {}
    }
  }

  function init() {
    if (state.inited) return;
    if (typeof document === 'undefined') return;
    state.inited = true;
    if (document.getElementById('stage')) { setupObserver(); return; }
    var tries = 0;
    var t = setInterval(function () {
      tries++;
      if (document.getElementById('stage')) { clearInterval(t); setupObserver(); }
      else if (tries > 60) clearInterval(t);
    }, 100);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }

  return {
    SUBJECT_KEYS: SUBJECT_KEYS,
    AI_SYSTEM_PROMPT: AI_SYSTEM_PROMPT,
    searchConcepts: searchConcepts,
    searchTips: searchTips,
    buildAiPrompt: buildAiPrompt,
    buildGroundingNotes: buildGroundingNotes,
    extractKeywords: extractKeywords,
    formatContextText: formatContextText,
    flattenPool: flattenPool,
    init: init,
    open: openAssistant,
    getState: function () {
      return { subject: state.subject, tab: state.tab, chat: state.chat.slice(),
        dataLoaded: !!state.data, dataErr: state.dataErr };
    }
  };
});
