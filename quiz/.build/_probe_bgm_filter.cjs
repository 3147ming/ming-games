/* BGM 列表过滤探针：没有音频文件的默认曲目（Summer / Luv Letter / 卡农）不应挂在曲目列表里。
   真实页面：打开 🎵 面板 → 轮询 #mtrackList 的行数与文本，断言 2 秒内只剩「内置轻音乐 + 有文件的两首」，
   并且不出现「文件缺失」红字、不点播放也不会报错。 */
const { spawn } = require('child_process');
const path = require('path');
const { Session, sleep } = require('./cdp.cjs');

const PORT = 8875;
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
    /* 清 SW / 缓存，确保测的是当前产物而不是旧版本 */
    await s.eval("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister();}));}).then(function(){return caches.keys();}).then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));}).then(function(){return 1;})");
    await s.reload();
    await s.waitFor('!!document.querySelector(".book")', 12000);
    await s.eval('window.confirm=function(){return true;};window.alert=function(){};1');

    await s.eval("(function(){var b=document.getElementById('musicBtn');if(b){b.click();return 1;}return 0;})()");
    await s.waitFor('!!document.querySelector("#mtrackList")', 8000);

    const snap = () => s.eval("(function(){var box=document.querySelector('#mtrackList');if(!box)return '{}';" +
      "var rows=[].slice.call(box.children).map(function(r){return r.textContent.replace(/\\s+/g,' ').trim();});" +
      "var err=(document.getElementById('mpErr')||{}).textContent||'';" +
      "return JSON.stringify({rows:rows,err:err});})()");

    const timeline = [];
    for (const ms of [0, 300, 900, 1600, 2400]) {
      if (ms) await sleep(ms === 300 ? 300 : (ms - timeline[timeline.length - 1].t));
      const st = JSON.parse(await snap());
      timeline.push({ t: ms, n: st.rows.length, txt: st.rows.join(' / '), err: st.err });
    }

    const last = timeline[timeline.length - 1];
    ck('面板打开 2.4s 内曲目列表只剩 3 项（内置 + 有文件的两首）', last.n === 3, 'n=' + last.n + ' | ' + last.txt);
    ck('列表里没有 Summer / Luv Letter / 卡农', !/Summer|Luv Letter|卡农/.test(last.txt), last.txt);
    ck('列表保留 内置轻音乐 + Flower Dance + Windy Hill',
      /内置轻音乐/.test(last.txt) && /Flower Dance/.test(last.txt) && /Windy Hill/.test(last.txt), last.txt);
    ck('面板不显示「文件缺失」红字', !/文件缺失/.test(String(last.err)), String(last.err));
    ck('打开面板时没有提前挂出无文件的曲目（第一帧就干净）', timeline[0].n === 3, '第一帧 n=' + timeline[0].n + ' | ' + timeline[0].txt);
    ck('运行期无 JS 异常', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
  } catch (e) {
    fail.push('运行异常 :: ' + (e && e.message));
  } finally {
    try { await s.close(); } catch (e) {}
    if (srv) srv.kill();
  }
  console.log('=== BGM 曲目过滤探针：' + pass.length + '/' + (pass.length + fail.length) + ' ===');
  pass.forEach(p => console.log('  ✓ ' + p));
  fail.forEach(f => console.log('  ✗ ' + f));
  process.exit(fail.length ? 1 : 0);
})();
