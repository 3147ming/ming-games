/**
 * Regenerate sw.js for all 12 games from tools/sw-template.js
 * (replaces the earlier cache-first-for-navigation version).
 *
 * 路径基于本文件位置推导，不再依赖作者本机路径；
 * 传参可只重建指定游戏，例如：node tools/gen-sw.mjs wild grass-cutter
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALL_GAMES = ['wild','one-card','soudache','night-shift','brain-gym','circuit-lab',
                   'grass-cutter','paper-maze','neon-rhythm','pixel-runner','shanhai','zhaoyun'];
const games = process.argv.slice(2).length ? process.argv.slice(2) : ALL_GAMES;

const tplPath = path.join(ROOT, 'tools', 'sw-template.js');
const template = fs.readFileSync(tplPath, 'utf8');

for (const dir of games) {
  const dirPath = path.join(ROOT, dir);
  if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
    console.log(dir + ': skipped (目录不存在)');
    continue;
  }
  const sw = template.split('<%= DIR %>').join(dir);
  fs.writeFileSync(path.join(dirPath, 'sw.js'), sw, 'utf8');
  console.log(dir + ': sw.js regenerated (network-first navigation)');
}
console.log('done');
