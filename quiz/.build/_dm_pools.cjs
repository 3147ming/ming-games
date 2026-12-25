/* 把新生成的 dm 分片（400 题）写回权威源 data/pools.json 的 dm 键，
   之后由 _pools.cjs --sync 重算全部分片与 core 镜像。 */
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data', 'pools.json');
const SHARD = path.join(ROOT, 'data', 'pools', 'dm.json');

const pools = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const dm = JSON.parse(fs.readFileSync(SHARD, 'utf8'));
const n = Object.keys(dm).reduce((s, k) => s + dm[k].length, 0);
if (!pools.dm) throw new Error('pools.json 里没有 dm 键');
const before = Object.keys(pools.dm).reduce((s, k) => s + pools.dm[k].length, 0);
if (n !== 400) throw new Error('新 dm 题数是 ' + n + '，不是 400，拒绝写入');
pools.dm = dm;
fs.writeFileSync(DATA, JSON.stringify(pools), 'utf8');
console.log('✅ pools.json 的 dm 已更新：' + before + ' → ' + n + ' 题，文件 ' + fs.statSync(DATA).size + ' B');
