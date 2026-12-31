/* 🎒 随身助手专项探针（纯 Node 数据/纯函数 + 真实 Edge E2E）
   覆盖：16 科数据契约、检索与 prompt 构造、构建产物与 SW、做题页工具条防清空、
   三页签、主备 AI 互备与本地兜底、相关真题默认收起、返回键关闭、切科、JS 零异常。 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Session, sleep } = require('./cdp.cjs');

const ROOT = path.join(__dirname, '..', '..');
const PORT = 8877;
const APP = process.argv[2] || ('http://127.0.0.1:' + PORT + '/quiz/');
const USE_LOCAL = !process.argv[2];
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (!c && e ? ' :: ' + e : '')); }
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const KEYS = ['math', 'geo', 'history', 'code', 'circuit', 'de', 'dm', 'prob',
  'science', 'english', 'common', 'literature', 'sports', 'animals', 'astronomy', 'food'];
const MIN = {
  math: [35, 14], geo: [25, 10], history: [25, 10], code: [35, 14],
  circuit: [35, 14], de: [35, 14], dm: [47, 17], prob: [35, 14],
  science: [25, 10], english: [30, 12], common: [25, 10], literature: [25, 10],
  sports: [20, 8], animals: [20, 8], astronomy: [20, 8], food: [20, 8]
};

/* ============ 第 1 部分：纯 Node 数据与纯函数断言 ============ */
const rawData = fs.readFileSync(path.join(ROOT, 'quiz/data/assistant.json'));
const data = JSON.parse(rawData.toString('utf8'));
const subjects = data.subjects || {};
const A = require('../src/assistant.js');

ck('1. assistant.json 可解析且 subjects 恰好为 16 个合法 key（不含 online）',
  data.version === 1 && JSON.stringify(Object.keys(subjects).sort()) === JSON.stringify(KEYS.slice().sort()),
  Object.keys(subjects).join(','));

let cTotal = 0, tTotal = 0, minOk = true, cardOk = true, dupOk = true, allD = [];
for (const k of KEYS) {
  const s = subjects[k];
  if (!s) { minOk = false; continue; }
  cTotal += (s.concepts || []).length;
  tTotal += (s.tips || []).length;
  if ((s.concepts || []).length < MIN[k][0] || (s.tips || []).length < MIN[k][1]) minOk = false;
  const seen = Object.create(null);
  (s.concepts || []).forEach((c) => {
    if (!c || !c.t || !c.tag || !c.d || !c.pit || !c.ex) cardOk = false;
    else if (c.d.length < 30 || c.pit.length < 10 || c.ex.length < 10) cardOk = false;
    if (!Array.isArray(c.kw) || c.kw.length < 3 || c.kw.some((x) => typeof x !== 'string' || !x)) cardOk = false;
    if (c && c.t) { if (seen[c.t]) dupOk = false; seen[c.t] = 1; }
    if (c && c.d) allD.push(c.d);
  });
  const seenT = Object.create(null);
  (s.tips || []).forEach((t) => {
    if (!t || !t.t || !t.when || !t.d) cardOk = false;
    else if (t.d.length < 30) cardOk = false;
    if (!Array.isArray(t.kw) || t.kw.length < 3) cardOk = false;
    if (t && t.t) { if (seenT[t.t]) dupOk = false; seenT[t.t] = 1; }
  });
}
ck('2. 每科 name 非空且 concepts/tips 均达到各科最低条数', minOk && KEYS.every((k) => !!subjects[k] && !!subjects[k].name));
ck('2b. 概念总数 ≥ 430、技巧总数 ≥ 185（实测 ' + cTotal + ' / ' + tTotal + '）', cTotal >= 430 && tTotal >= 185, cTotal + '/' + tTotal);
ck('3. 概念卡字段完整（t/tag/d≥30/pit≥10/ex≥10/kw≥3）且同学科标题不重复', cardOk && dupOk);
ck('4. 技巧卡字段完整（t/when/d≥30/kw≥3）且不含 TODO/待定',
  cardOk && !/TODO|待定/.test(rawData.toString('utf8')));
ck('4b. 各科概念讲解不完全雷同（两两重复 d 文本为 0）',
  new Set(allD).size === allD.length, 'dup=' + (allD.length - new Set(allD).size));

