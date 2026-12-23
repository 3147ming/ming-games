/* 批次八数据质量专项探针：node .build/_probe_b8.cjs
   三项零断言：全库 noExp（code 补强前走白名单）、归一化重复题干、干扰项含答案。 */
const fs = require('fs');
const path = require('path');
const P = require('./_pools.cjs');
const SB = require('./_sandbox.cjs');
const data = P.load();
const normKey = P.normKey;

let pass = 0, total = 0;
function ok(c, n, extra) { total++; if (c) pass++; else console.log('  ✗ ' + n + (extra ? ' :: ' + extra : '')); }

/* 1) 全库 noExp：电路 375 条补齐后应归零；其余允许清单为下一批 code+通用分类补强范围 */
const CODE_REINFORCED = false; /* code 88 条补 exp 后改 true，此时全库 noExp 必须严格为 0 */
const NOEXP_WHITELIST = {
  code: 88, history: 18, science: 18, english: 14,
  common: 17, literature: 16, sports: 13, animals: 15, astronomy: 16, food: 12
};
const noExpBySub = {}, noExpList = [];
for (const s of Object.keys(data)) {
  const groups = Array.isArray(data[s]) ? { flat: data[s] } : data[s];
  for (const g of Object.keys(groups)) groups[g].forEach((it, i) => {
    const m = it[4];
    if (!(m && typeof m.exp === 'string' && m.exp.trim())) {
      noExpBySub[s] = (noExpBySub[s] || 0) + 1;
      noExpList.push(s + '/' + g + '#' + i);
    }
  });
}
const noExpTotal = noExpList.length;
if (CODE_REINFORCED) {
  ok(noExpTotal === 0, '全库 noExp 计数断言为 0', String(noExpTotal));
} else {
  ok(!['circuit', 'de', 'dm', 'prob', 'geo'].some(s => noExpBySub[s]), '电路与四科新题无 noExp', JSON.stringify(noExpBySub));
  const inWhite = Object.keys(noExpBySub).every(s => Object.prototype.hasOwnProperty.call(NOEXP_WHITELIST, s) && noExpBySub[s] <= NOEXP_WHITELIST[s]);
  ok(inWhite, '剩余 noExp 全部落在白名单（code+通用分类，待下一批补强）', JSON.stringify(noExpBySub));
  ok(noExpTotal === 227, '全库 noExp 由 602 降至 227（电路 375 条全部补齐）', String(noExpTotal));
}

/* 2) 归一化重复题干计数为 0（全角转半角 + 去空白） */
const seenQ = {}, seenQA = {};
const dupQ = [], dupQA = [];
for (const s of Object.keys(data)) {
  const groups = Array.isArray(data[s]) ? { flat: data[s] } : data[s];
  for (const g of Object.keys(groups)) groups[g].forEach((it, i) => {
    const q = normKey(it[0]), qa = q + '\u0001' + normKey(it[1]);
    const where = s + '/' + g + '#' + i;
    if (seenQ[q]) dupQ.push(where + ' ↔ ' + seenQ[q]); else seenQ[q] = where;
    if (seenQA[qa]) dupQA.push(where + ' ↔ ' + seenQA[qa]); else seenQA[qa] = where;
  });
}
ok(dupQ.length === 0, '归一化重复题干计数 = 0', dupQ.slice(0, 5).join('; '));
ok(dupQA.length === 0, '归一化题干+答案重复计数 = 0', dupQA.slice(0, 5).join('; '));

/* 3) 干扰项含答案计数为 0（且同题选项无重复） */
let badOpts = 0, dupOpts = 0, custom = 0;
for (const s of Object.keys(data)) {
  const groups = Array.isArray(data[s]) ? { flat: data[s] } : data[s];
  for (const g of Object.keys(groups)) groups[g].forEach((it, i) => {
    if (it[3] == null) return;
    custom++;
    const parts = String(it[3]).split('|');
    if (parts.indexOf(String(it[1])) >= 0) badOpts++;
    if (new Set(parts).size !== parts.length) dupOpts++;
  });
}
ok(badOpts === 0, '干扰项含答案计数 = 0', String(badOpts));
ok(dupOpts === 0, '同题选项重复计数 = 0', String(dupOpts));

/* 4) code 22 条去重复项后：mkFromPool 抽 5 题，opts 长度 4、唯一、含答案 */
const code = SB.E.POOLS.code;
const codeItems = [];
for (const k of Object.keys(code)) {
  const arr = Array.isArray(code[k]) ? code[k] : [];
  arr.forEach(it => { if (it[3] != null) codeItems.push(it); });
}
const sample = codeItems.slice(0, 5);
const sampleRes = sample.map(it => SB.E.mkFromPool(it, codeItems));
ok(sampleRes.every(o => o.opts.length === 4 && new Set(o.opts).size === 4 && o.opts.indexOf(o.a) >= 0),
  'mkFromPool 抽 5 题 opts 长度=4、唯一、含答案',
  sampleRes.map(o => o.opts.length + '/' + new Set(o.opts).size).join(' '));
sampleRes.forEach((o, i) => console.log('  抽样' + (i + 1) + ' opts=' + JSON.stringify(o.opts)));

console.log('=== 批次八数据质量探针：' + pass + '/' + total + ' ===');
process.exit(pass === total ? 0 : 1);
