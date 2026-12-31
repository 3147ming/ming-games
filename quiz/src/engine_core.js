/* P2-A2：本地存储写入统一走 safeSet —— 配额满时提示一次（不再静默丢数据）
   ⚠ 不要给 localStorage 实例挂方法（Storage 会把属性当 key 写进去），只能自己包一层。 */
var quotaWarned=false;
function safeSet(k,v){
  try{S.setItem(k,v);return true;}
  catch(e){
    try{if(!quotaWarned){quotaWarned=true;if(typeof window!=='undefined'&&window.__quotaWarn)window.__quotaWarn();}}catch(_){}
    return false;
  }
}
/* ⚠ 题库镜像：权威数据在 quiz/data/pools.json。改题请改 JSON 后跑
   node quiz/.build/_pools.cjs --sync；直接改这里会被构建期一致性断言拦下。 */
var POOLS={
  "geo": [],
  "history": [],
  "science": [],
  "english": [],
  "common": [],
  "literature": [],
  "sports": [],
  "animals": [],
  "astronomy": [],
  "food": [],
  "code": {
    "0": [],
    "1": [],
    "2": [],
    "3": [],
    "4": []
  },
  "circuit": {
    "0": [],
    "1": [],
    "2": [],
    "3": [],
    "4": []
  },
  "de": {
    "0": [],
    "1": [],
    "2": [],
    "3": [],
    "4": []
  },
  "dm": {
    "0": [],
    "1": [],
    "2": [],
    "3": [],
    "4": []
  },
  "prob": {
    "0": [],
    "1": [],
    "2": [],
    "3": [],
    "4": []
  }
};;
/* ===== 批次十二 B2：分类题库按需加载（原地填充 POOLS，保持所有持有引用的模块可见） =====
   产物中的 POOLS 只有空骨架；进入分类/组卷/过关测验前必须 await Pool.ensure(cat)。
   任一包加载失败 → 原地填充内置兜底题并显式提示，绝不白屏或抛错。 */
