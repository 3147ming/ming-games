/* 模型选型评测探针：对候选模型 + 对照组 quiz-pro 各跑 3 轮 gen，记录质量/延迟/成本。
   依赖线上网关（花钱、耗时 ≥2 分钟），不进 _runall。
   用法：node probe_models.cjs [目标地址]，默认 https://ming-games.pages.dev/quiz/api/ai 。 */
const TARGET = process.argv[2] || 'https://ming-games.pages.dev/quiz/api/ai';

const MODELS = ['quiz-pro', 'bench-oss120', 'bench-dsflash', 'bench-scout'];
const ROUNDS = 3;

const PROMPT = '你是初中化学命题老师。请出 6 道初中化学选择题，直接输出 JSON 数组，不要任何解释、不要 markdown 围栏。\n' +
  '每道题字段：{"q":"题干","a":"正确选项","opts":["选项A","选项B","选项C","选项D"],"exp":"解析","src":"人教版初中化学"}。\n' +
  '要求：四个选项互不相同、答案必须是四个选项之一、有解析和来源。';

function nonce() { return Math.random().toString(36).slice(2, 10); }

/* 去围栏 + 取最外层 [] + JSON.parse（与 parseAIQuizText 同口径） */
function parseJSON(text) {
  let t = String(text || '').replace(/\r/g, '');
  t = t.replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '');
  const a = t.indexOf('['), b = t.lastIndexOf(']');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

function examLikeCore(q) { return !!(q && q.q && q.a && (q.exp || q.src)); }
function validOpts(q) {
  if (!q || !Array.isArray(q.opts)) return false;
  const o = q.opts.map(String);
  if (o.length !== 4) return false;
  if (new Set(o).size !== 4) return false;
  return o.indexOf(String(q.a)) >= 0;
}

async function runOne(model, round) {
  const content = PROMPT + ' <!--r=' + nonce() + '-->';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const r = await fetch(TARGET, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        task: 'gen', model, max_tokens: 4096, temperature: 0.85,
        messages: [{ role: 'user', content }]
      }),
      signal: ctrl.signal
    });
    const status = r.status;
    const j = await r.json().catch(() => null);
    const gw = (j && j.gw) || {};
    const usage = (j && j.usage) || {};
    const text = (j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    const finish = (j && j.choices && j.choices[0] && j.choices[0].finish_reason) || '';
    const arr = parseJSON(text);
    let n = 0, expSrc = 0, optOk = 0;
    if (Array.isArray(arr)) {
      const items = arr.filter(x => x && x.q && x.a);
      n = items.length;
      expSrc = items.filter(examLikeCore).length;
      optOk = items.filter(validOpts).length;
    }
    return {
      status, ms: gw.ms, cost: gw.cost, ctok: usage.completion_tokens,
      finish, json: !!arr, n, expSrc, optOk,
      note: (j && j.err) ? j.err : ((j && j.message) ? j.message : '')
    };
  } catch (e) {
    return { status: 0, ms: -1, cost: -1, ctok: -1, finish: '', json: false, n: 0, expSrc: 0, optOk: 0, note: 'ERR:' + (e && e.message) };
  } finally {
    clearTimeout(timer);
  }
}

function p95(list) {
  const s = list.slice().sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1);
  return s[i];
}

(async () => {
  const rows = [];
  for (const m of MODELS) {
    for (let r = 1; r <= ROUNDS; r++) {
      process.stderr.write('· ' + m + ' 第 ' + r + '/' + ROUNDS + ' 轮 ...\n');
      rows.push(Object.assign({ model: m, round: r }, await runOne(m, r)));
    }
  }

  console.log('\n===== 逐轮明细 =====');
  console.log('模型             轮次  ms      cost    ctok   JSON  题数  exp/src  选项合法  状态  备注');
  for (const x of rows) {
    const ms = x.ms < 0 ? '-' : String(x.ms);
    const cost = x.cost == null ? '-' : String(x.cost);
    const ctok = x.ctok == null ? '-' : String(x.ctok);
    console.log(
      x.model.padEnd(16) + ' ' + String(x.round).padEnd(4) + ' ' +
      String(ms).padEnd(6) + ' ' + String(cost).padEnd(6) + ' ' + String(ctok).padEnd(6) + ' ' +
      (x.json ? 'Y' : 'N').padEnd(5) + ' ' + String(x.n).padEnd(4) + ' ' + String(x.expSrc).padEnd(8) + ' ' +
      String(x.optOk).padEnd(8) + ' ' + String(x.status).padEnd(4) + ' ' + x.note
    );
  }

  console.log('\n===== 每模型汇总（3 轮） =====');
  const summary = {};
  for (const m of MODELS) {
    const r = rows.filter(x => x.model === m);
    const msList = r.filter(x => x.ms >= 0).map(x => x.ms);
    summary[m] = {
      p95ms: msList.length ? p95(msList) : -1,
      cost: r.reduce((a, x) => a + (x.cost > 0 ? x.cost : 0), 0),
      ctok: r.reduce((a, x) => a + (x.ctok > 0 ? x.ctok : 0), 0),
      jsonOk: r.filter(x => x.json).length,
      expSrc: r.reduce((a, x) => a + x.expSrc, 0),
      optOk: r.reduce((a, x) => a + x.optOk, 0),
      err5xx: r.filter(x => x.status >= 500).length,
      errNet: r.filter(x => x.status === 0).length
    };
    const s = summary[m];
    console.log(
      m.padEnd(16) + ' p95=' + String(s.p95ms).padEnd(6) + 'ms  总cost=' + s.cost +
      '  总ctok=' + s.ctok + '  JSON=' + s.jsonOk + '/' + ROUNDS +
      '  可入库=' + s.expSrc + '  选项合法=' + s.optOk +
      (s.err5xx ? ('  5xx=' + s.err5xx) : '') + (s.errNet ? ('  网络错=' + s.errNet) : '')
    );
  }

  console.log('\n===== 建议（硬门槛筛选） =====');
  const base = summary['quiz-pro'];
  const baseExp = base ? base.expSrc : 0;
  console.log('对照组 quiz-pro：可入库题数=' + baseExp + '，p95=' + base.p95ms + 'ms');
  const hardPass = [];
  for (const m of ['bench-oss120', 'bench-dsflash', 'bench-scout']) {
    const s = summary[m];
    if (!s) continue;
    const p95ok = s.p95ms >= 0 && s.p95ms <= 25000;
    const jsonRate = s.jsonOk / ROUNDS;
    const jsonOk = jsonRate >= 0.9;
    const expOk = s.expSrc >= baseExp;
    const pass = p95ok && jsonOk && expOk;
    console.log(
      m.padEnd(16) + ' p95≤25s:' + (p95ok ? '✓' : '✗') +
      '  JSON率≥90%:' + (jsonOk ? '✓' : '✗') + '(' + s.jsonOk + '/' + ROUNDS + ')' +
      '  可入库≥对照:' + (expOk ? '✓' : '✗') + '(' + s.expSrc + ' vs ' + baseExp + ')' +
      '  → ' + (pass ? '通过' : '淘汰')
    );
    if (pass) hardPass.push(m);
  }
  hardPass.sort((a, b) => {
    const A = summary[a], B = summary[b];
    if (B.expSrc !== A.expSrc) return B.expSrc - A.expSrc;
    if (A.p95ms !== B.p95ms) return A.p95ms - B.p95ms;
    return A.cost - B.cost;
  });
  console.log('\n通过硬门槛的候选（按 可入库题数→p95ms→cost 排序）：' + (hardPass.length ? hardPass.join(' > ') : '（无）'));
})();
