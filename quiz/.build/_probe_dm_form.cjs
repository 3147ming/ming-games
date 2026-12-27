/* 批次十四探针：dm 题库 400 题 + 池内四种非四选一形态（tf/fill/calc/proof）
   直接用真实 data/pools.json 的 dm 池装配 genStdPool / mkFromPool，断言：
   ① 题量与档位分布  ② 板块过滤（选择题板块只出 choice+tf；填空板块只出 fill+calc+proof）
   ③ 各形态产出的题对象形状  ④ 老分类（geo）行为不变  ⑤ 填空判分不会被括号/¬ 混淆 */
const fs = require('fs');
const path = require('path');
const QALogic = require('../src/logic.js');

const pass = [], fail = [];
function ck(n, c, e) { (c ? pass : fail).push(n + (e ? ' :: ' + e : '')); }
function slice(src, from, to) {
  const i = src.indexOf(from); const j = src.indexOf(to, i + 1);
  if (i < 0 || j < 0) throw new Error('切片失败：' + from);
  return src.slice(i, j);
}

const ROOT = path.join(__dirname, '..');
const coreSrc = fs.readFileSync(path.join(ROOT, 'src', 'engine_core.js'), 'utf8');
const uiSrc = fs.readFileSync(path.join(ROOT, 'src', 'quiz-ui.js'), 'utf8');
const pools = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'pools.json'), 'utf8'));
const DM = pools.dm;

function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
const S = { getItem() { return null; }, setItem() { }, removeItem() { } };

const logicPart = slice(coreSrc, 'function pickPoolByDiff', 'function genPool(');
const genPart = slice(coreSrc, 'function genStdPool(key){', 'var QA_TYPES={');
const P = new Function('QALogic', 'POOLS', 'S', 'safeSet', 'shuffle', 'extraPool', 'validItem',
  'var qaSection="choice";\n' + logicPart + '\n' + genPart +
  '\nreturn {poolTypeOf:poolTypeOf,poolHasTypedSection:poolHasTypedSection,sectionWantsType:sectionWantsType,' +
  'mkFromPool:mkFromPool,genStdPool:genStdPool,setSec:function(s){qaSection=s;}};'
)(QALogic, { dm: DM, geo: [] }, S, function () { }, shuffle, function () { return []; }, function () { return true; });

/* ---------- ① 题量与档位 ---------- */
const cntOf = g => (DM[g] || []).length;
const total = [0, 1, 2, 3, 4].reduce((s, g) => s + cntOf(g), 0);
ck('dm 共 400 题', total === 400, '实际 ' + total);
[[0, 70], [1, 83], [2, 91], [3, 77], [4, 79]].forEach(([g, want]) => {
  ck('档 ' + g + ' 题数 = ' + want, cntOf(g) === want, '实际 ' + cntOf(g));
});

/* ---------- ② 题型分布 ---------- */
const stat = {};
for (const g of [0, 1, 2, 3, 4]) for (const it of DM[g]) { const t = P.poolTypeOf(it); stat[t] = (stat[t] || 0) + 1; }
ck('choice 158 题', stat.choice === 158, JSON.stringify(stat));
ck('tf 判断题 80 题', stat.tf === 80, JSON.stringify(stat));
ck('fill 填空 24 题', stat.fill === 24, JSON.stringify(stat));
ck('calc 计算题 93 题', stat.calc === 93, JSON.stringify(stat));
ck('proof 证明题 45 题', stat.proof === 45, JSON.stringify(stat));

/* 汇总真题录入后：题图与答案图必须挂在 meta 上，且本地 SVG 文件真实存在 */
const fsDm = require('fs'), pathDm = require('path');
const dmRoot = pathDm.resolve(__dirname, '..');
let withImg = 0, withSolImg = 0, badImgPath = [];
for (const g of [0, 1, 2, 3, 4]) for (const it of DM[g]) {
  const m = it[4] || {};
  const isFile = p => p && !/^data:/i.test(p) && !/^https?:/i.test(p);
  if (m.img) { withImg++; if (isFile(m.img) && !fsDm.existsSync(pathDm.join(dmRoot, m.img))) badImgPath.push(m.img); }
  if (m.solImg) { withSolImg++; if (isFile(m.solImg) && !fsDm.existsSync(pathDm.join(dmRoot, m.solImg))) badImgPath.push(m.solImg); }
  const q = P.mkFromPool(it, DM[g]);
  if (m.img && q.img !== m.img) badImgPath.push('mkFromPool 丢 img: ' + q.q.slice(0, 20));
  if (m.solImg && q.solImg !== m.solImg) badImgPath.push('mkFromPool 丢 solImg: ' + q.q.slice(0, 20));
}
ck('题图 ≥45 题、答案图 ≥60 题且 mkFromPool 透传 solImg', withImg >= 45 && withSolImg >= 60, 'img=' + withImg + ' solImg=' + withSolImg);
ck('全部配图本地 SVG 存在且路径有效', badImgPath.length === 0, badImgPath.slice(0, 4).join('; '));

