/* sync-tokens.mjs — 把 shared/tokens.css 同步到各游戏目录内的副本
 *
 * 背景：部分游戏（wild / grass-cutter / night-shift / one-card …）用相对路径
 * `./shared/tokens.css` 引用令牌，而构建链是"整目录复制"，所以这些目录里必须
 * 有一份真实副本，不能只留链接。
 *
 * 纪律：只改"和根文件不同"的副本；改完打印一份清单。加 --check 只检查不写，
 * 供 verify-all 用（副本漂移 = 换台机器构建出两种外观）。
 *
 *   node tools/sync-tokens.mjs          同步
 *   node tools/sync-tokens.mjs --check  只检查（有漂移则退出码 1）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'shared', 'tokens.css');
const checkOnly = process.argv.includes('--check');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const master = fs.readFileSync(SRC);
const masterHash = sha(master);

const targets = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => path.join(ROOT, e.name, 'shared', 'tokens.css'))
  .filter((p) => fs.existsSync(p) && path.resolve(p) !== path.resolve(SRC));

const drift = [];
for (const p of targets) {
  const cur = fs.readFileSync(p);
  if (sha(cur) === masterHash) continue;
  drift.push(p);
  if (!checkOnly) fs.writeFileSync(p, master);
}

if (!targets.length) {
  console.log('[sync-tokens] 没有找到副本（目录结构变了？）');
} else if (!drift.length) {
  console.log(`[sync-tokens] ${targets.length} 份副本全部一致`);
} else {
  const rels = drift.map((p) => path.relative(ROOT, p));
  console.log(`[sync-tokens] ${checkOnly ? '发现漂移' : '已同步'} ${drift.length}/${targets.length}：${rels.join(', ')}`);
  if (checkOnly) process.exit(1);
}
