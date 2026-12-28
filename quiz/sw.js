/* =============================================================
   知识问答 · Service Worker
   -------------------------------------------------------------
   目标：首次联网打开后，断网也能直接从浏览器 / 主屏图标打开使用。

   策略
   - install ：预缓存应用外壳（页面、manifest、图标、可用音频），skipWaiting
   - activate：删除旧版本缓存，clients.claim 立即接管
   - fetch   ：仅处理同源 GET
       · 页面导航   → 缓存优先（命中即回，同时后台静默更新）
       · 静态资源   → 缓存优先（index.html / manifest / icons / audio）
       · 外部 API   → 完全不拦（opentdb、百度、AI 端点直连网络）
   升级
   - VERSION 由 .build/build.js 依据 index.html 内容自动生成（quiz-<内容哈希>），
     不要手工改；产物一变缓存名就变，旧缓存会在 activate 里被清掉。
   ============================================================= */

var VERSION = 'quiz-e98c2468d1';
var CACHE = VERSION;
var BASE = self.registration ? self.registration.scope : self.location.href.replace(/sw\.js.*$/, '');

/* 应用外壳：必须缓存成功 */
var CORE = ['./', './index.html', './manifest.json', './icons/icon-192.png', './icons/icon-512.png',
  './data/exams.json', './data/assistant.json', './data/course_circuit.json', './data/course_code.json', './data/course_de.json',
  './data/pools/index.json',
  './data/pools/animals.json', './data/pools/astronomy.json', './data/pools/circuit.json',
  './data/pools/code.json', './data/pools/common.json', './data/pools/de.json', './data/pools/dm.json',
  './data/pools/english.json', './data/pools/food.json', './data/pools/geo.json', './data/pools/history.json',
  './data/pools/literature.json', './data/pools/prob.json', './data/pools/science.json', './data/pools/sports.json'];

/* 音频可选：按「基名 + 扩展名链」探测，哪个存在缓存哪个；超过上限跳过 */
var AUDIO_BASES = ['./audio/flower-dance', './audio/windy-hill', './audio/summer', './audio/luv-letter', './audio/canon'];
var AUDIO_EXTS = ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'aac'];
var AUDIO_MAX_BYTES = 60 * 1024 * 1024;
/* 安装阶段只预热「小文件」：4~5MB 的整首 BGM 也等用户真的点了播放再缓存
   （audioFirst 会把 ≤60MB 的都存下来），避免首次打开就偷跑十几 MB 流量。 */
var AUDIO_WARM_MAX = 2 * 1024 * 1024;
var AUDIO_RE = /\.(mp3|m4a|aac|ogg|oga|wav|flac|opus)$/i;

function abs(p) {
  try { return new URL(p, BASE).href; } catch (e) { return p; }
}

/* 安装兜底超时：宁可这次装失败（下次访问自动重试），也不要永远卡在 installing */
function withTimeout(p, ms) {
  return Promise.race([p, new Promise(function (_, rej) {
    setTimeout(function () { rej(new Error('quiz sw: install timeout')); }, ms);
  })]);
}

/* ---------------- install ---------------- */
self.addEventListener('install', function (event) {
  event.waitUntil(withTimeout((async function () {
    var cache = await caches.open(CACHE);
    var mandatory = [abs('./'), abs('./index.html')];
    var rest = CORE.slice(2).map(abs);

    // 逐个抓取：任何一个失败都不该让整次安装崩掉
    async function grab(u) {
      try {
        var res = await fetch(new Request(u, { cache: 'reload' }));
        if (res && res.ok) await cache.put(u, res.clone());
        return res && res.ok;
      } catch (e) { return false; }
    }

    var shellOK = false;
    for (var i = 0; i < mandatory.length; i++) {
      if (await grab(mandatory[i])) shellOK = true;
    }
    // 其余外壳并发抓（串行在冷 CDN 上要 8~10s，并发能压到 2~3s）
    await Promise.all(rest.map(grab));

    // 可选音频：按「基名+扩展名」探测，最多给它 8s；没下完的曲子首次播放时由 audioFirst 补缓存
    await Promise.race([
      Promise.all(AUDIO_BASES.map(function (base) { return warmAudio(cache, base); })),
      new Promise(function (res) { setTimeout(res, 8000); })
    ]);

    if (!shellOK) throw new Error('quiz sw: precache shell failed');
    await self.skipWaiting();
  })(), 30000));
});