var Pool=(function(){
 var W=typeof window!=='undefined'?window:globalThis;
 var pending={},loaded={},idxPending=null,indexData=null,failed={};
 var BASE='./data/pools/';
 var FALLBACK=[
  ['水的化学式是什么？','H2O','CO2|O2|NaCl','水由两个氢原子和一个氧原子组成。'],
  ['光在真空中的传播速度约为多少？','3×10^8 m/s','3×10^5 m/s|340 m/s|1.5×10^8 m/s','真空光速约 3×10^8 米每秒。'],
  ['人体最大的器官是？','皮肤','肝脏|肺|大脑','皮肤覆盖全身，是人体面积最大的器官。'],
  ['一年有多少个季度？','4','2|3|6','一年分为春夏秋冬四个季度。'],
  ['计算机中 1 KB 等于多少字节？','1024','1000|512|2048','二进制计量下 1 KB = 2^10 = 1024 字节。'],
  ['太阳系中距离太阳最近的行星是？','水星','金星|地球|火星','水星是太阳系最内侧的行星。'],
  ['nature 的中文意思是？','自然','动物|科学|天气','nature 指自然界、大自然。'],
  ['三角形内角和等于多少度？','180°','90°|360°|270°','欧氏平面内三角形内角和恒为 180°。']
 ];
 function hydrate(cat,data){
  var t=POOLS[cat];
  if(Array.isArray(t)){
   t.length=0;
   (Array.isArray(data)?data:[]).forEach(function(x){t.push(x);});
  }else if(t&&typeof t==='object'){
   Object.keys(t).forEach(function(k){delete t[k];});
   if(data&&typeof data==='object')Object.keys(data).forEach(function(k){t[k]=data[k];});
  }
  loaded[cat]=true;
  return t;
 }
 function toast(msg){try{if(W.QAUI&&W.QAUI.toast){W.QAUI.toast(msg);return;}}catch(e){}
  try{var t=document.getElementById('toast');if(t){t.textContent=msg;t.className='show';setTimeout(function(){t.className='';},3000);}}catch(e2){}}
 function useFallback(cat,msg){
  var list=FALLBACK.map(function(it){return [it[0],it[1],cat,it[2],{exp:it[3],src:'内置兜底'}];});
  if(Array.isArray(POOLS[cat]))hydrate(cat,list);
  else{var g={};for(var d=0;d<5;d++)g[String(d)]=list;hydrate(cat,g);}
  failed[cat]=true;
  toast('⚠️ '+msg+'，已切换内置兜底题，请检查网络后重试');
  /* 出题流程随后可能弹出「唯一题不足」提示，延迟补一次让失败原因始终可见 */
  setTimeout(function(){toast('⚠️ '+msg+'，已切换内置兜底题，请检查网络后重试');},900);
 }
 function fetchJSON(url){
  function once(){return fetch(url).then(function(r){if(!r||!r.ok)throw new Error('HTTP '+(r&&r.status));return r.json();});}
  return once().catch(function(){return new Promise(function(res,rej){setTimeout(function(){once().then(res,rej);},800);});});
 }
 function ensure(cat){
  if(!cat||!Object.prototype.hasOwnProperty.call(POOLS,cat))return Promise.resolve(false);
  if(loaded[cat]&&!failed[cat])return Promise.resolve(true);
  if(pending[cat])return pending[cat];
  pending[cat]=fetchJSON(BASE+cat+'.json').then(function(d){
   if(!d||typeof d!=='object')throw new Error('bad shard');
   hydrate(cat,d);failed[cat]=false;return true;
  }).catch(function(){
   useFallback(cat,'「'+cat+'」题库包加载失败');return false;
  }).then(function(ok){delete pending[cat];return ok;});
  return pending[cat];
 }
 function retry(cat){delete loaded[cat];delete failed[cat];return ensure(cat);}
 /* 导入查重/离线体检这类要「看到全部题库」的场景用：把没加载的分类并发拉回本地（4 路并发）。
   返回 {total, failed, failedCats}；失败的分类会走 useFallback 填兜底题，绝不卡住调用方。 */
 function allCats(){return Object.keys(POOLS||{});}
 function ensureAll(cats){
  var list=(Array.isArray(cats)?cats:allCats()).filter(function(c){return !!c;});
  var failedCats={},cursor=0;
  function worker(){
   if(cursor>=list.length)return Promise.resolve();
   var cat=list[cursor++];
   return ensure(cat).then(function(ok){if(!ok)failedCats[cat]=1;return worker();});
  }
  var jobs=[],seed=Math.min(4,list.length);
  for(var i=0;i<seed;i++)jobs.push(worker());
  return Promise.all(jobs).then(function(){
   return {total:list.length,failed:Object.keys(failedCats).length,failedCats:failedCats};
  });
 }
 function index(){
  if(indexData)return Promise.resolve(indexData);
  if(idxPending)return idxPending;
  idxPending=fetchJSON(BASE+'index.json').then(function(d){
   indexData=(d&&typeof d==='object')?d:{};
   if(W.QAUI&&W.QAUI.renderShelf)W.QAUI.renderShelf();
   return indexData;
  }).catch(function(){indexData={};return indexData;}).then(function(d){idxPending=null;return d;});
  return idxPending;
 }
 function count(cat){return (indexData&&indexData[cat]&&indexData[cat].count)||0;}
 function isLoaded(cat){return !!loaded[cat];}
 function isFailed(cat){return !!failed[cat];}
 return {ensure:ensure,retry:retry,index:index,count:count,hydrate:hydrate,loaded:isLoaded,failed:isFailed,
         ensureAll:ensureAll,allCats:allCats,
         getIndex:function(){return indexData;},FALLBACK:FALLBACK};
})();
var QA_DIFFS_MATH=[{n:'🎒 小学',d:'整数四则·口算',cnt:10},{n:'📘 初中',d:'负数/平方/方程',cnt:10},{n:'📗 高中',d:'根式/对数/函数',cnt:10},{n:'🎓 大学',d:'导数/积分基础',cnt:10}];
var QA_DIFFS_CODE=[
 {n:'🐣 入门',d:'语法与基础',cnt:10},
 {n:'🚀 基础',d:'控制流与常用 API',cnt:10},
 {n:'🔧 进阶',d:'指针与内存',cnt:10},
 {n:'🧠 熟练',d:'数据结构与算法',cnt:10},
 {n:'👑 精通',d:'深度陷阱',cnt:10}
];
var QA_DIFFS_CIRCUIT=[
 {n:'🔋 入门',d:'电路基础与元件',cnt:10},
 {n:'📡 基础',d:'电容电感与半导体',cnt:10},
 {n:'🧰 进阶',d:'运放/负反馈/基本放大',cnt:10},
 {n:'🔬 熟练',d:'频率响应/滤波/ADC/DAC',cnt:10},
 {n:'⚡ 精通',d:'直流电源/振荡电路/运放高阶',cnt:10}
];
var QA_DIFFS_DE=[
 {n:'🔢 入门',d:'数制码制与基本逻辑运算',cnt:20},
 {n:'🔧 基础',d:'公式化简/门电路/编解码',cnt:20},
 {n:'🧰 进阶',d:'组合逻辑设计/触发器',cnt:20},
 {n:'⏱ 熟练',d:'时序分析/计数器/寄存器',cnt:20},
 {n:'⚡ 精通',d:'555/存储器/ADC·DAC',cnt:20}
];
var QA_DIFFS_DM=[
 {n:'🧩 集合与计数',d:'集合运算/幂集·笛卡尔积/容斥计数',cnt:12},
 {n:'🔗 关系与偏序',d:'关系性质/三个闭包/哈斯图与 8 个特殊元',cnt:12},
 {n:'🕸 图论与树',d:'邻接·可达矩阵/最短路/树与树叶',cnt:12},
 {n:'🧠 命题逻辑',d:'真值表/主析取·主合取/公式类型判断',cnt:12},
 {n:'⚡ 谓词逻辑与代数',d:'符号化/推理证明/群·布尔代数',cnt:12}
];
var QA_DIFFS_PROB=[
 {n:'🎲 入门',d:'样本空间/古典概型/加法公式',cnt:22},
 {n:'🔀 基础',d:'条件概率/全概率/贝叶斯/独立性',cnt:22},
 {n:'📈 进阶',d:'一维随机变量/常见分布/正态',cnt:22},
 {n:'🧮 熟练',d:'二维分布/期望方差协方差',cnt:22},
 {n:'🎯 精通',d:'大数定律/统计量/估计/假设检验',cnt:22}
];
var QA_DIFFS_STD=[{n:'🟢 简单',d:'20题',cnt:20},{n:'🟡 中等',d:'30题',cnt:30},{n:'🔴 困难',d:'40题·答错扣5',cnt:40}];
function loadExtra(){try{var o=JSON.parse(S.getItem('bt_qa_extra')||'{}');return (o&&typeof o==='object')?o:{}}catch(e){return{}}}
function saveExtra(o){try{safeSet('bt_qa_extra',JSON.stringify(o))}catch(e){}}
function extraPool(bk){var o=loadExtra(),a=o[bk];return Array.isArray(a)?a:[]}
function addExtra(bk,list){var o=loadExtra(),cur=Array.isArray(o[bk])?o[bk]:[],seen={},add=[],man=POOLS[bk];
 if(Array.isArray(man))man.forEach(function(it){if(it&&it[0])seen[it[0]]=1});
 cur.forEach(function(x){if(x&&x.q)seen[x.q]=1});
 /* P0-5 安全闸：入库前必须过 validItem（4 选项 / 唯一 / 含答案），不合规的题直接丢弃，
    绝不出现「1 个 / 2 个选项」「答案不在选项里」的题。 */
 (list||[]).forEach(function(x){if(!validItem(x)||seen[x.q])return;seen[x.q]=1;add.push(x)});
 if(add.length){o[bk]=cur.concat(add);saveExtra(o)}return add.length}
