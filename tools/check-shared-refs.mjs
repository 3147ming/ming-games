/* check-shared-refs.mjs — 静态门禁：HTML 里指向「本目录 shared/」的引用必须真实存在
 *
 * 背景：
 *   源站共享资源在仓库根 shared/，游戏产物在 games/<id>/。源码里写 ../shared/xxx
 *   是正确的（指向根），但若顺手写成 ./shared/xxx 或 shared/xxx，浏览器就会去
 *   「当前目录/shared/」找。那个目录通常只有 tokens.css，于是拿到 SPA 兜底 HTML
 *   （HTTP 200 但 content-type: text/html），控制台报：
 *     Refused to apply style/script ... MIME type ('text/html') is not executable
 *
 *   2026-11-30 在 /raid/ /card/ 等旧 id 路径上见过这个症状：fallback 到首页后，
 *   首页里的 ./shared/detail-polish.css 在 /raid/ 基址下解析错。同类错误若发生在
 *   源码 HTML 里，全站打磨层会静默失效，只有打开控制台才看得见。
 *
 * 规则：
 *   扫描所有源码 HTML（排除产物目录），找出 href/src 里指向本目录 shared/ 的引用
 *   （./shared/x 或 shared/x，不含 ../shared/），解析到该 HTML 所在目录，
 *   文件不存在即失败。../shared/x 不检查 —— 那是游戏目录引用根 shared/ 的正常写法。
 *
 *   node tools/check-shared-refs.mjs          检查（默认）
 *   node tools/check-shared-refs.mjs --check  同上（供 verify-all 用）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/* 产物目录不扫：它们是构建期生成的，src 已经过 build-offline 内联/重写，
   拿产物里的引用反过来约束源码只会产生误报。 */
const SKIP = new Set(['dist', 'offline', 'node_modules', '.git', '.wrangler', '_docx_gen']);

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(ent.name) || ent.name.startsWith('.')) continue;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs, out);
    else if (ent.name.toLowerCase().endsWith('.html')) out.push(abs);
  }
  return out;
}

const htmls = walk(ROOT);
const re = /\b(?:href|src)\s*=\s*(["'])([^"']+)\1/gi;
const errors = [];
let refs = 0;

for (const file of htmls) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const dir = path.posix.dirname(rel);
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(re)) {
    const raw = m[2].trim();
    if (!(raw.startsWith('./shared/') || raw.startsWith('shared/'))) continue;
    refs++;
    const clean = raw.split(/[?#]/)[0];
    const target = path.posix.normalize(path.posix.join(dir, clean));
    if (!fs.existsSync(path.join(ROOT, target))) {
      errors.push(`${rel}: ${raw} -> ${target}（文件不存在）`);
    }
  }
}

if (errors.length) {
  console.log(`[shared-refs] ✗ ${errors.length} 处本目录 shared 引用指向不存在的文件：`);
  errors.forEach((e) => console.log('  ' + e));
  process.exit(1);
}
console.log(`[shared-refs] ✓ 扫描 ${htmls.length} 个 HTML，${refs} 处 ./shared 引用全部有效`);
