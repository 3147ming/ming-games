/**
 * sync-cf-pages.mjs — 夜班便利店 Cloudflare Pages 一键同步（推送即自动部署）
 *
 * 一条命令：把本地主仓的可部署静态内容同步到 CF 静态包分支，提交并推送。
 * CF Pages 连着该分支（GitHub 集成），push 后由 CF 自动构建上线。
 *
 * 用法：
 *   node tools/sync-cf-pages.mjs              # 同步 → 提交 → 推送 → 验证线上生效
 *   node tools/sync-cf-pages.mjs --check      # 预演：在临时目录跑完整同步+校验，不碰 CF worktree
 *   node tools/sync-cf-pages.mjs --no-push    # 同步并提交，但不推送（本地预演）
 *   node tools/sync-cf-pages.mjs --no-verify  # 推送后不轮询线上（省 1~2 分钟）
 *   node tools/sync-cf-pages.mjs --verify-only # 只比对本地静态包与线上，不提交不推送
 *
 * 环境变量覆盖路径：NS_SRC / NS_HUB_REPO / NS_CF_WORKTREE / NS_GIT / NS_SITE / NS_CURL
 *
 * ─────────────────────────────────────────────────────────────────────
 * 为什么需要这个脚本（2026-12-05 建 CF 站时固化）：
 *
 *   ① 本地 deploy/ 被 .gitignore 忽略，推不上 GitHub；CF Pages 的 GitHub
 *      集成部署的是「仓库里的某个分支」，不是本机的 deploy/。
 *   ② cf-pages-nightshift 分支根 = 静态包，构建命令留空、输出目录 /。
 *      它必须自包含，不能引用 HUB 全站层的 ../shared/。
 *   ③ 本地 index.html 引用 ../shared/detail-polish.*（HUB 全站层），单站根
 *      路径下没有父目录 → 同步时改写成 ./shared/，并把文件补进包内。
 *   ④ CF 包不含 tools/tests/docs/memory 等开发物，只同步白名单内容。
 *   ⑤ 目标是独立 worktree，绝不在主克隆的脏工作区上操作。
 *
 * SW 是 network-first（sw.js 头部注释），发布即生效，不需要手工升 VERSION；
 * 所以本脚本不碰 sw.js 的版本号，只保证内容正确同步。
 *
 * 硬预检：源存在、目标分支正确、工作区干净、远端无分叉。任一不满足即中止。
 */

import { existsSync, readFileSync, writeFileSync, cpSync, rmSync, statSync, readdirSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// ── 路径与常量 ──────────────────────────────────────────────────────
const SRC = resolve(process.env.NS_SRC || 'D:/Projects/NIGHT-SHIFT');
const HUB = resolve(process.env.NS_HUB_REPO || 'D:/Projects/_github_pages/ming-games');
const CF = resolve(process.env.NS_CF_WORKTREE || 'D:/Projects/_github_pages/_ns-cf');
const GIT = process.env.NS_GIT || 'C:/Users/31474/.workbuddy/binaries/PortableGit/versions/1.3.0/mingw64/bin/git.exe';
const CURL = process.env.NS_CURL || 'curl';
const SITE = (process.env.NS_SITE || 'https://night-shift-1yx.pages.dev/').replace(/\/?$/, '/');
const BRANCH = 'cf-pages-nightshift';

const argv = process.argv.slice(2);
const CHECK_ONLY = argv.includes('--check');
const NO_PUSH = argv.includes('--no-push');
const NO_VERIFY = argv.includes('--no-verify');
const VERIFY_ONLY = argv.includes('--verify-only');

// --check 用临时目录做完整预演；真实模式直接写 CF worktree
const WORK = CHECK_ONLY ? mkdtempSync(join(tmpdir(), 'ns-cf-check-')) : CF;

const ROOT_FILES = ['index.html', 'manifest.json', 'sw.js'];
const FULL_DIRS = ['src', 'styles', 'assets', 'icons', 'vendor'];
// shared 特殊：本地只有 tokens.css；detail-polish.css/js 是 CF 包特有，必须保留
const SHARED_FILES = ['tokens.css'];
const DETAIL_FILES = ['shared/detail-polish.css', 'shared/detail-polish.js'];

let failures = 0;
function ok(msg) { console.log(`  [OK]   ${msg}`); }
function warn(msg) { console.log(`  [WARN] ${msg}`); }
function fail(msg) { failures++; console.log(`  [FAIL] ${msg}`); }
function head(msg) { console.log(`\n=== ${msg} ===`); }
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function git(cwd, ...args) {
  // 吞掉 core.autocrlf 的 CRLF 警告（几十行噪音会淹没真正的同步结果）；
  // 真出错时 execFileSync 抛出的 error.stderr 仍可读取。
  return execFileSync(GIT, args, {
    cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** 用 diff/ls-files 判真实改动，不受行尾与 stat 时间戳噪音影响。 */
function realChanges(cwd) {
  return git(cwd, 'diff', '--stat') ||
    git(cwd, 'diff', '--cached', '--stat') ||
    git(cwd, 'ls-files', '--others', '--exclude-standard');
}

/** 文本文件统一 CRLF：CF worktree 的 core.autocrlf=true 期望工作区 CRLF。 */
const TEXT_EXT = new Set(['.mjs', '.js', '.css', '.json', '.html', '.md', '.txt', '.svg']);
function normalizeEol(dir) {
  let n = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (e.name !== '.git') walk(p); continue; }
      if (!TEXT_EXT.has(e.name.slice(e.name.lastIndexOf('.')))) continue;
      const buf = readFileSync(p);
      if (buf.includes(10)) { // 含 \n
        const crlf = buf.toString('utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
        writeFileSync(p, Buffer.from(crlf, 'utf8'));
        n++;
      }
    }
  };
  walk(dir);
  return n;
}

function countExt(dir, ext) {
  if (!existsSync(dir)) return 0;
  let n = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(ext)) n++;
    }
  };
  walk(dir);
  return n;
}

