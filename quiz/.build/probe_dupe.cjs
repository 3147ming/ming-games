/* 队列二探针：入库跨库查重。
   预置一个自定义题库「已有库」含「水的化学式是？」，mock AI 分两批返回 12 题，
   其中 2 题（完全相同 + 只差空格）与已有库重复，走「快速出题 → 12/12 → 预览 → 入库」，
   断言：去重 alert 跳过 2 题、新库题数 = 10、无 JS 异常。 */
const { spawn } = require('child_process');
const path = require('path');
const { Session, sleep } = require('./cdp.cjs');

const PORT = 8862;
const APP = process.argv[2] || ('http://127.0.0.1:' + PORT + '/quiz/');
const USE_LOCAL = !process.argv[2];
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e ? ' :: ' + e : '')); }

/* 分两批返回 12 题：第 1 批含 2 道重复题（完全相同 / 只差空格），其余 10 道为唯一新题 */
function installDupMock() {
  return `(function(){
    if(!window.__origFetch)window.__origFetch=window.fetch;
    window.__aiCalls=0;
    function mk(q){return {q:q,a:'A',opts:['A','B','C','D'],exp:'解析',src:'来源'};}
    var b1=['水的化学式是？','水 的 化学式 是？','队列二去重测试新题1','队列二去重测试新题2','队列二去重测试新题3','队列二去重测试新题4'];
    var b2=['队列二去重测试新题5','队列二去重测试新题6','队列二去重测试新题7','队列二去重测试新题8','队列二去重测试新题9','队列二去重测试新题10'];
    window.fetch=function(u,o){
      if(o&&String(o.method||'').toUpperCase()==='POST'&&String(u).indexOf('/quiz/api/ai')>=0){
        window.__aiCalls++;
        var list=window.__aiCalls===1?b1:b2;
        var arr=list.map(mk);
        return Promise.resolve({ok:true,status:200,json:function(){return Promise.resolve({choices:[{message:{content:JSON.stringify(arr)}}]});}});
      }
      return window.__origFetch.apply(window,arguments);
    };
    return 1;})()`;
}

(async () => {
  const srv = USE_LOCAL ? spawn(process.execPath, [path.join(__dirname, 'serve.cjs'), String(PORT)], { stdio: 'ignore' }) : null;
  if (USE_LOCAL) await sleep(700);
  const s = new Session({ width: 414, height: 896 });
  try {
    await s.open(APP);
    await s.eval("window.alert=function(t){window.__alerts=(window.__alerts||[]);window.__alerts.push(String(t));};1");
    await s.eval("localStorage.setItem('bt_qa_quickjump','true');1");
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return caches.keys();}).then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));}).then(function(){return 1;})");
    await s.eval("localStorage.setItem('bt_qa_ai', JSON.stringify({url:'/quiz/api/ai',key:'',model:'quiz-mini',proxy:''}));1");
    await s.eval("localStorage.setItem('bt_qa_custom', JSON.stringify({'已有库':[{q:'水的化学式是？',a:'H2O',opts:['H2O','CO2','O2','NaCl'],exp:'x',src:'y'}]}));1");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);
    await s.eval("window.alert=function(t){window.__alerts=(window.__alerts||[]);window.__alerts.push(String(t));};1");

    await s.eval(installDupMock());
    await s.eval("(function(){var a=[].slice.call(document.querySelectorAll('.act')).filter(function(x){return x.textContent.indexOf('新建')>=0;})[0];a.click();return 1;})()");
    await sleep(300);
    await s.eval("(function(){var i=document.querySelector('#curOverlay input');i.value='化学';return 1;})()");
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return x.textContent.indexOf('快速出题')>=0;})[0];if(b)b.click();return 1;})()");
    await s.waitFor('!!document.getElementById("aijobbar")', 8000);

    let fin = '';
    for (let i = 0; i < 40; i++) { await sleep(400); fin = await s.eval("(document.getElementById('aijobbar')||{}).textContent||''"); if (/已生成 12 题/.test(fin)) break; }

    await s.eval("(function(){var b=document.getElementById('aijobbar');if(b)b.click();return 1;})()");
    await s.waitFor("!!document.querySelector('#stage .list-row')", 8000);
    // 默认已勾选（exp/src 齐全）；显式全选一遍，避免依赖默认勾选
    await s.eval("(function(){var cs=[].slice.call(document.querySelectorAll('#stage .list-row input[type=checkbox]'));cs.forEach(function(c){c.checked=true;if(c.onchange)c.onchange();});return 1;})()");
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#stage .btn')).filter(function(x){return x.textContent.indexOf('入库并开始')>=0;})[0];if(b)b.click();return 1;})()");
    await sleep(400);

    const alerts = await s.eval("JSON.stringify(window.__alerts||[])");
    const saved = await s.eval("localStorage.getItem('bt_qa_custom')");
    let newLen = 0;
    try { newLen = (JSON.parse(saved)['化学'] || []).length; } catch (e) {}
    ck('入库跨库去重：出现「已跳过 2 道」提示', /已跳过 2 道/.test(alerts), alerts);
    ck('入库后新题库「化学」题数 = 10', newLen === 10, 'newLen=' + newLen + ' | saved=' + saved);

    const errs = s.errors.filter(e => !/favicon|sw\.js|SW /i.test(e));
    ck('无 JS 异常', errs.length === 0, errs.slice(0, 2).join(' | '));
  } catch (e) {
    fail.push('EXCEPTION :: ' + e.message);
  } finally {
    console.log('\n=== 入库跨库去重探针：' + pass.length + '/' + (pass.length + fail.length) + ' 通过 ===');
    pass.forEach(t => console.log('  ✓ ' + t));
    fail.forEach(t => console.log('  ✗ ' + t));
    await s.close();
    try { srv && srv.kill('SIGKILL'); } catch (e) {}
  }
})().catch(e => { console.error(e); process.exit(1); });
