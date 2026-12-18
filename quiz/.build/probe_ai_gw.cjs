/* AI 网关探针：对着 mock_api 起服务，断言 /ai 的任务路由 / 逻辑模型 / 缓存 / 配额夹取 / 额度接口 */
const { start } = require('./mock_api.cjs');

let pass = 0, total = 0;
function ok(cond, name, extra) { total++; if (cond) { pass++; console.log('  ✓ ' + name); } else { console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); } }

(async () => {
  const { server, port } = await start(8870);
  const base = 'http://127.0.0.1:' + port;
  async function post(p, body) {
    const res = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let j = null; try { j = await res.json(); } catch (e) {}
    return { status: res.status, j };
  }
  async function get(p) {
    const res = await fetch(base + p);
    let j = null; try { j = await res.json(); } catch (e) {}
    return { status: res.status, j };
  }

  // 1. 不带 task → 默认 chat
  let r = await post('/quiz/api/ai', { messages: [{ role: 'user', content: 'hi' }] });
  ok(r.status === 200 && r.j && r.j.gw && r.j.gw.task === 'chat', '不带 task → 默认 chat', JSON.stringify(r.j && r.j.gw));

  // 2. task=gen 同一 prompt 连发两次 → 第二次缓存命中且内容一致
  const genBody = { task: 'gen', messages: [{ role: 'user', content: '出 15 道物理题' }] };
  const r1 = await post('/quiz/api/ai', genBody);
  const r2 = await post('/quiz/api/ai', genBody);
  const c1 = r1.j && r1.j.choices && r1.j.choices[0].message.content;
  const c2 = r2.j && r2.j.choices && r2.j.choices[0].message.content;
  ok(r2.status === 200 && r2.j && r2.j.gw && r2.j.gw.cached === true, 'task=gen 第二次缓存命中', JSON.stringify(r2.j && r2.j.gw));
  ok(typeof c1 === 'string' && c1 === c2, '缓存命中两次内容一致', 'c1=' + String(c1).slice(0, 30) + ' c2=' + String(c2).slice(0, 30));

  // 2b. task=gen + model=quiz-fast → 拒绝 quiz-fast，回落 gen 默认 quiz-mini（llama-3.1-8b）
  r = await post('/quiz/api/ai', { model: 'quiz-fast', task: 'gen', messages: [{ role: 'user', content: '出 12 道题' }] });
  ok(r.status === 200 && r.j && r.j.gw && /llama-3\.1-8b/.test(r.j.gw.model), 'gen 拒绝显式 quiz-fast → quiz-mini(llama-3.1-8b)', JSON.stringify(r.j && r.j.gw));

  // 2c. task=gen + model=quiz-pro → 放行强化档 → llama-3.3-70b（gen 只走轻量/强化，拒绝 quiz-fast）
  r = await post('/quiz/api/ai', { model: 'quiz-pro', task: 'gen', messages: [{ role: 'user', content: '出 12 道题' }] });
  ok(r.status === 200 && r.j && r.j.gw && /llama-3\.3-70b/.test(r.j.gw.model), 'gen 放行强化档 quiz-pro → llama-3.3-70b', JSON.stringify(r.j && r.j.gw));

  // 3. task=chat + model=quiz-pro → gw.model 含 llama-3.3-70b（显式 model 覆盖对非 ping 任务生效）
  r = await post('/quiz/api/ai', { model: 'quiz-pro', task: 'chat', messages: [{ role: 'user', content: 'hi' }] });
  ok(r.status === 200 && r.j && r.j.gw && /llama-3\.3-70b/.test(r.j.gw.model), 'quiz-pro → llama-3.3-70b', JSON.stringify(r.j && r.j.gw));

  // 3b. task=ping + model=quiz-pro → 忽略显式 model，仍用 ping 固定模型 quiz-mini（llama-3.1-8b）
  r = await post('/quiz/api/ai', { model: 'quiz-pro', task: 'ping', messages: [{ role: 'user', content: 'hi' }] });
  ok(r.status === 200 && r.j && r.j.gw && /llama-3\.1-8b/.test(r.j.gw.model), 'ping 忽略显式 model → quiz-mini(llama-3.1-8b)', JSON.stringify(r.j && r.j.gw));

  // 4. 非法 model → 回落 ping 默认模型 quiz-mini（llama-3.1-8b），不报错
  r = await post('/quiz/api/ai', { model: 'xxx', task: 'ping', messages: [{ role: 'user', content: 'hi' }] });
  ok(r.status === 200 && r.j && r.j.gw && /llama-3\.1-8b/.test(r.j.gw.model), '非法 model → 回落 quiz-mini(llama-3.1-8b)', JSON.stringify(r.j && r.j.gw));

  // 5. task=judge + max_tokens=99999 → 200（被夹到 8192，不崩）
  r = await post('/quiz/api/ai', { task: 'judge', max_tokens: 99999, messages: [{ role: 'user', content: 'hi' }] });
  ok(r.status === 200, 'max_tokens=99999 被夹取后仍 200', 'status=' + r.status + ' ' + JSON.stringify(r.j && r.j.err));

  // 6. GET /ai/usage → 200 含 used/calls/limit:10000
  r = await get('/quiz/api/ai/usage');
  ok(r.status === 200 && r.j && r.j.ok === true && typeof r.j.used === 'number' && typeof r.j.calls === 'number' && r.j.limit === 10000, 'usage 返回 used/calls/limit:10000', JSON.stringify(r.j));

  console.log('\n=== AI 网关探针：' + pass + '/' + total + ' 项通过 ===');
  await new Promise((resolve) => server.close(resolve));
  process.exit(pass === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
