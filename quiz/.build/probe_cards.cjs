/* 批次十 A3 考前速览卡探针：node .build/probe_cards.cjs
   数据约束（JSON/条数/字段/标签/常量/唯一性）+ 真实页面渲染（CDP）。 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Session, sleep } = require('./cdp.cjs');
const ROOT = path.resolve(__dirname, '..');
const PORT = 8941, CDP = 9441;
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cards.json'), 'utf8'));
const pool = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/pools.json'), 'utf8'));
const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e ? ' :: ' + e : '')); }

const WANT = {dm: 40, circuit: 40, prob: 30, de: 30};
ck('cards.json 可解析为对象', !!data && typeof data === 'object');
Object.keys(WANT).forEach(s => ck('科目 ' + s + ' 条数=' + WANT[s], Array.isArray(data[s]) && data[s].length === WANT[s], String((data[s] || []).length)));
const tagSets = {};
Object.keys(WANT).forEach(s => {
  const set = new Set();
  Object.keys(pool[s]).forEach(lv => pool[s][lv].forEach(it => set.add(it[2])));
  tagSets[s] = set;
});
let badField = 0, badTag = 0, short = 0;
const titles = new Set(); let dupTitle = 0;
Object.keys(WANT).forEach(s => (data[s] || []).forEach(c => {
  if (!c || !c.t || !c.b || !c.tag || !c.src) badField++;
  if (c && c.tag && !tagSets[s].has(c.tag)) badTag++;
  if (c && String(c.b).length < 20) short++;
  if (c && c.t) { if (titles.has(s + ':' + c.t)) dupTitle++; titles.add(s + ':' + c.t); }
}));
ck('每条 t/b/tag/src 均非空', badField === 0, String(badField));
ck('每条 tag 命中对应科目已有标签集合', badTag === 0, String(badTag));
ck('要点长度均不少于 20 字', short === 0, String(short));
ck('同科目卡片标题无重复', dupTitle === 0, String(dupTitle));
const circuitText = (data.circuit || []).map(c => c.b).join('\n');
['0.45U2', '0.9U2', '1.2U2'].forEach(k => ck('关键常量抽查 ' + k, circuitText.includes(k)));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
ck('产物已注入 CARDS_DATA', html.indexOf('var CARDS_DATA=') >= 0 && html.indexOf('📌 考前速览') >= 0);

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.cjs'), String(PORT)], { stdio: 'ignore' });
  await sleep(700);
  const s = new Session({ width: 414, height: 896, port: CDP });
  try {
    await s.open('http://127.0.0.1:' + PORT + '/quiz/');
    await s.waitFor('!!document.querySelector(".book")', 15000);
    await s.eval('localStorage.clear();ExamUI.reset();ExamUI.goto("home");1');
    /* B1/B2 后考试首页先出壳、数据（含四科题量）异步到齐再渲染 tile：
       断言必须等 tile 真出现，否则会读到半渲状态 */
    const tilesOK = await s.waitFor("document.querySelectorAll('#exam .ex-tile').length>0", 8000);
    ck('首页含「📌 考前速览」入口', tilesOK && await s.eval("Array.from(document.querySelectorAll('#exam .ex-tile b')).some(x=>x.textContent.indexOf('考前速览')>=0)"));
    await s.eval("Array.from(document.querySelectorAll('#exam .ex-tile')).find(x=>x.textContent.indexOf('考前速览')>=0).click();1");
    ck('点击进入速览视图', await s.eval("ExamUI.getState().view==='cram' && !!document.querySelector('#exam .ex-cram')"));
    const subjLabels = {dm: '离散数学', circuit: '电路与模拟电子', prob: '概率论与数理统计', de: '数字电子技术'};
    for (const subj of Object.keys(WANT)) {
      await s.eval('Array.from(document.querySelectorAll("#exam .ex-chip")).find(x=>x.textContent===' + JSON.stringify(subjLabels[subj]) + ').click();1');
      await sleep(40);
      const n = await s.eval("document.querySelectorAll('#exam .ex-cram-card').length");
      ck('页面渲染 ' + subj + ' 全部 ' + WANT[subj] + ' 条', n === WANT[subj], 'n=' + n);
    }
    await s.eval('Array.from(document.querySelectorAll("#exam .ex-chip")).find(x=>x.textContent===' + JSON.stringify(subjLabels.dm) + ').click();1');
    await s.eval('Array.from(document.querySelectorAll("#exam .ex-chip")).find(x=>x.textContent==="图论").click();1');
    const tn = await s.eval("document.querySelectorAll('#exam .ex-cram-card').length");
    ck('按知识点「图论」筛选生效', tn === 10, 'n=' + tn);
    const state = JSON.parse(await s.eval("JSON.stringify({hist:ExamUI.getState().histCount,wrong:ExamUI.getState().wrongCount,live:ExamUI.getState().live})"));
    ck('速览不参与计分与 SRS', state.hist === 0 && state.wrong === 0 && state.live === false, JSON.stringify(state));
    const errs = s.errors.filter(e => !/favicon|sw\.js|SW /i.test(e));
    ck('浏览全程无 JS 异常', errs.length === 0, errs.slice(0, 3).join(' | '));
    console.log('\n=== 考前速览卡探针：' + pass.length + '/' + (pass.length + fail.length) + ' 项通过 ===');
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
