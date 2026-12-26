/**
 * Cloudflare Pages Function：给网站前端提供同域名免费 AI 接口 + 受保护的云端池同步中转
 * 放置路径：项目根目录/functions/api/free-ai/[[path]].js
 *
 * 两种连接云端池的方式（优先 Service Binding）：
 *   方式 1（推荐）：在 Pages 后台绑定 Service Binding，名称 FREE_AI_SERVICE，目标服务 free-quota-pool。
 *                  Pages Function 直接在 Cloudflare 内部调用 Worker，不走公网域名，国内无需 workers.dev 可达，也不会触发同账号 workers.dev 1042 限制。
 *   方式 2（备选）：环境变量 FREE_AI_POOL_URL（如自定义域名或隧道地址；用 *.workers.dev 时供服务端 fetch）。
 *
 * 需要配置的环境变量 / 绑定：
 *   - 绑定 Service Binding：FREE_AI_SERVICE（推荐）
 *   - 或环境变量：FREE_AI_POOL_URL
 *   - 环境变量（Secret）：FREE_AI_POOL_KEY = 云端 GATEWAY_TOKEN（仅 /v1/* 调用使用）
 * 可选：
 *   FREE_AI_ALLOWED_ORIGINS        = 额外允许的跨域来源，逗号分隔（默认同源 + ming-games / zuoye 域名）
 *   FREE_AI_IP_PER_MIN             = 每个访客 IP 每分钟最多请求次数（默认 15）
 *   FREE_AI_FALLBACK_WORKERS_AI    = '1' 时，池子全挂自动回退本站绑定的 Workers AI（需 Pages 绑定 AI）
 */

const DEFAULT_ALLOWED_HOST_SUFFIXES = [
  'ming-games.pages.dev',
  'zuoye-e0c.pages.dev'
];

const IP_BUCKETS = new Map();

function jsonResponse(data, status, origin = '*', extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': origin,
      'Cache-Control': 'no-store',
      ...extra
    }
  });
}

