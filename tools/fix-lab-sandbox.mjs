/* fix-lab-sandbox.mjs — 修正「电路实验 · 沙盒版」入口的资源路径
 *
 * 背景：lab-sandbox 与 circuit-lab 是同一套逻辑（36/36 个 js 文件 SHA256 全等），
 * 为了不重复拷 36 个模块，lab-sandbox 目录里只放一个 index.html，
 * 所有资源引用必须指回 ../circuit-lab/。
 *
 * ★ 2026-12-01 修的一个真 bug：
 *   生成这段入口的旧实现用 /(["'])\.\/(js|css|shared…)\// 匹配，只认 `./css/main.css`。
 *   而源入口写的是 `css/main.css`（无 ./），一条都没被重写 ——
 *   结果 lab-sandbox 请求自己目录下的 css/main.css / js/app.js 全部 404，
 *   点进去是一屏裸 HTML（三个 404 + 一条 SW 注册失败）。
 *   现在两种写法都认，并且是幂等的：已经指回 ../circuit-lab/ 的不会二次加前缀。
 *
 * 顺带摘掉 SW 注册：ServiceWorker 的 scope 不能跨目录，
 * 注册 ../circuit-lab/sw.js 会被浏览器拒绝并在控制台报错。
 *
 *   node tools/fix-lab-sandbox.mjs          修正
 *   node tools/fix-lab-sandbox.mjs --check  只检查（有裸相对引用则退出码 1）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'lab-sandbox', 'index.html');
const CHECK = process.argv.includes('--check');

if (!fs.existsSync(FILE)) {
  console.log('[lab-sandbox] 没有 lab-sandbox/index.html，跳过');
  process.exit(0);
}

const before = fs.readFileSync(FILE, 'utf8');
let html = before
  /* 资源目录：带不带 ./ 都命中；排除外链、已是 ../ 的、以及绝对路径 */
  .replace(/(["'])(?!https?:|\.\.\/|\/)(?:\.\/)?(js|css|shared|examples|icons|vendor)\//g, '$1../circuit-lab/$2/')
  /* 清单文件（SW 单独处理，不能跨目录注册） */
  .replace(/(["'])manifest\.json\1/g, "$1../circuit-lab/manifest.json$1")
  /* SW 注册：整段摘掉（离线包内两者同属一个 SW 范围，不需要第二份） */
  .replace(/<script>\s*if\s*\(['"]serviceWorker['"]\s+in\s+navigator\)[\s\S]*?<\/script>/g, '');

/* 自检：还有没有指向自身目录的资源引用 */
const bare = [...html.matchAll(/(?:href|src)=["'](?!https?:|\.\.\/|\/|data:|#)([^"']+\.(?:css|js|json|webp|png|svg))["']/g)]
  .map((m) => m[1])
  .filter((p) => !p.startsWith('../'));

if (CHECK) {
  if (html !== before || bare.length) {
    console.log(`[lab-sandbox] 需修正：${bare.length ? bare.slice(0, 4).join(', ') : '引用写法过期'}`);
    process.exit(1);
  }
  console.log('[lab-sandbox] 资源引用已全部指回 ../circuit-lab/');
} else {
  if (html !== before) fs.writeFileSync(FILE, html);
  console.log(`[lab-sandbox] ${html !== before ? '已修正' : '无需改动'}${bare.length ? `（仍有 ${bare.length} 处裸引用：${bare.slice(0, 4).join(', ')}）` : ''}`);
}
