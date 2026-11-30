/* ========== data/chapters.js — 六章剧本 + 章节过场 + 三结局 ==========
   节点结构：{ id, chapter, scene, title, hour, place, narration, lines[],
              hotspots[], choices[], puzzle, battle, effect, once }
   后续加章节：在 Z.CHAPTERS 追加节点，在 Z.CHAPTER_INFO 追加一章即可。 */
(function (root) {
  'use strict';
  var Z = root.ZGSY = root.ZGSY || {};

  Z.CHAPTER_INFO = [
    { hour: '子时', place: '藏书阁', start: 'c1_gate',
      desc: '子夜的书院没有更鼓，只有纸页被风翻动的声音。\n你提着铜灯站在阁门前，门缝里渗出一线墨香。',
      tip: '点场景中的光圈可观察；底部按钮推进对话。' },
    { hour: '丑时', place: '讲经堂', start: 'c2_enter',
      desc: '丑时，堂中烛火尽灭，唯讲台上有半截粉笔自亮。\n墙上那副对联，少了下半句。',
      tip: '这一章要补全对联，留意句中的叠字。' },
    { hour: '寅时', place: '墨池', start: 'c3_pool',
      desc: '寅时，池水黑得像化不开的夜。\n池边石碑被墨糊了半边，只余谜语一行。',
      tip: '朱砂与毛笔可合成黄符——在「砚台·合成」里试试。' },
    { hour: '辰时', place: '钟楼', start: 'c4_stair',
      desc: '辰时本该天光，钟楼却仍浸在灰雾里。\n铜盘上十二时辰错位，钟腹中空无一物。',
      tip: '十二时辰要按子、丑、寅、卯的顺序点。' },
    { hour: '午时', place: '斋房', start: 'c5_room',
      desc: '午时日头最盛，斋房却冷得像口井。\n同伴留在这里的东西还在，人却不见了。',
      tip: '这一章的关键选择，将决定最后的结局。' },
    { hour: '未时', place: '古井', start: 'c6_well',
      desc: '未时，日头开始西斜。\n书院真正的主人，在井底等你。',
      tip: '最终之战分三相；血量过半时会换招式。' }
  ];

  Z.ENDINGS = {
    burn: {
      seal: '焚', title: '焚书', note: '结局 · 焚书 —— 你选择让这一切烧成灰烬。',
      text: '你把所有藏书堆在院中，朱砂画符，燃灯为引。\n同伴的玉簪压在书堆最上——它想留的名字，就让它随烟散去吧。\n火起时，院主在井底笑，笑声渐渐被烟气吞没。\n\n天亮后，书院只剩一片黑土。你走出山门，手里还攥着半枚没烧尽的符纸。\n有学子在路上遇见你，问书院为何没了灯光。你没答。\n有些书不该被读完——你终于懂了。'
    },
    seal: {
      seal: '镇', title: '镇妖', note: '结局 · 镇妖 —— 你以信物为锁，将院主镇回井底。',
      text: '三枚信物没入井水，化作三道锁链，缠住院主真形。\n你以朱砂在井沿画下最后一道符，井水终于平静。\n\n书院重新有了更鼓声。后来者只当这里荒废已久，无人再提子夜的七时辰。\n你收起铜灯，下山时，天正好亮。'
    },
    live: {
      seal: '生', title: '共生', note: '结局 · 共生 —— 你与院主达成协议，各守一半书院。',
      text: '你没有杀它，也没有烧书。你坐到井边，与它分饮一盏清茶。\n「你读我的书，我借你的命。」院主说。你点了头。\n同伴站在你身后，脸慢慢长回来一点——它说，这样也好。\n\n此后白日里，书院仍是书院；子夜过后，书页仍会自己翻动。\n你成了新的守夜人。偶尔，你会替某个迷路的学子，留一盏灯。\n他们问你守着什么，你说：守着还没读完的故事。'
    }
  };

  Z.CHAPTERS = {

    /* ==================== 第一章 · 子时 · 藏书阁 ==================== */
    c1_gate: {
      id: 'c1_gate', chapter: 0, scene: 'library', title: '藏书阁', hour: '子时', place: '书院门首',
      narration: '书院的门虚掩着。风从门缝里挤出来，带着旧纸和墨的气味。',
      lines: [
        { who: '', text: '（山风穿过檐角，把一缕墨香送到鼻端。铜灯的火苗朝内一伏，像是被谁吸了口气。）' },
        { who: '我', text: '这么晚了，阁里怎么还会有光？' },
        { who: '我', text: '守夜人说，子时之后，藏书阁自己会翻书……' },
        { who: '我', text: '我原当他喝多了。可今晚，那翻页声就在门板后面，一页，又一页。' },
        { who: '', text: '（铜灯在掌心微微发烫。先看看四周。）' }
      ],
      hotspots: [
        { x: 22, y: 46, icon: 'door', label: '门缝', look: '门缝里透出一线昏黄。有人——或者说，有什么东西——在里面走动。' },
        { x: 52, y: 34, icon: 'book', label: '匾额', look: '匾上写着「藏书阁」三字，落款处被虫蛀出一个洞。' },
        { x: 80, y: 58, icon: 'lamp', label: '墙灯', look: '墙上的灯还是温的。灯油还剩半壶——你可以把它收起来。', effect: { item: 'lampoil' } }
      ],
      choices: [
        { text: '推门进去', icon: 'door', next: 'c1_inner' },
        { text: '再听一会儿', icon: 'help', next: 'c1_listen', require: { notOnce: 'c1_listen' } }
      ]
    },
    c1_listen: {
      id: 'c1_listen', chapter: 0, scene: 'library', title: '藏书阁', hour: '子时', place: '门外', once: 'c1_listen',
      narration: '你贴着门缝听了很久。里面传来细碎的啃咬声，像有什么在吃书。',
      lines: [{ who: '我', text: '……是虫？不，书页在动。' }],
      choices: [{ text: '推门进去', icon: 'door', next: 'c1_inner' }]
    },
    c1_inner: {
      id: 'c1_inner', chapter: 0, scene: 'library', title: '藏书阁', hour: '子时', place: '书架之间',
      narration: '书架高得看不到顶。成千上万册书静静立着，唯独最里一排，书脊在轻轻颤动。',
      lines: [
        { who: '', text: '（一盏铜灯，照不到三排书架。光只够点亮手边方寸，再远处都沉在墨色里。）' },
        { who: '我', text: '毛笔……朱砂……这些都是画符用的？' },
        { who: '我', text: '桌上这摞书，页角全是新的。谁会在子夜读书？' },
        { who: '', text: '（最里那排书架又颤了一下。有什么东西，正在一页一页地啃过去。）' }
      ],
      hotspots: [
        { x: 30, y: 52, icon: 'book', label: '书架', look: '《志怪录》《夜谭随录》……最末一格空着，像是刚被人抽走一本。' },
        { x: 68, y: 60, icon: 'scroll', label: '书案', look: '案上摊着一张黄纸，墨迹未干：「子时三刻，书蠹食字。」', effect: { mp: 3 } },
        { x: 50, y: 72, icon: 'help', label: '颤动处', look: '书脊间钻出一只寸许长的小虫，口边沾满朱砂。它抬头看了你一眼。' }
      ],
      choices: [
        { text: '伸手去抓那只虫', icon: 'brush', next: 'c1_fight_intro' },
        { text: '先退一步，找个符样', icon: 'fu', next: 'c1_fu_note', require: { notOnce: 'c1_fu_note' } }
      ]
    },
    c1_fu_note: {
      id: 'c1_fu_note', chapter: 0, scene: 'library', title: '藏书阁', hour: '子时', place: '书案旁', once: 'c1_fu_note',
      narration: '黄纸背面画着一套粗浅符式：结印、朱砂点、缩地。你默默记下。',
      lines: [{ who: '我', text: '原来如此……灵力够的话，符箓比拳脚管用。' }],
      effect: { mp: 6 },
      choices: [{ text: '迎向那只虫', icon: 'brush', next: 'c1_fight_intro' }]
    },
    c1_fight_intro: {
      id: 'c1_fight_intro', chapter: 0, scene: 'library', title: '藏书阁', hour: '子时', place: '书架尽头',
      narration: '小虫猛地膨胀，化作一只书页般大的怪物，扑面而来！',
      lines: [{ who: '我', text: '这就是书蠹？——结印！' }],
      choices: [{ text: '拔笔迎战', icon: 'brush', battle: 'shudu', next: 'c1_after' }]
    },
    c1_after: {
      id: 'c1_after', chapter: 0, scene: 'library', title: '藏书阁', hour: '子时', place: '暗格之前',
      narration: '书蠹散作一摊墨屑。墨屑流到墙根，显出一道细缝——那里藏着暗格。',
      lines: [{ who: '我', text: '墙上有字……「一点一横长」。像是个谜。' }],
      hotspots: [
        { x: 50, y: 56, icon: 'lock', label: '暗格', look: '暗格上刻着一道字谜，解开它才能打开。', puzzle: 'riddle', next: 'c1_secret' },
        { x: 24, y: 70, icon: 'fu', label: '墨屑', look: '墨屑里混着一撮朱砂，可以收起来。', effect: { item: 'zhusha' } }
      ],
      choices: [
        { text: '解字谜，开暗格', icon: 'fu', puzzle: 'riddle', next: 'c1_secret' },
        { text: '先收好朱砂', icon: 'bag', craft: true }
      ]
    },
    c1_secret: {
      id: 'c1_secret', chapter: 0, scene: 'library', title: '藏书阁', hour: '子时', place: '暗格之内',
      narration: '暗格里只有一卷薄册，扉页写着：「夜访七时辰，逐层而深。若见古井，勿饮其水。」',
      lines: [
        { who: '我', text: '「若见古井，勿饮其水」……写在扉页上，像是留给后来人的警告。' },
        { who: '我', text: '七时辰……这书院，比我想的深得多。' },
        { who: '', text: '（纸页在身后哗啦合拢。你回头，藏书阁的门不知何时已自己关上，门缝里那线光，灭了。）' },
        { who: '我', text: '……既然退不回去，那就往前。' }
      ],
      effect: { item: 'paper', flag: { readSecret: true } },
      choices: [{ text: '走向讲经堂', icon: 'door', next: '@nextChapter' }]
    },

    /* ==================== 第二章 · 丑时 · 讲经堂 ==================== */
    c2_enter: {
      id: 'c2_enter', chapter: 1, scene: 'hall', title: '讲经堂', hour: '丑时', place: '堂前',
      narration: '讲经堂里没有学生。一排排案几后，坐着一个个低垂着头的「人」，一动不动。',
      lines: [
        { who: '我', text: '他们……是学生？怎么都不动？' },
        { who: '', text: '（最前排那个慢慢抬起头。脸上空空如也，没有五官。）' }
      ],
      hotspots: [
        { x: 50, y: 38, icon: 'scroll', label: '上联', look: '「风声雨声读书声，声声入耳。」下联的位置空着，粉笔悬在半空。' },
        { x: 22, y: 64, icon: 'lamp', label: '烛台', look: '烛台上的蜡只剩半寸，却烧得极稳。', effect: { mp: 3 } },
        { x: 78, y: 66, icon: 'book', label: '试卷', look: '案上试卷全是空白，只在角落写着：「无面者，无名也。」' }
      ],
      choices: [
        { text: '补全对联', icon: 'brush', puzzle: 'couplet', next: 'c2couplet' },
        { text: '避开那些「学生」', icon: 'door', next: 'c2_skip', require: { notOnce: 'c2_skip' } }
      ]
    },
    c2_skip: {
      id: 'c2_skip', chapter: 1, scene: 'hall', title: '讲经堂', hour: '丑时', place: '侧廊', once: 'c2_skip',
      narration: '你贴着墙根往里走。那些「学生」的头，齐刷刷转向了你。',
      lines: [{ who: '我', text: '……还是先把对联补上吧。' }],
      choices: [{ text: '回到堂前', icon: 'scroll', next: 'c2_enter' }]
    },
    c2couplet: {
      id: 'c2couplet', chapter: 1, scene: 'hall', title: '讲经堂', hour: '丑时', place: '讲台上',
      narration: '粉笔落下，下联补全。堂中「学生」齐声念了一遍，声音空洞。',
      lines: [
        { who: '', text: '（粉笔落下的一瞬，满堂「学生」的肩头齐齐一颤，像被一根看不见的线牵动。）' },
        { who: '无面学子', text: '……事事关心。你，关心什么？' },
        { who: '我', text: '我关心，你们为什么没有脸。' },
        { who: '无面学子', text: '脸？我们念了十年的书，把脸都念没了。' },
        { who: '无面学子', text: '你也要念吗？念到最后，就和我们一样了。' },
        { who: '', text: '（它缓缓站起，空白的脸上，试卷的墨迹正一笔一笔浮出来。）' }
      ],
      choices: [{ text: '回答它', icon: 'brush', battle: 'wumian', next: 'c2_after' }]
    },
    c2_after: {
      id: 'c2_after', chapter: 1, scene: 'hall', title: '讲经堂', hour: '丑时', place: '堂后',
      narration: '无面学子散作一张白纸。纸上浮出半面铜镜——它照见的，不是你的脸。',
      lines: [{ who: '我', text: '镜子里……是另一个我？' }],
      effect: { item: 'mirror', flag: { metMirror: true } },
      choices: [{ text: '收起残镜，继续前行', icon: 'door', next: '@nextChapter' }]
    },

    /* ==================== 第三章 · 寅时 · 墨池 ==================== */
    c3_pool: {
      id: 'c3_pool', chapter: 2, scene: 'pool', title: '墨池', hour: '寅时', place: '池边',
      narration: '墨池黑得发亮，水面纹丝不动。你丢下一粒石子，没有溅起水花——石子沉下去，无声无息。',
      lines: [
        { who: '我', text: '这池子里，到底沉着多少东西？' },
        { who: '', text: '（石碑上的字，被墨糊去了一半。）' }
      ],
      hotspots: [
        { x: 50, y: 44, icon: 'scroll', label: '石碑', look: '碑上写着：「水干为字，池满为墨。」「水」字被墨糊住了。', puzzle: 'inkword', next: 'c3_pool_open' },
        { x: 26, y: 68, icon: 'inkstone', label: '池沿', look: '池沿搁着一方古砚，砚底刻着「借墨还魂」四字。', effect: { item: 'inkstone' } },
        { x: 76, y: 62, icon: 'fu', label: '浮物', look: '水面浮着一撮朱砂，和一支笔。', effect: { item: 'zhusha' } }
      ],
      choices: [
        { text: '解开碑上谜题', icon: 'scroll', puzzle: 'inkword', next: 'c3_pool_open' },
        { text: '试试合成符箓', icon: 'fu', craft: true }
      ]
    },
    c3_pool_open: {
      id: 'c3_pool_open', chapter: 2, scene: 'pool', title: '墨池', hour: '寅时', place: '池心',
      narration: '碑文补全的瞬间，池水分开一道缝。浓墨立起，凝成一个歪斜的人形。',
      lines: [{ who: '墨怪', text: '……借墨，还魂。你，也来借？' }],
      choices: [{ text: '以符箓迎战', icon: 'fu', battle: 'moguai', next: 'c3_after' }]
    },
    c3_after: {
      id: 'c3_after', chapter: 2, scene: 'pool', title: '墨池', hour: '寅时', place: '池底石阶',
      narration: '墨怪溃散，池水退去一线，露出向下的石阶。阶上刻着：「辰时，钟楼。」',
      lines: [{ who: '我', text: '原来是这样，一层一层往下走……' }],
      effect: { mp: 6 },
      choices: [{ text: '循石阶去钟楼', icon: 'door', next: '@nextChapter' }]
    },

    /* ==================== 第四章 · 辰时 · 钟楼 ==================== */
    c4_stair: {
      id: 'c4_stair', chapter: 3, scene: 'bell', title: '钟楼', hour: '辰时', place: '楼梯口',
      narration: '钟楼的楼梯又窄又陡。墙上挂着一串铜铃，风一吹，铃声细碎得像有人在笑。',
      lines: [{ who: '我', text: '这里怎么连时辰都摆错了……' }],
      hotspots: [
        { x: 50, y: 52, icon: 'bell', label: '铜盘', look: '铜盘上十二时辰顺序全乱了。按正确时序点亮前四个，或许有变。', puzzle: 'hour', next: 'c4_unlock' },
        { x: 22, y: 70, icon: 'lamp', label: '铜铃', look: '铃舌不见了。你取下铃身，揣进怀里。', effect: { item: 'belltoy' } },
        { x: 78, y: 72, icon: 'scroll', label: '残图', look: '一张画着星位的残图，标注了东南西北四枚星点。', effect: { item: 'map' } }
      ],
      choices: [{ text: '校正十二时辰', icon: 'bell', puzzle: 'hour', next: 'c4_unlock' }]
    },
    c4_unlock: {
      id: 'c4_unlock', chapter: 3, scene: 'bell', title: '钟楼', hour: '辰时', place: '钟腹前',
      narration: '铜钟轰然一响，钟腹里掉出一把锈钥。你刚弯腰去捡，铜锈忽然动了起来。',
      lines: [{ who: '铜钟魈', text: '谁……准你……撞钟……' }],
      effect: { item: 'key' },
      choices: [{ text: '应战', icon: 'bell', battle: 'tongzhong', next: 'c4_after' }]
    },
    c4_after: {
      id: 'c4_after', chapter: 3, scene: 'bell', title: '钟楼', hour: '辰时', place: '钟楼窗前',
      narration: '铜钟魈碎成铜屑。窗外雾散，你第一次看见斋房的屋檐——就在钟楼正下方。',
      lines: [{ who: '我', text: '斋房……同伴说好在那里等我的。' }],
      choices: [{ text: '下楼去斋房', icon: 'door', next: '@nextChapter' }]
    },

    /* ==================== 第五章 · 午时 · 斋房 ==================== */
    c5_room: {
      id: 'c5_room', chapter: 4, scene: 'study', title: '斋房', hour: '午时', place: '灶前',
      narration: '斋房冷得像井底。灶台是凉的，案上摆着两副碗筷，其中一副已经积了灰。',
      lines: [
        { who: '我', text: '喂？还有人在吗？' },
        { who: '', text: '（无人应答。灶台旁摆着五行木牌。）' }
      ],
      hotspots: [
        { x: 50, y: 54, icon: 'fu', label: '五行木牌', look: '木、火、土、金、水五枚木牌，要按相生之序摆放。', puzzle: 'wuxing', next: 'c5_after_puzzle' },
        { x: 24, y: 66, icon: 'scroll', label: '案上', look: '案上留着半枚玉珏和一张字条：「若我回不来，替我做个选择。」', effect: { item: 'jade' } },
        { x: 76, y: 64, icon: 'lamp', label: '茶壶', look: '壶里还有温茶。喝一口，心灯定了一些。', effect: { item: 'tea', hp: 20 } }
      ],
      choices: [{ text: '摆好五行木牌', icon: 'fu', puzzle: 'wuxing', next: 'c5_after_puzzle' }]
    },
    c5_after_puzzle: {
      id: 'c5_after_puzzle', chapter: 4, scene: 'study', title: '斋房', hour: '午时', place: '内室门边',
      narration: '灶火转青，内室门缓缓开启。门后站着一个人影——是你的同伴，可他的脸，也在慢慢褪去。',
      lines: [
        { who: '同伴', text: '你终于来了。我等了你四个时辰。' },
        { who: '我', text: '你的脸……' },
        { who: '同伴', text: '别看了。从答应它那一刻起，我就一点点没了。' },
        { who: '我', text: '为什么要答应？' },
        { who: '同伴', text: '它说，书里记着所有死去的学子。我想着，至少让他们留个名字。' },
        { who: '同伴', text: '井底那位，说要借我的命换一卷书。我答应了一半。' },
        { who: '', text: '（它抬手，指尖已经透明。案上那半枚玉珏，是你们当年一人一半的。）' },
        { who: '同伴', text: '现在轮到你选了。烧了它、镇了它，或者……跟它分了这个书院。' },
        { who: '同伴', text: '别学我犹豫。想清楚了，就别回头。' }
      ],
      choices: [
        { text: '「烧了那些书。」', icon: 'lamp', flag: { finalChoice: 'burn' }, next: 'c5_choice_done' },
        { text: '「把它镇回井底。」', icon: 'fu', flag: { finalChoice: 'seal' }, next: 'c5_choice_done', require: { minClue: 1 } },
        { text: '「我们和它各守一半。」', icon: 'scroll', flag: { finalChoice: 'live' }, next: 'c5_choice_done' }
      ]
    },
    c5_choice_done: {
      id: 'c5_choice_done', chapter: 4, scene: 'study', title: '斋房', hour: '午时', place: '内室',
      narration: '同伴听完，轻轻点头，化作一枚玉簪落在你手里。窗外，纸人排成一线，堵住了去路。',
      lines: [{ who: '我', text: '这条路，我替你走完。' }],
      effect: { item: 'hairpin' },
      choices: [{ text: '闯过纸人阵', icon: 'brush', battle: 'zhiren', next: 'c5_after' }]
    },
    c5_after: {
      id: 'c5_after', chapter: 4, scene: 'study', title: '斋房', hour: '午时', place: '井口小径',
      narration: '纸人散尽。小径尽头，一口古井静静蹲在暮色里。井沿上，刻着四枚星位。',
      lines: [{ who: '我', text: '最后一段了。' }],
      choices: [{ text: '走向古井', icon: 'door', next: '@nextChapter' }]
    },

    /* ==================== 第六章 · 未时 · 古井 ==================== */
    c6_well: {
      id: 'c6_well', chapter: 5, scene: 'well', title: '古井', hour: '未时', place: '井沿', rain: false,
      narration: '井水黑而静。你俯身去看，水里没有倒影——只有一线极淡的星光。',
      lines: [
        { who: '我', text: '残图上标的就是这四枚星位……' },
        { who: '', text: '（井水忽然开始旋转。）' }
      ],
      hotspots: [
        { x: 50, y: 46, icon: 'spark', label: '星位', look: '按残图顺序点亮北、东、南、西四枚星位。', puzzle: 'star', next: 'c6_star_open' },
        { x: 24, y: 64, icon: 'scroll', label: '井栏', look: '井栏刻着：「饮水者，留名；留名者，留命。」', effect: { clue: 1 } },
        { x: 76, y: 62, icon: 'lamp', label: '灯台', look: '灯台上有半盏灯油。收好，或许用得上。', effect: { item: 'lampoil' } }
      ],
      choices: [{ text: '点亮星图', icon: 'spark', puzzle: 'star', next: 'c6_star_open' }]
    },
    c6_star_open: {
      id: 'c6_star_open', chapter: 5, scene: 'well', title: '古井', hour: '未时', place: '井口',
      narration: '星图没入井水，井底传来脚步声。一团绿光顺着井壁爬上来——山鬼挡在了你面前。',
      lines: [{ who: '山鬼', text: '……又来一个读书人。' }],
      choices: [{ text: '拔笔应战', icon: 'brush', battle: 'shangui', next: 'c6_boss_intro' }]
    },
    c6_boss_intro: {
      id: 'c6_boss_intro', chapter: 5, scene: 'well', title: '古井', hour: '未时', place: '井心',
      narration: '山鬼伏地，化作水幕。水幕中端坐一人，青袍旧冠，手边一方朱印。',
      lines: [
        { who: '院主', text: '你读了我的书，走了我的七时辰。' },
        { who: '院主', text: '每一层楼，我都留了话。你全都看过了，却一句也没听懂。' },
        { who: '我', text: '我听懂了。你在找一个人，替你把这本书读完。' },
        { who: '院主', text: '……读书人。你以为读完就完了？' },
        { who: '院主', text: '书是读不完的。我读了三百年，越读越饿。' },
        { who: '', text: '（井水漫过井沿，青袍无风自动。它抬起手，那方朱印在掌心转了半圈。）' },
        { who: '院主', text: '现在，只剩一件事了断。' },
        { who: '我', text: '来吧。' }
      ],
      choices: [{ text: '与院主了断', icon: 'fu', battle: 'yuanshu', next: 'c6_end' }]
    },
    c6_end: {
      id: 'c6_end', chapter: 5, scene: 'well', title: '古井', hour: '未时', place: '井边',
      narration: '院主化作一摊墨，朱印滚到你脚边。你拾起它——三枚信物在怀中发烫。',
      lines: [
        { who: '我', text: '该结束了。' },
        { who: '', text: '（你握紧了手里的东西。井水，静得能听见自己的心跳。）' }
      ],
      effect: { item: 'seal', clue: 1 },
      choices: [{ text: '做出最后的抉择', icon: 'fu', action: 'ending' }]
    }
  };

})(window);
