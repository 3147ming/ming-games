/* first-paint.mjs — 干掉首帧白闪
 *
 * 现象：深色游戏第一次打开，或从大厅点进来时，会有一帧白底（有的机器上是两帧），
 * 像闪了一下闪光灯。原因是浏览器在解析到外部样式表之前就画了背景 —— 而 30 款
 * 游戏的 body 背景全在外部 / 内联 <style> 里。
 *
 * 做法：在 <head> 最前面塞一条内联样式，用 theme-color 同色先铺一层底。
 * 它会在**任何外部资源之前**生效（<style> 是渲染阻塞的），等游戏自己的背景
 * 铺上来后自然被覆盖，视觉上完全不可见，只是把那一帧白换成那一帧深。
 *
 * 顺带补 overscroll-behavior：手机上把页面往上拖时不再整页回弹 / 触发下拉刷新，
 * 手感更像原生 App（canvas 游戏最明显 —— 拖动角色时页面跟着上下弹）。
 *
 *   node tools/first-paint.mjs          写入
 *   node tools/first-paint.mjs --check  只检查
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');
const MARK = '<!-- mg-firstpaint -->';
/* 个别页面 theme-color 与页面底色不同（quiz 的 theme 是品牌紫，底色是浅紫纸），
   首帧底色取"页面底色"而不是地址栏色，否则会先闪一帧紫。 */
const OVERRIDE = { quiz: '#f3eefe' };

const dirs = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter((e) => e.isDirectory() && !['dist', 'offline', 'node_modules', 'src', 'tools', '_dev', '_deploy_gym', '_docx_gen', 'shared', 'covers', 'assets-free'].includes(e.name))
  .map((e) => e.name)
  .filter((d) => fs.existsSync(path.join(ROOT, d, 'index.html')));

const missing = [];
const done = [];
const STRIP = /<!-- mg-firstpaint --><style>[\s\S]*?<\/style>\n?/;
for (const dir of dirs) {
  const file = path.join(ROOT, dir, 'index.html');
  let html = fs.readFileSync(file, 'utf8');
  const had = html.includes(MARK);
  /* 重跑时先摘掉旧块 —— 保证插入位置可以随规范调整（如 charset 必须在最前） */
  html = html.replace(STRIP, '');

  const theme = OVERRIDE[dir] || (html.match(/name=["']theme-color["'][^>]*content=["']([^"']+)["']/i)
    || html.match(/content=["']([^"']+)["'][^>]*name=["']theme-color["']/i) || [])[1];
  if (!theme) { console.log(`[first-paint] 跳过（无 theme-color）：${dir}`); continue; }

  if (had && checkOnly) { done.push(dir); continue; }
  missing.push(dir);
  if (checkOnly) { continue; }

  const block = `${MARK}<style>html{background-color:${theme};overscroll-behavior:none}body{overscroll-behavior:none}</style>`;
  /* 插在 charset 之后（规范要求 charset 是 head 里第一个元素，声明须在前 1024 字节内），
     没有 charset 时退回 <head> 之后。位置仍先于任何外部资源，首帧即生效。 */
  const cs = html.match(/<meta[^>]+charset[^>]*>/i);
  const hd = html.match(/<head[^>]*>/i);
  const at = cs ? cs.index + cs[0].length : (hd ? hd.index + hd[0].length : 0);
  html = html.slice(0, at) + '\n' + block + html.slice(at);
  fs.writeFileSync(file, html);
}

if (!missing.length) console.log(`[first-paint] ${done.length} 页已带首帧底色`);
else {
  console.log(`[first-paint] ${checkOnly ? '缺首帧底色' : '已注入'} ${missing.length} 页：${missing.join(', ')}`);
  if (checkOnly) process.exit(1);
}
