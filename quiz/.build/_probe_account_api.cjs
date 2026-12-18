/* 账号 API 纯逻辑探针：node quiz/.build/_probe_account_api.cjs */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { fakeD1Create } = require('./mock_api.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
let pass = 0, total = 0;
function ok(cond, name, extra) { total++; if (cond) { pass++; console.log('  ✓ ' + name); } else { console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); } }
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

(async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'functions', 'quiz', 'api', '[[route]].js')).href);
  const onRequest = mod.onRequest;
  const db = fakeD1Create();
  async function call(method, p, opts) {
    opts = opts || {};
    const headers = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (opts.token) headers.authorization = 'Bearer ' + opts.token;
    const req = new Request('http://probe/quiz/api' + p, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    const res = await onRequest({ request: req, env: { DB: opts.db === null ? null : db } });
    let j = null; try { j = await res.json(); } catch (e) {}
    return { status: res.status, j };
  }

  let r = await call('GET', '/ping', { db: null });
  ok(r.status === 503 && r.j && r.j.err === 'NO_DB', 'ping 无 DB → 503 NO_DB', JSON.stringify(r));
  r = await call('GET', '/ping');
  ok(r.status === 200 && r.j && r.j.ok === true && r.j.db === true, 'ping 有 DB → 200 db:true', JSON.stringify(r));
  r = await call('GET', '/nope');
  ok(r.status === 404 && r.j && r.j.err === 'NOT_FOUND', '未知路径 → 404 NOT_FOUND', JSON.stringify(r));

  r = await call('POST', '/reg', { body: { u: 'ab', p: 'pass123456' } });
  ok(r.status === 400 && r.j.err === 'BAD_USER', 'reg 用户名过短 BAD_USER', JSON.stringify(r.j));
  r = await call('POST', '/reg', { body: { u: 'stu_test', p: '123' } });
  ok(r.status === 400 && r.j.err === 'BAD_PWD', 'reg 密码过短 BAD_PWD', JSON.stringify(r.j));
  r = await call('POST', '/reg', { body: { u: 'stu_test', p: 'pass123456' } });
  ok(r.status === 200 && r.j.ok === true, 'reg 成功', JSON.stringify(r.j));
  ok(/^[0-9a-f]{64}$/.test(r.j.token), 'token 64 位 hex', r.j.token);
  ok(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(r.j.recoveryCode), '找回码格式正确', r.j.recoveryCode);
  const regToken = r.j.token, RC1 = r.j.recoveryCode;
  r = await call('POST', '/reg', { body: { u: 'stu_test', p: 'pass123456' } });
  ok(r.status === 409 && r.j.err === 'USER_TAKEN', '重复注册 USER_TAKEN', JSON.stringify(r.j));

  const u = db._dump().users.get('stu_test');
  ok(u.hash !== 'pass123456' && u.hash.length === 64, '不存明文 hash=64位', u.hash);
  ok(u.salt.length === 32 && u.hash !== u.salt, 'salt 32位且 hash≠salt');
  const tokenHash = sha256(regToken);
  ok(!db._dump().sessions.has(regToken) && db._dump().sessions.has(tokenHash), 'session 存 token 哈希', 'token=' + regToken);

  r = await call('POST', '/login', { body: { u: 'nobody', p: 'pass123456' } });
  ok(r.status === 401 && r.j.err === 'BAD_CRED', '登录不存在用户 BAD_CRED', JSON.stringify(r.j));
  r = await call('POST', '/login', { body: { u: 'stu_test', p: 'wrongpass' } });
  ok(r.status === 401 && r.j.err === 'BAD_CRED', '登录密码错 BAD_CRED', JSON.stringify(r.j));
  r = await call('POST', '/login', { body: { u: 'stu_test', p: 'pass123456' } });
  ok(r.status === 200 && r.j.ok === true && r.j.token !== regToken && r.j.hasData === false && r.j.updatedAt === 0, '登录成功且新 token/hasData false', JSON.stringify(r.j));
  const loginToken = r.j.token;

  r = await call('GET', '/me');
  ok(r.status === 401 && r.j.err === 'UNAUTH', 'me 无鉴权 UNAUTH', JSON.stringify(r.j));
  r = await call('GET', '/me', { token: 'bad' });
  ok(r.status === 401 && r.j.err === 'UNAUTH', 'me 乱 token UNAUTH', JSON.stringify(r.j));
  r = await call('GET', '/me', { token: loginToken });
  ok(r.status === 200 && r.j.ok === true && r.j.u === 'stu_test' && r.j.hasData === false, 'me 合法', JSON.stringify(r.j));
  ok(!/hash|salt|rcode/.test(JSON.stringify(r.j)), 'me 响应不含 hash/salt/rcode', JSON.stringify(r.j));

  r = await call('GET', '/sync', { token: loginToken });
  ok(r.status === 404 && r.j.err === 'NO_DATA', 'sync 初始 NO_DATA', JSON.stringify(r.j));
  const snap1 = { app: 'ming-quiz', v: 1, values: { bt_qa_stats: '{"n":1}' } };
  r = await call('PUT', '/sync', { token: loginToken, body: { baseRev: 0, data: snap1 } });
  ok(r.status === 200 && r.j.ok === true && r.j.rev === 1, 'PUT sync rev=1', JSON.stringify(r.j));
  r = await call('GET', '/sync', { token: loginToken });
  ok(r.status === 200 && r.j.rev === 1 && r.j.data.values.bt_qa_stats === '{"n":1}', 'GET sync 返回数据', JSON.stringify(r.j));
  r = await call('PUT', '/sync', { token: loginToken, body: { baseRev: 0, data: snap1 } });
  ok(r.status === 409 && r.j.err === 'CONFLICT' && r.j.rev === 1, 'PUT baseRev 不匹配 CONFLICT', JSON.stringify(r.j));
  r = await call('PUT', '/sync', { token: loginToken, body: { baseRev: 1, data: snap1 } });
  ok(r.status === 200 && r.j.rev === 2, 'PUT baseRev=1 → rev=2', JSON.stringify(r.j));
  r = await call('PUT', '/sync', { token: loginToken, body: { baseRev: 0, force: true, data: snap1 } });
  ok(r.status === 200 && r.j.rev === 3, 'PUT force=true → rev=3', JSON.stringify(r.j));
  r = await call('PUT', '/sync', { token: loginToken, body: { baseRev: 0, data: 'x' } });
  ok(r.status === 400 && r.j.err === 'BAD_REQ', 'PUT data 非对象 BAD_REQ', JSON.stringify(r.j));
  r = await call('PUT', '/sync', { token: loginToken, body: { baseRev: 0, data: { app: 'ming-quiz', values: { big: 'x'.repeat(2100000) } } } });
  ok(r.status === 413 && r.j.err === 'TOO_BIG', 'PUT 超 2MB TOO_BIG', JSON.stringify(r.j));
  r = await call('PUT', '/sync', { token: loginToken, body: { baseRev: '1', data: snap1 } });
  ok(r.status === 400 && r.j.err === 'BAD_REQ', 'PUT baseRev 字符串 BAD_REQ', JSON.stringify(r.j));
  r = await call('PUT', '/sync', { token: loginToken, body: { baseRev: -1, data: snap1 } });
  ok(r.status === 400 && r.j.err === 'BAD_REQ', 'PUT baseRev 负数 BAD_REQ', JSON.stringify(r.j));

  r = await call('POST', '/recover', { body: { u: 'stu_test', code: 'AAAA-AAAA-AAAA', p: 'newpass123' } });
  ok(r.status === 401 && r.j.err === 'BAD_CODE', 'recover 错码 BAD_CODE', JSON.stringify(r.j));
  r = await call('POST', '/recover', { body: { u: 'stu_test', code: RC1, p: 'newpass123' } });
  ok(r.status === 200 && r.j.ok === true && r.j.recoveryCode !== RC1, 'recover 成功换新码', JSON.stringify({ rc: r.j.recoveryCode, token: r.j.token }));
  const rc2Token = r.j.token, RC2 = r.j.recoveryCode;
  r = await call('GET', '/me', { token: loginToken });
  ok(r.status === 401 && r.j.err === 'UNAUTH', 'recover 后旧 token 失效', JSON.stringify(r.j));
  r = await call('GET', '/me', { token: rc2Token });
  ok(r.status === 200 && r.j.ok === true, 'recover 后新 token 可用', JSON.stringify(r.j));
  r = await call('POST', '/recover', { body: { u: 'stu_test', code: RC1, p: 'newpass123' } });
  ok(r.status === 401 && r.j.err === 'BAD_CODE', '旧找回码失效 BAD_CODE', JSON.stringify(r.j));
  r = await call('POST', '/recover', { body: { u: 'stu_test', code: RC2, p: 'newpass123' } });
  ok(r.status === 200 && r.j.ok === true, '新找回码可再次 recover', JSON.stringify(r.j));
  const rc3Token = r.j.token;

  r = await call('POST', '/logout', { token: rc3Token });
  ok(r.status === 200 && r.j.ok === true, 'logout 成功', JSON.stringify(r.j));
  r = await call('GET', '/me', { token: rc3Token });
  ok(r.status === 401 && r.j.err === 'UNAUTH', 'logout 后 me UNAUTH', JSON.stringify(r.j));

  r = await call('POST', '/login', { body: { u: 'stu_test', p: 'newpass123' } });
  const expToken = r.j.token;
  const expHash = sha256(expToken);
  const expRow = db._dump().sessions.get(expHash);
  expRow.expires_at = Date.now() - 1;
  r = await call('GET', '/me', { token: expToken });
  ok(r.status === 401 && r.j.err === 'UNAUTH' && !db._dump().sessions.has(expHash), '过期会话 401 且已删除', JSON.stringify(r.j));

  const schema = fs.readFileSync(path.join(ROOT, 'functions', 'quiz', 'api', 'schema.sql'), 'utf8');
  ok((schema.match(/CREATE TABLE IF NOT EXISTS/g) || []).length === 6, 'schema.sql 6 条建表');
  ['users', 'sessions', 'sync_data', 'ai_usage', 'ai_cache', 'ai_logs'].forEach((t) => ok(schema.indexOf('CREATE TABLE IF NOT EXISTS ' + t) >= 0, 'schema 含 ' + t));
  const routes = JSON.parse(fs.readFileSync(path.join(ROOT, '_routes.json'), 'utf8'));
  ok(Array.isArray(routes.include) && routes.include[0] === '/quiz/api/*', '_routes.json include 正确', JSON.stringify(routes.include));

  console.log('\n=== 账号 API 探针：' + pass + '/' + total + ' 项通过 ===');
  process.exit(pass === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
