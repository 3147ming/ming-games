/* 考试模式真实 UI 冒烟（CDP）：组卷 → 作答 → 批改 → 出分 → 11 视图 → 导出。 */
const { spawn } = require('child_process');
const path = require('path');
const { Session, sleep } = require('./cdp.cjs');
const PORT = 8937, CDP = 9437;
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e ? ' :: ' + e : '')); }
(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.cjs'), String(PORT)], { stdio: 'ignore' });
  await sleep(700);
  const s = new Session({ width: 414, height: 896, port: CDP });
  try {
    await s.open('http://127.0.0.1:' + PORT + '/quiz/');
    await s.eval('localStorage.clear();1');
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return 1;})");
    await s.eval("localStorage.setItem('bt_qa_quickjump','true');localStorage.setItem('bt_qa_onboard','done');1");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 15000);
    ck('运行时数据加载器已装配', await s.eval("typeof DataLoad==='object' && typeof DataLoad.ready==='function'"));
    await s.eval('DataLoad.ready().catch(function(){})');
    const dlOK = await s.waitFor('!!window.DataLoad && DataLoad.readyLoaded()', 15000);
    ck('外置课程与考试数据已到达', dlOK);
    ck('ExamCore 已装配', await s.eval("typeof ExamCore==='object' && typeof ExamCore.buildPaper==='function'"));
    ck('ExamUI API 已装配', await s.eval("typeof ExamUI==='object' && typeof ExamUI.startExam==='function'"));
    ck('考试与教材数据已装配', await s.eval("typeof EXAM_DATA==='object' && EXAM_DATA.subjects.de && EXAM_DATA.specs.std && COURSE_DATA.circuit && EXAM_TEXTBOOKS.books.length===6"));
    ck('顶栏有考试入口', await s.eval("!!document.getElementById('examBtn')"));
    await s.eval('ExamUI.reset();ExamUI.goto("home");1');
    ck('考试首页根节点', await s.eval("!!document.querySelector('#exam .ex-wrap.ex-home')"));
    const n = await s.eval("ExamUI.startExam({subj:'de',lessons:[],spec:'std'})");
    ck('标准卷返回 44 题', n === 44, 'n=' + n);
    const started = JSON.parse(await s.eval("JSON.stringify({total:ExamUI.getState().paper.total,view:ExamUI.getState().view,live:ExamUI.getState().live})"));
    ck('卷面 100 分并进答题页', started.total === 100 && started.view === 'paper', JSON.stringify(started));
    ck('开始即写 live 快照', started.live === true);
    await s.eval("(function(){ExamUI.getState().paper.items.forEach(function(it){ExamUI.answer(it.idx,it.a);});return 1;})()");
    ck('全部作答后无未答标记', await s.eval("document.querySelectorAll('#exam .ex-nav b:not(.done)').length===0"));
    await s.eval('ExamUI.submit();1');
    ck('交卷进批改页', await s.eval("ExamUI.getState().view==='grade' && !!document.querySelector('#exam .ex-grade')"));
    const essayN = await s.eval("ExamUI.getState().paper.items.filter(function(x){return x.type==='essay';}).length");
    ck('标准卷 4 道大题', essayN === 4, 'n=' + essayN);
    await s.eval("(function(){ExamUI.getState().paper.items.forEach(function(it){if(it.type==='essay')ExamUI.setEssayScore(it.idx,it.pts);});return 1;})()");
    const sum = JSON.parse(await s.eval('JSON.stringify(ExamUI.finish())'));
    ck('全对成绩 100 分', sum && sum.score === 100 && sum.pct === 100, JSON.stringify(sum && {score:sum.score,pct:sum.pct}));
    const done = JSON.parse(await s.eval("JSON.stringify({view:ExamUI.getState().view,hist:ExamUI.getState().histCount,wrong:ExamUI.getState().wrongCount,live:ExamUI.getState().live})"));
    ck('出分写一条历史并进 result', done.view === 'result' && done.hist === 1, JSON.stringify(done));
    ck('出分清 live 且错题数合法', done.live === false && done.wrong >= 0, JSON.stringify(done));
    await s.eval('ExamUI.finish();1');
    ck('finish 幂等不重复写历史', await s.eval('ExamUI.getState().histCount===1'));
    const tasks = JSON.parse(await s.eval('JSON.stringify(ExamUI.todayTasks())'));
    ck('todayTasks 返回卡片与错题数组', tasks && Array.isArray(tasks.cards) && Array.isArray(tasks.wrong), JSON.stringify(tasks));
    const png = await s.eval("(function(){try{return String(ExamUI.exportPaper('png')).slice(0,22);}catch(e){return 'ERR:'+e.message;}})()");
    ck('PNG 导出不抛错', /^data:image\/png;base64/.test(png), png);
    const sections = ['home','setup','paper','grade','result','wrong','cards','review','sprint','trend','scan'];
    for (const section of sections) {
      await s.eval('ExamUI.goto(' + JSON.stringify(section) + ');1');
      await sleep(60);
      ck('视图 ' + section + ' 根节点', await s.eval("!!document.querySelector('#exam .ex-wrap.ex-" + section + "')"));
      ck('视图 ' + section + ' 与其他三视图互斥', await s.eval("document.getElementById('exam').hidden===false && document.getElementById('shelf').hidden===true && document.getElementById('stage').hidden===true && document.getElementById('learn').hidden===true"));
    }
    await s.eval("document.getElementById('examBtn').click();1");
    ck('examBtn 点击回考试首页', await s.eval("ExamUI.getState().view==='home' && !!document.querySelector('#exam .ex-home')"));
    /* 批次十 A1/A2 真实 UI 冒烟 */
    await s.eval("ExamUI.startExam({subj:'de',lessons:[],spec:{name:'自定义卷',minutes:40,points:{choice:2},counts:{choice:{1:10,2:10,3:10}}}});1");
    const a1 = JSON.parse(await s.eval("JSON.stringify({n:ExamUI.getState().paper.items.length,total:ExamUI.getState().paper.total,cfg:JSON.parse(localStorage.getItem('bt_qa_exam_cfg')).spec})"));
    ck('A1 自定义卷 30 题 60 分且对象 spec 已持久化', a1.n === 30 && a1.total === 60 && typeof a1.cfg === 'object', JSON.stringify(a1));
    await s.eval('ExamUI.goto("setup");1');
    ck('A1 重进组卷页自定义卷回填', await s.eval("!!document.querySelector('#exam .ex-score-row') && document.body.textContent.indexOf('总分 60 分')>=0"));
    await s.eval("(function(){ExamUI.getState().paper.items.forEach(function(it){ExamUI.answer(it.idx,'__wrong__');});ExamUI.submit();ExamUI.finish();return 1;})()");
    ck('A2 有薄弱点时成绩单出现定向补练按钮', await s.eval("Array.from(document.querySelectorAll('#exam button')).some(b=>b.textContent.indexOf('针对薄弱点补练')>=0)"));
    await s.eval("Array.from(document.querySelectorAll('#exam button')).find(b=>b.textContent.indexOf('针对薄弱点补练')>=0).click();1");
    ck('A2 点击按钮生成定向卷且题目全属所选标签', await s.eval("(function(){var p=ExamUI.getState().paper;return !!(p.specMeta && p.specMeta.tags.length && p.items.every(function(i){return p.specMeta.tags.indexOf(i.tag)>=0;}));})()"), await s.eval('JSON.stringify({v:ExamUI.getState().view,tag:ExamUI.getState().paper.specMeta&&ExamUI.getState().paper.specMeta.tags,n:ExamUI.getState().paper.items.length})'));
    const errs = s.errors.filter(e => !/favicon|sw\.js|SW /i.test(e));
    ck('全流程无 JS 异常', errs.length === 0, errs.slice(0, 3).join(' | '));
    console.log('\n=== 考试模式 UI 探针：' + pass.length + '/' + (pass.length + fail.length) + ' 项通过 ===');
    pass.forEach(x => console.log('  ✓ ' + x));
    fail.forEach(x => console.log('  ✗ ' + x));
    if (fail.length) process.exitCode = 1;
  } catch (e) {
    console.log('  ✗ 测量异常：' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 6).join('\n'));
    process.exitCode = 1;
  } finally {
    await s.close(); srv.kill('SIGKILL');
  }
})();
