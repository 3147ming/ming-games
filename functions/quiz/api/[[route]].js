const PEPPER = 'ming-quiz-acct-pepper-v1';
const SESSION_MS = 30 * 24 * 3600 * 1000;
const MAX_PAYLOAD = 2000000;
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}
function hex(buf) {
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}
function randHex(nBytes) {
  return hex(crypto.getRandomValues(new Uint8Array(nBytes)));
}
async function sha256Hex(str) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return hex(digest);
}
function validUser(u) { return /^[A-Za-z0-9_]{3,20}$/.test(String(u || '')); }
function validPwd(p) { return typeof p === 'string' && p.length >= 6 && p.length <= 64; }
function normRecovery(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function genRecovery() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let code = '';
  for (let i = 0; i < 12; i++) code += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  return code.slice(0, 4) + '-' + code.slice(4, 8) + '-' + code.slice(8, 12);
}
async function auth(ctx) {
  const header = (ctx.request.headers.get('Authorization') || '');
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7);
  const tokenHash = await sha256Hex(token);
  const row = await ctx.env.DB.prepare('SELECT username, expires_at FROM sessions WHERE token_hash = ?').bind(tokenHash).first();
  if (!row) return null;
  if (Number(row.expires_at) <= Date.now()) {
    await ctx.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  return { u: row.username, tokenHash };
}
async function newSession(ctx, username) {
  const token = randHex(32);
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  await ctx.env.DB.prepare('INSERT INTO sessions (token_hash, username, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, username, now, now + SESSION_MS).run();
  return token;
}
async function readBody(request) {
  try {
    return await request.json();
  } catch (e) {
    return null;
  }
}

/* ================= 统一 AI 网关 =================
   前端只传「任务类型 + 逻辑模型名」，物理模型、参数、配额、缓存都在这里。
   换模型 / 加 provider 只改这张表，前端不用动。 */
/* gen 用非思考小模型：glm-4.7-flash 出 12 题必超 CF 30s 边缘超时（实测 503），
   llama-3.1-8b 出 12 题约 6.4s。quiz-fast 仍用于 judge/grade/chat 这类短输出。 */
const AI_TASKS = {
  // ping 只做探活，用非思考小模型，避免 max_tokens 被内部推理吃光导致 EMPTY
  ping:    { model: 'quiz-mini', max: 256,  temp: 0 },
  gen:     { model: 'quiz-mini', max: 4096, temp: 0.85 },
  judge:   { model: 'quiz-fast', max: 512,  temp: 0 },
  grade:   { model: 'quiz-fast', max: 768,  temp: 0 },
  explain: { model: 'quiz-fast', max: 1024, temp: 0.3 },
  chat:    { model: 'quiz-fast', max: 2048, temp: 0.5 }
};
const AI_MODELS = {
  'quiz-fast': { provider: 'workers-ai', id: '@cf/zai-org/glm-4.7-flash', inN: 5500, outN: 36364 },
  'quiz-mini': { provider: 'workers-ai', id: '@cf/meta/llama-3.1-8b-instruct-fp8-fast', inN: 4119, outN: 34868 },
  'quiz-pro':  { provider: 'workers-ai', id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', inN: 26668, outN: 204805 },
  /* 阶段二评测期专用，选型结束后删除 */
  'bench-oss120':  { provider: 'workers-ai', id: '@cf/openai/gpt-oss-120b', inN: 31818, outN: 68182 },
  'bench-dsflash': { provider: 'workers-ai', id: '@cf/deepseek-ai/deepseek-v4.1-flash-1214', inN: 27273, outN: 109091 },
  'bench-scout':   { provider: 'workers-ai', id: '@cf/meta/llama-4-scout-17b-16e-instruct', inN: 24545, outN: 77373 }
};
const AI_BENCH = ['bench-oss120','bench-dsflash','bench-scout'];
const AI_DAILY = 10000;
const AI_SAFE = 9000;
const AI_CACHE_TTL = 24 * 3600 * 1000;
const AI_CACHEABLE = { gen: 1, explain: 1 };

function aiDay() { return new Date().toISOString().slice(0, 10); }
function aiTok(s) { return Math.max(1, Math.ceil(String(s == null ? '' : s).length / 2)); }
function aiNeurons(m, inTok, outTok) { return Math.round(inTok / 1e6 * m.inN + outTok / 1e6 * m.outN); }

async function aiUsage(env) {
  try {
    const row = await env.DB.prepare('SELECT neurons, calls FROM ai_usage WHERE day = ?').bind(aiDay()).first();
    return { neurons: Number((row && row.neurons) || 0), calls: Number((row && row.calls) || 0) };
  } catch (e) { return { neurons: 0, calls: 0 }; }
}
async function aiUsageAdd(env, neurons, calls) {
  try {
    await env.DB.prepare('INSERT INTO ai_usage (day, neurons, calls) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET neurons = neurons + ?, calls = calls + ?')
      .bind(aiDay(), neurons, calls, neurons, calls).run();
  } catch (e) {}
}
async function aiCacheGet(env, key) {
  try {
    const row = await env.DB.prepare('SELECT payload, created_at FROM ai_cache WHERE hash = ?').bind(key).first();
    if (!row) return null;
    if (Date.now() - Number(row.created_at) > AI_CACHE_TTL) return null;
    return JSON.parse(row.payload);
  } catch (e) { return null; }
}
async function aiCachePut(env, key, payload) {
  try {
    const now = Date.now();
    await env.DB.prepare('INSERT INTO ai_cache (hash, payload, created_at) VALUES (?, ?, ?) ON CONFLICT(hash) DO UPDATE SET payload = ?, created_at = ?')
      .bind(key, JSON.stringify(payload), now, JSON.stringify(payload), now).run();
  } catch (e) {}
}
async function aiLog(env, row) {
  try {
    await env.DB.prepare('INSERT INTO ai_logs (ts, task, provider, model, ms, ok, err, in_tok, out_tok) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(Date.now(), row.task, row.provider, row.model, row.ms, row.ok ? 1 : 0, String(row.err || '').slice(0, 160), row.inTok, row.outTok).run();
  } catch (e) {}
}

async function aiServe(env, request) {
  if (!env.AI) return json({ ok: false, err: 'NO_AI' }, 503);
  const body = await readBody(request);
  if (!body || !Array.isArray(body.messages) || !body.messages.length) return json({ ok: false, err: 'BAD_REQ' }, 400);

  const task = AI_TASKS[body.task] ? body.task : 'chat';
  const spec = AI_TASKS[task];
  // ping 由后端固定、忽略前端 model（避免思考模型吃光 max_tokens 导致 EMPTY）；
  // gen 只放行轻量/强化两档（quiz-mini=llama-3.1-8b、quiz-pro=llama-3.3-70b），
  // 绝不放行 quiz-fast（glm-4.7-flash 思考模型实测 76s 且输出被截断到 5 题）。
  let mkey = spec.model;
  if (task === 'ping') {
    mkey = spec.model;
  } else if (task === 'gen') {
    mkey = (body.model === 'quiz-mini' || body.model === 'quiz-pro' || AI_BENCH.indexOf(body.model) >= 0) ? body.model : spec.model;
  } else {
    mkey = AI_MODELS[body.model] ? body.model : spec.model;
  }
  const m = AI_MODELS[mkey];

  const msgs = body.messages.slice(-8).map(function (x) {
    return { role: String((x && x.role) || 'user'), content: String((x && x.content) || '') };
  });
  let maxTok = Number(body.max_tokens) || spec.max;
  if (!(maxTok > 0)) maxTok = spec.max;
  maxTok = Math.min(Math.max(maxTok, 32), 8192);
  const temp = (typeof body.temperature === 'number' && body.temperature >= 0 && body.temperature <= 2) ? body.temperature : spec.temp;
  const inTok = msgs.reduce(function (a, x) { return a + aiTok(x.content); }, 0);

  const u0 = await aiUsage(env);
  if (u0.neurons >= AI_SAFE) {
    return json({ ok: false, err: 'QUOTA', used: u0.neurons, limit: AI_DAILY }, 429);
  }

  let cacheKey = null;
  if (AI_CACHEABLE[task]) {
    cacheKey = await sha256Hex(mkey + '|' + maxTok + '|' + temp + '|' + msgs.map(function (x) { return x.role + ':' + x.content; }).join('\n'));
    const hit = await aiCacheGet(env, cacheKey);
    if (hit) {
      return json(Object.assign({}, hit, { gw: { provider: m.provider, model: m.id, cached: true, task: task, ms: 0, quota: { used: u0.neurons, limit: AI_DAILY } } }));
    }
  }

  const t0 = Date.now();
  let out = null, errMsg = '';
  try {
    out = await env.AI.run(m.id, { messages: msgs, max_tokens: maxTok, temperature: temp });
  } catch (e) {
    errMsg = String((e && e.message) || e).slice(0, 160);
  }
  const ms = Date.now() - t0;

  let text = '';
  if (out) {
    if (typeof out.response === 'string') text = out.response;
    else if (out.choices && out.choices[0] && out.choices[0].message) text = String(out.choices[0].message.content || '');
  }
  const outTok = (out && out.usage && out.usage.completion_tokens) ? Number(out.usage.completion_tokens) : aiTok(text);
  const usedIn = (out && out.usage && out.usage.prompt_tokens) ? Number(out.usage.prompt_tokens) : inTok;
  const cost = aiNeurons(m, usedIn, outTok);

  await aiLog(env, { task: task, provider: m.provider, model: m.id, ms: ms, ok: !!text, err: errMsg, inTok: usedIn, outTok: outTok });
  await aiUsageAdd(env, cost, 1);

  if (!text) {
    return json({ ok: false, err: 'AI_FAIL', message: errMsg || ('EMPTY(ctok=' + outTok + ')'), provider: m.provider, ms: ms }, 502);
  }

  const payload = {
    id: 'chatcmpl-' + t0,
    object: 'chat.completion',
    created: Math.floor(t0 / 1000),
    model: mkey,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: usedIn, completion_tokens: outTok, total_tokens: usedIn + outTok }
  };
  if (cacheKey) await aiCachePut(env, cacheKey, payload);
  return json(Object.assign({}, payload, {
    gw: { provider: m.provider, model: m.id, cached: false, task: task, ms: ms, cost: cost, quota: { used: u0.neurons + cost, limit: AI_DAILY } }
  }));
}

async function aiUsageReport(env) {
  const u = await aiUsage(env);
  return json({ ok: true, day: aiDay(), used: u.neurons, calls: u.calls, limit: AI_DAILY, models: Object.keys(AI_MODELS), tasks: Object.keys(AI_TASKS) });
}

export async function onRequest(context) {
  try {
    const request = context.request;
    const env = context.env || {};
    const url = new URL(request.url);
    let path = url.pathname.replace(/^\/quiz\/api/, '');
    if (!path) path = '/';
    const method = request.method;

    if (path === '/ping') {
      if (!env.DB) return json({ ok: false, err: 'NO_DB' }, 503);
      return json({ ok: true, db: true, ts: Date.now() });
    }

    /* ---------- /ai：统一 AI 网关 ---------- */
    if (path === '/ai') {
      if (method !== 'POST') return json({ ok: false, err: 'BAD_REQ' }, 405);
      return await aiServe(env, request);
    }
    if (path === '/ai/usage') {
      if (!env.DB) return json({ ok: true, day: aiDay(), used: 0, calls: 0, limit: AI_DAILY, db: false });
      return await aiUsageReport(env);
    }

    if (!env.DB) return json({ ok: false, err: 'NO_DB' }, 503);

    const routes = ['/reg', '/login', '/logout', '/me', '/recover', '/sync'];
    if (routes.indexOf(path) < 0) return json({ ok: false, err: 'NOT_FOUND' }, 404);

    if (path === '/reg' || path === '/login' || path === '/recover') {
      if (method === 'GET') return json({ ok: false, err: 'BAD_REQ' }, 405);
      const body = await readBody(request);
      if (body == null) return json({ ok: false, err: 'BAD_REQ' }, 400);

      if (path === '/reg') {
        if (method !== 'POST') return json({ ok: false, err: 'BAD_REQ' }, 405);
        const u = body.u, p = body.p;
        if (!validUser(u)) return json({ ok: false, err: 'BAD_USER' }, 400);
        if (!validPwd(p)) return json({ ok: false, err: 'BAD_PWD' }, 400);
        const salt = randHex(16);
        const hash = await sha256Hex(salt + ':' + p + ':' + PEPPER);
        const recoveryCode = genRecovery();
        const rcodeHash = await sha256Hex('rc:' + u + ':' + normRecovery(recoveryCode) + ':' + PEPPER);
        try {
          await env.DB.prepare('INSERT INTO users (username, salt, hash, rcode_hash, created_at) VALUES (?, ?, ?, ?, ?)')
            .bind(u, salt, hash, rcodeHash, Date.now()).run();
        } catch (e) {
          if (/UNIQUE/i.test(String(e && e.message || ''))) return json({ ok: false, err: 'USER_TAKEN' }, 409);
          throw e;
        }
        const token = await newSession(context, u);
        return json({ ok: true, token, u, recoveryCode });
      }

      if (path === '/login') {
        if (method !== 'POST') return json({ ok: false, err: 'BAD_REQ' }, 405);
        const u = body.u, p = body.p;
        if (!validUser(u)) return json({ ok: false, err: 'BAD_USER' }, 400);
        if (!validPwd(p)) return json({ ok: false, err: 'BAD_PWD' }, 400);
        const row = await env.DB.prepare('SELECT username, salt, hash, rcode_hash FROM users WHERE username = ?').bind(u).first();
        if (!row) {
          await sha256Hex('none:none:' + p + ':' + PEPPER);
          return json({ ok: false, err: 'BAD_CRED' }, 401);
        }
        const hash = await sha256Hex(row.salt + ':' + p + ':' + PEPPER);
        if (hash !== row.hash) return json({ ok: false, err: 'BAD_CRED' }, 401);
        const token = await newSession(context, u);
        const syncRow = await env.DB.prepare('SELECT payload, rev, updated_at FROM sync_data WHERE username = ?').bind(u).first();
        return json({ ok: true, token, u, hasData: !!syncRow, updatedAt: syncRow ? syncRow.updated_at : 0 });
      }

      if (path === '/recover') {
        if (method !== 'POST') return json({ ok: false, err: 'BAD_REQ' }, 405);
        const u = body.u, code = normRecovery(body.code), p = body.p;
        if (!validPwd(p)) return json({ ok: false, err: 'BAD_PWD' }, 400);
        const row = await env.DB.prepare('SELECT username, salt, hash, rcode_hash FROM users WHERE username = ?').bind(u).first();
        if (!row) return json({ ok: false, err: 'BAD_CODE' }, 401);
        const rcodeHash = await sha256Hex('rc:' + u + ':' + code + ':' + PEPPER);
        if (rcodeHash !== row.rcode_hash) return json({ ok: false, err: 'BAD_CODE' }, 401);
        const salt = randHex(16);
        const hash = await sha256Hex(salt + ':' + p + ':' + PEPPER);
        const recoveryCode = genRecovery();
        const newRcodeHash = await sha256Hex('rc:' + u + ':' + normRecovery(recoveryCode) + ':' + PEPPER);
        await env.DB.prepare('DELETE FROM sessions WHERE username = ?').bind(u).run();
        await env.DB.prepare('UPDATE users SET salt = ?, hash = ?, rcode_hash = ? WHERE username = ?').bind(salt, hash, newRcodeHash, u).run();
        const token = await newSession(context, u);
        return json({ ok: true, u, token, recoveryCode });
      }
    }

    // 鉴权接口
    const user = await auth(context);
    if (!user) return json({ ok: false, err: 'UNAUTH' }, 401);

    if (path === '/logout') {
      if (method !== 'POST') return json({ ok: false, err: 'BAD_REQ' }, 405);
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(user.tokenHash).run();
      return json({ ok: true });
    }
    if (path === '/me') {
      if (method !== 'GET') return json({ ok: false, err: 'BAD_REQ' }, 405);
      const syncRow = await env.DB.prepare('SELECT payload, rev, updated_at FROM sync_data WHERE username = ?').bind(user.u).first();
      return json({ ok: true, u: user.u, hasData: !!syncRow, updatedAt: syncRow ? syncRow.updated_at : 0 });
    }
    if (path === '/sync') {
      if (method === 'GET') {
        const row = await env.DB.prepare('SELECT payload, rev, updated_at FROM sync_data WHERE username = ?').bind(user.u).first();
        if (!row) return json({ ok: false, err: 'NO_DATA' }, 404);
        let data;
        try { data = JSON.parse(row.payload); } catch (e) { return json({ ok: false, err: 'NO_DATA' }, 404); }
        return json({ ok: true, rev: row.rev, updatedAt: row.updated_at, data });
      }
      if (method === 'PUT') {
        const body = await readBody(request);
        if (body == null) return json({ ok: false, err: 'BAD_REQ' }, 400);
        const data = body.data;
        const baseRev = body.baseRev;
        if (data == null || typeof data !== 'object' || Array.isArray(data)) return json({ ok: false, err: 'BAD_REQ' }, 400);
        if (typeof baseRev !== 'number' || !Number.isInteger(baseRev) || baseRev < 0) return json({ ok: false, err: 'BAD_REQ' }, 400);
        const payload = JSON.stringify(data);
        if (payload.length > MAX_PAYLOAD) return json({ ok: false, err: 'TOO_BIG' }, 413);
        const row = await env.DB.prepare('SELECT payload, rev, updated_at FROM sync_data WHERE username = ?').bind(user.u).first();
        const now = Date.now();
        if (!row) {
          await env.DB.prepare('INSERT INTO sync_data (username, payload, rev, updated_at) VALUES (?, ?, ?, ?)').bind(user.u, payload, 1, now).run();
          return json({ ok: true, rev: 1, updatedAt: now });
        }
        if (row.rev !== baseRev && body.force !== true) {
          return json({ ok: false, err: 'CONFLICT', rev: row.rev, updatedAt: row.updated_at }, 409);
        }
        const rev = row.rev + 1;
        await env.DB.prepare('UPDATE sync_data SET payload = ?, rev = ?, updated_at = ? WHERE username = ?').bind(payload, rev, now, user.u).run();
        return json({ ok: true, rev, updatedAt: now });
      }
      return json({ ok: false, err: 'BAD_REQ' }, 405);
    }

    return json({ ok: false, err: 'NOT_FOUND' }, 404);
  } catch (e) {
    return json({ ok: false, err: 'SERVER' }, 500);
  }
}
