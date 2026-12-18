/* 账号系统本地联调：静态 + API 二合一（仅 127.0.0.1，供 UI 探针与手工试用）。 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');

const DOC_ROOT = path.resolve(__dirname, '..', '..');
const BACKEND_SRC = path.resolve(DOC_ROOT, 'functions', 'quiz', 'api', '[[route]].js');

function fakeD1Create() {
  const users = new Map();
  const sessions = new Map();
  const syncData = new Map();
  const aiCache = new Map();
  function norm(sql) { return String(sql || '').replace(/\s+/g, ' ').trim(); }
  function rowToResult(row) { return row ? Object.assign({}, row) : null; }
  const db = {
    prepare(sql) {
      const n = norm(sql);
      let mode = null;
      if (n === 'CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL, rcode_hash TEXT NOT NULL, created_at INTEGER NOT NULL);') mode = 'create_users';
      else if (n === 'CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);') mode = 'create_sessions';
      else if (n === 'CREATE TABLE IF NOT EXISTS sync_data (username TEXT PRIMARY KEY, payload TEXT NOT NULL, rev INTEGER NOT NULL, updated_at INTEGER NOT NULL);') mode = 'create_sync';
      else if (n === 'INSERT INTO users (username, salt, hash, rcode_hash, created_at) VALUES (?, ?, ?, ?, ?)') mode = 'insert_user';
      else if (n === 'SELECT username, salt, hash, rcode_hash FROM users WHERE username = ?') mode = 'select_user';
      else if (n === 'UPDATE users SET salt = ?, hash = ?, rcode_hash = ? WHERE username = ?') mode = 'update_user';
      else if (n === 'INSERT INTO sessions (token_hash, username, created_at, expires_at) VALUES (?, ?, ?, ?)') mode = 'insert_session';
      else if (n === 'SELECT username, expires_at FROM sessions WHERE token_hash = ?') mode = 'select_session';
      else if (n === 'DELETE FROM sessions WHERE token_hash = ?') mode = 'delete_session_token';
      else if (n === 'DELETE FROM sessions WHERE username = ?') mode = 'delete_session_user';
      else if (n === 'SELECT payload, rev, updated_at FROM sync_data WHERE username = ?') mode = 'select_sync';
      else if (n === 'INSERT INTO sync_data (username, payload, rev, updated_at) VALUES (?, ?, ?, ?)') mode = 'insert_sync';
      else if (n === 'UPDATE sync_data SET payload = ?, rev = ?, updated_at = ? WHERE username = ?') mode = 'update_sync';
      else if (n === 'SELECT neurons, calls FROM ai_usage WHERE day = ?') mode = 'select_ai_usage';
      else if (n === 'INSERT INTO ai_usage (day, neurons, calls) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET neurons = neurons + ?, calls = calls + ?') mode = 'insert_ai_usage';
      else if (n === 'SELECT payload, created_at FROM ai_cache WHERE hash = ?') mode = 'select_ai_cache';
      else if (n === 'INSERT INTO ai_cache (hash, payload, created_at) VALUES (?, ?, ?) ON CONFLICT(hash) DO UPDATE SET payload = ?, created_at = ?') mode = 'insert_ai_cache';
      else if (n === 'INSERT INTO ai_logs (ts, task, provider, model, ms, ok, err, in_tok, out_tok) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)') mode = 'insert_ai_logs';
      else throw new Error('D1_ERROR: unsupported SQL: ' + n);
      let bound = [];
      const handle = {
        bind(...args) { bound = args; return handle; },
        async first() {
          if (mode === 'select_user') return rowToResult(users.get(bound[0]));
          if (mode === 'select_session') return rowToResult(sessions.get(bound[0]));
          if (mode === 'select_sync') return rowToResult(syncData.get(bound[0]));
          if (mode === 'select_ai_usage') return null;
          if (mode === 'select_ai_cache') return rowToResult(aiCache.get(bound[0]));
          return null;
        },
        async run() {
          if (mode === 'create_users' || mode === 'create_sessions' || mode === 'create_sync') return { success: true, meta: { changes: 0 } };
          if (mode === 'insert_user') {
            if (users.has(bound[0])) throw new Error('D1_ERROR: UNIQUE constraint failed: users.username');
            users.set(bound[0], { username: bound[0], salt: bound[1], hash: bound[2], rcode_hash: bound[3], created_at: bound[4] });
            return { success: true, meta: { changes: 1 } };
          }
          if (mode === 'update_user') { const u = users.get(bound[3]); if (u) { u.salt = bound[0]; u.hash = bound[1]; u.rcode_hash = bound[2]; } return { success: true, meta: { changes: 1 } }; }
          if (mode === 'insert_session') { sessions.set(bound[0], { token_hash: bound[0], username: bound[1], created_at: bound[2], expires_at: bound[3] }); return { success: true, meta: { changes: 1 } }; }
          if (mode === 'delete_session_token') { const existed = sessions.delete(bound[0]); return { success: true, meta: { changes: existed ? 1 : 0 } }; }
          if (mode === 'delete_session_user') { let n = 0; for (const [k, v] of sessions) { if (v.username === bound[0]) { sessions.delete(k); n++; } } return { success: true, meta: { changes: n } }; }
          if (mode === 'insert_sync') { syncData.set(bound[0], { username: bound[0], payload: bound[1], rev: bound[2], updated_at: bound[3] }); return { success: true, meta: { changes: 1 } }; }
          if (mode === 'update_sync') { const r = syncData.get(bound[3]); if (r) { r.payload = bound[0]; r.rev = bound[1]; r.updated_at = bound[2]; } return { success: true, meta: { changes: 1 } }; }
          if (mode === 'insert_ai_usage') return { success: true, meta: { changes: 1 } };
          if (mode === 'insert_ai_cache') { aiCache.set(bound[0], { hash: bound[0], payload: bound[1], created_at: bound[2] }); return { success: true, meta: { changes: 1 } }; }
          if (mode === 'insert_ai_logs') return { success: true, meta: { changes: 1 } };
          return { success: true, meta: { changes: 0 } };
        },
        async all() { return { success: true, results: [] }; }
      };
      return handle;
    }
  };
  db._dump = function () { return { users, sessions, syncData }; };
  return db;
}

function fakeAICreate() {
  return {
    async run(model, input) {
      const msgs = (input && input.messages) || [];
      const last = String((msgs[msgs.length - 1] || {}).content || '');
      if (/连接成功/.test(last)) return { response: '连接成功', usage: { total_tokens: 8 } };
      const rows = [];
      for (let i = 1; i <= 12; i++) {
        rows.push({ q: '【模拟】第 ' + i + ' 道测试题？', a: 'A', opts: ['A', 'B', 'C', 'D'], exp: '模拟解析', src: '模拟' });
      }
      return { response: JSON.stringify(rows), usage: { total_tokens: 320 } };
    }
  };
}

let backendPromise = null;
function loadBackend() {
  if (backendPromise) return backendPromise;
  backendPromise = (async () => {
    let src = fs.readFileSync(BACKEND_SRC, 'utf8');
    const tmp = path.join(os.tmpdir(), 'acct_' + process.pid + '_' + Math.floor(Math.random() * 1e9) + '.mjs');
    fs.writeFileSync(tmp, src, 'utf8');
    const mod = await import(pathToFileURL(tmp).href);
    try { fs.unlinkSync(tmp); } catch (e) {}
    return mod;
  })();
  return backendPromise;
}

function contentTypeOf(file) {
  const ext = path.extname(file).toLowerCase();
  const map = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
  return map[ext] || 'application/octet-stream';
}

function start(port) {
  return new Promise((resolve) => {
    const fakeD1 = fakeD1Create();
    const fakeAI = fakeAICreate();
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1:' + port);
        let pathname = decodeURIComponent(url.pathname);
        if (pathname.startsWith('/quiz/api')) {
          const mod = await loadBackend();
          const chunks = [];
          req.on('data', (c) => chunks.push(c));
          req.on('end', async () => {
            const raw = Buffer.concat(chunks);
            const headers = { 'content-type': req.headers['content-type'] || 'application/json' };
            if (req.headers.authorization) headers.authorization = req.headers.authorization;
            const proxyReq = new Request('http://127.0.0.1:' + port + req.url, {
              method: req.method,
              headers: headers,
              body: (req.method === 'GET' || req.method === 'HEAD') ? undefined : raw
            });
            const out = await mod.onRequest({ request: proxyReq, env: { DB: fakeD1, AI: fakeAI } });
            const body = Buffer.from(await out.arrayBuffer());
            res.writeHead(out.status, { 'content-type': out.headers.get('content-type') || 'application/json', 'cache-control': 'no-store', 'content-length': body.length });
            res.end(body);
          });
          return;
        }
        if (pathname === '/quiz/' || pathname === '/quiz') pathname = '/quiz/index.html';
        const rel = pathname.replace(/^\//, '');
        const file = path.resolve(DOC_ROOT, rel);
        if (!file.startsWith(DOC_ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('Not found'); return; }
        const buf = fs.readFileSync(file);
        res.writeHead(200, { 'content-type': contentTypeOf(file), 'cache-control': 'no-store', 'content-length': buf.length });
        res.end(buf);
      } catch (e) {
        try { res.writeHead(500); res.end('SERVER'); } catch (e2) {}
      }
    });
    server.listen(port, '127.0.0.1', () => resolve({ server, port, fakeD1 }));
  });
}

module.exports = { start, fakeD1Create };
if (require.main === module) { start(Number(process.argv[2]) || 8850).then((r) => console.log('mock_api on http://127.0.0.1:' + r.port)); }
