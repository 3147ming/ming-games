/**
 * 细节专项守护测试（node --test）
 * 覆盖本轮「细节优化」修复项：可访问性文案、键盘可达、输入健壮性、SW 命名空间隔离、
 * 快进上限、摇杆多指、音效语义分离、PWA 元数据。均为源码/文本守护（浏览器模块无法在 Node 实例化）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const wildMain = read('wild/src/main.js');
const arena = read('wild/src/arena.js');
const sfx = read('wild/src/sfx.js');
const grassHtml = read('grass-cutter/index.html');
const grassMain = read('grass-cutter/src/main.js');
const levelUp = read('grass-cutter/src/ui/levelUp.js');
const input = read('grass-cutter/src/player/input.js');
const grassSfx = read('grass-cutter/src/audio/sfx.js');
const hubHtml = read('index.html');

test('割草触屏按钮 aria-label 语义与实际动作一致，且补了卸势键', () => {
  assert.match(grassHtml, /aria-label="轻攻击"[^>]*data-code="KeyN"/, 'N 键标签应为轻攻击');
  assert.match(grassHtml, /aria-label="重攻击（按住蓄力）"[^>]*data-code="KeyR"/, 'R 键标签应为重攻击而非重置');
  assert.match(grassHtml, /aria-label="闪避"[^>]*data-code="ShiftLeft"/, 'Shift 标签应为闪避');
  assert.match(grassHtml, /aria-label="卸势"[^>]*data-code="Parry"/, '触屏缺卸势按钮');
  for (const lbl of ['跳跃', '武艺一', '武艺二', '无双乱舞', '防御（按住）']) {
    assert.ok(grassHtml.includes(`aria-label="${lbl}"`), `触屏按钮缺标签：${lbl}`);
  }
  assert.match(input, /parry:\s*\['Parry'\]/, '输入层未给卸势挂虚拟码');
});

test('割草操作提示：右键=卸势，重攻击=R/C（不是右键）', () => {
  assert.doesNotMatch(grassHtml, /C\/右键<\/span>\s*重攻击/, '提示条仍把右键说成重攻击');
  assert.match(grassHtml, /R\/C<\/span>\s*重攻击/, '提示条未写重攻击真实键位');
  assert.match(grassHtml, /右键<\/span>\s*卸势/, '提示条未标注右键卸势');
  assert.doesNotMatch(grassHtml, /class="hint-key"[^>]*aria-live/, 'hint 子项仍有冗余 aria-live');
});

test('割草升级卡片键盘可达：<button> + 数字键选牌 + 暂停快捷键', () => {
  assert.match(levelUp, /document\.createElement\('button'\)/, '升级卡片仍是 div，键盘不可达');
  assert.match(levelUp, /el\.dataset\.index/, '卡片未带索引');
  assert.match(levelUp, /pick\(i\)/, '缺 pick 选择入口');
  assert.match(levelUp, /\.focus\(\{ preventScroll: true \}\)/, '打开弹层未把焦点落到首卡');
  assert.match(grassMain, /runPanel\.open && \(code === 'Digit1'/, '数字键选牌未接线');
  assert.match(grassMain, /code === 'Escape' \|\| code === 'KeyP'/, '缺 Esc/P 暂停快捷键');
});

test('割草切后台能真正恢复，且暂停/恢复都清空输入缓冲', () => {
  assert.doesNotMatch(grassHtml, /typeof pauseGame === 'function'/, 'index.html 仍留着死代码');
  assert.match(grassMain, /else if \(pausedByHidden\)/, '切回来没有自动恢复分支');
  assert.match(grassMain, /const clearBufferedInput = \(\) => \{/, '缺统一清缓冲函数');
  assert.match(grassMain, /input\.mouse\.pressedAt\.clear\(\)/, '清缓冲漏了鼠标按下沿');
});

test('两款 SW 只清自己命名空间的缓存，不再互删同源其他游戏', () => {
  for (const [dir, prefix] of [['wild', 'wild-'], ['grass-cutter', 'grass-cutter-']]) {
    const sw = read(`${dir}/sw.js`);
    assert.ok(sw.includes(`var PREFIX = '${prefix}'`), `${dir} 缺命名空间前缀`);
    assert.match(sw, /k\.indexOf\(PREFIX\) === 0 && k !== CACHE/, `${dir} 仍会删同源全部缓存`);
    assert.doesNotMatch(sw, /return k !== CACHE;/, `${dir} 残留全删表达式`);
  }
  const tpl = read('tools/sw-template.js');
  assert.match(tpl, /var PREFIX = '<%= DIR %>-'/, '模板未同步命名空间修复');
});

test('荒野 ?t 快进有上限且 fastForward 防死循环', () => {
  assert.match(wildMain, /Number\.isFinite\(jumpSecRaw\)/, '?t 未做有限性检查');
  assert.match(wildMain, /Math\.min\(600, Math\.max\(0, jumpSecRaw\)\)/, '?t 未封顶 600s');
  assert.match(arena, /if \(!Number\.isFinite\(sec\) \|\| sec <= 0\) return;/, 'fastForward 未拒绝非有限值');
  assert.match(arena, /steps < maxSteps/, 'fastForward 无最大迭代兜底');
});

test('荒野摇杆多指守卫：第二根手指不劫持摇杆', () => {
  assert.match(arena, /_onPointerDown[\s\S]{0,400}if \(this\.joy\.active && e\.pointerId !== this\.joy\.pid\) return;/,
    '摇杆 down 缺多指守卫');
});

test('荒野满级提示音与真进化音分离', () => {
  assert.match(sfx, /evoReady\(\)/, '缺满级提示音');
  assert.match(arena, /Sfx\.evoReady\(\)/, '_notifyEvoReady 未用轻提示音');
});

test('割草卸势有专属音效，且 Boss 出场/狂暴/胜利音效已接线', () => {
  assert.match(grassSfx, /case 'parry':/, 'sfx 缺 parry 音');
  assert.ok((grassMain.match(/audio\.play\('parry'\)/g) || []).length >= 2, '卸势成功未播专属音');
  assert.match(grassMain, /audio\.play\('bossEnter'\)/, 'Boss 出场音效未接线');
  assert.match(grassMain, /audio\.play\('bossBerserk'\)/, 'Boss 狂暴音效未接线');
  assert.match(grassMain, /audio\.play\('victory'\)/, '胜利音效未接线');
});

test('PWA 元数据对齐正式名称；割草横屏朝向正确', () => {
  const wild = JSON.parse(read('wild/manifest.json'));
  const grass = JSON.parse(read('grass-cutter/manifest.json'));
  assert.equal(wild.name, '荒野 WILD');
  assert.equal(grass.name, '传统割草游戏');
  assert.equal(grass.orientation, 'landscape', '割草是横屏 3D 游戏，PWA 不该锁竖屏');
});

test('首页荒野描述反映波次模式新玩法；存档读取走安全封装', () => {
  assert.match(hubHtml, /20 波肉鸽/, '首页荒野描述未提波次模式');
  assert.match(hubHtml, /12 把武器/, '首页荒野描述未提扩军武器池');
  assert.match(wildMain, /const safeStore = \(\) => \{[\s\S]{0,120}catch \{ return null; \}/, '缺安全存储封装');
  assert.doesNotMatch(wildMain, /\bsubmitWaveBest\(localStorage,/, '仍有直接传 localStorage 的存档调用');
});

test('荒野结算武器槽上限取角色真实值，不再写死 6', () => {
  assert.match(wildMain, /武器槽 \$\{\(res\.slots \|\| \[\]\)\.length\}\/\$\{res\.maxWeapons \|\| 6\}/,
    '结算仍写死 /6');
  const wd = read('wild/src/wave-director.js');
  assert.match(wd, /maxWeapons: this\.char\.maxWeapons/, 'resultFields 未输出 maxWeapons');
});

test('商店锁定控件为独立兄弟按钮，键盘可达', () => {
  const wui = read('wild/src/wave-ui.js');
  assert.match(wui, /<div class="ws-good-wrap">/, '商品卡未用容器包裹');
  assert.match(wui, /<button class="ws-lock[^"]*" data-lock=/, '锁定控件仍不是独立按钮');
  assert.match(wui, /aria-pressed="\$\{g\.locked\}"/, '锁定按钮缺 aria-pressed');
  const css = read('wild/styles.css');
  assert.match(css, /\.ws-good-wrap \{ position: relative/, '缺容器样式');
  assert.match(css, /\.ws-good:disabled \{ cursor: default; border-color:/, '禁用态仍靠整体降透明度');
});

test('gen-sw.mjs 路径基于脚本位置推导，无硬编码作者本机路径', () => {
  const gen = read('tools/gen-sw.mjs');
  assert.doesNotMatch(gen, /D:[\/\\]Projects/i, '仍有硬编码 Windows 作者路径');
  assert.match(gen, /fileURLToPath\(import\.meta\.url\)/, '未用 import.meta.url 推导路径');
  assert.match(gen, /path\.join\(ROOT, 'tools', 'sw-template\.js'\)/, '模板路径未基于 ROOT');
  assert.match(gen, /process\.argv\.slice\(2\)/, '不支持只重建指定游戏');
  assert.match(gen, /statSync\(dirPath\)\.isDirectory\(\)/, '缺目录存在性检查');
});

// ── 收尾轮：三路审计遗留的 8 项细节（此前未做，本轮补齐）──

test('流派觉醒横幅对读屏可见（role=status + aria-live）', () => {
  const sb = read('grass-cutter/src/ui/synergyBanner.js');
  assert.match(sb, /setAttribute\('role', 'status'\)/, '觉醒横幅缺 role=status');
  assert.match(sb, /setAttribute\('aria-live', 'polite'\)/, '觉醒横幅缺 aria-live');
});

test('据点占领/失守接线 point/moraleUp/moraleDown 音效', () => {
  const m = read('grass-cutter/src/main.js');
  assert.match(m, /ev\.type === 'capture'\)[\s\S]{0,200}audio\.play\('point'\)/, '占领未播 point 铜锣');
  assert.match(m, /audio\.play\('moraleUp'\)/, '占领未播 moraleUp');
  assert.match(m, /ev\.type === 'recapture'[\s\S]{0,160}audio\.play\('moraleDown'\)/, '失守未播 moraleDown');
});

test('切后台/暂停挂起音频，暂停期间音效不唤醒 ctx', () => {
  const sfx = read('grass-cutter/src/audio/sfx.js');
  assert.match(sfx, /pause\(\) \{[\s\S]{0,120}ctx\.suspend\(\)/, 'AudioManager 缺 pause()');
  assert.match(sfx, /unpause\(\) \{[\s\S]{0,120}ctx\.resume\(\)/, 'AudioManager 缺 unpause()');
  assert.match(sfx, /_ensure\(\) \{[\s\S]{0,240}if \(this\.paused\) return false/, '_ensure 未在暂停时拦截');
  const m = read('grass-cutter/src/main.js');
  assert.match(m, /runPaused\) audio\.pause\(\); else audio\.unpause\(\)/, 'setPaused 未挂接音频');
});

test('荒野低血边缘脉动（HP<30% 持续提示，reduced 降级）', () => {
  assert.match(arena, /hpR < 0\.3[\s\S]{0,400}createRadialGradient/, '缺低血脉动晕影');
  assert.match(arena, /this\.reduced \? 0\.5 : 0\.55 \+ 0\.45 \* Math\.sin/, '低血脉动未做 reduced 降级');
});

test('武艺资源不足保留输入缓冲并发拒绝反馈', () => {
  const inp = read('grass-cutter/src/player/input.js');
  assert.match(inp, /hasActionPress\(action/, '缺非破坏性按下沿查询');
  const pc = read('grass-cutter/src/combat/playerCombat.js');
  assert.match(pc, /a\.cd > 0 \|\| this\.ki < cfg\.KI_COST[\s\S]{0,200}hasActionPress/, '资源不足未走 hasActionPress');
  assert.match(pc, /events\.push\(\{ type: 'art-denied'/, '缺 art-denied 事件');
  const m = read('grass-cutter/src/main.js');
  assert.match(m, /ev\.type === 'art-denied'[\s\S]{0,120}audio\.play\('denied'\)/, '未消费拒绝反馈');
  const sfx = read('grass-cutter/src/audio/sfx.js');
  assert.match(sfx, /case 'denied':/, '缺 denied 音效');
});

test('商店买不起给出差额提示（旧商店 + 波次刷新）', () => {
  assert.match(arena, /还差 \$\{debt\} 魂火/, '旧商店买不起无差额提示');
  const wui = read('wild/src/wave-ui.js');
  assert.match(wui, /刷新还差 <b style="color:var\(--danger\)">\$\{cost - d\.materials\}/, '波次刷新材料不足无提示');
});

test('连杀跨档给一次升调音 + 小横幅，断连重置档位', () => {
  assert.match(arena, /comboTierIdx/, '缺连杀档位字段');
  assert.match(arena, /ti > this\.comboTierIdx[\s\S]{0,260}Sfx\.comboTier\(\)/, '跨档未播 comboTier');
  assert.match(arena, /life: 1\.0 \}/, '跨档无小横幅');
  assert.match(arena, /comboTierIdx = 0; \}/, '断连未重置档位');
  const sfx = read('wild/src/sfx.js');
  assert.match(sfx, /comboTier\(\) \{/, '缺 comboTier 音效');
});

test('触屏动作键用 setPointerCapture 防 pointerleave 误松', () => {
  const inp = read('grass-cutter/src/player/input.js');
  assert.match(inp, /setPointerCapture\(e\.pointerId\)/, '触屏键未捕获指针');
  // 按钮绑定块：从 data-code 循环起点到左摇杆段之前
  const start = inp.indexOf("for (const b of root.querySelectorAll('[data-code]'))");
  const btnBlock = inp.slice(start, inp.indexOf('左摇杆', start));
  assert.doesNotMatch(btnBlock, /addEventListener\('pointerleave'/, '触屏键仍监听 pointerleave 提前松手');
});

test('波次 history 封顶 200，防无尽模式膨胀', () => {
  const wd = read('wild/src/wave-director.js');
  assert.match(wd, /if \(this\.history\.length >= 200\) this\.history\.shift\(\)/, 'history 未封顶');
});

test('荒野局内自动沉浸：隐藏宽屏侧栏，回标题恢复', () => {
  assert.match(wildMain, /function setImmersive\(on\)/, '缺少站点壳沉浸模式接线');
  const startBlock = wildMain.slice(
    wildMain.indexOf('function startRun('), wildMain.indexOf('function showResult('));
  assert.match(startBlock, /setImmersive\(true\)/, '开局未隐藏侧栏，宽屏会压住游戏框');
  const titleBlock = wildMain.slice(
    wildMain.indexOf('function goTitle('), wildMain.indexOf('btnStart.onclick'));
  assert.match(titleBlock, /setImmersive\(false\)/, '回标题未恢复侧栏');
});