function corsHeadersFor(request, env) {
  const origin = request.headers.get('Origin') || '';
  if (!origin) return '*';
  let u;
  try { u = new URL(origin); } catch (_) { return 'null'; }
  const host = u.hostname.toLowerCase();
  const envExtra = String(env.FREE_AI_ALLOWED_ORIGINS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (host === new URL(request.url).hostname.toLowerCase()) return origin;
  if (DEFAULT_ALLOWED_HOST_SUFFIXES.some(d => host === d || host.endsWith('.' + d))) return origin;
  if (envExtra.some(e => e === host || e === origin.toLowerCase() || (e.startsWith('*.') && host.endsWith(e.slice(1))))) return origin;
  return 'null';
}

function checkRateLimit(request, env) {
  const perMin = Math.max(1, Number(env.FREE_AI_IP_PER_MIN || 15));
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
  const now = Date.now();
  const b = IP_BUCKETS.get(ip);
  if (!b || b.resetAt <= now) {
    IP_BUCKETS.set(ip, { count: 1, resetAt: now + 60000 });
    if (IP_BUCKETS.size > 5000) IP_BUCKETS.clear();
    return true;
  }
  b.count++;
  return b.count <= perMin;
}

// 统一调用后端额度池：优先 Service Binding（Cloudflare 内部直连），否则 HTTP URL
async function callPool(env, targetPath, { method = 'GET', token, bodyStr, extraHeaders = {} } = {}) {
  const headers = { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extraHeaders };
  if (env.FREE_AI_SERVICE && typeof env.FREE_AI_SERVICE.fetch === 'function') {
    const reqInit = { method, headers };
    if (bodyStr !== undefined && bodyStr !== null && method !== 'GET') reqInit.body = bodyStr;
    return env.FREE_AI_SERVICE.fetch(new Request('https://free-quota-pool.internal' + targetPath, reqInit));
  }
  const basePoolUrl = String(env.FREE_AI_POOL_URL || '').trim().replace(/\/+$/, '');
  if (!basePoolUrl) throw new Error('POOL_TRANSPORT_NOT_CONFIGURED');
  const reqInit = { method, headers };
  if (bodyStr !== undefined && bodyStr !== null && method !== 'GET') reqInit.body = bodyStr;
  return fetch(basePoolUrl + targetPath, reqInit);
}

async function callWorkersAIFallback(env, body) {
  const candidates = ['@cf/zai-org/glm-4.7-flash', '@cf/meta/llama-3.1-8b-instruct-fp8-fast'];
  let lastErr = '';
  for (const modelId of candidates) {
    try {
      const out = await env.AI.run(modelId, {
        messages: body.messages,
        max_tokens: Math.min(Number(body.max_tokens || 1024), 4096),
        temperature: body.temperature !== undefined ? body.temperature : 0.6
      });
      const text = typeof out === 'string' ? out : (out.response || out.result || '');
      if (text) {
        return {
          id: 'chatcmpl-fallback-' + Date.now(),
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: modelId,
          choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
          x_pool_fallback: 'cloudflare-workers-ai'
        };
      }
      lastErr = 'empty response';
    } catch (e) {
      lastErr = String((e && e.message) || e).slice(0, 200);
    }
  }
  return { error: { message: '免费池不可用，且 Workers AI 兜底也失败：' + lastErr, type: 'all_fallback_failed' } };
}

function passThroughHeaders(upstream, corsOrigin, extra = {}) {
  const headers = {
    'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': corsOrigin,
    'Vary': 'Origin',
    ...extra
  };
  for (const h of ['retry-after', 'x-pool-channel', 'x-pool-model', 'x-pool-attempts', 'x-pool-switches']) {
    const v = upstream.headers.get(h);
    if (v) headers[h] = v;
  }
  return headers;
}

export async function onRequest(context) {
  const { request, env } = context;
  const corsOrigin = corsHeadersFor(request, env);

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '86400',
        'Vary': 'Origin'
      }
    });
  }

  if (corsOrigin === 'null') {
    return jsonResponse({ error: { message: '跨站来源不被允许（如需开放其他域名请配置 FREE_AI_ALLOWED_ORIGINS）。', type: 'origin_forbidden' } }, 403, corsOrigin);
  }

  const hasTransport = !!(env.FREE_AI_SERVICE || String(env.FREE_AI_POOL_URL || '').trim());
  if (!hasTransport) {
    return jsonResponse({ error: { message: '网站尚未绑定云端额度池：请配置 Service Binding（FREE_AI_SERVICE）或环境变量 FREE_AI_POOL_URL。', type: 'pool_not_configured' } }, 503, corsOrigin);
  }

  const sub = new URL(request.url).pathname.replace(/^\/api\/free-ai/, '').replace(/\/+$/, '') || '';

  // 云端池管理同步中转（解决国内本地电脑直连 workers.dev 不通的问题；Worker 自身仍会校验 ADMIN_TOKEN，本函数不做特权放行）
  if (sub === '/admin/sync' || sub === '/admin/status') {
    if (sub === '/admin/sync' && request.method !== 'POST') return jsonResponse({ error: { message: 'Method Not Allowed' } }, 405, corsOrigin);
    if (sub === '/admin/status' && request.method !== 'GET') return jsonResponse({ error: { message: 'Method Not Allowed' } }, 405, corsOrigin);
    const auth = request.headers.get('Authorization') || '';
    if (!auth.startsWith('Bearer ') || auth.length < 16) {
      return jsonResponse({ ok: false, error: '缺少 Authorization: Bearer <ADMIN_TOKEN>' }, 401, corsOrigin);
    }
    try {
      const bodyStr = request.method === 'POST' ? await request.text() : undefined;
      const upstream = await callPool(env, sub, {
        method: request.method,
        token: auth.slice(7),
        bodyStr,
        extraHeaders: request.method === 'POST' ? { 'Content-Type': 'application/json' } : {}
      });
      return new Response(upstream.body, { status: upstream.status, headers: passThroughHeaders(upstream, corsOrigin) });
    } catch (e) {
      return jsonResponse({ ok: false, error: '中转连接云端池失败：' + String((e && e.message) || e) }, 502, corsOrigin);
    }
  }

  let targetPath = '';
  if (request.method === 'GET' && (sub === '/v1/models' || sub === '/models')) {
    targetPath = '/v1/models';
  } else if (request.method === 'POST' && (sub === '' || sub === '/' || sub === '/chat' || sub === '/v1/chat/completions' || sub === '/chat/completions')) {
    targetPath = '/v1/chat/completions';
  } else {
    return jsonResponse({ error: { message: '接口路径或方法不支持。' }, type: 'not_found' }, 404, corsOrigin);
  }

  if (!checkRateLimit(request, env)) {
    return jsonResponse({ error: { message: '请求过于频繁，请稍后再试。', type: 'rate_limit_error' } }, 429, corsOrigin, { 'Retry-After': '30' });
  }

  const poolKey = String(env.FREE_AI_POOL_KEY || '').trim();
  if (!poolKey) {
    return jsonResponse({ error: { message: '网站尚未配置 FREE_AI_POOL_KEY（Secret），无法鉴权调用云端池。', type: 'pool_key_missing' } }, 503, corsOrigin);
  }

  let body = null;
  if (targetPath === '/v1/chat/completions') {
    body = await request.json().catch(() => null);
    if (!body || !Array.isArray(body.messages)) {
      return jsonResponse({ error: { message: '请求体必须是包含 messages 数组的 JSON。', type: 'invalid_request_error' } }, 400, corsOrigin);
    }
    if (!body.model) body.model = 'auto-free';
  }

  const wantFallback = String(env.FREE_AI_FALLBACK_WORKERS_AI || '').toLowerCase() === '1' || String(env.FREE_AI_FALLBACK_WORKERS_AI || '').toLowerCase() === 'true';

  let upstream = null;
  try {
    upstream = await callPool(env, targetPath, {
      method: request.method,
      token: poolKey,
      bodyStr: body ? JSON.stringify(body) : undefined,
      extraHeaders: body ? { 'Content-Type': 'application/json' } : {}
    });
  } catch (e) {
    upstream = null;
  }

  if (wantFallback && env.AI && targetPath === '/v1/chat/completions' && (!upstream || upstream.status >= 500 || upstream.status === 429)) {
    if (upstream && upstream.body) { try { await upstream.body.cancel(); } catch (_) {} }
    const fb = await callWorkersAIFallback(env, body);
    return jsonResponse(fb, fb.error ? 502 : 200, corsOrigin, { 'x-ai-source': 'workers-ai-fallback' });
  }

  if (!upstream) {
    return jsonResponse({ error: { message: '无法连接免费额度池服务，请稍后再试。', type: 'gateway_unreachable' } }, 502, corsOrigin);
  }

  return new Response(upstream.body, { status: upstream.status, headers: passThroughHeaders(upstream, corsOrigin) });
}