/**
 * 内容哈希：文本做行尾归一化后再算，二进制按原始字节算。
 * - 文本：本地 worktree 被 normalizeEol() 转成 CRLF，线上 CF 部署 git 里的 LF，
 *   不归一化则哈希恒不等 → 误报「线上未生效」。
 * - 二进制：绝不能 toString('utf8')！PNG 13428 字节会被解码成 24154 字节（非法字节→U+FFFD），
 *   语义被破坏；直接哈希原始 Buffer 即可（二进制无行尾概念）。
 */
function sha256(buf, isText = true) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(String(buf), 'utf8');
  const data = isText ? Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : buf;
  return createHash('sha256').update(data).digest('hex').slice(0, 16);
}

/** 按扩展名判断是否文本文件，与 normalizeEol 的 TEXT_EXT 保持一致。 */
function isTextPath(rel) {
  const ext = rel.slice(rel.lastIndexOf('.'));
  return TEXT_EXT.has(ext) || rel === '' || rel.endsWith('/');
}

/**
 * 抓线上文件原文。curl --noproxy '*' 直连是本机唯一稳定的路径：
 * 环境注入了 HTTPS_PROXY=127.0.0.1:54553，node fetch 走它时快时挂（实测 5s 超时与 793ms 成功反复横跳）。
 */
function fetchOnline(url) {
  // -L 跟随重定向：CF Pages 对 /index.html?cb=x 返回 308 → 站点根，不跟就拿 0 字节误判。
  const r = spawnSync(CURL, ['-k', '-f', '-L', '--noproxy', '*', '-s', '--max-time', '12', url], {
    maxBuffer: 8 * 1024 * 1024, encoding: 'buffer',
  });
  if (r.error || r.status !== 0) throw new Error(`curl 失败：${r.error?.message || `status ${r.status}`}`);
  if (!r.stdout.length) throw new Error('curl 返回空 body（可能被重定向或 404）');
  return r.stdout;
}