function genStdPool(key){return function(n,diff){
 var manual=POOLS[key]||[],extra=extraPool(key);
 var src=pickPoolByDiff(manual,diff);
 /* 批次十四：池里带非选择题型时，按当前板块过滤（dm 的选择题板块只出选择/判断，
    填空板块只出填空/计算/证明）。没有显式 type 的分类完全沿用老逻辑，行为不变。 */
 var _sec=(typeof qaSection!=='undefined')?qaSection:'choice';
 if(_sec&&poolHasTypedSection(src)){
  src=src.filter(function(it){return sectionWantsType(poolTypeOf(it),_sec);});
 }
 /* P0-2：跨局 recent 队列 —— 优先出最近没出过的，避免「40 题做两遍」跨局也重复 */
 var _rk='bt_qa_recent_std_'+key;
 var recent=(function(){try{return JSON.parse(S.getItem(_rk)||'[]')||[]}catch(e){return[]}})();
 var recentSet={};recent.forEach(function(q){recentSet[q]=1});
 /* 1) 先无放回抽 manual（优先没出过的） */
 var ordered=shuffle(src.slice()).map(function(it){return {it:it,rec:!!recentSet[String(it[0])]}});
 ordered.sort(function(a,b){return (a.rec===b.rec)?0:(a.rec?1:-1)});
 var out=[],qseen={};
 ordered.forEach(function(c){if(out.length>=n)return;var q=String(c.it[0]);if(qseen[q])return;qseen[q]=1;out.push(mkFromPool(c.it,src));});
 /* 2) 不足则用合格 extra 补（过 validItem：含答案 / 4 选项 / 唯一；去重）；同样优先没出过的 */
 if(out.length<n&&extra.length){
  var cand=extra.filter(function(e){return validItem(e)&&(e.d==null||e.d===diff)&&!qseen[String(e.q)];});
  var recFirst=shuffle(cand.slice()).map(function(e){return {e:e,rec:!!recentSet[String(e.q)]}});
  recFirst.sort(function(a,b){return (a.rec===b.rec)?0:(a.rec?1:-1)});
  recFirst.forEach(function(c){if(out.length>=n)return;qseen[String(c.e.q)]=1;out.push({q:c.e.q,a:String(c.e.a),opts:shuffle(c.e.opts.slice()),ai:1});});
 }
 try{var nr=recent.slice();out.forEach(function(o){nr.unshift(String(o.q));});safeSet(_rk,JSON.stringify(nr.slice(0,50)));}catch(e){}
 return out}}
var QA_TYPES={
 math:{name:'数学',icon:'🔢',alias:['math','shuxue','suanshu','算术'],gen:genMath,diffs:QA_DIFFS_MATH},
 geo:{name:'地理',icon:'🌍',alias:['geo','dili','geography','地理','首都'],gen:genStdPool('geo'),diffs:QA_DIFFS_STD,pen:1},
 history:{name:'历史',icon:'📜',alias:['history','lishi','历史'],gen:genStdPool('history'),diffs:QA_DIFFS_STD,pen:1},
 code:{name:'编程',icon:'💻',alias:['code','program','biancheng','coding','编程'],gen:genStdPool('code'),diffs:QA_DIFFS_CODE},
 circuit:{name:'电路与模拟电子',icon:'🔌',alias:['circuit','dianlu','moni','模拟电路','电路','模电'],gen:genStdPool('circuit'),diffs:QA_DIFFS_CIRCUIT},
 de:{name:'数字电子技术',icon:'🔣',alias:['de','shuzi','shudian','shuzidianzi','数字电子','数字电路','数电'],gen:genStdPool('de'),diffs:QA_DIFFS_DE},
 dm:{name:'离散数学',icon:'🧩',alias:['dm','lisan','lisanshuxue','离散','离散数学','集合论','图论'],gen:genStdPool('dm'),diffs:QA_DIFFS_DM},
 prob:{name:'概率论与数理统计',icon:'🎲',alias:['prob','gailvlun','gl','概率论','概率','概率论与数理统计','数理统计'],gen:genStdPool('prob'),diffs:QA_DIFFS_PROB},
 science:{name:'科学',icon:'🔬',alias:['science','kexue','科学'],gen:genStdPool('science'),diffs:QA_DIFFS_STD,pen:1},
 english:{name:'英语',icon:'🔤',alias:['english','yingyu','en','英语'],gen:genStdPool('english'),diffs:QA_DIFFS_STD,pen:1},
 common:{name:'常识',icon:'🧠',alias:['common','changshi','trivia','常识'],gen:genStdPool('common'),diffs:QA_DIFFS_STD,pen:1},
 literature:{name:'文学',icon:'📚',alias:['literature','wenxue','文学','名著'],gen:genStdPool('literature'),diffs:QA_DIFFS_STD,pen:1},
 sports:{name:'体育',icon:'⚽',alias:['sports','tiyu','体育','运动'],gen:genStdPool('sports'),diffs:QA_DIFFS_STD,pen:1},
 animals:{name:'动物',icon:'🐾',alias:['animals','dongwu','动物','生物'],gen:genStdPool('animals'),diffs:QA_DIFFS_STD,pen:1},
 astronomy:{name:'天文',icon:'🔭',alias:['astronomy','tianwen','天文','宇宙'],gen:genStdPool('astronomy'),diffs:QA_DIFFS_STD,pen:1},
 food:{name:'美食',icon:'🍜',alias:['food','meishi','美食','食物'],gen:genStdPool('food'),diffs:QA_DIFFS_STD,pen:1},
 online:{name:'🌐 联网',icon:'🌐',alias:['online','wanglian','联网','实时','internet'],gen:function(n){return []}}
};
/* ===== 科目分类：把 12 门平铺科目归成 4 组（书架按组渲染） ===== */
var SUBJECT_GROUPS=[
  {k:'nature',  n:'🔬 自然科学',   sub:['math','prob','science','animals','astronomy']},
  {k:'humanity',n:'📜 人文社科',   sub:['history','literature','english','geo']},
  {k:'life',    n:'🧠 生活百科',   sub:['common','food','sports']},
  {k:'tech',    n:'💻 信息技术',   sub:['code','circuit','de','dm']}
];
// ===== 薄弱题 / 实力自适应 辅助 =====
var WEAK_CAP=150;
/* B 批：SRS 间隔复习（SM-2 简化，6 级阶梯 1/2/4/7/15/30 天） */
var SRS_INTERVALS=QALogic.SRS_INTERVALS;
function srsInit(){return QALogic.srsInit(Date.now());}
function srsDue(rec){return QALogic.srsDue(rec&&rec.srs,Date.now());}
function srsAdvance(rec,correct){
  var s=rec&&rec.srs;if(!s){rec.srs=srsInit();s=rec.srs;}
  return QALogic.srsAdvance(s,correct,Date.now());
}
/* loadWeak 每次返回新解析对象；改动某条 srs/t 后必须按 type+q 找回再存 */
function srsTouch(rec){if(!rec)return;var a=loadWeak();for(var i=0;i<a.length;i++){if(a[i]&&a[i].type===rec.type&&a[i].q===rec.q){a[i].srs=rec.srs;a[i].t=rec.t;saveWeak(a);return;}}}
function loadWeak(){
  var a;
  try{a=JSON.parse(S.getItem('bt_qa_weak')||'[]')}catch(e){a=[]}
  if(!Array.isArray(a))a=[];
  /* B 批：SRS 自愈 —— 旧条目缺 srs 字段时补上（间隔复习首屏即生效） */
  for(var _si=0;_si<a.length;_si++){if(a[_si]&&!a[_si].srs)a[_si].srs=srsInit();}
  /* 自愈：旧版本上限是 50，历史数据或异常写入可能超出 150，读的时候顺手裁一次 */
  if(a.length>WEAK_CAP){saveWeak(a);a=loadWeak();}
  return a;
}
/* P1-2：上限 50 → 150；满了按「错误次数降序 + 时间升序」裁剪，
   高频错题不会被一条只错 1 次的新题挤掉（旧版 slice(-50) 是直接砍最老的）。 */
