/* inject-ui-detail.mjs — 给"不引用 shared/tokens.css"的单文件游戏补交互细节层
 *
 * 为什么需要这一步：archer / brain-gym / jigsaw / quiz / sleeper / warehouse-strike
 * 是 classic 单文件产物（样式全部内联，自包含），拿不到 shared/tokens.css 里的
 * 全局交互细节（点击高亮 / 双击缩放 / 等宽数字 / 键盘焦点 / 滚动条）。
 *
 * 做法：把同一段 CSS 插到**最后一个 </style> 之前**，用 /* mg-detail *\/ 标记，
 * 已存在就跳过（幂等）。内容和 tokens.css 的"交互细节层"保持一致，
 * 只是把 var() 换成带 fallback 的写法，避免这些页面没有令牌时失效。
 *
 *   node tools/inject-ui-detail.mjs          写入
 *   node tools/inject-ui-detail.mjs --check  只检查（缺则退出码 1）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

/* 目标页：样式内联、且没有 shared/tokens.css 的入口 */
const PAGES = ['archer', 'brain-gym', 'jigsaw', 'quiz', 'sleeper'];
/* 样式在独立 css 里（同样没接令牌）的入口：直接追加到 css 末尾 */
const CSS_FILES = ['warehouse-strike/styles/hud.css', 'zhaoyun-demo/styles.css'];

const MARK = '/* mg-detail:begin */';
const BLOCK = `${MARK}
/* 交互细节兜底（与 shared/tokens.css 的"交互细节层"同源，勿单独改这里） */
*,*::before,*::after{-webkit-tap-highlight-color:transparent}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
button,[role="button"],summary,label[for],a[href]{touch-action:manipulation}
button,[role="button"]{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
img,svg,canvas{-webkit-user-drag:none}
body{font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1}
:focus-visible{outline:2px solid #f3c14b;outline-offset:2px}
::selection{background:rgba(243,193,75,.32);color:inherit}
::-webkit-scrollbar{width:8px;height:8px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:rgba(128,128,128,.32);border-radius:999px}
::-webkit-scrollbar-corner{background:transparent}
/* mg-detail:end */
`;

const missing = [];
const done = [];
for (const dir of PAGES) {
  const file = path.join(ROOT, dir, 'index.html');
  if (!fs.existsSync(file)) { console.log(`[ui-detail] 跳过（无入口）：${dir}`); continue; }
  const html = fs.readFileSync(file, 'utf8');
  if (html.includes(MARK)) { done.push(dir); continue; }

  const at = html.lastIndexOf('</style>');
  if (at < 0) { console.log(`[ui-detail] 跳过（无内联样式）：${dir}`); continue; }

  missing.push(dir);
  if (checkOnly) continue;
  fs.writeFileSync(file, html.slice(0, at) + BLOCK + html.slice(at));
}

/* 外链 css：整份文件末尾追加（css 没有结束标记，直接拼接即可） */
for (const rel of CSS_FILES) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) { console.log(`[ui-detail] 跳过（无样式文件）：${rel}`); continue; }
  const css = fs.readFileSync(file, 'utf8');
  if (css.includes(MARK)) { done.push(rel); continue; }
  missing.push(rel);
  if (checkOnly) continue;
  fs.writeFileSync(file, css.replace(/\s*$/, '\n\n') + BLOCK);
}

if (!missing.length) {
  console.log(`[ui-detail] ${done.length} 页均已包含细节层`);
} else {
  console.log(`[ui-detail] ${checkOnly ? '缺细节层' : '已注入'} ${missing.length} 页：${missing.join(', ')}`);
  if (checkOnly) process.exit(1);
}
