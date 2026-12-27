/* dm 汇总真题配图探针（浏览器实测）：
   ① 真实题库中带题图 + 答案图的题：切到该题后 .qimg 真实加载成功（naturalWidth>0，防 404 假 200）；
   ② 答错或点「不会」后停住不自动跳走，反馈区出现答案图 .solimg 且 SVG 加载成功，解析/来源正常显示；
   ③ addWeak 把 qtype/img/solImg 存进薄弱题记录（供错题回顾恢复图片与题型）；
   ④ 真实 proof 题点「看参考答案」展开完整证明、关键步骤（换行保留）与答案图 .solimg；
   ⑤ 无 JS 运行异常。 */
const { spawn } = require('child_process');
const path = require('path');
const { Session, sleep } = require('./cdp.cjs');

const PORT = 8879;
const APP = process.argv[2] || ('http://127.0.0.1:' + PORT + '/quiz/');
const USE_LOCAL = !process.argv[2];
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e && !c ? ' :: ' + e : '')); }

const wrongAnswer = () => {
  return "(function(){var Q=qlist[qidx];var bs=[].slice.call(document.querySelectorAll('#stage .obtn'));" +
    "for(var i=0;i<bs.length;i++){var t=bs[i].textContent.replace(/^[A-D]\\s*/,'').trim();if(t!==String(Q.a)){bs[i].click();return 'opt';}}" +
    "var u=document.querySelector('#stage .unkbtn');if(u){u.click();return 'unk';}return 'none';})()";
};

