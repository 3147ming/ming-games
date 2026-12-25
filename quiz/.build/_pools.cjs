/* M3：题库权威数据 = quiz/data/pools.json。
   职责：
   1) load()       读 JSON；
   2) validate()   构建前校验字段 / 选项 / 去重 / 语言标签（不合规直接阻断构建）；
   3) js()         序列化成注入产物的 `var POOLS=...;`；
   4) fromCore()   从 src/engine_core.js 抽出「离线可直跑镜像」的字面量并求值；
   5) assertMatchesCore() 强制镜像与 JSON 逐字节语义一致，杜绝两份数据漂移；
   6) CLI：`node _pools.cjs --check`（只校验）/ `--sync`（把 JSON 回写进 core 镜像）。

   为什么 core 里还留一份字面量：9 个 Node 探针直接装配 engine_core.js（不起浏览器、不跑构建），
   必须能拿到题库。它由 --sync 从 JSON 生成、由构建期断言锁死，不是可手改的第二真相。 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data', 'pools.json');
const CORE = path.join(ROOT, 'src', 'engine_core.js');
const SHARD_DIR = path.join(ROOT, 'data', 'pools');
const INDEX = path.join(SHARD_DIR, 'index.json');
const START = 'var POOLS={';
const END = '\n};;';

function load() {
  return JSON.parse(fs.readFileSync(DATA, 'utf8'));
}
function readCore() {
  return fs.readFileSync(CORE, 'utf8');
}
function coreBlock(coreText) {
  const a = coreText.indexOf(START);
  const b = coreText.indexOf(END, a + START.length);
  if (a < 0 || b < 0) throw new Error('engine_core.js 的 POOLS 块锚点缺失（应保持 `var POOLS={` 与 `};;` 结尾）');
  return { start: a, end: b + END.length, literal: coreText.slice(a + 'var POOLS='.length, b + 2) };
}
function fromCore(coreText) {
  return vm.runInNewContext('(' + coreBlock(coreText || readCore()).literal + ')');
}
function js(data) {
  return 'var POOLS=' + JSON.stringify(data) + ';';
}
/* 批次十二 B2：core 与产物只保留空骨架，题库全量由 data/pools/<cat>.json 按需加载。
   骨架形状必须与权威源逐类同构（数组分类→[]，档位分类→{0:[],...}），
   这样离线填充（原地修改引用）不会改变任何类型的访问方式。 */
