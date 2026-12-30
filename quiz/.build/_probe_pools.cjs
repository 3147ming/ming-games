/* M3 验收：题库 JSON 化后的数据自洽、镜像一致、产物注入正确。 */
const fs = require('fs');
const path = require('path');
const P = require('./_pools.cjs');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, total = 0;
function ok(c, n, extra) { total++; if (c) pass++; else console.log('  ✗ ' + n + (extra ? ' :: ' + extra : '')); }

const data = P.load();
const v = P.validate(data);
ok(v.errs.length === 0, '题库字段/选项/去重/标签校验全通过', v.errs.slice(0, 3).join('; '));
ok(v.stats.subjects === 15, '15 个分类', String(v.stats.subjects));
/* 题量基线：批次十一 code 88→200（2349），批次十四 dm 250→400（2499）；
   其中 107 道是 dm 新增的判断题/填空题/计算题/证明题（无干扰项，it[3]=null） */
const TOTAL_Q = 2556, NON_CHOICE_Q = 242;
ok(v.stats.questions === TOTAL_Q, TOTAL_Q + ' 道题（批次十四 dm 400 + C语言期末卷入库 +57）', String(v.stats.questions));
ok(v.stats.withDistractors === TOTAL_Q - NON_CHOICE_Q, (TOTAL_Q - NON_CHOICE_Q) + ' 道三干扰项题（其余 ' + NON_CHOICE_Q + ' 道为非四选一形态）', String(v.stats.withDistractors));
ok(v.stats.withCandidates === 0, '0 道四候选题（code 22 条已去重复答案项）', String(v.stats.withCandidates));
ok(v.stats.plain === NON_CHOICE_Q, NON_CHOICE_Q + ' 道无干扰项题（dm 判断/填空/计算/证明，按设计不给选项）', String(v.stats.plain));
ok(v.stats.meta === TOTAL_Q, TOTAL_Q + ' 道带解析/来源（全库 noExp 归零）', String(v.stats.meta));
/* dm 五档题量（期末考点分档） */
const dmN = [0, 1, 2, 3, 4].map(g => (data.dm[String(g)] || []).length).join('/');
ok(dmN === '70/83/91/77/79', 'dm 五档题量 70/83/91/77/79（共 400）', dmN);

/* code 分类的语言标签必须都在 UI 的 CODE_LANGS 白名单内 */
const SB = require('./_sandbox.cjs');
const VALID = ['all'].concat(SB.E.CODE_LANGS.map(function (x) { return x.k; }));
const codeTags = {};
Object.keys(data.code).forEach(function (lv) {
  data.code[lv].forEach(function (it) { codeTags[it[2]] = 1; });
});
const badTags = Object.keys(codeTags).filter(function (t) { return VALID.indexOf(t) < 0; });
ok(badTags.length === 0, 'code 题语言标签都在 CODE_LANGS 内', badTags.join(','));

/* 沙箱 hydrate 出的 POOLS 与 JSON 一致（原地填充机制有效） */
ok(JSON.stringify(SB.E.POOLS) === JSON.stringify(data), '沙箱 POOLS 与 JSON 一致');
ok(P.assertMatchesCore(fs.readFileSync(path.join(ROOT, 'src', 'engine_core.js'), 'utf8')) === true,
  'core 空骨架与源结构一致');
ok(P.assertShards(data) === true, '15 分片合并哈希与 data/pools.json 完全一致');
const idx = JSON.parse(fs.readFileSync(P.INDEX, 'utf8'));
ok(Object.keys(idx).length === 15 && Object.keys(idx).every(function (k) {
  return idx[k].file === 'pools/' + k + '.json' && idx[k].count > 0;
}), 'index.json 结构完整（15 项 count/file）', JSON.stringify(Object.keys(idx)));

/* 产物里的 POOLS 只注入空骨架，全量题库绝不进首屏 */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const want = P.js(P.skeleton(data));
ok(html.indexOf(want) >= 0, '产物内嵌 var POOLS=<空骨架>');
ok(html.indexOf(P.js(data)) < 0, '全量题库不进 index.html 首屏');
const a = html.indexOf('var POOLS=');
const b = html.indexOf('\n', a);
ok(html.slice(a, b) === want, '产物 POOLS 骨架与源结构逐字一致');
const buildSrc = fs.readFileSync(path.join(__dirname, 'build.js'), 'utf8');
ok(buildSrc.indexOf("require('./_pools.cjs')") >= 0, 'build.js 接入题库校验器');
ok(buildSrc.indexOf('POOLS.js(POOLS.skeleton(poolsData))') >= 0, 'build.js 注入空骨架');
ok(buildSrc.indexOf('POOLS.assertMatchesCore(core)') >= 0, 'build.js 强制骨架一致性');
ok(buildSrc.indexOf('POOLS.assertShards(poolsData)') >= 0, 'build.js 强制分片哈希一致性');
/* 部署包同源 */
const dep = path.resolve(ROOT, '..', '_deploy_gym', 'quiz', 'index.html');
if (fs.existsSync(dep)) {
  const depHtml = fs.readFileSync(dep, 'utf8');
  const da = depHtml.indexOf('var POOLS=');
  ok(depHtml.slice(da, depHtml.indexOf('\n', da)) === want, '部署包 POOLS 骨架同源');
} else { ok(true, '部署包存在性（本仓库内）'); }

/* 校验器拒绝坏数据（假阳性/假阴性双向自检） */
const bad = JSON.parse(JSON.stringify(data));
bad.geo[0][3] = '巴黎|马赛|尼斯';           // 干扰项里塞进答案 → 3 项含答案，形态非法
const badV = P.validate(bad);
ok(badV.errs.length > 0, '校验器能拦「干扰项含答案」');
const bad2 = JSON.parse(JSON.stringify(data));
bad2.geo.push(Array.from(bad2.geo[0]));      // 重复题干
ok(P.validate(bad2).errs.length > 0, '校验器能拦重复题干');
const bad3 = JSON.parse(JSON.stringify(data));
bad3.geo[0][1] = '';                          // 空答案
ok(P.validate(bad3).errs.length > 0, '校验器能拦空答案');
const bad4 = JSON.parse(JSON.stringify(data));
bad4.geo[0][2] = 'science';                   // 标签与分类不符
ok(P.validate(bad4).errs.length > 0, '校验器能拦错标标签');
ok(P.validate(data).errs.length === 0, '校验器对合法数据不误报');

console.log('=== 题库 JSON 化探针：' + pass + '/' + total + ' ===');
if (pass !== total) process.exit(1);
