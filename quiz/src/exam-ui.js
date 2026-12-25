/* ===== 知识问答 · 考试模式 UI（考试 / 错题 / 记忆 / 冲刺 / 趋势 / 拍书） ===== */
(function () {
    'use strict';
    if (!window.ExamCore) { return; }
    var EC = window.ExamCore;
    var $ = function (id) { return document.getElementById(id); };
    var DAY = 86400000;
    var SUBJECTS = {de: '数字电子技术', circuit: '电路与模拟电子', dm: '离散数学', prob: '概率论与数理统计', code: '编程'};
    var TYPE_NAMES = {choice: '选择题', fill: '填空题', judge: '判断题', essay: '大题'};
    var LV_NAMES = {1: '基础', 2: '中档', 3: '难题'};
    var SECTIONS = ['home', 'setup', 'paper', 'grade', 'result', 'wrong', 'cards', 'review', 'sprint', 'trend', 'scan', 'cram'];
    var Q_TYPES = ['choice', 'fill', 'judge', 'essay'];
    var Q_LABELS = {choice: '选择题', fill: '填空题', judge: '判断题', essay: '大题'};
    var KEYS = ['bt_qa_exam_cfg', 'bt_qa_exam_learned', 'bt_qa_exam_hist', 'bt_qa_exam_wrong',
                'bt_qa_exam_srs', 'bt_qa_exam_sprint', 'bt_qa_exam_cards', 'bt_qa_exam_live'];
    var K = {cfg: KEYS[0], learned: KEYS[1], hist: KEYS[2], wrong: KEYS[3], srs: KEYS[4],
             sprint: KEYS[5], cards: KEYS[6], live: KEYS[7]};
    var examEl = null, rootEl = null, view = 'home';
    var paper = null, answers = {}, essayScores = {}, summary = null, curIdx = 1, endTs = 0;
    var timer = null, lastLiveSave = 0, finishedIds = {}, aiBusy = {}, aiSuggestions = {};
    var setupCfg = {subj: 'de', lessons: [], spec: 'std'}, setupSource = '';
    var wrongFilter = 'all', cardFilter = 'de', cardCurrent = null, cardFlipped = false;
    var trendFilter = 'all', reviewQueue = null, reviewDone = 0, reviewMessage = '';
    var scanBook = null, scanChapters = {}, scanOcrLessons = [], scanOcrSelected = {}, scanSource = '';
    var mediaStream = null, scanTimer = null, scanStopTimer = null, ocrLoading = false;
    var customOn = {choice: true, fill: false, judge: false, essay: false};
    var customQty = {choice: 30, fill: 10, judge: 10, essay: 4};
    var cramSubj = 'dm', cramTag = '全部', cramFilterInit = false;

    function load(key, fallback) {
        try { var v = JSON.parse(S.getItem(key) || 'null'); return v == null ? fallback : v; }
        catch (e) { return fallback; }
    }
    function save(key, value) {
        try { S.setItem(key, JSON.stringify(value)); } catch (e) {}
    }
    function remove(key) { try { S.removeItem(key); } catch (e) {} }
    function hist() { var v = load(K.hist, []); return Array.isArray(v) ? v : []; }
    function wrongPool() { var v = load(K.wrong, []); return Array.isArray(v) ? v : []; }
    function srs() { return load(K.srs, {}) || {}; }
    function toast(msg) {
        if (window.QAUI && window.QAUI.toast) { window.QAUI.toast(msg); return; }
        var t = $('toast');
        if (!t) { t = h('div'); t.id = 'toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); document.body.appendChild(t); }
        t.textContent = msg; t.className = 'show'; setTimeout(function () { t.className = ''; }, 2200);
    }
    function txt(tag, cls, text) { var e = h(tag, cls || ''); e.textContent = text == null ? '' : String(text); return e; }
    function btn(label, fn, cls, disabled) {
        var b = txt('button', 'ex-btn ' + (cls || ''), label); b.type = 'button'; b.disabled = !!disabled;
        if (fn) { b.onclick = fn; } return b;
    }
    function tile(title, desc, fn) {
        var t = h('div', 'ex-tile ex-noprint'); t.setAttribute('role', 'button'); t.tabIndex = 0;
        var b = txt('b', '', title), s = txt('span', '', desc); t.appendChild(b); t.appendChild(s);
        t.onclick = fn; t.onkeydown = function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { fn(); } };
        return t;
    }
    function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
    function stopCamera() {
        if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
        if (scanStopTimer) { clearTimeout(scanStopTimer); scanStopTimer = null; }
        if (mediaStream) { try { mediaStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} mediaStream = null; }
    }
    function showExam() {
        examEl = $('exam');
        if (!examEl) { return false; }
        var sh = $('shelf'), st = $('stage'), ln = $('learn');
        if (sh) { sh.hidden = true; } if (st) { st.hidden = true; } if (ln) { ln.hidden = true; }
        var ac = $('acct'); if (ac) { ac.hidden = true; }
        examEl.hidden = false; return true;
    }
    function backShelf() {
        stopTimer(); stopCamera();
        if (examEl) { examEl.hidden = true; }
        if (window.QAUI && window.QAUI.renderShelf) { window.QAUI.renderShelf(); }
        else {
            var sh = $('shelf'), st = $('stage'), ln = $('learn');
            if (sh) { sh.hidden = false; } if (st) { st.hidden = true; } if (ln) { ln.hidden = true; }
        }
    }
    function header(section) {
        var bar = h('div', 'ex-head ex-noprint');
        if (section !== 'home') { bar.appendChild(btn('← 返回考试首页', function () { goto('home'); }, 'ghost')); }
        bar.appendChild(btn('🏠 回书架', backShelf, 'ghost'));
        return bar;
    }
    function renderSection(section) {
        ({home: renderHome, setup: renderSetup, paper: renderPaper, grade: renderGrade,
          result: renderResult, wrong: renderWrong, cards: renderCards, review: renderReview,
          sprint: renderSprint, trend: renderTrend, scan: renderScan, cram: renderCram})[section]();
    }
    function goto(section) {
        if (SECTIONS.indexOf(section) < 0) { section = 'home'; }
        if (view === 'scan' && section !== 'scan') { stopCamera(); }
        stopTimer(); view = section;
        if (!showExam()) { return; }
        clearNode(examEl);
        rootEl = h('div', 'ex-wrap ex-view ex-' + section);
        examEl.appendChild(rootEl); rootEl.appendChild(header(section));
        /* 批次十二 B1：首屏渲染时课程/考试数据可能尚未到达，显示加载态并在到达后自动续渲 */
        if (window.DataLoad && !window.DataLoad.readyLoaded()) {
            rootEl.appendChild(txt('div', 'ex-card', '⏳ 正在加载考试数据…'));
            window.DataLoad.ready().then(function () {
                if (view === section) { renderSection(section); }
            }).catch(function (e) {
                if (view !== section) { return; }
                clearNode(rootEl); rootEl.appendChild(header(section));
                rootEl.appendChild(txt('div', 'ex-card', e.message || '数据加载失败，请检查网络后重试'));
                rootEl.appendChild(btn('🔄 重试', function () { goto(section); }, 'gold'));
            });
            return;
        }
        renderSection(section);
    }
    function liveData() { return load(K.live, null); }
    function saveLive(force) {
        if (!paper || paper.fromWrong || (view !== 'paper' && view !== 'grade')) { return; }
        var now = Date.now(); if (!force && now - lastLiveSave < 2800) { return; }
        lastLiveSave = now;
        save(K.live, {paper: paper, answers: answers, essayScores: essayScores, endTs: endTs, savedAt: now});
    }
    function resumeLive() {
        var live = liveData();
        if (!live || !live.paper) { toast('没有可恢复的考试'); return; }
        paper = live.paper; answers = live.answers || {}; essayScores = live.essayScores || {};
        endTs = Number(live.endTs) || Date.now(); curIdx = 1; summary = null;
        if (endTs - Date.now() <= 0) { goto('paper'); submit(); } else { goto('paper'); }
    }
    function course(subj) { return (window.COURSE_DATA || {})[subj] || {lessons: []}; }
    function examEnv(subj) { return {pool: window.POOLS || {}, examData: window.EXAM_DATA || {}, course: course(subj)}; }
    function specIsCustom(spec) { return !!(spec && typeof spec === 'object'); }
    function splitLevels(n) {
        n = Math.max(1, Math.min(40, Math.round(Number(n) || 1)));
        var base = Math.floor(n / 3), rem = n % 3;
        return {1: base + (rem > 0 ? 1 : 0), 2: base + (rem > 1 ? 1 : 0), 3: base};
    }
    function syncCustomFromSpec(spec) {
        if (!specIsCustom(spec) || !spec.counts) { return; }
        Q_TYPES.forEach(function (t) {
            var c = spec.counts[t] || {}, n = Number(c[1] || 0) + Number(c[2] || 0) + Number(c[3] || 0);
            customOn[t] = n > 0;
            if (n > 0) { customQty[t] = n; }
        });
    }
    function buildCustomSpec() {
        var counts = {}, points = {}, total = 0, n = 0;
        Q_TYPES.forEach(function (t) {
            if (!customOn[t]) { return; }
            var q = Math.max(1, Math.min(40, Math.round(Number(customQty[t]) || 1)));
            counts[t] = splitLevels(q);
            points[t] = EC.POINT_DEFAULTS[t];
            total += q * points[t]; n += q;
        });
        return {name: '自定义卷', minutes: Math.max(10, Math.round(total * 0.9)), points: points, counts: counts,
                total: total, count: n};
    }
    var CRAM_SUBJECTS = [['dm', '离散数学'], ['circuit', '电路与模拟电子'], ['prob', '概率论与数理统计'], ['de', '数字电子技术']];
    function quickCards(subj) {
        var d = window.CARDS_DATA || {};
        if (subj) { return Array.isArray(d[subj]) ? d[subj] : []; }
        return CRAM_SUBJECTS.reduce(function (out, x) { return out.concat(Array.isArray(d[x[0]]) ? d[x[0]] : []); }, []);
    }
    function tagPoolCount(subj, tag) {
        var pool = (window.POOLS || {})[subj] || {}, n = 0;
        Object.keys(pool).forEach(function (lv) {
            (pool[lv] || []).forEach(function (it) { if (it && it[2] === tag) { n++; } });
        });
        var sd = ((window.EXAM_DATA || {}).subjects || {})[subj] || {};
        ['judge', 'essay'].forEach(function (t) {
            (sd[t] || []).forEach(function (x) { if (x.tag === tag) { n++; } });
        });
        return n;
    }
    function buildPaper(cfg) {
        if (window.DataLoad && !window.DataLoad.readyLoaded()) { throw new Error('考试数据加载中，请稍候'); }
        return EC.buildPaper(examEnv(cfg.subj), cfg);
    }
    function startExam(cfg) {
        var tags = Array.isArray(cfg && cfg.tags) ? cfg.tags.slice() : null;
        cfg = {subj: cfg.subj || 'de', lessons: (cfg.lessons || []).slice(), spec: cfg.spec || 'std'};
        if (tags) { cfg.tags = tags; }
        /* 冷启动尚未加载完时返回 Promise；已就绪时保持同步返回题数 */
        if (window.DataLoad && !window.DataLoad.readyLoaded()) {
            return window.DataLoad.ready().then(function () { return startExam(cfg); }).catch(function (e) {
                toast(e.message || '数据加载失败，请检查网络后重试'); return 0;
            });
        }
        /* 批次十二 B2：组卷前必须等对应科目题库分片；失败已由 Pool 内置兜底并提示 */
        if (window.Pool && !window.Pool.loaded(cfg.subj)) {
            return window.Pool.ensure(cfg.subj).then(function () { return startExam(cfg); });
        }
        try {
            paper = buildPaper(cfg); save(K.cfg, cfg); setupCfg = cfg;
            answers = {}; essayScores = {}; summary = null; aiSuggestions = {}; curIdx = 1;
            endTs = Date.now() + paper.minutes * 60000; goto('paper'); saveLive(true);
            return paper.items.length;
        } catch (e) { toast(e.message || '组卷失败'); return 0; }
    }
    function currentItem() { return paper && paper.items[curIdx - 1]; }
    function isAnswered(item) {
        var v = answers[item.idx];
        if (item.type === 'judge') { return typeof v === 'boolean'; }
        return v != null && String(v).trim() !== '';
    }
    function answer(idx, val) {
        if (!paper) { return; }
        var item = paper.items[idx - 1]; if (!item) { return; }
        answers[idx] = val; saveLive(true);
        if (item.type === 'choice' || item.type === 'judge') { goto('paper'); }
        else { updateAnswerNav(); }
    }
    function jump(idx) {
        if (!paper || idx < 1 || idx > paper.items.length) { return; }
        curIdx = idx; saveLive(true); goto('paper');
    }
    function updateAnswerNav() {
        if (!rootEl || !paper) { return; }
        Array.prototype.forEach.call(rootEl.querySelectorAll('.ex-nav b'), function (el, i) {
            el.classList.toggle('done', isAnswered(paper.items[i])); el.classList.toggle('cur', i + 1 === curIdx);
        });
    }
    function renderHome() {
        var hero = h('div', 'ex-card');
        hero.innerHTML = '<h2>📝 考试模式</h2><div>真实限时组卷、主观题批改、错题回收与艾宾浩斯记忆，一站式考前冲刺。</div>';
        rootEl.appendChild(hero);
        var live = liveData();
        if (live && live.paper) { rootEl.appendChild(btn('⏳ 继续未完成的考试', resumeLive, 'gold')); }
        var wrong = wrongPool(), tasks = todayTasks(), cards = allCards('all');
        var sp = load(K.sprint, null), days = sp ? sprintDays(sp.date) : null;
        var grid = h('div', 'ex-grid');
        grid.appendChild(tile('📝 标准考试', '按章节组卷 · 标准卷 / 摸底小卷 / 自定义卷', function () { goto('setup'); }));
        grid.appendChild(tile('📌 考前速览', '四科 ' + quickCards().length + ' 条一句话结论 · 按知识点筛选', function () { goto('cram'); }));
        grid.appendChild(tile('🔁 错题重练', '错题池 ' + wrong.length + ' 条 · 连对两次出库', function () { goto('wrong'); }));
        grid.appendChild(tile('🧠 背诵卡片', '总卡 ' + cards.length + ' 张 · 今日到期 ' + tasks.cards.length + ' 张', function () { goto('cards'); }));
        grid.appendChild(tile('⏰ 冲刺计划', sp ? ('距考试 ' + (days < 0 ? '已过期' : days + ' 天')) : '未设定', function () { goto('sprint'); }));
        grid.appendChild(tile('📈 成绩趋势', '分数曲线 · 知识点雷达', function () { goto('trend'); }));
        grid.appendChild(tile('📷 拍书选章节', 'ISBN 扫码 · 目录 OCR · 教材章节映射', function () { goto('scan'); }));
        rootEl.appendChild(grid);
        var info = h('div', 'ex-card'), hs = hist();
        info.textContent = hs.length ? ('最近一次：' + hs[hs.length - 1].score + '/' + hs[hs.length - 1].total + ' · ' + (SUBJECTS[hs[hs.length - 1].subj] || hs[hs.length - 1].subj) + ' · ' + new Date(hs[hs.length - 1].ts).toLocaleString()) : '还没有考试记录';
        rootEl.appendChild(info);
        rootEl.appendChild(btn('📅 今日复习（卡片 ' + tasks.cards.length + ' · 错题 ' + tasks.wrong.length + '）', function () { goto('review'); }));
    }
    function syncLearned() {
        var prog = load('bt_qa_learn_prog', {}) || {}, learned = load(K.learned, {}) || {};
        ['de', 'circuit', 'dm', 'prob', 'code'].forEach(function (subj) {
            var ids = learned[subj] || [], seen = {}; ids.forEach(function (id) { seen[id] = true; });
            course(subj).lessons.forEach(function (l) {
                var p = prog[l.id];
                if (p && (p.status === 'passed' || Number(p.mastery) >= 60) && !seen[l.id]) { ids.push(l.id); seen[l.id] = true; }
            });
            learned[subj] = ids;
        });
        save(K.learned, learned); return learned;
    }
    function renderSetup() {
        var learned = syncLearned(), old = load(K.cfg, null);
        if (old && old.subj && !setupSource && (!setupCfg || !setupCfg._touched)) {
            setupCfg = {subj: old.subj, lessons: old.lessons || [], spec: old.spec || 'std'};
        }
        if (specIsCustom(setupCfg.spec)) { syncCustomFromSpec(setupCfg.spec); }
        var card = h('div', 'ex-card'); card.appendChild(txt('h3', '', '组卷设置'));
        if (setupSource) { card.appendChild(txt('div', 'ex-tag', setupSource)); }
        var subjRow = h('div');
        Object.keys(SUBJECTS).forEach(function (subj) {
            var c = txt('button', 'ex-chip ' + (setupCfg.subj === subj ? 'on' : ''), SUBJECTS[subj]);
            c.onclick = function () { setupCfg = {subj: subj, lessons: [], spec: setupCfg.spec, _touched: true}; setupSource = ''; goto('setup'); };
            subjRow.appendChild(c);
        });
        card.appendChild(subjRow);
        var tools = h('div');
        tools.appendChild(btn('全选', function () { setupCfg.lessons = course(setupCfg.subj).lessons.map(function (l) { return l.id; }); setupCfg._touched = true; goto('setup'); }));
        tools.appendChild(btn('只选已学', function () { setupCfg.lessons = (learned[setupCfg.subj] || []).slice(); setupCfg._touched = true; goto('setup'); }));
        tools.appendChild(btn('清空', function () { setupCfg.lessons = []; setupCfg._touched = true; goto('setup'); }));
        card.appendChild(tools);
        var chips = h('div');
        course(setupCfg.subj).lessons.forEach(function (lesson) {
            var on = setupCfg.lessons.indexOf(lesson.id) >= 0;
            var c = h('button', 'ex-chip ' + (on ? 'on' : ''));
            c.appendChild(document.createTextNode(lesson.name));
            if ((learned[setupCfg.subj] || []).indexOf(lesson.id) >= 0) { c.appendChild(txt('i', '', '✓已学')); }
            c.onclick = function () {
                var i = setupCfg.lessons.indexOf(lesson.id);
                if (i >= 0) { setupCfg.lessons.splice(i, 1); } else { setupCfg.lessons.push(lesson.id); }
                setupCfg._touched = true; goto('setup');
            };
            chips.appendChild(c);
        });
        if (!course(setupCfg.subj).lessons.length) { card.appendChild(txt('div', 'ex-tag', '该科目暂无微课章节，将直接从整本题库按五档难度组卷。')); }
        card.appendChild(chips); rootEl.appendChild(card);
        var specCard = h('div', 'ex-card');
        specCard.appendChild(txt('h3', '', '试卷规格'));
        var currentSpec = specIsCustom(setupCfg.spec) ? 'custom' : setupCfg.spec;
        [['std', '标准卷（100 分 · 90 分钟 · 选择20+填空10+判断10+大题4）'],
         ['mini', '摸底小卷（40 分 · 40 分钟 · 选择10+填空5+判断5+大题1）'],
         ['custom', '📐 自定义卷（自选题型与题量）']].forEach(function (x) {
            var c = txt('button', 'ex-chip ' + (currentSpec === x[0] ? 'on' : ''), x[1]);
            c.onclick = function () {
                setupCfg.spec = x[0] === 'custom' ? buildCustomSpec() : x[0];
                setupCfg._touched = true; goto('setup');
            };
            specCard.appendChild(c);
        });
        specCard.appendChild(txt('div', '', '标准卷：基础 50 分 / 中档 30 分 / 难题 20 分；章节题量不足时自动补题。'));
        if (currentSpec === 'custom') {
            var customBox = h('div', 'ex-card');
            customBox.appendChild(txt('b', '', '自定义卷型（题量 1～40，三档自动均分，余数给低档）'));
            Q_TYPES.forEach(function (t) {
                var row = h('div', 'ex-score-row');
                var toggle = txt('button', 'ex-chip ' + (customOn[t] ? 'on' : ''), (customOn[t] ? '✓ ' : '') + Q_LABELS[t] + '（' + EC.POINT_DEFAULTS[t] + ' 分/题）');
                toggle.onclick = function () { customOn[t] = !customOn[t]; setupCfg.spec = buildCustomSpec(); setupCfg._touched = true; goto('setup'); };
                row.appendChild(toggle);
                if (customOn[t]) {
                    row.appendChild(btn('−', function () { customQty[t] = Math.max(1, customQty[t] - 1); setupCfg.spec = buildCustomSpec(); setupCfg._touched = true; goto('setup'); }));
                    row.appendChild(txt('b', '', customQty[t] + ' 题'));
                    row.appendChild(btn('+', function () { customQty[t] = Math.min(40, customQty[t] + 1); setupCfg.spec = buildCustomSpec(); setupCfg._touched = true; goto('setup'); }));
                }
                customBox.appendChild(row);
            });
            var cs = buildCustomSpec();
            customBox.appendChild(txt('div', '', cs.count ? ('总分 ' + cs.total + ' 分 · 预计 ' + cs.minutes + ' 分钟') : '请至少选择一种题型'));
            specCard.appendChild(customBox);
        }
        rootEl.appendChild(specCard);
        rootEl.appendChild(btn('📝 开始考试', function () {
            var cfg = {subj: setupCfg.subj, lessons: setupCfg.lessons.slice(), spec: setupCfg.spec};
            if (specIsCustom(cfg.spec) && !buildCustomSpec().count) { toast('请至少选择一种题型'); return; }
            if (startExam(cfg) && paper.shortfall.length) {
                var n = paper.shortfall.reduce(function (s, x) { return s + x.need - x.got; }, 0);
                toast('所选章节题量不足，已自动补充其他章节 ' + n + ' 题');
            }
        }, 'gold'));
    }
    function renderPaper() {
        if (!paper) { goto('setup'); return; }
        stopTimer(); curIdx = Math.max(1, Math.min(curIdx, paper.items.length));
        var item = currentItem(), remain = Math.max(0, Math.ceil((endTs - Date.now()) / 1000));
        var bar = h('div', 'ex-bar ex-noprint');
        bar.appendChild(txt('b', '', paper.title));
        var clock = txt('span', 'ex-timer', EC.fmtClock(remain)); clock.setAttribute('role', 'timer'); bar.appendChild(clock);
        bar.appendChild(btn('📤 交卷', confirmSubmit, 'gold'));
        bar.appendChild(btn('💾 暂存退出', function () { saveLive(true); goto('home'); }));
        rootEl.appendChild(bar);
        if (paper.shortfall && paper.shortfall.length) {
            var n = paper.shortfall.reduce(function (s, x) { return s + x.need - x.got; }, 0);
            rootEl.appendChild(txt('div', 'ex-card', '所选章节题量不足，已自动补充其他章节 ' + n + ' 题'));
        }
        var nav = h('div', 'ex-nav ex-noprint');
        paper.items.forEach(function (it) {
            var b = txt('b', (isAnswered(it) ? 'done ' : '') + (it.idx === curIdx ? 'cur' : ''), it.idx);
            b.onclick = function () { jump(it.idx); }; nav.appendChild(b);
        });
        rootEl.appendChild(nav);
        var card = h('div', 'ex-card');
        card.appendChild(txt('div', '', '第 ' + item.idx + ' 题 · ' + TYPE_NAMES[item.type] + '（' + item.pts + ' 分）· ' + LV_NAMES[item.lv] + ' · ' + (item.topic || item.tag)));
        card.appendChild(txt('div', 'ex-q', item.q));
        if (item.img) { var qi = h('img'); qi.src = item.img; qi.alt = '题图'; qi.style.cssText = 'display:block;max-width:100%;margin:6px auto;background:#fff;border-radius:8px;padding:4px'; card.appendChild(qi); }
        if (item.type === 'choice') {
            item.opts.forEach(function (opt) {
                var b = txt('button', 'ex-opt ' + (String(answers[item.idx]) === String(opt) ? 'sel' : ''), opt);
                b.onclick = function () { answer(item.idx, opt); }; card.appendChild(b);
            });
        } else if (item.type === 'fill') {
            var input = h('input', 'ex-input'); input.value = answers[item.idx] || ''; input.placeholder = '输入答案';
            input.oninput = function () { answer(item.idx, input.value); }; card.appendChild(input);
        } else if (item.type === 'judge') {
            card.appendChild(btn('✓ 对', function () { answer(item.idx, true); }, answers[item.idx] === true ? 'gold' : ''));
            card.appendChild(btn('✗ 错', function () { answer(item.idx, false); }, answers[item.idx] === false ? 'gold' : ''));
        } else {
            var ta = h('textarea', 'ex-textarea'); ta.value = answers[item.idx] || ''; ta.placeholder = '写下你的作答，可用拍照识别辅助输入';
            ta.oninput = function () { answer(item.idx, ta.value); }; card.appendChild(ta);
            var file = h('input'); file.type = 'file'; file.accept = 'image/*'; file.setAttribute('capture', 'environment'); file.style.display = 'none';
            file.onchange = function () {
                if (!file.files || !file.files[0]) { return; }
                ocrImage(file.files[0], function (text) {
                    if (!text) { toast('OCR 不可用，请手动输入'); return; }
                    ta.value = (ta.value ? ta.value + '\n' : '') + text; answer(item.idx, ta.value);
                });
            };
            card.appendChild(file); card.appendChild(btn('📷 拍照识别填入', function () { file.click(); }));
        }
        rootEl.appendChild(card);
        var foot = h('div', 'ex-noprint');
        foot.appendChild(btn('← 上一题', function () { jump(curIdx - 1); }, '', curIdx <= 1));
        if (curIdx < paper.items.length) { foot.appendChild(btn('下一题 →', function () { jump(curIdx + 1); }, 'gold')); }
        else { foot.appendChild(btn('📤 交卷', confirmSubmit, 'gold')); }
        rootEl.appendChild(foot);
        if (!paper.fromWrong) {
            timer = setInterval(function () {
                var left = Math.max(0, Math.ceil((endTs - Date.now()) / 1000));
                var el = rootEl && rootEl.querySelector('.ex-timer'); if (el) { el.textContent = EC.fmtClock(left); }
                saveLive(false); if (left <= 0) { submit(); }
            }, 1000);
        }
    }
    function unansweredCount() {
        return paper ? paper.items.filter(function (it) { return !isAnswered(it); }).length : 0;
    }
    function confirmSubmit() {
        var n = unansweredCount();
        if (window.confirm('还有 ' + n + ' 题未作答，确认交卷吗？')) { submit(); }
    }
    function submit() {
        if (!paper || view === 'grade' || view === 'result') { return; }
        stopTimer(); saveLive(true); goto('grade');
    }
    function setEssayScore(idx, score) {
        if (!paper) { return; }
        var item = paper.items[idx - 1]; if (!item || item.type !== 'essay') { return; }
        score = Math.max(0, Math.min(item.pts, Math.round(Number(score) || 0)));
        essayScores[idx] = score; saveLive(true); goto('grade');
    }
    function aiGradeEssay(idx, cb) {
        cb = cb || function () {};
        var item = paper && paper.items[idx - 1];
        if (!item || item.type !== 'essay') { cb(false, '题目不存在'); return; }
        if (aiBusy[idx]) { cb(false, '正在批改中'); return; }
        if (!window.QAAI) { cb(false, 'AI 通道不可用，请自评'); return; }
        aiBusy[idx] = true; goto('grade');
        var prompt = '你是严格的阅卷老师。请按参考答案和得分点给学生的作答打分（满分 ' + item.pts + ' 分）。\n' +
            '【题目】' + item.q + '\n【参考答案】' + item.a + '\n【得分点】' + (item.keys || []).join('；') +
            '\n【学生作答】' + (answers[idx] || '') + '\n只返回 JSON，不要任何解释：{"score": 数字(0-' + item.pts + '), "comment": "不超过60字的评语"}';
        window.QAAI.raw(window.QAAI.cfg(), prompt, function (text, err) {
            aiBusy[idx] = false;
            var parsed = err ? null : EC.parseEssayAI(text, item.pts);
            if (!parsed) { if (view === 'grade') { goto('grade'); } cb(false, err || 'AI 返回格式无法解析'); return; }
            aiSuggestions[idx] = parsed; if (view === 'grade') { goto('grade'); } cb(true, parsed);
        }, 45000, 'grade');
    }
    function renderGrade() {
        if (!paper) { goto('home'); return; }
        var graded = EC.gradeObjective(paper, answers, essayScores);
        var objectiveMax = paper.items.filter(function (x) { return x.type !== 'essay'; }).reduce(function (s, x) { return s + x.pts; }, 0);
        rootEl.appendChild(txt('h2', '', '交卷批改'));
        rootEl.appendChild(txt('div', 'ex-big', '客观题得分 ' + graded.objectiveScore + ' / ' + objectiveMax));
        var list = h('div', 'ex-card');
        graded.results.forEach(function (r) {
            var item = paper.items[r.idx - 1]; if (item.type === 'essay') { return; }
            var row = h('div', 'ex-grade-row ' + (r.ok ? 'ok' : 'bad'));
            row.appendChild(txt('b', '', '#' + r.idx + ' ' + (r.ok ? '✓' : '✗')));
            row.appendChild(txt('div', '', '你的作答：' + (answers[r.idx] == null ? '（未答）' : String(answers[r.idx]))));
            row.appendChild(txt('div', '', '正确答案：' + String(item.a) + (item.exp ? ' · ' + item.exp : '')));
            list.appendChild(row);
        });
        rootEl.appendChild(list);
        paper.items.filter(function (x) { return x.type === 'essay'; }).forEach(function (item) {
            var card = h('div', 'ex-card'); card.appendChild(txt('b', '', '第 ' + item.idx + ' 题 · ' + item.pts + ' 分'));
            card.appendChild(txt('div', 'ex-q', item.q));
        if (item.img) { var qi = h('img'); qi.src = item.img; qi.alt = '题图'; qi.style.cssText = 'display:block;max-width:100%;margin:6px auto;background:#fff;border-radius:8px;padding:4px'; card.appendChild(qi); } card.appendChild(txt('div', '', '你的作答：' + (answers[item.idx] || '（未答）')));
            card.appendChild(txt('div', '', '参考答案：' + item.a)); card.appendChild(txt('div', '', '得分点：' + (item.keys || []).join('；')));
            var score = essayScores[item.idx];
            var row = h('div', 'ex-score-row');
            row.appendChild(btn('−', function () { setEssayScore(item.idx, (Number(score) || 0) - 1); }));
            row.appendChild(txt('b', '', score == null ? '未给分' : score + ' / ' + item.pts));
            row.appendChild(btn('+', function () { setEssayScore(item.idx, (Number(score) || 0) + 1); }));
            card.appendChild(row); card.appendChild(txt('div', '', '对照参考答案自评，未给分不能完成'));
            card.appendChild(btn(aiBusy[item.idx] ? 'AI 批改中…（免费通道可能排队，最多约 45 秒）' : '🤖 AI 批改', function () {
                aiGradeEssay(item.idx, function (ok, data) { if (!ok) { toast(String(data)); } });
            }, '', !!aiBusy[item.idx]));
            var sug = aiSuggestions[item.idx];
            if (sug) {
                card.appendChild(txt('div', 'ex-ai-suggest', '建议分：' + sug.score + ' / ' + item.pts + ' · ' + sug.comment));
                card.appendChild(btn('采纳建议分', function () { setEssayScore(item.idx, sug.score); }, 'gold'));
            }
            rootEl.appendChild(card);
        });
        var essays = paper.items.filter(function (x) { return x.type === 'essay'; });
        var ready = essays.every(function (x) { return essayScores[x.idx] != null; });
        rootEl.appendChild(btn('✅ 完成批改并出分', finish, 'gold', !ready));
    }
    function normalizedWrongItem(x, idx) {
        return {idx: idx, type: x.type, subj: x.subj, q: x.q, a: x.a, opts: x.opts || null,
                exp: x.exp || '', src: x.src || '', tag: x.tag || '', topic: x.topic || '', lv: x.lv || 1, pts: x.pts || 1,
                keys: x.keys || [], kind: x.kind || '', uid: x.uid};
    }
    function finish() {
        if (!paper) { return null; }
        if (paper.fromWrong) { return finishWrong(); }
        summary = EC.summarize(paper, answers, essayScores);
        if (!finishedIds[paper.id] && !hist().some(function (x) { return x.id === paper.id; })) {
            finishedIds[paper.id] = true;
            var hs = hist(), usedSec = Math.max(0, paper.minutes * 60 - Math.ceil((endTs - Date.now()) / 1000));
            hs.push({id: paper.id, ts: Date.now(), subj: paper.subj, spec: paper.spec, score: summary.score,
                     total: summary.total, pct: summary.pct, usedSec: usedSec, byType: summary.byType,
                     byLv: summary.byLv, byTag: summary.byTag, wrongCount: summary.wrongIdx.length});
            save(K.hist, hs.slice(-30));
            var pool = wrongPool(), schedule = srs(), now = Date.now();
            summary.wrongIdx.forEach(function (idx) {
                var item = paper.items[idx - 1], found = null;
                pool.forEach(function (x) { if (x.uid === item.uid) { found = x; } });
                if (found) { found.times = (found.times || 0) + 1; found.right = 0; found.lastTs = now; }
                else {
                    found = normalizedWrongItem(item, idx); delete found.idx;
                    found.times = 1; found.right = 0; found.lastTs = now; pool.push(found);
                }
                schedule[item.uid] = {kind: 'wrong', stage: 0, nextTs: EC.nextDue(0, now), lastTs: now};
            });
            save(K.wrong, pool); save(K.srs, schedule);
        }
        remove(K.live); goto('result'); return summary;
    }
    function finishWrong() {
        var graded = EC.gradeObjective(paper, answers, essayScores), pool = wrongPool(), now = Date.now();
        var right = 0;
        paper.items.forEach(function (item) {
            var r = graded.results[item.idx - 1], ok = item.type === 'essay' ? Number(essayScores[item.idx] || 0) >= item.pts * 0.6 : r.ok;
            if (ok) { right++; }
            for (var i = pool.length - 1; i >= 0; i--) {
                if (pool[i].uid !== item.uid) { continue; }
                if (ok) {
                    pool[i].right = (pool[i].right || 0) + 1;
                    if (pool[i].right >= 2) { pool.splice(i, 1); }
                } else { pool[i].times = (pool[i].times || 0) + 1; pool[i].right = 0; pool[i].lastTs = now; }
            }
        });
        save(K.wrong, pool);
        summary = {score: right, total: paper.items.length, pct: Math.round(right / paper.items.length * 100),
                   grade: '错题重练', byType: graded.byType, byLv: graded.byLv, byTag: graded.byTag,
                   objectiveScore: graded.objectiveScore, wrongIdx: [], right: right, remaining: pool.length};
        remove(K.live);
        if (reviewQueue) { reviewQueue.wrong = []; reviewMessage = '✅ 今日复习完成，共 ' + (reviewDone + paper.items.length) + ' 项'; reviewQueue = null; goto('review'); }
        else { goto('result'); }
        return summary;
    }
    function renderResult() {
        if (!summary) { goto('home'); return; }
        rootEl.appendChild(txt('h2', '', paper && paper.fromWrong ? '错题重练结果' : '成绩单'));
        rootEl.appendChild(txt('div', 'ex-big', summary.score + ' / ' + summary.total));
        rootEl.appendChild(txt('div', 'ex-card', summary.grade + ' · 正确率 ' + summary.pct + '%' + (paper && paper.fromWrong ? ' · 剩余错题 ' + summary.remaining : '')));
        if (paper && !paper.fromWrong) {
            var used = hist().filter(function (x) { return x.id === paper.id; })[0];
            if (used) { rootEl.appendChild(txt('div', '', '用时 ' + EC.fmtClock(used.usedSec))); }
        }
        rootEl.appendChild(scoreTable('题型得分', summary.byType, TYPE_NAMES));
        rootEl.appendChild(scoreTable('难度得分', summary.byLv, LV_NAMES));
        var tags = Object.keys(summary.byTag || {}).sort(function (a, b) {
            var x = summary.byTag[a], y = summary.byTag[b]; return (x.got / (x.max || 1)) - (y.got / (y.max || 1));
        });
        rootEl.appendChild(scoreTable('知识点 / 章节得分', summary.byTag, null, tags));
        if (paper && paper.subj === 'code') { rootEl.appendChild(txt('div', 'ex-tag', '编程科目按章节统计；未标注章节的旧题归入语言标签')); }
        if (paper && !paper.fromWrong) {
            var weak = tags.filter(function (t) { var d = summary.byTag[t]; return d.got / (d.max || 1) < 0.6; });
            var chosen = weak.slice();
            var weakCount = chosen.reduce(function (s, t) { return s + tagPoolCount(paper.subj, t); }, 0);
            if (weak.length && weakCount < 25) {
                for (var wi = 0; wi < tags.length && chosen.length < weak.length + 3; wi++) {
                    if (chosen.indexOf(tags[wi]) < 0) { chosen.push(tags[wi]); }
                }
            }
            var usable = chosen.filter(function (t) { return tagPoolCount(paper.subj, t) > 0; });
            if (weak.length) {
                rootEl.appendChild(btn('🎯 针对薄弱点补练（' + weak.length + ' 个知识点）', function () {
                    if (!usable.length) { toast('所选知识点在题库中暂无对应题目，已改为整库卷'); startExam({subj: paper.subj, lessons: [], spec: 'std'}); return; }
                    startExam({subj: paper.subj, lessons: [], tags: usable});
                }, 'gold'));
            } else {
                rootEl.appendChild(btn('🎯 针对薄弱点补练（0 个知识点）', null, '', true));
                rootEl.appendChild(txt('div', 'ex-tag', '本次没有明显薄弱点'));
            }
        }
        if (summary.wrongIdx && summary.wrongIdx.length) { rootEl.appendChild(txt('div', 'ex-card', '错题题号：' + summary.wrongIdx.join('、'))); }
        rootEl.appendChild(btn('🔁 错题重练', function () { goto('wrong'); }));
        rootEl.appendChild(btn('📈 成绩趋势', function () { goto('trend'); }));
        rootEl.appendChild(btn('🧠 背诵卡片', function () { goto('cards'); }));
        rootEl.appendChild(btn('🖨 打印 / 存为 PDF', function () { exportPaper('print'); }));
        rootEl.appendChild(btn('🖼 保存图片', function () { exportPaper('png'); }));
        rootEl.appendChild(btn('📝 再来一套', function () { goto('setup'); }, 'gold'));
    }
    function scoreTable(title, data, names, order) {
        var card = h('div', 'ex-card'); card.appendChild(txt('b', '', title));
        var keys = order || Object.keys(data || {});
        keys.forEach(function (k) {
            var d = data[k]; if (!d || !d.max) { return; }
            card.appendChild(txt('div', '', (names ? (names[k] || k) : k) + '：' + d.got + ' / ' + d.max + '（' + Math.round(d.got / d.max * 100) + '%）'));
        });
        return card;
    }
    function renderWrong() {
        var pool = wrongPool(); rootEl.appendChild(txt('h2', '', '错题回收 · 共 ' + pool.length + ' 条'));
        var chips = h('div');
        [['all', '全部'], ['de', '数电'], ['circuit', '电路'], ['dm', '离散'], ['prob', '概率论'], ['code', '编程']].forEach(function (x) {
            var c = txt('button', 'ex-chip ' + (wrongFilter === x[0] ? 'on' : ''), x[1]);
            c.onclick = function () { wrongFilter = x[0]; goto('wrong'); }; chips.appendChild(c);
        });
        rootEl.appendChild(chips);
        var filtered = pool.filter(function (x) { return wrongFilter === 'all' || x.subj === wrongFilter; });
        filtered.forEach(function (x) {
            var card = h('div', 'ex-card'); card.appendChild(txt('div', 'ex-q', x.q));
            card.appendChild(txt('div', '', (SUBJECTS[x.subj] || x.subj) + ' · ' + (x.topic || x.tag) + ' · 错过 ' + (x.times || 0) + ' 次')); rootEl.appendChild(card);
        });
        rootEl.appendChild(btn('🔁 生成错题重练卷', function () { startWrong(filtered); }, 'gold', !filtered.length));
        rootEl.appendChild(btn('🗑 清空错题', function () { if (window.confirm('确认清空全部错题？')) { wrongReset(); goto('wrong'); } }));
    }
    function startWrong(items) {
        if (!items || !items.length) { toast('当前没有错题'); return 0; }
        items = items.slice().sort(function (a, b) { return (b.times || 0) - (a.times || 0) || Math.random() - 0.5; }).slice(0, 10);
        paper = {id: 'wrong' + Date.now(), subj: items[0].subj, spec: 'wrong', title: '错题重练', total: items.length,
                 minutes: 30, items: items.map(function (x, i) { return normalizedWrongItem(x, i + 1); }), shortfall: [], createdAt: Date.now(), fromWrong: true};
        answers = {}; essayScores = {}; summary = null; curIdx = 1; endTs = Date.now() + 30 * 60000; goto('paper'); return items.length;
    }
    function wrongReset() { save(K.wrong, []); }
    function allCards(subj) {
        var out = [];
        Object.keys(SUBJECTS).forEach(function (sj) {
            if (subj !== 'all' && sj !== subj) { return; }
            course(sj).lessons.forEach(function (lesson) {
                (((lesson.content || {}).concepts) || []).forEach(function (c, i) {
                    out.push({uid: 'card:' + lesson.id + ':' + i, subj: sj, lessonId: lesson.id,
                              front: c.t, back: c.p, tag: (lesson.tags || [])[0] || '', lessonName: lesson.name});
                });
            });
        });
        return out;
    }
    function todayTasks() {
        var now = Date.now(), schedule = srs(), cards = [], wrong = [];
        Object.keys(schedule).forEach(function (uid) {
            var x = schedule[uid]; if (!x || Number(x.nextTs) > now) { return; }
            if (x.kind === 'card') { cards.push(uid); } else if (x.kind === 'wrong') { wrong.push(uid); }
        });
        wrongPool().forEach(function (x) {
            if (!schedule[x.uid] && Number(x.lastTs || 0) + DAY <= now && wrong.indexOf(x.uid) < 0) { wrong.push(x.uid); }
        });
        return {cards: cards, wrong: wrong};
    }
    function nextCard() {
        var cards = allCards(cardFilter), schedule = srs(), now = Date.now();
        if (!cards.length) { return null; }
        if (reviewQueue && reviewQueue.cards) {
            for (var i = 0; i < reviewQueue.cards.length; i++) {
                var id = reviewQueue.cards[i];
                for (var j = 0; j < cards.length; j++) { if (cards[j].uid === id) { return cards[j]; } }
            }
        }
        var due = cards.filter(function (c) { return schedule[c.uid] && schedule[c.uid].kind === 'card' && schedule[c.uid].nextTs <= now; });
        var fresh = cards.filter(function (c) { return !schedule[c.uid]; });
        var list = due.length ? due : (fresh.length ? fresh : cards);
        if (list.length > 1 && cardCurrent) { list = list.filter(function (c) { return c.uid !== cardCurrent.uid; }); }
        return list[Math.floor(Math.random() * list.length)];
    }
    function renderCards() {
        var cards = allCards(cardFilter), schedule = srs(), now = Date.now();
        var due = cards.filter(function (c) { return schedule[c.uid] && schedule[c.uid].nextTs <= now; }).length;
        var known = cards.filter(function (c) { return schedule[c.uid] && schedule[c.uid].stage > 0; }).length;
        rootEl.appendChild(txt('h2', '', '🧠 背诵卡片'));
        var chips = h('div');
        [['all', '全部'], ['de', '数电'], ['circuit', '电路'], ['dm', '离散'], ['prob', '概率论'], ['code', '编程']].forEach(function (x) {
            var b = txt('button', 'ex-chip ' + (cardFilter === x[0] ? 'on' : ''), x[1]);
            b.onclick = function () { cardFilter = x[0]; cardCurrent = null; cardFlipped = false; goto('cards'); }; chips.appendChild(b);
        });
        rootEl.appendChild(chips); rootEl.appendChild(txt('div', 'ex-card', '总卡数 ' + cards.length + ' / 今日到期 ' + due + ' / 已会 ' + known));
        if (!cardCurrent || (cardFilter !== 'all' && cardCurrent.subj !== cardFilter)) { cardCurrent = nextCard(); cardFlipped = false; }
        if (!cardCurrent) { rootEl.appendChild(txt('div', 'ex-card', '本学科卡片已复习完')); return; }
        var card = h('div', 'ex-card ex-flash');
        card.appendChild(txt('div', 'ex-tag', SUBJECTS[cardCurrent.subj] + ' · ' + cardCurrent.lessonName));
        card.appendChild(txt('div', 'ex-card-front ex-q', cardCurrent.front));
        if (cardFlipped) { card.appendChild(txt('div', 'ex-card-back', cardCurrent.back)); }
        rootEl.appendChild(card);
        if (!cardFlipped) { rootEl.appendChild(btn('👀 翻面', function () { cardFlipped = true; goto('cards'); }, 'gold')); }
        else {
            rootEl.appendChild(btn('✅ 会了', function () { gradeCard(true); }, 'gold'));
            rootEl.appendChild(btn('❌ 再看', function () { gradeCard(false); }));
        }
    }
    function gradeCard(known) {
        if (!cardCurrent) { return; }
        var now = Date.now(), schedule = srs(), old = schedule[cardCurrent.uid] || {stage: 0};
        var stage = known ? Math.min(4, (old.stage || 0) + 1) : 0;
        schedule[cardCurrent.uid] = {kind: 'card', stage: stage,
            nextTs: known ? EC.nextDue(stage, now) : EC.reviewAgain(now), lastTs: now};
        save(K.srs, schedule);
        var boxes = load(K.cards, {}) || {}; boxes[cardCurrent.uid] = {box: stage, ts: now}; save(K.cards, boxes);
        if (reviewQueue && reviewQueue.cards) {
            reviewQueue.cards = reviewQueue.cards.filter(function (id) { return id !== cardCurrent.uid; }); reviewDone++;
            if (!reviewQueue.cards.length) {
                cardCurrent = null;
                if (reviewQueue.wrong.length) {
                    var ids = reviewQueue.wrong, items = wrongPool().filter(function (x) { return ids.indexOf(x.uid) >= 0; });
                    if (items.length) { startWrong(items); return; }
                    reviewQueue.wrong = [];
                }
                reviewMessage = '✅ 今日复习完成，共 ' + reviewDone + ' 项'; reviewQueue = null; goto('review'); return;
            }
        }
        cardCurrent = nextCard(); cardFlipped = false; goto('cards');
    }
    function renderReview() {
        var tasks = todayTasks(); rootEl.appendChild(txt('h2', '', '📅 艾宾浩斯复习'));
        if (reviewMessage) { rootEl.appendChild(txt('div', 'ex-card', reviewMessage)); }
        rootEl.appendChild(txt('div', 'ex-big', '今日待复习'));
        rootEl.appendChild(txt('div', 'ex-card', '卡片 ' + tasks.cards.length + ' 张 · 错题 ' + tasks.wrong.length + ' 条'));
        rootEl.appendChild(btn('▶ 开始复习', function () {
            reviewQueue = {cards: tasks.cards.slice(), wrong: tasks.wrong.slice()}; reviewDone = 0; reviewMessage = '';
            if (reviewQueue.cards.length) { cardFilter = 'all'; cardCurrent = null; goto('cards'); }
            else if (reviewQueue.wrong.length) {
                var items = wrongPool().filter(function (x) { return reviewQueue.wrong.indexOf(x.uid) >= 0; }); startWrong(items);
            } else { reviewMessage = '✅ 今日复习完成，共 0 项'; reviewQueue = null; goto('review'); }
        }, 'gold', !tasks.cards.length && !tasks.wrong.length));
    }
    function renderCram() {
        rootEl.appendChild(txt('h2', '', '📌 考前速览'));
        rootEl.appendChild(txt('div', 'ex-card', '一句话能背下来的结论 · 不参与计分、不写复习排期'));
        var tabs = h('div');
        CRAM_SUBJECTS.forEach(function (x) {
            var c = txt('button', 'ex-chip ' + (cramSubj === x[0] ? 'on' : ''), x[1]);
            c.onclick = function () { cramSubj = x[0]; cramTag = '全部'; goto('cram'); };
            tabs.appendChild(c);
        });
        rootEl.appendChild(tabs);
        var list = quickCards(cramSubj);
        var tags = ['全部'];
        list.forEach(function (c) { if (c.tag && tags.indexOf(c.tag) < 0) { tags.push(c.tag); } });
        if (tags.indexOf(cramTag) < 0) { cramTag = '全部'; }
        var chips = h('div');
        tags.forEach(function (t) {
            var c = txt('button', 'ex-chip ' + (cramTag === t ? 'on' : ''), t);
            c.onclick = function () { cramTag = t; goto('cram'); };
            chips.appendChild(c);
        });
        rootEl.appendChild(chips);
        var shown = cramTag === '全部' ? list : list.filter(function (c) { return c.tag === cramTag; });
        rootEl.appendChild(txt('div', 'ex-tag', '共 ' + shown.length + ' 条'));
        shown.forEach(function (c) {
            var card = h('div', 'ex-cram-card ex-card');
            card.appendChild(txt('b', '', c.t));
            card.appendChild(txt('div', 'ex-q', c.b));
            card.appendChild(txt('div', 'ex-tag', c.tag + ' · ' + c.src));
            rootEl.appendChild(card);
        });
    }
    function defaultDate() { var d = new Date(Date.now() + 7 * DAY); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    function sprintDays(date) {
        var target = new Date(date + 'T00:00:00'), today = new Date(); today.setHours(0, 0, 0, 0);
        return Math.ceil((target - today) / DAY);
    }
    function renderSprint() {
        var sp = load(K.sprint, {subj: 'de', date: defaultDate()}); rootEl.appendChild(txt('h2', '', '⏰ 考前冲刺计划'));
        var form = h('div', 'ex-card'), chips = h('div');
        Object.keys(SUBJECTS).forEach(function (subj) {
            var b = txt('button', 'ex-chip ' + (sp.subj === subj ? 'on' : ''), SUBJECTS[subj]);
            b.onclick = function () { sp.subj = subj; save(K.sprint, sp); goto('sprint'); }; chips.appendChild(b);
        });
        form.appendChild(chips);
        var date = h('input', 'ex-input'); date.type = 'date'; date.value = sp.date || defaultDate(); form.appendChild(date);
        form.appendChild(btn('💾 保存计划', function () { sp.date = date.value || defaultDate(); save(K.sprint, sp); goto('sprint'); }, 'gold'));
        rootEl.appendChild(form);
        var days = sprintDays(sp.date); rootEl.appendChild(txt('div', 'ex-big', days < 0 ? '考试已过期' : '距 ' + SUBJECTS[sp.subj] + ' 考试还有 ' + days + ' 天'));
        var tasks = todayTasks(), pool = wrongPool().filter(function (x) { return x.subj === sp.subj; });
        rootEl.appendChild(btn('① 到期复习：卡片 ' + tasks.cards.length + ' + 错题 ' + tasks.wrong.length, function () { goto('review'); }));
        rootEl.appendChild(btn('② 错题重练：' + pool.length + ' 条', function () { wrongFilter = sp.subj; goto('wrong'); }));
        var prog = load('bt_qa_learn_prog', {}) || {}, remaining = course(sp.subj).lessons.filter(function (l) { return !prog[l.id] || prog[l.id].status !== 'passed'; });
        var card = h('div', 'ex-card'); card.appendChild(txt('b', '', '③ 今日章节计划'));
        if (!remaining.length) {
            card.appendChild(txt('div', '', '全部章节已掌握，建议做模拟卷')); card.appendChild(btn('去组卷', function () { setupCfg.subj = sp.subj; goto('setup'); }));
        } else {
            var count = Math.ceil(remaining.length / Math.max(1, days));
            remaining.slice(0, count).forEach(function (l) {
                var b = btn('📖 ' + l.name, function () { if (window.LearnUI) { window.LearnUI.openLesson(l.id); } }); card.appendChild(b);
            });
        }
        rootEl.appendChild(card);
    }
    function renderTrend() {
        rootEl.appendChild(txt('h2', '', '📈 成绩趋势'));
        var chips = h('div');
        [['all', '全部'], ['de', '数电'], ['circuit', '电路'], ['dm', '离散'], ['prob', '概率论'], ['code', '编程']].forEach(function (x) {
            var b = txt('button', 'ex-chip ' + (trendFilter === x[0] ? 'on' : ''), x[1]);
            b.onclick = function () { trendFilter = x[0]; goto('trend'); }; chips.appendChild(b);
        });
        rootEl.appendChild(chips);
        var hs = hist().filter(function (x) { return trendFilter === 'all' || x.subj === trendFilter; }), recent = hs.slice(-10);
        var card = h('div', 'ex-card');
        if (recent.length < 2) { card.appendChild(txt('div', '', '至少完成 2 次考试后展示趋势')); }
        else {
            var pts = recent.map(function (x, i) {
                var px = 25 + i * (270 / (recent.length - 1)), py = 125 - x.pct;
                return {x: px, y: py, pct: x.pct};
            });
            var svg = '<svg class="ex-trend" viewBox="0 0 320 160" width="100%" role="img" aria-label="成绩趋势折线图">';
            [60, 80].forEach(function (v) { svg += '<line x1="20" y1="' + (125 - v) + '" x2="305" y2="' + (125 - v) + '" stroke="currentColor" opacity=".25"/><text x="2" y="' + (129 - v) + '" font-size="9">' + v + '</text>'; });
            svg += '<polyline fill="none" stroke="currentColor" stroke-width="3" points="' + pts.map(function (p) { return p.x + ',' + p.y; }).join(' ') + '"/>';
            pts.forEach(function (p) { svg += '<circle cx="' + p.x + '" cy="' + p.y + '" r="4" fill="currentColor"/><text x="' + p.x + '" y="' + (p.y - 7) + '" text-anchor="middle" font-size="9">' + p.pct + '</text>'; });
            card.innerHTML = svg + '</svg>';
        }
        rootEl.appendChild(card); rootEl.appendChild(renderRadar(hs));
        var list = h('div', 'ex-card');
        hs.slice(-5).reverse().forEach(function (x) {
            list.appendChild(txt('div', '', new Date(x.ts).toLocaleDateString() + ' · ' + SUBJECTS[x.subj] + ' · ' + ((((window.EXAM_DATA || {}).specs || {})[x.spec] || {}).name || x.spec) + ' · ' + x.score + '/' + x.total + '（' + x.pct + '%）'));
        });
        rootEl.appendChild(list);
    }
    function renderRadar(hs) {
        var card = h('div', 'ex-card'), agg = {};
        hs.forEach(function (r) { Object.keys(r.byTag || {}).forEach(function (tag) {
            if (!agg[tag]) { agg[tag] = {got: 0, max: 0}; } agg[tag].got += r.byTag[tag].got; agg[tag].max += r.byTag[tag].max;
        }); });
        var tags = Object.keys(agg).filter(function (t) { return agg[t].max > 0 && agg[t].got / agg[t].max >= 0.3; })
            .sort(function (a, b) { return agg[b].max - agg[a].max; }).slice(0, 8);
        card.appendChild(txt('b', '', '知识点雷达'));
        if (tags.length < 3) { card.appendChild(txt('div', '', '暂无足够的知识点数据')); return card; }
        var cx = 160, cy = 105, radius = 68, n = tags.length;
        function point(i, r) { var a = -Math.PI / 2 + i * Math.PI * 2 / n; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; }
        var svg = '<svg viewBox="0 0 320 230" width="100%" role="img" aria-label="知识点雷达图">';
        [1, 2, 3].forEach(function (layer) {
            var ps = tags.map(function (_, i) { return point(i, radius * layer / 3).join(','); }).join(' ');
            svg += '<polygon points="' + ps + '" fill="none" stroke="currentColor" opacity=".2"/>';
        });
        tags.forEach(function (tag, i) { var p = point(i, radius), q = point(i, radius + 20);
            svg += '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0] + '" y2="' + p[1] + '" stroke="currentColor" opacity=".2"/>';
            svg += '<text x="' + q[0] + '" y="' + q[1] + '" text-anchor="middle" font-size="9">' + esc(tag).slice(0, 18) + '</text>'; });
        var data = tags.map(function (tag, i) { return point(i, radius * agg[tag].got / agg[tag].max).join(','); }).join(' ');
        svg += '<polygon points="' + data + '" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width="2"/></svg>';
        var box = h('div'); box.innerHTML = svg; card.appendChild(box); return card;
    }
    function applyLessons(subj, lessons, source) {
        setupCfg = {subj: subj, lessons: Array.from(new Set(lessons)), spec: (load(K.cfg, {}) || {}).spec || 'std', _touched: true};
        setupSource = source || ''; goto('setup');
    }
    function renderScan() {
        rootEl.appendChild(txt('h2', '', '📷 拍书选章节'));
        var entries = h('div', 'ex-card');
        entries.appendChild(btn('📷 扫码识别 ISBN', startScan));
        var dirFile = h('input'); dirFile.type = 'file'; dirFile.accept = 'image/*'; dirFile.setAttribute('capture', 'environment'); dirFile.style.display = 'none';
        dirFile.onchange = function () { if (dirFile.files && dirFile.files[0]) { recognizeDirectory(dirFile.files[0]); } };
        entries.appendChild(dirFile); entries.appendChild(btn('📷 拍目录识别', function () { dirFile.click(); }));
        entries.appendChild(btn('📚 从书单里选（搜索书名/ISBN）', function () { var i = rootEl.querySelector('.ex-book-search'); if (i) { i.focus(); } }));
        rootEl.appendChild(entries);
        var video = h('video', 'ex-video'); video.id = 'exScanVideo'; video.autoplay = true; video.muted = true; video.setAttribute('playsinline', ''); rootEl.appendChild(video);
        var manual = h('div', 'ex-card'); manual.appendChild(txt('b', '', 'ISBN 手动输入（始终可用）'));
        var isbn = h('input', 'ex-input'); isbn.placeholder = '9787040444933'; manual.appendChild(isbn);
        manual.appendChild(btn('识别教材', function () { lookupIsbn(isbn.value); }, 'gold')); rootEl.appendChild(manual);
        var searchCard = h('div', 'ex-card'), search = h('input', 'ex-input ex-book-search'); search.placeholder = '搜索书名 / ISBN';
        search.oninput = function () { renderBookList(listBox, search.value); }; searchCard.appendChild(search);
        var listBox = h('div'); searchCard.appendChild(listBox); renderBookList(listBox, ''); rootEl.appendChild(searchCard);
        if (scanBook) { renderScanBook(); }
        if (scanOcrLessons.length) { renderOcrChoices(); }
        var kw = h('div', 'ex-card'); kw.appendChild(txt('b', '', '关键词选章节'));
        var input = h('input', 'ex-input'); input.placeholder = '输入关键词，空格分隔'; kw.appendChild(input);
        var out = h('div'); kw.appendChild(out);
        input.oninput = function () { renderKeywordChoices(out, input.value); };
        rootEl.appendChild(kw);
    }
    function renderBookList(box, query) {
        clearNode(box); query = String(query || '').replace(/\s+/g, '').toLowerCase();
        (EXAM_TEXTBOOKS.books || []).filter(function (b) { return !query || (b.title + b.isbn).toLowerCase().indexOf(query) >= 0; }).forEach(function (b) {
            box.appendChild(btn('《' + b.title + '》 · ' + b.author, function () { scanBook = b; scanChapters = {}; scanSource = ''; goto('scan'); }));
        });
    }
    function lookupIsbn(raw) {
        var isbn = EC.normIsbn(raw);
        if (!EC.isbn13Ok(isbn)) { toast('不是有效的 ISBN-13'); return; }
        var found = null;
        (EXAM_TEXTBOOKS.books || []).forEach(function (b) { if (b.isbn === isbn) { found = b; } });
        if (!found) { toast('书单未收录该书，可手动从书单选择或直接勾章节'); return; }
        scanBook = found; scanChapters = {}; scanSource = ''; stopCamera(); goto('scan');
    }
    function startScan() {
        stopCamera();
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.BarcodeDetector) {
            toast('当前浏览器不支持扫码或无摄像头权限，请手动输入 ISBN'); return;
        }
        var formats = ['ean_13', 'isbn'];
        try { new window.BarcodeDetector({formats: formats}); } catch (e) { formats = ['ean_13']; }
        var detector;
        try { detector = new window.BarcodeDetector({formats: formats}); } catch (e2) { toast('扫码器初始化失败，请手动输入'); return; }
        navigator.mediaDevices.getUserMedia({video: {facingMode: {ideal: 'environment'}}}).then(function (stream) {
            mediaStream = stream; var video = $('exScanVideo'); if (!video) { stopCamera(); return; }
            video.srcObject = stream; video.style.display = 'block'; return video.play();
        }).then(function () {
            scanTimer = setInterval(function () {
                var video = $('exScanVideo'); if (!video) { return; }
                detector.detect(video).then(function (codes) { if (codes && codes[0]) { lookupIsbn(codes[0].rawValue); } }).catch(function () {});
            }, 300);
            scanStopTimer = setTimeout(function () { stopCamera(); toast('8 秒内未识别到 ISBN，请靠近条码或手动输入'); }, 8000);
        }).catch(function () { stopCamera(); toast('无法打开摄像头，请检查权限或手动输入 ISBN'); });
    }
    function renderScanBook() {
        var card = h('div', 'ex-card'); card.appendChild(txt('h3', '', '《' + scanBook.title + '》'));
        card.appendChild(txt('div', '', scanBook.author + ' · ' + scanBook.publisher));
        scanBook.chapters.forEach(function (ch) {
            var label = h('label', 'ex-chapter'), input = h('input'); input.type = 'checkbox'; input.checked = !!scanChapters[ch.no];
            input.onchange = function () { scanChapters[ch.no] = input.checked; };
            label.appendChild(input); label.appendChild(document.createTextNode(' 第 ' + ch.no + ' 章 · ' + ch.title)); card.appendChild(label);
        });
        card.appendChild(btn('✅ 应用到组卷', function () {
            var lessons = [], nos = [];
            scanBook.chapters.forEach(function (ch) { if (scanChapters[ch.no]) { lessons = lessons.concat(ch.lessons); nos.push(ch.no); } });
            if (!lessons.length) { toast('请至少勾选一章'); return; }
            applyLessons(scanBook.subj, lessons, '📖 来自《' + scanBook.title + '》第 ' + nos.join('、') + ' 章');
        }, 'gold'));
        rootEl.appendChild(card);
    }
    function recognizeDirectory(file) {
        toast('OCR 识别中，免费引擎需联网…');
        ocrImage(file, function (text, err) {
            if (!text) { toast(err || '未识别到章节（可换更清晰的目录照片，或手动从书单/关键词选择）'); return; }
            var compact = text.replace(/\s+/g, ''), found = {}, lessons = [];
            (EXAM_TEXTBOOKS.books || []).forEach(function (book) {
                if (book.subj !== setupCfg.subj) { return; }
                book.chapters.forEach(function (ch) {
                    var title = ch.title.replace(/\s+/g, ''), hit = compact.indexOf(title) >= 0;
                    if (!hit && (compact.indexOf(ch.no + '.') >= 0 || compact.indexOf('第' + ch.no + '章') >= 0) && title.slice(0, 3) && compact.indexOf(title.slice(0, 3)) >= 0) { hit = true; }
                    if (hit) { ch.lessons.forEach(function (id) { found[id] = true; }); }
                });
            });
            course(setupCfg.subj).lessons.forEach(function (l) { if (compact.indexOf(l.name.replace(/\s+/g, '')) >= 0) { found[l.id] = true; } });
            lessons = Object.keys(found); scanOcrLessons = lessons; scanOcrSelected = {}; lessons.forEach(function (id) { scanOcrSelected[id] = true; });
            if (!lessons.length) { toast('未识别到章节（可换更清晰的目录照片，或手动从书单/关键词选择）'); return; }
            goto('scan');
        });
    }
    function renderOcrChoices() {
        var card = h('div', 'ex-card'); card.appendChild(txt('b', '', '识别到的章节（可手动增减）'));
        course(setupCfg.subj).lessons.filter(function (l) { return scanOcrLessons.indexOf(l.id) >= 0; }).forEach(function (l) {
            var b = txt('button', 'ex-chip ' + (scanOcrSelected[l.id] ? 'on' : ''), l.name);
            b.onclick = function () { scanOcrSelected[l.id] = !scanOcrSelected[l.id]; goto('scan'); }; card.appendChild(b);
        });
        card.appendChild(btn('✅ 应用到组卷', function () {
            var ids = Object.keys(scanOcrSelected).filter(function (id) { return scanOcrSelected[id]; });
            if (ids.length) { applyLessons(setupCfg.subj, ids, '📷 来自目录 OCR'); }
        }, 'gold'));
        rootEl.appendChild(card);
    }
    function renderKeywordChoices(box, query) {
        clearNode(box);
        var words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) { return; }
        var matches = course(setupCfg.subj).lessons.filter(function (l) {
            var text = (l.name + ' ' + l.id + ' ' + (l.tags || []).join(' ')).toLowerCase();
            return words.every(function (w) { return text.indexOf(w) >= 0; });
        });
        matches.forEach(function (l) { box.appendChild(btn(l.name, function () { applyLessons(setupCfg.subj, [l.id], '🔎 关键词选章节'); }, '')); });
    }
    function ocrImage(file, cb) {
        cb = cb || function () {};
        if (ocrLoading) { cb(null, 'OCR 引擎正在加载，请稍候'); return; }
        var finished = false;
        function done(text, err) { if (finished) { return; } finished = true; ocrLoading = false; cb(text || null, err); }
        function recognize() {
            if (!window.Tesseract) { done(null, 'OCR 引擎不可用（需联网）'); return; }
            var timer = setTimeout(function () { done(null, 'OCR 识别超时'); }, 25000);
            try {
                window.Tesseract.recognize(file, 'chi_sim', {langPath: 'https://tessdata.projectnaptha.com/4.0.0'})
                    .then(function (r) { clearTimeout(timer); done(r && r.data && r.data.text ? r.data.text : null, '未识别到文字'); })
                    .catch(function () { clearTimeout(timer); done(null, 'OCR 识别失败'); });
            } catch (e) { clearTimeout(timer); done(null, 'OCR 识别失败'); }
        }
        if (window.Tesseract) { recognize(); return; }
        ocrLoading = true;
        var old = document.querySelector('script[data-exam-tesseract]');
        if (old) { old.addEventListener('load', recognize); old.addEventListener('error', function () { done(null, 'OCR 引擎不可用（需联网）'); }); setTimeout(function () { if (!window.Tesseract) { done(null, 'OCR 引擎不可用（需联网）'); } }, 12000); return; }
        var script = document.createElement('script'); script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'; script.setAttribute('data-exam-tesseract', '1');
        var loadTimer = setTimeout(function () { done(null, 'OCR 引擎不可用（需联网）'); }, 12000);
        script.onload = function () { clearTimeout(loadTimer); ocrLoading = false; recognize(); };
        script.onerror = function () { clearTimeout(loadTimer); done(null, 'OCR 引擎不可用（需联网）'); };
        try { document.head.appendChild(script); } catch (e) { clearTimeout(loadTimer); done(null, 'OCR 引擎不可用（需联网）'); }
    }
    function printableLines(withAnswers) {
        var lines = [];
        if (paper) {
            lines.push(paper.title, '满分 ' + paper.total + ' · 时长 ' + paper.minutes + ' 分钟 · ' + new Date().toLocaleDateString());
            if (summary && view === 'result') { lines.push('成绩：' + summary.score + '/' + summary.total + ' · ' + summary.grade + ' · ' + summary.pct + '%'); }
            var lastType = '';
            paper.items.forEach(function (it) {
                if (it.type !== lastType) { lines.push('', '【' + TYPE_NAMES[it.type] + '】'); lastType = it.type; }
                lines.push(it.idx + '. ' + it.q);
                (it.opts || []).forEach(function (o, i) { lines.push('   ' + String.fromCharCode(65 + i) + '. ' + o); });
                if (it.type === 'fill' || it.type === 'essay') { lines.push('   答：________________________________________'); }
            });
            if (withAnswers) {
                lines.push('', '【参考答案与解析】');
                paper.items.forEach(function (it) { lines.push(it.idx + '. ' + String(it.a) + (it.exp ? ' · ' + it.exp : ''), (it.keys || []).length ? '得分点：' + it.keys.join('；') : ''); });
            }
        } else { lines.push('知识问答 · 考试模式'); }
        return lines;
    }
    function exportPaper(mode) {
        if (mode === 'print') {
            var old = rootEl.querySelector('.ex-print-only'); if (old) { old.remove(); }
            var box = h('div', 'ex-print-only');
            printableLines(true).forEach(function (line) { box.appendChild(txt('div', '', line || ' ')); });
            rootEl.appendChild(box); window.print(); return true;
        }
        if (mode !== 'png') { return false; }
        var canvas = document.createElement('canvas'), ctx = canvas.getContext('2d'); canvas.width = 1000;
        ctx.font = '22px sans-serif';
        var rows = [];
        printableLines(false).forEach(function (line) {
            var words = String(line).split(''), current = '';
            words.forEach(function (ch) {
                if (ctx.measureText(current + ch).width > 920) { rows.push(current); current = ch; } else { current += ch; }
            });
            rows.push(current);
        });
        canvas.height = Math.max(240, 80 + rows.length * 38);
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = '#111'; ctx.font = '22px sans-serif'; ctx.textBaseline = 'top';
        rows.forEach(function (line, i) { ctx.fillText(line, 40, 40 + i * 38); });
        var name = '知识问答-' + (paper ? paper.subj : 'exam') + '-' + (paper ? paper.spec : 'result') + '-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.png';
        if (canvas.toBlob) {
            canvas.toBlob(function (blob) {
                if (!blob) { return; }
                var url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
                setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            }, 'image/png');
        }
        return canvas.toDataURL('image/png');
    }
    function getState() {
        return {view: view, paper: paper, answers: answers, essayScores: essayScores, summary: summary,
                histCount: hist().length, wrongCount: wrongPool().length, live: !!liveData()};
    }
    function reset() {
        stopTimer(); stopCamera(); KEYS.forEach(remove);
        paper = null; answers = {}; essayScores = {}; summary = null; finishedIds = {}; aiSuggestions = {};
        reviewQueue = null; reviewDone = 0; reviewMessage = ''; cardCurrent = null; setupSource = '';
    }

    window.ExamUI = {
        goto: goto, startExam: startExam, answer: answer, jump: jump, submit: submit,
        setEssayScore: setEssayScore, aiGradeEssay: aiGradeEssay, finish: finish,
        buildPaper: buildPaper, wrongReset: wrongReset, reset: reset, todayTasks: todayTasks,
        tagPoolCount: tagPoolCount, quickCards: quickCards,
        ocrImage: ocrImage, exportPaper: exportPaper, getState: getState
    };
})();
