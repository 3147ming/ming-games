/* 批次十三探针：同一道题在「选择 / 填空 / 敲代码」三形态间切换（不重开整局）。
   用编程分类的选择题板块进局（题面自带代码块），验证：
   ① 工具栏出现「🔄 重新选择题型」
   ② 切成填空后选项消失、代码块保留、题干与答案不变、HUD 板块仍是选择题
   ③ 再切回选择后 4 个选项回来了，且答案选项在列
   ④ 没有 JS 异常 */
const { spawn } = require('child_process');
const path = require('path');
const { Session, sleep } = require('./cdp.cjs');

const PORT = 8865;
const APP = process.argv[2] || ('http://127.0.0.1:' + PORT + '/quiz/');
const USE_LOCAL = !process.argv[2];
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e ? ' :: ' + e : '')); }

(async () => {
  const srv = USE_LOCAL ? spawn(process.execPath, [path.join(__dirname, 'serve.cjs'), String(PORT)], { stdio: 'ignore' }) : null;
  if (USE_LOCAL) await sleep(700);
  const s = new Session({ width: 414, height: 896 });
  try {
    await s.open(APP);
    await s.eval("localStorage.setItem('bt_qa_quickjump','true');1");
    await s.waitFor('!!document.querySelector(".book")', 15000);
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return caches.keys();}).then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));}).then(function(){return 1;})");
    await s.eval("localStorage.setItem('bt_qa_profile_code', JSON.stringify({done:true,langs:['c'],level:0,rank:0}));1");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);
    await s.eval('window.confirm=function(){return true;};window.alert=function(){};1');

    await s.eval("(function(){var bs=document.querySelectorAll('.book');for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('编程')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector(".secbtn")', 8000);
    await s.eval("(function(){var bs=[].slice.call(document.querySelectorAll('.secbtn'));for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('选择题')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector(".diffbtn")', 8000);
    /* 选「入门」档，题目难度固定、可复现 */
    await s.eval("(function(){var ds=[].slice.call(document.querySelectorAll('.diffbtn'));var b=ds.filter(function(x){return x.textContent.indexOf('入门')>=0;})[0]||ds[1];b.click();var go=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return /开始出题/.test(x.textContent)})[0];if(go)go.click();return 1;})()");
    await s.waitFor("document.querySelectorAll('#stage .obtn').length>=2", 10000);

    const chip = () => s.eval("(function(){var cs=[].slice.call(document.querySelectorAll('#stage .chip'));for(var i=0;i<cs.length;i++){if(cs[i].textContent.indexOf('重新选择题型')>=0){cs[i].click();return 1;}}return 0;})()");
    const forms = () => s.eval("(function(){return [].slice.call(document.querySelectorAll('#curOverlay .secbtn .dn')).map(function(x){return x.textContent;}).join('|');})()");
    const pickForm = (kw) => s.eval("(function(){var bs=[].slice.call(document.querySelectorAll('#curOverlay .secbtn'));for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf(" + JSON.stringify(kw) + ")>=0){bs[i].click();return 1;}}return 0;})()");
    const snap = () => s.eval("JSON.stringify((function(){var q=qlist[qidx]||{};return {q:String(q.q||''),a:String(q.a==null?'':q.a),code:String(q.code||''),opts:(q.opts||[]).length,fillin:!!q.fillin,hand:!!q.hand,sec:(document.querySelector('.chip.sec')||{}).textContent||'',obtn:document.querySelectorAll('#stage .obtn').length,inp:!!document.querySelector('#stage input[type=text]'),pre:!!document.querySelector('#stage pre.codeblk')};})())");

    const base = JSON.parse(await snap());
    ck('编程选择题首题是四选项 + 代码块', base.obtn === 4 && base.pre === true, JSON.stringify(base).slice(0, 120));

    const hasChip = await s.eval("(function(){var cs=[].slice.call(document.querySelectorAll('#stage .chip'));return cs.some(function(x){return x.textContent.indexOf('重新选择题型')>=0;})?1:0;})()");
    ck('工具栏出现「🔄 重新选择题型」', hasChip === 1, 'chip=' + hasChip);

    await chip();
    await s.waitFor('!!document.querySelector("#curOverlay .secbtn")', 6000);
    const flist = await forms();
    ck('切形态面板列出其它形态（至少「填空」）', /填空/.test(flist), flist);
    ck('当前形态在面板里标「当前」', /（当前）/.test(flist), flist);

    await pickForm('填空');
    await sleep(300);
    const filled = JSON.parse(await snap());
    ck('切成填空：选项消失、出现输入框', filled.obtn === 0 && filled.inp === true, JSON.stringify(filled).slice(0, 140));
    ck('切成填空：题干 / 答案 / 代码块都不变', filled.q === base.q && filled.a === base.a && filled.code === base.code && filled.pre === true, JSON.stringify(filled).slice(0, 140));
    ck('切成填空：整局的板块徽标仍是「选择题」（只换单题形态）', /选择题/.test(filled.sec), filled.sec);

    await chip();
    await s.waitFor('!!document.querySelector("#curOverlay .secbtn")', 6000);
    await pickForm('选择');
    await sleep(300);
    const back = JSON.parse(await snap());
    const optsHasAns = await s.eval("(function(){var q=qlist[qidx]||{};return !!(q.opts&&q.opts.indexOf(String(q.a))>=0);})()");
    ck('切回选择：4 个选项回来且答案在选项里', back.obtn === 4 && optsHasAns === true, JSON.stringify(back).slice(0, 140));
    ck('切回选择：题干与答案未被改动', back.q === base.q && back.a === base.a, JSON.stringify(back).slice(0, 140));

    /* 切形态不应该重开整局：题号仍是第 1 题 */
    const hud = await s.eval("(document.querySelector('.hud .hr')||{}).textContent||''");
    ck('切形态不重开整局（仍停在第 1 题）', /第 1\//.test(hud) || /第 1 题/.test(hud), hud);

    const errs = s.errors.filter(e => !/favicon|sw\.js|SW /i.test(e));
    ck('无 JS 异常', errs.length === 0, errs.slice(0, 2).join(' | '));
  } catch (e) {
    fail.push('EXCEPTION :: ' + e.message);
  } finally {
    console.log('\n=== 重新选择题型探针：' + pass.length + '/' + (pass.length + fail.length) + ' 通过 ===');
    pass.forEach(t => console.log('  ✓ ' + t));
    fail.forEach(t => console.log('  ✗ ' + t));
    await s.close();
    try { srv && srv.kill('SIGKILL'); } catch (e) {}
  }
})().catch(e => { console.error(e); process.exit(1); });