function saveWeak(a){
  if(a.length>WEAK_CAP){
    a=a.slice().sort(function(x,y){
      var dn=(y.n||1)-(x.n||1);
      if(dn)return dn;
      return (x.t||0)-(y.t||0);
    }).slice(0,WEAK_CAP);
  }
  try{safeSet('bt_qa_weak',JSON.stringify(a));}catch(e){}
}
/* P1-2：同一题（type + q 相同）只留一条，重复错只累加次数 n 与最后时间 t */
function addWeak(item){
  if(!item||!item.q)return;
  var a=loadWeak(),ex=null,i;
  for(i=0;i<a.length;i++){if(a[i]&&a[i].type===item.type&&a[i].q===item.q){ex=a[i];break;}}
  if(ex){
    ex.n=(ex.n||1)+1;ex.t=Date.now();
    srsAdvance(ex,false);   /* C2：已有记录再答错 → 重置复习间隔（明天再复习） */
    if(item.pick)ex.pick=item.pick;
    if(!ex.a&&item.a)ex.a=item.a;
    if(!ex.opts&&item.opts)ex.opts=item.opts.slice();
    if(!ex.code&&item.code)ex.code=item.code;
    if(!ex.exp&&item.exp)ex.exp=item.exp;
    if(!ex.sol&&item.sol)ex.sol=item.sol;
    if(!ex.steps&&item.steps)ex.steps=item.steps;
    if(ex.diff==null&&item.diff!=null)ex.diff=item.diff;
    if(!ex.tag&&item.tag)ex.tag=item.tag;
    if(!ex.qtype&&item.qtype)ex.qtype=item.qtype;
    if(!ex.img&&item.img)ex.img=item.img;
    if(!ex.solImg&&item.solImg)ex.solImg=item.solImg;
    if(item.rev)ex.rev=item.rev;
    if(item.srcTag)ex.srcTag=item.srcTag;
  }else{
    a.push({n:1,t:Date.now(),type:item.type,diff:item.diff,q:item.q,a:item.a,
      opts:item.opts?item.opts.slice():null,code:item.code,exp:item.exp,sol:item.sol,steps:item.steps,
      fillin:item.fillin,pick:item.pick||null,src:item.src||null,tag:item.tag||'',srs:srsInit(),
      qtype:item.qtype||'',img:item.img||null,solImg:item.solImg||null,
      rev:item.rev||0,srcTag:item.srcTag||''});
  }
  saveWeak(a);
}
/* 移除：口径与去重一致（type + q），不再要求 a 也相同 —— 老记录 a 可能为空 */
function removeWeak(item){
  if(!item)return;
  var a=loadWeak().filter(function(x){return !(x&&x.type===item.type&&x.q===item.q)});
  saveWeak(a);
}
function getRank(bk){var ds=qaDiffs(bk);if(!ds)return -1;var n=ds.length;var def=(bk==='math')?1:0;var sv=parseInt(S.getItem('bt_qa_rank_'+bk),10);return (sv>=0&&sv<n)?sv:def}
function setRank(bk,r){try{safeSet('bt_qa_rank_'+bk,r)}catch(e){}}
function genNextAuto(){var _bk=(typeKey&&typeKey.indexOf('b:')===0)?typeKey.slice(2):'';var T=QA_TYPES[_bk];if(!T)return{q:'',a:'',opts:['']};var arr=T.gen(1,selfRank);return (arr&&arr.length)?arr[0]:{q:'',a:'',opts:['']}}
function pickPoolByDiff(pool,diff){if(!pool)return [];
 var out;
 if(!Array.isArray(pool)){var g0=pool[String(diff==null?0:diff)];if(!Array.isArray(g0))g0=pool['0'];if(!Array.isArray(g0))g0=pool[0];out=Array.isArray(g0)?g0:[]}
 else if(pool.length&&Array.isArray(pool[0])&&Array.isArray(pool[0][0])){var g1=pool[diff]||pool[0];out=Array.isArray(g1)?g1:[]}
 else out=pool;
 /* P0-1：否定式题（不包括/不属于/…）没有定制干扰项就直接不出 ——
    随机补出来的选项必然有多个都成立，是「多选题当单选做」的根源。 */
 return out.filter(function(it){
   return !(it&&NEG_Q_RE.test(String(it[0]))&&!(it[3]||it.opts));
 });}
function fallbackWrongs(ans){return QALogic.fallbackWrongs(ans)}
function ansClass(s){return QALogic.ansClass(s)}
/* P0-1：否定式题干（「不包括 / 不属于 / 以下哪个不是 …」）。
   这类题没有定制干扰项时随机补选项 ⇒ 多个选项都可能成立（多解），一律不许兜底。 */
var NEG_Q_RE=/不包括|不属于|以下哪个不是|以下哪项不是|错误的是|不正确的是|不正确的|不是.*的是/;
/* 批次十四：池内题型（meta.type）—— dm 期末题库要用到判断/计算/证明三种非四选一形态。
   choice（缺省）= 四选一；tf = 判断题（固定「对 / 错」两项）；fill/calc/proof = 不给选项，
   填空走输入框判分，计算题判最终答案并给解题步骤，证明题写过程后自评（不自动判分）。 */
