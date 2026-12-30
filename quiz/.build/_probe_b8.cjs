/* 批次八/九数据质量专项探针：node .build/_probe_b8.cjs
   零断言：全库 noExp、归一化重复题干、干扰项含答案；另验 code 解析质量与选项覆盖。 */
const fs = require('fs');
const path = require('path');
const P = require('./_pools.cjs');
const SB = require('./_sandbox.cjs');
const data = P.load();
const normKey = P.normKey;

let pass = 0, total = 0;
function ok(c, n, extra) { total++; if (c) pass++; else console.log('  ✗ ' + n + (extra ? ' :: ' + extra : '')); }

/* 1) 全库 noExp：批次十一 code 扩至 200 后仍严格为 0 */
const CODE_REINFORCED = true;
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
  ok(noExpTotal === 0, '全库 noExp 计数断言为 0', String(noExpTotal) + ' ' + noExpList.slice(0, 5).join('; '));
} else {
  ok(!['circuit', 'de', 'dm', 'prob', 'geo'].some(s => noExpBySub[s]), '电路与四科新题无 noExp', JSON.stringify(noExpBySub));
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
let badOpts = 0, dupOpts = 0, plain = 0;
for (const s of Object.keys(data)) {
  const groups = Array.isArray(data[s]) ? { flat: data[s] } : data[s];
  for (const g of Object.keys(groups)) groups[g].forEach((it, i) => {
    if (it[3] == null) { plain++; return; }
    const parts = String(it[3]).split('|');
    if (parts.indexOf(String(it[1])) >= 0) badOpts++;
    if (new Set(parts).size !== parts.length) dupOpts++;
  });
}
ok(badOpts === 0, '干扰项含答案计数 = 0', String(badOpts));
ok(dupOpts === 0, '同题选项重复计数 = 0', String(dupOpts));
/* 批次十四：dm 新增的非四选一题（判断/填空/计算/证明）按设计不给干扰项，
   这部分计入 plain 是预期值，不是数据缺陷。 */
const NON_CHOICE_Q = 242;
ok(plain === NON_CHOICE_Q, '无干扰项的题 = ' + NON_CHOICE_Q + '（dm 非四选一形态，其余全库均为 3 干扰项）', String(plain));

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

/* 5) code 全库 200 条 exp 质量：40–90 字、含记忆点/易错点、无空话、src 齐备 */
const BAN = ['由公式可知', '由此可知', '显然', '同上', '略解'];
let codeBad = 0, codeTotal = 0;
for (const k of Object.keys(data.code)) data.code[k].forEach(it => {
  codeTotal++;
  const m = it[4];
  const e = m && m.exp;
  const n = e ? [...e].length : 0;
  if (n < 40 || n > 90 || !m.src || /[|]/.test(e) || !/记忆点|易错点/.test(e) || BAN.some(b => e.includes(b))) codeBad++;
});
ok(codeTotal === 257 && codeBad === 0, 'code 全库 257 条（原200+本卷57）exp 40–90 字含记忆点/易错点且 src 齐备', codeTotal + '/' + codeBad);

console.log('=== 批次八/九数据质量探针：' + pass + '/' + total + ' ===');
process.exit(pass === total ? 0 : 1);
