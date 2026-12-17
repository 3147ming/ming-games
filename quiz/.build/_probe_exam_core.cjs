/* 考试模式纯逻辑探针：node quiz/.build/_probe_exam_core.cjs */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const E = require('../src/exam_core.js');
const pool = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/pools.json'), 'utf8'));
const examData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/exams.json'), 'utf8'));
const textbooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/textbooks.json'), 'utf8'));
const courses = {};
['de', 'circuit', 'code'].forEach(s => {
  courses[s] = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/course_' + s + '.json'), 'utf8'));
});
let pass = 0, total = 0;
function ok(v, name) { total++; if (v) { pass++; console.log('✓ ' + name); } else { console.log('✗ ' + name); } }
function eq(a, b, name) { ok(Object.is(a, b), name + '（实际=' + JSON.stringify(a) + '）'); }
function answersFor(paper, full) {
  const a = {}, es = {};
  paper.items.forEach(it => { a[it.idx] = full ? it.a : undefined; if (it.type === 'essay') es[it.idx] = full ? it.pts : undefined; });
  return {a, es};
}
function env(subj) { return {pool, examData, course: courses[subj]}; }

['de', 'circuit', 'code'].forEach(subj => {
  ['std', 'mini'].forEach(spec => {
    const p = E.buildPaper(env(subj), {subj, lessons: [], spec});
    const wantN = spec === 'std' ? 44 : 21, wantTotal = spec === 'std' ? 100 : 40;
    eq(p.items.length, wantN, subj + ' ' + spec + ' 题数');
    eq(p.total, wantTotal, subj + ' ' + spec + ' 总分');
    eq(new Set(p.items.map(x => x.q)).size, p.items.length, subj + ' ' + spec + ' 题面无重复');
    ok(p.items.every(x => x.idx >= 1 && x.idx <= p.items.length), subj + ' ' + spec + ' 连续编号');
    ok(p.items.filter(x => x.type === 'choice').every(x => x.opts.length === 4 && x.opts.indexOf(x.a) >= 0), subj + ' ' + spec + ' 选择题四选项且含答案');
    if (subj !== 'code') {
      eq(p.shortfall.length, 0, subj + ' ' + spec + ' 全课无需补题');
    } else {
      /* 数据事实：code 填空只能取无候选串的题库条目，tier4 全部为四候选选择题，故 lv3=0。
         按指令的“同题型其他难度借题”规则补满；这里显式锁定该数据缺口，绝不伪造 shortfall=[]。 */
      eq(p.shortfall.filter(x => x.type === 'fill' && x.lv === 3).length, 1, 'code ' + spec + ' lv3 填空按规则跨难度补题');
    }
    if (spec === 'std' && subj !== 'code') {
      const byLv = E.gradeObjective(p, {}, {}).byLv;
      eq(byLv[1].max, 50, subj + ' 标准卷基础分');
      eq(byLv[2].max, 30, subj + ' 标准卷中档分');
      eq(byLv[3].max, 20, subj + ' 标准卷难题分');
    }
    const full = answersFor(p, true), sum = E.summarize(p, full.a, full.es);
    eq(sum.score, p.total, subj + ' ' + spec + ' 全对总分');
    eq(sum.pct, 100, subj + ' ' + spec + ' 全对百分比');
    eq(E.gradeObjective(p, {}, {}).objectiveScore, 0, subj + ' ' + spec + ' 全空客观分');
  });
});
[['de', 'd01'], ['circuit', 'c01'], ['code', 'py1']].forEach(([subj, lesson]) => {
  const p = E.buildPaper(env(subj), {subj, lessons: [lesson], spec: 'std'});
  eq(p.items.length, 44, subj + ' 局部章节仍出满 44 题');
  ok(p.shortfall.length > 0, subj + ' 局部章节记录补题');
});

