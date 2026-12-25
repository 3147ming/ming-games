/* 批次十四探针（浏览器）：证明题 / 判断题在真实页面里可作答
   证明题是全新 UI 分支（textarea 写过程 → 看参考答案 → 自评），此前没有任何套件渲染过它。
   做法：进 dm 一局 → 答错当前题拿到「下一题 ›」→ 把下一题换成待测形态 → 点「下一题」走过去。
   （showQuestion 在 IIFE 内不可从外部直接调用，只能走真实交互）
   断言：
   ① 证明题渲染出 textarea.provinp、无选项按钮、无填空输入框，HUD 标「证明题」；
   ② 「看参考答案」展开出完整证明与关键步骤；
   ③ 「我写对了」走自评分支，反馈写「判为正确 …（自评）」并把证明摊开；
   ④ 判断题只有「对 / 错」两个按钮，选「对」能判对；
   ⑤ 无 JS 异常。 */
const { spawn } = require('child_process');
const path = require('path');
const { Session, sleep } = require('./cdp.cjs');

const PORT = 8873;
const APP = process.argv[2] || ('http://127.0.0.1:' + PORT + '/quiz/');
const USE_LOCAL = !process.argv[2];
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e ? ' :: ' + e : '')); }

const SOL = '① ∀xP(x)（前提）② P(c)（全称实例化）③ ∀x(P(x)→Q(x))（前提）④ P(c)→Q(c)（全称实例化）⑤ Q(c)（假言推理）⑥ ∀xQ(x)（全称推广）';

/* 答错当前题（选项 / 不会按钮都行），拿到「下一题 ›」；答错不会自动跳 */
const wrongAnswer = () => {
  var js = "(function(){var Q=qlist[qidx];var bs=[].slice.call(document.querySelectorAll('#stage .obtn'));" +
    "for(var i=0;i<bs.length;i++){var t=bs[i].textContent.replace(/^[A-D]\\s*/,'').trim();if(t!==String(Q.a)){bs[i].click();return 'opt';}}" +
    "var u=document.querySelector('#stage .unkbtn');if(u){u.click();return 'unk';}return 'none';})()";
  return js;
};

