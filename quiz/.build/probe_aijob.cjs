/* AI 出题分批队列（可挂起）探针：serve.cjs 静态服务 + 浏览器内 mock fetch。
   用 fetch mock 而非 mock_api 的 fakeAI，是为了精确控制「每批返回 6 题」与「失败」两态
   （fakeAI 固定返回 12 题，会一次灌满 12/12，测不出分批中间态）。 */
const { spawn } = require('child_process');
const path = require('path');
const { Session, sleep } = require('./cdp.cjs');

const PORT = 8861;
const APP = process.argv[2] || ('http://127.0.0.1:' + PORT + '/quiz/');
const USE_LOCAL = !process.argv[2];
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e ? ' :: ' + e : '')); }

/* 安装 AI fetch mock：正常态每次返回 6 题（延迟 800ms，给「0/12」留观察窗口），
   失败态返回 400（非 transient，callAI 立即失败不重试，避免 6s/15s 重试拖慢测试）。 */
function installMock(mode) {
  const delay = mode === 'err' ? 300 : 800;
  return `(function(){
    window.__aiMode='${mode}';window.__realFetch=window.fetch;window.__aiCalls=0;
    window.fetch=function(u,o){
      if(o&&String(o.method||'').toUpperCase()==='POST'&&String(u).indexOf('/quiz/api/ai')>=0){
        window.__aiCalls++;
        if(window.__aiMode==='err'){
          return new Promise(function(res){setTimeout(function(){res({ok:false,status:400,json:function(){return Promise.resolve({ok:false,err:'BAD_REQ'});}});},${delay});});
        }
        var c=window.__aiCalls,arr=[];
        for(var i=0;i<6;i++)arr.push({q:'化学测试题'+c+'_'+i,a:'选项A'+i,opts:['选项A'+i,'选项B'+i,'选项C'+i,'选项D'+i],exp:'解析'+i,src:'测试来源'});
        return new Promise(function(res){setTimeout(function(){res({ok:true,status:200,json:function(){return Promise.resolve({choices:[{message:{content:JSON.stringify(arr)}}]});}});},${delay});});
      }
      return window.__realFetch.apply(window,arguments);
    };
    return 1;})()`;
}

/* 付费通道 mock：拦截 /chat/completions，每次 6 道不同题干（带调用序号，避免队列内去重吃掉），
   延迟 300ms 便于观察分批；每次从 __origFetch 恢复，避免多次安装形成递归链。 */
function installPaidMock() {
  return `(function(){
    if(!window.__origFetch)window.__origFetch=window.fetch;
    window.__paidCalls=0;window.fetch=function(u,o){
      if(o&&String(o.method||'').toUpperCase()==='POST'&&String(u).indexOf('/chat/completions')>=0){
        window.__paidCalls++;
        var c=window.__paidCalls,arr=[];
        for(var i=0;i<6;i++)arr.push({q:'付费测试题'+c+'_'+i,a:'选项A'+i,opts:['选项A'+i,'选项B'+i,'选项C'+i,'选项D'+i],exp:'解析'+i,src:'测试来源'});
        return new Promise(function(res){setTimeout(function(){res({ok:true,status:200,json:function(){return Promise.resolve({choices:[{message:{content:JSON.stringify(arr)}}]});}});},300);});
      }
      return window.__origFetch.apply(window,arguments);
    };
    return 1;})()`;
}

/* 0 题完成态守卫 mock：返回 6 道「有题干有答案但无 exp 无 src」的题，
   examLike 的「缺解析/来源」闸会全部过滤 → got 空 → 收尾转 fail。 */
function installNoExpSrcMock() {
  return `(function(){
    window.__realFetch=window.fetch;window.__aiCalls=0;
    window.fetch=function(u,o){
      if(o&&String(o.method||'').toUpperCase()==='POST'&&String(u).indexOf('/quiz/api/ai')>=0){
        window.__aiCalls++;
        var c=window.__aiCalls,arr=[];
        for(var i=0;i<6;i++)arr.push({q:'无解析题'+c+'_'+i,a:'选项A'+i,opts:['选项A'+i,'选项B'+i,'选项C'+i,'选项D'+i]});
        return new Promise(function(res){setTimeout(function(){res({ok:true,status:200,json:function(){return Promise.resolve({choices:[{message:{content:JSON.stringify(arr)}}]});}});},300);});
      }
      return window.__realFetch.apply(window,arguments);
    };
    return 1;})()`;
}