function poolTypeOf(it){
 var m=(it&&it[4]&&typeof it[4]==='object')?it[4]:{};
 return String(m.type||(it&&it.type)||'choice');
}
function poolHasTypedSection(pool){
 for(var i=0;i<pool.length;i++){if(poolTypeOf(pool[i])!=='choice')return true;}
 return false;
}
/* 板块 ↔ 题型：选择题板块出「选择 + 判断」；填空题板块出「填空 + 计算 + 证明」 */
function sectionWantsType(t,sec){
 if(sec==='fill')return t==='fill'||t==='calc'||t==='proof';
 return t==='choice'||t==='tf';
}
function unPipeOpt(s){return String(s==null?'':s).replace(/｜｜/g,'||');}
function mkFromPool(item,pool){
 var meta=(item[4]&&typeof item[4]==='object')?item[4]:{};
 var _t=poolTypeOf(item);
 var _ans=String(item[1]);
 if(_t!=='choice'){
  var _o={q:item[0],a:_ans,type:_t};
  if(_t==='tf')_o.opts=['对','错'];
  else{_o.opts=null;_o.fillin=(_t==='fill')?1:0;}
  if(meta.exp)_o.exp=meta.exp;
  if(item.exp)_o.exp=item.exp;
  if(meta.src)_o.src=meta.src;
  if(item.src)_o.src=item.src;
  if(meta.sol)_o.sol=meta.sol;
  if(meta.steps)_o.steps=meta.steps;
  if(meta.img)_o.img=meta.img;
  if(meta.solImg)_o.solImg=meta.solImg;
  if(meta.hint)_o.hint=meta.hint;
  if(meta.tag)_o.tag=meta.tag;
  if(meta.code)_o.code=meta.code;
  if(typeof item[3]==='string'&&item[3].indexOf('|')>0)_o.alts=item[3].split('|').map(unPipeOpt);
  return _o;
 }
 var ans=_ans,seen={};seen[ans]=1;var ws=[];
 /* P0-1：定制干扰项优先（item[3] 管道串 / item.opts） */
 var custom=item[3]||item.opts;
 if(custom){
  var srcArr=Array.isArray(custom)?custom.map(function(x){return String(x);}):String(custom).split('|');
  srcArr.forEach(function(w){w=unPipeOpt(w).trim();if(ws.length>=3)return;if(!w||seen[w])return;seen[w]=1;ws.push(w)});
 }
 /* P0-1：没有定制干扰项时，只允许非否定题走随机兜底 —— 否定题随机补选项必然多解 */
 if(ws.length<3&&!NEG_Q_RE.test(String(item[0]))){
  var cls=ansClass(ans),pref=[],rest=[];
  shuffle(pool.slice()).forEach(function(p){var w=String(p[1]);if(w===ans||seen[w])return;if(p===item)return;(ansClass(w)===cls?pref:rest).push(w)});
  /* 长度相近的优先：同类且字数接近，才不像「首都→屈原」这种明显异物 */
  function lenGap(w){return Math.abs(String(w).length-ans.length);}
  pref.sort(function(a,b){return lenGap(a)-lenGap(b);});
  pref.concat(rest).forEach(function(w){if(ws.length>=3)return;if(seen[w])return;seen[w]=1;ws.push(w)});
 }
 fallbackWrongs(ans).forEach(function(w){if(ws.length>=3)return;if(seen[w])return;seen[w]=1;ws.push(w)});
 var o={q:item[0],a:ans,opts:shuffle([ans].concat(ws))};
 /* C1：解析与来源透传 —— 数组第 5 元素 meta 与对象字段两种写法都兼容（sol/steps 顺带，手写题以后用得上） */
 if(item[4]&&item[4].exp)o.exp=item[4].exp;
 if(item.exp)o.exp=item.exp;
 if(item[4]&&item[4].src)o.src=item[4].src;
 if(item.src)o.src=item.src;
 if(item[4]&&item[4].sol)o.sol=item[4].sol;
 if(item[4]&&item[4].steps)o.steps=item[4].steps;
 /* 题图：meta.img 为 data URI 或静态路径，UI 直接渲染 */
 if(item[4]&&item[4].img)o.img=item[4].img;
 if(item[4]&&item[4].solImg)o.solImg=item[4].solImg;
 /* 本卷程序分析题：把拼进题干的代码段拆成独立代码块渲染（防止普通段落吞换行） */
 if(item[4]&&item[4].rev===1&&typeof o.q==='string'&&o.q.indexOf('\n')>0){var _qi=o.q.indexOf('\n');o.code=o.q.slice(_qi+1);o.q=o.q.slice(0,_qi);}
 if(meta.tag&&!o.tag)o.tag=meta.tag;
 /* 兜底出来的题干扰项质量不可控，打标记方便后台筛出来返修 */
 if(!custom)o.review=false;
 return o}
/* P0-2：无放回抽样 —— 池子不够就只出 src.length 题，绝不复用凑数（题量不足由调用方/UI 提示兜底） */
function genPool(n,pool,diff){
 var src=pickPoolByDiff(pool,diff);
 var take=Math.min(n,src.length);
 return shuffle(src).slice(0,take).map(function(it){return mkFromPool(it,src);});
}
/* P0-2：手写题一局内去重用的「本轮已出」集合（在 doStartType 重置） */
var _handUsed=[];
var SUPMAP={0:'⁰',1:'¹',2:'²',3:'³',4:'⁴',5:'⁵',6:'⁶',7:'⁷',8:'⁸',9:'⁹','-':'⁻'};
function supNum(v){return String(v).split('').map(function(c){return SUPMAP[c]||c}).join('')}
function xpow(c,e){return c+'x'+(e===1?'':supNum(e))}
function neighbors(ans,extra){var num=Number(ans),c=[];
 if(isFinite(num)&&String(num)===String(ans).trim()){[1,-1,2,-2,3,-3].forEach(function(d){c.push(String(num+d))})}
 else{c=['以上都不对','不确定','其他答案']}
 (extra||[]).forEach(function(x){c.push(String(x))});return c}
function mkQA(q,ans,cands,exp){ans=String(ans);var seen={};seen[ans]=1;var ws=[];
 /* ⚠ 别把字面量 'NaN' 当脏选项丢掉：有些题它本身就是合法选项（如 0.1+0.2===0.3 的结果），
    丢掉会让这道题只剩 3 个选项。真空值只可能是 undefined / 空串。 */
 shuffle(cands.slice()).forEach(function(w){w=String(w);if(ws.length>=3)return;if(w===''||w==='undefined'||seen[w])return;seen[w]=1;ws.push(w)});
 /* 参数巧合导致干扰项不足时，数值答案用邻居补足（保持 4 选项，不塌成 3 个） */
 if(ws.length<3){QALogic.numericNeighbors(ans,seen,3-ws.length).forEach(function(w){ws.push(w);});}
 return {q:q,a:ans,opts:shuffle([ans].concat(ws)),exp:exp||''}}
/* P0-1 校验：统一判「这道题能不能教错人」。
   两种来源都能判：
   - 源静态题：item[3] 是 3 个干扰项的管道串（不含答案），要求 3 个、唯一、且不含答案；
   - 运行时题：q.opts 是 4 个选项（含答案），要求 4 个、唯一、且含答案（AI / 生成题走这条）。
   任一通过即视为合格（4 选项含答案，或 3 干扰项不含答案）。 */