/* 每档两个板块都必须够一局 12 题 */
for (const g of [0, 1, 2, 3, 4]) {
  const list = DM[g];
  const cl = list.filter(it => { const t = P.poolTypeOf(it); return t === 'choice' || t === 'tf'; }).length;
  const fl = list.filter(it => { const t = P.poolTypeOf(it); return t === 'fill' || t === 'calc' || t === 'proof'; }).length;
  ck('档 ' + g + ' 选择题板块题量 ≥ 12', cl >= 12, 'cl=' + cl);
  ck('档 ' + g + ' 填空题板块题量 ≥ 12', fl >= 12, 'fl=' + fl);
}

/* ---------- ③ 产出形状 ---------- */
const gen = P.genStdPool('dm');
for (const g of [0, 1, 2, 3, 4]) {
  P.setSec('choice');
  const cq = gen(12, g);
  ck('档 ' + g + ' 选择题板块出满 12 题', cq.length === 12, '实际 ' + cq.length);
  ck('档 ' + g + ' 选择题板块只有 choice/tf', cq.every(q => q.type == null || q.type === 'choice' || q.type === 'tf'), cq.map(q => q.type).join(','));
  ck('档 ' + g + ' 选择题板块每题选项都在 2~4 个', cq.every(q => q.opts && q.opts.length >= 2 && q.opts.length <= 4), JSON.stringify(cq.map(q => (q.opts || []).length)));
  const tfq = cq.filter(q => q.type === 'tf');
  ck('档 ' + g + ' 判断题只有「对/错」两项且答案在列',
    tfq.every(q => q.opts.length === 2 && q.opts[0] === '对' && q.opts[1] === '错' && (q.a === '对' || q.a === '错')),
    JSON.stringify(tfq.map(q => q.opts.join('/') + '=' + q.a)));

  P.setSec('fill');
  const fq = gen(12, g);
  ck('档 ' + g + ' 填空题板块出满 12 题', fq.length === 12, '实际 ' + fq.length);
  ck('档 ' + g + ' 填空题板块只有 fill/calc/proof', fq.every(q => ['fill', 'calc', 'proof'].includes(q.type)), fq.map(q => q.type).join(','));
  ck('档 ' + g + ' 填空板块题目一律无选项', fq.every(q => !q.opts || q.opts.length === 0), JSON.stringify(fq.map(q => (q.opts || []).length)));
  ck('档 ' + g + ' 计算/证明题都带解题步骤', fq.filter(q => q.type !== 'fill').every(q => typeof q.sol === 'string' && q.sol.length > 10), '');
  ck('档 ' + g + ' 填空题 fillin 标记正确', fq.filter(q => q.type === 'fill').every(q => q.fillin === 1) || fq.every(q => q.type !== 'fill'));
}

/* ---------- ④ 老分类行为不变 ---------- */
const GEO = [['首都？', '巴黎', 'geo', '里昂|马赛|尼斯', { exp: 'x', src: 'y' }], ['大河？', '长江', 'geo', '黄河|珠江|黑龙江', { exp: 'x', src: 'y' }]];
const P2 = new Function('QALogic', 'POOLS', 'S', 'safeSet', 'shuffle', 'extraPool', 'validItem',
  'var qaSection="fill";\n' + logicPart + '\n' + genPart +
  '\nreturn {genStdPool:genStdPool,poolHasTypedSection:poolHasTypedSection};'
)(QALogic, { geo: GEO }, S, function () { }, shuffle, function () { return []; }, function () { return true; });
const geoGen = P2.genStdPool('geo')(2, 0);
ck('老分类（geo）在填空板块下仍正常出四选一（板块过滤只对带 type 的池生效）',
  geoGen.length === 2 && geoGen.every(q => q.opts.length === 4 && !q.type), JSON.stringify(geoGen.map(q => q.opts.length)));
ck('老分类池 poolHasTypedSection = false', P2.poolHasTypedSection(GEO) === false);

/* ---------- ⑤ 填空判分 ---------- */
const fillPart = slice(uiSrc, 'var SUP_MAP=', 'function canJudge(');
const normFn = slice(coreSrc, 'function norm(s){', 'function matchBuiltin(');
const F = new Function('var qaSection="choice";\n' + normFn + '\n' + fillPart + '\nreturn {fillEqual:fillEqual};')();
ck('fillEqual：符号答案忽略空格判对', F.fillEqual(' ∀x M(x) ', '∀xM(x)') === true);
ck('fillEqual：¬ 与括号不会被抹掉（∀x¬P(x) ≠ ∀xP(x)）', F.fillEqual('∀x¬P(x)', '∀xP(x)') === false);
ck('fillEqual：括号不被抹掉（∀xP(x) ≠ ∀x(Px)）', F.fillEqual('∀xP(x)', '∀x(Px)') === false);

/* ---------- 输出 ---------- */
console.log('=== dm 题库形态探针：' + pass.length + '/' + (pass.length + fail.length) + ' ===');
if (fail.length) { fail.forEach(f => console.log('  ✗ ' + f)); process.exit(1); }