async function run() {
  // --verify-only：只读比对本地静态包与线上，用于部署后随时确认是否生效
  if (VERIFY_ONLY) {
    head('线上生效核对（--verify-only，不提交不推送）');
    assert(existsSync(CF), `CF worktree 不存在：${CF}`);
    // 首页用站点根 '' 而非 index.html：CF 对 /index.html?cb=x 返回 308，根路径带 query 正常 200。
    const targets = ['', 'src/main.mjs', 'src/hud.mjs', 'styles/tokens.css', 'sw.js'];
    for (const rel of targets) {
      const localRel = rel === '' ? 'index.html' : rel;
      const local = join(CF, localRel);
      if (!existsSync(local)) { fail(`本地包缺 ${localRel}`); continue; }
      const text = isTextPath(localRel);
      const localHash = sha256(readFileSync(local), text);
      try {
        const body = fetchOnline(`${SITE}${rel}?cb=${Date.now()}`);
        const label = rel === '' ? '/' : rel;
        if (sha256(body, text) === localHash) ok(`${label} 线上一致（${localHash}）`);
        else fail(`${label} 线上不一致（本地 ${localHash}）`);
      } catch (e) {
        fail(`${rel || '/'} 抓取失败：${e.message}`);
      }
    }
    console.log(`\n=== 核对完成（failures=${failures}）===`);
    return;
  }

  // ── 1/6 预检 ──────────────────────────────────────────────────────
  head(`1/6 预检${CHECK_ONLY ? '（预演模式）' : ''}`);
  assert(existsSync(SRC), `源目录不存在：${SRC}`);
  ok(`源：${SRC}`);
  if (!existsSync(CF)) {
    // 换机器 / worktree 被清理后自动重建，保持「一键」语义
    assert(existsSync(HUB), `CF worktree 不存在且 HUB 仓库也不在：${HUB}（可用 NS_HUB_REPO 指定）`);
    assert(!CHECK_ONLY, '--check 只读预演不会创建 worktree，请先跑一次同步');
    git(HUB, 'fetch', 'origin', BRANCH);
    git(HUB, 'worktree', 'add', '-f', CF, BRANCH);
    ok(`worktree 不存在，已从 HUB 自动检出 ${BRANCH}`);
  }
  ok(`目标：${CF}`);
  for (const f of ['index.html', 'src/main.mjs', 'vendor/three.module.js']) {
    assert(existsSync(join(SRC, f)), `源缺少关键文件：${f}`);
  }
  ok('源关键文件齐全');

  const branch = git(CF, 'branch', '--show-current');
  assert(branch === BRANCH, `CF worktree 当前分支是 ${branch}，预期 ${BRANCH} —— 中止，避免推错分支`);
  ok(`目标分支：${branch}`);

  const dirty = realChanges(CF);
  assert(dirty === '', `CF worktree 有未提交改动，中止：\n${dirty}`);
  ok('目标工作区干净');

  if (!CHECK_ONLY) git(CF, 'fetch', 'origin', BRANCH); // --check 保持只读，不更新 FETCH_HEAD
  const localHead = git(CF, 'rev-parse', 'HEAD');
  const remoteHead = git(CF, 'rev-parse', `origin/${BRANCH}`);
  assert(localHead === remoteHead,
    `本地 HEAD ${localHead.slice(0, 8)} 与远端 ${remoteHead.slice(0, 8)} 不一致，先手动 reconcile 再同步`);
  ok(`与远端一致：${localHead.slice(0, 8)}`);

  const srcHead = git(SRC, 'rev-parse', 'HEAD');
  ok(`源提交：${srcHead.slice(0, 8)}`);
  if (CHECK_ONLY) ok(`预演目录：${WORK}`);

  // ── 2/6 同步白名单内容到 WORK ─────────────────────────────────────
  head(`2/6 同步静态内容 → ${CHECK_ONLY ? '临时预演目录' : 'CF worktree'}`);
  for (const f of ROOT_FILES) cpSync(join(SRC, f), join(WORK, f));
  ok(`根级文件：${ROOT_FILES.join(', ')}`);

  for (const d of FULL_DIRS) {
    const from = join(SRC, d);
    const to = join(WORK, d);
    assert(existsSync(from), `源缺少目录：${d}`);
    rmSync(to, { recursive: true, force: true }); // 删除也要同步过去
    cpSync(from, to, { recursive: true });
    ok(`${d}/ → ${d}/（整目录覆盖）`);
  }
  mkdirSync(join(WORK, 'shared'), { recursive: true });
  for (const f of SHARED_FILES) {
    assert(existsSync(join(SRC, 'shared', f)), `源 shared 缺少：${f}`);
    cpSync(join(SRC, 'shared', f), join(WORK, 'shared', f));
  }
  ok('shared/tokens.css 已同步（detail-polish.* 保留）');

  const normalized = normalizeEol(WORK);
  ok(`行尾统一：${normalized} 个文本文件 → CRLF（匹配 autocrlf=true）`);

  // ── 3/6 改写 HUB 全站层引用 + 补齐 detail-polish ───────────────────
  head('3/6 改写 HUB 全站层引用');
  const indexPath = join(WORK, 'index.html');
  const oldAnchor = '../shared/detail-polish';
  const htmlRaw = readFileSync(indexPath, 'utf8');
  const hits = htmlRaw.split(oldAnchor).length - 1;
  assert(hits === 2, `index.html 中 ../shared/detail-polish 命中 ${hits} 次，预期恰好 2 次（css + js）—— 中止不写`);
  writeFileSync(indexPath, htmlRaw.split(oldAnchor).join('./shared/detail-polish'), 'utf8');
  ok('../shared/detail-polish.* → ./shared/detail-polish.*（2 处）');

  // detail-polish 必须真在包内，否则 CF 根路径 404；缺失时先从目标取，再兜底从 HEAD 取
  for (const f of DETAIL_FILES) {
    const dest = join(WORK, f);
    if (existsSync(dest) && statSync(dest).size > 0) {
      ok(`${f} 已在包内`);
      continue;
    }
    const fromTarget = join(CF, f);
    try {
      let content;
      if (existsSync(fromTarget) && statSync(fromTarget).size > 0) content = readFileSync(fromTarget);
      else content = Buffer.from(git(CF, 'show', `HEAD:${f}`), 'utf8');
      assert(content.length > 0, `${f} 内容为空`);
      mkdirSync(join(WORK, 'shared'), { recursive: true });
      writeFileSync(dest, content);
      ok(`${f} 已补齐（来自 ${existsSync(fromTarget) ? '目标工作区' : '分支 HEAD'}）`);
    } catch (e) {
      fail(`${f} 缺失且无法补齐：${e.message}`);
    }
  }

  // ── 4/6 自包含校验（校验 WORK，即同步后的真实状态）─────────────────
  head('4/6 自包含校验');
  const mustExist = [
    'index.html', 'manifest.json', 'sw.js',
    'src/main.mjs', 'src/hud.mjs',
    'styles/tokens.css', 'shared/tokens.css',
    ...DETAIL_FILES,
    'vendor/three.module.js', 'icons/icon-192.png', 'icons/icon-512.png',
  ];
  for (const f of mustExist) {
    if (existsSync(join(WORK, f)) && statSync(join(WORK, f)).size > 0) ok(`存在 ${f}`);
    else fail(`缺失或空文件 ${f}`);
  }

  const html = readFileSync(join(WORK, 'index.html'), 'utf8');
  if (html.includes(oldAnchor)) fail('index.html 仍引用 ../shared/detail-polish（CF 根路径会 404）');
  const refs = [...html.matchAll(/(?:href|src)="(\.\/[^"]+)"/g)].map((m) => m[1]);
  for (const ref of refs) {
    if (existsSync(join(WORK, ref.replace(/^\.\//, '')))) ok(`引用可达 ${ref}`);
    else fail(`引用断链 ${ref}`);
  }
  if (refs.length === 0) warn('未发现 ./ 开头的资源引用，请人工确认 index.html');

  const countMjs = countExt(join(WORK, 'src'), '.mjs');
  if (countMjs >= 60) ok(`src 模块数 ${countMjs}（≥60）`);
  else fail(`src 模块数仅 ${countMjs}，疑似同步不完整（预期 ≥60）`);

  // 新增：JS 模块之间的裸 import 必须在包内可解析（防止漏同步依赖）
  let unresolved = 0;
  for (const f of listExt(join(WORK, 'src'), '.mjs')) {
    const code = readFileSync(f, 'utf8');
    for (const m of code.matchAll(/from\s+['"](\.\/[^'"]+)['"]/g)) {
      const target = resolve(join(f, '..'), m[1]);
      if (!existsSync(target)) { fail(`断链 import：${f.replace(WORK + '\\', '')} → ${m[1]}`); unresolved++; }
    }
  }
  if (!unresolved) ok('所有相对 import 均可解析');

  if (failures > 0) {
    console.error(`\n校验失败 ${failures} 项 —— 中止，不提交不推送。`);
    return;
  }

  // ── 5/6 提交并推送 ────────────────────────────────────────────────
  head('5/6 提交并推送（触发 CF 自动部署）');
  if (CHECK_ONLY) {
    ok('预演通过：以上同步结果与校验均未写入 CF worktree');
  } else {
    const status = realChanges(CF);
    if (status) {
      // 变更清单必须含 untracked（新增文件），否则会显示「0 个」却实际有提交
      const files = [...new Set([
        ...git(CF, 'diff', '--name-only').split('\n'),
        ...git(CF, 'diff', '--cached', '--name-only').split('\n'),
        ...git(CF, 'ls-files', '--others', '--exclude-standard').split('\n'),
      ])].filter(Boolean);
      console.log(`  变更文件 ${files.length} 个：`);
      for (const f of files.slice(0, 25)) console.log(`    · ${f}`);
      if (files.length > 25) console.log(`    … 另有 ${files.length - 25} 个`);
      ok('变更清单如上');
    }
    if (NO_PUSH) {
      ok('--no-push：已同步但未推送');
    } else if (!status) {
      ok('无改动，跳过提交与推送（CF 无需重新部署）');
    } else {
      git(CF, 'add', '-A');
      const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
      git(CF, 'commit', '-m',
        `chore(cf-pages): 同步本地 ${srcHead.slice(0, 8)} 的静态内容\n\n由 tools/sync-cf-pages.mjs 自动生成（${stamp}）。\n推送后 Cloudflare Pages 自动部署。`);
      ok('已提交');
      git(CF, 'push', 'origin', BRANCH);
      ok('已推送 → CF Pages 自动部署已触发');

      // ── 6/6 验证线上是否真的生效 ──────────────────────────────────
      head('6/6 验证线上生效');
      if (NO_VERIFY) {
        ok('--no-verify：跳过线上轮询');
        console.log(`\n站点：${SITE}`);
      } else {
        // 盯本次实际改动的文件；固定盯 main.mjs 会在「只改 hud.mjs」时秒过假绿。
        // 首页走站点根（/index.html?cb 会 308），且优先选文本文件（二进制哈希另走原始字节）。
        const candidates = files.filter((f) => !f.startsWith('.') && /\.(mjs|js|css|html|json|png|svg)$/.test(f));
        const verifyRel = candidates.find((f) => isTextPath(f) && f !== 'index.html')
          || candidates.find((f) => isTextPath(f)) || candidates[0] || 'src/main.mjs';
        const verifyUrlRel = verifyRel === 'index.html' ? '' : verifyRel;
        const text = isTextPath(verifyRel);
        const localHash = sha256(readFileSync(join(CF, verifyRel)), text);
        let landed = false;
        for (let i = 0; i < 24; i++) {
          try {
            const body = fetchOnline(`${SITE}${verifyUrlRel}?cb=${Date.now()}`);
            if (sha256(body, text) === localHash) { landed = true; break; }
          } catch { /* 部署中 404 / 网络抖动 / 代理抖动，继续轮询 */ }
          if (i === 0) process.stdout.write('  等待部署生效');
          process.stdout.write('.');
          await sleep(5000);
        }
        if (landed) {
          console.log('\n');
          ok(`线上 ${verifyRel} 已更新（哈希 ${localHash}）`);
          console.log(`\n站点：${SITE}`);
        } else {
          console.log('\n');
          warn('120 秒内线上未更新，请手动检查 CF 部署日志');
          console.log(`站点：${SITE}`);
        }
      }
    }
  }

  if (CHECK_ONLY || NO_PUSH) head('6/6 验证线上生效');
  if (CHECK_ONLY) ok('无需验证（未推送）');
  else if (NO_PUSH) ok('无需验证（未推送）');
}

function listExt(dir, ext) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(ext)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

let fatal = false;
try {
  await run();
} catch (e) {
  fatal = true;
  console.error(`\n[中止] ${e.message}`);
  if (process.env.NS_DEBUG) console.error(e.stack);
  process.exitCode = 1;
} finally {
  if (CHECK_ONLY) {
    try { rmSync(WORK, { recursive: true, force: true }); } catch { /* 临时目录清理失败不影响结果 */ }
  }
}

if (!fatal) {
  if (!VERIFY_ONLY) console.log(`\n=== 同步完成（failures=${failures}）===`);
  if (failures > 0) process.exitCode = 1;
}