/* P0-1 校验：全站统一闸门，实现已抽到 src/logic.js（Node 单测覆盖）。
   源静态题 = item[3] 三个干扰项（不含答案）；运行时题 = it.opts 四选项（含答案）；
   非选择题（fill/calc/experiment）只要题干与答案非空；缺省 type 按选择题走老逻辑。 */
function validItem(it){return QALogic.validItem(it)}
function genMathPrimary(n){var out=[];for(var i=0;i<n;i++){var t=ri(4),a,b,ans,q,exp;
 if(t===0){a=ri(15)+1;b=ri(Math.max(1,20-a))+1;ans=a+b;q=a+' + '+b+' = ?';exp='把 '+a+' 和 '+b+' 合起来，得到 '+ans}
 else if(t===1){a=ri(18)+2;b=ri(a-1)+1;ans=a-b;q=a+' − '+b+' = ?';exp='从 '+a+' 里去掉 '+b+'，还剩 '+ans}
 else if(t===2){a=ri(8)+2;b=ri(8)+2;ans=a*b;q=a+' × '+b+' = ?';exp=a+' 个 '+b+' 相加（'+b+' 的 '+a+' 倍），得 '+ans}
 else{b=ri(8)+2;ans=ri(8)+2;a=b*ans;q=a+' ÷ '+b+' = ?';exp='因为 '+b+' × '+ans+' = '+a+'，所以 '+a+' ÷ '+b+' = '+ans}
 var c=neighbors(ans).filter(function(x){return Number(x)>=0});
 if(c.length<3){c=['1','2','3'].filter(function(x){return x!==String(ans)})}
 out.push(mkQA(q,ans,c,exp))}
 return out}
function genMathJunior(n){var out=[];for(var i=0;i<n;i++){var t=ri(6),a,b,ans,q,exp;
 if(t===0){a=ri(60)+20;b=ri(60)+20;ans=a+b;q=a+' + '+b+' = ?';exp='两位数相加：个位加个位、十位加十位，得 '+ans}
 else if(t===1){a=ri(70)+30;b=ri(a-10)+1;ans=a-b;q=a+' − '+b+' = ?';exp='列竖式相减，'+a+' − '+b+' = '+ans}
 else if(t===2){a=ri(80)+11;b=ri(8)+2;ans=a*b;q=a+' × '+b+' = ?';exp='把 '+b+' 拆成整十数加零头分别相乘再相加，得 '+ans}
 else if(t===3){a=ri(41)-20;b=ri(41)-20;ans=a+b;q='（'+a+'）+（'+b+'）= ?';exp='带符号相加，同号取绝对值相加、异号取绝对值相减，得 '+ans}
 else if(t===4){a=ri(41)-20;b=ri(41)-20;ans=a-b;q='（'+a+'）−（'+b+'）= ?';exp='减去一个数等于加上它的相反数：'+a+' + ('+(-b)+') = '+ans}
 else{if(ri(2)){a=-(ri(19)+1);ans=Math.abs(a);q='|'+a+'| = ?';exp='绝对值只去掉符号、不看正负，|'+a+'| = '+ans}else{a=ri(14)+2;ans=a*a;q=a+'² = ?';exp='平方就是自己乘自己：'+a+' × '+a+' = '+ans}}
 out.push(mkQA(q,ans,neighbors(ans,[String(-Number(ans))]),exp))}
 return out}
function genMathSenior(n){var out=[];for(var i=0;i<n;i++){var t=ri(4),a,b,ans,q,c,exp;
 if(t===0){a=ri(9)+1;b=ri(9)+1;ans=(a+b)*(a+b);q='（'+a+' + '+b+'）² = ?';c=neighbors(ans,[String(a*a+b*b)]);exp='先算括号：'+a+' + '+b+' = '+(a+b)+'，再平方得 '+ans}
 else if(t===1){var m=ri(199)+2;ans=Math.round(Math.sqrt(m));q='√'+m+' 最接近哪个整数？';c=neighbors(ans);exp=ans+'² = '+(ans*ans)+'，与 '+m+' 最接近'}
 else if(t===2){var x=ri(19)-9;if(x===0)x=3;a=ri(8)+2;b=ri(20)+1;var cc=a*x+b;ans=x;q='解方程 '+a+'x + '+b+' = '+cc+'，x = ?';c=neighbors(ans,[String(-x)]);exp='移项得 '+a+'x = '+(cc-b)+'，两边同除以 '+a+'，x = '+x}
 else{var k=ri(9)+1;ans=k;q='log₂（'+Math.pow(2,k)+'）= ?';c=neighbors(ans);exp='2 的 '+k+' 次方是 '+Math.pow(2,k)+'，所以对数值是 '+k}
 out.push(mkQA(q,ans,c,exp))}
 return out}
function genMathCollege(n){var out=[];for(var i=0;i<n;i++){var t=ri(4),ans,q,c,exp;
 if(t===0){var e=ri(5)+2;ans=xpow(e,e-1);q='d/dx（x'+supNum(e)+'）= ?';c=[xpow(e-1,e-1),xpow(e+1,e),xpow(e,e),xpow(e*2,e-1)];exp='幂函数求导：指数移到系数、指数减一，得 '+ans}
 else if(t===1){var p=ri(4)+1;ans='x'+supNum(p+1)+'/'+(p+1);q='∫ x'+supNum(p)+' dx 的一个原函数是？';c=['x'+supNum(p+1)+'/'+p,'x'+supNum(p)+'/'+(p+1),'x'+supNum(p+2)+'/'+(p+1),'x'+supNum(p+1)+'/'+p];exp='积分指数加一、再除以新指数，得 '+ans}
 else if(t===2){var arr=[['sin(0)','0'],['cos(0)','1'],['sin(π/2)','1'],['cos(π/2)','0'],['sin(π)','0'],['cos(π)','-1']];var it=arr[ri(arr.length)];q=it[0]+' 的值是？';ans=it[1];c=['0','1','-1','√2/2','1/2'];exp='单位圆上该角的纵/横坐标就是它，'+it[0]+' = '+ans}
 else{var tab=[['sin(π/6)','1/2'],['cos(π/3)','1/2'],['sin(π/3)','√3/2'],['cos(π/6)','√3/2'],['tan(π/4)','1'],['sin(π/4)','√2/2'],['cos(π/4)','√2/2'],['tan(π/6)','√3/3'],['tan(π/3)','√3']];var it2=tab[ri(tab.length)];q=it2[0]+' 的值是？';ans=it2[1];c=['1/2','√2/2','√3/2','√3/3','√3','1','0'];exp=it2[0]+' 是特殊角，其值为 '+ans}
 out.push(mkQA(q,ans,c,exp))}
 return out}