/* 逐个扩展名试，命中就缓存并停手（26MB flac / 54MB wav 也能进缓存，但绝不拖垮安装） */
async function warmAudio(cache, base) {
  for (var k = 0; k < AUDIO_EXTS.length; k++) {
    var u = abs(base + '.' + AUDIO_EXTS[k]);
    try {
      var head = await fetch(new Request(u, { method: 'HEAD', cache: 'no-store' }));
      if (!head || !head.ok) continue;
      var len = parseInt(head.headers.get('content-length') || '0', 10);
      if (!len || len > AUDIO_WARM_MAX) return;
      var r = await fetch(new Request(u, { cache: 'reload' }));
      if (r && r.ok) await cache.put(u, r.clone());
      return;
    } catch (e) { /* 该扩展名不存在，试下一个 */ }
  }
}

/* ---------------- activate ---------------- */
self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (k) {
      // 只清理本应用命名空间下的旧版本，别动同域其它应用（ming-games 大厅等）的缓存
      if (k !== CACHE && k.indexOf('quiz-') === 0) return caches.delete(k);
      return null;
    }));
    await self.clients.claim();
  })());
});

/* ---------------- 工具 ---------------- */
async function cacheFirst(request) {
  var cache = await caches.open(CACHE);
  var hit = await cache.match(request, { ignoreSearch: false });
  if (hit) return hit;
  try {
    var res = await fetch(request);
    if (res && res.ok && res.type === 'basic') cache.put(request, res.clone()).catch(function () {});
    return res;
  } catch (e) {
    // 断网且没缓存：页面导航退回外壳，其余如实失败
    if (request.mode === 'navigate') {
      var shell = (await cache.match(abs('./index.html'))) || (await cache.match(abs('./')));
      if (shell) return shell;
    }
    throw e;
  }
}

async function navFirst(request) {
  var cache = await caches.open(CACHE);
  var hit = (await cache.match(request)) ||
            (await cache.match(abs('./index.html'))) ||
            (await cache.match(abs('./')));
  if (hit) {
    // 命中即回（离线必须秒开）；同时后台静默拉新，下次打开就是最新版
    fetch(request).then(function (res) {
      if (res && res.ok && res.type === 'basic') cache.put(request, res.clone()).catch(function () {});
    }).catch(function () {});
    return hit;
  }
  try {
    var res = await fetch(request);
    if (res && res.ok && res.type === 'basic') cache.put(request, res.clone()).catch(function () {});
    return res;
  } catch (e) {
    var shell = await cache.match(abs('./index.html'));
    if (shell) return shell;
    throw e;
  }
}

async function audioFirst(request) {
  var cache = await caches.open(CACHE);
  var hit = await cache.match(request);
  if (hit) return hit;
  var res = await fetch(request);
  try {
    var len = parseInt(res.headers.get('content-length') || '0', 10);
    if (res.ok && res.type === 'basic' && len <= AUDIO_MAX_BYTES) {
      await cache.put(request, res.clone());
    }
  } catch (e) { /* 不缓存也不影响播放 */ }
  return res;
}

/* ---------------- fetch ---------------- */
self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (e) { return; }

  // 外部 API（opentdb / allorigins / 百度 / AI 端点）：不缓存、不拦截，直接走网络
  if (url.origin !== self.location.origin) return;
  // 只接管本应用目录（/quiz/），同域大厅等其它页面不碰
  if (url.href.indexOf(BASE) !== 0) return;
  // 音频分段请求（Range）不能进 Cache，交给浏览器
  if (req.headers.get('range')) return;

  if (AUDIO_RE.test(url.pathname)) { event.respondWith(audioFirst(req)); return; }
  if (req.mode === 'navigate') { event.respondWith(navFirst(req)); return; }
  event.respondWith(cacheFirst(req));
});

/* ---------------- 消息 ---------------- */
self.addEventListener('message', function (event) {
  var data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'CLEAR_CACHE') {
    event.waitUntil(caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return k.indexOf('quiz-') === 0 ? caches.delete(k) : null; }));
    }));
  }
});
