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

    /* ---------- /ai：免费 AI 代理（Workers AI 绑定，无需第三方 Key） ---------- */
    if (path === '/ai') {
      if (method !== 'POST') return json({ ok: false, err: 'BAD_REQ' }, 405);
      if (!env.AI) return json({ ok: false, err: 'NO_AI' }, 503);
      const body = await readBody(request);
      if (!body || !Array.isArray(body.messages) || !body.messages.length) {
        return json({ ok: false, err: 'BAD_REQ' }, 400);
      }
      const msgs = body.messages.slice(-8).map(function (m) {
        return { role: String((m && m.role) || 'user'), content: String((m && m.content) || '') };
      });
      let maxTok = Number(body.max_tokens) || 4096;
      if (!(maxTok > 0)) maxTok = 4096;
      maxTok = Math.min(Math.max(maxTok, 256), 8192);
      const temp = (typeof body.temperature === 'number' && body.temperature >= 0 && body.temperature <= 2) ? body.temperature : 0.7;
      let out;
      try {
        out = await env.AI.run('@cf/zai-org/glm-4.7-flash', { messages: msgs, max_tokens: maxTok, temperature: temp });
      } catch (e) {
        return json({ ok: false, err: 'AI_FAIL', message: String((e && e.message) || e).slice(0, 200) }, 502);
      }
      let text = '';
      if (out && typeof out.response === 'string') text = out.response;
      else if (out && out.choices && out.choices[0] && out.choices[0].message) text = String(out.choices[0].message.content || '');
      if (!text) return json({ ok: false, err: 'AI_EMPTY' }, 502);
      return json({
        id: 'chatcmpl-' + Date.now(),
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: 'glm-4.7-flash',
        choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
        usage: (out && out.usage) || {}
      });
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
