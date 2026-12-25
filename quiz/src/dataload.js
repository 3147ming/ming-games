/* ===== 知识问答 · 运行时数据加载（纯取数与缓存，不含业务逻辑） =====
   批次十二 B1：课程与考试数据从内联改为运行时 fetch，失败重试 1 次，
   供 exam-ui.js / learn-ui.js 在进入视图前等待 DataLoad.ready()。 */
(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module && module.exports) { module.exports = api; }
    if (root) { root.DataLoad = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    var W = typeof window !== 'undefined' ? window : globalThis;
    var pending = {};
    var readyPromise = null;
    function fetchOnce(url) {
        return fetch(url).then(function (r) {
            if (!r || !r.ok) { throw new Error('HTTP ' + (r && r.status)); }
            return r.json();
        });
    }
    function fetchWithRetry(url) {
        return fetchOnce(url).catch(function () {
            return new Promise(function (resolve, reject) {
                setTimeout(function () { fetchOnce(url).then(resolve, reject); }, 800);
            });
        }).catch(function () {
            throw new Error('数据加载失败，请检查网络后重试');
        });
    }
    function ensure(kind, key) {
        var url, bucket;
        if (kind === 'exams') { url = './data/exams.json'; bucket = 'exams'; }
        else if (kind === 'course') {
            if (['de', 'code', 'circuit'].indexOf(key) < 0) { return Promise.reject(new Error('未知课程科目：' + key)); }
            url = './data/course_' + key + '.json'; bucket = 'course:' + key;
        } else { return Promise.reject(new Error('未知数据类型：' + kind)); }
        if (pending[bucket]) { return pending[bucket]; }
        pending[bucket] = fetchWithRetry(url).then(function (d) {
            if (kind === 'exams') { W.EXAM_DATA = d; }
            else {
                if (!W.COURSE_DATA || typeof W.COURSE_DATA !== 'object') { W.COURSE_DATA = {}; }
                W.COURSE_DATA[key] = d;
            }
            return d;
        }).catch(function (e) { delete pending[bucket]; throw e; });
        return pending[bucket];
    }
    function loaded(kind, key) {
        if (kind === 'exams') { return !!(W.EXAM_DATA && W.EXAM_DATA.specs && W.EXAM_DATA.subjects); }
        if (kind === 'course') { return !!(W.COURSE_DATA && W.COURSE_DATA[key] && W.COURSE_DATA[key].lessons); }
        return false;
    }
    function ready() {
        if (readyLoaded()) { return Promise.resolve(); }
        if (!readyPromise) {
            readyPromise = Promise.all([
                ensure('exams'), ensure('course', 'de'), ensure('course', 'code'), ensure('course', 'circuit')
            ]).then(function () { readyPromise = null; }, function (e) { readyPromise = null; throw e; });
        }
        return readyPromise;
    }
    function readyLoaded() {
        return loaded('exams') && loaded('course', 'de') && loaded('course', 'code') && loaded('course', 'circuit');
    }
    /* 首屏尽早发出 4 个 JSON 请求（不阻塞书架渲染）；并发只走一份 Promise。 */
    if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
        ready().catch(function () { /* 由进入视图时的加载态/错误提示接管 */ });
    }
    return {ensure: ensure, loaded: loaded, ready: ready, readyLoaded: readyLoaded};
});