function genMath(n,diff){var d=(typeof diff==='number'&&diff>=0)?diff:0;
 if(d===1)return genMathJunior(n);if(d===2)return genMathSenior(n);if(d>=3)return genMathCollege(n);
 return genMathPrimary(n)}
// ================= 本地存储 =================
function loadCustom(){try{return JSON.parse(S.getItem('bt_qa_custom')||'{}')||{}}catch(e){return {}}}
function saveCustom(o){try{safeSet('bt_qa_custom',JSON.stringify(o))}catch(e){}}
function saveTypeBest(key,sc){try{var m=JSON.parse(S.getItem('bt_qa_best')||'{}');if(!(key in m)||sc>m[key])m[key]=sc;safeSet('bt_qa_best',JSON.stringify(m))}catch(e){}}
var custom=loadCustom();
var ONLINE_BANK=[];
try{var _oc=JSON.parse(S.getItem('bt_qa_online')||'null');if(_oc&&_oc.items&&_oc.items.length)ONLINE_BANK=_oc.items;}catch(e){}
function decodeEntities(s){if(!s)return s;try{var ta=document.createElement('textarea');ta.innerHTML=s;return ta.textContent;}catch(e){return s;}}
function updateOnlineStatus(){if(!netStat)return;
 if(ONLINE_BANK.length){netStat.textContent=(ONLINE_SRC==='offline')?('📴 离线题库：'+ONLINE_BANK.length+' 题可玩（联网失败时的兜底）'):('🌐 已联网：'+ONLINE_BANK.length+' 题可玩（实时）');}
 else{netStat.textContent='🌐 联网题库：点「🌐 联网」或「🔄 联网更新题库」实时获取最新题目';}}
var ONLINE_SRC='online';
var QA_NET_TIMEOUT=8000;
var QA_MAIN_URL='https://opentdb.com/api.php?amount=20&type=multiple&encode=url3986';
var OFFLINE_POOL=[
{q:'中国的首都是？',a:'北京',opts:['北京','上海','广州','深圳'],cat:'常识'},
{q:'一年有多少个月？',a:'12',opts:['12','10','11','13'],cat:'常识'},
{q:'彩虹通常有几种颜色？',a:'7',opts:['7','5','6','8'],cat:'常识'},
{q:'三角形的内角和是多少度？',a:'180',opts:['180','90','270','360'],cat:'常识'},
{q:'人体正常体温约为多少摄氏度？',a:'37',opts:['37','35','40','42'],cat:'常识'},
{q:'一分钟等于多少秒？',a:'60',opts:['60','30','100','120'],cat:'常识'},
{q:'世界上面积最大的国家是？',a:'俄罗斯',opts:['俄罗斯','加拿大','中国','美国'],cat:'地理'},
{q:'日本的首都是？',a:'东京',opts:['东京','大阪','京都','名古屋'],cat:'地理'},
{q:'中国第一长河是？',a:'长江',opts:['长江','黄河','珠江','黑龙江'],cat:'地理'},
{q:'世界上最大的洋是？',a:'太平洋',opts:['太平洋','大西洋','印度洋','北冰洋'],cat:'地理'},
{q:'中华人民共和国成立于哪一年？',a:'1949',opts:['1949','1919','1978','1921'],cat:'历史'},
{q:'第二次世界大战结束于哪一年？',a:'1945',opts:['1945','1939','1918','1950'],cat:'历史'},
{q:'唐朝的建立者是谁？',a:'李渊',opts:['李渊','李世民','朱元璋','赵匡胤'],cat:'历史'},
{q:'水的化学式是？',a:'H₂O',opts:['H₂O','CO₂','O₂','NaCl'],cat:'科学'},
{q:'人体最大的器官是？',a:'皮肤',opts:['皮肤','肝脏','大脑','肺'],cat:'科学'},
{q:'光在真空中的速度约为每秒多少千米？',a:'30万',opts:['30万','3万','300万','3000'],cat:'科学'},
{q:'DNA 的中文全称是？',a:'脱氧核糖核酸',opts:['脱氧核糖核酸','核糖核酸','氨基酸','蛋白质'],cat:'科学'},
{q:'半径为 r 的圆，周长公式是？',a:'2πr',opts:['2πr','πr²','πr','2πr²'],cat:'数学'},
{q:'1 到 100 所有整数之和是？',a:'5050',opts:['5050','5000','4950','5100'],cat:'数学'},
{q:'一个三角形最多有几个直角？',a:'1',opts:['1','2','3','0'],cat:'数学'},
{q:'“水”的英文是？',a:'water',opts:['water','milk','juice','tea'],cat:'英语'},
{q:'computer 的中文意思是？',a:'电脑',opts:['电脑','计算','计算器','键盘'],cat:'英语'},
{q:'red 表示什么颜色？',a:'红色',opts:['红色','蓝色','绿色','黄色'],cat:'英语'},
{q:'《红楼梦》的作者是？',a:'曹雪芹',opts:['曹雪芹','施耐庵','罗贯中','吴承恩'],cat:'文学'},
{q:'“床前明月光”的下一句是？',a:'疑是地上霜',opts:['疑是地上霜','低头思故乡','举头望明月','处处闻啼鸟'],cat:'文学'},
{q:'一支足球队场上队员有几人？',a:'11',opts:['11','9','10','12'],cat:'体育'},
{q:'现代奥运会每隔几年举办一届？',a:'4',opts:['4','2','3','5'],cat:'体育'},
{q:'地球上现存最大的动物是？',a:'蓝鲸',opts:['蓝鲸','大象','鲸鲨','长颈鹿'],cat:'动物'},
{q:'太阳系中体积最大的行星是？',a:'木星',opts:['木星','土星','火星','地球'],cat:'天文'},
{q:'月球是地球的什么？',a:'卫星',opts:['卫星','恒星','行星','彗星'],cat:'天文'},
{q:'HTML 的全称是？',a:'超文本标记语言',opts:['超文本标记语言','高级文本语言','超链接语言','网页编程语言'],cat:'编程'},
{q:'披萨起源于哪个国家？',a:'意大利',opts:['意大利','法国','美国','西班牙'],cat:'美食'}
];
function safeDecodeURI(s){s=String(s==null?'':s);try{return decodeURIComponent(s)}catch(e){try{return decodeURIComponent(s.replace(/%(?![0-9a-fA-F]{2})/g,'%25'))}catch(e2){return s}}}
/* A4：失败文案统一由 QANet.FAIL_TEXT 提供，这里只补离线题库题量。 */
function netFailText(reason){return QANet.failText(reason,OFFLINE_POOL.length);}
function onlineSourceList(){return [
 {name:'main',url:QA_MAIN_URL},
 {name:'proxy',url:'https://api.allorigins.win/raw?url='+encodeURIComponent(QA_MAIN_URL)}];}