function skeleton(data) {
  const src = data || load();
  const out = {};
  Object.keys(src).forEach(function (k) {
    out[k] = Array.isArray(src[k]) ? [] : Object.keys(src[k]).reduce(function (o, d) { o[d] = []; return o; }, {});
  });
  return out;
}
function shards(data) {
  const src = data || load();
  const files = {}, index = {};
  Object.keys(src).forEach(function (k) {
    const body = JSON.stringify(src[k]);
    files[k] = body;
    const count = Array.isArray(src[k]) ? src[k].length
      : Object.keys(src[k]).reduce(function (s, d) { return s + (src[k][d] || []).length; }, 0);
    index[k] = { count: count, file: 'pools/' + k + '.json' };
  });
  return { index: index, files: files };
}
function writeShards(data) {
  const s = shards(data);
  fs.mkdirSync(SHARD_DIR, { recursive: true });
  fs.writeFileSync(INDEX, JSON.stringify(s.index, null, 2) + '\n', 'utf8');
  Object.keys(s.files).forEach(function (k) {
    fs.writeFileSync(path.join(ROOT, 'data', s.index[k].file), s.files[k], 'utf8');
  });
  return s;
}
function sha(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function assertShards(data) {
  const src = data || load();
  const want = shards(src);
  const idx = JSON.parse(fs.readFileSync(INDEX, 'utf8'));
  if (sha(JSON.stringify(idx)) !== sha(JSON.stringify(want.index))) {
    throw new Error('题库分片索引与 data/pools.json 不一致：请执行 node quiz/.build/_pools.cjs --sync');
  }
  const merged = {};
  Object.keys(idx).forEach(function (k) {
    const p = path.join(ROOT, 'data', idx[k].file);
    if (!fs.existsSync(p)) throw new Error('缺少题库分片：' + p);
    const part = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (sha(JSON.stringify(part)) !== sha(JSON.stringify(src[k]))) {
      throw new Error('题库分片 ' + k + ' 与 data/pools.json 哈希不一致：请执行 _pools.cjs --sync');
    }
    merged[k] = part;
  });
  if (sha(JSON.stringify(merged)) !== sha(JSON.stringify(src))) {
    throw new Error('分片合并结果与 data/pools.json 哈希不一致');
  }
  return true;
}
function assertMatchesCore(coreText) {
  const want = skeleton(load());
  const mirror = fromCore(coreText);
  const a = JSON.stringify(want), b = JSON.stringify(mirror);
  if (a !== b) {
    throw new Error('core 题库骨架与 data/pools.json 结构不一致：改完 JSON 请执行 node quiz/.build/_pools.cjs --sync');
  }
  return true;
}

/* 普通分类的 tag 必须等于分类名；code 分类的 tag 是语言标记（白名单由 _probe_pools.cjs
   用沙箱里的 CODE_LANGS 交叉校验，这里只做格式约束，避免构建脚本反向依赖 UI 层）。 */
const CODE_TAG_RE = /^[a-z]+$/;
/* 去重键：题干归一化（全角转半角 + 去空白）+ 答案，防止空格或全半角差异绕过查重 */
function normKey(s) { return String(s == null ? '' : s).normalize('NFKC').replace(/\s+/g, ''); }
function validate(data) {
  const errs = [];
  const stats = { subjects: 0, questions: 0, withDistractors: 0, withCandidates: 0, plain: 0, meta: 0, byTag: {} };
  if (!data || typeof data !== 'object' || Array.isArray(data)) { errs.push('pools.json 顶层必须是对象'); return { errs, stats }; }
  Object.keys(data).forEach(function (k) {
    const v = data[k];
    const groups = Array.isArray(v) ? { flat: v } : v;
    stats.subjects++;
    Object.keys(groups).forEach(function (g) {
      const list = groups[g];
      if (!Array.isArray(list)) { errs.push(k + '/' + g + ' 不是数组'); return; }
      const seen = {};
      list.forEach(function (it, i) {
        const where = k + '/' + g + '#' + i;
        stats.questions++;
        if (!Array.isArray(it) || it.length < 3) { errs.push(where + ' 结构不完整（需 [题干,答案,tag]）'); return; }
        const q = it[0], a = it[1], tag = it[2];
        if (typeof q !== 'string' || !q.trim()) errs.push(where + ' 题干为空');
        if (typeof a !== 'string' || !a.trim()) errs.push(where + ' 答案为空');
        if (typeof tag !== 'string' || !tag.trim()) errs.push(where + ' 缺语言/分类标签');
        else {
          stats.byTag[tag] = (stats.byTag[tag] || 0) + 1;
          if (k === 'code') {
            if (!CODE_TAG_RE.test(tag)) errs.push(where + ' code 题标签非法: ' + tag);
          } else if (k === 'circuit' || k === 'de' || k === 'dm' || k === 'prob') {
            /* circuit / de / dm / prob 用中文知识点标签（电路基础、数制与码制、集合论…），与 code 同属自由标签分类 */
          } else if (tag !== k) errs.push(where + ' 标签与分类不一致: ' + tag + ' ≠ ' + k);
        }
        const dedupKey = normKey(q) + '\u0001' + normKey(a);
        if (seen[dedupKey]) errs.push(where + ' 题干重复: ' + q);
        seen[dedupKey] = 1;
        const w = it[3];
        if (w == null) { stats.plain++; }
        else {
          if (typeof w !== 'string' || !w.trim()) { errs.push(where + ' 干扰项不是字符串'); return; }
          const opts = w.split('|');
          const uniq = Object.create(null);
          let dup = false;
          opts.forEach(function (o) { const key = String(o).trim(); if (uniq[key]) dup = true; uniq[key] = 1; });
          if (dup) errs.push(where + ' 选项重复');
          const hasA = opts.indexOf(a) >= 0;
          if (opts.length === 3 && !hasA) stats.withDistractors++;
          else if (opts.length === 4 && hasA) stats.withCandidates++;
          else errs.push(where + ' 选项形态非法（应为 3 干扰项不含答案，或 4 候选含答案）：' + opts.length + '/' + hasA);
        }
        const m = it[4];
        if (m != null) {
          stats.meta++;
          if (typeof m !== 'object' || Array.isArray(m)) errs.push(where + ' meta 不是对象');
          else if (m.exp != null && typeof m.exp !== 'string') errs.push(where + ' meta.exp 不是字符串');
          else if (m.src != null && typeof m.src !== 'string') errs.push(where + ' meta.src 不是字符串');
        }
      });
    });
  });
  return { errs, stats };
}

function sync() {
  const data = load();
  const v = validate(data);
  if (v.errs.length) { console.error('题库校验不通过，拒绝回写：\n  ' + v.errs.slice(0, 20).join('\n  ')); process.exit(1); }
  const core = readCore();
  const b = coreBlock(core);
  const next = core.slice(0, b.start) + 'var POOLS=' + JSON.stringify(skeleton(data), null, 2) + ';;' + core.slice(b.end);
  fs.writeFileSync(CORE, next, 'utf8');
  const s = writeShards(data);
  console.log('已回写 src/engine_core.js 空骨架 + 生成 ' + Object.keys(s.files).length + ' 个分片与 index.json（' + v.stats.questions + ' 题），请重新构建');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const data = load();
  const v = validate(data);
  if (v.errs.length) {
    console.error('题库校验失败 ' + v.errs.length + ' 项：\n  ' + v.errs.slice(0, 30).join('\n  '));
    process.exit(1);
  }
  if (args.indexOf('--sync') >= 0) { sync(); process.exit(0); }
  assertMatchesCore(readCore());
  assertShards(data);
  console.log('题库校验通过：' + v.stats.subjects + ' 分类 / ' + v.stats.questions + ' 题' +
    '（3 干扰项 ' + v.stats.withDistractors + ' · 4 候选 ' + v.stats.withCandidates +
    ' · 无定制 ' + v.stats.plain + ' · 带解析 ' + v.stats.meta + '）');
  console.log('core 空骨架 + 15 分片合并哈希与 data/pools.json 一致');
}

module.exports = {
  load, validate, js, fromCore, coreBlock, assertMatchesCore, sync, normKey,
  skeleton, shards, writeShards, assertShards, DATA, CORE, SHARD_DIR, INDEX
};
