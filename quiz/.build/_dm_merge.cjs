/* 批次十四：dm 题库重排 + 补题合并 → data/pools/dm.json（400 题）
   1) 原有 250 题按分类重新分档（不再沿用旧的错位分档）
   2) 追加 5 个补题模块共 150 题
   3) 全量校验后写回单行 JSON（与 geo.json 等分片格式一致）
*/
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const POOL = path.join(ROOT, 'data', 'pools', 'dm.json');

const MAP = { '集合论': 0, '组合计数': 0, '关系与函数': 1, '图论': 2, '树': 2, '命题逻辑': 3, '谓词逻辑': 4, '代数系统': 4, '布尔代数': 4 };
const TARGET = [70, 83, 91, 77, 79];   // 合计 400

const src = JSON.parse(fs.readFileSync(POOL, 'utf8'));
const groups = [[], [], [], [], []];
let oldCount = 0, unknownCat = [];
for (const k of Object.keys(src)) {
  for (const it of src[k]) {
    oldCount++;
    const d = MAP[String(it[2])];
    if (d == null) { unknownCat.push(it[2]); continue; }
    groups[d].push(it);
  }
}

const extras = [];
for (let i = 0; i < 5; i++) {
  const mod = require(path.join(__dirname, '_dm_s' + i + '.js'));
  for (const e of mod) { extras.push(e); groups[e.g].push(e.it); }
}

/* ---------- 校验 ---------- */
const errs = [];
if (unknownCat.length) errs.push('未知分类：' + [...new Set(unknownCat)].join(','));
if (oldCount !== 250) errs.push('原题数不是 250，实际 ' + oldCount);
if (extras.length !== 150) errs.push('补题数不是 150，实际 ' + extras.length);

const seen = {};
function dupKey(it) { return String(it[0]).replace(/[\s\u3000]/g, '').slice(0, 60); }
const typeStat = {};
groups.forEach((g, d) => {
  if (g.length !== TARGET[d]) errs.push(`档 ${d} 题数 ${g.length} ≠ 目标 ${TARGET[d]}`);
  g.forEach((it, i) => {
    const tag = `档${d}#${i}`;
    if (!Array.isArray(it) || it.length < 5) { errs.push(tag + ' 结构不是 5 元组'); return; }
    const [q, a, cat, alts, meta] = it;
    if (!q || !String(q).trim()) errs.push(tag + ' 题干为空');
    if (!a || !String(a).trim()) errs.push(tag + ' 答案为空');
    if (!meta || typeof meta !== 'object') errs.push(tag + ' meta 缺失');
    const k = dupKey(it);
    if (seen[k]) errs.push(tag + ' 题干与 ' + seen[k] + ' 重复');
    else seen[k] = tag;

    const t = (meta && meta.type) || 'choice';
    typeStat[t] = (typeStat[t] || 0) + 1;
    if (t === 'choice') {
      const arr = String(alts || '').split('|');
      if (arr.length !== 3) errs.push(tag + ' choice 干扰项不是 3 个：' + arr.length);
      if (arr.some(x => !x.trim())) errs.push(tag + ' 有空的干扰项');
      if (arr.includes(String(a))) errs.push(tag + ' 干扰项里出现了答案本身');
    } else {
      if (String(alts || '') !== '') errs.push(tag + ' 非 choice 题不应有干扰项');
    }
    if (t === 'tf' && !['对', '错'].includes(String(a))) errs.push(tag + ' tf 答案必须是 对/错，实际 ' + a);
    if (t === 'calc' && !meta.sol) errs.push(tag + ' calc 缺 sol（解题步骤）');
    if (t === 'proof' && !meta.sol) errs.push(tag + ' proof 缺 sol（参考证明）');
  });
});

if (errs.length) {
  console.log('❌ 校验未通过，共 ' + errs.length + ' 项：');
  errs.slice(0, 40).forEach(e => console.log('  - ' + e));
  if (errs.length > 40) console.log('  ... 其余省略');
  process.exit(1);
}

const out = {};
groups.forEach((g, i) => { out[String(i)] = g; });
const json = JSON.stringify(out);
fs.writeFileSync(POOL, json, 'utf8');

console.log('✅ 已写入 data/pools/dm.json');
console.log('   总题数 ' + groups.reduce((s, g) => s + g.length, 0) + '（原 ' + oldCount + ' + 新 ' + extras.length + '）');
console.log('   各档 ' + groups.map((g, i) => i + ':' + g.length).join(' / '));
console.log('   题型 ' + Object.keys(typeStat).sort().map(k => k + ':' + typeStat[k]).join(' / '));
console.log('   体积 ' + json.length + ' B');