(async () => {
  const srv = USE_LOCAL ? spawn(process.execPath, [path.join(__dirname, 'serve.cjs'), String(PORT)], { stdio: 'ignore' }) : null;
  if (USE_LOCAL) await sleep(700);
  const s = new Session({ width: 414, height: 896 });
  try {
    await s.open(APP);
    await s.eval("localStorage.setItem('bt_qa_quickjump','true');1");
    await s.waitFor('!!document.querySelector(".book")', 15000);
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return caches.keys();}).then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));}).then(function(){return 1;})");
    await s.eval("localStorage.setItem('bt_qa_ai', JSON.stringify({url:'/quiz/api/ai',key:'',model:'quiz-mini',proxy:''}));1");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);

    // ---------- 1~4：快速出题 → 入队 → 分批 0/12 → 6/12 → 12/12 ----------
    await s.eval(installMock('ok'));
    await s.eval("(function(){var a=[].slice.call(document.querySelectorAll('.act')).filter(function(x){return x.textContent.indexOf('新建')>=0;})[0];a.click();return 1;})()");
    await sleep(300);
    await s.eval("(function(){var i=document.querySelector('#curOverlay input');i.value='化学';return 1;})()");
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return x.textContent.indexOf('快速出题')>=0;})[0];if(b)b.click();return 1;})()");
    await s.waitFor('!!document.getElementById("aijobbar")', 8000);
    const bar0 = await s.eval("(document.getElementById('aijobbar')||{}).textContent||''");
    ck('点快速出题后回到书架并出现 #aijobbar', /出题中 0\/12/.test(bar0), bar0);

    let mid = '';
    for (let i = 0; i < 30; i++) { await sleep(400); mid = await s.eval("(document.getElementById('aijobbar')||{}).textContent||''"); if (/6\/12/.test(mid)) break; }
    ck('每批 6 题：任务条推进到 6/12', /6\/12/.test(mid), mid);

    let fin = '';
    for (let i = 0; i < 30; i++) { await sleep(400); fin = await s.eval("(document.getElementById('aijobbar')||{}).textContent||''"); if (/已生成 12 题/.test(fin)) break; }
    ck('最终 已生成 12 题', /已生成 12 题/.test(fin), fin);

    // ---------- 5：点任务条 → 预览 12 题 ----------
    await s.eval("(function(){var b=document.getElementById('aijobbar');if(b)b.click();return 1;})()");
    await s.waitFor("!!document.querySelector('#stage .list-row')", 8000);
    const rows = await s.eval("document.querySelectorAll('#stage .list-row').length");
    const hud = await s.eval("(document.querySelector('#stage .hud')||{}).textContent||''");
    ck('点任务条进入预览且 12 题', rows === 12 && /预览：化学/.test(hud), 'rows=' + rows + ' hud=' + hud);

    // ---------- 6：reload 后任务条仍在（localStorage 持久化） ----------
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);
    const afterReload = await s.eval("(document.getElementById('aijobbar')||{}).textContent||''");
    ck('刷新后任务条仍在（持久化）', /已生成 12 题/.test(afterReload), afterReload);

    // ---------- 7：AI 失败 → 任务条变失败 + 出现「🔄 重试」 ----------
    await s.eval("localStorage.setItem('bt_qa_aijob','');1");
    await s.eval(installMock('err'));
    await s.eval("(function(){var a=[].slice.call(document.querySelectorAll('.act')).filter(function(x){return x.textContent.indexOf('新建')>=0;})[0];a.click();return 1;})()");
    await sleep(300);
    await s.eval("(function(){var i=document.querySelector('#curOverlay input');i.value='化学';return 1;})()");
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return x.textContent.indexOf('快速出题')>=0;})[0];if(b)b.click();return 1;})()");
    await s.waitFor('!!document.getElementById("aijobbar")', 8000);
    let failTxt = '';
    for (let i = 0; i < 20; i++) { await sleep(400); failTxt = await s.eval("(document.getElementById('aijobbar')||{}).textContent||''"); if (/失败/.test(failTxt)) break; }
    ck('AI 失败时任务条变失败且出现「🔄 重试」', /失败/.test(failTxt) && /重试/.test(failTxt), failTxt);

    // ---------- 8：取消任务后，正在进行的那批返回也不能把任务写回（bug1 不复活） ----------
    await s.eval("localStorage.setItem('bt_qa_aijob','');1");
    await s.eval(installMock('ok'));           // 每批延迟 800ms，留出点 ✕ 的窗口
    await s.eval("(function(){var a=[].slice.call(document.querySelectorAll('.act')).filter(function(x){return x.textContent.indexOf('新建')>=0;})[0];a.click();return 1;})()");
    await sleep(300);
    await s.eval("(function(){var i=document.querySelector('#curOverlay input');i.value='化学';return 1;})()");
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return x.textContent.indexOf('快速出题')>=0;})[0];if(b)b.click();return 1;})()");
    await s.waitFor('!!document.getElementById("aijobbar")', 8000);
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#aijobbar .btn')).filter(function(x){return x.textContent.indexOf('✕')>=0;})[0];if(b)b.click();return 1;})()");
    await sleep(2500);   // 等旧批次回调返回（800ms）后，确认没有写回
    const afterCancel = await s.eval("(localStorage.getItem('bt_qa_aijob')||'') + '|' + (document.getElementById('aijobbar')?1:0)");
    ck('取消后旧批次不复活（任务条消失且存储为空）', afterCancel === '|0', afterCancel);

    // ---------- 9：付费通道 want=24 → 动态上限应允许跑满 24 题（bug2） ----------
    await s.eval("localStorage.setItem('bt_qa_aijob','');1");
    await s.eval("localStorage.setItem('bt_qa_ai', JSON.stringify({url:'https://api.example.com/v1/chat/completions',key:'k',model:'deepseek-chat',proxy:''}));1");
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return 1;})");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);
    await s.eval(installPaidMock());
    // 付费通道走 UI：新建 → AI 生成（素材抓取有 12s 兜底，最坏 12s 后自动 aiJobStart(want=24)）
    await s.eval("(function(){var a=[].slice.call(document.querySelectorAll('.act')).filter(function(x){return x.textContent.indexOf('新建')>=0;})[0];a.click();return 1;})()");
    await sleep(300);
    await s.eval("(function(){var i=document.querySelector('#curOverlay input');i.value='化学';return 1;})()");
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return x.textContent.indexOf('AI 生成')>=0;})[0];if(b)b.click();return 1;})()");
    let paid = '';
    for (let i = 0; i < 90; i++) { await sleep(500); paid = await s.eval("(document.getElementById('aijobbar')||{}).textContent||''"); if (/已生成 24 题/.test(paid)) break; }
    ck('付费通道 want=24 能跑满 24 题', /已生成 24 题/.test(paid), paid);

    // ---------- 10：0 题完成态守卫 —— 缺 exp/src 的题全被过滤 → 转失败且不进空预览 ----------
    await s.eval("localStorage.setItem('bt_qa_aijob','');1");
    await s.eval("localStorage.setItem('bt_qa_ai', JSON.stringify({url:'/quiz/api/ai',key:'',model:'quiz-mini',proxy:''}));1");
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return 1;})");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);
    await s.eval(installNoExpSrcMock());
    await s.eval("(function(){var a=[].slice.call(document.querySelectorAll('.act')).filter(function(x){return x.textContent.indexOf('新建')>=0;})[0];a.click();return 1;})()");
    await sleep(300);
    await s.eval("(function(){var i=document.querySelector('#curOverlay input');i.value='化学';return 1;})()");
    await s.eval("(function(){var b=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return x.textContent.indexOf('快速出题')>=0;})[0];if(b)b.click();return 1;})()");
    await s.waitFor('!!document.getElementById("aijobbar")', 8000);
    let guardTxt = '';
    for (let i = 0; i < 50; i++) { await sleep(400); guardTxt = await s.eval("(document.getElementById('aijobbar')||{}).textContent||''"); if (/失败/.test(guardTxt)) break; }
    await s.eval("(function(){var b=document.getElementById('aijobbar');if(b)b.click();return 1;})()");
    await sleep(500);
    const guardRows = await s.eval("document.querySelectorAll('#stage .list-row').length");
    ck('0 题完成态守卫：缺解析/来源全过滤 → 转失败且不进空预览', /未返回符合考试标准/.test(guardTxt) && !/已生成 0 题/.test(guardTxt) && guardRows === 0, 'bar=' + guardTxt.replace(/\s+/g, ' ').slice(0, 80) + ' | rows=' + guardRows);

    const errs = s.errors.filter(e => !/favicon|sw\.js|SW /i.test(e));
    ck('无 JS 异常', errs.length === 0, errs.slice(0, 2).join(' | '));
  } catch (e) {
    fail.push('EXCEPTION :: ' + e.message);
  } finally {
    console.log('\n=== AI 出题队列探针：' + pass.length + '/' + (pass.length + fail.length) + ' 通过 ===');
    pass.forEach(t => console.log('  ✓ ' + t));
    fail.forEach(t => console.log('  ✗ ' + t));
    await s.close();
    try { srv && srv.kill('SIGKILL'); } catch (e) {}
  }
})().catch(e => { console.error(e); process.exit(1); });
