/* ===== 知识问答 · 账号系统 UI（注册/登录/找回/云同步面板） ===== */
(function () {
    'use strict';
    if (!window.AccountCore) { return; }
    var AC = window.AccountCore;
    var ACCT_API = window.ACCT_API_BASE || '/quiz/api';
    var CK = 'bt_qa_acct';
    var pendingRecovery = null;
    var $ = function (id) { return document.getElementById(id); };
    function toast(msg) { if (window.QAUI && window.QAUI.toast) { window.QAUI.toast(msg); } else { try { console.log(msg); } catch (e) {} } }
    function load() {
        try { var v = JSON.parse(S.getItem(CK) || 'null'); return (v && typeof v === 'object') ? v : null; }
        catch (e) { return null; }
    }
    function save(obj) { try { S.setItem(CK, JSON.stringify(obj)); } catch (e) {} }
    function clear() {
        try { S.removeItem(CK); } catch (e) {}
        var b = $('acctBtn'); if (b) { b.classList.remove('on'); b.title = '账号'; }
    }
    function isLoggedIn() { var v = load(); return !!(v && v.u && v.token); }
    function updateAcctBtn() {
        var b = $('acctBtn'); if (!b) { return; }
        var v = load();
        if (v && v.u && v.token) { if (b.className.indexOf('on') < 0) { b.className += ' on'; } b.title = '账号：' + v.u; }
        else { b.classList.remove('on'); b.title = '账号'; }
    }
    function api(method, path, body, opts) {
        opts = opts || {};
        var token = null; var v = load(); if (v) { token = v.token; }
        var headers = { 'content-type': 'application/json' };
        if (token) { headers.Authorization = 'Bearer ' + token; }
        var controller = new AbortController();
        var timer = setTimeout(function () { try { controller.abort(); } catch (e) {} }, opts.timeout || 10000);
        var init = { method: method, headers: headers, signal: controller.signal };
        if (body !== undefined) { init.body = JSON.stringify(body); }
        return fetch(ACCT_API + path, init).then(function (res) {
            clearTimeout(timer);
            var ct = res.headers.get('content-type') || '';
            if (ct.indexOf('json') < 0) { return { ok: false, err: 'NO_API' }; }
            return res.json().then(function (j) {
                if (res.status === 401 && j && j.err === 'UNAUTH') { clear(); if (viewRoot) { render(); } }
                return j;
            }).catch(function () { return { ok: false, err: 'NO_API' }; });
        }).catch(function () { clearTimeout(timer); return { ok: false, err: 'NET' }; });
    }
    function register(u, p) {
        return api('POST', '/reg', { u: u, p: p }).then(function (res) {
            if (res && res.ok) { save({ u: res.u, token: res.token, rev: null }); updateAcctBtn(); }
            return res;
        });
    }
    function login(u, p) {
        return api('POST', '/login', { u: u, p: p }).then(function (res) {
            if (res && res.ok) { save({ u: res.u, token: res.token, rev: null }); updateAcctBtn(); }
            return res;
        });
    }
    function logout() {
        return api('POST', '/logout').then(function () { clear(); updateAcctBtn(); return { ok: true }; })
            .catch(function () { clear(); updateAcctBtn(); return { ok: true }; });
    }
    function me() {
        return api('GET', '/me').then(function (res) { if (res && res.err === 'UNAUTH') { clear(); } return res; });
    }
    function recover(u, code, p) {
        return api('POST', '/recover', { u: u, code: code, p: p }).then(function (res) {
            if (res && res.ok) { save({ u: res.u, token: res.token, rev: null }); updateAcctBtn(); }
            return res;
        });
    }
    function syncInfo() {
        return api('GET', '/sync').then(function (res) {
            if (res && res.ok) { return { ok: true, exists: true, rev: res.rev, updatedAt: res.updatedAt }; }
            if (res && res.err === 'NO_DATA') { return { ok: true, exists: false, rev: 0, updatedAt: 0 }; }
            return { ok: false, err: res && res.err };
        });
    }
    function push(baseRev, force) {
        var snap = (window.QAUI && window.QAUI.snapshot) ? window.QAUI.snapshot() : { app: 'ming-quiz', v: 1, values: {} };
        return api('PUT', '/sync', { baseRev: baseRev, force: !!force, data: snap }).then(function (res) {
            if (res && res.ok) { var v = load(); if (v) { v.rev = res.rev; save(v); } }
            return res;
        });
    }
    function pull(apply) {
        if (apply === undefined) { apply = true; }
        return api('GET', '/sync').then(function (res) {
            if (!res || !res.ok) { return { ok: false, err: res && res.err }; }
            if (!res.data || typeof res.data !== 'object' || !res.data.values || typeof res.data.values !== 'object') {
                return { ok: false, err: 'BAD_REQ' };
            }
            var written = (window.QAUI && window.QAUI.writeValues) ? window.QAUI.writeValues(res.data.values) : { n: 0, bad: 0 };
            var v = load(); if (v) { v.rev = res.rev; save(v); }
            if (apply) { setTimeout(function () { try { location.reload(); } catch (e) {} }, 100); }
            return { ok: true, n: written.n, rev: res.rev, updatedAt: res.updatedAt };
        });
    }

    var viewRoot = null;
    function render(view) {
        var logged = isLoggedIn();
        if (!view) { view = logged ? 'panel' : 'home'; }
        var acct = $('acct'); if (!acct) { return; }
        clearNode(acct);
        viewRoot = h('div', 'ac-wrap ac-' + view);
        acct.appendChild(viewRoot);
        var title = h('div', 'ac-title');
        function field(id, placeholder, type) {
            var input = h('input'); input.id = id; input.placeholder = placeholder || '';
            if (type) { input.type = type; } return input;
        }
        function button(label, cls, fn) {
            var b = h('button', 'ac-btn ' + (cls || '')); b.textContent = label; b.type = 'button'; b.onclick = fn; return b;
        }
        function go(next) { return function () { render(next); }; }
        function backHome() { render(isLoggedIn() ? 'panel' : 'home'); }

        if (view === 'home') {
            title.textContent = '👤 账号与同步'; viewRoot.appendChild(title);
            viewRoot.appendChild(h('div', 'ac-info', '登录后可在多台设备同步学习进度、考试记录、错题与卡片。账号只保存用户名与密码哈希，不收集邮箱、手机号。'));
            viewRoot.appendChild(button('登录', 'ac-go-login', go('login')));
            viewRoot.appendChild(button('注册新账号', 'gold ac-go-reg', go('reg')));
            viewRoot.appendChild(button('忘记密码 / 用找回码重置', 'ghost ac-go-recover', go('recover')));
            viewRoot.appendChild(button('◀ 返回书架', 'ghost ac-back', close));
        } else if (view === 'login') {
            title.textContent = '登录'; viewRoot.appendChild(title);
            viewRoot.appendChild(field('acU', '用户名', 'text')).setAttribute('autocomplete', 'username');
            viewRoot.appendChild(field('acP', '密码', 'password')).setAttribute('autocomplete', 'current-password');
            viewRoot.appendChild(button('登录', 'ac-do-login', function () {
                var u = ($('acU') || {}).value, p = ($('acP') || {}).value;
                login(u, p).then(function (res) { if (res.ok) { toast('✅ 已登录 ' + res.u); render(); } else { toast(AC.errText(res.err)); } });
            }));
            viewRoot.appendChild(button('返回', 'ghost ac-go-home', go('home')));
        } else if (view === 'reg') {
            title.textContent = '注册新账号'; viewRoot.appendChild(title);
            viewRoot.appendChild(field('acU', '用户名', 'text'));
            viewRoot.appendChild(field('acP', '密码', 'password'));
            viewRoot.appendChild(field('acP2', '确认密码', 'password'));
            viewRoot.appendChild(button('注册', 'gold ac-do-reg', function () {
                var u = ($('acU') || {}).value, p = ($('acP') || {}).value, p2 = ($('acP2') || {}).value;
                if (!AC.validUser(u)) { toast(AC.errText('BAD_USER')); return; }
                if (!AC.validPwd(p)) { toast(AC.errText('BAD_PWD')); return; }
                if (p !== p2) { toast('两次输入的密码不一致'); return; }
                register(u, p).then(function (res) { if (res.ok) { pendingRecovery = res.recoveryCode; render('recovery'); } else { toast(AC.errText(res.err)); } });
            }));
            viewRoot.appendChild(button('返回', 'ghost ac-go-home', go('home')));
        } else if (view === 'recovery') {
            title.textContent = '🔑 请保存找回码'; viewRoot.appendChild(title);
            viewRoot.appendChild(h('div', 'ac-rcode', AC.fmtRecovery(pendingRecovery || ''))).id = 'acRCode';
            viewRoot.appendChild(h('div', 'ac-info', '找回码只显示这一次。忘记密码时凭它重置，请立即抄下或截图保存。'));
            viewRoot.appendChild(button('📋 复制找回码', 'ac-copy', function () {
                var code = pendingRecovery || '';
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(code).then(function () { toast('已复制'); }).catch(function () { toast('复制失败，请手动抄写'); });
                } else { toast('复制失败，请手动抄写'); }
            }));
            viewRoot.appendChild(button('✅ 我已保存，上传本机数据', 'gold ac-after-reg', function () {
                push(0, true).then(function (res) { if (res.ok) { toast('☁ 已上传本机数据'); } render(); });
            }));
            viewRoot.appendChild(button('稍后再说', 'ghost ac-after-reg2', function () { render(); }));
        } else if (view === 'recover') {
            title.textContent = '找回密码'; viewRoot.appendChild(title);
            viewRoot.appendChild(field('acU', '用户名', 'text'));
            viewRoot.appendChild(field('acCode', '找回码 XXXX-XXXX-XXXX', 'text'));
            viewRoot.appendChild(field('acP', '新密码', 'password'));
            viewRoot.appendChild(button('重置密码', 'gold ac-do-recover', function () {
                var u = ($('acU') || {}).value, code = AC.normRecovery(($('acCode') || {}).value), p = ($('acP') || {}).value;
                if (!AC.validPwd(p)) { toast(AC.errText('BAD_PWD')); return; }
                recover(u, code, p).then(function (res) { if (res.ok) { pendingRecovery = res.recoveryCode; render('recovery'); } else { toast(AC.errText(res.err)); } });
            }));
            viewRoot.appendChild(button('返回', 'ghost ac-go-home', go('home')));
        } else {
            var v = load();
            title.textContent = '账号与同步'; viewRoot.appendChild(title);
            viewRoot.appendChild(h('div', 'ac-user', '👤 ' + (v && v.u)));
            viewRoot.appendChild(h('div', 'ac-cloud', '云端：…')).id = 'acCloud';
            viewRoot.appendChild(button('🔄 刷新云端状态', 'ac-refresh', function () { fillCloud(); }));
            viewRoot.appendChild(button('⬆ 上传本机覆盖云端', 'ac-push', function () {
                if (!window.confirm('将用本机数据覆盖云端备份，继续？')) { return; }
                var cur = load(); push(cur && cur.rev ? cur.rev : 0, true).then(function (res) {
                    if (res.ok) { toast('☁ 已上传（第 ' + res.rev + ' 版）'); fillCloud(); } else { toast(AC.errText(res.err)); }
                });
            }));
            viewRoot.appendChild(button('⬇ 下载云端覆盖本机', 'ac-pull', function () {
                syncInfo().then(function (info) {
                    if (!info.ok) { toast(AC.errText(info.err)); return; }
                    if (!info.exists) { toast(AC.errText('NO_DATA')); return; }
                    if (!window.confirm('将用云端备份覆盖本机全部学习数据并刷新页面，继续？')) { return; }
                    pull(true);
                });
            }));
            viewRoot.appendChild(button('🚪 退出登录', 'ghost ac-logout', function () {
                logout().then(function () { toast('已退出登录'); render(); });
            }));
            viewRoot.appendChild(button('◀ 返回书架', 'ghost ac-back', close));
            viewRoot.appendChild(h('div', 'ac-hint', '同步内容 = 备份清单里的全部学习数据（成绩、薄弱题、学习进度、考试记录、错题、卡片等）；不包含 AI Key、本机音乐、登录凭据本身，也不包含进行中的考试快照。'));
            fillCloud();
        }
        updateAcctBtn();
        return viewRoot;
    }
    function fillCloud() {
        var el = $('acCloud'); if (!el) { return; }
        el.textContent = '云端：…';
        syncInfo().then(function (info) {
            var el2 = $('acCloud'); if (!el2) { return; }
            if (info.ok && info.exists) { el2.textContent = '云端：' + AC.fmtTime(info.updatedAt) + ' · 第 ' + info.rev + ' 版'; }
            else if (info.ok) { el2.textContent = '云端：尚无备份'; }
            else { el2.textContent = '云端：' + AC.errText(info.err); }
        });
    }
    function open() {
        ['shelf', 'stage', 'learn', 'exam'].forEach(function (id) { var e = $(id); if (e) { e.hidden = true; } });
        var acct = $('acct'); if (!acct) { return; }
        acct.hidden = false; render();
    }
    function close() {
        if (window.QAUI && window.QAUI.showView) { window.QAUI.showView('shelf'); }
        else {
            var acct = $('acct'); if (acct) { acct.hidden = true; }
            var shelf = $('shelf'); if (shelf) { shelf.hidden = false; }
        }
    }
    function state() {
        var v = load();
        return { u: v ? v.u : null, loggedIn: isLoggedIn(), rev: v ? v.rev : null, api: ACCT_API };
    }

    window.AccountUI = {
        open: open, close: close, state: state, isLoggedIn: isLoggedIn,
        register: register, login: login, logout: logout, me: me, recover: recover,
        syncInfo: syncInfo, push: push, pull: pull
    };
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', updateAcctBtn); } else { updateAcctBtn(); }
})();
