/* ===== 知识问答 · 考试模式纯逻辑层（UMD：浏览器挂 globalThis.ExamCore，Node 可 require 单测） =====
   职责：候选题筛选、随机组卷、客观判分与成绩汇总、记忆排期、ISBN 与 AI 阅卷结果解析。
   约束：不接触 DOM、网络或存储；所有输入由调用方显式传入。 */
(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module && module.exports) { module.exports = api; }
    if (root) { root.ExamCore = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    var DAY = 86400000;
    var SRS_GAPS_MS = [DAY, 2 * DAY, 4 * DAY, 7 * DAY, 15 * DAY];
    var TYPES = ['choice', 'fill', 'judge', 'essay'];
    var LVS = [1, 2, 3];
    var TYPE_LABELS = {choice: '选择题', fill: '填空题', judge: '判断题', essay: '大题'};
    /* 分值口径严格取自 exams.json 的 std 卷：选择2 / 填空1 / 判断1 / 大题10，
       故 20选+10填+10判+4大题 = 100 分，与标准卷题量、分值完全一致。 */
    var POINT_DEFAULTS = {choice: 2, fill: 1, judge: 1, essay: 10};
    var REMEDIAL_COUNTS = {choice: {1: 8, 2: 8, 3: 4}, fill: {1: 2, 2: 2, 3: 1}, judge: {1: 1, 2: 1, 3: 1}};
    function customSpec(spec) {
        if (!spec || typeof spec !== 'object' || !spec.points || !spec.counts) { return null; }
        var points = spec.points, counts = spec.counts, total = 0, n = 0;
        TYPES.forEach(function (type) {
            var p = Number(points[type]);
            if (!isFinite(p) || p <= 0) { return; }
            var cs = counts[type] || {};
            var hasLv = LVS.some(function (lv) { return Number(cs[lv]) > 0; });
            if (!hasLv) { throw new Error('自定义卷型：' + TYPE_LABELS[type] + ' 未设置题量档位'); }
            LVS.forEach(function (lv) {
                var cnt = Number(cs[lv] || 0);
                if (!isFinite(cnt) || cnt < 0) { throw new Error('自定义卷型：' + TYPE_LABELS[type] + ' 题量非法'); }
                total += cnt * p; n += cnt;
            });
        });
        if (n <= 0 || total <= 0) { throw new Error('请至少选择一种题型'); }
        return Object.assign({}, spec, {count: n, total: total, minutes: Number(spec.minutes) > 0 ? Number(spec.minutes) : Math.max(10, Math.round(total * 0.9))});
    }

    function lvOfTier(tier) {
        tier = Number(tier);
        return tier <= 1 ? 1 : (tier <= 3 ? 2 : 3);
    }
    function universalTags(subj) {
        return subj === 'circuit' ? ['circuit'] : (subj === 'code' ? ['all'] : []);
    }
    function tagsOfLessons(courseSubj, lessons) {
        var out = [], seen = {};
        (lessons || []).forEach(function (lesson) {
            ((lesson && lesson.tags) || []).forEach(function (tag) {
                if (!seen[tag]) { seen[tag] = true; out.push(tag); }
            });
        });
        return out;
    }
    function normFill(s) {
        s = String(s == null ? '' : s);
        var out = '';
        for (var i = 0; i < s.length; i++) {
            var code = s.charCodeAt(i);
            out += (code >= 0xFF01 && code <= 0xFF5E) ? String.fromCharCode(code - 0xFEE0) :
                   (code === 0x3000 ? ' ' : s.charAt(i));
        }
        var sup = {'⁰':'0','¹':'1','²':'2','³':'3','⁴':'4','⁵':'5','⁶':'6','⁷':'7','⁸':'8','⁹':'9'};
        out = out.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, function (m) {
            var n = '';
            for (var j = 0; j < m.length; j++) { n += sup[m.charAt(j)]; }
            return '^' + n;
        });
        out = out.replace(/\s+/g, '').toLowerCase();
        out = out.replace(/^(?:"|'|“|‘)+|(?:"|'|”|’)+$/g, '');
        return out;
    }
    function numericValue(s) {
        if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(s)) { return Number(s); }
        var m = s.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\/([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/);
        if (m && Number(m[2]) !== 0) { return Number(m[1]) / Number(m[2]); }
        return null;
    }
    function fillOk(given, ans) {
        if (given == null || ans == null) { return false; }
        var g = normFill(given), a = normFill(ans);
        if (g === a) { return true; }
        var gh = /^[+-]?0x[0-9a-f]+$/.test(g), ah = /^[+-]?0x[0-9a-f]+$/.test(a);
        if (gh || ah) {
            if (!gh || !ah) { return false; }
            return parseInt(g, 16) === parseInt(a, 16);
        }
        var gn = numericValue(g), an = numericValue(a);
        return gn !== null && an !== null && isFinite(gn) && isFinite(an) && Math.abs(gn - an) <= 1e-9;
    }
    function normIsbn(s) { return String(s == null ? '' : s).replace(/[-\s]+/g, ''); }
    function isbn13Ok(s) {
        s = normIsbn(s);
        if (!/^\d{13}$/.test(s)) { return false; }
        var sum = 0;
        for (var i = 0; i < 12; i++) { sum += Number(s.charAt(i)) * (i % 2 ? 3 : 1); }
        return (10 - sum % 10) % 10 === Number(s.charAt(12));
    }
    function nextDue(stage, now) {
        stage = Math.max(0, Math.floor(Number(stage) || 0));
        return Number(now) + SRS_GAPS_MS[Math.min(stage, SRS_GAPS_MS.length - 1)];
    }
    function reviewAgain(now) { return Number(now) + 10 * 60000; }
    function parseEssayAI(text, maxPts) {
        try {
            var s = String(text == null ? '' : text), start = s.indexOf('{');
            if (start < 0) { return null; }
            var end = s.indexOf('}', start + 1);
            if (end < 0) { return null; }
            var d = JSON.parse(s.slice(start, end + 1));
            if (!d || !isFinite(Number(d.score))) { return null; }
            maxPts = Math.max(0, Number(maxPts) || 0);
            var score = Math.round(Number(d.score));
            score = Math.max(0, Math.min(maxPts, score));
            return {score: score, comment: String(d.comment == null ? '' : d.comment).slice(0, 120)};
        } catch (e) { return null; }
    }
    function fmtClock(sec) {
        sec = Math.max(0, Math.floor(Number(sec) || 0));
        var m = Math.floor(sec / 60), s = sec % 60;
        return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
    }
    function uidOf(subj, type, q) {
        var s = String(q == null ? '' : q), hash = 5381;
        for (var i = 0; i < s.length; i++) { hash = ((hash << 5) + hash + s.charCodeAt(i)) | 0; }
        return subj + ':' + type + ':' + (hash >>> 0).toString(36);
    }
    function emptyByType() {
        var out = {};
        TYPES.forEach(function (type) { out[type] = {1: [], 2: [], 3: []}; });
        return out;
    }
    function copyItem(item) {
        var out = {};
        Object.keys(item).forEach(function (k) { out[k] = item[k]; });
        if (item.opts) { out.opts = item.opts.slice(); }
        if (item.keys) { out.keys = item.keys.slice(); }
        return out;
    }
    function shuffled(a) {
        a = a.slice();
        for (var i = a.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
    }
    function lessonObjects(env, lessons) {
        var course = env.course || {}, byId = {};
        (course.lessons || []).forEach(function (l) { byId[l.id] = l; });
        return (lessons || []).map(function (x) { return typeof x === 'string' ? byId[x] : x; }).filter(Boolean);
    }
    function candidates(env) {
        env = env || {};
        var subj = env.subj, pool = (env.pool || {})[subj] || {}, examData = env.examData || {};
        var subjectData = (examData.subjects || {})[subj] || {};
        var lessons = lessonObjects(env, env.lessons || []);
        var allowedTags = null;
        if (Array.isArray(env.tags) && env.tags.length) {
            /* 薄弱点定向卷：tags 优先于章节推导出的标签 */
            allowedTags = new Set(env.tags);
        } else if ((env.lessons || []).length) {
            var tags = tagsOfLessons(subj, lessons).concat(universalTags(subj));
            allowedTags = new Set(tags);
        }
        function tagOk(tag) { return !allowedTags || allowedTags.has(tag); }
        var spec = env.spec && env.spec.points ? env.spec : null;
        var byType = emptyByType();
        function add(type, raw, lv) {
            if (!raw || !raw.q || !tagOk(raw.tag)) { return; }
            var item = {
                type: type, subj: subj, q: String(raw.q), a: raw.a,
                exp: raw.exp || '', src: raw.src || '', tag: raw.tag || '', topic: raw.topic || '', lv: Number(lv),
                pts: spec && spec.points ? spec.points[type] : 0,
                uid: uidOf(subj, type, raw.q)
            };
            if (raw.opts) { item.opts = raw.opts.slice(); }
            if (raw.keys) { item.keys = raw.keys.slice(); }
            if (raw.kind) { item.kind = raw.kind; }
            if (raw.img) { item.img = raw.img; }
            if (item.lv === 1 || item.lv === 2 || item.lv === 3) { byType[type][item.lv].push(item); }
        }
        var fillAll = [];
        Object.keys(pool).forEach(function (tier) {
            (pool[tier] || []).forEach(function (it) {
                if (!it || it.length < 3) { return; }
                var parts = typeof it[3] === 'string' ? it[3].split('|').map(function(s){return String(s).replace(/｜｜/g,'||');}) : [];
                var threeDistractors = parts.length === 3 && parts.every(function (x) { return x !== ''; });
                /* 编程题库另有 22 道“四候选”题：候选串已含正确答案，不能再前置一次。 */
                var fourCandidates = subj === 'code' && parts.length === 4 && parts.indexOf(it[1]) >= 0;
                var hasDistractors = threeDistractors || fourCandidates;
                var lv = lvOfTier(tier), meta = it[4] || {};
                var base = {q: it[0], a: it[1], tag: it[2], topic: meta.topic || '', exp: meta.exp || '', src: meta.src || '', img: meta.img || ''};
                if (hasDistractors) {
                    add('choice', Object.assign({}, base, {opts: fourCandidates ? parts : [it[1]].concat(parts)}), lv);
                }
                if (subj === 'code') {
                    /* 批次九起 code 全库均带 3 个人工干扰项，无 plain 条目；
                       填空题与选择题共用题干与答案，仅呈现形式不同，故所有条目均可作填空。 */
                    add('fill', base, lv);
                } else if (threeDistractors) {
                    var raw = Object.assign({}, base);
                    fillAll.push({raw: raw, lv: lv});
                    if (String(it[1]).trim().length <= 14) { add('fill', raw, lv); }
                }
            });
        });
        if (subj !== 'code' && !byType.fill[1].length && !byType.fill[2].length && !byType.fill[3].length) {
            fillAll.forEach(function (x) { add('fill', x.raw, x.lv); });
        }
        (subjectData.choiceExtra || []).forEach(function (x) {
            add('choice', {q: x.q, a: x.a, opts: [x.a].concat(x.o || []), exp: x.exp, tag: x.tag}, x.lv);
        });
        (subjectData.judge || []).forEach(function (x) {
            add('judge', {q: x.q, a: x.a === true, exp: x.exp, tag: x.tag}, x.lv);
        });
        (subjectData.essay || []).forEach(function (x) {
            add('essay', {q: x.q, a: x.a, keys: x.keys || [], kind: x.kind, exp: x.exp || '', tag: x.tag}, x.lv);
        });
        return {allowedTags: allowedTags, byType: byType};
    }
    function buildPaper(env, cfg) {
        env = env || {}; cfg = cfg || {};
        var subj = cfg.subj || env.subj, examData = env.examData || {};
        var tagMode = Array.isArray(cfg.tags) && cfg.tags.length > 0;
        var spec;
        if (cfg.spec && typeof cfg.spec === 'object') {
            spec = customSpec(cfg.spec);
        } else if (cfg.spec) {
            spec = (examData.specs || {})[cfg.spec];
        } else if (tagMode) {
            spec = Object.assign({name: '薄弱点补练 · ' + cfg.tags.join('/'), minutes: 40,
                points: POINT_DEFAULTS, counts: REMEDIAL_COUNTS});
        }
        if (!spec) { throw new Error('未知试卷规格：' + cfg.spec); }
        var scopedEnv = Object.assign({}, env, {subj: subj, lessons: cfg.lessons || [], tags: cfg.tags || [], spec: spec});
        var scoped = candidates(scopedEnv), unrestricted = null;
        var usedQ = {}, shortfall = [], items = [];
        TYPES.forEach(function (type) {
            var counts = (spec.counts || {})[type] || {};
            LVS.forEach(function (lv) {
                var need = Number(counts[lv] || 0);
                if (!need) { return; }
                function available(cand, targetLv) {
                    var buckets = cand.byType[type] || {};
                    var source = targetLv ? [buckets[targetLv] || []] : LVS.map(function (n) { return buckets[n] || []; });
                    var merged = [];
                    source.forEach(function (arr) {
                        arr.forEach(function (item) { if (!usedQ[item.q]) { merged.push(item); } });
                    });
                    return merged;
                }
                var picked = shuffled(available(scoped, lv)).slice(0, need);
                if (picked.length < need) {
                    shortfall.push({type: type, lv: lv, need: need, got: picked.length});
                    var borrowed = shuffled(available(scoped, null).filter(function (x) {
                        return !picked.some(function (p) { return p.q === x.q; });
                    }));
                    picked = picked.concat(borrowed.slice(0, need - picked.length));
                }
                if (!tagMode && picked.length < need) {
                    if (!unrestricted) {
                        unrestricted = candidates(Object.assign({}, env, {subj: subj, lessons: [], tags: [], spec: spec}));
                    }
                    var extra = shuffled(available(unrestricted, null).filter(function (x) {
                        return !picked.some(function (p) { return p.q === x.q; });
                    }));
                    picked = picked.concat(extra.slice(0, need - picked.length));
                }
                if (picked.length < need) {
                    if (tagMode) {
                        shortfall.push({type: type, lv: lv, need: need, got: picked.length, tagOnly: true});
                    } else {
                        throw new Error('题量不足：' + type + ' lv' + lv + ' 需' + need + ' 仅' + picked.length);
                    }
                }
                picked.forEach(function (item) {
                    if (usedQ[item.q]) { throw new Error('题面重复：' + item.q); }
                    usedQ[item.q] = true;
                    var out = copyItem(item);
                    out.pts = spec.points[type];
                    items.push(out);
                });
            });
        });
        items.forEach(function (item, i) {
            item.idx = i + 1;
            if (item.type === 'choice' && item.opts) { item.opts = shuffled(item.opts); }
        });
        var course = env.course || {}, subjectData = (examData.subjects || {})[subj] || {};
        var subjectName = subjectData.name || course.name || subj;
        var total = items.reduce(function (sum, item) { return sum + Number(item.pts || 0); }, 0);
        var now = Date.now();
        return {
            id: 'ex' + now, subj: subj,
            spec: (cfg.spec && typeof cfg.spec === 'object') ? (spec.name || '自定义卷') : cfg.spec,
            title: subjectName + ' · ' + spec.name, total: total, minutes: spec.minutes,
            items: items, shortfall: shortfall, createdAt: now,
            specMeta: {name: spec.name, minutes: spec.minutes, points: spec.points, counts: spec.counts, tags: cfg.tags || []}
        };
    }
    function blankBuckets() {
        var byType = {}, byLv = {};
        TYPES.forEach(function (t) { byType[t] = {got: 0, max: 0}; });
        LVS.forEach(function (lv) { byLv[lv] = {got: 0, max: 0}; });
        return {byType: byType, byLv: byLv};
    }
    function valueAt(container, item) {
        if (!container) { return undefined; }
        if (Array.isArray(container)) { return container[item.idx - 1]; }
        return container[item.idx];
    }
    function addScore(bucket, got, max) { bucket.got += got; bucket.max += max; }
    function gradeObjective(paper, answers, essayScores) {
        var buckets = blankBuckets(), byType = buckets.byType, byLv = buckets.byLv, byTag = {}, results = [];
        var objectiveScore = 0;
        (paper.items || []).forEach(function (item) {
            var ans = valueAt(answers, item), ok = null, got = 0, pts = Number(item.pts || 0);
            if (item.type === 'choice') { ok = String(ans) === String(item.a); got = ok ? pts : 0; }
            else if (item.type === 'fill') { ok = fillOk(ans, item.a); got = ok ? pts : 0; }
            else if (item.type === 'judge') { ok = ans === item.a; got = ok ? pts : 0; }
            else if (item.type === 'essay') {
                var score = Number(valueAt(essayScores, item));
                got = isFinite(score) ? Math.max(0, Math.min(pts, score)) : 0;
            }
            addScore(byType[item.type], got, pts);
            addScore(byLv[item.lv] || (byLv[item.lv] = {got: 0, max: 0}), got, pts);
            /* 批次十一：编程题按章节聚合，无 topic 的旧题回落到 tag，绝不产生空键 */
            var tag = item.topic || item.tag || '';
            if (tag) {
                if (!byTag[tag]) { byTag[tag] = {got: 0, max: 0}; }
                addScore(byTag[tag], got, pts);
            }
            if (item.type !== 'essay') { objectiveScore += got; }
            results.push({idx: item.idx, ok: ok});
        });
        return {byType: byType, byLv: byLv, byTag: byTag, results: results, objectiveScore: objectiveScore};
    }
    function summarize(paper, answers, essayScores) {
        var graded = gradeObjective(paper, answers, essayScores);
        var score = 0;
        TYPES.forEach(function (type) { score += graded.byType[type].got; });
        var total = (paper.items || []).reduce(function (sum, item) { return sum + Number(item.pts || 0); }, 0);
        var pct = total > 0 ? Math.round(score / total * 100) : 0;
        var grade = pct >= 90 ? '优秀' : (pct >= 80 ? '良好' : (pct >= 60 ? '及格' : '需努力'));
        var wrongIdx = [];
        (paper.items || []).forEach(function (item) {
            if (item.type === 'essay') {
                var got = Number(valueAt(essayScores, item));
                got = isFinite(got) ? got : 0;
                if (got < Number(item.pts || 0) * 0.6) { wrongIdx.push(item.idx); }
            } else {
                var result = graded.results[item.idx - 1];
                if (result && result.ok === false) { wrongIdx.push(item.idx); }
            }
        });
        return {
            score: score, total: total, pct: pct, grade: grade,
            byType: graded.byType, byLv: graded.byLv, byTag: graded.byTag,
            objectiveScore: graded.objectiveScore, wrongIdx: wrongIdx
        };
    }

    return {
        SRS_GAPS_MS: SRS_GAPS_MS,
        lvOfTier: lvOfTier, universalTags: universalTags, tagsOfLessons: tagsOfLessons,
        normFill: normFill, fillOk: fillOk, normIsbn: normIsbn, isbn13Ok: isbn13Ok,
        nextDue: nextDue, reviewAgain: reviewAgain, parseEssayAI: parseEssayAI,
        fmtClock: fmtClock, uidOf: uidOf, candidates: candidates, buildPaper: buildPaper,
        customSpec: customSpec, POINT_DEFAULTS: POINT_DEFAULTS, REMEDIAL_COUNTS: REMEDIAL_COUNTS,
        gradeObjective: gradeObjective, summarize: summarize
    };
});