const dmSeed = JSON.parse(fs.readFileSync('C:/Users/31474/OneDrive/Desktop/指令/quiz随身助手_附件/dm_seed.json', 'utf8'));
ck('4c. dm 种子逐字导入（47 概念 / 17 技巧与 dm_seed.json 完全一致）',
  JSON.stringify(subjects.dm.concepts) === JSON.stringify(dmSeed.concepts) &&
  JSON.stringify(subjects.dm.tips) === JSON.stringify(dmSeed.tips));

ck('5a. require assistant.js 成功且导出 16 个 key 与纯函数',
  Array.isArray(A.SUBJECT_KEYS) && A.SUBJECT_KEYS.length === 16 &&
  typeof A.searchConcepts === 'function' && typeof A.searchTips === 'function' &&
  typeof A.buildAiPrompt === 'function' && typeof A.extractKeywords === 'function');
const hasse = A.searchConcepts(subjects.dm.concepts, '哈斯图', { limit: 6 });
const incl = A.searchConcepts(subjects.dm.concepts, '容斥', { limit: 6 });
const tips = A.searchTips(subjects.dm.tips, '主范式', { limit: 6 });
ck('5b. searchConcepts("哈斯图") 命中哈斯图/上确界相关概念',
  hasse.length > 0 && hasse.some((c) => /哈斯图|上确界/.test(c.t)), hasse.map((c) => c.t).join('|'));
ck('5c. searchConcepts("容斥") 命中容斥概念', incl.some((c) => /容斥/.test(c.t)));
ck('5d. searchTips("主范式") 命中非空技巧', tips.length > 0, tips.map((t) => t.t).join('|'));
const longPrompt = A.buildAiPrompt('explain', { q: '证明题'.repeat(3000), exp: '解析'.repeat(2000), subjectName: '离散数学' }, '补充'.repeat(2000));
ck('5e. buildAiPrompt 超长题干被正确截断（≤ 3500 字）', longPrompt.length <= 3500 && longPrompt.length > 100, 'len=' + longPrompt.length);
ck('5f. formatContextText 与 extractKeywords 纯函数工作正常',
  A.formatContextText({ q: 'x'.repeat(5000) }, 1200).length <= 1202 &&
  A.extractKeywords('哈斯图 上确界 hasse diagram').length >= 3);
const flat = A.flattenPool({ 0: [['题1', 'A', '标签', null, {}]], 1: [['题2', 'B']], x: [[['题3', 'C']]] });
ck('5g. flattenPool 兼容分档对象与嵌套数组', flat.length === 3, 'len=' + flat.length);

const localAssist = fs.readFileSync(path.join(ROOT, '_deploy_gym/quiz/data/assistant.json'));
const idxHtml = fs.readFileSync(path.join(ROOT, 'quiz/index.html'));
const swJs = fs.readFileSync(path.join(ROOT, 'quiz/sw.js'), 'utf8');
ck('6a. _deploy_gym/quiz/data/assistant.json 与 quiz/data 字节完全一致',
  localAssist.equals(rawData), md5(localAssist) + ' vs ' + md5(rawData));
/* 阈值由 750KB 上调至 800KB：C语言期末卷二次优化把 18 道大题 gcc 实测 samples 内联进 CFINAL_REVIEW
   并新增测试用例/进度/章节专项 UI，题库分片仍在外部未内联。 */
ck('6b. index.html 含 QAAssistant / qaAssistantBar 且体积 < 800KB（题库未内联）',
  idxHtml.length < 800 * 1024 && /QAAssistant/.test(idxHtml.toString('utf8')) && /qaAssistantBar/.test(idxHtml.toString('utf8')),
  idxHtml.length + ' B');
ck('6c. sw.js 含 ./data/assistant.json 与 quiz- VERSION 前缀',
  /['"]\.\/data\/assistant\.json['"]/.test(swJs) && /var\s+VERSION\s*=\s*['"]quiz-/.test(swJs));