const sample = E.buildPaper(env('de'), {subj: 'de', lessons: [], spec: 'std'});
const full = answersFor(sample, true);
const firstChoice = sample.items.find(x => x.type === 'choice');
const essays = sample.items.filter(x => x.type === 'essay');
full.a[firstChoice.idx] = '__wrong__';
full.es[essays[0].idx] = essays[0].pts * 0.5;
full.es[essays[1].idx] = essays[1].pts * 0.6;
const badSum = E.summarize(sample, full.a, full.es);
ok(badSum.wrongIdx.includes(firstChoice.idx), 'wrongIdx 含客观错题');
ok(badSum.wrongIdx.includes(essays[0].idx), 'wrongIdx 含低于 60% 的大题');
ok(!badSum.wrongIdx.includes(essays[1].idx), 'wrongIdx 不含恰达 60% 的大题');
function gradePaper(correct) {
  const p = {items: Array.from({length: 10}, (_, i) => ({idx: i + 1, type: 'judge', a: true, lv: 1, tag: 't', pts: 1}))};
  const a = {};
  for (let i = 1; i <= 10; i++) a[i] = i <= correct;
  return E.summarize(p, a, {});
}
eq(gradePaper(10).grade, '优秀', '90 分以上为优秀');
eq(gradePaper(8).grade, '良好', '80 分为良好');
eq(gradePaper(6).grade, '及格', '60 分为及格');
eq(gradePaper(5).grade, '需努力', '60 分以下为需努力');

ok(E.fillOk('11', '11'), 'fillOk 普通文本');
ok(E.fillOk(' 0.5 ', '1/2'), 'fillOk 小数与分数数值比较');
eq(E.fillOk('0x10', '16'), false, 'fillOk 单边 0x 判错');
ok(E.fillOk('０．５', '1/2'), 'fillOk 全角转半角');
ok(E.normFill(' 2² ') === '2^2', 'normFill 上标数字');
eq(E.nextDue(0, 1000), 1000 + 86400000, 'SRS stage0=1天');
eq(E.nextDue(1, 1000), 1000 + 2 * 86400000, 'SRS stage1=2天');
eq(E.nextDue(2, 1000), 1000 + 4 * 86400000, 'SRS stage2=4天');
eq(E.nextDue(3, 1000), 1000 + 7 * 86400000, 'SRS stage3=7天');
eq(E.nextDue(4, 1000), 1000 + 15 * 86400000, 'SRS stage4=15天');
eq(E.nextDue(9, 1000), 1000 + 15 * 86400000, 'SRS 超档取最后档');
eq(E.reviewAgain(1000), 601000, '再看为 10 分钟');
ok(E.isbn13Ok('9787040444933'), 'ISBN 正例');
eq(E.isbn13Ok('9787040444934'), false, 'ISBN 错校验位');
eq(E.normIsbn('978-7-04-044493-3'), '9787040444933', 'ISBN 去连字符');
eq(E.parseEssayAI('说明{"score":12,"comment":"好"}收尾', 10).score, 10, 'AI 分数截断到满分');
eq(E.parseEssayAI('乱码', 10), null, 'AI 非 JSON 返回 null');
eq(E.fmtClock(65), '01:05', '倒计时格式化');
eq(E.fmtClock(-1), '00:00', '倒计时负数归零');
eq(E.uidOf('de', 'fill', 'abc'), E.uidOf('de', 'fill', 'abc'), 'uid 稳定');

eq(textbooks.books.length, 6, '教材共 6 本');
textbooks.books.forEach(book => {
  ok(E.isbn13Ok(book.isbn), '教材 ISBN 合法：' + book.title);
  const ids = new Set(courses[book.subj].lessons.map(x => x.id));
  book.chapters.forEach(ch => ch.lessons.forEach(id => ok(ids.has(id), book.title + ' 章节映射存在：' + id)));
});

console.log('\n通过 ' + pass + '/' + total);
process.exit(pass === total ? 0 : 1);
