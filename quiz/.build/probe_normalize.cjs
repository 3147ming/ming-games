/* 答案字母归一化探针：验证 normAnswer 把「字母答案」（a:"B"）映射为选项文本，
   且归一化后 validItem 通过、含 exp/src 时 examLike 不再拦。纯函数 Node 沙箱，秒级。 */
const SB = require('./_sandbox.cjs');
const E = SB.E;

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (extra != null ? ' → ' + extra : '')); }
}

console.log('=== 1) 字母答案归一化 ===');
const q1 = { q: '题干', a: 'B', opts: ['甲', '乙', '丙', '丁'] };
E.normAnswer(q1);
ok(q1.a === '乙', 'a:"B" → 归一化为 opts[1]「乙」', 'a=' + JSON.stringify(q1.a));

console.log('=== 2) 非四选一 / 已是文本 不误改 ===');
const q2 = { q: '题干', a: '2', opts: [] };
E.normAnswer(q2);
ok(q2.a === '2' && Array.isArray(q2.opts) && q2.opts.length === 0, 'opts=[] 原样返回', JSON.stringify(q2));
const q3 = { q: '题干', a: '丙', opts: ['甲', '乙', '丙', '丁'] };
E.normAnswer(q3);
ok(q3.a === '丙', '答案已是选项文本 原样返回', 'a=' + JSON.stringify(q3.a));

console.log('=== 3) 归一化后 validItem / examLike 通过 ===');
const q4 = { q: '题干', a: 'B', opts: ['甲', '乙', '丙', '丁'], exp: '解析', src: '来源' };
E.normAnswer(q4);
ok(E.validItem(q4) === true, '归一化后 validItem 通过', JSON.stringify(q4));
ok(E.examLike(q4) === true, '归一化后（含 exp/src）examLike 不再拦', JSON.stringify(q4));

console.log('\n=== 答案字母归一化探针：' + pass + '/' + (pass + fail) + ' 通过 ===');
process.exit(fail ? 1 : 0);
