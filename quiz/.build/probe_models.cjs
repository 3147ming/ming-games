/* 模型选型评测探针：对指定模型跑 N 轮 gen，记录质量/延迟/成本/字母答案（基线记录工具）。
   依赖线上网关（花钱、耗时 ≥2 分钟），不进 _runall。
   用法：node probe_models.cjs [目标地址] [模型名,逗号分隔]，默认只测 quiz-pro。
   注意：要测某模型，需先在 functions/quiz/api/[[route]].js 的 AI_MODELS 里登记，否则 gen 白名单会回落到 spec.model（quiz-mini），得到假数据。 */
const TARGET = process.argv[2] || 'https://ming-games.pages.dev/quiz/api/ai';
const MODELS = (process.argv[3] || 'quiz-pro').split(',').map(s => s.trim()).filter(Boolean);
const ROUNDS = 3;

/* 与 makeQuizPrompt('初中化学', 6, null) 同文案：含化学单元提示、type 混排要求、禁令、fmt 四选项要求。 */
const PROMPT =
  '你是一位严谨的中学命题老师，不是百科助手。请围绕主题「初中化学」生成 6 道中文题（正好 6 道，不要多出、不要少于 5 道）。\n' +
  '本题库按「人教版九年级化学」单元组织，请围绕这些单元出题（不要出泛化的「化学」大词题）：\n' +
  '①走进化学世界 ②我们身边的空气 ③物质构成的奥秘 ④自然界的水 ⑤化学方程式 ⑥碳和碳的氧化物 ⑦燃料及其利用 ⑧金属和金属材料 ⑨溶液 ⑩酸和碱 ⑪盐和化肥 ⑫化学与生活。\n' +
  '每单元至少覆盖：概念辨析、实验操作、化学方程式、计算、图像/表格分析。\n' +
  '题型（必须混排，禁止全是「下列说法正确的是」）：choice 单选 / fill 填空 / calc 计算 / experiment 实验探究，每 10 题至少 2 道非单选。\n' +
  '严禁出的题（一旦发现作废）：\n' +
  '· 含书名、出版社、版次（如「第3版」）、专业名（如「普通高等学校本科专业」）、词条名、作者、年份+出版物的元信息题；\n' +
  '· 「XX 描述的是下列哪项」「补全词条：____」这类百科检索/词条题；\n' +
  '· 编造的具体年份、地区、考试名（无法确认就写「中考真题改编」）。\n' +
  '要求：\n0. 题干、选项、答案全部简体中文；仅代码/函数名/专有名词（如 Python、JSON）可保留英文；主题本身是英文词（如 Python）时题干必须用中文问。\n' +
  '1. 答案事实正确，拿不准宁可不出，绝不编造；同一考点不重复。\n' +
  '2. 禁止政治敏感、色情、暴力、违法内容。\n' +
  '每题返回对象：{"type":"choice|fill|calc|experiment","q":"题干","a":"正确答案","opts":["选项1","选项2","选项3","选项4"],"exp":"解析（写步骤/方程式/易错点，计算题写算式）","src":"来源（如：人教版九年级化学第X单元 / 中考真题改编）"}。\n' +
  'type 取值：choice=四选一（opts 必须恰好 4 个互不相同的选项、且包含正确答案）；fill=填空、calc=计算、experiment=实验探究（这三种 opts 留空数组 []，由学生自己输入答案）。\n' +
  '严格只返回 JSON 数组，不要解释文字、不要 Markdown 代码块。';

function nonce() { return Math.random().toString(36).slice(2, 10); }

/* 去围栏 + 取最外层 [] + JSON.parse（与 parseAIQuizText 同口径） */
function parseJSON(text) {
  let t = String(text || '').replace(/\r/g, '');
  t = t.replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '');
  const a = t.indexOf('['), b = t.lastIndexOf(']');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

function isChoiceQ(q) { const t = q && q.type; return !(t === 'fill' || t === 'calc' || t === 'experiment'); }

/* 选项合法（仅选择题）：opts 恰好 4 个、去重后仍 4 个、且包含正确答案文本。 */
function choiceOk(q) {
  const o = Array.isArray(q.opts) ? q.opts.map(String) : null;
  if (!o || o.length !== 4) return false;
  if (new Set(o).size !== 4) return false;
  return o.indexOf(String(q.a)) >= 0;
}