(async () => {
  const srv = USE_LOCAL ? spawn(process.execPath, [path.join(__dirname, 'serve.cjs'), String(PORT)], { stdio: 'ignore' }) : null;
  if (USE_LOCAL) await sleep(700);
  const s = new Session({ width: 414, height: 896 });
  try {
    await s.open(APP);
    await s.eval("localStorage.setItem('bt_qa_quickjump','false');1");
    await s.waitFor('!!document.querySelector(".book")', 15000);
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return caches.keys();}).then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));}).then(function(){return 1;})");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);
    await s.eval('window.confirm=function(){return true;};window.alert=function(){};1');

    /* 进离散数学 → 选择题板块 → 第一档 → 开始出题 */
    await s.eval("(function(){var bs=document.querySelectorAll('.book');for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('离散数学')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector(".secbtn")', 8000);
    await s.eval("(function(){var bs=[].slice.call(document.querySelectorAll('.secbtn'));for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('选择题')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector(".diffbtn")', 8000);
    await s.eval("(function(){var ds=[].slice.call(document.querySelectorAll('.diffbtn'));var b=ds.filter(function(x){return x.textContent.indexOf('集合与计数')>=0;})[0]||ds[0];b.click();var go=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return /开始出题/.test(x.textContent)})[0];if(go)go.click();return 1;})()");
    await s.waitFor("!!document.querySelector('#stage .qbox, #stage .obtn, #stage .unkbtn')", 15000);

    /* 直接从本地分片文件对应的真实全局 POOLS.dm 挑双图非 proof 题（优先 choice/tf，其次 calc） */
    const picked = JSON.parse(await s.eval("(function(){var bestC=null,bestT=null,bestCalc=null;" +
      "var dm=POOLS.dm||{};var ks=Object.keys(dm);" +
      "for(var ki=0;ki<ks.length;ki++){var arr=dm[ks[ki]];if(!Array.isArray(arr))continue;" +
      "for(var i=0;i<arr.length;i++){var m=arr[i]&&arr[i][4]||{};if(!m.img||!m.solImg)continue;" +
      "var t=(m.type||'choice');var o=mkFromPool(arr[i],arr);" +
      "if(t==='choice'&&!bestC)bestC=o;else if(t==='tf'&&!bestT)bestT=o;else if(t==='calc'&&!bestCalc)bestCalc=o;}}" +
      "var q=bestC||bestT||bestCalc;return JSON.stringify(q||null);})()"));
    ck('题库中存在同时带题图与答案图的题', !!picked, 'POOLS.dm keys/loaded 异常');
    if (!picked) throw new Error('未找到双图题，终止后续断言');

    await s.eval('qlist[qidx+1]=' + JSON.stringify(picked) + ';1');
    if (!(await s.eval("!!document.querySelector('#fbzone .fb .fbnext')"))) {
      await s.eval(wrongAnswer());
      await s.waitFor("!!document.querySelector('#fbzone .fb .fbnext')", 8000);
    }
    await s.eval("document.querySelector('#fbzone .fb .fbnext').click();1");
    await s.waitFor("!!document.querySelector('#stage .qimg') && (typeof qlist!=='undefined'&&qlist[qidx]&&qlist[qidx].q===" + JSON.stringify(picked.q) + ")", 10000);
    await sleep(500);

    const qimgInfo = JSON.parse(await s.eval("JSON.stringify((function(){var im=document.querySelector('#stage .qimg');return {sameQ:qlist[qidx].q===" + JSON.stringify(picked.q) + ",cw:!!(im&&im.complete&&im.naturalWidth>0),src:im?im.getAttribute('src'):null};})())"));
    ck('切到双图题后当前题干一致且题图 .qimg 加载成功', qimgInfo.sameQ && qimgInfo.cw, JSON.stringify(qimgInfo));

    /* ② 答错 / 不会 → 反馈区出答案图（停住不跳） */
    await s.eval(wrongAnswer());
    await s.waitFor("!!document.querySelector('#fbzone .fb .solimg')", 8000);
    await sleep(400);
    const solInfo = JSON.parse(await s.eval("JSON.stringify((function(){var im=document.querySelector('#fbzone .fb .solimg');var fb=document.querySelector('#fbzone .fb');return {hasIm:!!im,cw:!!(im&&im.complete&&im.naturalWidth>0),txt:fb?fb.textContent:''};})())"));
    ck('答错/不会后反馈区答案图加载成功且带说明与解析', solInfo.hasIm && solInfo.cw && /答案图/.test(solInfo.txt) && /解析/.test(solInfo.txt), JSON.stringify({ cw: solInfo.cw, txt: solInfo.txt.slice(0, 120) }));

    /* ③ 薄弱题记录带 qtype/img/solImg */
    const wk = JSON.parse(await s.eval("JSON.stringify((function(){var arr=JSON.parse(localStorage.getItem('bt_qa_weak')||'[]');var cur=qlist[qidx];var hit=arr.filter(function(x){return x&&x.q===cur.q;})[0];return hit||null;})())"));
    ck('薄弱题记录保存 qtype/img/solImg', !!(wk && wk.img && wk.solImg && wk.qtype), JSON.stringify(wk ? { qtype: wk.qtype, img: wk.img, solImg: wk.solImg } : null));

    /* ④ 真实 proof 题：看参考答案出完整证明 + 关键步骤 + 答案图 */
    const pr = JSON.parse(await s.eval("(function(){var dm=POOLS.dm||{};var ks=Object.keys(dm);for(var ki=0;ki<ks.length;ki++){var arr=dm[ks[ki]];if(!Array.isArray(arr))continue;for(var i=0;i<arr.length;i++){var m=arr[i]&&arr[i][4]||{};if(m.type==='proof'&&m.solImg){return JSON.stringify(mkFromPool(arr[i],arr));}}}return null;})()"));
    ck('题库中存在带答案图的 proof 题', !!pr, '未找到');
    if (pr) {
      await s.eval('qlist[qidx+1]=' + JSON.stringify(pr) + ';1');
      await s.eval("(function(){var b=document.querySelector('#fbzone .fb .fbnext');if(b)b.click();return 1;})()");
      await s.waitFor("!!document.querySelector('#stage textarea.provinp') && qlist[qidx]&&qlist[qidx].type==='proof'", 8000);
      await s.eval("(function(){var bs=[].slice.call(document.querySelectorAll('#stage .provbtn'));for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('看参考答案')>=0){bs[i].click();return 1;}}return 0;})()");
      await sleep(400);
      const pInfo = JSON.parse(await s.eval("JSON.stringify((function(){var t=document.querySelector('#stage').textContent;var im=document.querySelector('#stage .solimg');var pre=document.querySelector('#stage pre.fsol-code');return {proof:/完整证明/.test(t),steps:/关键步骤/.test(t),ui:/全称实例化/.test(t),preOk:!!pre&&pre.textContent.indexOf('\\n')>=0,imgOk:!!(im&&im.complete&&im.naturalWidth>0)};})())"));
      ck('证明题参考答案卡含完整证明/关键步骤/全称实例化且步骤换行保留', pInfo.proof && pInfo.steps && pInfo.ui && pInfo.preOk, JSON.stringify(pInfo));
      ck('证明题参考答案卡内答案图加载成功', pInfo.imgOk, JSON.stringify(pInfo));
    }

    ck('运行期无 JS 异常', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
  } catch (e) {
    fail.push('运行异常 :: ' + (e && e.message));
  } finally {
    try { await s.close(); } catch (e) {}
    if (srv) srv.kill();
  }
  console.log('=== dm 配图 UI 探针：' + pass.length + '/' + (pass.length + fail.length) + ' ===');
  pass.forEach(p => console.log('  ✓ ' + p));
  fail.forEach(f => console.log('  ✗ ' + f));
  process.exit(fail.length ? 1 : 0);
})();
