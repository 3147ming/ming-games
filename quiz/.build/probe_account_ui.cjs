/* 账号 UI 真实冒烟（CDP + 本地 mock API）：注册/登录/同步/找回/视图互斥。 */
const path = require('path');
const { Session, sleep } = require('./cdp.cjs');
const { start } = require('./mock_api.cjs');
const PORT = 8541, CDP = 9441;
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e ? ' :: ' + e : '')); }

(async () => {
  const { server } = await start(PORT);
  const s = new Session({ width: 414, height: 896, port: CDP });
  try {
    await s.open('http://127.0.0.1:' + PORT + '/quiz/');
    await s.eval('localStorage.clear();1');
    await s.eval("localStorage.setItem('bt_qa_quickjump','true');localStorage.setItem('bt_qa_onboard','done');1");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 15000);

    ck('AccountCore 已装配', await s.eval("typeof AccountCore==='object'"));
    ck('AccountCore 纯函数正确', await s.eval("AccountCore.validUser('ab')===false && AccountCore.validUser('stu_1')===true && AccountCore.validPwd('12345')===false && AccountCore.validPwd('pass123456')===true"));
    ck('fmtRecovery / normRecovery 正确', await s.eval("AccountCore.fmtRecovery('k7qf2m9xpw4d')==='K7QF-2M9X-PW4D' && AccountCore.normRecovery('k7qf-2m9x pw4d')==='K7QF2M9XPW4D'"));
    ck('errText 中文 / fmtTime', await s.eval("AccountCore.errText('USER_TAKEN').indexOf('已')>=0 && AccountCore.fmtTime(0)!=='—' && AccountCore.fmtTime(null)==='—'"));
    ck('AccountUI 12 个 API 全为函数', await s.eval("['open','close','state','isLoggedIn','register','login','logout','me','recover','syncInfo','push','pull'].every(function(k){return typeof AccountUI[k]==='function';})"));

    ck('顶栏 #acctBtn 未登录态', await s.eval("(function(){var b=document.getElementById('acctBtn');return b && b.title==='账号' && !b.classList.contains('on') && b.textContent.indexOf('👤')>=0;})()"));
    await s.eval("document.getElementById('acctBtn').click();1");
    ck('点按钮进账号且四视图隐藏', await s.eval("document.getElementById('acct').hidden===false && document.getElementById('shelf').hidden===true && document.getElementById('stage').hidden===true && document.getElementById('learn').hidden===true && document.getElementById('exam').hidden===true"));
    ck('ac-home 与四个入口', await s.eval("!!document.querySelector('#acct .ac-wrap.ac-home') && !!document.querySelector('.ac-go-login') && !!document.querySelector('.ac-go-reg') && !!document.querySelector('.ac-go-recover') && !!document.querySelector('.ac-back')"));

    await s.eval("document.querySelector('.ac-go-reg').click();1");
    await s.waitFor("!!document.querySelector('#acct .ac-wrap.ac-reg')", 3000);
    ck('ac-reg 表单字段', await s.eval("!!document.getElementById('acU') && !!document.getElementById('acP') && !!document.getElementById('acP2')"));
    await s.eval("document.querySelector('.ac-go-home').click();1");
    await s.waitFor("!!document.querySelector('#acct .ac-wrap.ac-home')", 3000);
    await s.eval("document.querySelector('.ac-go-recover').click();1");
    await s.waitFor("!!document.querySelector('#acct .ac-wrap.ac-recover')", 3000);
    ck('ac-recover 有找回码输入', await s.eval("!!document.getElementById('acCode')"));
    await s.eval("document.querySelector('.ac-go-home').click();1");
    await s.waitFor("!!document.querySelector('#acct .ac-wrap.ac-home')", 3000);
    await s.eval("document.querySelector('.ac-go-login').click();1");
    await s.waitFor("!!document.querySelector('#acct .ac-wrap.ac-login')", 3000);
    ck('ac-login 表单字段', await s.eval("!!document.getElementById('acU') && !!document.getElementById('acP')"));

    await s.eval("document.querySelector('.ac-go-home').click();1");
    await s.eval("document.querySelector('.ac-go-reg').click();1");
    await s.eval("(function(){document.getElementById('acU').value='ab';document.getElementById('acP').value='pass123456';document.getElementById('acP2').value='pass123456';document.querySelector('.ac-do-reg').click();return 1;})()");
    await sleep(400);
    ck('注册本地校验拦非法用户名', await s.eval("AccountUI.isLoggedIn()===false && !!document.querySelector('#acct .ac-wrap.ac-reg')"));
    await s.eval("(function(){document.getElementById('acU').value='stu_ui';document.getElementById('acP2').value='pass123457';document.querySelector('.ac-do-reg').click();return 1;})()");
    await sleep(400);
    ck('两次密码不一致拦截', await s.eval("AccountUI.isLoggedIn()===false"));

    const reg = JSON.parse(await s.eval('AccountUI.register("stu_ui","pass123456").then(function(r){return JSON.stringify(r);})'));
    ck('API 级注册成功', reg && reg.ok === true && reg.u === 'stu_ui' && !!reg.recoveryCode, JSON.stringify(reg));
    const RC1 = reg && reg.recoveryCode;
    ck('注册后登录态 + state 无 token', await s.eval("AccountUI.isLoggedIn()===true && AccountUI.state().u==='stu_ui' && AccountUI.state().loggedIn===true && Object.keys(AccountUI.state()).indexOf('token')<0"));
    const tokLen = await s.eval("(function(){try{return JSON.parse(localStorage.getItem('bt_qa_acct')).token.length;}catch(e){return -1;}})()");
    ck('本地 token 长度 64', tokLen === 64, 'len=' + tokLen);

    await s.eval('AccountUI.open();1');
    ck('已登录渲染 ac-panel', await s.eval("!!document.querySelector('#acct .ac-wrap.ac-panel') && document.querySelector('.ac-user').textContent.indexOf('stu_ui')>=0 && !!document.querySelector('.ac-refresh') && !!document.querySelector('.ac-push') && !!document.querySelector('.ac-pull') && !!document.querySelector('.ac-logout')"));
    ck('#acctBtn 登录态徽标', await s.eval("(function(){var b=document.getElementById('acctBtn');return b.classList.contains('on') && b.title.indexOf('stu_ui')>=0;})()"));

    const info0 = JSON.parse(await s.eval('AccountUI.syncInfo().then(function(r){return JSON.stringify(r);})'));
    ck('syncInfo 初始无备份', info0 && info0.ok === true && info0.exists === false, JSON.stringify(info0));
    await s.eval("QAUI.safeSet('bt_qa_stats', JSON.stringify({n:3}));1");
    const push1 = JSON.parse(await s.eval('AccountUI.push(0, true).then(function(r){return JSON.stringify(r);})'));
    ck('push(0,true) → rev=1', push1 && push1.ok === true && push1.rev === 1, JSON.stringify(push1));
    const info1 = JSON.parse(await s.eval('AccountUI.syncInfo().then(function(r){return JSON.stringify(r);})'));
    ck('syncInfo 已有备份 rev=1', info1 && info1.exists === true && info1.rev === 1, JSON.stringify(info1));
    const push2 = JSON.parse(await s.eval('AccountUI.push(0, true).then(function(r){return JSON.stringify(r);})'));
    ck('再次 push → rev=2 且 state.rev=2', push2 && push2.rev === 2 && (await s.eval('AccountUI.state().rev===2')), JSON.stringify(push2));

    await s.eval("localStorage.setItem('bt_qa_stats', JSON.stringify({n:999}));1");
    const pullR = JSON.parse(await s.eval('AccountUI.pull(false).then(function(r){return JSON.stringify(r);})'));
    ck('pull(false) 用云端覆盖本机', pullR && pullR.ok === true && pullR.rev === 2 && pullR.n >= 1, JSON.stringify(pullR));
    ck('本机数据被云端覆盖', await s.eval("JSON.parse(localStorage.getItem('bt_qa_stats')).n===3 && JSON.parse(localStorage.getItem('bt_qa_acct')).rev===2"));

    const conflict = JSON.parse(await s.eval('AccountUI.push(0, false).then(function(r){return JSON.stringify(r);})'));
    ck('冲突返回 CONFLICT', conflict && conflict.ok === false && conflict.err === 'CONFLICT', JSON.stringify(conflict));

    ck('me() 返回用户名', await s.eval("AccountUI.me().then(function(r){return r.ok===true && r.u==='stu_ui';})"));
    await s.eval('AccountUI.logout().then(function(){return 1;})');
    ck('logout 清登录态', await s.eval("AccountUI.isLoggedIn()===false && localStorage.getItem('bt_qa_acct')===null && !document.getElementById('acctBtn').classList.contains('on')"));
    const badLogin = JSON.parse(await s.eval('AccountUI.login("stu_ui","wrongpass").then(function(r){return JSON.stringify(r);})'));
    ck('错误密码 BAD_CRED', badLogin && badLogin.err === 'BAD_CRED', JSON.stringify(badLogin));
    const goodLogin = JSON.parse(await s.eval('AccountUI.login("stu_ui","pass123456").then(function(r){return JSON.stringify(r);})'));
    ck('正确密码登录成功', goodLogin && goodLogin.ok === true && goodLogin.u === 'stu_ui', JSON.stringify(goodLogin));

    const rec = JSON.parse(await s.eval('AccountUI.recover("stu_ui",' + JSON.stringify(RC1) + ',"newpass123").then(function(r){return JSON.stringify(r);})'));
    ck('找回码重置成功且换新码', rec && rec.ok === true && rec.recoveryCode !== RC1, JSON.stringify({ newRC: rec && rec.recoveryCode }));
    await s.eval('AccountUI.logout().then(function(){return 1;})');
    const relogin = JSON.parse(await s.eval('AccountUI.login("stu_ui","newpass123").then(function(r){return JSON.stringify(r);})'));
    ck('新密码可登录', relogin && relogin.ok === true, JSON.stringify(relogin));

    await s.eval('ExamUI.goto("home");1');
    await s.eval('AccountUI.open();1');
    ck('考试与账号互斥（1）', await s.eval("document.getElementById('exam').hidden===true && document.getElementById('acct').hidden===false"));
    await s.eval('QAUI.showView("shelf");1');
    ck('showView shelf 隐藏账号', await s.eval("document.getElementById('acct').hidden===true && document.getElementById('shelf').hidden===false"));
    await s.eval('LearnUI.openLesson("d01");1');
    ck('学习与账号互斥', await s.eval("document.getElementById('learn').hidden===false && document.getElementById('acct').hidden===true"));
    await s.eval('AccountUI.open();1');
    ck('账号与学习互斥', await s.eval("document.getElementById('learn').hidden===true && document.getElementById('acct').hidden===false"));
    await s.eval('AccountUI.close();1');
    ck('close 回书架', await s.eval("document.getElementById('acct').hidden===true && document.getElementById('shelf').hidden===false"));

    const errs = s.errors.filter(e => !/favicon|sw\.js|SW /i.test(e));
    ck('无 JS 异常', errs.length === 0, errs.slice(0, 3).join(' | '));

    console.log('\n=== 账号 UI 探针：' + pass.length + '/' + (pass.length + fail.length) + ' 项通过 ===');
    pass.forEach(x => console.log('  ✓ ' + x));
    fail.forEach(x => console.log('  ✗ ' + x));
    if (fail.length) process.exitCode = 1;
  } catch (e) {
    console.log('  ✗ 测量异常：' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 6).join('\n'));
    process.exitCode = 1;
  } finally {
    await s.close();
    server.close();
  }
})();