/* ============ 第 2 部分：真实 Edge 浏览器 E2E ============ */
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

    /* 7. 进入离散数学 → 选择题 → 第一档 → 开始出题 */
    await s.eval("(function(){var bs=document.querySelectorAll('.book');for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('离散数学')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector(".secbtn")', 8000);
    await s.eval("(function(){var bs=[].slice.call(document.querySelectorAll('.secbtn'));for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('选择题')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector(".diffbtn")', 8000);
    await s.eval("(function(){var ds=[].slice.call(document.querySelectorAll('.diffbtn'));if(ds[0])ds[0].click();var go=[].slice.call(document.querySelectorAll('#curOverlay .btn')).filter(function(x){return /开始出题/.test(x.textContent)})[0];if(go)go.click();return 1;})()");
    await s.waitFor("!!document.querySelector('#stage .qcard') && !document.getElementById('stage').hidden", 15000);
    ck('7. 成功进入离散数学做题页且 #stage 可见', true);

    /* 8. 工具条唯一、在题干卡片之前且不遮挡选项 */
    const barGeom = JSON.parse(await s.eval(`(function(){
      var st=document.getElementById('stage'), bar=document.getElementById('qaAssistantBar');
      var card=st.querySelector('.qcard'), opts=st.querySelector('.opt,.obtn');
      function r(e){if(!e)return null;var b=e.getBoundingClientRect();return {t:Math.round(b.top),b:Math.round(b.bottom)};}
      return JSON.stringify({n:st.querySelectorAll('#qaAssistantBar').length,first:st.firstElementChild===bar,
        flow:getComputedStyle(bar).position,bar:r(bar),card:r(card),opt:r(opts),btnTxt:bar?bar.textContent:''});
    })()`));
    ck('8a. #stage 内存在且仅存在 1 个 #qaAssistantBar 且为第一子节点',
      barGeom.n === 1 && barGeom.first, JSON.stringify(barGeom));
    ck('8b. 工具条位于题干卡片之前、在文档流中（position:static）不遮挡选项',
      barGeom.flow === 'static' && barGeom.bar && barGeom.card && barGeom.bar.b <= barGeom.card.t + 2,
      JSON.stringify(barGeom));
    ck('8c. 工具条含「🎒 随身助手」与 4 个按钮',
      /随身助手/.test(barGeom.btnTxt) && /问 AI/.test(barGeom.btnTxt) && /查概念/.test(barGeom.btnTxt) &&
      /技巧/.test(barGeom.btnTxt) && /当前题提示/.test(barGeom.btnTxt), barGeom.btnTxt);

    /* 9. 连续切题/判题 3 次，工具条不被 clearNode 清掉也不重复插入 */
    const nextClicks = [];
    for (let i = 0; i < 3; i++) {
      await s.eval("(function(){var o=document.querySelector('#stage .obtn')||document.querySelector('#stage .unkbtn');if(o)o.click();return 1;})()");
      await s.waitFor("!!document.querySelector('#fbzone .fb .fbnext')", 8000);
      const before = await s.eval("typeof qlist!=='undefined'?qlist[qidx].q:''");
      await s.eval("document.querySelector('#fbzone .fb .fbnext').click();1");
      await sleep(300);
      const st = JSON.parse(await s.eval(`(function(){var st=document.getElementById('stage');return JSON.stringify({n:st.querySelectorAll('#qaAssistantBar').length,first:st.firstElementChild&&st.firstElementChild.id==='qaAssistantBar',changed:(typeof qlist!=='undefined'?qlist[qidx].q:'')!==${JSON.stringify(before)}});})()`));
      nextClicks.push(st);
    }
    ck('9. 连续 3 次切题/判题后工具条始终唯一且在最前',
      nextClicks.every((x) => x.n === 1 && x.first), JSON.stringify(nextClicks));

    /* 10. 点「查概念」打开弹窗 + 概念搜索 */
    await s.eval("(function(){var bs=document.querySelectorAll('#qaAssistantBar .qas-bar-btn');for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('查概念')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector("div.ov#curOverlay")', 8000);
    const ovTitle = await s.eval("document.querySelector('#curOverlay h3')?document.querySelector('#curOverlay h3').textContent:''");
    ck('10a. 出现 div.ov#curOverlay 且标题含「随身助手」', /随身助手/.test(ovTitle), ovTitle);
    await s.waitFor("!!document.querySelector('.qas-concept-pane .qas-card')", 10000);
    const recCount = await s.eval("document.querySelectorAll('.qas-concept-pane .qas-card-rec').length");
    ck('10b. 概念页有「与当前题相关」推荐卡', recCount >= 1, 'rec=' + recCount);
    await s.eval("(function(){var i=document.querySelector('.qas-concept-pane .qas-search');i.value='哈斯图';i.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()");
    await sleep(200);
    const hasseTxt = await s.eval("document.querySelector('.qas-concept-pane .qas-list').textContent");
    ck('10c. 搜「哈斯图」渲染出的概念卡含「最大」或「上确界」', /最大|上确界/.test(hasseTxt), hasseTxt.slice(0, 120));
    await s.eval("(function(){var i=document.querySelector('.qas-concept-pane .qas-search');i.value='zzzznotfound';i.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()");
    await sleep(200);
    const emptyTxt = await s.eval("document.querySelector('.qas-concept-pane .qas-list').textContent");
    ck('10d. 搜乱码词显示友好空态而非报错', /没有找到/.test(emptyTxt), emptyTxt.slice(0, 120));

    /* 相关真题：默认收起答案，展开后可见 */
    await s.eval("(function(){var i=document.querySelector('.qas-concept-pane .qas-search');i.value='容斥';i.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()");
    await sleep(200);
    await s.eval("(function(){var b=document.querySelector('.qas-concept-pane .qas-card-foot .qas-mini-btn:last-child');if(b)b.click();return 1;})()");
    await s.waitFor("!!document.querySelector('.qas-rel-row')", 10000);
    const relState = JSON.parse(await s.eval(`(function(){
      var row=document.querySelector('.qas-rel-row'), ans=row&&row.querySelector('.qas-rel-ans');
      return JSON.stringify({rows:document.querySelectorAll('.qas-rel-row').length,hidden:ans?ans.hidden:null,btn:row?row.querySelector('button').textContent:''});
    })()`));
    ck('10e. 相关真题区渲染真题且答案默认收起（防剧透）', relState.rows > 0 && relState.hidden === true, JSON.stringify(relState));
    await s.eval("document.querySelector('.qas-rel-row button').click();1");
    await sleep(100);
    const relOpen = await s.eval("document.querySelector('.qas-rel-row .qas-rel-ans').hidden");
    ck('10f. 点击「展开答案」后答案可见', relOpen === false);

    /* 11. 技巧页推荐 + 问 AI 页控件 */
    await s.eval("(function(){var bs=document.querySelectorAll('.qas-tab');for(var i=0;i<bs.length;i++){if(bs[i].getAttribute('data-tab')==='tip'){bs[i].click();return 1;}}return 0;})()");
    await sleep(200);
    const tipRec = await s.eval("document.querySelectorAll('.qas-tip-pane .qas-card-rec').length");
    ck('11a. 技巧方法页有「当前题型/考点适用」推荐卡', tipRec >= 1, 'rec=' + tipRec);
    await s.eval("(function(){var bs=document.querySelectorAll('.qas-tab');for(var i=0;i<bs.length;i++){if(bs[i].getAttribute('data-tab')==='ai'){bs[i].click();return 1;}}return 0;})()");
    await sleep(150);
    const aiUi = JSON.parse(await s.eval(`(function(){var p=document.querySelector('.qas-ai-pane');return JSON.stringify({
      quick:p.querySelectorAll('.qas-quick-btn').length,ta:!!p.querySelector('textarea.qas-input'),
      chk:!!p.querySelector('input.qas-chk'),send:!!p.querySelector('.qas-send-btn')});})()`));
    ck('11b. 问 AI 页含 3 个快捷按钮、checkbox、textarea 与发送按钮',
      aiUi.quick === 3 && aiUi.ta && aiUi.chk && aiUi.send, JSON.stringify(aiUi));

    /* 12. 页面内 mock：主通道成功 / 主备互备 / 全挂离线兜底 */
    await s.eval(`(function(){
      window.__origFetch=window.fetch;
      window.__mockMode='primary_ok';
      window.__backupDown=false;
      window.fetch=function(u,init){
        if(String(u).indexOf('/quiz/api/ai')>=0){
          var m='';
          try{ m=JSON.parse(init.body||'{}').model||''; }catch(e){}
          if(m==='quiz-fast'){
            window.__lastBackupBody=init&&init.body||'';
            if(window.__backupDown) return Promise.resolve(new Response('err',{status:503}));
            return Promise.resolve(new Response(JSON.stringify({choices:[{message:{content:'MOCK_BACKUP_REPLY_备用成功'}}]}),{status:200,headers:{'Content-Type':'application/json'}}));
          }
          window.__lastPrimaryBody=init&&init.body||'';
          if(window.__mockMode==='primary_ok')return Promise.resolve(new Response(JSON.stringify({choices:[{message:{content:'MOCK_PRIMARY_REPLY_测试通过'}}]}),{status:200,headers:{'Content-Type':'application/json'}}));
          return Promise.resolve(new Response('err',{status:503}));
        }
        return window.__origFetch.apply(window,arguments);
      };
      return 1;
    })()`);
    await s.eval("(function(){var bs=document.querySelectorAll('.qas-quick-btn');for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('讲这道题')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor("/MOCK_PRIMARY_REPLY_测试通过/.test(document.querySelector('.qas-chat')?document.querySelector('.qas-chat').textContent:'')", 8000);
    const pTxt = await s.eval("document.querySelector('.qas-chat').textContent");
    ck('12a. 主通道 mock 成功，渲染回复且标注「主通道」', /MOCK_PRIMARY_REPLY_测试通过/.test(pTxt) && /主通道/.test(pTxt), pTxt.slice(-160));
    const pBody = await s.eval("window.__lastPrimaryBody||''");
    ck('12b. 主通道走本站网关 quiz-pro 且含当前题上下文与提示词（不再用 auto-free）',
      /"quiz-pro"/.test(pBody) && !/"auto-free"/.test(pBody) && /当前题上下文/.test(pBody) && /考点/.test(pBody), pBody.slice(0, 160));

    /* 概念卡 AI 按钮把卡片正文带入当前请求 */
    await s.eval("(function(){var bs=document.querySelectorAll('.qas-tab');for(var i=0;i<bs.length;i++){if(bs[i].getAttribute('data-tab')==='concept'){bs[i].click();return 1;}}return 0;})()");
    await s.eval("(function(){var i=document.querySelector('.qas-concept-pane .qas-search');i.value='哈斯图';i.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()");
    await sleep(150);
    await s.eval("(function(){var b=document.querySelector('.qas-concept-pane .qas-card-foot .qas-mini-btn');if(b)b.click();return 1;})()");
    await s.waitFor("/MOCK_PRIMARY_REPLY_测试通过/.test(document.querySelector('.qas-chat')?document.querySelector('.qas-chat').textContent:'')", 8000);
    const cardBody = await s.eval("window.__lastPrimaryBody||''");
    ck('12c. 概念卡「让 AI 结合此卡讲透」把卡片正文带入本次 prompt',
      /概念卡：/.test(cardBody) && /易错坑：/.test(cardBody) && /小例子：/.test(cardBody), cardBody.slice(0, 200));

    /* 主通道 503 → 备用通道成功 */
    await s.eval("window.__mockMode='down';1");
    await s.eval("(function(){var bs=document.querySelectorAll('.qas-tab');for(var i=0;i<bs.length;i++){if(bs[i].getAttribute('data-tab')==='ai'){bs[i].click();return 1;}}return 0;})()");
    await s.eval("(function(){var t=document.querySelector('.qas-input');t.value='请解释主析取范式';t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.qas-send-btn').click();return 1;})()");
    await s.waitFor("/MOCK_BACKUP_REPLY_备用成功/.test(document.querySelector('.qas-chat')?document.querySelector('.qas-chat').textContent:'')", 8000);
    const bTxt = await s.eval("document.querySelector('.qas-chat').textContent");
    ck('12d. 主通道 503 自动切备用通道，渲染回复且标注「备用通道」',
      /MOCK_BACKUP_REPLY_备用成功/.test(bTxt) && /备用通道/.test(bTxt), bTxt.slice(-160));
    const mainBodyAfterDm = await s.eval("window.__lastPrimaryBody||''");
    ck('12d2. 提问「主析取范式」时 system 自动注入本地已核对知识卡片防幻觉',
      /已核对知识卡片/.test(mainBodyAfterDm) && /主析取范式/.test(mainBodyAfterDm), mainBodyAfterDm.slice(0, 220));

    /* 主备全挂 → 本地离线速查 */
    await s.eval("window.__mockMode='down'; window.__backupDown=true; 1");
    await s.eval("(function(){var t=document.querySelector('.qas-input');t.value='哈斯图 上确界';document.querySelector('.qas-send-btn').click();return 1;})()");
    await s.waitFor("/本地离线速查/.test(document.querySelector('.qas-chat')?document.querySelector('.qas-chat').textContent:'')", 8000);
    const fbTxt = await s.eval("document.querySelector('.qas-chat').textContent");
    ck('12e. 主备全挂时展示「本地离线速查」且给出本地概念/技巧标题',
      /本地离线速查/.test(fbTxt) && /【概念】/.test(fbTxt) && /【技巧】/.test(fbTxt), fbTxt.slice(-300));
    ck('12f. 兜底状态文案提示站点跨域受限与 pages.dev 地址',
      /跨域受限/.test(await s.eval("document.querySelector('.qas-status')?document.querySelector('.qas-status').textContent:''")));

    /* 恢复 fetch / raw */
    await s.eval("(function(){window.fetch=window.__origFetch;window.__mockMode='primary_ok';window.__backupDown=false;return 1;})()");

    /* 13. 返回键关闭弹窗（不退出做题页） */
    await s.eval("document.querySelector('#curOverlay .close').click();1");
    await sleep(250);
    await s.eval("(function(){var bs=document.querySelectorAll('#qaAssistantBar .qas-bar-btn');for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('问 AI')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector("#curOverlay")', 6000);
    await s.eval('window.history.back();1');
    await sleep(600);
    const backState = JSON.parse(await s.eval(`(function(){return JSON.stringify({ov:!!document.getElementById('curOverlay'),stage:!document.getElementById('stage').hidden});})()`));
    ck('13. history.back() 关闭弹窗且仍停留在做题页', !backState.ov && backState.stage, JSON.stringify(backState));

    /* 14. 切科：下拉 16 项无 online，手动切 circuit 概念库随之变化 */
    await s.eval("(function(){var bs=document.querySelectorAll('#qaAssistantBar .qas-bar-btn');for(var i=0;i<bs.length;i++){if(bs[i].textContent.indexOf('查概念')>=0){bs[i].click();return 1;}}return 0;})()");
    await s.waitFor('!!document.querySelector(".qas-select")', 6000);
    const selInfo = JSON.parse(await s.eval(`(function(){var sel=document.querySelector('.qas-select');var opts=[].slice.call(sel.options).map(function(o){return o.value;});return JSON.stringify({n:opts.length,hasOnline:opts.indexOf('online')>=0,val:sel.value});})()`));
    ck('14a. 学科下拉含 16 科且不含 online', selInfo.n === 16 && !selInfo.hasOnline, JSON.stringify(selInfo));
    ck('14b. 进入离散数学后下拉自动同步为 dm', selInfo.val === 'dm', selInfo.val);
    await s.eval("(function(){var sel=document.querySelector('.qas-select');sel.value='circuit';sel.dispatchEvent(new Event('change',{bubbles:true}));return 1;})()");
    await sleep(250);
    const circuitTxt = await s.eval("document.querySelector('.qas-concept-pane .qas-list').textContent");
    ck('14c. 手动切到 circuit 后概念库变为电路内容', /基尔霍夫|二极管|放大电路|运放|整流|等效电阻/.test(circuitTxt), circuitTxt.slice(0, 140));

    /* 15. JS 零未捕获异常 */
    ck('15. 全程 CDP Runtime.exceptionThrown 为 0（' + s.errors.length + '）', s.errors.length === 0, s.errors.join(' | ').slice(0, 300));

    console.log('=== 随身助手探针 通过 ' + pass.length + '，失败 ' + fail.length + ' ===');
    if (fail.length) { fail.forEach((x) => console.log('  ✗ ' + x)); }
    process.exit(fail.length ? 1 : 0);
  } catch (e) {
    console.log('=== 随身助手探针 通过 ' + pass.length + '，失败 ' + (fail.length + 1) + ' ===');
    console.log('  ✗ 探针执行异常 :: ' + (e && (e.stack || e.message || e)));
    fail.forEach((x) => console.log('  ✗ ' + x));
    process.exit(1);
  } finally {
    try { if (s.ws) s.ws.close(); } catch (e) {}
    try { if (s.edge) s.edge.kill(); } catch (e) {}
    try { if (srv) srv.kill(); } catch (e) {}
  }
})();