function parseOnlineData(d){try{var raw=d;if(raw==null)return null;
 if(typeof raw==='string'){raw=raw.replace(/^\s+/,'');try{raw=JSON.parse(raw)}catch(e){return null}}
 if(raw&&typeof raw.contents==='string'){try{raw=JSON.parse(raw.contents)}catch(e2){return null}}
 if(!raw||!raw.results||!raw.results.length)return null;
 var arr=[];for(var i=0;i<raw.results.length;i++){var it=raw.results[i];
  if(!it||!it.question||!it.correct_answer||!it.incorrect_answers)continue;
  var q=decodeEntities(safeDecodeURI(it.question)),a=decodeEntities(safeDecodeURI(it.correct_answer));
  var opts=[];for(var j=0;j<it.incorrect_answers.length;j++){var w=decodeEntities(safeDecodeURI(it.incorrect_answers[j]));if(w&&w!==a&&opts.indexOf(w)<0)opts.push(w)}
  if(q&&a)arr.push({q:q,a:a,opts:shuffle([a].concat(opts)),cat:it.category||'联网',src:'online'});}
 return arr.length?arr:null;}catch(e){return null}}
function useOfflinePool(){try{var arr=shuffle(OFFLINE_POOL.slice()).slice(0,Math.min(20,OFFLINE_POOL.length)).map(function(it){return {q:it.q,a:it.a,opts:shuffle((it.opts||[]).slice()),cat:it.cat||'离线题库',src:'offline'}});
 if(!arr.length)return false;ONLINE_BANK=arr;ONLINE_SRC='offline';updateOnlineStatus();return true;}catch(e){return false}}
function trySource(src,budget,cb){var done=false;
 function finish(ok,arr,reason){if(done)return;done=true;cb(!!ok,arr||null,reason||'');}
 var ms=Math.max(1200,Math.min(QA_NET_TIMEOUT,budget||QA_NET_TIMEOUT));
 /* A4：超时 / AbortController / 错误分类统一由 QANet.timedFetch 负责 */
 QANet.timedFetch(src.url,{},ms).then(function(r){if(!r||r.ok===false){finish(false,null,'http');return null}return r.json();})
  .then(function(d){if(d==null)return;var arr=parseOnlineData(d);if(arr&&arr.length)finish(true,arr,'');else finish(false,null,'empty');})
  .catch(function(e){finish(false,null,QANet.reason(e));});}
function fetchOnline(cb){
 cb=(typeof cb==='function'?cb:function(){});
 var srcs=onlineSourceList(),lastReason='';
 function fallback(reason){if(useOfflinePool()){cb(true,{degraded:true,reason:reason||lastReason||'fail'})}else{cb(false,{degraded:false,reason:reason||lastReason||'fail'})}}
 /* A4：按 FALLBACK.quiz 的顺序（主源 → 代理 → 离线）在总预算内逐源重试 */
 QANet.chain(srcs,QA_NET_TIMEOUT,function(src,left,next){
  trySource(src,left,function(ok,arr,reason){
   if(ok&&arr&&arr.length)next(true,arr,'');
   else{lastReason=reason||lastReason;next(false,null,lastReason);}
  });
 },function(ok,arr,reason,src){
  if(ok&&arr&&arr.length){try{ONLINE_BANK=arr;ONLINE_SRC='online';safeSet('bt_qa_online',JSON.stringify({t:Date.now(),items:arr}));}catch(e){}updateOnlineStatus();cb(true,{degraded:false,source:src?src.name:''});return}
  fallback(reason||lastReason||'fail');
 });}
function startOnline(){typeKey='b:online';typeLabel='🌐 联网';if(ONLINE_BANK.length){beginOnline();return;}
 st.innerHTML='';var c=h('div');c.style.cssText='max-width:560px;margin:0 auto;padding:20px;text-align:center';
 c.appendChild(h('div','hud','🌐 正在联网获取最新题目…'));
 var sp=h('div');sp.style.cssText='margin:16px 0;font-size:14px;color:#8a8';
 sp.textContent='（首次获取需联网，之后会缓存到本地；失败会自动回退备用源与本地离线题库）';c.appendChild(sp);st.appendChild(c);
 fetchOnline(function(ok,info){
  if(ok&&ONLINE_BANK.length){beginOnline();return}
  var reason=(info&&info.reason)||'fail';
  if(info&&info.degraded&&ONLINE_BANK.length){beginOnline();return}
  sp.textContent=netFailText(reason)+'，即将切换到本地题库';
  later(function(){try{hint.innerHTML='⚠️ '+netFailText(reason);startType('common',null,qaDiffDefault('common'))}catch(e){startType('common',null)}},1200);});}
function beginOnline(){typeKey='b:online';typeLabel=(ONLINE_SRC==='offline')?'📴 联网（离线兜底）':'🌐 联网';curDiff=-1;curDiffLabel='';
 qlist=shuffle(ONLINE_BANK.slice()).slice(0,Math.min(10,ONLINE_BANK.length)).map(function(it){return {q:it.q,a:it.a,opts:it.opts,src:it.src}});
 ok=0;qidx=0;score=0;total=qlist.length;showQuestion();}
// ================= 工具 =================
function norm(s){return (s||'').trim().toLowerCase().replace(/[\s.,，。！!?？、]/g,'')}
function matchBuiltin(v){var s=v.trim().toLowerCase(),vt=v.trim();
 for(var k in QA_TYPES){if(QA_TYPES[k].name===vt)return k;if(k===s)return k;if((QA_TYPES[k].alias||[]).indexOf(s)>=0)return k}
 for(var k2 in QA_TYPES){if(QA_TYPES[k2].name.indexOf(vt)>=0)return k2}
 return null}
function matchCustom(v){var s=v.trim().toLowerCase();for(var name in custom){if(name.toLowerCase()===s)return name}return null}