(async () => {
  const srv = USE_LOCAL ? spawn(process.execPath, [path.join(__dirname, 'serve.cjs'), String(PORT)], { stdio: 'ignore' }) : null;
  if (USE_LOCAL) await sleep(700);
  const s = new Session({ width: 414, height: 896 });
  try {
    await s.open(APP);
    await s.eval("localStorage.setItem('bt_qa_quickjump','true');1");
    await s.waitFor('!!document.querySelector(".book")', 15000);
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return caches.keys();}).then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));}).then(function(){return 1;})");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);
    await s.eval('window.confirm=function(){return true;};window.alert=function(){};1');

    /* 进离散数学 → 选择题板块 → 集合与计数档 → 开始出题 */
    await s.eval("(function(){var bs=document.querySelectorAll('.book');for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('离散数学')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector(".secbtn")', 8000);
    await s.eval("(function(){var bs=[].slice.call(document.querySelectorAll('.secbtn'));for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('选择题')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector(".diffbtn")', 8000);
    await s.eval("(function(){var ds=[].slice.call(document.querySelectorAll('.diffbtn'));var b=ds.filter(function(x){return x.textContent.indexOf('集合与计数')>=0;})[0]||ds[1];b.click();var go=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return /开始出题/.test(x.textContent)})[0];if(go)go.click();return 1;})()");
    await s.waitFor("!!document.querySelector('#stage .qbox, #stage .obtn, #stage .unkbtn')", 15000);

    /* ---------- ① 走到第 2 题，把它换成证明题 ---------- */
    await s.eval(wrongAnswer());
    await s.waitFor("!!document.querySelector('#fbzone .fb .fbnext')", 10000);
    await s.eval("qlist[qidx+1]={q:'【测】证明：∀x(P(x)→Q(x))，∀xP(x) 可推出 ∀xQ(x)。',a:'∀xQ(x) 成立',type:'proof',opts:null," +
      "sol:" + JSON.stringify(SOL) + ",steps:'US → US → MP → UG',exp:'全称实例化 + 假言推理 + 全称推广'};1");
    await s.eval("(function(){var b=document.querySelector('#fbzone .fb .fbnext');b.click();return 1;})()");
    await s.waitFor("!!document.querySelector('#stage textarea.provinp')", 10000);

    const p1 = JSON.parse(await s.eval("JSON.stringify((function(){return {" +
      "ta:!!document.querySelector('#stage textarea.provinp')," +
      "obtn:document.querySelectorAll('#stage .obtn').length," +
      "inp:document.querySelectorAll('#stage input[type=text]').length," +
      "btns:[].slice.call(document.querySelectorAll('#stage .provbtn')).map(function(b){return b.textContent;}).join('|')," +
      "chip:(document.querySelector('#stage .chip.sec')||{}).textContent||''};})())"));
    ck('证明题渲染出证明输入框', p1.ta === true, JSON.stringify(p1));
    ck('证明题没有选项按钮、没有填空输入框', p1.obtn === 0 && p1.inp === 0, JSON.stringify(p1));
    ck('证明题给「看参考答案」+「我写对了/没写对」按钮', /看参考答案/.test(p1.btns) && /我写对了/.test(p1.btns) && /没写对/.test(p1.btns), p1.btns);
    ck('HUD 标出「证明题」', /证明题/.test(p1.chip), p1.chip);

    /* ---------- ② 展开参考答案 ---------- */
    await s.eval("(function(){var bs=[].slice.call(document.querySelectorAll('#stage .provbtn'));for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('看参考答案')>=0){bs[i].click();return 1;}}return 0;})()");
    await sleep(250);
    const shown = await s.eval("(function(){var t=document.querySelector('#stage').textContent;return [(/完整证明/.test(t)?1:0),((t.indexOf('全称实例化')>=0)?1:0),(/关键步骤/.test(t)?1:0)].join('|');})()");
    ck('「看参考答案」展开出完整证明与关键步骤', shown === '1|1|1', shown);

    /* ---------- ③ 自评判分 ---------- */
    await s.eval("(function(){var t=document.querySelector('#stage textarea.provinp');if(t)t.value='① P(c) ② P(c)→Q(c) ③ Q(c) ④ ∀xQ(x)';var bs=[].slice.call(document.querySelectorAll('#stage .provbtn'));for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('我写对了')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor("!!document.querySelector('#fbzone .fb')", 8000);
    const fb = await s.eval("(function(){var e=document.querySelector('#fbzone .fb');return e?e.textContent.replace(/\\s+/g,' '):'';})()");
    ck('自评「我写对了」判为正确并注明（自评）', /判为正确/.test(fb) && /自评/.test(fb), fb.slice(0, 90));
    ck('自评后把完整证明摊开给用户看', /完整证明|全称实例化/.test(fb), fb.slice(0, 120));

    /* ---------- ④ 判断题只有两项 ---------- */
    /* 自评答对后会走自动跳（800ms），等它跳完再在新的一题上答错拿「下一题」 */
    await sleep(1200);
    if (!(await s.eval("!!document.querySelector('#fbzone .fb .fbnext')"))) {
      await s.eval(wrongAnswer());
      await s.waitFor("!!document.querySelector('#fbzone .fb .fbnext')", 10000);
    }
    await s.eval("qlist[qidx+1]={q:'【测】公式 ∀x(P(x)∧Q(x)) 与 ∀xP(x)∧∀xQ(x) 等值。',a:'对',type:'tf',opts:['对','错'],exp:'全称量词对合取可分配'};1");
    await s.eval("(function(){var b=document.querySelector('#fbzone .fb .fbnext');b.click();return 1;})()");
    await s.waitFor("document.querySelectorAll('#stage .obtn').length===2", 10000);
    const tf1 = JSON.parse(await s.eval("JSON.stringify((function(){return {" +
      "n:document.querySelectorAll('#stage .obtn').length," +
      "tx:[].slice.call(document.querySelectorAll('#stage .obtn')).map(function(b){return b.textContent.replace(/^[A-D]\\s*/,'').trim();}).join('/')," +
      "ta:!!document.querySelector('#stage textarea.provinp')," +
      "chip:(document.querySelector('#stage .chip.sec')||{}).textContent||''};})())"));
    ck('判断题只有两个按钮', tf1.n === 2, JSON.stringify(tf1));
    ck('两个按钮就是「对 / 错」，且不出证明框', tf1.tx === '对/错' && tf1.ta === false, tf1.tx);
    ck('HUD 标出「判断题」', /判断题/.test(tf1.chip), tf1.chip);

    await s.eval("(function(){var bs=[].slice.call(document.querySelectorAll('#stage .obtn'));for(var i=0;i<bs.length;i++){if(bs[i].textContent.replace(/^[A-D]\\s*/,'').trim()==='对'){bs[i].click();return 1;}}return 0;})()");
    await sleep(600);
    const fb2 = await s.eval("(function(){var e=document.querySelector('#fbzone .fb');return e?e.textContent.replace(/\\s+/g,' '):'';})()");
    ck('选「对」判为答对', /答对了|判为正确/.test(fb2), fb2.slice(0, 80));

    ck('运行期无 JS 异常', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
  } catch (e) {
    fail.push('运行异常 :: ' + (e && e.message));
  } finally {
    try { await s.close(); } catch (e) {}
    if (srv) srv.kill();
  }
  console.log('=== dm 证明题/判断题 UI 探针：' + pass.length + '/' + (pass.length + fail.length) + ' ===');
  pass.forEach(p => console.log('  ✓ ' + p));
  fail.forEach(f => console.log('  ✗ ' + f));
  process.exit(fail.length ? 1 : 0);
})();
