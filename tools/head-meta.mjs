/* head-meta.mjs — 给每款游戏的 <head> 补齐"进浏览器就像个 App"的三条元信息
 *
 * 缺什么、为什么重要：
 *   theme-color   安卓 Chrome / 微信 / Edge 的地址栏会取这个色。不写就取白色，
 *                 深色游戏一进页面顶部就横着一条白边，观感立刻"网页感"。
 *   color-scheme  告诉浏览器原生控件（input / select / 滚动条 / 表单校验气泡）
 *                 该用哪套配色。不写时系统浅色 → 深色游戏里冒出白底黑字下拉框。
 *   description   分享到微信 / 微博 / Slack 时的摘要；没有就只剩一个标题。
 *
 * 颜色取自**实际渲染出的背景像素**（无头浏览器截图采样角落 3 点），
 * 不是从 CSS 里猜的 —— 很多页面底色画在渐变层或伪元素上，读 body 得到的是透明。
 *
 *   node tools/head-meta.mjs          写入
 *   node tools/head-meta.mjs --check  只检查
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

/* dir: [theme-color, color-scheme, description] */
const META = {
  archer:            ['#0c0617', 'dark',  '拉弓、瞄准、放箭。敌人会冲刺、会包抄，一箭一条命。'],
  'brain-gym':       ['#f7f0e0', 'light', '记忆、反应、计算九大类训练，每日一组，看曲线往上走。'],
  brick:             ['#0c1a29', 'dark',  '打砖块，但每一关都有新花样：激光、扩板、多球。'],
  'circuit-lab':     ['#1e1d28', 'dark',  '连线、通电、看电流跑起来。中学电路的动手版。'],
  diner:             ['#090405', 'dark',  '深夜食堂，一人一锅。配菜、上菜、算账，别让客人等太久。'],
  doudizhu:          ['#102117', 'dark',  '三人斗地主，叫地主、抢地主、春天翻倍，规则一条不少。'],
  dragonchess:       ['#1b1712', 'dark',  '龙凤对垒的棋盘博弈，龙走直线、凤走斜线，吃子即换位。'],
  'grass-cutter':    ['#0c1014', 'dark',  '千军万马割草，越割越强，撑到最后一波。'],
  jigsaw:            ['#f5efe5', 'light', '拖、转、拼。没有原图打底，只靠边缘和颜色认位置。'],
  legion:            ['#04080e', 'dark',  '雪国军团，排兵布阵守城墙，二十波攻城。'],
  liar:              ['#20150f', 'dark',  '骗子酒馆：叫牌、质疑、开牌，谁在说谎？'],
  mahjong:           ['#0d231b', 'dark',  '四人麻将，吃碰杠听，一局到底。'],
  'metro-runner':    ['#0d1927', 'dark',  '地铁跑酷：换道、起跳、滑铲，别撞上迎面来的车厢。'],
  'neon-rhythm':     ['#0c0513', 'dark',  '霓虹律动，跟着节拍敲，连击不断。'],
  'night-shift':     ['#0b0d12', 'dark',  '夜班便利店：进货、上架、结账，天亮前别倒闭。'],
  'one-card':        ['#0f0d0c', 'dark',  '一世一牌：四条流派线，一局只带一张牌，打完整世。'],
  'paper-maze':      ['#14110f', 'dark',  '纸上迷城：读文字、找线索、开门，走出这座城。'],
  'pixel-runner':    ['#0e132c', 'dark',  '像素跑酷：点一下起跳，按住跳更高，下滑滑铲。'],
  quiz:              ['#fdfcff', 'light', '刷题、记错题、按遗忘曲线复习，直到这一题不会再错。'],
  rulecraft:         ['#120f1d', 'dark',  '规则工坊：用一句话描述规则，立刻变成能玩的棋盘。'],
  shanhai:           ['#0c120d', 'dark',  '山海拾遗：残卷战棋，棋子在古地图上落子成局。'],
  sleeper:           ['#06090e', 'dark',  '躺平守夜：挂机也能变强，但守到天亮才算数。'],
  slide:             ['#20180f', 'dark',  '华容道：挪开挡路的块，让主角走出出口。'],
  soudache:          ['#0d0f13', 'dark',  '搜打撤：搜刮、交火、撤离，带出去的才算你的。'],
  sudoku:            ['#f7f1e5', 'light', '数独速递，每行每列每宫一到九，一个都不能重。'],
  tap:               ['#130c24', 'dark',  '节奏拍打：看准落点敲下去，越快越准分越高。'],
  territory:         ['#19132f', 'dark',  '占位棋：落子圈地，谁围得多谁赢。'],
  tongxin:           ['#171f27', 'dark',  '同心：四人对局，配合着把牌打干净。'],
  trio:              ['#19131e', 'dark',  '三张牌：押注、跟注、比大小，诈与不诈之间。'],
  'warehouse-strike':['#030508', 'dark',  '丧尸仓库：第一人称清场，弹匣打完要换弹。'],
  wild:              ['#0f0d0c', 'dark',  '荒野：一把弓，一片荒地，活到天亮。'],
  wuyouk:            ['#1f1727', 'dark',  '510K：五人牌局，先出完手牌者胜。'],
  zhaoyun:           ['#eee8dd', 'light', '赵云与阿斗：长坂坡上护主突围，一路七进七出。'],
};

const missing = [];
const done = [];
for (const [dir, [theme, scheme, desc]] of Object.entries(META)) {
  const file = path.join(ROOT, dir, 'index.html');
  if (!fs.existsSync(file)) { console.log(`[head-meta] 跳过（无入口）：${dir}`); continue; }
  let html = fs.readFileSync(file, 'utf8');
  if (html.includes('name="theme-color"') && html.includes('name="color-scheme"') && html.includes('name="description"')) {
    done.push(dir); continue;
  }
  missing.push(dir);
  if (checkOnly) continue;

  const add = [];
  if (!/name=["']color-scheme["']/.test(html)) add.push(`<meta name="color-scheme" content="${scheme}" />`);
  if (!/name=["']theme-color["']/.test(html)) add.push(`<meta name="theme-color" content="${theme}" />`);
  if (!/name=["']description["']/.test(html)) add.push(`<meta name="description" content="${desc}" />`);
  if (!add.length) continue;

  /* 插在 viewport 之后（紧跟 charset/viewport 是通行顺序）；没有就插在 <title> 之后 */
  const block = '\n  ' + add.join('\n  ');
  const vp = html.match(/<meta[^>]+name=["']viewport["'][^>]*>/i);
  if (vp) {
    const at = vp.index + vp[0].length;
    html = html.slice(0, at) + block + html.slice(at);
  } else {
    const t = html.match(/<\/title>/i);
    const at = t ? t.index + t[0].length : html.indexOf('<head>') + 6;
    html = html.slice(0, at) + block + html.slice(at);
  }
  fs.writeFileSync(file, html);
}

if (!missing.length) console.log(`[head-meta] ${done.length} 页元信息齐备`);
else {
  console.log(`[head-meta] ${checkOnly ? '缺元信息' : '已补齐'} ${missing.length} 页：${missing.join(', ')}`);
  if (checkOnly) process.exit(1);
}
