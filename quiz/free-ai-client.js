/**
 * 前端免费 AI 调用封装（浏览器直接用 <script src=".../free-ai-client.js"></script> 引入）
 * 暴露全局 window.FreeAI：
 *   - FreeAI.chat({ prompt, model, messages, maxTokens, temperature, timeoutMs }) -> Promise<{ text, data }>
 *   - FreeAI.stream({ prompt, model, messages, onToken, maxTokens, timeoutMs }) -> Promise<string>（流式实时回调）
 * 默认请求当前网站的同源路径 /api/free-ai/...，不会把任何上游 Key 暴露在前端。
 */
(function (global) {
  const DEFAULT_BASE = '/api/free-ai';

  function resolveBase(opts) {
    return String((opts && opts.baseUrl) || global.FREE_AI_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '');
  }

  function buildBody(opts) {
    let messages = opts.messages;
    if (!messages) {
      messages = [];
      if (opts.system) messages.push({ role: 'system', content: String(opts.system) });
      if (opts.prompt !== undefined) messages.push({ role: 'user', content: String(opts.prompt) });
    }
    const body = {
      model: opts.model || 'auto-free',
      messages,
      stream: !!opts.stream
    };
    if (opts.maxTokens) body.max_tokens = opts.maxTokens;
    if (opts.temperature !== undefined) body.temperature = opts.temperature;
    if (opts.responseFormat) body.response_format = opts.responseFormat;
    return body;
  }

  async function chat(opts = {}) {
    const controller = new AbortController();
    const timeoutMs = opts.timeoutMs || 90000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const outerSignal = opts.signal;
    const onAbort = () => controller.abort();
    if (outerSignal) {
      if (outerSignal.aborted) controller.abort();
      else outerSignal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const res = await fetch(resolveBase(opts) + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody({ ...opts, stream: false })),
        signal: controller.signal
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = (data && data.error && data.error.message) || ('HTTP ' + res.status);
        const err = new Error(msg);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      const text = data && data.choices && data.choices[0] && data.choices[0].message
        ? (data.choices[0].message.content || '')
        : '';
      return { text, data };
    } finally {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
    }
  }

  async function stream(opts = {}) {
    const controller = new AbortController();
    const timeoutMs = opts.timeoutMs || 120000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(resolveBase(opts) + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody({ ...opts, stream: true })),
        signal: controller.signal
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        const msg = (data && data.error && data.error.message) || ('HTTP ' + res.status);
        const err = new Error(msg);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';
      let full = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n');
        buf = parts.pop() || '';
        for (const line of parts) {
          const s = line.trim();
          if (!s.startsWith('data:')) continue;
          const p = s.slice(5).trim();
          if (!p || p === '[DONE]') continue;
          try {
            const j = JSON.parse(p);
            const delta = j.choices && j.choices[0] && j.choices[0].delta;
            const token = (delta && (delta.content || '')) || '';
            if (token) {
              full += token;
              if (typeof opts.onToken === 'function') opts.onToken(token, full, j);
            }
          } catch (_) { /* 忽略非 JSON 心跳 */ }
        }
      }
      return full;
    } finally {
      clearTimeout(timer);
    }
  }

  async function listModels(baseUrl) {
    const r = await fetch((baseUrl || DEFAULT_BASE).replace(/\/+$/, '') + '/v1/models');
    return r.json();
  }

  global.FreeAI = { chat, stream, listModels };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.FreeAI;
})(typeof window !== 'undefined' ? window : globalThis);
