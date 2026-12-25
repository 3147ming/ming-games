/* 构建前置断言：语言闸 langGuard 把缺 tag 的题当作「通用」放行，
   所以任何一道题忘了打标签，严格语言档案就会漏题。
   本文件由 build.js 在写产物之前调用；不合规直接阻断构建，不产出 index.html。 */
const SB = require('./_sandbox.cjs');
const E = SB.E, store = SB.store;
const KEY = 'bt_qa_profile_code';
const errs = [];
const VALID = ['all'].concat(E.CODE_LANGS.map(function (x) { return x.k; }));

function tagOK(t) { return typeof t === 'string' && t.length > 0 && VALID.indexOf(t) >= 0; }

/* 1) 手写题库每题必须有合法语言标记 */
E.CODE_TASKS.forEach(function (t, i) {
  if (typeof t.lang !== 'string' || t.lang.length === 0) errs.push('CODE_TASKS#' + i + ' 缺 lang');
  else if (VALID.indexOf(t.lang) < 0) errs.push('CODE_TASKS#' + i + ' lang 非法: ' + t.lang);
});

/* 2) 每个出题模板必须带语言标记：上层靠它给题打 tag，漏了会被当作通用题放行 */
E.CODE_TOPICS.forEach(function (t, i) {
  if (!tagOK(t.lang)) errs.push('CODE_TOPICS#' + i + ' lang 非法: ' + String(t.lang));
});

/* 3) 出题链路断言：三态档案 × 三板块 × 五档，最终题目都必须带合法 tag */
let sampled = 0;
const SECTIONS = ['choice', 'fill', 'code'];
const PROFILES = [
  null,
  { done: true, langs: ['c'], level: 0, rank: 0 },
  { done: true, langs: ['js'], level: 0, rank: 0 },
  { done: true, all: true, langs: [], level: 0, rank: 0 }
];
SECTIONS.forEach(function (sec) {
  E.setSection(sec);
  PROFILES.forEach(function (p) {
    if (p) store[KEY] = JSON.stringify(p); else delete store[KEY];
    for (let d = 0; d < 5; d++) {
      E.sectionGen('code', 8, d).forEach(function (q) {
        sampled++;
        if (!tagOK(q.tag)) errs.push(sec + '/档' + d + ' tag 非法: ' + String(q.tag));
      });
    }
  });
});
delete store[KEY];

/* 4) 行为断言：严格 C 档案下 Java 题必须被拦下，C 题与通用题保留 */
store[KEY] = JSON.stringify({ done: true, langs: ['c'], level: 0, rank: 0 });
const out = E.langGuard([{ q: 'j', tag: 'java' }, { q: 'c', tag: 'c' }, { q: 'a', tag: 'all' }]);
if (out.length !== 2 || out.some(function (q) { return q.tag === 'java'; })) {
  errs.push('langGuard 未拦下 Java 题（返回 ' + out.length + ' 题）');
}
delete store[KEY];

/* 4b) 没有做过语言检测（unset）时也必须锁 C：学员学 C，编写题里不许冒 JS。
   只有显式选过「全部语言」才放开过滤。 */
delete store[KEY];
if (JSON.stringify(E.codeAllowedLangs()) !== JSON.stringify(['c', 'all'])) {
  errs.push('unset 档案应默认只出 C + 通用（实际 ' + JSON.stringify(E.codeAllowedLangs()) + '）');
}
const junk = E.langGuard([{ q: 'js题', tag: 'js' }, { q: 'c题', tag: 'c' }, { q: '通用', tag: 'all' }]);
if (junk.length !== 2 || junk.some(function (q) { return q.tag === 'js'; })) {
  errs.push('unset 档案下 JS 题未被拦下（返回 ' + junk.length + ' 题）');
}
store[KEY] = JSON.stringify({ done: true, all: true, langs: [], level: 0, rank: 0 });
if (E.codeAllowedLangs() !== null) errs.push('all 档案应不过滤（实际 ' + String(E.codeAllowedLangs()) + '）');
delete store[KEY];

/* 5) C89 口径断言：题面里的 C 代码要能在 Dev-C++（TDM-GCC / MinGW）当标准 C 跑，
   ① 不许在 for 括号里声明变量（C99 才允许，C89 要把 int i 提到块首）、
   ② 不许用双斜杠行注释（C89 只认成对花括号的块注释）。 */
const C89_BAD = [
  [/\bfor\s*\(\s*int\s+/, 'for 里声明变量（C99 写法，应把 int i; 提到块首）'],
  [/\bwhile\s*\(\s*int\s+/, 'while 里声明变量（C99 写法）'],
  [/(^|[^:])\/\/[^\n]*/, '// 行注释（C89 只认 /* */）']
];
function c89Check(txt, where) {
  if (!txt) return;
  /* 补全题的空白占位符 ___ 不影响判定，原样检查即可 */
  C89_BAD.forEach(function (p) { if (p[0].test(String(txt))) errs.push(where + ' 用了' + p[1]); });
}
store[KEY] = JSON.stringify({ done: true, langs: ['c'], level: 0, rank: 0 });
for (let d = 0; d < 5; d++) {
  E.sectionGen('code', 10, d).forEach(function (q) {
    if (String(q.tag || '').toLowerCase() === 'js') return;   /* 只查 C 题 */
    c89Check(q.code, 'C 题「' + String(q.q).slice(0, 12) + '」');
  });
}
delete store[KEY];
E.CODE_TASKS.forEach(function (t, i) {
  if (t.lang !== 'c') return;
  c89Check(t.sol, '源码 CODE_TASKS#' + i);
});

if (errs.length) {
  console.error('语言标签断言失败（' + errs.length + ' 条），构建已阻断：');
  errs.slice(0, 12).forEach(function (x) { console.error('  - ' + x); });
  process.exit(1);
}
console.log('语言标签断言通过：手写题 ' + E.CODE_TASKS.length + ' 道 / 模板 '
  + E.CODE_TOPICS.length + ' 条 / 出题抽样 ' + sampled + ' 题 / langGuard 拦截正常');