/* 可入库（真口径，与 examLike 的「基础闸 + 选项闸」一致，不含元信息禁令）：
   q&&a&&(exp||src)，且（choice 需选项合法；非 choice 无条件通过）。 */
function examLikeReal(q) {
  if (!(q && q.q && q.a && (q.exp || q.src))) return false;
  if (!isChoiceQ(q)) return true;
  return choiceOk(q);
}

/* 字母答案：a 是单个 A-D 字母（quiz-pro 的格式隐患，会被 validItem 拒绝）。 */
function isLetterAns(q) { return /^[A-Da-d]$/.test(String(q && q.a)); }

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
    let n = 0, okN = 0, letter = 0, choiceN = 0, optOk = 0;
    if (Array.isArray(arr)) {
      const items = arr.filter(x => x && x.q && x.a);
      n = items.length;
      okN = items.filter(examLikeReal).length;
      letter = items.filter(isLetterAns).length;
      choiceN = items.filter(isChoiceQ).length;
      optOk = items.filter(isChoiceQ).filter(choiceOk).length;
    }
    return {
      status, ms: gw.ms, cost: gw.cost, ctok: usage.completion_tokens,
      finish, json: !!arr, n, okN, letter, choiceN, optOk,
      note: (j && j.err) ? j.err : ((j && j.message) ? j.message : '')
    };
  } catch (e) {
    return { status: 0, ms: -1, cost: -1, ctok: -1, finish: '', json: false, n: 0, okN: 0, letter: 0, choiceN: 0, optOk: 0, note: 'ERR:' + (e && e.message) };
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
  console.log('模型             轮次  ms      cost    ctok   JSON  题数  可入库  字母答案  状态  备注');
  for (const x of rows) {
    const ms = x.ms < 0 ? '-' : String(x.ms);
    const cost = x.cost == null ? '-' : String(x.cost);
    const ctok = x.ctok == null ? '-' : String(x.ctok);
    console.log(
      x.model.padEnd(16) + ' ' + String(x.round).padEnd(4) + ' ' +
      String(ms).padEnd(6) + ' ' + String(cost).padEnd(6) + ' ' + String(ctok).padEnd(6) + ' ' +
      (x.json ? 'Y' : 'N').padEnd(5) + ' ' + String(x.n).padEnd(4) + ' ' + String(x.okN).padEnd(6) + ' ' +
      String(x.letter).padEnd(8) + ' ' + String(x.status).padEnd(4) + ' ' + x.note
    );
  }

  console.log('\n===== 每模型汇总（' + ROUNDS + ' 轮） =====');
  for (const m of MODELS) {
    const r = rows.filter(x => x.model === m);
    const msList = r.filter(x => x.ms >= 0).map(x => x.ms);
    const cost = r.reduce((a, x) => a + (x.cost > 0 ? x.cost : 0), 0);
    const ctok = r.reduce((a, x) => a + (x.ctok > 0 ? x.ctok : 0), 0);
    const jsonOk = r.filter(x => x.json).length;
    const okN = r.reduce((a, x) => a + x.okN, 0);
    const letter = r.reduce((a, x) => a + x.letter, 0);
    const choiceN = r.reduce((a, x) => a + x.choiceN, 0);
    const optOk = r.reduce((a, x) => a + x.optOk, 0);
    const p95ms = msList.length ? p95(msList) : -1;
    const err5xx = r.filter(x => x.status >= 500).length;
    const errNet = r.filter(x => x.status === 0).length;
    console.log(
      m.padEnd(16) + ' p95=' + String(p95ms).padEnd(6) + 'ms  总cost=' + cost +
      '  总ctok=' + ctok + '  JSON=' + jsonOk + '/' + ROUNDS +
      '  可入库=' + okN + '  选项合法=' + optOk + '/' + choiceN +
      '  字母答案=' + letter +
      (err5xx ? ('  5xx=' + err5xx) : '') + (errNet ? ('  网络错=' + errNet) : '')
    );
  }
})();
