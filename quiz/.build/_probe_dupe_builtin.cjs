/* 批次十三探针：入库查重必须覆盖「内置题库」。
   背景：B2 把题库拆成分包后，产物里的 POOLS 只是空骨架，原来的查重守卫
   （a[0].q!==undefined）对扁平池和对象池都不成立 ⟹ 内置题库从来没参与过查重。
   本探针从 data/pools/geo.json 里取 2 道真实内置题，mock AI 把它们原样混进 12 道新题：
   断言 ① 导入时真的把分包拉回来了（≥10 次 data/pools/ 请求）
        ② 这 2 道被判重复跳过（「已跳过 2 道」）
        ③ 新库只剩 10 题 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Session, sleep } = require('./cdp.cjs');

const PORT = 8866;
const APP = process.argv[2] || ('http://127.0.0.1:' + PORT + '/quiz/');
const USE_LOCAL = !process.argv[2];
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e ? ' :: ' + e : '')); }

/* 从真实分包里捞题干（兼容扁平池 [[q,…]] 与对象池 {"0":[[q,…]]}） */
function collectItems(arr, items) {
  if (!Array.isArray(arr)) return;
  arr.forEach(function (it) { if (Array.isArray(it) && typeof it[0] === 'string') items.push(it); });
}
function readPoolStems(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const items = [];
  if (Array.isArray(raw)) collectItems(raw, items);
  else Object.keys(raw).forEach(function (k) { collectItems(raw[k], items); });
  return items;
}

const GEO = readPoolStems(path.join(__dirname, '..', 'data', 'pools', 'geo.json'));
const pick = [];
GEO.forEach(function (it) {
  if (pick.length >= 2) return;
  const q = String(it[0] || '');
  if (!q || q.length > 40) return;                       /* 题干太长容易在 40 字归一化里撞车，取短的更稳 */
  if (pick.some(function (p) { return p.q === q; })) return;
  pick.push({ q: q, a: String(it[1]), alts: String(it[3] || '') });
});
if (pick.length < 2) {
  console.error('无法从 geo.json 取到 2 道内置题，探针无法成立');
  process.exit(1);
}

/* 12 题分两批：前 2 道是内置题库里的原题（应被判重复），其余 10 道是唯一新题 */
function installMock() {
  const dup1 = pick[0], dup2 = pick[1];
  return `(function(){
    if(!window.__origFetch)window.__origFetch=window.fetch;
    window.__aiCalls=0;window.__poolFetch=0;
    function mk(q,a,opts){return {q:q,a:a,opts:opts,exp:'解析',src:'来源'};}
    function dup(d){
      var a=String(d.a),seen={},out=[a];
      seen[a]=1;
      String(d.alts||'').split('|').forEach(function(x){
        x=String(x).trim();
        if(!x||seen[x]||out.length>=4)return;
        seen[x]=1;out.push(x);
      });
      var k=1;
      while(out.length<4){var w='干扰'+k;if(!seen[w]){seen[w]=1;out.push(w);}k++;}
      return {q:d.q,a:a,opts:out,exp:'解析',src:'来源'};
    }
    var d1=dup(${JSON.stringify(dup1)}),d2=dup(${JSON.stringify(dup2)});
    var b1=[d1,d2];
    for(var i=1;i<=4;i++)b1.push(mk('批次十三内置查重新题'+i,'A',['A','B','C','D']));
    var b2=[];
    for(var j=5;j<=10;j++)b2.push(mk('批次十三内置查重新题'+j,'A',['A','B','C','D']));
    window.fetch=function(u,o){
      var url=String(u);
      /* Pool.BASE 是相对路径 './data/pools/'，抓 url 里出现 data/pools/ 即可 */
      if(url.indexOf('data/pools/')>=0)window.__poolFetch++;
      if(o&&String(o.method||'').toUpperCase()==='POST'&&url.indexOf('/quiz/api/ai')>=0){
        window.__aiCalls++;
        var arr=(window.__aiCalls===1?b1:b2);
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
    /* 自定义题库留空：这样能跳过的只可能是「内置题库」里的重题 */
    await s.eval("localStorage.setItem('bt_qa_custom', JSON.stringify({}));1");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);
    await s.eval("window.alert=function(t){window.__alerts=(window.__alerts||[]);window.__alerts.push(String(t));};1");
    await s.eval(installMock());

    await s.eval("(function(){var a=[].slice.call(document.querySelectorAll('.act')).filter(function(x){return x.textContent.indexOf('新建')>=0;})[0];a.click();return 1;})()");
    await sleep(300);
    await s.eval("(function(){var i=document.querySelector('#curOverlay input');i.value='内置重题';return 1;})()");
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return x.textContent.indexOf('快速出题')>=0;})[0];if(b)b.click();return 1;})()");
    await s.waitFor('!!document.getElementById("aijobbar")', 8000);

    let fin = '';
    for (let i = 0; i < 60; i++) { await sleep(400); fin = await s.eval("(document.getElementById('aijobbar')||{}).textContent||''"); if (/已生成 12 题/.test(fin)) break; }
    await s.eval("(function(){var b=document.getElementById('aijobbar');if(b)b.click();return 1;})()");
    await s.waitFor("!!document.querySelector('#stage .list-row')", 8000);
    await s.eval("(function(){var cs=[].slice.call(document.querySelectorAll('#stage .list-row input[type=checkbox]'));cs.forEach(function(c){c.checked=true;if(c.onchange)c.onchange();});return 1;})()");
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#stage .btn')).filter(function(x){return x.textContent.indexOf('入库并开始')>=0;})[0];if(b)b.click();return 1;})()");

    /* 导入查重要先 ensureAll 拉 15 个分包，比原来的同步路径慢 —— 轮询等告警出现 */
    let alerts = '[]';
    for (let i = 0; i < 40; i++) {
      await sleep(300);
      alerts = await s.eval("JSON.stringify(window.__alerts||[])");
      if (/已跳过/.test(alerts) || /请至少保留/.test(alerts)) break;
    }
    const poolFetch = await s.eval("String(window.__poolFetch||0)");
    const saved = await s.eval("localStorage.getItem('bt_qa_custom')");
    let newLen = -1;
    try { newLen = (JSON.parse(saved)['内置重题'] || []).length; } catch (e) {}

    ck('导入时把内置题分包拉回来了（≥10 次 data/pools/ 请求）', Number(poolFetch) >= 10, 'poolFetch=' + poolFetch);
    ck('内置题库原题被判重复（出现「已跳过 2 道」）', /已跳过 2 道/.test(alerts), alerts + ' ｜ 取样题干=' + pick[0].q + ' / ' + pick[1].q);
    ck('新库只留下 10 道（12 − 2 道内置重题）', newLen === 10, 'newLen=' + newLen);

    const errs = s.errors.filter(e => !/favicon|sw\.js|SW /i.test(e));
    ck('无 JS 异常', errs.length === 0, errs.slice(0, 2).join(' | '));
  } catch (e) {
    fail.push('EXCEPTION :: ' + e.message);
  } finally {
    console.log('\n=== 内置题库查重探针：' + pass.length + '/' + (pass.length + fail.length) + ' 通过 ===');
    pass.forEach(t => console.log('  ✓ ' + t));
    fail.forEach(t => console.log('  ✗ ' + t));
    await s.close();
    try { srv && srv.kill('SIGKILL'); } catch (e) {}
  }
})().catch(e => { console.error(e); process.exit(1); });
