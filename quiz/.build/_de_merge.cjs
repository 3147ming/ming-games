/* 把「数字电子技术-题库块.json」并入 quiz/data/pools.json 的 de 科目。
   幂等：重复跑结果一致。改题只改块文件再跑一次即可。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const POOLS = path.join(ROOT, 'data', 'pools.json');
const BLOCK = 'C:/Users/31474/OneDrive/Desktop/指令/数字电子技术-题库块.json';

const block = JSON.parse(fs.readFileSync(BLOCK, 'utf8'));
if (!block || !block.de) throw new Error('块文件缺 de 键');
const pools = JSON.parse(fs.readFileSync(POOLS, 'utf8'));
pools.de = block.de;
fs.writeFileSync(POOLS, JSON.stringify(pools, null, 2) + '\n', 'utf8');
console.log('已写入 de：' + ['0', '1', '2', '3', '4'].map(d => d + ':' + pools.de[d].length).join(' '));
