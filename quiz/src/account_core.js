/* ===== 知识问答 · 账号系统纯逻辑（UMD：浏览器挂 AccountCore，Node 可 require 单测） ===== */
(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module && module.exports) { module.exports = api; }
    if (root) { root.AccountCore = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    var ERR = {
        BAD_USER: '用户名需为 3-20 位字母、数字或下划线',
        BAD_PWD: '密码需为 6-64 位',
        USER_TAKEN: '该用户名已被注册',
        BAD_CRED: '用户名或密码错误',
        BAD_CODE: '找回码不正确',
        UNAUTH: '登录已过期，请重新登录',
        NO_DATA: '云端还没有备份',
        CONFLICT: '云端已被其他设备更新，请先选择覆盖方向',
        TOO_BIG: '数据超过 2MB 上限',
        NO_DB: '云同步暂未开通（服务端未配置数据库）',
        NO_API: '云同步暂未开通（接口不可达）',
        NET: '网络错误，请稍后重试',
        BAD_REQ: '请求无效',
        SERVER: '服务端开小差了，请稍后重试'
    };
    function validUser(u) { return /^[A-Za-z0-9_]{3,20}$/.test(String(u == null ? '' : u)); }
    function validPwd(p) { return typeof p === 'string' && p.length >= 6 && p.length <= 64; }
    function normRecovery(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
    function fmtRecovery(code) {
        var c = normRecovery(code);
        return c.length <= 4 ? c : (c.slice(0, 4) + '-' + c.slice(4, 8) + (c.length > 8 ? '-' + c.slice(8, 12) : ''));
    }
    function fmtTime(ts) {
        if (ts == null || ts === '') { return '—'; }
        var n = Number(ts);
        if (!isFinite(n)) { return '—'; }
        var d = new Date(n);
        function z(x) { return (x < 10 ? '0' : '') + x; }
        return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes());
    }
    function errText(code) { return ERR[code] || ('出错：' + code); }
    return { validUser: validUser, validPwd: validPwd, normRecovery: normRecovery, fmtRecovery: fmtRecovery, fmtTime: fmtTime, errText: errText };
});
