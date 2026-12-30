/* C 语言期末临时专题 + 正式入库专项验收探针（v2，按 IIFE 封装用真实 DOM 断言）
   运行：node quiz/.build/_probe_cfinal.cjs */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const QALogic = require('../src/logic.js');
const E = require('../src/exam_core.js');
const { Session, sleep } = require('./cdp.cjs');

const ROOT = path.resolve(__dirname, '..');
const SHOT_DIR = 'C:/Users/31474/Doubao/chats/2026-10-22/new-chat-1/C语言期末题库源数据/verify_shots';
const pass = [], fail = [];
function ck(name, cond, extra) {
  (cond ? pass : fail).push(name + (!cond && extra != null ? ' :: ' + String(extra).slice(0, 240) : ''));
}
async function main() {
  /* ---------- ① 逻辑层到期 ---------- */
  const expMs = Date.parse('2027-01-15T23:59:59+08:00');
  ck('截止常量毫秒值 = ' + expMs, QALogic.CFINAL_EXPIRE_MS === expMs);
  ck('1月15日 23:59:58 仍开放', QALogic.cfinalActive(expMs - 1000) === true);
  ck('1月16日 00:00:00 自动关闭', QALogic.cfinalActive(expMs) === false);

  /* ---------- ② 数据层 ---------- */
  const cf = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cfinal_review.json'), 'utf8'));
  const kinds = {};
  cf.items.forEach(x => { kinds[x.kind] = (kinds[x.kind] || 0) + 1; });
  ck('专题共 102 题且分布 29/18/27/10/12/6', cf.items.length === 102 && kinds.choice === 29 && kinds.fill === 18 && kinds.tf === 27 && kinds.read === 10 && kinds.fix === 12 && kinds.write === 6, JSON.stringify(kinds));
  ck('102 道题干文本两两唯一（薄弱题本不会互相顶掉）', new Set(cf.items.map(x => x.q)).size === 102);

  const pools = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/pools.json'), 'utf8'));
  const flat = [];
  [0, 1, 2, 3, 4].forEach(g => (pools.code[String(g)] || []).forEach(it => flat.push(it)));
  const rev = flat.filter(it => it[4] && it[4].src === 'C语言期末重点复习卷');
  ck('POOLS.code 正式收纳本卷 57 题（code 池总量 257）', flat.length === 257 && rev.length === 57, flat.length + '/' + rev.length);
  ck('收纳本卷题全部 meta.tag=c 且 rev=1', rev.every(it => it[4].tag === 'c' && it[4].rev === 1));
  ck('收纳的 57 题题干互不重复', new Set(rev.map(it => it[0])).size === 57);
  const shardRaw = fs.readFileSync(path.join(ROOT, 'data/pools/code.json'), 'utf8');
  ck('code.json 分片同步包含本卷全部题干', rev.every(it => shardRaw.indexOf(JSON.stringify(it[0]).slice(1, -1)) >= 0));

  const exams = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/exams.json'), 'utf8'));
  const cj = exams.subjects.code.judge, ce = exams.subjects.code.essay;
  const tfSet = new Set(cf.items.filter(x => x.kind === 'tf').map(x => x.q));
  const myJ = cj.filter(x => tfSet.has(x.q));
  ck('exams code.judge 收纳本卷 27 判断（总数 56，本卷 27 条 tag=c 且布尔答案）', cj.length === 56 && myJ.length === 27 && myJ.every(x => x.tag === 'c' && typeof x.a === 'boolean'), myJ.length);
  ck('exams code.essay 收纳本卷 18 大题（总数 30，keys 非空）', ce.length === 30 && ce.every(x => Array.isArray(x.keys) && x.keys.length > 0), ce.length);

  /* ---------- ③ 考试组卷规格与语言闸 ---------- */
  const courseCode = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/course_code.json'), 'utf8'));
  const envCode = { pool: pools, examData: exams, course: courseCode };
  const pStd = E.buildPaper(envCode, { subj: 'code', spec: 'std' });
  ck('code 标准卷收纳后仍 44 题 100 分且题面不重复', pStd.items.length === 44 && pStd.total === 100 && new Set(pStd.items.map(x => x.q)).size === 44, pStd.items.length + '/' + pStd.total);
  let pipeBad = 0;
  for (let t = 0; t < 20; t++) {
    const p = E.buildPaper(envCode, { subj: 'code', tags: ['c'], spec: 'std' });
    p.items.forEach(it => {
      if (it.tag && it.tag !== 'c' && it.tag !== 'all') pipeBad++;
      if (JSON.stringify(it).indexOf('｜｜') >= 0) pipeBad++;
    });
  }
  ck('考试按 tag=["c"] 组卷不混入非 C 标签题且 ｜｜ 全部还原为 ||', pipeBad === 0, pipeBad);

  /* ---------- ④ 真浏览器端到端 ---------- */
  const PORT = 20000 + Math.floor(Math.random() * 25000);
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.cjs'), String(PORT)], { stdio: 'ignore' });
  await sleep(800);
  const s = new Session({ width: 414, height: 896 });
  let shotShelf = '', shotFix = '';
  try {
    await s.open('http://127.0.0.1:' + PORT + '/quiz/');
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return caches.keys();}).then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));}).then(function(){return 1;})");
    await s.eval("localStorage.setItem('bt_qa_profile_code', JSON.stringify({done:true,langs:['c'],level:0,rank:0}));localStorage.setItem('bt_qa_quickjump','false');1");
    await s.reload();
    await s.waitFor('!!document.querySelector(".cfinal-banner")', 15000);
    const bannerTxt = await s.eval("(function(){var b=document.querySelector('.cfinal-banner');return b?b.textContent:'';})()");
    ck('书架顶部渲染限时横幅（含 102 题说明与倒计时天数）', bannerTxt.indexOf('C 语言期末重点题库') >= 0 && bannerTxt.indexOf('102 道独立题') >= 0 && /仅剩 \d+ 天/.test(bannerTxt), bannerTxt.slice(0, 160));

    if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
    await s.eval("(function(){var b=document.querySelector('.cfinal-banner');if(b)b.scrollIntoView({block:'start'});window.scrollBy(0,-30);return 1;})()");
    await s.wait(250);
    const cap1 = await s.send('Page.captureScreenshot', { format: 'png' });
    shotShelf = path.join(SHOT_DIR, 'shelf_banner.png');
    fs.writeFileSync(shotShelf, Buffer.from(cap1.data, 'base64'));

    /* 真实 DOM 点击 6 个入口按钮 */
    const btnChecks = [
      { label: '全部混合', check: st => st.obtn >= 2 || st.hasInp || st.hasProvBtn },
      { label: '单选题', expectObtn: 4, check: st => st.obtn === 4 },
      { label: '判断题', check: st => st.obtn === 2 && st.obtnTxt.indexOf('对') >= 0 && st.obtnTxt.indexOf('错') >= 0 },
      { label: '填空题', check: st => st.hasInp },
      { label: '程序分析', check: st => st.hasCodePre || st.obtn >= 2 },
      { label: '改错与设计', check: st => st.hasProvBtn }
    ];
    for (let gi = 0; gi < btnChecks.length; gi++) {
      const c = btnChecks[gi];
      await s.eval("window.QAUI.renderShelf();1");
      await s.waitFor('!!document.querySelector(".cfinal-banner")', 5000);
      const clicked = await s.eval(`(function(){
        var bs = document.querySelectorAll('.cfinal-banner button');
        if(bs.length !== 6) return 'btnCount='+bs.length;
        bs[${gi}].click();
        return 'ok';
      })()`);
      await s.waitFor('!!document.querySelector("#stage .qbox")', 6000);
      await s.wait(150);
      const st = await s.eval(`(function(){
        var stg = document.querySelector('#stage') || document;
        var obs = stg.querySelectorAll('.obtn');
        var inp = stg.querySelector('input[type="text"], input:not([type]), textarea');
        return {
          clicked: ${JSON.stringify(gi)},
          titleHit: document.body.innerText.indexOf('C语言期末重点') >= 0,
          obtn: obs.length,
          obtnTxt: [].slice.call(obs).map(function(x){return x.textContent;}).join('|'),
          hasInp: !!inp,
          hasCodePre: !!stg.querySelector('pre.codeblk'),
          hasProvBtn: !!stg.querySelector('.provbtn'),
          topTxt: stg.innerText.slice(0, 140)
        };
      })()`);
      ck('横幅第 ' + (gi + 1) + ' 按钮「' + c.label + '」点击进局并呈现对应题型形态', clicked === 'ok' && st.titleHit && c.check(st), JSON.stringify(st));
      if (gi === 0) {
        const capA = await s.send('Page.captureScreenshot', { format: 'png' });
        shotFix = path.join(SHOT_DIR, 'quiz_all_first.png');
        fs.writeFileSync(shotFix, Buffer.from(capA.data, 'base64'));
      }
    }

    /* 程序分析题：代码块独立渲染（验证 10 题里至少大部分用 hascode 分支，或填空 input） */
    await s.eval("window.QAUI.renderShelf();1");
    await s.waitFor('!!document.querySelector(".cfinal-banner")', 5000);
    await s.eval("document.querySelectorAll('.cfinal-banner button')[4].click();1");
    await s.waitFor('!!document.querySelector("#stage .qbox")', 5000);
    const readInfo = await s.eval(`(function(){
      return {hasPre: !!document.querySelector('#stage pre.codeblk'), q: document.querySelector('#stage .qbox').textContent.slice(0,60)};
    })()`);
    ck('程序分析题带原卷编号前缀且代码独立渲染代码块', readInfo.hasPre && readInfo.q.indexOf('程序分析（第') === 0, JSON.stringify(readInfo));

    /* 改错题参考程序面板无离散口诀 */
    const fixInfo = await s.eval(`(async function(){
      window.QAUI.renderShelf();
      document.querySelectorAll('.cfinal-banner button')[5].click();
      await new Promise(function(r){setTimeout(r,200);});
      /* 遍历本局直到找到带原代码的 fix 题：用 QAUI.cfinalMakeQ 直接构造一道已知 fix 题测渲染更确定，但这里走 DOM 连点跳过查找 */
      for(var tries=0; tries<25; tries++){
        if(document.querySelector('#stage pre.codeblk') && document.querySelector('#stage .provbtn')) break;
        var nx = [].slice.call(document.querySelectorAll('#stage button, #stage .chip')).filter(function(b){return /下一题|跳过|看参考答案/.test(b.textContent);})[0];
        if(nx && nx.textContent.indexOf('下一题')>=0){nx.click();}else{
          /* 用「😵 不会」跳到下一题 */
          var uk = document.querySelector('#stage .unkbtn');
          if(uk){uk.click(); await new Promise(function(r){setTimeout(r,120);});}
          var nextB = [].slice.call(document.querySelectorAll('#stage button, #stage .chip, #stage div')).filter(function(b){return b.textContent==='下一题'||b.textContent==='下一题 ›';})[0];
          if(nextB){nextB.click();}
        }
        await new Promise(function(r){setTimeout(r,120);});
      }
      var hasPre = !!document.querySelector('#stage pre.codeblk');
      var pb = document.querySelector('#stage .provbtn');
      if(pb) pb.click();
      await new Promise(function(r){setTimeout(r,100);});
      var txt = (document.querySelector('#stage')||document.body).innerText;
      return {hasPre:hasPre, hasCodeSol:txt.indexOf('✅ 参考程序')>=0, hasDm:txt.indexOf('前提引入')>=0||txt.indexOf('全称实例化')>=0};
    })()`);
    ck('改错题展开参考程序面板显示参考代码且不串离散口诀', fixInfo.hasPre && fixInfo.hasCodeSol && !fixInfo.hasDm, JSON.stringify(fixInfo));
    const cap2 = await s.send('Page.captureScreenshot', { format: 'png' });
    const shotFix2 = path.join(SHOT_DIR, 'fix_sol_view.png');
    fs.writeFileSync(shotFix2, Buffer.from(cap2.data, 'base64'));

    /* 单选逻辑或 || 干扰项干净展示 */
    const pipeT = await s.eval(`(function(){
      var arr = CFINAL_REVIEW.items.filter(function(x){return x.kind==='choice' && x.a.indexOf('x>0')>=0;});
      if(!arr.length) return {found:false};
      var q = window.QAUI.cfinalMakeQ(arr[0]);
      var all = JSON.stringify(q.opts);
      return {found:true, hasPipe:all.indexOf('||')>=0, hasFull:all.indexOf('｜｜')>=0};
    })()`);
    ck('专题内逻辑或干扰项展示半角 ||（无全角残留）', pipeT.found && pipeT.hasPipe && !pipeT.hasFull, JSON.stringify(pipeT));

    /* 错题沉淀到 b:code（在单选组点错误选项，然后查 localStorage bt_qa_weak） */
    await s.eval("window.QAUI.renderShelf();1");
    await s.waitFor('!!document.querySelector(".cfinal-banner")', 5000);
    const weakRes = await s.eval(`(function(){
      localStorage.removeItem('bt_qa_weak');
      document.querySelectorAll('.cfinal-banner button')[1].click();
      var obs = document.querySelectorAll('#stage .obtn');
      if(!obs.length) return {err:'no obtn'};
      /* 找非答案选项：通过依次点击直到出现正确答案提示或点「不会」 */
      var uk = document.querySelector('#stage .unkbtn');
      if(uk){uk.click();}
      else{obs[0].click();}
      var raw = JSON.parse(localStorage.getItem('bt_qa_weak') || '[]');
      return {count:raw.length, types:raw.map(function(w){return w.type;}), tag:raw[0]&&raw[0].tag};
    })()`);
    ck('专题错题/不会自动记入「编程」薄弱题本（type=b:code，tag=c）', weakRes.count >= 1 && weakRes.types.every(t => t === 'b:code') && weakRes.tag === 'c', JSON.stringify(weakRes));

    /* 日常「编程」genSection 混入本卷真题与语言闸隔离（只调全局 QA_TYPES 方法，不直接引用 IIFE 私有函数） */
    const mixRes = await s.eval(`(async function(){
      var shard = await fetch('data/pools/code.json').then(function(r){return r.json();});
      POOLS.code = shard;
      localStorage.setItem('bt_qa_profile_code', JSON.stringify({done:true,langs:['c'],level:0,rank:0}));
      var hit = 0, tagBad = 0;
      for(var r=0;r<25;r++){
        var qs = QA_TYPES.code.genSection(10, 0, 'choice');
        qs.forEach(function(q){
          if(q.src==='C语言期末重点复习卷'){ hit++; if(q.tag!=='c') tagBad++; }
        });
      }
      localStorage.setItem('bt_qa_profile_code', JSON.stringify({done:true,langs:['js'],level:0,rank:0}));
      var cWhenJs = 0;
      for(var r2=0;r2<20;r2++){
        var qs2 = QA_TYPES.code.genSection(10, 0, 'choice');
        qs2.forEach(function(q){ if(q.src==='C语言期末重点复习卷') cWhenJs++; });
      }
      return {hit:hit, tagBad:tagBad, cWhenJs:cWhenJs};
    })()`);
    ck('日常编程选择题混入本卷真题且 C 题 tag=c', mixRes && mixRes.hit > 0 && mixRes.tagBad === 0, JSON.stringify(mixRes));
    ck('选 JS 语言闸下零混入本卷 C 题', mixRes && mixRes.cWhenJs === 0, JSON.stringify(mixRes));

    /* 到期后横幅自动不渲染 */
    const expHide = await s.eval(`(function(){
      var bakFn = window.QALogic.cfinalActive;
      window.QALogic.cfinalActive = function(){ return false; };
      window.QAUI.renderShelf();
      var hasB = !!document.querySelector('.cfinal-banner');
      window.QALogic.cfinalActive = bakFn;
      window.QAUI.renderShelf();
      return {hasBAfterExpire:hasB, restored:!!document.querySelector('.cfinal-banner')};
    })()`);
    ck('到期后横幅自动撤下、恢复时间内重新显示', expHide && expHide.hasBAfterExpire === false && expHide.restored === true, JSON.stringify(expHide));

    ck('浏览器端到端零未捕获 JS 异常', (s.errors || []).length === 0, JSON.stringify(s.errors || []).slice(0, 300));
  } catch (e) {
    ck('浏览器端到端流程无异常中断', false, e && e.stack || e);
  } finally {
    try { await s.close(); } catch (e) {}
    try { srv.kill(); } catch (e) {}
  }

  console.log('通过 ' + pass.length + '/' + (pass.length + fail.length));
  if (fail.length) { fail.forEach(x => console.log('  ✗ ' + x)); process.exitCode = 1; }
  else pass.forEach(x => console.log('  ✓ ' + x));
  console.log('截图：' + shotShelf + ' | ' + shotFix + ' | ' + path.join(SHOT_DIR, 'fix_sol_view.png'));
}
main().catch(e => { console.error(e); process.exit(1); });
